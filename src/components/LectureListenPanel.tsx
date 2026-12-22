import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BookOpen,
  Check,
  Clock,
  Copy,
  Download,
  FileAudio,
  FolderGit2,
  History,
  Lock,
  MessageSquarePlus,
  Mic,
  Pause,
  Play,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { generateUUID } from '@/db/seedData';
import {
  detectRuntimePlatform,
  hasAndroidRecordAudioPermission,
  isAndroidLectureNativeAvailable,
  requestAndroidRecordAudioPermission,
} from '@/native/focusGuardBridge';
import {
  DEFAULT_AI_SETTINGS,
  isAiApiConfigured,
  saveCitizenChatHistory,
  type ResidentChatMessage,
} from '@/services/aiResidentService';
import {
  askResidentDuringLecture,
  buildLectureObsidianMarkdown,
  DEFAULT_URGENT_LECTURE_KEYWORDS,
  deleteLectureArchive,
  formatLectureClock,
  isAsrReady,
  lectureListenController,
  loadLectureArchives,
  resolveEffectiveAsrConfig,
  useLectureListenState,
  type LectureCaptureMode,
  type LectureExtractedTask,
  type LectureSessionRecord,
} from '@/services/lectureListenService';
import {
  getObsidianWriteAllowedFolders,
  isObsidianConfigured,
  writeObsidianNoteToGitHub,
} from '@/services/obsidianGitHubService';
import { useWorldStore } from '@/store/useWorldStore';
import type {
  AiBeaconSuggestion,
  Continent,
  HomelandCitizen,
  WorldNode,
} from '@/types/world';
import { ChatMarkdownContent } from './ChatMarkdownContent';

interface LectureListenPanelProps {
  readonly activeCitizen: HomelandCitizen | null;
  readonly activeContinent: Continent | null;
  readonly onPlantBeacons: (
    beacons: readonly AiBeaconSuggestion[],
    anchorCityId: string,
    targetContinent: Continent | null,
  ) => void;
  readonly onOpenAiSettings: () => void;
  readonly onSwitchToChat: () => void;
  readonly onToast: (msg: string) => void;
}

const EMPTY_NODES: readonly WorldNode[] = [];

