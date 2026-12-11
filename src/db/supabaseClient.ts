import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import {
  pushWebViewAuthTokensToNative,
  readNativeRefreshedAuthTokens,
} from '@/native/focusGuardBridge';

const SUPABASE_AUTH_STORAGE_KEY = 'terra-supabase-auth-session';

const DEFAULT_CLOUD_SYNC_CONFIG: CloudSyncConfig = {
  supabaseUrl: '',
  supabaseAnonKey: '',
  powerSyncUrl: '',
};

function decodeJwtExpSeconds(jwt: string): number | null {
  try {
    const parts = jwt.split('.');
    if (parts.length < 2) return null;
    const base64 = parts[1]!.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const decoded = JSON.parse(atob(padded)) as { readonly exp?: unknown };
    return typeof decoded.exp === 'number' && Number.isFinite(decoded.exp) ? decoded.exp : null;
  } catch {
    return null;
  }
}

/**
 * 若 Android 原生后台护航服务在 WebView 休眠/夜间期间轮换了 Supabase refresh_token，
 * 在 @supabase/supabase-js 读取 localStorage 之前同步原地合入新 token，
 * 彻底杜绝 WebView 拿旧 refresh_token 触发 Supabase 复用吊销而被退出登录！
 */
function mergeNativeRefreshedTokensIntoLocalStorage(): {
  readonly accessToken: string;
  readonly refreshToken: string;
} | null {
  if (typeof window === 'undefined') return null;
  const nativeTokens = readNativeRefreshedAuthTokens();
  if (!nativeTokens) return null;

  try {
    const raw = window.localStorage.getItem(SUPABASE_AUTH_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const exp = decodeJwtExpSeconds(nativeTokens.accessToken);
      const patched: Record<string, unknown> = {
        ...parsed,
        access_token: nativeTokens.accessToken,
        refresh_token: nativeTokens.refreshToken,
        ...(exp !== null ? { expires_at: exp } : {}),
      };
      window.localStorage.setItem(SUPABASE_AUTH_STORAGE_KEY, JSON.stringify(patched));
    }
    pushWebViewAuthTokensToNative(nativeTokens.accessToken, nativeTokens.refreshToken);
    return {
      accessToken: nativeTokens.accessToken,
      refreshToken: nativeTokens.refreshToken,
    };
  } catch {
    return null;
  }
}

const terraAuthStorage = {
  getItem(key: string): string | null {
    if (typeof window === 'undefined') return null;
    if (key === SUPABASE_AUTH_STORAGE_KEY) {
      mergeNativeRefreshedTokensIntoLocalStorage();
    }
    return window.localStorage.getItem(key);
  },
  setItem(key: string, value: string): void {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(key, value);
    if (key === SUPABASE_AUTH_STORAGE_KEY) {
      try {
        const parsed = JSON.parse(value) as {
          readonly access_token?: unknown;
          readonly refresh_token?: unknown;
        };
        if (
          typeof parsed.access_token === 'string' &&
          parsed.access_token.length > 0 &&
          typeof parsed.refresh_token === 'string' &&
          parsed.refresh_token.length > 0
        ) {
          pushWebViewAuthTokensToNative(parsed.access_token, parsed.refresh_token);
        }
      } catch {
        // 忽略非 JSON 格式存储
      }
    }
  },
  removeItem(key: string): void {
    if (typeof window === 'undefined') return;
    window.localStorage.removeItem(key);
  },
};

/** Android 从后台唤醒时主动将原生后台轮换后的新会话合入正在运行的 Supabase 客户端内存态 */
export async function adoptNativeRefreshedSessionIfNeeded(): Promise<void> {
  const merged = mergeNativeRefreshedTokensIntoLocalStorage();
  if (!merged || !cachedClient) {
    return;
  }
  try {
    await cachedClient.auth.setSession({
      access_token: merged.accessToken,
      refresh_token: merged.refreshToken,
    });
  } catch {
    // 若网络暂不可用，localStorage 已完成最新 token 落盘，稍后自动恢复
  }
}

export interface CloudSyncConfig {
  readonly supabaseUrl: string;
  readonly supabaseAnonKey: string;
  readonly powerSyncUrl: string;
}

export function getSyncConfig(): CloudSyncConfig {
  const envUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
  const envAnon = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim();
  const envPs = (import.meta.env.VITE_POWERSYNC_URL as string | undefined)?.trim();

  return {
    supabaseUrl: envUrl || DEFAULT_CLOUD_SYNC_CONFIG.supabaseUrl,
    supabaseAnonKey: envAnon || DEFAULT_CLOUD_SYNC_CONFIG.supabaseAnonKey,
    powerSyncUrl: envPs || DEFAULT_CLOUD_SYNC_CONFIG.powerSyncUrl,
  };
}

let cachedClient: SupabaseClient | null = null;
let cachedConfigKey = '';

export function isSupabaseConfigured(cfg: CloudSyncConfig = getSyncConfig()): boolean {
  return Boolean(cfg.supabaseUrl && cfg.supabaseAnonKey);
}

export function isPowerSyncConfigured(cfg: CloudSyncConfig = getSyncConfig()): boolean {
  return Boolean(cfg.supabaseUrl && cfg.supabaseAnonKey && cfg.powerSyncUrl);
}

export function getSupabaseClient(): SupabaseClient | null {
  const cfg = getSyncConfig();
  if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) {
    return null;
  }
  const key = `${cfg.supabaseUrl}::${cfg.supabaseAnonKey}`;
  if (cachedClient && cachedConfigKey === key) {
    return cachedClient;
  }
  // 在创建 Supabase 客户端前先合入 Android 原生后台可能已轮换的最新 refresh_token
  mergeNativeRefreshedTokensIntoLocalStorage();
  cachedClient = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storageKey: SUPABASE_AUTH_STORAGE_KEY,
      storage: terraAuthStorage,
    },
  });
  cachedConfigKey = key;
  return cachedClient;
}

export async function getCurrentSession(): Promise<Session | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  const { data } = await client.auth.getSession();
  return data.session ?? null;
}

export async function signInWithEmail(
  email: string,
  password: string,
): Promise<{ readonly ok: boolean; readonly error?: string; readonly session?: Session | null }> {
  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, error: '请先配置 Supabase URL 与 Anon Key' };
  }
  const { data, error } = await client.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error) {
    return { ok: false, error: error.message };
  }
  return { ok: true, session: data.session };
}

export async function signUpWithEmail(
  email: string,
  password: string,
): Promise<{ readonly ok: boolean; readonly error?: string; readonly needsConfirmation?: boolean }> {
  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, error: '请先配置 Supabase URL 与 Anon Key' };
  }
  const { data, error } = await client.auth.signUp({
    email: email.trim(),
    password,
  });
  if (error) {
    return { ok: false, error: error.message };
  }
  return {
    ok: true,
    needsConfirmation: !data.session,
  };
}

export async function signInWithGitHub(): Promise<{ readonly ok: boolean; readonly error?: string }> {
  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, error: '请先配置 Supabase URL 与 Anon Key' };
  }
  const redirectTo = typeof window !== 'undefined' ? window.location.origin : undefined;
  const { error } = await client.auth.signInWithOAuth({
    provider: 'github',
    options: { redirectTo },
  });
  if (error) {
    return { ok: false, error: error.message };
  }
  return { ok: true };
}

export async function signOutSupabase(): Promise<void> {
  const client = getSupabaseClient();
  if (!client) return;
  await client.auth.signOut();
}
