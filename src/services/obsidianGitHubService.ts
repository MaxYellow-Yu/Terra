import type { AiResidentSettings } from '@/types/world';

export interface ObsidianFileEntry {
  readonly path: string;
  readonly name: string;
  readonly folder: string;
  readonly sha: string;
  readonly size: number;
}

interface CachedObsidianTree {
  readonly repo: string;
  readonly branch: string;
  readonly fetchedAt: number;
  readonly files: readonly ObsidianFileEntry[];
}

interface CachedNoteContent {
  readonly key: string;
  readonly content: string;
  readonly savedAt: number;
}

const TREE_CACHE_KEY = 'terra-obsidian-tree-cache-v1';
const CONTENT_CACHE_KEY = 'terra-obsidian-content-cache-v1';
const TREE_TTL_MS = 10 * 60 * 1000; // 10 分钟内复用本地目录树，降低 GitHub API 请求
const MAX_CACHED_NOTES = 36;

export function isObsidianConfigured(settings: AiResidentSettings | undefined): boolean {
  if (!settings) return false;
  const repo = settings.obsidianRepo.trim();
  const token = settings.obsidianToken.trim();
  return repo.includes('/') && repo.length >= 3 && token.length >= 8;
}

function normalizeRepo(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
}

function getApiBase(settings: AiResidentSettings): string {
  const custom = (settings.obsidianApiBase ?? '').trim().replace(/\/+$/, '');
  return custom || 'https://api.github.com';
}

