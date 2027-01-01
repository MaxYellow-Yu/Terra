import { getCitizenAffinityInfo, getCitizenLevelInfo } from '@/db/buildingCatalog';
import { getLocalDateString } from '@/db/mockStore';
import { isTaskRolledOver, isTaskScheduledOnDate } from '@/utils/bountyUrgency';
import {
  CITIZEN_PROFESSION_META,
  type AiBeaconSuggestion,
  type AiKeypointSuggestion,
  type AiProviderPresetId,
  type AiReminderOperation,
  type AiResidentSettings,
  type AiRolloverBreakdown,
  type AiScheduleProposal,
  type CityBounty,
  type Continent,
  type DailyActivityRecord,
  type DailyBriefingCache,
  type HomelandCitizen,
  type HomelandGranaryState,
  type ResidentActionBundle,
  type ResidentChatMessage,
  type SmartReminder,
  type WorldNode,
} from '@/types/world';

export type {
  AiBeaconSuggestion,
  AiKeypointSuggestion,
  AiReminderOperation,
  AiRolloverBreakdown,
  AiScheduleProposal,
  ResidentActionBundle,
  ResidentChatMessage,
};
import {
  fetchRecentObsidianChangedFiles,
  isObsidianConfigured,
} from './obsidianGitHubService';

function getActiveContextBounties(ctx: ResidentWorldContext): readonly CityBounty[] {
  const activeContinentIds = new Set(
    ctx.continents.filter((c) => !c.isDeleted).map((c) => c.id),
  );
  return ctx.bounties.filter(
    (b) =>
      !b.isDeleted &&
      b.status === 'active' &&
      (!b.continentId || activeContinentIds.has(b.continentId)),
  );
}

export interface AiProviderPreset {
  readonly id: AiProviderPresetId;
  readonly label: string;
  readonly badge: string;
  readonly baseUrl: string;
  readonly defaultModel: string;
  readonly suggestedModels: readonly string[];
  readonly note: string;
  readonly requiresKey: boolean;
}

export const AI_PROVIDER_PRESETS: readonly AiProviderPreset[] = [
  {
    id: 'siliconflow',
    label: '硅基流动 SiliconFlow',
    badge: '推荐·一鱼两吃',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'deepseek-ai/DeepSeek-V3',
    suggestedModels: [
      'deepseek-ai/DeepSeek-V3',
      'Qwen/Qwen2.5-7B-Instruct',
      'Qwen/Qwen2.5-32B-Instruct',
      'THUDM/glm-4-9b-chat',
    ],
    note: '国内直连、新号有免费额度，且同 1 个 Key 后续二期还能直接跑免费中文语音转文字（SenseVoiceSmall）！',
    requiresKey: true,
  },
  {
    id: 'deepseek',
    label: 'DeepSeek 官方',
    badge: '1M上下文·官配ASR',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-flash',
    suggestedModels: ['deepseek-flash', 'deepseek-v4-pro'],
    note: '官方最新 V4 系列（deepseek-flash 支持 1M 上下文与视觉、deepseek-v4-pro 适合深度推理），自动上下文缓存极省钱，且官方已提供语音转文字 /v1/tools/asr。',
    requiresKey: true,
  },
  {
    id: 'zhipu',
    label: '智谱 BigModel',
    badge: '有免费档',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4-flash',
    suggestedModels: ['glm-4-flash', 'glm-4-air', 'glm-4-plus'],
    note: '国内直连，glm-4-flash 长期提供免费额度，日常对话与纪要总结几乎 ¥0。',
    requiresKey: true,
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    badge: '超长上下文',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.5-flash',
    suggestedModels: ['gemini-2.5-flash', 'gemini-2.5-flash-lite'],
    note: 'Google AI Studio 免费额度极充裕、上下文极长，需可访问 Google 网络。',
    requiresKey: true,
  },
  {
    id: 'ollama',
    label: '本地 Ollama',
    badge: '永久 ¥0·离线',
    baseUrl: 'http://localhost:11434/v1',
    defaultModel: 'qwen2.5:7b',
    suggestedModels: ['qwen2.5:7b', 'gemma3:4b', 'llama3.2:latest'],
    note: '无需 API Key、彻底断网本地运行（仅限电脑端已安装并启动 Ollama 时可用）。',
    requiresKey: false,
  },
  {
    id: 'custom',
    label: '自定义 OpenAI 兼容接口',
    badge: '通用',
    baseUrl: '',
    defaultModel: '',
    suggestedModels: [],
    note: '任意兼容 /v1/chat/completions 的中转或自建服务均可接入。',
    requiresKey: true,
  },
];

export const DEFAULT_AI_SETTINGS: AiResidentSettings = {
  providerPreset: 'siliconflow',
  baseUrl: 'https://api.siliconflow.cn/v1',
  apiKey: '',
  model: 'deepseek-ai/DeepSeek-V3',
  asrProviderPreset: 'siliconflow',
  asrBaseUrl: 'https://api.siliconflow.cn/v1',
  asrApiKey: '',
  asrModel: 'FunAudioLLM/SenseVoiceSmall',
  obsidianRepo: '',
  obsidianBranch: 'main',
  obsidianToken: '',
  obsidianApiBase: '',
  continentFolders: {},
  obsidianWriteFolders: [],
};

export function getProviderPreset(id: AiProviderPresetId): AiProviderPreset {
  return AI_PROVIDER_PRESETS.find((p) => p.id === id) ?? AI_PROVIDER_PRESETS[0]!;
}

/** 判断用户是否已配置可用的远程/本地大模型接口 */
export function isAiApiConfigured(settings: AiResidentSettings | undefined): boolean {
  if (!settings) return false;
  const baseUrl = settings.baseUrl.trim();
  const model = settings.model.trim();
  if (!baseUrl || !model) return false;
  if (settings.providerPreset === 'ollama') {
    return true;
  }
  return settings.apiKey.trim().length >= 6;
}

export type ResidentActionIntent =
  | 'chat'
  | 'beacon'
  | 'keypoints'
  | 'schedule'
  | 'rollover'
  | 'reminder';

export interface AttachedNotePayload {
  readonly path: string;
  readonly name: string;
  readonly content: string;
}

export interface ResidentWorldContext {
  readonly citizen: HomelandCitizen;
  readonly activeContinent: Continent | null;
  readonly continents: readonly Continent[];
  readonly nodes: readonly WorldNode[];
  readonly bounties: readonly CityBounty[];
  readonly dailyStatsByDate: Readonly<Record<string, DailyActivityRecord>>;
  readonly granaryState?: HomelandGranaryState;
  readonly targetBounty?: CityBounty | null;
  readonly smartReminders?: readonly SmartReminder[];
}

const CHAT_HISTORY_STORAGE_KEY = 'terra-citizen-chats-v1';
const MAX_MESSAGES_PER_CITIZEN = 16;

