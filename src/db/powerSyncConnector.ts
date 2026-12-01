import {
  UpdateType,
  type AbstractPowerSyncDatabase,
  type PowerSyncBackendConnector,
  type PowerSyncCredentials,
} from '@powersync/web';
import { getSupabaseClient, getSyncConfig } from './supabaseClient';

/** 不可恢复的 Postgres 约束错误码（丢弃坏事务避免永久阻塞离线同步队列） */
const FATAL_PG_ERROR_PREFIXES: readonly string[] = ['22', '23', '42'];

/** 用于兼容旧版 Postgres 中 `city_bounties.city_node_id uuid not null` 的空占位 UUID */
export const NIL_UUID = '00000000-0000-0000-0000-000000000000';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidUuid(val: unknown): val is string {
  return typeof val === 'string' && UUID_RE.test(val);
}

function isFatalPgError(code: string | undefined): boolean {
  if (!code) return false;
  return FATAL_PG_ERROR_PREFIXES.some((prefix) => code.startsWith(prefix));
}

function normalizeRecordForPostgres(
  table: string,
  opData: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!opData) return out;

  for (const [key, value] of Object.entries(opData)) {
    if (key === 'is_deleted' || key === 'opened' || key === 'loot_claimed') {
      out[key] = Boolean(value);
    } else if (key === 'city_node_id') {
      out[key] = isValidUuid(value) ? value : NIL_UUID;
    } else if (key === 'placed_node_id' || key === 'chapter_id') {
      out[key] = isValidUuid(value) ? value : null;
    } else if (key === 'last_visited_at') {
      out[key] =
        typeof value === 'string' && value.trim()
          ? value
          : (typeof opData.updated_at === 'string' && opData.updated_at) ||
            (typeof opData.created_at === 'string' && opData.created_at) ||
            new Date().toISOString();
    } else if (
      (key === 'aha_notes_json' ||
        key === 'brain_dumps_json' ||
        key === 'reward_preview_json') &&
      typeof value === 'string'
    ) {
      try {
        out[key] = JSON.parse(value);
      } catch {
        out[key] = table === 'city_bounties' ? null : [];
      }
    } else {
      out[key] = value;
    }
  }
  return out;
}

/**
 * Supabase <-> PowerSync 双向同步连接器：
 * - `fetchCredentials`: 使用当前登录用户的 Supabase JWT 令牌与 PowerSync Cloud 端点鉴权；
 * - `uploadData`: 自动将本地 SQLite 离线写入事务队列（PUT/PATCH/DELETE）批量推送到 Supabase Postgres。
 */
export class TerraSupabaseConnector implements PowerSyncBackendConnector {
  public async fetchCredentials(): Promise<PowerSyncCredentials | null> {
    const client = getSupabaseClient();
    const cfg = getSyncConfig();
    if (!client || !cfg.powerSyncUrl) {
      return null;
    }

    const {
      data: { session },
      error,
    } = await client.auth.getSession();

    if (error || !session) {
      return null;
    }

    return {
      endpoint: cfg.powerSyncUrl,
      token: session.access_token,
      expiresAt: session.expires_at ? new Date(session.expires_at * 1000) : undefined,
    };
  }

  public async uploadData(database: AbstractPowerSyncDatabase): Promise<void> {
    const transaction = await database.getNextCrudTransaction();
    if (!transaction) {
      return;
    }

    const client = getSupabaseClient();
    if (!client) {
      return;
    }

    try {
      for (const op of transaction.crud) {
        const table = client.from(op.table);
        const payload = normalizeRecordForPostgres(op.table, op.opData);
        let result: { error: { code?: string; message: string } | null } = { error: null };

        if (op.op === UpdateType.PUT) {
          result = await table.upsert({ ...payload, id: op.id });
        } else if (op.op === UpdateType.PATCH) {
          result = await table.update(payload).eq('id', op.id);
        } else if (op.op === UpdateType.DELETE) {
          result = await table.delete().eq('id', op.id);
        }

        if (result.error) {
          if (isFatalPgError(result.error.code)) {
            console.error(
              `[TerraPowerSync] Dropping fatal CRUD op on ${op.table}:`,
              result.error.message,
            );
          } else {
            throw new Error(result.error.message);
          }
        }
      }

      await transaction.complete();
    } catch (err) {
      console.warn('[TerraPowerSync] Upload deferred (offline or transient error):', err);
      throw err;
    }
  }
}
