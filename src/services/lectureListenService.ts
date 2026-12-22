import { useSyncExternalStore } from 'react';
import { generateUUID } from '@/db/seedData';
import {
  detectRuntimePlatform,
  getAndroidLectureListenSnapshot,
  hasAndroidRecordAudioPermission,
  isAndroidLectureNativeAvailable,
  pauseAndroidLectureListen,
  postAndroidLectureAlertNotification,
  startAndroidLectureListen,
  stopAndroidLectureListen,
  type AndroidLectureNativeAlert,
  type AndroidLectureNativeSegment,
  type AndroidLectureNativeSnapshot,
} from '@/native/focusGuardBridge';
import type {
  AiBeaconSuggestion,
  AiKeypointSuggestion,
  AiResidentSettings,
  AsrProviderPresetId,
  HomelandCitizen,
} from '@/types/world';
import {
  callOpenAiChat,
  DEFAULT_AI_SETTINGS,
  isAiApiConfigured,
  type AttachedNotePayload,
} from './aiResidentService';

// ============================================================================
// 1. ASR 语音转文字预设与连通性测试
// ============================================================================

export interface AsrProviderPreset {
  readonly id: AsrProviderPresetId;
  readonly label: string;
  readonly badge: string;
  readonly baseUrl: string;
  readonly endpointSuffix: string;
  readonly defaultModel: string;
  readonly suggestedModels: readonly string[];
  readonly note: string;
  readonly requiresKey: boolean;
}

export const ASR_PROVIDER_PRESETS: readonly AsrProviderPreset[] = [
  {
    id: 'siliconflow',
    label: '硅基流动 SenseVoice',
    badge: '推荐 · 免费中文ASR',
    baseUrl: 'https://api.siliconflow.cn/v1',
    endpointSuffix: '/audio/transcriptions',
    defaultModel: 'FunAudioLLM/SenseVoiceSmall',
    suggestedModels: ['FunAudioLLM/SenseVoiceSmall', 'TeleAI/TeleSpeechASR'],
    note: '国内直连、SenseVoiceSmall 免费且中英混讲识别率极高！对话用 DeepSeek 时也可单独填硅基流动 Key 专跑免费转写。',
    requiresKey: true,
  },
  {
    id: 'deepseek',
    label: 'DeepSeek 官方 ASR',
    badge: '与DeepSeek共用Key',
    baseUrl: 'https://api.deepseek.com/v1',
    endpointSuffix: '/tools/asr',
    defaultModel: 'deepseek-asr',
    suggestedModels: ['deepseek-asr'],
    note: '若主模型已配 DeepSeek 官方 Key，此处 API Key 留空即可自动复用，走官方 /v1/tools/asr 语音转写。',
    requiresKey: true,
  },
  {
    id: 'openai_compat',
    label: '自定义 OpenAI 兼容 ASR',
    badge: 'Whisper / Groq / 自建',
    baseUrl: 'https://api.groq.com/openai/v1',
    endpointSuffix: '/audio/transcriptions',
    defaultModel: 'whisper-large-v3-turbo',
    suggestedModels: ['whisper-large-v3-turbo', 'whisper-1'],
    note: '兼容任意标准 /v1/audio/transcriptions 接口（Groq Whisper、OpenAI Whisper、或本地自建 Faster-Whisper）。',
    requiresKey: true,
  },
  {
    id: 'browser_speech',
    label: '零 API 浏览器语音识别',
    badge: '电脑端 ¥0 试用',
    baseUrl: '',
    endpointSuffix: '',
    defaultModel: 'web-speech-zh-CN',
    suggestedModels: [],
    note: '无需任何 API Key，直接调用系统/浏览器实时语音识别（仅限电脑端支持；手机息屏后台请使用上方云端 ASR）。',
    requiresKey: false,
  },
];

export function getAsrProviderPreset(id: AsrProviderPresetId | undefined): AsrProviderPreset {
  return ASR_PROVIDER_PRESETS.find((p) => p.id === id) ?? ASR_PROVIDER_PRESETS[0]!;
}

export interface ResolvedAsrConfig {
  readonly presetId: AsrProviderPresetId;
  readonly endpoint: string;
  readonly model: string;
  readonly apiKey: string;
  readonly reusedChatKey: boolean;
}

/** 解析当前生效的 ASR 配置（若 ASR Key 留空且与对话服务商一致，自动复用对话 API Key） */
export function resolveEffectiveAsrConfig(
  settings: AiResidentSettings | undefined,
): ResolvedAsrConfig {
  const s = settings ?? DEFAULT_AI_SETTINGS;
  const presetId: AsrProviderPresetId = s.asrProviderPreset ?? 'siliconflow';
  const preset = getAsrProviderPreset(presetId);

  if (presetId === 'browser_speech') {
    return {
      presetId,
      endpoint: '',
      model: preset.defaultModel,
      apiKey: '',
      reusedChatKey: false,
    };
  }

  const rawBase = (s.asrBaseUrl?.trim() || preset.baseUrl).replace(/\/+$/, '');
  const endpoint =
    rawBase.endsWith('/audio/transcriptions') || rawBase.endsWith('/tools/asr')
      ? rawBase
      : `${rawBase}${preset.endpointSuffix}`;
  const model = s.asrModel?.trim() || preset.defaultModel;

  const explicitKey = s.asrApiKey?.trim() ?? '';
  const canReuseChatKey =
    !explicitKey &&
    s.apiKey.trim().length >= 6 &&
    ((presetId === 'siliconflow' && s.providerPreset === 'siliconflow') ||
      (presetId === 'deepseek' && s.providerPreset === 'deepseek') ||
      (presetId === 'openai_compat' && s.providerPreset === 'custom'));

  return {
    presetId,
    endpoint,
    model,
    apiKey: explicitKey || (canReuseChatKey ? s.apiKey.trim() : ''),
    reusedChatKey: canReuseChatKey,
  };
}

export function isAsrReady(settings: AiResidentSettings | undefined): boolean {
  const cfg = resolveEffectiveAsrConfig(settings);
  if (cfg.presetId === 'browser_speech') return true;
  if (!cfg.endpoint) return false;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)/i.test(cfg.endpoint)) return true;
  return cfg.apiKey.length >= 6;
}

// ============================================================================
// 2. 课堂数据结构、词库与本地档案持久化（与主云端快照解耦）
// ============================================================================

export const DEFAULT_URGENT_LECTURE_KEYWORDS: readonly string[] = [
  '点名',
  '签到',
  '小测',
  '随堂测',
  '考勤',
  '平时分',
  '加分',
  '扣分',
  '必考',
  '期末',
  '期中',
  '作业',
  '实验',
  '报告',
  '截止',
  '下周交',
  '提交',
  '分组',
];

export const DEFAULT_IMPORTANT_LECTURE_KEYWORDS: readonly string[] = [
  '重点',
  '画一下',
  '记一下',
  '背下来',
  '考试',
  '大题',
  '计算题',
  '简答题',
  '题型',
  '闭卷',
  '开卷',
  '易错',
  '核心',
  '定理',
  '推导',
  '公式',
  '考点',
];

export type LectureCaptureMode =
  | 'android_native'
  | 'desktop_mic'
  | 'desktop_system'
  | 'browser_speech';

export interface LectureTranscriptSegment {
  readonly id: string;
  readonly elapsedSec: number;
  readonly createdAt: string;
  readonly text: string;
  readonly matchedKeywords?: readonly string[];
}

export interface LectureKeypointAlert {
  readonly id: string;
  readonly elapsedSec: number;
  readonly createdAt: string;
  readonly level: 'urgent' | 'important';
  readonly source: 'keyword' | 'ai';
  readonly title: string;
  readonly snippet: string;
  readonly keywords?: readonly string[];
}

export interface LectureExtractedTask {
  readonly title: string;
  readonly kind: 'deadline' | 'event' | 'todo';
  readonly timeHint?: string;
  readonly snippet: string;
}

export interface LectureSummaryReport {
  readonly generatedAt: string;
  readonly mode: 'ai' | 'local';
  readonly headline: string;
  readonly valueScore: number;
  readonly markdownSummary: string;
  readonly keypoints: readonly AiKeypointSuggestion[];
  readonly beacons: readonly AiBeaconSuggestion[];
  readonly tasks: readonly LectureExtractedTask[];
}

export interface LectureSessionRecord {
  readonly id: string;
  readonly courseTitle: string;
  readonly continentId: string | null;
  readonly continentName: string;
  readonly citizenId: string;
  readonly citizenName: string;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly durationSec: number;
  readonly customKeywords: readonly string[];
  readonly segments: readonly LectureTranscriptSegment[];
  readonly alerts: readonly LectureKeypointAlert[];
  readonly summary: LectureSummaryReport | null;
}