export function LectureListenPanel({
  activeCitizen,
  activeContinent,
  onPlantBeacons,
  onOpenAiSettings,
  onSwitchToChat,
  onToast,
}: LectureListenPanelProps) {
  const lecture = useLectureListenState();
  const aiSettings = useWorldStore((s) => s.aiSettings ?? DEFAULT_AI_SETTINGS);
  const nodes = useWorldStore((s) => s.nodes ?? EMPTY_NODES);
  const residentChatHistories = useWorldStore((s) => s.residentChatHistories ?? {});
  const setResidentChatHistory = useWorldStore((s) => s.setResidentChatHistory);
  const addSmartReminder = useWorldStore((s) => s.addSmartReminder);

  const platform = detectRuntimePlatform();
  const androidNativeAvailable = isAndroidLectureNativeAvailable();
  const asrCfg = resolveEffectiveAsrConfig(aiSettings);
  const asrReady = isAsrReady(aiSettings);
  const aiReady = isAiApiConfigured(aiSettings);
  const obsidianReady = isObsidianConfigured(aiSettings);
  const writeAllowedFolders = useMemo(
    () => getObsidianWriteAllowedFolders(aiSettings),
    [aiSettings],
  );

  const continentCities = useMemo(() => {
    if (!activeContinent) return [];
    return nodes.filter(
      (n) => !n.isDeleted && n.continentId === activeContinent.id && n.nodeType === 'city',
    );
  }, [nodes, activeContinent]);

  const [courseTitle, setCourseTitle] = useState<string>(() =>
    activeContinent ? `${activeContinent.name} · 课堂代听` : '今日水课代听',
  );
  const [customKeywordsInput, setCustomKeywordsInput] = useState('点名, 期末, 作业, 实验');
  const [captureMode, setCaptureMode] = useState<LectureCaptureMode>(() => {
    if (androidNativeAvailable) return 'android_native';
    if (asrCfg.presetId === 'browser_speech') return 'browser_speech';
    return 'desktop_mic';
  });
  const [vibrateOnly, setVibrateOnly] = useState(true);
  const [recordGranted, setRecordGranted] = useState<boolean>(() =>
    androidNativeAvailable ? hasAndroidRecordAudioPermission() : true,
  );
  const [anchorCityId, setAnchorCityId] = useState<string>('');
  const [archives, setArchives] = useState<readonly LectureSessionRecord[]>(() =>
    loadLectureArchives(),
  );
  const [showArchives, setShowArchives] = useState(false);

  // 课中实时追问
  const [askInput, setAskInput] = useState('');
  const [asking, setAsking] = useState(false);
  const [askReply, setAskReply] = useState<string | null>(null);

  // Obsidian 白名单写入状态
  const [selectedWriteFolder, setSelectedWriteFolder] = useState<string>(
    () => writeAllowedFolders[0] ?? '',
  );
  const [writingObsidian, setWritingObsidian] = useState(false);
  const [writtenObsidianPath, setWrittenObsidianPath] = useState<string | null>(null);
  const [syncedToChat, setSyncedToChat] = useState(false);
  const [beaconsPlanted, setBeaconsPlanted] = useState(false);
  const [createdTaskIndices, setCreatedTaskIndices] = useState<ReadonlySet<number>>(
    () => new Set(),
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (lecture.status === 'idle' && activeContinent) {
      setCourseTitle((prev) =>
        !prev || prev.endsWith('· 课堂代听') || prev === '今日水课代听'
          ? `${activeContinent.name} · 课堂代听`
          : prev,
      );
    }
  }, [activeContinent?.id, lecture.status]);

  useEffect(() => {
    if (writeAllowedFolders.length > 0 && !writeAllowedFolders.includes(selectedWriteFolder)) {
      setSelectedWriteFolder(writeAllowedFolders[0]!);
    } else if (writeAllowedFolders.length === 0) {
      setSelectedWriteFolder('');
    }
  }, [writeAllowedFolders, selectedWriteFolder]);

  useEffect(() => {
    const onResume = () => {
      if (androidNativeAvailable) {
        setRecordGranted(hasAndroidRecordAudioPermission());
        lectureListenController.syncFromAndroidNativeSnapshot();
      }
    };
    window.addEventListener('terra:android-resume', onResume);
    return () => window.removeEventListener('terra:android-resume', onResume);
  }, [androidNativeAvailable]);

  useEffect(() => {
    if (lecture.status === 'listening') {
      transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [lecture.segments.length, lecture.status]);

  const parsedCustomKeywords = useMemo(
    () =>
      customKeywordsInput
        .split(/[,，、;\s]+/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 1)
        .slice(0, 12),
    [customKeywordsInput],
  );

  const handleRequestMicPermission = () => {
    const res = requestAndroidRecordAudioPermission();
    onToast(res.message);
    setTimeout(() => {
      setRecordGranted(hasAndroidRecordAudioPermission());
    }, 800);
  };

  const handleStartListen = async () => {
    setAskReply(null);
    setWrittenObsidianPath(null);
    setSyncedToChat(false);
    setBeaconsPlanted(false);
    setCreatedTaskIndices(new Set());

    const res = await lectureListenController.startListening({
      courseTitle,
      continentId: activeContinent?.id ?? null,
      continentName: activeContinent?.name ?? '通用学习',
      citizenId: activeCitizen?.id ?? 'pammy',
      citizenName: activeCitizen?.name ?? 'Pammy',
      customKeywords: parsedCustomKeywords,
      captureMode,
      vibrateOnly,
      settings: aiSettings,
    });
    onToast(res.message);
  };

  const handleStopAndSummarize = async () => {
    const rec = await lectureListenController.stopAndSummarize({
      settings: aiSettings,
      citizen: activeCitizen,
    });
    setArchives(loadLectureArchives());
    if (rec?.summary) {
      onToast(`✨ 课堂总结已生成（含金量 ${rec.summary.valueScore}/100）`);
    }
  };

  const handleImportAudioFile = async (file: File | null) => {
    if (!file) return;
    setWrittenObsidianPath(null);
    setSyncedToChat(false);
    setBeaconsPlanted(false);
    setCreatedTaskIndices(new Set());

    const res = await lectureListenController.importAudioFileAndSummarize({
      file,
      courseTitle,
      continentId: activeContinent?.id ?? null,
      continentName: activeContinent?.name ?? '通用学习',
      citizen: activeCitizen,
      customKeywords: parsedCustomKeywords,
      settings: aiSettings,
    });
    setArchives(loadLectureArchives());
    if (res.ok) {
      onToast('🎧 录音导入转写与重点总结完成！');
    } else if (res.error) {
      onToast(res.error);
    }
  };

  const handleAskNow = async () => {
    const q = askInput.trim();
    if (!q || asking) return;
    setAsking(true);
    try {
      const res = await askResidentDuringLecture({
        question: q,
        settings: aiSettings,
        citizen: activeCitizen,
        courseTitle: lecture.courseTitle || courseTitle,
        recentSegments: lecture.segments,
        rollingOutline: lecture.rollingOutline,
      });
      setAskReply(res.text);
      setAskInput('');
    } finally {
      setAsking(false);
    }
  };

  const fullMarkdownDoc = useMemo(() => {
    if (!lecture.summary) return '';
    return buildLectureObsidianMarkdown({
      courseTitle: lecture.courseTitle || courseTitle,
      continentName: lecture.continentName || activeContinent?.name || '通用学习',
      citizenName: lecture.citizenName || activeCitizen?.name || 'Pammy',
      startedAt: lecture.startedAtMs
        ? new Date(lecture.startedAtMs).toISOString()
        : new Date().toISOString(),
      durationSec: lecture.elapsedSec,
      summary: lecture.summary,
      alerts: lecture.alerts,
      segments: lecture.segments,
    });
  }, [lecture, courseTitle, activeContinent?.name, activeCitizen?.name]);

  const handleCopyMarkdown = async () => {
    if (!fullMarkdownDoc) return;
    try {
      await navigator.clipboard.writeText(fullMarkdownDoc);
      onToast('📋 完整课堂纪要（Markdown + 逐字稿）已复制到剪贴板');
    } catch {
      onToast('复制失败，请尝试导出 .md 文件');
    }
  };

  const handleDownloadMarkdown = () => {
    if (!fullMarkdownDoc) return;
    const dateStr = new Date().toISOString().slice(0, 10);
    const safeTitle = (lecture.courseTitle || courseTitle).replace(/[\\/:*?"<>|]+/g, '_').slice(0, 32);
    const blob = new Blob([fullMarkdownDoc], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `水课纪要_${dateStr}_${safeTitle}.md`;
    a.click();
    URL.revokeObjectURL(url);
    onToast('⬇️ 已导出 Markdown 课堂纪要文件');
  };

  const handleWriteToObsidian = async () => {
    if (!fullMarkdownDoc || !selectedWriteFolder || writingObsidian) return;
    setWritingObsidian(true);
    try {
      const dateStr = new Date().toISOString().slice(0, 10);
      const safeTitle = (lecture.courseTitle || courseTitle).replace(/[\\/:*?"<>|]+/g, '_').slice(0, 36);
      const res = await writeObsidianNoteToGitHub(aiSettings, {
        folder: selectedWriteFolder,
        fileName: `水课纪要_${dateStr}_${safeTitle}.md`,
        content: fullMarkdownDoc,
        commitMessage: `docs(terra): lecture summary ${safeTitle}`,
      });
      if (res.ok && res.path) {
        setWrittenObsidianPath(res.path);
        onToast(`📝 已安全写入 Obsidian 授权目录：${res.path}`);
      } else {
        onToast(res.error ?? '写入 Obsidian 失败');
      }
    } finally {
      setWritingObsidian(false);
    }
  };

  const handleSaveSummaryToCitizenChat = () => {
    if (!lecture.summary || !activeCitizen) return;
    const prev = residentChatHistories[activeCitizen.id] ?? [];
    const msg: ResidentChatMessage = {
      id: generateUUID(),
      role: 'assistant',
      mode: lecture.summary.mode,
      content: `### 🎙️ 《${lecture.courseTitle || courseTitle}》水课代听纪要\n\n> **${lecture.summary.headline}**（含金量 **${lecture.summary.valueScore}/100** · 代听时长 ${formatLectureClock(lecture.elapsedSec)}）\n\n${lecture.summary.markdownSummary}`,
      actions: {
        beacons: lecture.summary.beacons,
        keypoints: lecture.summary.keypoints,
      },
      contextContinentId: lecture.continentId ?? activeContinent?.id ?? null,
      contextContinentName: lecture.continentName || activeContinent?.name || undefined,
      createdAt: new Date().toISOString(),
    };
    const next = [...prev, msg].slice(-60);
    saveCitizenChatHistory(activeCitizen.id, next);
    setResidentChatHistory(activeCitizen.id, next);
    setSyncedToChat(true);
    onToast(`💬 已写入「${activeCitizen.name}」的多端同步聊天记录！`);
  };

  const handleCreateReminderForTask = (idx: number, task: LectureExtractedTask) => {
    const tomorrow = new Date(Date.now() + 86_400_000);
    const pad = (n: number) => String(n).padStart(2, '0');
    const defaultDateTime = `${tomorrow.getFullYear()}-${pad(tomorrow.getMonth() + 1)}-${pad(tomorrow.getDate())}T20:00`;

    if (task.kind === 'event') {
      addSmartReminder({
        title: task.title.slice(0, 32),
        note: `水课代听捕获：${task.snippet}${task.timeHint ? `（参考时间：${task.timeHint}）` : ''}`,
        kind: 'event',
        eventStartAt: defaultDateTime,
        leadMinutes: [30, 10],
        createdBy: 'ai',
      });
    } else {
      addSmartReminder({
        title: task.title.slice(0, 32),
        note: `水课代听捕获：${task.snippet}${task.timeHint ? `（参考截止：${task.timeHint}）` : ''}`,
        kind: 'deadline',
        deadlineAt: defaultDateTime,
        intervalHours: 12,
        createdBy: 'ai',
      });
    }
    setCreatedTaskIndices((prev) => new Set([...prev, idx]));
    onToast(`🔔 已加入手机智能提醒：「${task.title}」（可在右上角铃铛中微调时间）`);
  };

  const isRunning = lecture.status === 'listening' || lecture.status === 'paused';
  const isBusy = lecture.status === 'importing' || lecture.status === 'summarizing';

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-3 text-xs">
      {/* 1. 顶部 ASR & 麦克风就绪状态条 */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#F4EFE6]/12 bg-[#0B1224]/90 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <Mic className={`h-3.5 w-3.5 shrink-0 ${asrReady ? 'text-amber-300' : 'text-rose-300'}`} />
          <span className="truncate text-[11px] text-[#E2E8F0]">
            {asrReady
              ? `转写引擎：${asrCfg.model}${asrCfg.reusedChatKey ? '（复用对话Key）' : ''}`
              : '尚未配置语音转文字 ASR Key（可配免费硅基流动 SenseVoice）'}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {androidNativeAvailable && !recordGranted && (
            <button
              type="button"
              onClick={handleRequestMicPermission}
              className="rounded-lg bg-rose-500/25 px-2 py-1 text-[10.5px] font-semibold text-rose-100 ring-1 ring-rose-400/45 hover:bg-rose-500/35"
            >
              授权麦克风
            </button>
          )}
          <button
            type="button"
            onClick={onOpenAiSettings}
            className="inline-flex items-center gap-1 rounded-lg border border-[#F4EFE6]/15 bg-white/5 px-2 py-1 text-[10.5px] text-[#CBD5E1] hover:border-amber-400/45 hover:text-white"
          >
            <Settings className="h-3 w-3" />
            <span>ASR / 写入设置</span>
          </button>
        </div>
      </div>

      {/* 2. 正在代听 / 导入 / 总结中的实时控制台 */}
      {(isRunning || isBusy) && (
        <div className="space-y-3">
          {/* 实时状态卡 */}
          <div className="rounded-2xl border border-amber-400/35 bg-gradient-to-br from-[#161D35] to-[#0D1326] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="relative flex h-3 w-3 shrink-0 items-center justify-center">
                  {lecture.status === 'listening' ? (
                    <>
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400 opacity-75" />
                      <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-rose-500" />
                    </>
                  ) : (
                    <span className="inline-flex h-2.5 w-2.5 rounded-full bg-amber-400" />
                  )}
                </span>
                <span className="truncate text-sm font-bold text-white">
                  {lecture.courseTitle || courseTitle}
                </span>
              </div>
              <span className="font-mono text-base font-bold text-amber-200">
                {lecture.status === 'importing'
                  ? `${lecture.importProgress}%`
                  : formatLectureClock(lecture.elapsedSec)}
              </span>
            </div>

            {/* 实时音量条 / 导入进度条 */}
            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className={`h-full rounded-full transition-all duration-150 ${
                  lecture.status === 'listening'
                    ? 'bg-gradient-to-r from-amber-400 to-rose-400'
                    : 'bg-[#38BDF8]'
                }`}
                style={{
                  width: `${
                    lecture.status === 'importing'
                      ? lecture.importProgress
                      : lecture.status === 'summarizing'
                        ? 95
                        : Math.max(6, Math.round(lecture.audioLevel * 100))
                  }%`,
                }}
              />
            </div>

            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-[#CBD5E1]">
              <span>{lecture.statusNote}</span>
              <span className="font-mono text-[#94A3B8]">
                已转写 {lecture.transcribedChunks} 段 · 跳过静音 {lecture.skippedSilenceChunks} 段
              </span>
            </div>

            {lecture.lastError && (
              <div className="mt-2 rounded-xl border border-rose-400/35 bg-rose-500/12 px-2.5 py-1.5 text-[10.5px] text-rose-200">
                ⚠️ {lecture.lastError}
              </div>
            )}

            {isRunning && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => lectureListenController.togglePause()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#F4EFE6]/18 bg-white/8 px-3 py-2 text-xs font-semibold text-white hover:bg-white/15"
                >
                  {lecture.status === 'paused' ? (
                    <>
                      <Play className="h-3.5 w-3.5 text-emerald-300" />
                      <span>继续代听</span>
                    </>
                  ) : (
                    <>
                      <Pause className="h-3.5 w-3.5 text-amber-300" />
                      <span>暂停收音</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => void handleStopAndSummarize()}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-amber-500 to-rose-500 px-3.5 py-2 text-xs font-bold text-[#070B16] shadow-lg transition hover:brightness-110"
                >
                  <Square className="h-3 w-3 fill-current" />
                  <span>下课 · 结束代听并生成总结</span>
                </button>
              </div>
            )}
          </div>

          {/* 实时重点提醒流 */}
          <div className="rounded-2xl border border-[#F4EFE6]/12 bg-[#0B1224]/85 p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="flex items-center gap-1.5 font-bold text-amber-200">
                <Zap className="h-3.5 w-3.5" />
                <span>实时重点与考勤提醒（{lecture.alerts.length}）</span>
              </span>
              <span className="text-[10px] text-[#94A3B8]">
                {vibrateOnly ? '🔇 静音震动守护' : '🔔 通知守护'}
              </span>
            </div>
            {lecture.alerts.length === 0 ? (
              <p className="text-[11px] text-[#94A3B8]">
                暂未命中重点词或隐性考点，你可以安心做别的事，讲到「点名 / 必考 / 作业 / 核心公式」时会立刻拍你。
              </p>
            ) : (
              <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                {lecture.alerts.map((al) => (
                  <div
                    key={al.id}
                    className={`rounded-xl border px-2.5 py-2 ${
                      al.level === 'urgent'
                        ? 'border-rose-400/45 bg-rose-500/14'
                        : 'border-amber-400/35 bg-amber-500/10'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-white">
                        {al.level === 'urgent' ? '🚨' : '⚡'} {al.title}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-[#CBD5E1]">
                        [{formatLectureClock(al.elapsedSec)}] · {al.source === 'ai' ? 'AI语义' : '词库'}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-[#E2E8F0]/90">
                      {al.snippet}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 课中随时追问居民 */}
          {isRunning && (
            <div className="rounded-2xl border border-[#38BDF8]/25 bg-[#0A1428]/90 p-3">
              <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold text-[#BAE6FD]">
                <Sparkles className="h-3.5 w-3.5 text-[#38BDF8]" />
                <span>刚才走神没听懂？带着最近 5 分钟原话直接问 {activeCitizen?.name ?? 'Pammy'}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={askInput}
                  onChange={(e) => setAskInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleAskNow();
                    }
                  }}
                  placeholder="如：刚才老师讲的那个公式什么意思？"
                  className="min-w-0 flex-1 rounded-xl border border-[#F4EFE6]/16 bg-[#070B16] px-2.5 py-1.5 text-xs text-white placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={asking || !askInput.trim()}
                  onClick={() => void handleAskNow()}
                  className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-[#38BDF8]/25 px-3 py-1.5 text-xs font-semibold text-[#E0F2FE] ring-1 ring-[#38BDF8]/45 hover:bg-[#38BDF8]/35 disabled:opacity-45"
                >
                  <Send className="h-3 w-3" />
                  <span>{asking ? '思考中' : '秒问'}</span>
                </button>
              </div>
              {askReply && (
                <div className="mt-2 rounded-xl border border-[#38BDF8]/25 bg-[#070C1A] p-2.5">
                  <ChatMarkdownContent content={askReply} />
                </div>
              )}
            </div>
          )}

          {/* 实时滚动逐字稿 */}
          <div className="rounded-2xl border border-[#F4EFE6]/10 bg-[#080E1E]/85 p-3">
            <div className="mb-2 flex items-center justify-between text-[11px] font-semibold text-[#CBD5E1]">
              <span>📜 实时课堂转写（{lecture.segments.length} 段）</span>
              <span className="text-[10px] text-[#94A3B8]">
                {lecture.captureMode === 'android_native'
                  ? '原生息屏后台录制中'
                  : '每 22 秒自动切片'}
              </span>
            </div>
            {lecture.segments.length === 0 ? (
              <p className="text-[11px] text-[#64748B]">等待老师讲出第一段语音（约 20 秒出首条字幕）...</p>
            ) : (
              <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1 text-[11px]">
                {lecture.segments.map((seg) => (
                  <div
                    key={seg.id}
                    className={`rounded-lg px-2 py-1.5 leading-relaxed ${
                      seg.matchedKeywords?.length
                        ? 'border border-amber-400/30 bg-amber-500/10 text-white'
                        : 'bg-white/[0.03] text-[#CBD5E1]'
                    }`}
                  >
                    <span className="mr-1.5 font-mono text-[10px] text-[#94A3B8]">
                      [{formatLectureClock(seg.elapsedSec)}]
                    </span>
                    <span>{seg.text}</span>
                  </div>
                ))}
                <div ref={transcriptEndRef} />
              </div>
            )}
          </div>
        </div>
      )}

      {/* 3. 空闲态：课后总结报告（若刚结束或正在查看历史） */}
      {!isRunning && !isBusy && lecture.summary && (
        <div className="mb-3 space-y-3">
          <div className="rounded-2xl border border-emerald-400/35 bg-gradient-to-br from-[#0F1F2E] to-[#0B1224] p-3.5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-1.5 text-sm font-bold text-white">
                  <Sparkles className="h-4 w-4 text-emerald-300" />
                  <span>《{lecture.courseTitle || courseTitle}》课后总结</span>
                </div>
                <p className="mt-1 text-[11.5px] text-emerald-200">{lecture.summary.headline}</p>
              </div>
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-emerald-500/20 px-2.5 py-0.5 font-mono text-[11px] font-bold text-emerald-200 ring-1 ring-emerald-400/35">
                  含金量 {lecture.summary.valueScore}/100
                </span>
                <button
                  type="button"
                  onClick={() => lectureListenController.clearFinishedView()}
                  className="rounded-lg border border-[#F4EFE6]/15 px-2 py-0.5 text-[10.5px] text-[#94A3B8] hover:text-white"
                >
                  新开一堂课
                </button>
              </div>
            </div>

            <div className="mt-2.5 max-h-[38vh] overflow-y-auto rounded-xl border border-[#F4EFE6]/10 bg-[#070C1A]/85 p-3">
              <ChatMarkdownContent content={lecture.summary.markdownSummary} />
            </div>

            {/* 捕获的作业/小测一键建提醒 */}
            {lecture.summary.tasks.length > 0 && (
              <div className="mt-3 space-y-1.5 rounded-xl border border-amber-400/25 bg-amber-500/8 p-2.5">
                <div className="text-[11px] font-bold text-amber-200">
                  📌 捕获到 {lecture.summary.tasks.length} 项课堂作业 / 小测事项
                </div>
                {lecture.summary.tasks.map((task, idx) => {
                  const done = createdTaskIndices.has(idx);
                  return (
                    <div
                      key={`${task.title}-${idx}`}
                      className="flex items-center justify-between gap-2 rounded-lg bg-[#080E1E]/80 px-2.5 py-1.5"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-white">{task.title}</div>
                        <div className="truncate text-[10px] text-[#94A3B8]">
                          {task.timeHint ? `时间线索：${task.timeHint} · ` : ''}
                          {task.snippet}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={done}
                        onClick={() => handleCreateReminderForTask(idx, task)}
                        className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[10.5px] font-semibold transition ${
                          done
                            ? 'bg-emerald-500/20 text-emerald-200'
                            : 'bg-amber-500/25 text-amber-100 ring-1 ring-amber-400/40 hover:bg-amber-500/35'
                        }`}
                      >
                        {done ? <Check className="h-3 w-3" /> : <Bell className="h-3 w-3" />}
                        <span>{done ? '已加提醒' : '建手机提醒'}</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {/* 一键种灯塔（含关联城邦） */}
            {lecture.summary.beacons.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#38BDF8]/25 bg-[#081326] px-2.5 py-2">
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-[#BAE6FD]">
                    🏮 提炼 {lecture.summary.beacons.length} 座推荐灯塔
                  </span>
                  {continentCities.length > 0 && (
                    <select
                      value={anchorCityId}
                      onChange={(e) => setAnchorCityId(e.target.value)}
                      className="max-w-[140px] rounded-lg border border-[#F4EFE6]/15 bg-[#070B16] px-2 py-0.5 text-[10.5px] text-[#CBD5E1]"
                    >
                      <option value="">大陆自由落位</option>
                      {continentCities.map((c) => (
                        <option key={c.id} value={c.id}>
                          环绕：{c.title}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <button
                  type="button"
                  disabled={beaconsPlanted}
                  onClick={() => {
                    onPlantBeacons(lecture.summary!.beacons, anchorCityId, activeContinent);
                    setBeaconsPlanted(true);
                  }}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold ${
                    beaconsPlanted
                      ? 'bg-emerald-500/20 text-emerald-200'
                      : 'bg-[#38BDF8]/25 text-[#E0F2FE] ring-1 ring-[#38BDF8]/45 hover:bg-[#38BDF8]/35'
                  }`}
                >
                  {beaconsPlanted ? <Check className="h-3 w-3" /> : <BookOpen className="h-3 w-3" />}
                  <span>{beaconsPlanted ? '已种下灯塔' : '一键种入当前大陆'}</span>
                </button>
              </div>
            )}

            {/* 安全写入 Obsidian 白名单目录 */}
            <div className="mt-3 rounded-xl border border-violet-400/25 bg-[#101028]/90 p-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[11px] font-bold text-violet-200">
                  {writeAllowedFolders.length > 0 ? (
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-300" />
                  ) : (
                    <Lock className="h-3.5 w-3.5 text-amber-300" />
                  )}
                  <span>写入 Obsidian 仓库（仅限设置中授权的白名单目录）</span>
                </span>
              </div>

              {!obsidianReady || writeAllowedFolders.length === 0 ? (
                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-[#94A3B8]">
                  <span>
                    {!obsidianReady
                      ? '尚未配置 Obsidian GitHub 仓库与 Token。'
                      : '出于权限安全保护，当前未授权任何写入目录（全库只读）。'}
                  </span>
                  <button
                    type="button"
                    onClick={onOpenAiSettings}
                    className="rounded-lg bg-violet-500/25 px-2.5 py-1 text-[10.5px] font-semibold text-violet-100 ring-1 ring-violet-400/40 hover:bg-violet-500/35"
                  >
                    去设置授权写入目录
                  </button>
                </div>
              ) : (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <select
                    value={selectedWriteFolder}
                    onChange={(e) => setSelectedWriteFolder(e.target.value)}
                    className="min-w-0 flex-1 rounded-lg border border-violet-400/30 bg-[#070B16] px-2.5 py-1.5 text-[11px] text-white"
                  >
                    {writeAllowedFolders.map((dir) => (
                      <option key={dir} value={dir}>
                        📁 {dir}/
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={writingObsidian || !selectedWriteFolder}
                    onClick={() => void handleWriteToObsidian()}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-violet-500/30 px-3 py-1.5 text-[11px] font-semibold text-violet-100 ring-1 ring-violet-400/45 hover:bg-violet-500/40 disabled:opacity-45"
                  >
                    <FolderGit2 className="h-3.5 w-3.5" />
                    <span>{writingObsidian ? '推送中...' : '写入授权目录'}</span>
                  </button>
                </div>
              )}
              {writtenObsidianPath && (
                <div className="mt-1.5 text-[10.5px] text-emerald-300">
                  ✅ 已写入：`{writtenObsidianPath}`
                </div>
              )}
            </div>

            {/* 通用沉淀工具条 */}
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={syncedToChat || !activeCitizen}
                onClick={handleSaveSummaryToCitizenChat}
                className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-semibold ${
                  syncedToChat
                    ? 'bg-emerald-500/20 text-emerald-200'
                    : 'bg-white/10 text-white hover:bg-white/15'
                }`}
              >
                {syncedToChat ? (
                  <Check className="h-3.5 w-3.5" />
                ) : (
                  <MessageSquarePlus className="h-3.5 w-3.5 text-[#38BDF8]" />
                )}
                <span>{syncedToChat ? '已同步至居民聊天' : '存入聊天流（跨端同步）'}</span>
              </button>

              {syncedToChat && (
                <button
                  type="button"
                  onClick={onSwitchToChat}
                  className="rounded-xl border border-[#38BDF8]/35 bg-[#38BDF8]/12 px-2.5 py-1.5 text-[11px] text-[#BAE6FD] hover:bg-[#38BDF8]/20"
                >
                  去聊天流查看
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleCopyMarkdown()}
                className="inline-flex items-center gap-1 rounded-xl border border-[#F4EFE6]/15 bg-white/5 px-2.5 py-1.5 text-[11px] text-[#CBD5E1] hover:text-white"
              >
                <Copy className="h-3 w-3" />
                <span>复制 MD</span>
              </button>

              <button
                type="button"
                onClick={handleDownloadMarkdown}
                className="inline-flex items-center gap-1 rounded-xl border border-[#F4EFE6]/15 bg-white/5 px-2.5 py-1.5 text-[11px] text-[#CBD5E1] hover:text-white"
              >
                <Download className="h-3 w-3" />
                <span>导出 .md</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 4. 空闲态：开听配置表单 */}
      {!isRunning && !isBusy && !lecture.summary && (
        <div className="space-y-3">
          <div className="space-y-3 rounded-2xl border border-[#F4EFE6]/12 bg-[#0E162B]/85 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-sm font-bold text-white">
                <Mic className="h-4 w-4 text-amber-300" />
                <span>开启新一堂「水课代听」</span>
              </div>
              <span className="rounded-full bg-white/8 px-2 py-0.5 text-[10px] text-[#CBD5E1]">
                {platform === 'android' ? '📱 手机锁屏后台模式' : '💻 桌面端模式'}
              </span>
            </div>

            <label className="block space-y-1">
              <span className="text-[11px] text-[#CBD5E1]">课程名称</span>
              <input
                type="text"
                value={courseTitle}
                onChange={(e) => setCourseTitle(e.target.value)}
                placeholder="例如：计算机网络 · 第4章拥塞控制"
                className="w-full rounded-xl border border-[#F4EFE6]/16 bg-[#070B16] px-3 py-2 text-xs text-white placeholder-[#64748B] focus:border-amber-400 focus:outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] text-[#CBD5E1]">
                自定义紧急关注词（逗号分隔；已内置「{DEFAULT_URGENT_LECTURE_KEYWORDS.slice(0, 6).join('、')}」等 18 词）
              </span>
              <input
                type="text"
                value={customKeywordsInput}
                onChange={(e) => setCustomKeywordsInput(e.target.value)}
                placeholder="例如：点名, 期末, 实验二, 贝叶斯"
                className="w-full rounded-xl border border-[#F4EFE6]/16 bg-[#070B16] px-3 py-2 text-xs text-white placeholder-[#64748B] focus:border-amber-400 focus:outline-none"
              />
            </label>

            {/* 收音来源选择 */}
            <div className="space-y-1.5">
              <span className="text-[11px] text-[#CBD5E1]">收音方式</span>
              <div className="grid grid-cols-2 gap-1.5">
                {androidNativeAvailable ? (
                  <button
                    type="button"
                    onClick={() => setCaptureMode('android_native')}
                    className={`rounded-xl border px-2.5 py-2 text-left transition ${
                      captureMode === 'android_native'
                        ? 'border-amber-400/70 bg-amber-500/18 text-white'
                        : 'border-[#F4EFE6]/12 bg-[#080E1E] text-[#CBD5E1]'
                    }`}
                  >
                    <div className="text-[11.5px] font-bold">📱 息屏后台麦克风</div>
                    <div className="mt-0.5 text-[9.5px] text-[#94A3B8]">锁屏/切App不断录 · 震动提醒</div>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setCaptureMode('desktop_mic')}
                      className={`rounded-xl border px-2.5 py-2 text-left transition ${
                        captureMode === 'desktop_mic'
                          ? 'border-amber-400/70 bg-amber-500/18 text-white'
                          : 'border-[#F4EFE6]/12 bg-[#080E1E] text-[#CBD5E1]'
                      }`}
                    >
                      <div className="text-[11.5px] font-bold">🎙️ 电脑麦克风</div>
                      <div className="mt-0.5 text-[9.5px] text-[#94A3B8]">教室外放收音 · 静音跳过</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setCaptureMode('desktop_system')}
                      className={`rounded-xl border px-2.5 py-2 text-left transition ${
                        captureMode === 'desktop_system'
                          ? 'border-amber-400/70 bg-amber-500/18 text-white'
                          : 'border-[#F4EFE6]/12 bg-[#080E1E] text-[#CBD5E1]'
                      }`}
                    >
                      <div className="text-[11.5px] font-bold">🔊 网课内录音频</div>
                      <div className="mt-0.5 text-[9.5px] text-[#94A3B8]">戴耳机上网课捕获标签页声</div>
                    </button>
                  </>
                )}

                {!androidNativeAvailable && (
                  <button
                    type="button"
                    onClick={() => setCaptureMode('browser_speech')}
                    className={`col-span-2 rounded-xl border px-2.5 py-1.5 text-left transition ${
                      captureMode === 'browser_speech'
                        ? 'border-[#38BDF8]/70 bg-[#38BDF8]/16 text-white'
                        : 'border-[#F4EFE6]/12 bg-[#080E1E] text-[#CBD5E1]'
                    }`}
                  >
                    <div className="text-[11px] font-bold">⚡ 零 API 浏览器实时语音识别（免费免配 Key 试用）</div>
                  </button>
                )}
              </div>
            </div>

            <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[#F4EFE6]/10 bg-[#070B16]/80 px-3 py-2">
              <span className="flex items-center gap-1.5 text-[11px] text-[#E2E8F0]">
                <VolumeX className="h-3.5 w-3.5 text-emerald-300" />
                <span>教室防社死：绝不响铃，仅静音震动 + 锁屏通知横幅</span>
              </span>
              <input
                type="checkbox"
                checked={vibrateOnly}
                onChange={(e) => setVibrateOnly(e.target.checked)}
                className="h-4 w-4 accent-amber-400"
              />
            </label>

            {!aiReady && (
              <div className="flex items-start gap-1.5 rounded-xl border border-[#38BDF8]/25 bg-[#38BDF8]/10 px-2.5 py-2 text-[10.5px] text-[#BAE6FD]">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>当前未配置对话 AI Key，仍可正常本地关键词提醒与本地规则总结；配好 AI Key 后升级为深度语义巡检与脉络图。</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => void handleStartListen()}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-amber-400 to-orange-500 px-4 py-2.5 text-xs font-bold text-[#070B16] shadow-lg transition hover:brightness-110"
              >
                <Mic className="h-4 w-4" />
                <span>开始水课代听</span>
              </button>

              <input
                ref={fileInputRef}
                type="file"
                accept="audio/*,.m4a,.mp3,.wav,.ogg,.webm"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  e.target.value = '';
                  void handleImportAudioFile(f);
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#F4EFE6]/16 bg-white/6 px-3 py-2.5 text-xs font-semibold text-[#E2E8F0] hover:border-amber-400/45 hover:text-white"
              >
                <FileAudio className="h-3.5 w-3.5 text-amber-300" />
                <span>导入录音补听</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 5. 历史水课代听档案（独立本地存储，绝不拖慢云端主城同步） */}
      {!isRunning && !isBusy && archives.length > 0 && (
        <div className="mt-3 rounded-2xl border border-[#F4EFE6]/10 bg-[#0A1020]/85 p-3">
          <button
            type="button"
            onClick={() => setShowArchives((v) => !v)}
            className="flex w-full items-center justify-between text-left text-[11.5px] font-bold text-[#CBD5E1] hover:text-white"
          >
            <span className="flex items-center gap-1.5">
              <History className="h-3.5 w-3.5 text-[#94A3B8]" />
              <span>本机历史代听档案（{archives.length} 堂 · 完整逐字稿不占云快照）</span>
            </span>
            <span className="text-[10px] text-[#94A3B8]">{showArchives ? '收起' : '展开'}</span>
          </button>

          {showArchives && (
            <div className="mt-2.5 space-y-1.5">
              {archives.map((rec) => (
                <div
                  key={rec.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-[#F4EFE6]/10 bg-[#070B16]/80 px-2.5 py-2"
                >
                  <button
                    type="button"
                    onClick={() => {
                      lectureListenController.loadArchiveIntoView(rec);
                      setWrittenObsidianPath(null);
                      setSyncedToChat(false);
                      setBeaconsPlanted(false);
                      setCreatedTaskIndices(new Set());
                    }}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="truncate font-semibold text-white">{rec.courseTitle}</div>
                    <div className="mt-0.5 flex items-center gap-2 text-[10px] text-[#94A3B8]">
                      <span>{rec.startedAt.slice(0, 10)}</span>
                      <span className="inline-flex items-center gap-0.5">
                        <Clock className="h-2.5 w-2.5" />
                        {formatLectureClock(rec.durationSec)}
                      </span>
                      <span>⚡ {rec.alerts.length}</span>
                      {rec.summary && (
                        <span className="text-emerald-300">含金量 {rec.summary.valueScore}</span>
                      )}
                    </div>
                  </button>
                  <button
                    type="button"
                    aria-label="删除历史记录"
                    onClick={() => setArchives(deleteLectureArchive(rec.id))}
                    className="rounded-lg p-1 text-[#64748B] hover:bg-white/10 hover:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