function loadAllChats(): Record<string, ResidentChatMessage[]> {
  try {
    const raw = localStorage.getItem(CHAT_HISTORY_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, ResidentChatMessage[]>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function loadCitizenChatHistory(citizenId: string): ResidentChatMessage[] {
  return loadAllChats()[citizenId] ?? [];
}

export function saveCitizenChatHistory(
  citizenId: string,
  messages: readonly ResidentChatMessage[],
): void {
  try {
    const all = loadAllChats();
    all[citizenId] = messages.slice(-MAX_MESSAGES_PER_CITIZEN);
    localStorage.setItem(CHAT_HISTORY_STORAGE_KEY, JSON.stringify(all));
  } catch {
    // 忽略配额异常
  }
}

export function clearCitizenChatHistory(citizenId: string): void {
  try {
    const all = loadAllChats();
    delete all[citizenId];
    localStorage.setItem(CHAT_HISTORY_STORAGE_KEY, JSON.stringify(all));
  } catch {
    // ignore
  }
}

function addDaysYmd(baseYmd: string, offsetDays: number): string {
  const [y, m, d] = baseYmd.split('-').map(Number);
  const dt = new Date(y ?? 2026, (m ?? 1) - 1, (d ?? 1) + offsetDays);
  return getLocalDateString(dt);
}

function diffDaysYmd(fromYmd: string, toYmd: string): number {
  const [y1, m1, d1] = fromYmd.split('-').map(Number);
  const [y2, m2, d2] = toYmd.split('-').map(Number);
  const t1 = new Date(y1 ?? 2026, (m1 ?? 1) - 1, d1 ?? 1).getTime();
  const t2 = new Date(y2 ?? 2026, (m2 ?? 1) - 1, d2 ?? 1).getTime();
  return Math.round((t2 - t1) / 86_400_000);
}

function getPersonaVoice(citizen: HomelandCitizen): {
  readonly toneDesc: string;
  readonly greetingPrefix: string;
} {
  const prof = citizen.profession ?? 'novice';
  if (prof === 'scholar') {
    return {
      toneDesc: '博学温和、擅长苏格拉底式反问与梳理知识脉络，像一位贴心的资深学长/学姐。',
      greetingPrefix: '翻开星图笔记来看',
    };
  }
  if (prof === 'builder') {
    return {
      toneDesc: '务实干练、喜欢把大任务拆成可立刻动工的小步骤，说话带点工匠的爽朗劲儿。',
      greetingPrefix: '先把图纸拆清楚',
    };
  }
  if (prof === 'farmer') {
    return {
      toneDesc: '温柔耐心、注重细水长流与节奏感，经常提醒你稳扎稳打、别给自己太大压力。',
      greetingPrefix: '慢慢耕耘最稳当',
    };
  }
  if (prof === 'guardian') {
    return {
      toneDesc: '沉稳可靠、擅长帮你挡住拖延与干扰、直击最紧急的考点和截止日。',
      greetingPrefix: '守住最关键的防线',
    };
  }
  return {
    toneDesc: '朝气蓬勃、充满好奇心与陪伴感，像并肩在星海拓荒的好伙伴。',
    greetingPrefix: '我陪你一起捋一捋',
  };
}

function summarizeWorldContextForPrompt(
  ctx: ResidentWorldContext,
  attachedNotes: readonly AttachedNotePayload[],
): string {
  const todayYmd = getLocalDateString();
  const activeBounties = getActiveContextBounties(ctx);
  const todayBounties = activeBounties.filter((b) =>
    isTaskScheduledOnDate(b.scheduledDates, false, todayYmd, todayYmd),
  );
  const rolledOverBounties = activeBounties.filter((b) =>
    isTaskRolledOver(b.scheduledDates, false, todayYmd),
  );
  const activeNodes = ctx.nodes.filter((n) => !n.isDeleted);
  const continentNodes = ctx.activeContinent
    ? activeNodes.filter((n) => n.continentId === ctx.activeContinent!.id)
    : activeNodes;
  const recentAhas = activeNodes
    .flatMap((n) => n.ahaNotes.map((a) => ({ nodeTitle: n.title, content: a.content, at: a.createdAt })))
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 5);

  const lvl = getCitizenLevelInfo(ctx.citizen.exp);
  const aff = getCitizenAffinityInfo(ctx.citizen.affinity);
  const profMeta = CITIZEN_PROFESSION_META[ctx.citizen.profession ?? 'novice'];
  const tavernCount = Object.values(ctx.granaryState?.tavernMenu ?? {}).reduce(
    (s, n) => s + (n ?? 0),
    0,
  );

  const nowDate = new Date();
  const weekdayLabel = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][nowDate.getDay()] ?? '';
  const nowHm = `${String(nowDate.getHours()).padStart(2, '0')}:${String(nowDate.getMinutes()).padStart(2, '0')}`;
  const reminderLines = (ctx.smartReminders ?? [])
    .slice(0, 15)
    .map((r) => {
      const rule =
        r.kind === 'daily'
          ? `每日 ${r.dailyTime ?? '22:00'}`
          : r.kind === 'deadline'
            ? `截止 ${r.deadlineAt ?? ''}（每${r.intervalHours ?? 12}h低频）`
            : `活动 ${r.eventStartAt ?? ''}${r.eventEndAt ? `-${r.eventEndAt.slice(11, 16)}` : ''}（提前${(r.leadMinutes ?? [30, 10]).join('/')}分）`;
      return `[id:${r.id}] ${r.title} (${rule}${r.enabled ? '' : ',已暂停'})`;
    })
    .join('；');

  const lines: string[] = [
    `【当前时间】${todayYmd} ${nowHm}（${weekdayLabel}）`,
    `【你的身份】${ctx.citizen.name}（职业：${profMeta.label} · Lv.${lvl.level} ${lvl.title} · 亲密值 ${aff.affinity} ${aff.label} · 当前幸福度 ${Math.round(ctx.citizen.happiness ?? 80)}/100）`,
    `【性格风格】${getPersonaVoice(ctx.citizen).toneDesc}`,
    `【当前科目大陆】${ctx.activeContinent ? `${ctx.activeContinent.name}（共 ${continentNodes.length} 个节点，已点亮 ${continentNodes.filter((n) => n.status === 'lit').length} 个）` : `总览/母港（共 ${ctx.continents.filter((c) => !c.isDeleted).length} 片大陆）`}`,
    `【当前手机提醒列表(${(ctx.smartReminders ?? []).length})】${reminderLines || '暂无任何提醒事件'}`,
    `【今日排期任务(${todayBounties.length})】${todayBounties.slice(0, 5).map((b) => b.title).join('；') || '今日暂无排期赏金'}`,
    `【连续顺延未完成任务(${rolledOverBounties.length})】${rolledOverBounties.slice(0, 4).map((b) => `${b.title}(id:${b.id})`).join('；') || '无'}`,
    `【近期 Aha 顿悟笔记】${recentAhas.map((a) => `[${a.nodeTitle}] ${a.content.slice(0, 60)}`).join(' | ') || '暂无'}`,
    `【主城生活动态】暖灯小馆餐台存餐 ${tavernCount} 份，牧场牲畜 ${(ctx.granaryState?.pastureAnimals ?? []).length} 只${ctx.citizen.lastMealName ? `，你上顿刚吃了「${ctx.citizen.lastMealName}」` : ''}。`,
  ];

  if (attachedNotes.length > 0) {
    lines.push(`【用户引用的 Obsidian 笔记原文（共 ${Math.min(attachedNotes.length, 10)} 篇）】`);
    const targetNotes = attachedNotes.slice(0, 10);
    let remainingBudget = 24_000;
    for (let i = 0; i < targetNotes.length; i += 1) {
      const note = targetNotes[i]!;
      const leftCount = targetNotes.length - i;
      const perNoteCap = Math.max(1_200, Math.floor(remainingBudget / leftCount));
      const slice = note.content.slice(0, perNoteCap);
      remainingBudget = Math.max(0, remainingBudget - slice.length);
      lines.push(`--- 笔记《${note.name}》(${note.path}) ---\n${slice}`);
    }
  }

  return lines.join('\n');
}

export interface OpenAiChatOptions {
  readonly maxTokens?: number;
  readonly disableThinking?: boolean;
  readonly timeoutMs?: number;
}

export async function callOpenAiChat(
  settings: AiResidentSettings,
  messages: readonly { readonly role: 'system' | 'user' | 'assistant'; readonly content: string }[],
  options: OpenAiChatOptions = {},
): Promise<string> {
  const baseUrl = settings.baseUrl.trim().replace(/\/+$/, '');
  const modelName = settings.model.trim();
  const url = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (settings.apiKey.trim()) {
    headers.Authorization = `Bearer ${settings.apiKey.trim()}`;
  }

  const isDeepSeekOfficial = /api\.deepseek\.com/i.test(baseUrl);
  const isProOrReasoner = /(pro|reasoner|r1|qwq|o1|o3)/i.test(modelName);
  const maxTokens = options.maxTokens ?? (isProOrReasoner ? 6144 : 4096);
  const timeoutMs = options.timeoutMs ?? (isProOrReasoner ? 60_000 : 45_000);

  const payload: Record<string, unknown> = {
    model: modelName,
    messages,
    temperature: 0.65,
    max_tokens: maxTokens,
  };
  // DeepSeek V4 系列（deepseek-flash / deepseek-v4-pro）默认开启思考模式，
  // 对连通性测试、每日简报等轻量请求显式关闭思考，避免耗时过长或 token 全耗在 reasoning_content 中导致 content 为空
  if (isDeepSeekOfficial && options.disableThinking) {
    payload.thinking = { type: 'disabled' };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!resp.ok) {
      const errBody = await resp.text().catch(() => '');
      throw new Error(`HTTP ${resp.status}${errBody ? `: ${errBody.slice(0, 140)}` : ''}`);
    }
    const json = (await resp.json()) as {
      readonly choices?: readonly {
        readonly finish_reason?: string | null;
        readonly message?: {
          readonly content?: string | null;
          readonly reasoning_content?: string | null;
        };
      }[];
    };
    const choice = json.choices?.[0];
    const content = choice?.message?.content?.trim();
    if (!content) {
      const hasReasoning = Boolean(choice?.message?.reasoning_content?.trim());
      if (hasReasoning) {
        throw new Error(
          `模型仅返回思考过程未输出正文（finish_reason=${choice?.finish_reason ?? 'unknown'}，已自动适配增大上限，请重试）`,
        );
      }
      throw new Error('模型返回内容为空');
    }
    return content;
  } finally {
    clearTimeout(timeout);
  }
}