function buildHeaders(token: string): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token.trim()}`,
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

function decodeBase64Utf8(base64Raw: string): string {
  const clean = base64Raw.replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

function encodeBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunkSize = 8192;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    for (let j = 0; j < slice.length; j += 1) {
      binary += String.fromCharCode(slice[j]!);
    }
  }
  return btoa(binary);
}

function loadTreeCache(): CachedObsidianTree | null {
  try {
    const raw = localStorage.getItem(TREE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedObsidianTree;
    if (!parsed || !Array.isArray(parsed.files)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveTreeCache(entry: CachedObsidianTree): void {
  try {
    localStorage.setItem(TREE_CACHE_KEY, JSON.stringify(entry));
  } catch {
    // 忽略 localStorage 满异常
  }
}

function loadContentCache(): CachedNoteContent[] {
  try {
    const raw = localStorage.getItem(CONTENT_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as CachedNoteContent[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveContentCache(entries: readonly CachedNoteContent[]): void {
  try {
    localStorage.setItem(CONTENT_CACHE_KEY, JSON.stringify(entries.slice(0, MAX_CACHED_NOTES)));
  } catch {
    // 若超出配额则自动裁剪一半后重试
    try {
      localStorage.setItem(CONTENT_CACHE_KEY, JSON.stringify(entries.slice(0, 12)));
    } catch {
      // ignore
    }
  }
}

export function listObsidianFolders(files: readonly ObsidianFileEntry[]): readonly string[] {
  const set = new Set<string>();
  for (const f of files) {
    if (!f.folder) continue;
    const parts = f.folder.split('/');
    let accum = '';
    for (const part of parts) {
      accum = accum ? `${accum}/${part}` : part;
      set.add(accum);
    }
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

export function getCachedObsidianFiles(
  settings: AiResidentSettings | undefined,
): readonly ObsidianFileEntry[] {
  if (!settings) return [];
  const repo = normalizeRepo(settings.obsidianRepo);
  const branch = settings.obsidianBranch.trim() || 'main';
  const cached = loadTreeCache();
  if (cached && cached.repo === repo && cached.branch === branch) {
    return cached.files;
  }
  return [];
}

/** 拉取 Obsidian 私人仓库全量 `.md` 目录树（带 10 分钟本地缓存与离线兜底） */
export async function fetchObsidianTree(
  settings: AiResidentSettings,
  options?: { readonly forceRefresh?: boolean },
): Promise<{
  readonly ok: boolean;
  readonly files: readonly ObsidianFileEntry[];
  readonly folders: readonly string[];
  readonly fromCache: boolean;
  readonly error?: string;
}> {
  if (!isObsidianConfigured(settings)) {
    return {
      ok: false,
      files: [],
      folders: [],
      fromCache: false,
      error: '尚未配置 Obsidian GitHub 仓库或只读 Token',
    };
  }

  const repo = normalizeRepo(settings.obsidianRepo);
  const branch = settings.obsidianBranch.trim() || 'main';
  const cached = loadTreeCache();
  if (
    !options?.forceRefresh &&
    cached &&
    cached.repo === repo &&
    cached.branch === branch &&
    Date.now() - cached.fetchedAt < TREE_TTL_MS
  ) {
    return {
      ok: true,
      files: cached.files,
      folders: listObsidianFolders(cached.files),
      fromCache: true,
    };
  }

  const apiBase = getApiBase(settings);
  const url = `${apiBase}/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 16_000);
  try {
    const resp = await fetch(url, {
      method: 'GET',
      headers: buildHeaders(settings.obsidianToken),
      signal: controller.signal,
    });
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      const hint =
        resp.status === 401
          ? 'Token 无效或已过期'
          : resp.status === 403
            ? '权限不足（请为该仓库勾选 Contents: Read-only）'
            : resp.status === 404
              ? `未找到仓库 ${repo} 或分支 ${branch}`
              : `HTTP ${resp.status}`;
      // 网络或权限异常时若命中旧缓存则温和回退
      if (cached && cached.repo === repo && cached.branch === branch && !options?.forceRefresh) {
        return {
          ok: true,
          files: cached.files,
          folders: listObsidianFolders(cached.files),
          fromCache: true,
          error: `${hint}（已使用本地缓存）`,
        };
      }
      return {
        ok: false,
        files: [],
        folders: [],
        fromCache: false,
        error: `${hint}${errText ? ` · ${errText.slice(0, 100)}` : ''}`,
      };
    }

    const data = (await resp.json()) as {
      readonly tree?: readonly {
        readonly path?: string;
        readonly type?: string;
        readonly sha?: string;
        readonly size?: number;
      }[];
    };

    const files: ObsidianFileEntry[] = [];
    for (const item of data.tree ?? []) {
      if (item.type !== 'blob' || !item.path) continue;
      if (!item.path.toLowerCase().endsWith('.md')) continue;
      if (item.path.startsWith('.obsidian/') || item.path.startsWith('.trash/')) continue;
      const slashIdx = item.path.lastIndexOf('/');
      const folder = slashIdx >= 0 ? item.path.slice(0, slashIdx) : '';
      const name = (slashIdx >= 0 ? item.path.slice(slashIdx + 1) : item.path).replace(
        /\.md$/i,
        '',
      );
      files.push({
        path: item.path,
        name,
        folder,
        sha: item.sha ?? '',
        size: item.size ?? 0,
      });
    }
    files.sort((a, b) => a.path.localeCompare(b.path, 'zh-CN'));

    saveTreeCache({
      repo,
      branch,
      fetchedAt: Date.now(),
      files,
    });

    return {
      ok: true,
      files,
      folders: listObsidianFolders(files),
      fromCache: false,
    };
  } catch (err) {
    const msg =
      err instanceof Error && err.name === 'AbortError'
        ? '连接 GitHub API 超时（可尝试在设置中填写代理地址）'
        : err instanceof Error
          ? err.message
          : String(err);
    if (cached && cached.repo === repo && cached.branch === branch) {
      return {
        ok: true,
        files: cached.files,
        folders: listObsidianFolders(cached.files),
        fromCache: true,
        error: `${msg}（已使用本地离线缓存）`,
      };
    }
    return {
      ok: false,
      files: [],
      folders: [],
      fromCache: false,
      error: msg,
    };
  } finally {
    clearTimeout(timeout);
  }
}