export interface LectureListenRuntimeState {
  readonly status: 'idle' | 'listening' | 'paused' | 'importing' | 'summarizing';
  readonly captureMode: LectureCaptureMode;
  readonly sessionId: string;
  readonly courseTitle: string;
  readonly continentId: string | null;
  readonly continentName: string;
  readonly citizenId: string;
  readonly citizenName: string;
  readonly customKeywords: readonly string[];
  readonly vibrateOnly: boolean;
  readonly startedAtMs: number;
  readonly elapsedSec: number;
  readonly audioLevel: number;
  readonly statusNote: string;
  readonly lastError: string | null;
  readonly skippedSilenceChunks: number;
  readonly transcribedChunks: number;
  readonly importProgress: number;
  readonly segments: readonly LectureTranscriptSegment[];
  readonly alerts: readonly LectureKeypointAlert[];
  readonly summary: LectureSummaryReport | null;
  readonly rollingOutline: string;
}

const ARCHIVES_STORAGE_KEY = 'terra-lecture-archives-v1';
const MAX_STORED_LECTURES = 15;
const CHUNK_SECONDS_DESKTOP = 22;
const VAD_RMS_THRESHOLD = 0.0085;
const AI_INSPECT_MIN_CHARS = 260;
const AI_INSPECT_INTERVAL_MS = 140_000;
const NORMAL_ALERT_COOLDOWN_MS = 75_000;

