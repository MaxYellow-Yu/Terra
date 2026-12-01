import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';

const DEFAULT_CLOUD_SYNC_CONFIG: CloudSyncConfig = {
  supabaseUrl: '',
  supabaseAnonKey: '',
  powerSyncUrl: '',
};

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
  cachedClient = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storageKey: 'terra-supabase-auth-session',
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