/** 测试 AI 模型连通性 */
export async function testAiConnection(
  settings: AiResidentSettings,
): Promise<{ readonly ok: boolean; readonly message: string; readonly latencyMs?: number }> {
  if (!isAiApiConfigured(settings)) {
    return {
      ok: false,
      message: '请先填写 Base URL、模型名称与 API Key（本地 Ollama 除外）',
    };
  }
  const start = Date.now();
  try {
    const reply = await callOpenAiChat(
      settings,
      [
        { role: 'system', content: '你是 Terra 拓荒主城的居民助手，请简短回复一句打招呼。' },
        { role: 'user', content: '连通性测试：请用不超过15个字回复“星海链路已连通”。' },
      ],
      { maxTokens: 512, disableThinking: true, timeoutMs: 25_000 },
    );
    const latencyMs = Date.now() - start;
    return {
      ok: true,
      latencyMs,
      message: `连接成功（${latencyMs}ms）：${reply.slice(0, 40)}`,
    };
  } catch (err) {
    const msg =
      err instanceof Error && err.name === 'AbortError'
        ? '请求超时（请检查网络或 Base URL）'
        : err instanceof Error
          ? err.message
          : String(err);
    return { ok: false, message: `连接失败：${msg}` };
  }
}

/** 从 AI 回复末尾提取 ```terra-actions ... ``` 结构化动作卡片，并保留干净自然语言正文 */
function parseStructuredAiReply(raw: string): {
  readonly text: string;
  readonly actions?: ResidentActionBundle;
} {
  const fenceRegex = /```terra-actions\s*([\s\S]*?)```/i;
  const match = raw.match(fenceRegex);
  if (!match) {
    return { text: raw.trim() };
  }
  const cleanText = raw.replace(fenceRegex, '').trim();
  try {
    const parsed = JSON.parse(match[1] ?? '{}') as ResidentActionBundle;
    return {
      text: cleanText || '已为你整理好下方可执行卡片，点击即可一键写入 Terra！',
      actions: parsed,
    };
  } catch {
    return { text: cleanText || raw.trim() };
  }
}

// ============================================================================
// 零 API 本地规则伴学引擎（未填 API Key 或离线/接口波动时无缝兜底，永久 ¥0）
// ============================================================================