export function formatLectureClock(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const hh = Math.floor(safe / 3600);
  const mm = Math.floor((safe % 3600) / 60);
  const ss = safe % 60;
  if (hh > 0) {
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
  }
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

export function loadLectureArchives(): LectureSessionRecord[] {
  try {
    const raw = localStorage.getItem(ARCHIVES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as LectureSessionRecord[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLectureArchive(record: LectureSessionRecord): LectureSessionRecord[] {
  const prev = loadLectureArchives().filter((item) => item.id !== record.id);
  const next = [record, ...prev].slice(0, MAX_STORED_LECTURES);
  try {
    localStorage.setItem(ARCHIVES_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 若容量紧张则只保留最近 6 堂完整逐字稿
    try {
      localStorage.setItem(ARCHIVES_STORAGE_KEY, JSON.stringify(next.slice(0, 6)));
    } catch {
      // ignore
    }
  }
  return next;
}

export function deleteLectureArchive(id: string): LectureSessionRecord[] {
  const next = loadLectureArchives().filter((item) => item.id !== id);
  try {
    localStorage.setItem(ARCHIVES_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

// ============================================================================
// 3. PCM 重采样 + 16kHz 单声道 WAV 编码 + 静音检测（VAD）
// ============================================================================

export function computeRmsEnergy(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sumSq = 0;
  const step = Math.max(1, Math.floor(samples.length / 4096));
  let count = 0;
  for (let i = 0; i < samples.length; i += step) {
    const s = samples[i]!;
    sumSq += s * s;
    count += 1;
  }
  return count > 0 ? Math.sqrt(sumSq / count) : 0;
}

function downsampleTo16k(samples: Float32Array, inputRate: number): Float32Array {
  const targetRate = 16_000;
  if (inputRate <= targetRate || inputRate === targetRate) {
    return samples;
  }
  const ratio = inputRate / targetRate;
  const newLength = Math.max(1, Math.floor(samples.length / ratio));
  const out = new Float32Array(newLength);
  for (let i = 0; i < newLength; i += 1) {
    const start = Math.floor(i * ratio);
    const end = Math.min(samples.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let cnt = 0;
    for (let j = start; j < end; j += 1) {
      sum += samples[j]!;
      cnt += 1;
    }
    out[i] = cnt > 0 ? sum / cnt : samples[start] ?? 0;
  }
  return out;
}

export function encodeFloat32ToWavBlob(
  samples: Float32Array,
  inputSampleRate: number,
): Blob {
  const resampled = downsampleTo16k(samples, inputSampleRate);
  const sampleRate = inputSampleRate > 16_000 ? 16_000 : Math.round(inputSampleRate);
  const dataSize = resampled.length * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < resampled.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, resampled[i]!));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

/** 过滤 ASR 静音幻觉文本（如 Whisper/SenseVoice 对背景底噪偶发的无意义短词） */
function cleanAsrTranscript(raw: string): string {
  const trimmed = raw
    .replace(/<\|[^|>]+\|>/g, '') // 去除 SenseVoice 情感/语种标签如 <|zh|><|NEUTRAL|>
    .replace(/\s+/g, ' ')
    .trim();
  if (!trimmed || trimmed.length < 2) return '';
  const hallucinations = new Set([
    '谢谢观看',
    '感谢观看',
    '谢谢收看',
    '请订阅',
    '字幕由',
    'Thank you.',
    'Thanks for watching.',
    '嗯',
    '啊',
    '哦',
  ]);
  if (hallucinations.has(trimmed)) return '';
  return trimmed;
}

/** 调用预置的云端 ASR 接口将单个音频切片转为文字 */
export async function transcribeAudioBlob(
  settings: AiResidentSettings,
  audioBlob: Blob,
  fileName = 'chunk.wav',
): Promise<{ readonly ok: boolean; readonly text: string; readonly error?: string }> {
  const cfg = resolveEffectiveAsrConfig(settings);
  if (cfg.presetId === 'browser_speech') {
    return {
      ok: false,
      text: '',
      error: '当前处于「零 API 浏览器语音识别」模式，不支持音频文件上传转写，请切换硅基流动 / DeepSeek ASR',
    };
  }
  if (!cfg.endpoint) {
    return { ok: false, text: '', error: 'ASR 接口地址未配置' };
  }
  if (!cfg.apiKey && !/^https?:\/\/(localhost|127\.0\.0\.1)/i.test(cfg.endpoint)) {
    return { ok: false, text: '', error: '缺少 ASR API Key（请先在设置中填写或使用同服务商对话 Key）' };
  }

  const form = new FormData();
  form.append('file', audioBlob, fileName);
  if (cfg.model && cfg.presetId !== 'deepseek') {
    form.append('model', cfg.model);
  } else if (cfg.presetId === 'deepseek' && cfg.model) {
    form.append('model', cfg.model);
  }
  if (cfg.presetId === 'openai_compat') {
    form.append('language', 'zh');
  }

  const headers: Record<string, string> = {};
  if (cfg.apiKey) {
    headers.Authorization = `Bearer ${cfg.apiKey}`;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45_000);
  try {
    const resp = await fetch(cfg.endpoint, {
      method: 'POST',
      headers,
      body: form,
      signal: controller.signal,
    });
    if (!resp.ok) {
      const errBody = await resp.text().catch(() => '');
      return {
        ok: false,
        text: '',
        error: `ASR 请求失败（HTTP ${resp.status}）${errBody ? `：${errBody.slice(0, 140)}` : ''}`,
      };
    }
    const contentType = resp.headers.get('content-type') ?? '';
    if (contentType.includes('application/json')) {
      const json = (await resp.json()) as {
        readonly text?: string;
        readonly result?: string;
        readonly data?: { readonly text?: string };
      };
      const rawText = json.text ?? json.data?.text ?? json.result ?? '';
      return { ok: true, text: cleanAsrTranscript(rawText) };
    }
    const rawText = await resp.text();
    return { ok: true, text: cleanAsrTranscript(rawText) };
  } catch (err) {
    const msg =
      err instanceof DOMException && err.name === 'AbortError'
        ? 'ASR 转写请求超时'
        : err instanceof Error
          ? err.message
          : 'ASR 网络异常';
    return { ok: false, text: '', error: msg };
  } finally {
    clearTimeout(timeout);
  }
}

/** 一键测试当前 ASR 语音转文字配置连通性（自动生成 0.6 秒轻量测试 WAV 上传校验） */
export async function testAsrConnection(
  settings: AiResidentSettings,
): Promise<{ readonly ok: boolean; readonly message: string; readonly latencyMs?: number }> {
  const cfg = resolveEffectiveAsrConfig(settings);
  if (cfg.presetId === 'browser_speech') {
    const hasSpeech =
      typeof window !== 'undefined' &&
      Boolean(
        (window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown })
          .SpeechRecognition ||
          (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition,
      );
    return hasSpeech
      ? { ok: true, message: '当前环境支持零 API 浏览器语音识别（适合电脑端免费实时转写）' }
      : {
          ok: false,
          message: '当前 WebView/设备不支持 Web Speech API，请改用免费的「硅基流动 SenseVoice」或「DeepSeek 官方 ASR」',
        };
  }
  if (!isAsrReady(settings)) {
    return { ok: false, message: '请先填写 ASR API Key（若与主模型同服务商，填好上方主 Key 即可自动复用）' };
  }

  // 生成 0.6s 16kHz 轻量柔音测试 WAV（约 19KB）
  const samples = new Float32Array(9600);
  for (let i = 0; i < samples.length; i += 1) {
    samples[i] = Math.sin((2 * Math.PI * 220 * i) / 16000) * 0.02;
  }
  const testWav = encodeFloat32ToWavBlob(samples, 16000);
  const start = Date.now();
  const res = await transcribeAudioBlob(settings, testWav, 'terra_ping.wav');
  const latencyMs = Date.now() - start;
  if (res.ok) {
    return {
      ok: true,
      latencyMs,
      message: `ASR 连通成功（${latencyMs}ms · ${cfg.model}${cfg.reusedChatKey ? ' · 已自动复用对话 Key' : ''}）`,
    };
  }
  return { ok: false, message: res.error ?? 'ASR 连通测试失败' };
}

// ============================================================================
// 4. 两级重点提醒引擎（0ms 关键词 + AI 滑动窗口巡检）与课后深度总结
// ============================================================================

export function matchLectureKeywords(
  text: string,
  customKeywords: readonly string[],
): {
  readonly level: 'urgent' | 'important' | null;
  readonly matched: readonly string[];
} {
  const clean = text.trim();
  if (!clean) return { level: null, matched: [] };
  const lower = clean.toLowerCase();

  const urgentHits: string[] = [];
  for (const kw of customKeywords) {
    const t = kw.trim();
    if (t && lower.includes(t.toLowerCase())) {
      urgentHits.push(t);
    }
  }
  for (const kw of DEFAULT_URGENT_LECTURE_KEYWORDS) {
    if (lower.includes(kw)) {
      if (!urgentHits.includes(kw)) urgentHits.push(kw);
    }
  }
  if (urgentHits.length > 0) {
    return { level: 'urgent', matched: urgentHits.slice(0, 5) };
  }

  const importantHits: string[] = [];
  for (const kw of DEFAULT_IMPORTANT_LECTURE_KEYWORDS) {
    if (lower.includes(kw)) {
      importantHits.push(kw);
    }
  }
  if (importantHits.length > 0) {
    return { level: 'important', matched: importantHits.slice(0, 5) };
  }
  return { level: null, matched: [] };
}

function extractJsonBlock(raw: string): string | null {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) return fenced[1].trim();
  const first = raw.indexOf('{');
  const last = raw.lastIndexOf('}');
  if (first >= 0 && last > first) {
    return raw.slice(first, last + 1);
  }
  return null;
}

async function runAiSlidingWindowInspect(params: {
  readonly settings: AiResidentSettings;
  readonly courseTitle: string;
  readonly rollingOutline: string;
  readonly recentText: string;
  readonly customKeywords: readonly string[];
}): Promise<{
  readonly hasAlert: boolean;
  readonly level: 'urgent' | 'important';
  readonly title: string;
  readonly snippet: string;
  readonly updatedOutline: string;
} | null> {
  if (!isAiApiConfigured(params.settings)) return null;
  try {
    const sys = [
      '你是 Terra 拓荒主城的“水课代听哨兵”，正在帮学生旁听一堂课并做极低打扰的重点巡检。',
      '请严格只输出一个 JSON 对象，不要附加解释：',
      '{"hasAlert":boolean,"level":"urgent"|"important","title":"16字以内重点标题","snippet":"50字以内提醒理由与老师原意","updatedOutline":"200字以内增量更新的本节课当前进度大纲"}',
      '规则：',
      '1. 如果这段只是闲聊、寒暄、重复铺垫或无实质信息，hasAlert 必须为 false；',
      '2. 只有当老师讲到核心定理/推导/易错对比、明确考点、点名签到、或口头布置作业/实验/小测时，才把 hasAlert 设为 true；',
      '3. 点名、签到、小测、作业DDL 用 level="urgent"，核心知识点用 level="important"。',
    ].join('\n');
    const user = [
      `课程：${params.courseTitle}`,
      params.customKeywords.length > 0 ? `学生特别关注词：${params.customKeywords.join('、')}` : '',
      params.rollingOutline ? `【此前已听大纲】${params.rollingOutline}` : '',
      `【最近 2~3 分钟新转写片段】\n${params.recentText.slice(0, 2200)}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const raw = await callOpenAiChat(
      params.settings,
      [
        { role: 'system', content: sys },
        { role: 'user', content: user },
      ],
      { maxTokens: 512, disableThinking: true, timeoutMs: 22_000 },
    );
    const jsonStr = extractJsonBlock(raw);
    if (!jsonStr) return null;
    const parsed = JSON.parse(jsonStr) as {
      readonly hasAlert?: boolean;
      readonly level?: string;
      readonly title?: string;
      readonly snippet?: string;
      readonly updatedOutline?: string;
    };
    return {
      hasAlert: Boolean(parsed.hasAlert && parsed.title),
      level: parsed.level === 'urgent' ? 'urgent' : 'important',
      title: String(parsed.title ?? '课堂重点提醒').slice(0, 24),
      snippet: String(parsed.snippet ?? '').slice(0, 90),
      updatedOutline: String(parsed.updatedOutline ?? params.rollingOutline).slice(0, 320),
    };
  } catch {
    return null;
  }
}

/** 课中随时追问：自动携带最近 5 分钟课堂转写原话请伴听居民即刻解答 */
export async function askResidentDuringLecture(params: {
  readonly question: string;
  readonly settings: AiResidentSettings;
  readonly citizen: HomelandCitizen | null;
  readonly courseTitle: string;
  readonly recentSegments: readonly LectureTranscriptSegment[];
  readonly rollingOutline: string;
}): Promise<{ readonly text: string; readonly mode: 'ai' | 'local' }> {
  const recentBlock = params.recentSegments
    .slice(-12)
    .map((s) => `[${formatLectureClock(s.elapsedSec)}] ${s.text}`)
    .join('\n');

  if (!isAiApiConfigured(params.settings)) {
    const snippet =
      params.recentSegments
        .slice(-4)
        .map((s) => `> [${formatLectureClock(s.elapsedSec)}] ${s.text}`)
        .join('\n') || '（当前暂未捕获到课堂语音片段）';
    return {
      mode: 'local',
      text: `当前处于离线本地模式，先把刚才老师讲的最近几段原话帮你拎出来：\n\n${snippet}\n\n配置 AI 模型 Key 后，我可以直接结合上下文给你秒懂讲解哦！`,
    };
  }

  try {
    const reply = await callOpenAiChat(
      params.settings,
      [
        {
          role: 'system',
          content: `你是 Terra 拓荒主城的伴听居民「${params.citizen?.name ?? 'Pammy'}」。学生正在上课听《${params.courseTitle}》，刚刚没听懂老师讲的一段，请你用简洁直观、带直觉类比的方式（必要时用 LaTeX 公式）快速帮他听懂，控制在 250 字以内。`,
        },
        {
          role: 'user',
          content: [
            params.rollingOutline ? `【本课目前脉络】${params.rollingOutline}` : '',
            `【最近几分钟老师讲的原话】\n${recentBlock || '（暂无转写）'}`,
            `【学生追问】${params.question}`,
          ]
            .filter(Boolean)
            .join('\n\n'),
        },
      ],
      { maxTokens: 1024, disableThinking: true, timeoutMs: 28_000 },
    );
    return { mode: 'ai', text: reply };
  } catch (err) {
    return {
      mode: 'local',
      text: `AI 追问请求暂时波动（${err instanceof Error ? err.message : '网络异常'}），最近原话：\n${recentBlock.slice(-300)}`,
    };
  }
}

function buildLocalLectureSummary(params: {
  readonly courseTitle: string;
  readonly durationSec: number;
  readonly segments: readonly LectureTranscriptSegment[];
  readonly alerts: readonly LectureKeypointAlert[];
}): LectureSummaryReport {
  const { courseTitle, durationSec, segments, alerts } = params;
  const totalChars = segments.reduce((sum, s) => sum + s.text.length, 0);
  const denseSegments = segments.filter(
    (s) => (s.matchedKeywords?.length ?? 0) > 0 || s.text.length >= 45,
  );
  const valueScore = Math.min(
    95,
    Math.max(15, Math.round(25 + alerts.length * 10 + Math.min(35, totalChars / 120))),
  );

  const keypoints: AiKeypointSuggestion[] = [];
  const seen = new Set<string>();
  for (const al of alerts.slice(0, 8)) {
    const key = al.title.slice(0, 12);
    if (seen.has(key)) continue;
    seen.add(key);
    keypoints.push({
      title: `[${formatLectureClock(al.elapsedSec)}] ${al.title}`,
      summary: al.snippet,
    });
  }
  for (const seg of denseSegments) {
    if (keypoints.length >= 6) break;
    const firstSentence = seg.text.split(/[。！？!?\n]/).find((s) => s.trim().length >= 8)?.trim();
    if (!firstSentence) continue;
    const key = firstSentence.slice(0, 12);
    if (seen.has(key)) continue;
    seen.add(key);
    keypoints.push({
      title: `[${formatLectureClock(seg.elapsedSec)}] ${firstSentence.slice(0, 22)}`,
      summary: seg.text.slice(0, 110),
    });
  }

  const tasks: LectureExtractedTask[] = [];
  for (const seg of segments) {
    if (/(作业|实验|报告|提交|截止|小测|随堂测|期末|下周)/.test(seg.text)) {
      const sentence =
        seg.text
          .split(/[。！？!?]/)
          .find((p) => /(作业|实验|报告|提交|截止|小测|随堂测|下周)/.test(p))
          ?.trim() ?? seg.text.slice(0, 48);
      if (sentence && !tasks.some((t) => t.title === sentence.slice(0, 30))) {
        tasks.push({
          title: sentence.slice(0, 30),
          kind: /(截止|交|作业|实验|报告)/.test(sentence) ? 'deadline' : 'event',
          snippet: `[${formatLectureClock(seg.elapsedSec)}] ${sentence.slice(0, 90)}`,
        });
      }
      if (tasks.length >= 4) break;
    }
  }

  const beacons: AiBeaconSuggestion[] = keypoints.slice(0, 3).map((kp) => ({
    title: kp.title.replace(/^\[\d+:\d+(?::\d+)?\]\s*/, '').slice(0, 26),
    description: `来自《${courseTitle}》课堂代听：${kp.summary.slice(0, 90)}`,
  }));

  const headline = `共代听 ${formatLectureClock(durationSec)}（${segments.length} 段语音，${totalChars} 字），捕获 ${alerts.length} 条重点/考勤信号`;
  const mdLines = [
    `# 《${courseTitle}》水课代听纪要`,
    '',
    `- **代听时长**：${formatLectureClock(durationSec)}`,
    `- **课堂含金量估算**：${valueScore} / 100（本地规则引擎提炼）`,
    `- **重点捕获数**：${alerts.length} 条`,
    '',
    '## 一、核心重点时间轴',
    ...(keypoints.length > 0
      ? keypoints.map((kp, idx) => `${idx + 1}. **${kp.title}**：${kp.summary}`)
      : ['- 本次未捕获到显著关键词片段，可查看下方完整转写稿。']),
    '',
    '## 二、捕获的作业 / 考勤 / 行政事项',
    ...(tasks.length > 0
      ? tasks.map((t) => `- **${t.title}**（${t.snippet}）`)
      : ['- 暂未检测到明确作业或截止日期通知。']),
    '',
    '## 三、课堂片段脉络',
    ...segments.slice(0, 12).map((s) => `- \`[${formatLectureClock(s.elapsedSec)}]\` ${s.text}`),
  ];

  return {
    generatedAt: new Date().toISOString(),
    mode: 'local',
    headline,
    valueScore,
    markdownSummary: mdLines.join('\n'),
    keypoints,
    beacons,
    tasks,
  };
}

/** 课后深度总结：生成含金量评估、带时间戳重点、结构化知识脉络与可一键落盘的灯塔/任务 */
export async function generateLectureSummary(params: {
  readonly courseTitle: string;
  readonly continentName: string;
  readonly durationSec: number;
  readonly segments: readonly LectureTranscriptSegment[];
  readonly alerts: readonly LectureKeypointAlert[];
  readonly settings: AiResidentSettings;
  readonly citizen: HomelandCitizen | null;
  readonly attachedNotes?: readonly AttachedNotePayload[];
}): Promise<LectureSummaryReport> {
  const { courseTitle, continentName, durationSec, segments, alerts, settings, citizen, attachedNotes } =
    params;

  if (segments.length === 0 || !isAiApiConfigured(settings)) {
    return buildLocalLectureSummary({ courseTitle, durationSec, segments, alerts });
  }

  // 控制超长课堂转写稿的字符预算（最多 24000 字，头尾与命中重点段优先保留）
  const fullLines = segments.map((s) => `[${formatLectureClock(s.elapsedSec)}] ${s.text}`);
  let transcriptText = fullLines.join('\n');
  if (transcriptText.length > 24_000) {
    const head = transcriptText.slice(0, 8_000);
    const tail = transcriptText.slice(-8_000);
    const midAlerts = alerts
      .map((a) => `[${formatLectureClock(a.elapsedSec)}][重点] ${a.title}：${a.snippet}`)
      .join('\n')
      .slice(0, 7_000);
    transcriptText = `${head}\n\n...(中段精简，保留重点摘要)...\n${midAlerts}\n\n${tail}`;
  }

  const alertSummary =
    alerts
      .slice(0, 20)
      .map((a) => `- [${formatLectureClock(a.elapsedSec)}][${a.level}] ${a.title}：${a.snippet}`)
      .join('\n') || '（课中未触发实时提醒）';

  const noteContext = (attachedNotes ?? [])
    .slice(0, 3)
    .map((n) => `--- 参考笔记《${n.name}》---\n${n.content.slice(0, 1500)}`)
    .join('\n');

  const sysPrompt = [
    `你是 Terra 拓荒主城的伴听居民「${citizen?.name ?? 'Pammy'}」。学生刚上完《${courseTitle}》（科目大陆：${continentName}，时长 ${formatLectureClock(durationSec)}），请你根据全堂课语音转写稿，过滤废话与水分，提炼真正有价值的重点、知识脉络与作业事项。`,
    '请严格输出一个 JSON 对象（不要在 JSON 外写多余说明）：',
    '{',
    '  "headline": "30字以内一句话评价本堂课含金量与干货集中在哪些时间段",',
    '  "valueScore": 0到100的整数（干货含金量评分，水课可给20~50，干货课70~95）,',
    '  "markdownSummary": "完整的 Markdown 课堂纪要（包含：## 一、一句话含金量复盘、## 二、带 [mm:ss] 时间戳的核心考点、## 三、知识脉络与概念关联（层级缩进+必要LaTeX公式）、## 四、作业/小测/考勤提醒）",',
    '  "keypoints": [{"title":"[mm:ss] 考点标题","summary":"一句话精炼解释"}],',
    '  "beacons": [{"title":"适合种成灯塔的核心疑问/难点（20字内）","description":"为什么值得课后搞懂（60字内）"}],',
    '  "tasks": [{"title":"作业/小测/截止事项（25字内）","kind":"deadline"|"event"|"todo","timeHint":"如 下周五 / 明天14:00","snippet":"老师原话摘要"}]',
    '}',
    '要求：keypoints 3~7 条，beacons 2~4 条，若没布置作业/小测则 tasks 为空数组 []。',
  ].join('\n');

  const userPrompt = [
    `【课程】${courseTitle}（${continentName}）`,
    `【课中已捕获提醒】\n${alertSummary}`,
    noteContext ? `【已有 Obsidian 课程笔记对照】\n${noteContext}` : '',
    `【全堂课带时间戳转写稿】\n${transcriptText}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  try {
    const raw = await callOpenAiChat(
      settings,
      [
        { role: 'system', content: sysPrompt },
        { role: 'user', content: userPrompt },
      ],
      { maxTokens: 4096, disableThinking: false, timeoutMs: 60_000 },
    );
    const jsonStr = extractJsonBlock(raw);
    if (!jsonStr) {
      return buildLocalLectureSummary({ courseTitle, durationSec, segments, alerts });
    }
    const parsed = JSON.parse(jsonStr) as Partial<LectureSummaryReport>;
    const markdownSummary =
      typeof parsed.markdownSummary === 'string' && parsed.markdownSummary.trim().length > 20
        ? parsed.markdownSummary.trim()
        : buildLocalLectureSummary({ courseTitle, durationSec, segments, alerts }).markdownSummary;

    return {
      generatedAt: new Date().toISOString(),
      mode: 'ai',
      headline:
        typeof parsed.headline === 'string' && parsed.headline.trim()
          ? parsed.headline.trim()
          : `已完成《${courseTitle}》课堂总结`,
      valueScore:
        typeof parsed.valueScore === 'number'
          ? Math.max(0, Math.min(100, Math.round(parsed.valueScore)))
          : 60,
      markdownSummary,
      keypoints: Array.isArray(parsed.keypoints)
        ? parsed.keypoints
            .filter((k) => k && typeof k.title === 'string')
            .slice(0, 8)
            .map((k) => ({ title: k.title.trim(), summary: String(k.summary ?? '').trim() }))
        : [],
      beacons: Array.isArray(parsed.beacons)
        ? parsed.beacons
            .filter((b) => b && typeof b.title === 'string')
            .slice(0, 5)
            .map((b) => ({ title: b.title.trim(), description: String(b.description ?? '').trim() }))
        : [],
      tasks: Array.isArray(parsed.tasks)
        ? parsed.tasks
            .filter((t) => t && typeof t.title === 'string')
            .slice(0, 6)
            .map((t) => ({
              title: t.title.trim(),
              kind: t.kind === 'deadline' || t.kind === 'event' ? t.kind : 'todo',
              timeHint: typeof t.timeHint === 'string' ? t.timeHint.trim() : undefined,
              snippet: String(t.snippet ?? '').trim(),
            }))
        : [],
    };
  } catch {
    return buildLocalLectureSummary({ courseTitle, durationSec, segments, alerts });
  }
}

/** 构造适合直接保存为 Obsidian `.md` 的完整课堂文档（含 YAML Frontmatter + 总结 + 折叠逐字稿） */
export function buildLectureObsidianMarkdown(params: {
  readonly courseTitle: string;
  readonly continentName: string;
  readonly citizenName: string;
  readonly startedAt: string;
  readonly durationSec: number;
  readonly summary: LectureSummaryReport;
  readonly alerts: readonly LectureKeypointAlert[];
  readonly segments: readonly LectureTranscriptSegment[];
}): string {
  const dateYmd = params.startedAt.slice(0, 10) || new Date().toISOString().slice(0, 10);
  const lines = [
    '---',
    `title: "${params.courseTitle.replace(/"/g, '\\"')}"`,
    `date: ${dateYmd}`,
    `subject: "${params.continentName.replace(/"/g, '\\"')}"`,
    `duration: "${formatLectureClock(params.durationSec)}"`,
    `value_score: ${params.summary.valueScore}`,
    `companion: "${params.citizenName.replace(/"/g, '\\"')}"`,
    'tags: [terra, lecture-note, 水课代听]',
    '---',
    '',
    `> [!abstract] 伴听居民「${params.citizenName}」一句话复盘`,
    `> ${params.summary.headline}（含金量评分：**${params.summary.valueScore}/100**）`,
    '',
    params.summary.markdownSummary,
    '',
  ];

  if (params.alerts.length > 0) {
    lines.push('---', '', '## 课中实时捕获的高光提醒', '');
    for (const al of params.alerts) {
      const icon = al.level === 'urgent' ? '🚨' : '⚡';
      lines.push(`- ${icon} \`[${formatLectureClock(al.elapsedSec)}]\` **${al.title}**：${al.snippet}`);
    }
    lines.push('');
  }

  if (params.segments.length > 0) {
    lines.push(
      '---',
      '',
      '<details>',
      `<summary>📜 展开完整课堂转写逐字稿（共 ${params.segments.length} 段）</summary>`,
      '',
      ...params.segments.map((s) => `- \`[${formatLectureClock(s.elapsedSec)}]\` ${s.text}`),
      '',
      '</details>',
    );
  }
  return lines.join('\n');
}

// ============================================================================
// 5. 全局单例「水课代听控制器」（关闭抽屉/切换场景不中断录音与提醒）
// ============================================================================

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: {
    readonly resultIndex: number;
    readonly results: {
      readonly length: number;
      readonly [idx: number]: {
        readonly isFinal: boolean;
        readonly 0?: { readonly transcript?: string };
      };
    };
  }) => void) | null;
  onerror: ((ev: { readonly error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

const INITIAL_STATE: LectureListenRuntimeState = {
  status: 'idle',
  captureMode: detectRuntimePlatform() === 'android' ? 'android_native' : 'desktop_mic',
  sessionId: '',
  courseTitle: '',
  continentId: null,
  continentName: '',
  citizenId: '',
  citizenName: 'Pammy',
  customKeywords: [],
  vibrateOnly: true,
  startedAtMs: 0,
  elapsedSec: 0,
  audioLevel: 0,
  statusNote: '随时待命：点击「开始水课代听」即可后台收音并实时提醒重点',
  lastError: null,
  skippedSilenceChunks: 0,
  transcribedChunks: 0,
  importProgress: 0,
  segments: [],
  alerts: [],
  summary: null,
  rollingOutline: '',
};

class LectureListenController {
  private state: LectureListenRuntimeState = INITIAL_STATE;
  private readonly listeners = new Set<() => void>();

  // 运行时资源句柄
  private currentSettings: AiResidentSettings = DEFAULT_AI_SETTINGS;
  private timerHandle: ReturnType<typeof setInterval> | null = null;
  private androidPollHandle: ReturnType<typeof setInterval> | null = null;
  private mediaStream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private scriptNode: ScriptProcessorNode | null = null;
  private pcmBuffers: Float32Array[] = [];
  private pcmTotalSamples = 0;
  private pcmSampleRate = 48_000;
  private speechRec: SpeechRecognitionLike | null = null;
  private lastAiInspectMs = 0;
  private lastAiInspectedSegCount = 0;
  private lastNormalAlertMs = 0;
  private pausedAccumMs = 0;
  private pauseStartedAtMs = 0;
  private nativeListenersBound = false;

  constructor() {
    this.bindAndroidNativeEvents();
  }

  getState = (): LectureListenRuntimeState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private emit(patch: Partial<LectureListenRuntimeState>): void {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) {
      fn();
    }
  }

  private bindAndroidNativeEvents(): void {
    if (this.nativeListenersBound || typeof window === 'undefined') return;
    this.nativeListenersBound = true;

    window.addEventListener('terra:lecture-event', () => {
      this.syncFromAndroidNativeSnapshot();
    });
    window.addEventListener('terra:android-resume', () => {
      if (isAndroidLectureNativeAvailable()) {
        this.syncFromAndroidNativeSnapshot();
      }
    });
  }

  /** 若 Android 原生服务正在后台代听（如重新打开 App 或解锁回前台），立刻同步完整转写与提醒 */
  syncFromAndroidNativeSnapshot(): void {
    if (!isAndroidLectureNativeAvailable()) return;
    const snap = getAndroidLectureListenSnapshot();
    if (!snap) return;
    if (!snap.running && this.state.status !== 'listening' && this.state.status !== 'paused') {
      return;
    }
    this.applyAndroidSnapshot(snap);
  }

  private applyAndroidSnapshot(snap: AndroidLectureNativeSnapshot): void {
    const mappedSegments: LectureTranscriptSegment[] = snap.segments.map(
      (s: AndroidLectureNativeSegment) => ({
        id: s.id,
        elapsedSec: s.elapsedSec,
        createdAt: s.createdAt,
        text: s.text,
        matchedKeywords: s.matchedKeywords,
      }),
    );
    const mappedAlerts: LectureKeypointAlert[] = snap.alerts.map(
      (a: AndroidLectureNativeAlert) => ({
        id: a.id,
        elapsedSec: a.elapsedSec,
        createdAt: a.createdAt,
        level: a.level === 'urgent' ? 'urgent' : 'important',
        source: a.source === 'ai' ? 'ai' : 'keyword',
        title: a.title,
        snippet: a.snippet,
        keywords: a.keywords,
      }),
    );

    this.emit({
      status: snap.running ? (snap.paused ? 'paused' : 'listening') : this.state.status,
      captureMode: 'android_native',
      courseTitle: snap.courseTitle || this.state.courseTitle,
      startedAtMs: snap.startedAtMs || this.state.startedAtMs,
      elapsedSec: snap.elapsedSec,
      audioLevel: snap.audioLevel,
      statusNote: snap.statusNote || this.state.statusNote,
      lastError: snap.lastError || null,
      skippedSilenceChunks: snap.skippedSilenceChunks,
      transcribedChunks: snap.transcribedChunks,
      segments: mappedSegments,
      alerts: mappedAlerts,
    });
  }

  async startListening(params: {
    readonly courseTitle: string;
    readonly continentId: string | null;
    readonly continentName: string;
    readonly citizenId: string;
    readonly citizenName: string;
    readonly customKeywords: readonly string[];
    readonly captureMode: LectureCaptureMode;
    readonly vibrateOnly: boolean;
    readonly settings: AiResidentSettings;
  }): Promise<{ readonly ok: boolean; readonly message: string }> {
    if (this.state.status === 'listening' || this.state.status === 'paused') {
      return { ok: false, message: '已有正在进行的水课代听任务，请先结束当前课堂' };
    }

    this.currentSettings = params.settings;
    const asrCfg = resolveEffectiveAsrConfig(params.settings);
    const title = params.courseTitle.trim() || `${params.continentName || '今日课程'} · 水课代听`;

    // 校验非 browser_speech 模式下的 ASR Key
    if (params.captureMode !== 'browser_speech' && asrCfg.presetId !== 'browser_speech') {
      if (!isAsrReady(params.settings)) {
        return {
          ok: false,
          message:
            '请先在「设置 → AI 与笔记 → 语音转文字 ASR」配置免费硅基流动 Key 或 DeepSeek Key（电脑端也可改选零 API 浏览器识别）',
        };
      }
    }

    const sessionId = generateUUID();
    const nowMs = Date.now();
    this.pausedAccumMs = 0;
    this.pauseStartedAtMs = 0;
    this.lastAiInspectMs = nowMs;
    this.lastAiInspectedSegCount = 0;
    this.lastNormalAlertMs = 0;

    // 1. Android 原生息屏后台录音模式
    if (params.captureMode === 'android_native' && isAndroidLectureNativeAvailable()) {
      if (!hasAndroidRecordAudioPermission()) {
        return {
          ok: false,
          message: '请先点击上方「授权麦克风」允许录音，再开启手机息屏后台代听',
        };
      }
      const llmReady = isAiApiConfigured(params.settings);
      const startRes = startAndroidLectureListen({
        courseTitle: title,
        citizenName: params.citizenName,
        asrEndpoint: asrCfg.endpoint,
        asrApiKey: asrCfg.apiKey,
        asrModel: asrCfg.model,
        asrPreset: asrCfg.presetId,
        llmBaseUrl: params.settings.baseUrl.trim(),
        llmApiKey: params.settings.apiKey.trim(),
        llmModel: params.settings.model.trim(),
        llmEnabled: llmReady,
        urgentKeywords: DEFAULT_URGENT_LECTURE_KEYWORDS,
        customKeywords: params.customKeywords,
        chunkSeconds: 22,
        vibrateOnly: params.vibrateOnly,
      });
      if (!startRes.ok) {
        return startRes;
      }

      this.emit({
        status: 'listening',
        captureMode: 'android_native',
        sessionId,
        courseTitle: title,
        continentId: params.continentId,
        continentName: params.continentName,
        citizenId: params.citizenId,
        citizenName: params.citizenName,
        customKeywords: params.customKeywords,
        vibrateOnly: params.vibrateOnly,
        startedAtMs: nowMs,
        elapsedSec: 0,
        audioLevel: 0,
        statusNote: '手机原生息屏代听已启动 · 可直接锁屏或切去其他 App',
        lastError: null,
        skippedSilenceChunks: 0,
        transcribedChunks: 0,
        segments: [],
        alerts: [],
        summary: null,
        rollingOutline: '',
      });
      this.startTimers(true);
      return { ok: true, message: '手机息屏后台代听已启动（锁屏也能实时震动提醒重点）' };
    }

    // 2. 电脑端零 API 浏览器语音识别模式
    if (params.captureMode === 'browser_speech' || asrCfg.presetId === 'browser_speech') {
      const ok = this.startBrowserSpeechRecognition();
      if (!ok) {
        return {
          ok: false,
          message: '当前环境不支持浏览器原生语音识别，请在设置中配置免费硅基流动 SenseVoice 或 DeepSeek ASR',
        };
      }
      this.emit({
        status: 'listening',
        captureMode: 'browser_speech',
        sessionId,
        courseTitle: title,
        continentId: params.continentId,
        continentName: params.continentName,
        citizenId: params.citizenId,
        citizenName: params.citizenName,
        customKeywords: params.customKeywords,
        vibrateOnly: params.vibrateOnly,
        startedAtMs: nowMs,
        elapsedSec: 0,
        audioLevel: 0.25,
        statusNote: '零 API 实时语音识别监听中（适合电脑端免费体验）',
        lastError: null,
        skippedSilenceChunks: 0,
        transcribedChunks: 0,
        segments: [],
        alerts: [],
        summary: null,
        rollingOutline: '',
      });
      this.requestDesktopNotificationPermissionIfNeeded();
      this.startTimers(false);
      return { ok: true, message: '已开启零 API 实时语音监听' };
    }

    // 3. 电脑端（或 Web）麦克风 / 系统网课音频切片模式
    try {
      let stream: MediaStream;
      if (params.captureMode === 'desktop_system') {
        if (!navigator.mediaDevices?.getDisplayMedia) {
          return { ok: false, message: '当前环境不支持网课系统音频捕获，请改用麦克风模式' };
        }
        stream = await navigator.mediaDevices.getDisplayMedia({
          audio: true,
          video: true,
        });
        // 仅保留音频轨，立即释放视频捕获轨避免性能开销
        for (const vTrack of stream.getVideoTracks()) {
          vTrack.stop();
          stream.removeTrack(vTrack);
        }
        if (stream.getAudioTracks().length === 0) {
          return {
            ok: false,
            message: '未捕获到系统/标签页音频，请在弹窗中勾选「共享音频」后重试',
          };
        }
      } else {
        if (!navigator.mediaDevices?.getUserMedia) {
          return { ok: false, message: '当前环境未提供麦克风 API' };
        }
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: false,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
      }

      const AudioCtxCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtxCtor) {
        stream.getTracks().forEach((t) => t.stop());
        return { ok: false, message: '当前环境不支持 Web AudioContext 音频编码' };
      }

      const ctx = new AudioCtxCtor();
      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);

      this.mediaStream = stream;
      this.audioCtx = ctx;
      this.scriptNode = processor;
      this.pcmBuffers = [];
      this.pcmTotalSamples = 0;
      this.pcmSampleRate = ctx.sampleRate;

      const chunkSampleLimit = Math.round(ctx.sampleRate * CHUNK_SECONDS_DESKTOP);
      let levelThrottle = 0;

      processor.onaudioprocess = (ev) => {
        if (this.state.status !== 'listening') return;
        const input = ev.inputBuffer.getChannelData(0);
        const copy = new Float32Array(input.length);
        copy.set(input);
        this.pcmBuffers.push(copy);
        this.pcmTotalSamples += copy.length;

        levelThrottle += 1;
        if (levelThrottle % 4 === 0) {
          const rms = computeRmsEnergy(copy);
          const normalized = Math.min(1, rms * 9);
          this.emit({ audioLevel: normalized });
        }

        if (this.pcmTotalSamples >= chunkSampleLimit) {
          this.flushDesktopPcmChunk();
        }
      };

      source.connect(processor);
      processor.connect(ctx.destination);

      this.emit({
        status: 'listening',
        captureMode: params.captureMode,
        sessionId,
        courseTitle: title,
        continentId: params.continentId,
        continentName: params.continentName,
        citizenId: params.citizenId,
        citizenName: params.citizenName,
        customKeywords: params.customKeywords,
        vibrateOnly: params.vibrateOnly,
        startedAtMs: nowMs,
        elapsedSec: 0,
        audioLevel: 0,
        statusNote:
          params.captureMode === 'desktop_system'
            ? '网课系统音频监听中 · 每 22 秒静音过滤切片转写'
            : '麦克风监听中 · 每 22 秒静音过滤切片转写',
        lastError: null,
        skippedSilenceChunks: 0,
        transcribedChunks: 0,
        segments: [],
        alerts: [],
        summary: null,
        rollingOutline: '',
      });
      this.requestDesktopNotificationPermissionIfNeeded();
      this.startTimers(false);
      return { ok: true, message: '水课代听已启动，正在监听讲课内容' };
    } catch (err) {
      return {
        ok: false,
        message: `无法打开音频采集：${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  private startBrowserSpeechRecognition(): boolean {
    if (typeof window === 'undefined') return false;
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) return false;
    try {
      const rec = new Ctor();
      rec.lang = 'zh-CN';
      rec.continuous = true;
      rec.interimResults = false;
      rec.onresult = (ev) => {
        if (this.state.status !== 'listening') return;
        for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
          const item = ev.results[i];
          if (item?.isFinal) {
            const text = cleanAsrTranscript(item[0]?.transcript ?? '');
            if (text) {
              void this.handleNewTranscriptText(text);
            }
          }
        }
      };
      rec.onerror = (ev) => {
        if (ev.error && ev.error !== 'no-speech' && ev.error !== 'aborted') {
          this.emit({ lastError: `语音识别提示：${ev.error}` });
        }
      };
      rec.onend = () => {
        if (this.state.status === 'listening' && this.state.captureMode === 'browser_speech') {
          try {
            rec.start();
          } catch {
            // ignore
          }
        }
      };
      rec.start();
      this.speechRec = rec;
      return true;
    } catch {
      return false;
    }
  }

  private startTimers(isAndroidNative: boolean): void {
    this.stopTimers();
    if (isAndroidNative) {
      this.androidPollHandle = setInterval(() => {
        this.syncFromAndroidNativeSnapshot();
      }, 2_500);
    } else {
      this.timerHandle = setInterval(() => {
        if (this.state.status !== 'listening') return;
        const elapsedSec = Math.max(
          0,
          Math.floor((Date.now() - this.state.startedAtMs - this.pausedAccumMs) / 1000),
        );
        this.emit({ elapsedSec });
      }, 1000);
    }
  }

  private stopTimers(): void {
    if (this.timerHandle) {
      clearInterval(this.timerHandle);
      this.timerHandle = null;
    }
    if (this.androidPollHandle) {
      clearInterval(this.androidPollHandle);
      this.androidPollHandle = null;
    }
  }

  togglePause(): void {
    if (this.state.status !== 'listening' && this.state.status !== 'paused') return;
    const nextPaused = this.state.status === 'listening';

    if (this.state.captureMode === 'android_native' && isAndroidLectureNativeAvailable()) {
      pauseAndroidLectureListen(nextPaused);
      this.emit({
        status: nextPaused ? 'paused' : 'listening',
        statusNote: nextPaused ? '已暂停收音（点击继续即可恢复）' : '已恢复息屏后台收音监听',
      });
      return;
    }

    if (nextPaused) {
      this.pauseStartedAtMs = Date.now();
      if (this.speechRec) {
        try {
          this.speechRec.stop();
        } catch {
          // ignore
        }
      }
      this.emit({
        status: 'paused',
        audioLevel: 0,
        statusNote: '已暂停收音（点击继续即可恢复）',
      });
    } else {
      if (this.pauseStartedAtMs > 0) {
        this.pausedAccumMs += Date.now() - this.pauseStartedAtMs;
        this.pauseStartedAtMs = 0;
      }
      if (this.state.captureMode === 'browser_speech' && this.speechRec) {
        try {
          this.speechRec.start();
        } catch {
          // ignore
        }
      }
      this.emit({
        status: 'listening',
        statusNote: '已恢复监听讲课内容',
      });
    }
  }

  private flushDesktopPcmChunk(): void {
    if (this.pcmBuffers.length === 0) return;
    const merged = new Float32Array(this.pcmTotalSamples);
    let offset = 0;
    for (const buf of this.pcmBuffers) {
      merged.set(buf, offset);
      offset += buf.length;
    }
    const sampleRate = this.pcmSampleRate;
    this.pcmBuffers = [];
    this.pcmTotalSamples = 0;

    const rms = computeRmsEnergy(merged);
    if (rms < VAD_RMS_THRESHOLD) {
      this.emit({
        skippedSilenceChunks: this.state.skippedSilenceChunks + 1,
        statusNote: `静音段已智能跳过（累计省流 ${this.state.skippedSilenceChunks + 1} 段）`,
      });
      return;
    }

    const wavBlob = encodeFloat32ToWavBlob(merged, sampleRate);
    void this.transcribeAndInspectDesktopChunk(wavBlob);
  }

  private async transcribeAndInspectDesktopChunk(wavBlob: Blob): Promise<void> {
    this.emit({ statusNote: '正在转写最新语音片段...' });
    const res = await transcribeAudioBlob(this.currentSettings, wavBlob, `terra_${Date.now()}.wav`);
    if (!res.ok) {
      this.emit({
        lastError: res.error ?? '片段转写失败',
        statusNote: '上一片段转写波动，继续监听中...',
      });
      return;
    }
    this.emit({
      transcribedChunks: this.state.transcribedChunks + 1,
      lastError: null,
      statusNote: res.text ? '已实时转写 · 持续监听中' : '未检测到有效人声 · 持续监听中',
    });
    if (res.text) {
      await this.handleNewTranscriptText(res.text);
    }
  }

  private async handleNewTranscriptText(text: string): Promise<void> {
    const elapsedSec =
      this.state.captureMode === 'android_native'
        ? this.state.elapsedSec
        : Math.max(
            0,
            Math.floor((Date.now() - this.state.startedAtMs - this.pausedAccumMs) / 1000),
          );
    const hit = matchLectureKeywords(text, this.state.customKeywords);
    const segment: LectureTranscriptSegment = {
      id: generateUUID(),
      elapsedSec,
      createdAt: new Date().toISOString(),
      text,
      matchedKeywords: hit.matched.length > 0 ? hit.matched : undefined,
    };

    const nextSegments = [...this.state.segments, segment];
    this.emit({ segments: nextSegments });

    // 第一级：0ms 本地关键词提醒（紧急词无冷却直达，普通词 75s 冷却）
    const now = Date.now();
    if (hit.level === 'urgent') {
      this.pushAlert({
        id: generateUUID(),
        elapsedSec,
        createdAt: new Date().toISOString(),
        level: 'urgent',
        source: 'keyword',
        title: `紧急信号：${hit.matched.slice(0, 3).join(' / ')}`,
        snippet: text.slice(0, 110),
        keywords: hit.matched,
      });
    } else if (hit.level === 'important' && now - this.lastNormalAlertMs >= NORMAL_ALERT_COOLDOWN_MS) {
      this.lastNormalAlertMs = now;
      this.pushAlert({
        id: generateUUID(),
        elapsedSec,
        createdAt: new Date().toISOString(),
        level: 'important',
        source: 'keyword',
        title: `重点词命中：${hit.matched.slice(0, 3).join(' / ')}`,
        snippet: text.slice(0, 110),
        keywords: hit.matched,
      });
    }

    // 第二级：AI 滑动窗口语义巡检（每 ~2.3 分钟且新增 >= 260 字时触发）
    const newSegs = nextSegments.slice(this.lastAiInspectedSegCount);
    const newText = newSegs.map((s) => s.text).join('\n');
    if (
      isAiApiConfigured(this.currentSettings) &&
      newText.length >= AI_INSPECT_MIN_CHARS &&
      now - this.lastAiInspectMs >= AI_INSPECT_INTERVAL_MS
    ) {
      this.lastAiInspectMs = now;
      this.lastAiInspectedSegCount = nextSegments.length;
      const aiRes = await runAiSlidingWindowInspect({
        settings: this.currentSettings,
        courseTitle: this.state.courseTitle,
        rollingOutline: this.state.rollingOutline,
        recentText: newText,
        customKeywords: this.state.customKeywords,
      });
      if (aiRes) {
        this.emit({ rollingOutline: aiRes.updatedOutline });
        if (aiRes.hasAlert) {
          const canAlert =
            aiRes.level === 'urgent' ||
            Date.now() - this.lastNormalAlertMs >= NORMAL_ALERT_COOLDOWN_MS;
          if (canAlert) {
            if (aiRes.level !== 'urgent') this.lastNormalAlertMs = Date.now();
            this.pushAlert({
              id: generateUUID(),
              elapsedSec,
              createdAt: new Date().toISOString(),
              level: aiRes.level,
              source: 'ai',
              title: aiRes.title,
              snippet: aiRes.snippet,
            });
          }
        }
      }
    }
  }

  private pushAlert(alert: LectureKeypointAlert): void {
    this.emit({ alerts: [alert, ...this.state.alerts] });
    const prefix =
      alert.level === 'urgent'
        ? `🚨 ${this.state.citizenName} 急拍了拍你`
        : `⚡ ${this.state.citizenName} 划了个重点`;
    const title = `${prefix} · ${alert.title}`;

    if (isAndroidLectureNativeAvailable()) {
      postAndroidLectureAlertNotification(title, alert.snippet, alert.level === 'urgent');
    } else {
      this.fireDesktopNotification(title, alert.snippet);
    }
  }

  private requestDesktopNotificationPermissionIfNeeded(): void {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission === 'default') {
      void Notification.requestPermission().catch(() => {});
    }
  }

  private fireDesktopNotification(title: string, body: string): void {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;
    try {
      new Notification(title, {
        body,
        silent: this.state.vibrateOnly,
      });
    } catch {
      // ignore
    }
  }

  private releaseDesktopAudio(): void {
    if (this.scriptNode) {
      try {
        this.scriptNode.disconnect();
      } catch {
        // ignore
      }
      this.scriptNode.onaudioprocess = null;
      this.scriptNode = null;
    }
    if (this.audioCtx) {
      try {
        void this.audioCtx.close();
      } catch {
        // ignore
      }
      this.audioCtx = null;
    }
    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      this.mediaStream = null;
    }
    if (this.speechRec) {
      try {
        this.speechRec.onend = null;
        this.speechRec.stop();
      } catch {
        // ignore
      }
      this.speechRec = null;
    }
  }

  /** 结束代听并自动生成结构化课堂总结与知识脉络，同时写入本地档案 */
  async stopAndSummarize(params: {
    readonly settings: AiResidentSettings;
    readonly citizen: HomelandCitizen | null;
    readonly attachedNotes?: readonly AttachedNotePayload[];
  }): Promise<LectureSessionRecord | null> {
    this.stopTimers();

    if (this.state.captureMode === 'android_native' && isAndroidLectureNativeAvailable()) {
      const finalSnap = stopAndroidLectureListen();
      if (finalSnap) {
        this.applyAndroidSnapshot(finalSnap);
      }
    } else {
      // 若桌面端还有超过 3 秒的未上传尾段，补刷一次转写
      if (this.pcmTotalSamples >= this.pcmSampleRate * 3) {
        const merged = new Float32Array(this.pcmTotalSamples);
        let offset = 0;
        for (const buf of this.pcmBuffers) {
          merged.set(buf, offset);
          offset += buf.length;
        }
        const rate = this.pcmSampleRate;
        this.pcmBuffers = [];
        this.pcmTotalSamples = 0;
        this.releaseDesktopAudio();
        if (computeRmsEnergy(merged) >= VAD_RMS_THRESHOLD) {
          await this.transcribeAndInspectDesktopChunk(encodeFloat32ToWavBlob(merged, rate));
        }
      } else {
        this.pcmBuffers = [];
        this.pcmTotalSamples = 0;
        this.releaseDesktopAudio();
      }
    }

    const snap = this.state;
    this.emit({
      status: 'summarizing',
      audioLevel: 0,
      statusNote: '正在梳理全堂课重点、知识脉络与作业事项...',
    });

    const summary = await generateLectureSummary({
      courseTitle: snap.courseTitle || '水课代听记录',
      continentName: snap.continentName || '通用学习',
      durationSec: snap.elapsedSec,
      segments: snap.segments,
      alerts: snap.alerts,
      settings: params.settings,
      citizen: params.citizen,
      attachedNotes: params.attachedNotes,
    });

    const record: LectureSessionRecord = {
      id: snap.sessionId || generateUUID(),
      courseTitle: snap.courseTitle || '水课代听记录',
      continentId: snap.continentId,
      continentName: snap.continentName || '通用学习',
      citizenId: snap.citizenId || params.citizen?.id || 'pammy',
      citizenName: snap.citizenName || params.citizen?.name || 'Pammy',
      startedAt: snap.startedAtMs
        ? new Date(snap.startedAtMs).toISOString()
        : new Date().toISOString(),
      endedAt: new Date().toISOString(),
      durationSec: snap.elapsedSec,
      customKeywords: snap.customKeywords,
      segments: snap.segments,
      alerts: snap.alerts,
      summary,
    };

    if (record.segments.length > 0 || record.alerts.length > 0) {
      saveLectureArchive(record);
    }

    this.emit({
      status: 'idle',
      summary,
      statusNote: `已完成《${record.courseTitle}》总结（含金量 ${summary.valueScore}/100）`,
    });
    return record;
  }

  /** 导入本地录音文件（mp3/m4a/wav/ogg/webm）切片转写并自动生成重点总结 */
  async importAudioFileAndSummarize(params: {
    readonly file: File;
    readonly courseTitle: string;
    readonly continentId: string | null;
    readonly continentName: string;
    readonly citizen: HomelandCitizen | null;
    readonly customKeywords: readonly string[];
    readonly settings: AiResidentSettings;
    readonly attachedNotes?: readonly AttachedNotePayload[];
  }): Promise<{ readonly ok: boolean; readonly record?: LectureSessionRecord; readonly error?: string }> {
    if (!isAsrReady(params.settings) || resolveEffectiveAsrConfig(params.settings).presetId === 'browser_speech') {
      return {
        ok: false,
        error: '导入录音文件需要先在设置中配置云端 ASR（如免费的硅基流动 SenseVoice 或 DeepSeek ASR）',
      };
    }

    const sessionId = generateUUID();
    const title =
      params.courseTitle.trim() ||
      params.file.name.replace(/\.[^.]+$/, '').slice(0, 36) ||
      '录音补听课程';

    this.emit({
      status: 'importing',
      sessionId,
      courseTitle: title,
      continentId: params.continentId,
      continentName: params.continentName,
      citizenId: params.citizen?.id ?? 'pammy',
      citizenName: params.citizen?.name ?? 'Pammy',
      customKeywords: params.customKeywords,
      startedAtMs: Date.now(),
      elapsedSec: 0,
      importProgress: 5,
      statusNote: `正在解析录音文件「${params.file.name}」...`,
      lastError: null,
      segments: [],
      alerts: [],
      summary: null,
      rollingOutline: '',
    });

    const segments: LectureTranscriptSegment[] = [];
    const alerts: LectureKeypointAlert[] = [];
    let totalDurationSec = 0;

    try {
      const arrayBuf = await params.file.arrayBuffer();
      const AudioCtxCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

      let decoded: AudioBuffer | null = null;
      if (AudioCtxCtor) {
        const ctx = new AudioCtxCtor();
        try {
          decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
        } catch {
          decoded = null;
        } finally {
          void ctx.close().catch(() => {});
        }
      }

      if (decoded) {
        totalDurationSec = Math.round(decoded.duration);
        const channelData = decoded.getChannelData(0);
        const sliceSec = 45;
        const samplesPerSlice = Math.round(decoded.sampleRate * sliceSec);
        const totalChunks = Math.max(1, Math.ceil(channelData.length / samplesPerSlice));

        for (let idx = 0; idx < totalChunks; idx += 1) {
          const startSample = idx * samplesPerSlice;
          const endSample = Math.min(channelData.length, startSample + samplesPerSlice);
          const slice = channelData.subarray(startSample, endSample);
          const elapsedSec = Math.round(idx * sliceSec);
          const progress = Math.min(88, Math.round(10 + ((idx + 1) / totalChunks) * 78));

          this.emit({
            elapsedSec: totalDurationSec,
            importProgress: progress,
            statusNote: `正在转写第 ${idx + 1}/${totalChunks} 段录音（${formatLectureClock(elapsedSec)}）...`,
          });

          if (computeRmsEnergy(slice) < VAD_RMS_THRESHOLD * 0.75) {
            continue;
          }
          const wav = encodeFloat32ToWavBlob(slice, decoded.sampleRate);
          const res = await transcribeAudioBlob(params.settings, wav, `import_${idx}.wav`);
          if (!res.ok) {
            this.emit({ lastError: res.error ?? '部分片段转写失败' });
            continue;
          }
          if (res.text) {
            const hit = matchLectureKeywords(res.text, params.customKeywords);
            const seg: LectureTranscriptSegment = {
              id: generateUUID(),
              elapsedSec,
              createdAt: new Date().toISOString(),
              text: res.text,
              matchedKeywords: hit.matched.length > 0 ? hit.matched : undefined,
            };
            segments.push(seg);
            if (hit.level) {
              alerts.push({
                id: generateUUID(),
                elapsedSec,
                createdAt: new Date().toISOString(),
                level: hit.level,
                source: 'keyword',
                title: `${hit.level === 'urgent' ? '高危信号' : '重点词'}：${hit.matched.slice(0, 3).join(' / ')}`,
                snippet: res.text.slice(0, 110),
                keywords: hit.matched,
              });
            }
            this.emit({ segments: [...segments], alerts: [...alerts].reverse() });
          }
        }
      } else {
        // 浏览器无法解码的音频格式（如部分 m4a/amr）：直接整文件提交给 ASR
        this.emit({
          importProgress: 45,
          statusNote: '正在上传原音频文件至 ASR 引擎转写...',
        });
        const res = await transcribeAudioBlob(params.settings, params.file, params.file.name);
        if (!res.ok) {
          this.emit({
            status: 'idle',
            lastError: res.error ?? '音频转写失败',
            statusNote: '导入转写失败',
          });
          return { ok: false, error: res.error ?? '音频转写失败' };
        }
        if (res.text) {
          const hit = matchLectureKeywords(res.text, params.customKeywords);
          segments.push({
            id: generateUUID(),
            elapsedSec: 0,
            createdAt: new Date().toISOString(),
            text: res.text,
            matchedKeywords: hit.matched.length > 0 ? hit.matched : undefined,
          });
          if (hit.level) {
            alerts.push({
              id: generateUUID(),
              elapsedSec: 0,
              createdAt: new Date().toISOString(),
              level: hit.level,
              source: 'keyword',
              title: `重点词：${hit.matched.slice(0, 3).join(' / ')}`,
              snippet: res.text.slice(0, 110),
              keywords: hit.matched,
            });
          }
        }
      }

      this.emit({
        status: 'summarizing',
        importProgress: 92,
        statusNote: '转写完成，正在生成重点摘要与知识脉络...',
      });

      const summary = await generateLectureSummary({
        courseTitle: title,
        continentName: params.continentName || '通用学习',
        durationSec: totalDurationSec,
        segments,
        alerts,
        settings: params.settings,
        citizen: params.citizen,
        attachedNotes: params.attachedNotes,
      });

      const record: LectureSessionRecord = {
        id: sessionId,
        courseTitle: title,
        continentId: params.continentId,
        continentName: params.continentName || '通用学习',
        citizenId: params.citizen?.id ?? 'pammy',
        citizenName: params.citizen?.name ?? 'Pammy',
        startedAt: new Date().toISOString(),
        endedAt: new Date().toISOString(),
        durationSec: totalDurationSec,
        customKeywords: params.customKeywords,
        segments,
        alerts,
        summary,
      };
      saveLectureArchive(record);

      this.emit({
        status: 'idle',
        importProgress: 100,
        summary,
        segments,
        alerts: [...alerts].reverse(),
        statusNote: `录音补听总结完成（含金量 ${summary.valueScore}/100）`,
      });
      return { ok: true, record };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.emit({
        status: 'idle',
        lastError: msg,
        statusNote: '录音导入失败',
      });
      return { ok: false, error: msg };
    }
  }

  loadArchiveIntoView(record: LectureSessionRecord): void {
    if (this.state.status === 'listening' || this.state.status === 'paused') return;
    this.emit({
      status: 'idle',
      sessionId: record.id,
      courseTitle: record.courseTitle,
      continentId: record.continentId,
      continentName: record.continentName,
      citizenId: record.citizenId,
      citizenName: record.citizenName,
      customKeywords: record.customKeywords,
      elapsedSec: record.durationSec,
      segments: record.segments,
      alerts: record.alerts,
      summary: record.summary,
      statusNote: `正在查看历史记录《${record.courseTitle}》`,
      lastError: null,
    });
  }

  clearFinishedView(): void {
    if (this.state.status === 'listening' || this.state.status === 'paused') return;
    this.emit({
      summary: null,
      segments: [],
      alerts: [],
      elapsedSec: 0,
      lastError: null,
      statusNote: INITIAL_STATE.statusNote,
    });
  }
}

export const lectureListenController = new LectureListenController();

export function useLectureListenState(): LectureListenRuntimeState {
  return useSyncExternalStore(
    lectureListenController.subscribe,
    lectureListenController.getState,
    lectureListenController.getState,
  );
}
