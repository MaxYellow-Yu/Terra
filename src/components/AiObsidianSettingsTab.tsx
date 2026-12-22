import { useEffect, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Eye,
  EyeOff,
  FolderGit2,
  Lock,
  Mic,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Wifi,
  X,
  Zap,
} from 'lucide-react';
import {
  AI_PROVIDER_PRESETS,
  DEFAULT_AI_SETTINGS,
  getProviderPreset,
  isAiApiConfigured,
  testAiConnection,
} from '@/services/aiResidentService';
import {
  ASR_PROVIDER_PRESETS,
  getAsrProviderPreset,
  isAsrReady,
  resolveEffectiveAsrConfig,
  testAsrConnection,
} from '@/services/lectureListenService';
import {
  fetchObsidianTree,
  getCachedObsidianFiles,
  getContinentBoundFolders,
  getObsidianWriteAllowedFolders,
  isObsidianConfigured,
  listObsidianFolders,
  normalizeObsidianFolderPath,
} from '@/services/obsidianGitHubService';
import { useWorldStore } from '@/store/useWorldStore';
import type { AiProviderPresetId, AsrProviderPresetId } from '@/types/world';

export function AiObsidianSettingsTab() {
  const aiSettings = useWorldStore((s) => s.aiSettings ?? DEFAULT_AI_SETTINGS);
  const continents = useWorldStore((s) => s.continents);
  const updateAiSettings = useWorldStore((s) => s.updateAiSettings);
  const setContinentObsidianFolders = useWorldStore((s) => s.setContinentObsidianFolders);
  const setObsidianWriteFolders = useWorldStore((s) => s.setObsidianWriteFolders);
  const [customFolderDrafts, setCustomFolderDrafts] = useState<Readonly<Record<string, string>>>({});
  const [writeFolderDraft, setWriteFolderDraft] = useState('');

  const [showApiKey, setShowApiKey] = useState(false);
  const [showAsrKey, setShowAsrKey] = useState(false);
  const [showGhToken, setShowGhToken] = useState(false);
  const [testingAi, setTestingAi] = useState(false);
  const [aiTestMsg, setAiTestMsg] = useState<{ readonly ok: boolean; readonly text: string } | null>(
    null,
  );
  const [testingAsr, setTestingAsr] = useState(false);
  const [asrTestMsg, setAsrTestMsg] = useState<{ readonly ok: boolean; readonly text: string } | null>(
    null,
  );
  const [testingObsidian, setTestingObsidian] = useState(false);
  const [obsidianMsg, setObsidianMsg] = useState<{
    readonly ok: boolean;
    readonly text: string;
  } | null>(null);
  const [obsidianFolders, setObsidianFolders] = useState<readonly string[]>(() =>
    listObsidianFolders(getCachedObsidianFiles(aiSettings)),
  );
  const [cachedNoteCount, setCachedNoteCount] = useState<number>(
    () => getCachedObsidianFiles(aiSettings).length,
  );

  useEffect(() => {
    const cached = getCachedObsidianFiles(aiSettings);
    setCachedNoteCount(cached.length);
    setObsidianFolders(listObsidianFolders(cached));
  }, [aiSettings.obsidianRepo, aiSettings.obsidianBranch]);

  const activeContinents = continents.filter((c) => !c.isDeleted);
  const currentPreset = getProviderPreset(aiSettings.providerPreset);
  const currentAsrPreset = getAsrProviderPreset(aiSettings.asrProviderPreset);
  const effectiveAsr = resolveEffectiveAsrConfig(aiSettings);
  const aiReady = isAiApiConfigured(aiSettings);
  const asrReady = isAsrReady(aiSettings);
  const obsidianReady = isObsidianConfigured(aiSettings);
  const writeAllowedFolders = getObsidianWriteAllowedFolders(aiSettings);

  const handleSelectPreset = (presetId: AiProviderPresetId) => {
    const preset = getProviderPreset(presetId);
    updateAiSettings({
      providerPreset: presetId,
      baseUrl: preset.baseUrl || aiSettings.baseUrl,
      model: preset.defaultModel || aiSettings.model,
    });
    setAiTestMsg(null);
  };

  const handleSelectAsrPreset = (presetId: AsrProviderPresetId) => {
    const preset = getAsrProviderPreset(presetId);
    updateAiSettings({
      asrProviderPreset: presetId,
      asrBaseUrl: preset.baseUrl,
      asrModel: preset.defaultModel,
    });
    setAsrTestMsg(null);
  };

  const handleTestAsr = async () => {
    setTestingAsr(true);
    setAsrTestMsg(null);
    try {
      const res = await testAsrConnection(aiSettings);
      setAsrTestMsg({ ok: res.ok, text: res.message });
    } finally {
      setTestingAsr(false);
    }
  };

  const handleAddWriteFolder = (rawFolder: string) => {
    const clean = normalizeObsidianFolderPath(rawFolder);
    if (!clean || clean.includes('..') || clean.startsWith('.git') || clean.startsWith('.obsidian')) {
      return;
    }
    if (writeAllowedFolders.includes(clean)) return;
    setObsidianWriteFolders([...writeAllowedFolders, clean]);
    setWriteFolderDraft('');
  };

  const handleRemoveWriteFolder = (target: string) => {
    setObsidianWriteFolders(writeAllowedFolders.filter((f) => f !== target));
  };

  const handleTestAi = async () => {
    setTestingAi(true);
    setAiTestMsg(null);
    try {
      const res = await testAiConnection(aiSettings);
      setAiTestMsg({ ok: res.ok, text: res.message });
    } finally {
      setTestingAi(false);
    }
  };

  const handleSyncObsidian = async () => {
    setTestingObsidian(true);
    setObsidianMsg(null);
    try {
      const res = await fetchObsidianTree(aiSettings, { forceRefresh: true });
      if (res.ok) {
        setCachedNoteCount(res.files.length);
        setObsidianFolders(res.folders);
        setObsidianMsg({
          ok: true,
          text: `索引成功：共发现 ${res.files.length} 篇 Markdown 笔记、${res.folders.length} 个文件夹！${res.error ? `（${res.error}）` : ''}`,
        });
      } else {
        setObsidianMsg({ ok: false, text: res.error ?? '读取仓库失败' });
      }
    } finally {
      setTestingObsidian(false);
    }
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4 text-xs sm:p-6">
      <div className="mx-auto max-w-2xl space-y-5">
        {/* 模式总览横幅 */}
        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 ${
            aiReady
              ? 'border-emerald-400/35 bg-emerald-500/10'
              : 'border-[#38BDF8]/30 bg-[#111B31]/85'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {aiReady ? (
              <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
            ) : (
              <Zap className="mt-0.5 h-4 w-4 shrink-0 text-[#38BDF8]" />
            )}
            <div>
              <div className="font-bold text-white">
                {aiReady
                  ? `AI 居民伴学已就绪 · ${currentPreset.label}（${aiSettings.model}）`
                  : '当前为「零费用本地伴学模式」（未填 API Key 亦可完整使用）'}
              </div>
              <p className="mt-0.5 text-[11px] leading-relaxed text-[#CBD5E1]/85">
                {aiReady
                  ? '居民对话、灯塔提问、水课划重点、自然语言排期与每日纪要均由大模型驱动；若网络波动将自动兜底切换本地引擎。'
                  : '不填 API Key 时，居民依然能用本地规则引擎帮你从笔记提取灯塔/考点、解析中文排期、拆解顺延任务并生成每日纪要；填入低价/免费 Key 后即刻升级为深度 AI 对话。'}
              </p>
            </div>
          </div>
          <span
            className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold ${
              aiReady
                ? 'border-emerald-400/40 bg-emerald-500/20 text-emerald-200'
                : 'border-[#38BDF8]/40 bg-[#38BDF8]/15 text-[#BAE6FD]'
            }`}
          >
            {aiReady ? 'AI 已启用' : '本地离线模式'}
          </span>
        </div>

        {/* 1. AI 模型配置 */}
        <section className="space-y-3 rounded-2xl border border-[#F4EFE6]/12 bg-[#0E162B]/85 p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-white">
              <Sparkles className="h-4 w-4 text-[#F59E0B]" />
              <span>1. AI 居民大模型接口（OpenAI 兼容协议）</span>
            </div>
            <span className="text-[10.5px] text-[#94A3B8]">Key 仅存本地与个人私有云存档</span>
          </div>

          {/* 服务商预设网格 */}
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
            {AI_PROVIDER_PRESETS.map((preset) => {
              const active = aiSettings.providerPreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleSelectPreset(preset.id)}
                  className={`flex flex-col items-start rounded-xl border px-2.5 py-2 text-left transition ${
                    active
                      ? 'border-[#38BDF8]/70 bg-[#38BDF8]/16 text-white'
                      : 'border-[#F4EFE6]/10 bg-[#080E1E]/75 text-[#CBD5E1] hover:border-[#F4EFE6]/25'
                  }`}
                >
                  <span className="text-[11.5px] font-bold">{preset.label}</span>
                  <span className="mt-0.5 rounded bg-white/10 px-1.5 py-0.5 text-[9.5px] text-[#FDE68A]">
                    {preset.badge}
                  </span>
                </button>
              );
            })}
          </div>

          <p className="rounded-xl bg-[#070C1A]/80 px-3 py-2 text-[11px] text-[#94A3B8]">
            💡 {currentPreset.note}
          </p>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-[11px] font-medium text-[#CBD5E1]">接口 Base URL</span>
              <input
                type="text"
                value={aiSettings.baseUrl}
                onChange={(e) => updateAiSettings({ baseUrl: e.target.value })}
                placeholder="https://api.siliconflow.cn/v1"
                className="w-full rounded-xl border border-[#F4EFE6]/16 bg-[#070B16] px-3 py-2 text-xs text-white placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[11px] font-medium text-[#CBD5E1]">模型名称 Model</span>
              <input
                type="text"
                value={aiSettings.model}
                onChange={(e) => updateAiSettings({ model: e.target.value })}
                placeholder="deepseek-ai/DeepSeek-V3"
                className="w-full rounded-xl border border-[#F4EFE6]/16 bg-[#070B16] px-3 py-2 text-xs text-white placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
              />
            </label>
          </div>

          {currentPreset.suggestedModels.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10.5px] text-[#94A3B8]">推荐模型：</span>
              {currentPreset.suggestedModels.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => updateAiSettings({ model: m })}
                  className={`rounded-lg border px-2 py-0.5 font-mono text-[10px] transition ${
                    aiSettings.model === m
                      ? 'border-[#38BDF8]/60 bg-[#38BDF8]/20 text-[#E0F2FE]'
                      : 'border-[#F4EFE6]/12 bg-[#080E1E] text-[#94A3B8] hover:text-white'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          )}

          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-[#CBD5E1]">
              API Key{!currentPreset.requiresKey ? '（本地 Ollama 留空即可）' : ''}
            </span>
            <div className="relative">
              <input
                type={showApiKey ? 'text' : 'password'}
                value={aiSettings.apiKey}
                onChange={(e) => updateAiSettings({ apiKey: e.target.value })}
                placeholder={
                  currentPreset.requiresKey
                    ? 'sk-...（留空则自动使用免费本地伴学模式）'
                    : '无需填写'
                }
                className="w-full rounded-xl border border-[#F4EFE6]/16 bg-[#070B16] py-2 pl-3 pr-9 font-mono text-xs text-white placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowApiKey((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-white"
                aria-label="切换密钥显示"
              >
                {showApiKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
          </label>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              disabled={testingAi || !aiReady}
              onClick={() => void handleTestAi()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#38BDF8]/22 px-3.5 py-2 text-xs font-semibold text-[#E0F2FE] ring-1 ring-[#38BDF8]/45 transition hover:bg-[#38BDF8]/32 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Wifi className={`h-3.5 w-3.5 ${testingAi ? 'animate-pulse' : ''}`} />
              <span>{testingAi ? '测试连接中...' : '测试 AI 连通性'}</span>
            </button>
            {aiSettings.apiKey && (
              <button
                type="button"
                onClick={() => {
                  updateAiSettings({ apiKey: '' });
                  setAiTestMsg(null);
                }}
                className="rounded-xl border border-[#F4EFE6]/14 px-3 py-2 text-[11px] text-[#94A3B8] transition hover:border-rose-400/40 hover:text-rose-200"
              >
                清空 Key（切回本地模式）
              </button>
            )}
          </div>

          {aiTestMsg && (
            <div
              className={`rounded-xl border px-3 py-2 text-[11px] ${
                aiTestMsg.ok
                  ? 'border-emerald-400/40 bg-emerald-500/12 text-emerald-200'
                  : 'border-rose-400/40 bg-rose-500/12 text-rose-200'
              }`}
            >
              {aiTestMsg.text}
            </div>
          )}
        </section>

        {/* 2. 语音转文字 ASR（水课代听专用） */}
        <section className="space-y-3 rounded-2xl border border-[#F4EFE6]/12 bg-[#0E162B]/85 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-white">
              <Mic className="h-4 w-4 text-amber-300" />
              <span>2. 语音转文字 ASR（水课代听双端专用）</span>
            </div>
            <span
              className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                asrReady
                  ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                  : 'border-amber-400/35 bg-amber-500/12 text-amber-200'
              }`}
            >
              {asrReady
                ? effectiveAsr.reusedChatKey
                  ? '已就绪 · 自动复用对话Key'
                  : 'ASR 已就绪'
                : '待填 ASR Key'}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            {ASR_PROVIDER_PRESETS.map((preset) => {
              const active = (aiSettings.asrProviderPreset ?? 'siliconflow') === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleSelectAsrPreset(preset.id)}
                  className={`flex flex-col items-start rounded-xl border px-2.5 py-2 text-left transition ${
                    active
                      ? 'border-amber-400/70 bg-amber-500/16 text-white'
                      : 'border-[#F4EFE6]/10 bg-[#080E1E]/75 text-[#CBD5E1] hover:border-[#F4EFE6]/25'
                  }`}
                >
                  <span className="text-[11.5px] font-bold">{preset.label}</span>
                  <span className="mt-0.5 rounded bg-white/10 px-1.5 py-0.5 text-[9.5px] text-amber-200">
                    {preset.badge}
                  </span>
                </button>
              );
            })}
          </div>

          <p className="rounded-xl bg-[#070C1A]/80 px-3 py-2 text-[11px] text-[#94A3B8]">
            🎙️ {currentAsrPreset.note}
          </p>

          {currentAsrPreset.id !== 'browser_speech' && (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-[11px] font-medium text-[#CBD5E1]">ASR 接口 Base URL</span>
                  <input
                    type="text"
                    value={aiSettings.asrBaseUrl ?? currentAsrPreset.baseUrl}
                    onChange={(e) => updateAiSettings({ asrBaseUrl: e.target.value })}
                    placeholder={currentAsrPreset.baseUrl}
                    className="w-full rounded-xl border border-[#F4EFE6]/16 bg-[#070B16] px-3 py-2 text-xs text-white placeholder-[#64748B] focus:border-amber-400 focus:outline-none"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] font-medium text-[#CBD5E1]">ASR 模型名称</span>
                  <input
                    type="text"
                    value={aiSettings.asrModel ?? currentAsrPreset.defaultModel}
                    onChange={(e) => updateAiSettings({ asrModel: e.target.value })}
                    placeholder={currentAsrPreset.defaultModel}
                    className="w-full rounded-xl border border-[#F4EFE6]/16 bg-[#070B16] px-3 py-2 text-xs text-white placeholder-[#64748B] focus:border-amber-400 focus:outline-none"
                  />
                </label>
              </div>

              {currentAsrPreset.suggestedModels.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10.5px] text-[#94A3B8]">推荐模型：</span>
                  {currentAsrPreset.suggestedModels.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => updateAiSettings({ asrModel: m })}
                      className={`rounded-lg border px-2 py-0.5 font-mono text-[10px] transition ${
                        (aiSettings.asrModel ?? currentAsrPreset.defaultModel) === m
                          ? 'border-amber-400/60 bg-amber-500/20 text-amber-100'
                          : 'border-[#F4EFE6]/12 bg-[#080E1E] text-[#94A3B8] hover:text-white'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              )}

              <label className="block space-y-1">
                <span className="text-[11px] font-medium text-[#CBD5E1]">
                  ASR 独立 API Key
                  {effectiveAsr.reusedChatKey
                    ? '（已自动复用上方同服务商对话 Key，无需重复填写）'
                    : '（若与上方对话服务商不同，可在此单独填硅基流动免费 Key）'}
                </span>
                <div className="relative">
                  <input
                    type={showAsrKey ? 'text' : 'password'}
                    value={aiSettings.asrApiKey ?? ''}
                    onChange={(e) => updateAiSettings({ asrApiKey: e.target.value })}
                    placeholder={
                      effectiveAsr.reusedChatKey
                        ? '已自动复用上方对话 Key（也可填独立 Key 覆盖）'
                        : 'sk-...'
                    }
                    className="w-full rounded-xl border border-[#F4EFE6]/16 bg-[#070B16] py-2 pl-3 pr-9 font-mono text-xs text-white placeholder-[#64748B] focus:border-amber-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowAsrKey((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-white"
                    aria-label="切换 ASR 密钥显示"
                  >
                    {showAsrKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </label>
            </>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              disabled={testingAsr || !asrReady}
              onClick={() => void handleTestAsr()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500/22 px-3.5 py-2 text-xs font-semibold text-amber-100 ring-1 ring-amber-400/45 transition hover:bg-amber-500/32 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Wifi className={`h-3.5 w-3.5 ${testingAsr ? 'animate-pulse' : ''}`} />
              <span>{testingAsr ? '测试语音链路中...' : '测试 ASR 语音转写连通性'}</span>
            </button>
          </div>

          {asrTestMsg && (
            <div
              className={`rounded-xl border px-3 py-2 text-[11px] ${
                asrTestMsg.ok
                  ? 'border-emerald-400/40 bg-emerald-500/12 text-emerald-200'
                  : 'border-rose-400/40 bg-rose-500/12 text-rose-200'
              }`}
            >
              {asrTestMsg.text}
            </div>
          )}
        </section>

        {/* 3. Obsidian GitHub 私人仓库只读引用 + 白名单安全写入 */}
        <section className="space-y-3 rounded-2xl border border-[#F4EFE6]/12 bg-[#0E162B]/85 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-white">
              <FolderGit2 className="h-4 w-4 text-violet-300" />
              <span>3. Obsidian GitHub 私人仓库（上下文引用 & 隔离目录写入）</span>
            </div>
            {cachedNoteCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-violet-500/20 px-2 py-0.5 text-[10.5px] font-semibold text-violet-200">
                <CheckCircle2 className="h-3 w-3" />
                已索引 {cachedNoteCount} 篇笔记
              </span>
            )}
          </div>

          <p className="text-[11px] leading-relaxed text-[#94A3B8]">
            在 GitHub 生成仅勾选 Obsidian 仓库的 Fine-grained Token：仅阅读引用只需{' '}
            <strong className="text-[#E2E8F0]">Contents: Read-only</strong>；若需将水课总结一键写入仓库，请开启{' '}
            <strong className="text-emerald-200">Contents: Read and write</strong>，并在下方明确授权允许写入的目录。
          </p>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="space-y-1 sm:col-span-2">
              <span className="text-[11px] font-medium text-[#CBD5E1]">GitHub 仓库（owner/repo）</span>
              <input
                type="text"
                value={aiSettings.obsidianRepo}
                onChange={(e) => updateAiSettings({ obsidianRepo: e.target.value })}
                placeholder="例如 MaxYellow-Yu/my-obsidian-vault"
                className="w-full rounded-xl border border-[#F4EFE6]/16 bg-[#070B16] px-3 py-2 text-xs text-white placeholder-[#64748B] focus:border-violet-400 focus:outline-none"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[11px] font-medium text-[#CBD5E1]">分支 Branch</span>
              <input
                type="text"
                value={aiSettings.obsidianBranch}
                onChange={(e) => updateAiSettings({ obsidianBranch: e.target.value })}
                placeholder="main"
                className="w-full rounded-xl border border-[#F4EFE6]/16 bg-[#070B16] px-3 py-2 text-xs text-white placeholder-[#64748B] focus:border-violet-400 focus:outline-none"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-[11px] font-medium text-[#CBD5E1]">
                GitHub Token（Fine-grained PAT）
              </span>
              <div className="relative">
                <input
                  type={showGhToken ? 'text' : 'password'}
                  value={aiSettings.obsidianToken}
                  onChange={(e) => updateAiSettings({ obsidianToken: e.target.value })}
                  placeholder="github_pat_..."
                  className="w-full rounded-xl border border-[#F4EFE6]/16 bg-[#070B16] py-2 pl-3 pr-9 font-mono text-xs text-white placeholder-[#64748B] focus:border-violet-400 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowGhToken((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-white"
                  aria-label="切换 Token 显示"
                >
                  {showGhToken ? (
                    <EyeOff className="h-3.5 w-3.5" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </label>

            <label className="space-y-1">
              <span className="text-[11px] font-medium text-[#CBD5E1]">
                可选 API 代理地址（留空直连 GitHub）
              </span>
              <input
                type="text"
                value={aiSettings.obsidianApiBase ?? ''}
                onChange={(e) => updateAiSettings({ obsidianApiBase: e.target.value })}
                placeholder="https://api.github.com"
                className="w-full rounded-xl border border-[#F4EFE6]/16 bg-[#070B16] px-3 py-2 text-xs text-white placeholder-[#64748B] focus:border-violet-400 focus:outline-none"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              disabled={testingObsidian || !obsidianReady}
              onClick={() => void handleSyncObsidian()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-violet-500/25 px-3.5 py-2 text-xs font-semibold text-violet-100 ring-1 ring-violet-400/45 transition hover:bg-violet-500/35 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${testingObsidian ? 'animate-spin' : ''}`} />
              <span>{testingObsidian ? '拉取笔记目录中...' : '测试并刷新 Obsidian 笔记索引'}</span>
            </button>
          </div>

          {obsidianMsg && (
            <div
              className={`rounded-xl border px-3 py-2 text-[11px] ${
                obsidianMsg.ok
                  ? 'border-emerald-400/40 bg-emerald-500/12 text-emerald-200'
                  : 'border-rose-400/40 bg-rose-500/12 text-rose-200'
              }`}
            >
              {obsidianMsg.text}
            </div>
          )}

          {/* 严格安全隔离：允许写入的 Obsidian 文件夹白名单 */}
          <div className="space-y-2.5 rounded-xl border border-emerald-400/25 bg-[#07111C]/90 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-200">
                {writeAllowedFolders.length > 0 ? (
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-300" />
                ) : (
                  <Lock className="h-3.5 w-3.5 text-amber-300" />
                )}
                <span>允许写入的 Obsidian 文件夹白名单（安全权限隔离）</span>
              </div>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  writeAllowedFolders.length > 0
                    ? 'bg-emerald-500/20 text-emerald-200'
                    : 'bg-amber-500/18 text-amber-200'
                }`}
              >
                {writeAllowedFolders.length > 0
                  ? `已授权 ${writeAllowedFolders.length} 个目录`
                  : '当前全库只读（禁止写入）'}
              </span>
            </div>
            <p className="text-[10.5px] leading-relaxed text-[#94A3B8]">
              Terra 默认禁止写入任何目录。仅下方明确授权的文件夹（及其子目录）允许写入水课代听纪要等新建{' '}
              <code className="text-emerald-300">.md</code> 笔记，系统还会自动防路径穿越且遇到同名文件自动加时间戳后缀，绝不误覆盖你的原笔记。
            </p>

            {writeAllowedFolders.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {writeAllowedFolders.map((folder) => (
                  <span
                    key={folder}
                    className="inline-flex max-w-full items-center gap-1 rounded-lg border border-emerald-400/40 bg-emerald-500/18 px-2 py-0.5 text-[10.5px] text-emerald-100"
                  >
                    <span className="truncate">{folder}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveWriteFolder(folder)}
                      aria-label={`撤销写入权限 ${folder}`}
                      className="shrink-0 text-emerald-200 hover:text-white"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {obsidianFolders.length > 0 && (
                <select
                  value=""
                  onChange={(e) => {
                    if (e.target.value) handleAddWriteFolder(e.target.value);
                  }}
                  className="w-full rounded-lg border border-emerald-400/25 bg-[#070B16] px-2.5 py-1.5 text-[11px] text-[#E2E8F0] focus:border-emerald-400 focus:outline-none"
                >
                  <option value="">+ 从已索引目录授权允许写入...</option>
                  {obsidianFolders
                    .filter((f) => !writeAllowedFolders.includes(f))
                    .map((folder) => (
                      <option key={folder} value={folder}>
                        {folder}
                      </option>
                    ))}
                </select>
              )}
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={writeFolderDraft}
                  onChange={(e) => setWriteFolderDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddWriteFolder(writeFolderDraft);
                    }
                  }}
                  placeholder="手填新目录如 Terra/水课纪要（回车授权）"
                  className="min-w-0 flex-1 rounded-lg border border-emerald-400/25 bg-[#070B16] px-2.5 py-1.5 text-[11px] text-white placeholder-[#64748B] focus:border-emerald-400 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => handleAddWriteFolder(writeFolderDraft)}
                  disabled={!writeFolderDraft.trim()}
                  className="inline-flex shrink-0 items-center gap-0.5 rounded-lg bg-emerald-500/25 px-2.5 py-1.5 text-[10.5px] font-semibold text-emerald-100 ring-1 ring-emerald-400/40 hover:bg-emerald-500/35 disabled:opacity-40"
                >
                  <Plus className="h-3 w-3" />
                  <span>授权</span>
                </button>
              </div>
            </div>
          </div>

          {/* 科目大陆 ↔ Obsidian 多文件夹映射 */}
          {activeContinents.length > 0 && (
            <div className="space-y-2 border-t border-[#F4EFE6]/10 pt-3">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#E2E8F0]">
                <BookOpen className="h-3.5 w-3.5 text-violet-300" />
                <span>科目大陆 ↔ Obsidian 文件夹绑定（支持单大陆关联多个目录，居民优先展示）</span>
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {activeContinents.map((cont) => {
                  const boundFolders = getContinentBoundFolders(aiSettings, cont.id);
                  const availableToAdd = obsidianFolders.filter(
                    (folder) => !boundFolders.includes(folder),
                  );
                  const draft = customFolderDrafts[cont.id] ?? '';

                  const handleAddFolder = (rawFolder: string) => {
                    const clean = normalizeObsidianFolderPath(rawFolder);
                    if (!clean) return;
                    if (boundFolders.includes(clean)) return;
                    setContinentObsidianFolders(cont.id, [...boundFolders, clean]);
                    setCustomFolderDrafts((prev) => ({ ...prev, [cont.id]: '' }));
                  };

                  const handleRemoveFolder = (target: string) => {
                    setContinentObsidianFolders(
                      cont.id,
                      boundFolders.filter((f) => f !== target),
                    );
                  };

                  return (
                    <div
                      key={cont.id}
                      className="space-y-2 rounded-xl border border-[#F4EFE6]/10 bg-[#080E1E]/80 px-3 py-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-semibold text-white">{cont.name}</span>
                        <span className="shrink-0 text-[10px] text-[#94A3B8]">
                          {boundFolders.length > 0
                            ? `已关联 ${boundFolders.length} 个目录`
                            : '未限定目录'}
                        </span>
                      </div>

                      {boundFolders.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {boundFolders.map((folder) => (
                            <span
                              key={folder}
                              className="inline-flex max-w-full items-center gap-1 rounded-lg border border-violet-400/40 bg-violet-500/18 px-2 py-0.5 text-[10.5px] text-violet-100"
                            >
                              <span className="truncate">{folder}</span>
                              <button
                                type="button"
                                onClick={() => handleRemoveFolder(folder)}
                                aria-label={`移除目录 ${folder}`}
                                className="shrink-0 text-violet-200 hover:text-white"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}

                      {obsidianFolders.length > 0 ? (
                        <select
                          value=""
                          onChange={(e) => {
                            if (e.target.value) handleAddFolder(e.target.value);
                          }}
                          className="w-full rounded-lg border border-[#F4EFE6]/15 bg-[#070B16] px-2 py-1.5 text-[11px] text-[#E2E8F0] focus:border-violet-400 focus:outline-none"
                        >
                          <option value="">
                            {availableToAdd.length > 0
                              ? '+ 添加关联的 Obsidian 文件夹...'
                              : '已关联全部可选目录'}
                          </option>
                          {availableToAdd.map((folder) => (
                            <option key={folder} value={folder}>
                              {folder}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={draft}
                            onChange={(e) =>
                              setCustomFolderDrafts((prev) => ({
                                ...prev,
                                [cont.id]: e.target.value,
                              }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleAddFolder(draft);
                              }
                            }}
                            placeholder="如 Courses/高数（回车添加）"
                            className="min-w-0 flex-1 rounded-lg border border-[#F4EFE6]/15 bg-[#070B16] px-2 py-1 text-[11px] text-white placeholder-[#64748B] focus:border-violet-400 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => handleAddFolder(draft)}
                            disabled={!draft.trim()}
                            className="inline-flex shrink-0 items-center gap-0.5 rounded-lg bg-violet-500/25 px-2 py-1 text-[10.5px] font-semibold text-violet-100 ring-1 ring-violet-400/40 hover:bg-violet-500/35 disabled:opacity-40"
                          >
                            <Plus className="h-3 w-3" />
                            <span>添加</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