function extractMarkdownSections(rawText: string): {
  readonly headings: string[];
  readonly keypoints: string[];
  readonly questions: string[];
} {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('---') && !l.startsWith('```'));

  const headings: string[] = [];
  const keypoints: string[] = [];
  const questions: string[] = [];
  const keyRegex =
    /(重点|考点|必考|注意|定义|定理|公式|结论|总结|核心|原则|步骤|区别|对比|作业|考试|DDL|TODO|记住|关键|意义|原因)/i;

  for (const line of lines) {
    if (/^#{1,4}\s+/.test(line)) {
      const clean = line.replace(/^#{1,4}\s+/, '').replace(/[*_`[\]]/g, '').trim();
      if (clean.length >= 2 && clean.length <= 42) {
        headings.push(clean);
      }
      continue;
    }
    const stripped = line
      .replace(/^[-*+]\s*(\[[ xX]\]\s*)?/, '')
      .replace(/^\d+[.、)]\s*/, '')
      .replace(/\[\[([^\]|]+)(\|([^\]]+))?\]\]/g, (_, p1: string, __: string, p3?: string) => p3 ?? p1)
      .trim();

    if (stripped.endsWith('？') || stripped.endsWith('?') || /^为什么|^如何|^怎么/.test(stripped)) {
      if (stripped.length >= 4 && stripped.length <= 60) {
        questions.push(stripped);
      }
    }
    if (
      keyRegex.test(stripped) ||
      /\*\*[^*]{2,30}\*\*/.test(line) ||
      /^[-*+]\s*\[ \]/.test(line)
    ) {
      const clean = stripped.replace(/[*_`]/g, '').trim();
      if (clean.length >= 5) {
        keypoints.push(clean.slice(0, 110));
      }
    }
  }

  return {
    headings: Array.from(new Set(headings)),
    keypoints: Array.from(new Set(keypoints)),
    questions: Array.from(new Set(questions)),
  };
}

function parseChineseScheduleRequest(
  userInput: string,
  todayYmd: string,
  existingBounties: readonly CityBounty[],
): AiScheduleProposal {
  const clean = userInput.trim();
  // 1. 解析截止日期（支持 明天/后天/N天后/M月D日/下周X）
  let deadlineOffset = 5;
  const relDaysMatch = clean.match(/(\d{1,2})\s*天后/);
  const monthDayMatch = clean.match(/(\d{1,2})\s*[月./-]\s*(\d{1,2})\s*[日号]?/);
  const weekdayMatch = clean.match(/(下周|本周|周|星期)([一二三四五六日天])/);

  if (clean.includes('今天') || clean.includes('今晚')) {
    deadlineOffset = 0;
  } else if (clean.includes('明天')) {
    deadlineOffset = 1;
  } else if (clean.includes('后天')) {
    deadlineOffset = 2;
  } else if (relDaysMatch) {
    deadlineOffset = Math.max(0, Math.min(30, Number(relDaysMatch[1]) || 3));
  } else if (monthDayMatch) {
    const now = new Date();
    const targetM = Number(monthDayMatch[1]);
    const targetD = Number(monthDayMatch[2]);
    let targetY = now.getFullYear();
    const cand = new Date(targetY, targetM - 1, targetD);
    if (cand.getTime() < now.getTime() - 86_400_000) {
      targetY += 1;
    }
    const targetYmd = getLocalDateString(new Date(targetY, targetM - 1, targetD));
    deadlineOffset = Math.max(0, Math.min(45, diffDaysYmd(todayYmd, targetYmd)));
  } else if (weekdayMatch) {
    const map: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0 };
    const targetDow = map[weekdayMatch[2] ?? '五'] ?? 5;
    const nowDow = new Date().getDay();
    let delta = (targetDow - nowDow + 7) % 7;
    if (weekdayMatch[1] === '下周') {
      delta = delta === 0 ? 7 : delta + (nowDow <= targetDow ? 7 : 0);
    } else if (delta === 0) {
      delta = 7;
    }
    deadlineOffset = Math.max(1, Math.min(21, delta));
  }

  const deadlineYmd = addDaysYmd(todayYmd, deadlineOffset);

  // 2. 提取子任务数量（如 "3章" / "2份实验"）
  const chapterCountMatch = clean.match(/(\d{1,2})\s*(章|节|篇|份|套|题|部分|讲)/);
  const count = chapterCountMatch
    ? Math.max(2, Math.min(6, Number(chapterCountMatch[1]) || 3))
    : 3;
  const unit = chapterCountMatch?.[2] ?? '阶段';

  // 提取任务核心标题
  const titleSeed = clean
    .replace(/帮我|排期|安排一下|安排到这几天|拆一下|拆解|拆成|一下|到这几天|下周[一二三四五六日天]|本周[一二三四五六日天]|明天|后天|\d+天后|\d+月\d+[日号]?/g, '')
    .replace(/^[，,。：:\s]+|[，,。：:\s]+$/g, '')
    .trim();
  const title = (titleSeed || '阶段冲刺学习计划').slice(0, 28);

  const subtasks: string[] = [];
  if (chapterCountMatch) {
    for (let i = 1; i <= count; i += 1) {
      subtasks.push(`完成第 ${i} ${unit}（核心要点梳理与练习）`);
    }
  } else {
    subtasks.push(`通览「${title}」范围并整理核心框架`);
    subtasks.push(`攻克「${title}」最核心的重点内容`);
    subtasks.push(`收尾复盘与自测检查`);
  }

  // 3. 在今日到截止日之间，优先避开已有排期较满的日期，均匀分配 2~4 天
  const loadByDate = new Map<string, number>();
  for (const b of existingBounties) {
    if (b.isDeleted || b.status !== 'active') continue;
    for (const d of b.scheduledDates ?? []) {
      loadByDate.set(d, (loadByDate.get(d) ?? 0) + 1);
    }
  }
  const candidateDates: string[] = [];
  for (let i = 0; i <= Math.min(deadlineOffset, 10); i += 1) {
    candidateDates.push(addDaysYmd(todayYmd, i));
  }
  const pickCount = Math.min(candidateDates.length, Math.max(1, Math.min(subtasks.length, 4)));
  const sortedByLoad = [...candidateDates].sort((a, b) => {
    const diff = (loadByDate.get(a) ?? 0) - (loadByDate.get(b) ?? 0);
    return diff !== 0 ? diff : a.localeCompare(b);
  });
  const scheduledDates = sortedByLoad.slice(0, pickCount).sort();

  return {
    title,
    description: `由居民根据「${clean.slice(0, 60)}」智能拆解并按日程负载均匀排期`,
    deadlineYmd,
    difficulty: count >= 4 ? 'hard' : count >= 3 ? 'medium' : 'easy',
    scheduledDates,
    subtasks,
  };
}

function runLocalResidentEngine(params: {
  readonly intent: ResidentActionIntent;
  readonly userInput: string;
  readonly ctx: ResidentWorldContext;
  readonly attachedNotes: readonly AttachedNotePayload[];
}): { readonly text: string; readonly actions?: ResidentActionBundle } {
  const { intent, userInput, ctx, attachedNotes } = params;
  const todayYmd = getLocalDateString();
  const voice = getPersonaVoice(ctx.citizen);
  const combinedSource = [
    userInput.trim(),
    ...attachedNotes.map((n) => `# ${n.name}\n${n.content}`),
  ]
    .filter(Boolean)
    .join('\n\n');
  const extracted = extractMarkdownSections(combinedSource);

  if (intent === 'beacon') {
    const beacons: AiBeaconSuggestion[] = [];
    for (const q of extracted.questions.slice(0, 3)) {
      beacons.push({
        title: q.slice(0, 24),
        description: `围绕「${q}」展开一次 15~25 分钟专注探索，厘清因果与核心例题。`,
      });
    }
    for (const h of extracted.headings) {
      if (beacons.length >= 3) break;
      beacons.push({
        title: `为什么/如何理解：${h}`.slice(0, 26),
        description: `结合笔记章节「${h}」，用自己的话复述核心原理并举 1 个反例或应用。`,
      });
    }
    if (beacons.length === 0) {
      const topic = (userInput.trim() || ctx.activeContinent?.name || '当前章节').slice(0, 18);
      beacons.push(
        {
          title: `核心概念：${topic}到底解决什么问题？`,
          description: '用 3 句话讲清楚它的前置背景、核心定义与适用边界。',
        },
        {
          title: `易错对比：${topic}常见误区与反例`,
          description: '列出 2 个最容易混淆的相近概念或典型错题坑点。',
        },
        {
          title: `最小实战：亲手推导/演练 1 道${topic}例题`,
          description: '合上讲义独立完成 1 道基础题，卡壳处直接记为 Aha 笔记。',
        },
      );
    }

    return {
      text: `${voice.greetingPrefix}！我从${attachedNotes.length > 0 ? `你引用的 ${attachedNotes.length} 篇 Obsidian 笔记与` : ''}这段内容里，帮你提炼了 **${beacons.length} 个可直接种下的观测灯塔问题**。点击下方卡片就能一键落盘到当前大陆！`,
      actions: { beacons },
    };
  }

  if (intent === 'keypoints') {
    const keypoints: AiKeypointSuggestion[] = [];
    for (const kp of extracted.keypoints.slice(0, 5)) {
      keypoints.push({
        title: kp.slice(0, 18) + (kp.length > 18 ? '…' : ''),
        summary: kp,
      });
    }
    if (keypoints.length < 3) {
      for (const h of extracted.headings) {
        if (keypoints.length >= 4) break;
        keypoints.push({
          title: h.slice(0, 22),
          summary: `核心板块「${h}」：建议先背核心定义与结论，跳过冗余铺垫。`,
        });
      }
    }
    if (keypoints.length === 0) {
      const snippet = userInput.trim().slice(0, 80);
      keypoints.push(
        {
          title: '先抓首尾结论',
          summary: snippet
            ? `已记录片段「${snippet}」——建议贴入完整 PPT 大纲或勾选 Obsidian 水课笔记，我将自动抽出考点句与标题结构。`
            : '请粘贴一段水课 PPT/讲义文字，或在上方 `@` 勾选 Obsidian 笔记，我立刻帮你划出考点与必做灯塔！',
        },
      );
    }

    const beacons: AiBeaconSuggestion[] = (
      extracted.headings.length > 0
        ? extracted.headings.slice(0, 2).map((h) => ({
            title: `速通考点：${h}`.slice(0, 24),
            description: `15 分钟速记「${h}」核心定义与考题套路即可通关！`,
          }))
        : [
            {
              title: `水课速通：${(attachedNotes[0]?.name ?? ctx.activeContinent?.name ?? '本节讲义').slice(0, 18)}`,
              description: '只看下方划出的核心考点，完成最小自测即可点亮！',
            },
          ]
    );

    return {
      text: `${voice.greetingPrefix}！这份材料里的“干货”我已经用本地规则帮你筛出来啦——共抽出 **${keypoints.length} 条核心要点** 和 **${beacons.length} 个最小速通灯塔**（配置 AI API Key 后还能获得更深度的跨段落提炼与考点押题哦）。`,
      actions: { keypoints, beacons },
    };
  }

  if (intent === 'schedule') {
    const proposal = parseChineseScheduleRequest(userInput, todayYmd, ctx.bounties);
    return {
      text: `${voice.greetingPrefix}！我结合你日程司当前的负载情况，帮你把这件事拆成了 **${proposal.subtasks.length} 个可执行子步骤**，并均匀排到了 **${proposal.scheduledDates.join('、')}**（截止 ${proposal.deadlineYmd}）。确认无误点下方按钮即可一键写入赏金与日程司！`,
      actions: { schedule: proposal },
    };
  }

  if (intent === 'rollover') {
    const rolledList = getActiveContextBounties(ctx).filter((b) =>
      isTaskRolledOver(b.scheduledDates, false, todayYmd),
    );
    const target = ctx.targetBounty ?? rolledList[0] ?? null;
    if (!target) {
      return {
        text: `好消息！你目前在日程司里**没有顺延积压的赏金任务**，节奏掌控得很稳！如果有任何感觉太大、不想开头的新任务，直接发给我帮你切成 15 分钟微小第一步吧。`,
      };
    }
    const microSteps = [
      `【5分钟热身】打开「${target.title}」相关资料，只列出 3 个必须交付的最小点`,
      `【15分钟破冰】只攻克「${target.title}」最核心/最容易开头的第一部分（不追求完美）`,
      `【15分钟收尾】补齐剩余主干并快速自检，完成后立刻打卡奖励自己`,
    ];
    return {
      text: `抱抱你，看到「${target.title}」已经顺延过啦——往往不是你懒，而是任务颗粒度太大让大脑抗拒启动。我帮你把它切成了 **3 个无痛 15 分钟小步骤**，今天只要做完第 1 步就算大胜利！点下方按钮直接写入该赏金的子任务：`,
      actions: {
        rolloverBreakdown: {
          bountyId: target.id,
          bountyTitle: target.title,
          microSteps,
        },
      },
    };
  }

  // 默认普通对话（本地上下文感知）
  const activeBounties = getActiveContextBounties(ctx);
  const todayBounties = activeBounties.filter((b) =>
    isTaskScheduledOnDate(b.scheduledDates, false, todayYmd, todayYmd),
  );
  const rolledCount = activeBounties.filter((b) =>
    isTaskRolledOver(b.scheduledDates, false, todayYmd),
  ).length;

  const noteMatchInfo =
    attachedNotes.length > 0
      ? `\n\n我已经读到你附上的 **${attachedNotes.map((n) => `《${n.name}》`).join('、')}**${extracted.headings.length > 0 ? `，里面包含章节：**${extracted.headings.slice(0, 4).join(' / ')}**` : ''}。你可以直接点上方「🏮 帮我提灯塔」或「⚡ 水课划重点」把它们一键转成灯塔与考点！`
      : '';

  // 本地中文自然语言提醒解析（支持每日定时 / 截止前低频 / 会议前提醒的增删改）
  const parseLocalReminderOps = (raw: string): readonly AiReminderOperation[] => {
    const clean = raw.trim();
    if (!clean) return [];
    const existing = ctx.smartReminders ?? [];
    const now = new Date();
    const curYear = now.getFullYear();

    const findMatchedReminder = (text: string): SmartReminder | null => {
      const lower = text.toLowerCase();
      for (const r of existing) {
        if (lower.includes(r.title.toLowerCase())) return r;
      }
      const keywords = text
        .replace(/删除|取消|删掉|移除|关掉|修改|更改|改成|改到|调整|提醒我|提醒|把|的|吧|一下/g, ' ')
        .split(/\s+/)
        .filter((k) => k.length >= 2);
      for (const r of existing) {
        if (keywords.some((k) => r.title.toLowerCase().includes(k.toLowerCase()))) return r;
      }
      return null;
    };

    const parseTimeHm = (text: string): string | null => {
      const m = /(早上|上午|中午|下午|傍晚|晚上|今晚|明晚|每晚)?\s*(\d{1,2})\s*(?:[:：](\d{1,2})|点半|点(\d{1,2})分?|点)/i.exec(
        text,
      );
      if (!m) return null;
      const period = m[1] ?? '';
      let h = Number(m[2]);
      let min = 0;
      if (m[0].includes('点半')) {
        min = 30;
      } else if (m[3]) {
        min = Number(m[3]);
      } else if (m[4]) {
        min = Number(m[4]);
      }
      if (h === 24) return '23:59';
      if (/下午|傍晚|晚上|今晚|明晚|每晚/.test(period) && h >= 1 && h <= 11) {
        h += 12;
      }
      if (h > 23) h = 23;
      if (min > 59) min = 59;
      return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
    };

    const parseTargetDateYmd = (text: string): string => {
      const md = /(\d{1,2})\s*[月./-]\s*(\d{1,2})\s*日?/.exec(text);
      if (md) {
        const mo = Number(md[1]);
        const da = Number(md[2]);
        if (mo >= 1 && mo <= 12 && da >= 1 && da <= 31) {
          let y = curYear;
          const candidate = new Date(y, mo - 1, da, 23, 59);
          if (candidate.getTime() < now.getTime() - 24 * 3600_000) {
            y += 1;
          }
          return `${y}-${String(mo).padStart(2, '0')}-${String(da).padStart(2, '0')}`;
        }
      }
      if (/后天/.test(text)) return addDaysYmd(todayYmd, 2);
      if (/明天|明早|明晚/.test(text)) return addDaysYmd(todayYmd, 1);
      return todayYmd;
    };

    // 1. 删除提醒
    if (/(删除|删掉|取消|移除|不要).*提醒|把.*提醒.*(删|取消|去掉)/.test(clean)) {
      const target = findMatchedReminder(clean);
      if (target) {
        return [{ action: 'delete', reminderId: target.id, matchTitle: target.title }];
      }
      return [];
    }

    // 2. 修改提醒
    if (/(修改|改成|改到|调整|更新|改为|暂停|开启).*提醒|把.*提醒.*(改|调|暂停|开启)/.test(clean)) {
      const target = findMatchedReminder(clean);
      if (target) {
        const nextHm = parseTimeHm(clean);
        const leadM = /提前\s*(\d+)\s*(?:分钟|分)/.exec(clean);
        const enabled = /暂停|关闭/.test(clean) ? false : /开启|启用|恢复/.test(clean) ? true : undefined;
        return [
          {
            action: 'update',
            reminderId: target.id,
            matchTitle: target.title,
            ...(enabled !== undefined ? { enabled } : {}),
            ...(target.kind === 'daily' && nextHm ? { dailyTime: nextHm } : {}),
            ...(target.kind === 'deadline' && nextHm
              ? { deadlineAt: `${parseTargetDateYmd(clean)}T${nextHm}` }
              : {}),
            ...(target.kind === 'event' && nextHm
              ? { eventStartAt: `${parseTargetDateYmd(clean)}T${nextHm}` }
              : {}),
            ...(leadM ? { leadMinutes: [Number(leadM[1])] } : {}),
          },
        ];
      }
    }

    // 3. 新建每日定时提醒
    if (/每天|每晚|每早|每日/.test(clean)) {
      const hm = parseTimeHm(clean) ?? '22:00';
      const title =
        clean
          .replace(/每天|每晚|每早|每日|晚上|早上|上午|下午|提醒我|提醒|帮我|加一个|新增|设置/g, '')
          .replace(/\d{1,2}\s*(?:[:：]\d{1,2}|点半|点\d{0,2}分?)/g, '')
          .replace(/[，。！？、,.\s]+/g, ' ')
          .trim()
          .slice(0, 28) || '每日定时事项';
      return [{ action: 'create', kind: 'daily', title, dailyTime: hm, enabled: true }];
    }

    // 4. 新建截止前低频提醒（如 "12.20 24点前要交某个报名"）
    if (/前要|之前|截止|DDL|报名|提交|上交|交作业|24点前/i.test(clean)) {
      const ymd = parseTargetDateYmd(clean);
      const hm = parseTimeHm(clean) ?? '23:59';
      const title =
        clean
          .replace(/帮我|提醒我|提醒|一下|加一个|新增|设置/g, '')
          .replace(/\d{1,2}\s*[月./-]\s*\d{1,2}\s*日?/g, '')
          .replace(/(?:今天|明天|后天)?\s*(?:晚上|下午|上午|早上)?\s*\d{1,2}\s*(?:[:：]\d{1,2}|点半|点\d{0,2}分?)\s*(?:之前|前|截止)?/g, '')
          .replace(/^要/, '')
          .trim()
          .slice(0, 32) || '截止待办提醒';
      return [
        {
          action: 'create',
          kind: 'deadline',
          title,
          deadlineAt: `${ymd}T${hm}`,
          intervalHours: 12,
          enabled: true,
        },
      ];
    }

    // 5. 新建会议/活动前提醒
    const ymd = parseTargetDateYmd(clean);
    const hm = parseTimeHm(clean) ?? '14:00';
    const title =
      clean
        .replace(/帮我|提醒我|提醒|加一个|新增|设置|参加|有个|有一个/g, '')
        .replace(/\d{1,2}\s*[月./-]\s*\d{1,2}\s*日?/g, '')
        .replace(/(?:今天|明天|后天|今晚|明晚)?\s*(?:晚上|下午|上午|早上)?\s*\d{1,2}\s*(?:[:：]\d{1,2}|点半|点\d{0,2}分?)\s*(?:到|-|~)?\s*(?:\d{1,2}\s*(?:[:：]\d{1,2}|点半|点\d{0,2}分?))?/g, '')
        .trim()
        .slice(0, 32) || '会议日程提醒';
    return [
      {
        action: 'create',
        kind: 'event',
        title,
        eventStartAt: `${ymd}T${hm}`,
        leadMinutes: [30, 10],
        enabled: true,
      },
    ];
  };

  if (intent === 'reminder') {
    const ops = parseLocalReminderOps(userInput);
    if (ops.length > 0) {
      return {
        text: `${voice.greetingPrefix}！我已经帮你把这条手机提醒安排妥当并同步到云端，手机端会按时给你发通知消息：`,
        actions: { reminderOps: ops },
      };
    }
    return {
      text: `请告诉我你想添加、修改还是删除哪条提醒呀～例如：\n- **每日定时**：「每天晚上10点提醒我洗澡」\n- **截止前低频**：「12.20 24点前提醒我交竞赛报名」\n- **会议前提醒**：「明天下午3点到4点有个组会提醒我」\n- **修改/删除**：「把洗澡提醒改成晚上10点半」或「删除报名提醒」`,
    };
  }

  // 若用户在普通聊天里提到了设置/修改/删除提醒，自动识别并执行提醒操作
  if (/提醒我|加.*提醒|设.*提醒|删.*提醒|取消.*提醒|改.*提醒|每天.*点|每晚.*点|24点前/.test(userInput)) {
    const ops = parseLocalReminderOps(userInput);
    if (ops.length > 0) {
      return {
        text: `${voice.greetingPrefix}！收到，我已经帮你自动更新了手机提醒列表，到点会在手机上发消息通知你：`,
        actions: { reminderOps: ops },
      };
    }
  }

  // 若用户在普通聊天里提到了排期/灯塔/划重点，主动给建议卡片
  if (/排期|安排|下周|明天|后天|截止/.test(userInput)) {
    const proposal = parseChineseScheduleRequest(userInput, todayYmd, ctx.bounties);
    return {
      text: `${voice.greetingPrefix}！听起来你想安排一项任务，我顺手帮你草拟了一份排期方案（截止 ${proposal.deadlineYmd}），可以直接一键写入日程司：`,
      actions: { schedule: proposal },
    };
  }

  return {
    text: `${voice.greetingPrefix}！我是 **${ctx.citizen.name}**（当前处于**零费用本地伴学模式**）。\n\n我看了眼你今天的星海进度：今日排期赏金 **${todayBounties.length} 项**${rolledCount > 0 ? `（含 ${rolledCount} 项顺延任务，需要我帮你拆小吗？）` : ''}${ctx.activeContinent ? `，当前所在「${ctx.activeContinent.name}」` : ''}。${noteMatchInfo}\n\n你可以直接点上方 4 个快捷伴学工具（提灯塔 / 水课划重点 / 一句话排期 / 顺延拆小），或在「设置 → AI 与笔记」填入大模型 Key 解锁完整深度对话！`,
  };
}

/** 发送居民对话（有 API 时走大模型 + 结构化动作卡片；无 API 或异常时自动无缝切换本地伴学引擎） */
export async function sendResidentDialogue(params: {
  readonly settings: AiResidentSettings | undefined;
  readonly intent: ResidentActionIntent;
  readonly userInput: string;
  readonly history: readonly ResidentChatMessage[];
  readonly ctx: ResidentWorldContext;
  readonly attachedNotes: readonly AttachedNotePayload[];
}): Promise<ResidentChatMessage> {
  const { settings, intent, userInput, history, ctx, attachedNotes } = params;
  const nowIso = new Date().toISOString();
  const msgId = `msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  if (!settings || !isAiApiConfigured(settings)) {
    const localRes = runLocalResidentEngine({ intent, userInput, ctx, attachedNotes });
    return {
      id: msgId,
      role: 'assistant',
      content: localRes.text,
      mode: 'local',
      actions: localRes.actions,
      createdAt: nowIso,
    };
  }

  const worldContext = summarizeWorldContextForPrompt(ctx, attachedNotes);
  const intentGuide: Record<ResidentActionIntent, string> = {
    chat: '用自然温暖、符合居民身份的口吻简短回复用户（控制在 260 字以内）。如果用户想添加/修改/删除手机提醒（如每天几点、某截止日前低频提醒、某会议前提醒），或适合生成灯塔、考点、排期、拆解顺延任务，请在回复末尾附上 ```terra-actions JSON```。',
    beacon:
      '帮助用户提出 2~4 个精准、启发式的「观测灯塔」问题（每个标题 ≤24 字，附简短探索指引），务必在回复末尾附上包含 "beacons" 数组的 ```terra-actions``` JSON 块。',
    keypoints:
      '帮用户快速提炼这份水课讲义/笔记：输出 3~5 条考试/作业核心考点（keypoints）以及 2~3 个最小速通灯塔（beacons），务必在回复末尾附上 ```terra-actions``` JSON 块。',
    schedule:
      '根据用户的自然语言描述与当前日程，拆解为 1 个包含 2~5 个可执行子任务的赏金计划并分配今日至截止日之间的排期日期（YYYY-MM-DD），务必在回复末尾附上包含 "schedule" 对象的 ```terra-actions``` JSON 块。',
    rollover: `针对顺延未完成任务${ctx.targetBounty ? `「${ctx.targetBounty.title}」(id:${ctx.targetBounty.id})` : ''}，先给一句温柔减压鼓励，再拆成 3 个 15 分钟即可启动的微小步骤，务必在回复末尾附上包含 "rolloverBreakdown" 对象的 \`\`\`terra-actions\`\`\` JSON 块。`,
    reminder:
      '用户正在管理手机通知提醒。结合【当前时间】和【当前手机提醒列表】，严格按用户需求生成 "reminderOps" 数组来自动添加(create)、修改(update)或删除(delete)提醒：每日定时用 kind="daily"+dailyTime("HH:mm")；截止前低频提醒用 kind="deadline"+deadlineAt("YYYY-MM-DDTHH:mm"，24点写23:59)+intervalHours(默认12)；会议/活动前提醒用 kind="event"+eventStartAt("YYYY-MM-DDTHH:mm")+可选eventEndAt+leadMinutes(默认[30,10])；修改/删除时务必填对应 reminderId 或 matchTitle。务必在回复末尾附上包含 "reminderOps" 的 ```terra-actions``` JSON 块。',
  };

  const systemPrompt = [
    `你是《拓荒 Terra》学习世界里的主城居民，正在与开拓者（用户）对话。`,
    worldContext,
    `【本次任务指令】${intentGuide[intent]}`,
    `【结构化动作格式】当需要提供可一键点击的卡片，或需要自动增删改手机提醒时，在回复最末尾附加一个 \`\`\`terra-actions 代码块，严格使用合法 JSON（不要注释），可选字段：`,
    `{"beacons":[{"title":"灯塔问题","description":"探索提示"}],"keypoints":[{"title":"考点标题","summary":"核心结论"}],"schedule":{"title":"任务名","description":"简介","deadlineYmd":"YYYY-MM-DD","difficulty":"medium","scheduledDates":["YYYY-MM-DD"],"subtasks":["步骤1","步骤2"]},"rolloverBreakdown":{"bountyId":"任务ID","bountyTitle":"任务名","microSteps":["15分钟步骤1","15分钟步骤2","15分钟步骤3"]},"reminderOps":[{"action":"create|update|delete","reminderId":"修改或删除时填现有ID","matchTitle":"修改或删除时可填标题关键词","kind":"daily|deadline|event","title":"提醒标题","note":"可选备注","enabled":true,"dailyTime":"22:00","repeatWeekdays":[],"deadlineAt":"2026-12-20T23:59","intervalHours":12,"eventStartAt":"2026-12-20T14:00","eventEndAt":"2026-12-20T15:30","leadMinutes":[30,10]}]}`,
  ].join('\n\n');

  const trimmedHistory = history.slice(-6).map((m) => ({
    role: m.role,
    content: m.content.slice(0, 500),
  }));

  try {
    const isFlashModel = /flash/i.test(settings.model);
    const rawReply = await callOpenAiChat(
      settings,
      [
        { role: 'system', content: systemPrompt },
        ...trimmedHistory,
        { role: 'user', content: userInput.trim() || '请按当前任务指令帮我整理。' },
      ],
      {
        maxTokens: isFlashModel ? 4096 : 6144,
        // 日常闲聊/排期/提醒在 flash 上关闭思考更秒回且省 token；提灯塔/划重点保留思考质量更高
        disableThinking:
          isFlashModel && (intent === 'chat' || intent === 'schedule' || intent === 'reminder'),
      },
    );
    const parsed = parseStructuredAiReply(rawReply);
    return {
      id: msgId,
      role: 'assistant',
      content: parsed.text,
      mode: 'ai',
      actions: parsed.actions,
      createdAt: nowIso,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    const localRes = runLocalResidentEngine({ intent, userInput, ctx, attachedNotes });
    return {
      id: msgId,
      role: 'assistant',
      content: localRes.text,
      mode: 'local',
      actions: localRes.actions,
      fallbackNotice: `AI 接口调用失败（${errMsg.slice(0, 80)}），已自动降级为本地伴学引擎响应`,
      createdAt: nowIso,
    };
  }
}

/** 生成伴读伙伴「每日纪要提醒」（按自然日缓存；无 API Key 时自动纯本地生成） */
export async function generateDailyBriefing(params: {
  readonly settings: AiResidentSettings | undefined;
  readonly ctx: ResidentWorldContext;
}): Promise<DailyBriefingCache> {
  const { settings, ctx } = params;
  const todayYmd = getLocalDateString();
  const yesterdayYmd = addDaysYmd(todayYmd, -1);
  const nowIso = new Date().toISOString();

  const activeBounties = getActiveContextBounties(ctx);
  const todayBounties = activeBounties.filter((b) =>
    isTaskScheduledOnDate(b.scheduledDates, false, todayYmd, todayYmd),
  );
  const rolledBounties = activeBounties.filter((b) =>
    isTaskRolledOver(b.scheduledDates, false, todayYmd),
  );
  const todayNodes = ctx.nodes.filter(
    (n) =>
      !n.isDeleted &&
      n.status !== 'lit' &&
      isTaskScheduledOnDate(n.scheduledDates, false, todayYmd, todayYmd),
  );
  const yestStat = ctx.dailyStatsByDate[yesterdayYmd];
  const recentAhas = ctx.nodes
    .filter((n) => !n.isDeleted)
    .flatMap((n) => n.ahaNotes.map((a) => ({ title: n.title, content: a.content, at: a.createdAt })))
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 3);

  const recentObsidian =
    settings && isObsidianConfigured(settings)
      ? await fetchRecentObsidianChangedFiles(settings, 4).catch(() => [])
      : [];

  const buildLocalBriefing = (): DailyBriefingCache => {
    const bullets: string[] = [];
    if (yestStat && yestStat.focusSeconds > 0) {
      const mins = Math.max(1, Math.round(yestStat.focusSeconds / 60));
      bullets.push(
        `昨日共专注 ${mins} 分钟，点亮 ${yestStat.litNodes.length} 座节点、完成 ${yestStat.completedBounties.length} 项赏金，节奏很棒！`,
      );
    } else if (recentAhas.length > 0) {
      bullets.push(
        `最近顿悟回顾：「${recentAhas[0]!.title}」— ${recentAhas[0]!.content.slice(0, 48)}`,
      );
    } else {
      bullets.push('新的一天开启啦，先挑 1 座小灯塔来一次 15 分钟轻松热身吧！');
    }

    if (todayBounties.length > 0 || todayNodes.length > 0) {
      const topNames = [
        ...todayBounties.slice(0, 2).map((b) => `赏金「${b.title}」`),
        ...todayNodes.slice(0, 2).map((n) => `节点「${n.title}」`),
      ].join('、');
      bullets.push(
        `今日日程共 ${todayBounties.length + todayNodes.length} 项（${topNames}）${rolledBounties.length > 0 ? `，其中 ${rolledBounties.length} 项为顺延任务，可让我帮你切成 15 分钟小步！` : '。'}`,
      );
    } else {
      bullets.push('今日星历日程比较宽松，可以自由推进主线大陆或顺手整理一门水课要点。');
    }

    if (recentObsidian.length > 0) {
      bullets.push(
        `Obsidian 近期改动：${recentObsidian.slice(0, 3).map((p) => `《${p.split('/').pop()?.replace(/\.md$/i, '')}》`).join('、')}，可以趁热打铁来聊聊并点亮对应灯塔！`,
      );
    } else {
      const tavernCount = Object.values(ctx.granaryState?.tavernMenu ?? {}).reduce(
        (s, n) => s + (n ?? 0),
        0,
      );
      bullets.push(
        tavernCount > 0
          ? `主城暖灯小馆还有 ${tavernCount} 份热腾腾的料理，大家精神满满陪你学习！`
          : '主城暖灯小馆餐台空了，专注间隙记得给居民们备几份美味料理哦。',
      );
    }

    return {
      dateYmd: todayYmd,
      citizenId: ctx.citizen.id,
      mode: 'local',
      headline: `${ctx.citizen.name} 的星海早安纪要`,
      bullets,
      obsidianHighlights: recentObsidian,
      updatedAt: nowIso,
    };
  };

  if (!settings || !isAiApiConfigured(settings)) {
    return buildLocalBriefing();
  }

  try {
    const prompt = [
      `你是用户的伴读伙伴「${ctx.citizen.name}」（${getPersonaVoice(ctx.citizen).toneDesc}）。`,
      `请根据以下今日数据，生成 1 句温暖标题（≤18字）和 3 条精炼行动提醒（每条 ≤45字），严格输出 JSON：{"headline":"...","bullets":["...","...","..."]}`,
      `昨日专注：${yestStat ? `${Math.round(yestStat.focusSeconds / 60)}分钟，点亮${yestStat.litNodes.length}节点` : '无记录'}`,
      `今日排期赏金(${todayBounties.length})：${todayBounties.slice(0, 4).map((b) => b.title).join('；') || '无'}`,
      `今日排期节点(${todayNodes.length})：${todayNodes.slice(0, 4).map((n) => n.title).join('；') || '无'}`,
      `顺延任务(${rolledBounties.length})：${rolledBounties.slice(0, 3).map((b) => b.title).join('；') || '无'}`,
      `最近 Aha：${recentAhas.map((a) => `${a.title}:${a.content.slice(0, 35)}`).join(' | ') || '无'}`,
      `Obsidian 最近改动笔记：${recentObsidian.join('、') || '未配置或无变动'}`,
    ].join('\n');

    const raw = await callOpenAiChat(
      settings,
      [
        { role: 'system', content: '你只输出合法 JSON 对象，不要附加 markdown 代码块标记以外的废话。' },
        { role: 'user', content: prompt },
      ],
      { maxTokens: 1024, disableThinking: true },
    );
    const cleaned = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    const parsed = JSON.parse(cleaned) as {
      readonly headline?: string;
      readonly bullets?: readonly string[];
    };
    if (parsed.headline && Array.isArray(parsed.bullets) && parsed.bullets.length > 0) {
      return {
        dateYmd: todayYmd,
        citizenId: ctx.citizen.id,
        mode: 'ai',
        headline: parsed.headline.slice(0, 28),
        bullets: parsed.bullets.slice(0, 3).map((b) => String(b).slice(0, 80)),
        obsidianHighlights: recentObsidian,
        updatedAt: nowIso,
      };
    }
    return buildLocalBriefing();
  } catch {
    return buildLocalBriefing();
  }
}