/** 按路径与 `sha` 读取单篇 Obsidian Markdown 笔记正文（未修改文件直接命中本地缓存，0 网络开销） */
export async function fetchObsidianNoteContent(
  settings: AiResidentSettings,
  file: Pick<ObsidianFileEntry, 'path' | 'sha'>,
): Promise<{
  readonly ok: boolean;
  readonly content: string;
  readonly fromCache: boolean;
  readonly error?: string;
}> {
  if (!isObsidianConfigured(settings)) {
    return { ok: false, content: '', fromCache: false, error: '未配置 Obsidian 仓库' };
  }
  const repo = normalizeRepo(settings.obsidianRepo);
  const branch = settings.obsidianBranch.trim() || 'main';
  const cacheKey = `${repo}::${file.path}::${file.sha}`;
  const cacheList = loadContentCache();
  const hit = cacheList.find((c) => c.key === cacheKey);
  if (hit) {
    return { ok: true, content: hit.content, fromCache: true };
  }

  const encodedPath = file.path
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const apiBase = getApiBase(settings);
  const url = `${apiBase}/repos/${repo}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 16_000);
  try {
    const resp = await fetch(url, {
      method: 'GET',
      headers: buildHeaders(settings.obsidianToken),
      signal: controller.signal,
    });
    if (!resp.ok) {
      return {
        ok: false,
        content: '',
        fromCache: false,
        error: `读取笔记失败 (HTTP ${resp.status})`,
      };
    }
    const json = (await resp.json()) as {
      readonly content?: string;
      readonly encoding?: string;
    };
    const decoded =
      json.encoding === 'base64' && typeof json.content === 'string'
        ? decodeBase64Utf8(json.content)
        : typeof json.content === 'string'
          ? json.content
          : '';

    const nextCache: CachedNoteContent[] = [
      { key: cacheKey, content: decoded, savedAt: Date.now() },
      ...cacheList.filter((c) => c.key !== cacheKey),
    ];
    saveContentCache(nextCache);
    return { ok: true, content: decoded, fromCache: false };
  } catch (err) {
    return {
      ok: false,
      content: '',
      fromCache: false,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timeout);
  }
}

/** 读取最近 1~3 次 Git 提交改动的 `.md` 笔记列表（用于伴读伙伴每日纪要提醒） */
export async function fetchRecentObsidianChangedFiles(
  settings: AiResidentSettings,
  maxNotes = 5,
): Promise<readonly string[]> {
  if (!isObsidianConfigured(settings)) return [];
  const repo = normalizeRepo(settings.obsidianRepo);
  const branch = settings.obsidianBranch.trim() || 'main';
  const apiBase = getApiBase(settings);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const listResp = await fetch(
      `${apiBase}/repos/${repo}/commits?sha=${encodeURIComponent(branch)}&per_page=3`,
      {
        method: 'GET',
        headers: buildHeaders(settings.obsidianToken),
        signal: controller.signal,
      },
    );
    if (!listResp.ok) return [];
    const commits = (await listResp.json()) as readonly { readonly sha?: string }[];
    const picked = new Set<string>();
    for (const c of commits.slice(0, 2)) {
      if (!c.sha) continue;
      const detailResp = await fetch(`${apiBase}/repos/${repo}/commits/${c.sha}`, {
        method: 'GET',
        headers: buildHeaders(settings.obsidianToken),
        signal: controller.signal,
      });
      if (!detailResp.ok) continue;
      const detail = (await detailResp.json()) as {
        readonly files?: readonly { readonly filename?: string }[];
      };
      for (const f of detail.files ?? []) {
        if (
          f.filename &&
          f.filename.toLowerCase().endsWith('.md') &&
          !f.filename.startsWith('.obsidian/')
        ) {
          picked.add(f.filename);
          if (picked.size >= maxNotes) break;
        }
      }
      if (picked.size >= maxNotes) break;
    }
    return Array.from(picked);
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

/** 规范化 Obsidian 目录路径（去首尾斜杠并统一正斜杠） */
export function normalizeObsidianFolderPath(raw: string): string {
  return raw.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

/** 读取某个大陆绑定的全部 Obsidian 文件夹列表（兼容旧版单字符串与新版多目录数组） */
export function getContinentBoundFolders(
  settings: AiResidentSettings | undefined,
  continentId: string | null | undefined,
): readonly string[] {
  if (!settings || !continentId) return [];
  const raw = settings.continentFolders?.[continentId];
  if (!raw) return [];
  const list = Array.isArray(raw) ? raw : [raw];
  return Array.from(
    new Set(list.map((item) => normalizeObsidianFolderPath(String(item))).filter(Boolean)),
  );
}

/** 判断一篇笔记是否位于任意一个指定文件夹（含子目录）下 */
export function isNoteInFolders(
  file: Pick<ObsidianFileEntry, 'folder'>,
  folders: readonly string[],
): boolean {
  if (folders.length === 0) return false;
  const lowerFolder = file.folder.toLowerCase();
  for (const raw of folders) {
    const clean = normalizeObsidianFolderPath(raw).toLowerCase();
    if (!clean) continue;
    if (lowerFolder === clean || lowerFolder.startsWith(`${clean}/`)) {
      return true;
    }
  }
  return false;
}

/**
 * 本地检索与筛选最相关的 Obsidian `.md` 笔记：
 * - 无搜索词时：优先展示当前大陆绑定的全部目录内文档，再补充其余文档；
 * - 有搜索词时：支持键入目录名/路径片段或文件名在全库中检索（命中全部关键词），同相关度下优先排当前大陆关联文档。
 */
export function searchObsidianNotes(
  files: readonly ObsidianFileEntry[],
  query: string,
  boundFolders?: string | readonly string[] | null,
  limit = 36,
): readonly ObsidianFileEntry[] {
  const folderList = (
    Array.isArray(boundFolders)
      ? boundFolders
      : boundFolders
        ? [boundFolders]
        : []
  )
    .map((f) => normalizeObsidianFolderPath(String(f)).toLowerCase())
    .filter(Boolean);

  const rawTrimmed = query.trim().toLowerCase().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const tokens = rawTrimmed
    .split(/[\s,，。！？、/]+/)
    .filter((t) => t.length >= 1);

  const scored: { readonly file: ObsidianFileEntry; readonly score: number }[] = [];
  for (const file of files) {
    const lowerPath = file.path.toLowerCase();
    const lowerName = file.name.toLowerCase();
    const lowerFolder = file.folder.toLowerCase();
    const inBound = folderList.some(
      (cf) => lowerFolder === cf || lowerFolder.startsWith(`${cf}/`),
    );

    if (tokens.length === 0) {
      // 无检索词时：大陆关联文档置顶（+100），其余文档保留在下方供浏览
      scored.push({ file, score: inBound ? 100 : 1 });
      continue;
    }

    let score = inBound ? 22 : 0;
    let matchedCount = 0;

    // 整段路径/目录前缀精确命中（如用户输入 "计网/实验" 或 "Courses/OS"）
    if (rawTrimmed) {
      if (lowerFolder === rawTrimmed || lowerFolder.startsWith(`${rawTrimmed}/`)) {
        score += 85;
      } else if (lowerFolder.includes(rawTrimmed)) {
        score += 55;
      } else if (lowerName === rawTrimmed) {
        score += 80;
      } else if (lowerPath.includes(rawTrimmed)) {
        score += 42;
      }
    }

    for (const tok of tokens) {
      if (lowerFolder === tok || lowerFolder.split('/').includes(tok)) {
        score += 48;
        matchedCount += 1;
      } else if (lowerFolder.includes(tok)) {
        score += 34;
        matchedCount += 1;
      } else if (lowerName === tok) {
        score += 60;
        matchedCount += 1;
      } else if (lowerName.includes(tok)) {
        score += 32;
        matchedCount += 1;
      } else if (lowerPath.includes(tok)) {
        score += 18;
        matchedCount += 1;
      }
    }

    // 必须命中全部检索词，确保键入其他目录名时精准列出该目录文档，不被不相关文档淹没
    if (matchedCount < tokens.length) {
      continue;
    }
    scored.push({ file, score });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.file.path.localeCompare(b.file.path, 'zh-CN');
  });

  return scored.slice(0, limit).map((s) => s.file);
}

// ============================================================================
// Obsidian 白名单目录安全写入（仅允许向用户明确授权的文件夹写入新 .md 笔记）
// ============================================================================

/** 读取用户在设置中明确授权允许写入的 Obsidian 文件夹白名单（默认空数组 = 全库只读禁止写入） */
export function getObsidianWriteAllowedFolders(
  settings: AiResidentSettings | undefined,
): readonly string[] {
  if (!settings?.obsidianWriteFolders || !Array.isArray(settings.obsidianWriteFolders)) {
    return [];
  }
  return Array.from(
    new Set(
      settings.obsidianWriteFolders
        .map((f) => normalizeObsidianFolderPath(String(f)))
        .filter(
          (f) =>
            f.length > 0 &&
            !f.includes('..') &&
            !f.toLowerCase().startsWith('.git') &&
            !f.toLowerCase().startsWith('.obsidian'),
        ),
    ),
  );
}

/** 清理文件名中的非法路径字符并强制补全 .md 后缀 */
export function sanitizeObsidianMarkdownFileName(rawName: string): string {
  const base = rawName
    .trim()
    .replace(/[\\/:*?"<>|\r\n\t]+/g, '_')
    .replace(/\.{2,}/g, '.')
    .replace(/^_+|_+$/g, '')
    .slice(0, 72);
  const safeBase = base || `水课纪要_${new Date().toISOString().slice(0, 10)}`;
  return safeBase.toLowerCase().endsWith('.md') ? safeBase : `${safeBase}.md`;
}

/** 严格校验目标文件路径是否落在用户授权的写入白名单目录内（防止路径穿越与越权写入） */
export function isPathAllowedForObsidianWrite(
  settings: AiResidentSettings | undefined,
  targetFilePath: string,
): { readonly allowed: boolean; readonly normalizedPath: string; readonly reason?: string } {
  const normalized = normalizeObsidianFolderPath(targetFilePath);
  if (!normalized) {
    return { allowed: false, normalizedPath: '', reason: '目标文件路径为空' };
  }
  if (normalized.includes('..') || /[\x00-\x1f]/.test(normalized)) {
    return { allowed: false, normalizedPath: normalized, reason: '路径包含非法字符或上级目录跳转（..）' };
  }
  const lower = normalized.toLowerCase();
  if (lower.startsWith('.git/') || lower.startsWith('.obsidian/') || !lower.endsWith('.md')) {
    return { allowed: false, normalizedPath: normalized, reason: '仅允许在普通目录中写入 Markdown (.md) 文件' };
  }
  const lastSlash = normalized.lastIndexOf('/');
  if (lastSlash <= 0) {
    return {
      allowed: false,
      normalizedPath: normalized,
      reason: '出于安全限制，不允许向仓库根目录直接写入，请选择已授权的子文件夹',
    };
  }
  const parentDirLower = normalized.slice(0, lastSlash).toLowerCase();
  const allowedFolders = getObsidianWriteAllowedFolders(settings);
  if (allowedFolders.length === 0) {
    return {
      allowed: false,
      normalizedPath: normalized,
      reason: '尚未授权任何可写入文件夹，请先在「设置 → AI 与笔记」中勾选允许写入的目录',
    };
  }
  const matched = allowedFolders.some((dir) => {
    const dirLower = dir.toLowerCase();
    return parentDirLower === dirLower || parentDirLower.startsWith(`${dirLower}/`);
  });
  if (!matched) {
    return {
      allowed: false,
      normalizedPath: normalized,
      reason: `目标目录「${normalized.slice(0, lastSlash)}」不在允许写入白名单内`,
    };
  }
  return { allowed: true, normalizedPath: normalized };
}

function encodeGitHubContentsPath(path: string): string {
  return path
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

/**
 * 将水课总结或学习纪要安全写入 Obsidian GitHub 私人仓库的「白名单授权文件夹」：
 * - 双重白名单权限校验（绝不越权修改非授权目录）；
 * - 若同名文件已存在且未允许覆盖，自动追加时间戳后缀防止误删既有笔记；
 * - 写入成功后自动清理本地目录树缓存，立即可被 @ 引用。
 */
export async function writeObsidianNoteToGitHub(
  settings: AiResidentSettings,
  params: {
    readonly folder: string;
    readonly fileName: string;
    readonly content: string;
    readonly commitMessage?: string;
    readonly allowOverwrite?: boolean;
  },
): Promise<{
  readonly ok: boolean;
  readonly path?: string;
  readonly htmlUrl?: string;
  readonly error?: string;
}> {
  if (!isObsidianConfigured(settings)) {
    return { ok: false, error: '尚未配置 Obsidian GitHub 仓库或 Token' };
  }
  const cleanFolder = normalizeObsidianFolderPath(params.folder);
  const safeFile = sanitizeObsidianMarkdownFileName(params.fileName);
  let targetPath = `${cleanFolder}/${safeFile}`;

  const check = isPathAllowedForObsidianWrite(settings, targetPath);
  if (!check.allowed) {
    return { ok: false, error: check.reason ?? '目标目录未被授权写入' };
  }
  targetPath = check.normalizedPath;

  const repo = normalizeRepo(settings.obsidianRepo);
  const branch = settings.obsidianBranch.trim() || 'main';
  const apiBase = getApiBase(settings);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 22_000);
  try {
    // 1. 先检查同名文件是否存在，默认绝不静默覆盖既有笔记
    let existingSha: string | undefined;
    const probeUrl = `${apiBase}/repos/${repo}/contents/${encodeGitHubContentsPath(targetPath)}?ref=${encodeURIComponent(branch)}`;
    const probeResp = await fetch(probeUrl, {
      method: 'GET',
      headers: buildHeaders(settings.obsidianToken),
      signal: controller.signal,
    });
    if (probeResp.ok) {
      const existing = (await probeResp.json()) as { readonly sha?: string };
      if (params.allowOverwrite && existing.sha) {
        existingSha = existing.sha;
      } else {
        const now = new Date();
        const stamp = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
        const stem = safeFile.replace(/\.md$/i, '');
        targetPath = `${cleanFolder}/${stem}-${stamp}.md`;
      }
    }

    // 2. 再次校验最终路径（纵深防御）
    const finalCheck = isPathAllowedForObsidianWrite(settings, targetPath);
    if (!finalCheck.allowed) {
      return { ok: false, error: finalCheck.reason ?? '最终路径未通过写入白名单校验' };
    }

    // 3. 调用 GitHub Contents API PUT 写入
    const putUrl = `${apiBase}/repos/${repo}/contents/${encodeGitHubContentsPath(finalCheck.normalizedPath)}`;
    const bodyPayload: Record<string, unknown> = {
      message: params.commitMessage?.trim() || `docs(terra): add lecture note ${finalCheck.normalizedPath}`,
      content: encodeBase64Utf8(params.content),
      branch,
    };
    if (existingSha) {
      bodyPayload.sha = existingSha;
    }

    const putResp = await fetch(putUrl, {
      method: 'PUT',
      headers: {
        ...buildHeaders(settings.obsidianToken),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(bodyPayload),
      signal: controller.signal,
    });

    if (!putResp.ok) {
      if (putResp.status === 401) {
        return { ok: false, error: 'GitHub Token 无效或已过期，请检查设置' };
      }
      if (putResp.status === 403 || putResp.status === 404) {
        return {
          ok: false,
          error: `GitHub 拒绝写入（HTTP ${putResp.status}）：请确认该仓库 Fine-grained Token 已开启「Contents: Read and write」权限`,
        };
      }
      const errText = await putResp.text().catch(() => '');
      return {
        ok: false,
        error: `写入失败（HTTP ${putResp.status}）${errText ? `：${errText.slice(0, 120)}` : ''}`,
      };
    }

    const resultJson = (await putResp.json()) as {
      readonly content?: { readonly path?: string; readonly html_url?: string };
    };
    try {
      localStorage.removeItem(TREE_CACHE_KEY);
    } catch {
      // ignore
    }
    return {
      ok: true,
      path: resultJson.content?.path ?? finalCheck.normalizedPath,
      htmlUrl: resultJson.content?.html_url,
    };
  } catch (err) {
    const msg =
      err instanceof DOMException && err.name === 'AbortError'
        ? '写入 GitHub 超时，请检查网络或代理设置'
        : err instanceof Error
          ? err.message
          : '未知网络异常';
    return { ok: false, error: msg };
  } finally {
    clearTimeout(timeout);
  }
}
