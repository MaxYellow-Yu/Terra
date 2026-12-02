import type { StateStorage } from 'zustand/middleware';

const IDB_NAME = 'terra-local-first-db';
const IDB_VERSION = 1;
const IDB_STORE_NAME = 'kv_snapshots';

/**
 * 进程内降级存储（用于非浏览器环境或隐私模式禁用持久化时）
 */
const memoryFallback = new Map<string, string>();
/**
 * 水合写入保护闸门：
 * 任何 key 在尚未完成首次异步 getItem 读取前，禁止 setItem 写入，
 * 彻底杜绝应用冷启动/Vite 刷新瞬间，未水合的默认 seedSnapshot 抢先覆盖用户的真实本地存档！
 */
const hydratedStorageKeys = new Set<string>();
let persistWriteUnlocked = false;

/** 由 store 的 onRehydrateStorage 在本地存档完整合并后再显式放行持久化写入 */
export function unlockTerraPersistWrites(): void {
  persistWriteUnlocked = true;
}

export function isTerraPersistWriteUnlocked(): boolean {
  return persistWriteUnlocked;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function isIndexedDBAvailable(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function isLocalStorageAvailable(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  try {
    const probeKey = '__terra_ls_probe__';
    window.localStorage.setItem(probeKey, '1');
    window.localStorage.removeItem(probeKey);
    return true;
  } catch {
    return false;
  }
}

function openDatabase(): Promise<IDBDatabase> {
  if (dbPromise !== null) {
    return dbPromise;
  }

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = window.indexedDB.open(IDB_NAME, IDB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
        db.createObjectStore(IDB_STORE_NAME);
      }
    };

    request.onsuccess = () => {
      resolve(request.result);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(request.error ?? new Error('Failed to open IndexedDB'));
    };
  });

  return dbPromise;
}

async function idbGet(key: string): Promise<string | null> {
  const db = await openDatabase();
  return new Promise<string | null>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE_NAME, 'readonly');
    const store = tx.objectStore(IDB_STORE_NAME);
    const req = store.get(key);
    req.onsuccess = () => {
      const result: unknown = req.result;
      resolve(typeof result === 'string' ? result : null);
    };
    req.onerror = () => reject(req.error ?? new Error('IndexedDB get failed'));
  });
}

async function idbSet(key: string, value: string): Promise<void> {
  const db = await openDatabase();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
    const store = tx.objectStore(IDB_STORE_NAME);
    const req = store.put(value, key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error('IndexedDB put failed'));
  });
}

async function idbRemove(key: string): Promise<void> {
  const db = await openDatabase();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
    const store = tx.objectStore(IDB_STORE_NAME);
    const req = store.delete(key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error('IndexedDB delete failed'));
  });
}

/**
 * 混合持久化适配器：
 * 1. 优先使用 IndexedDB（大容量异步存储，承载数百个世界节点与模块化沙盒建筑）。
 * 2. 同步镜像一份轻量备份或无缝降级至 LocalStorage（防止 WebView 特殊权限限制）。
 * 3. 最终兜底为内存 Map，保证单测与无头环境不崩溃。
 */
export const terraStorageAdapter: StateStorage = {
  getItem: async (name: string): Promise<string | null> => {
    try {
      if (isIndexedDBAvailable()) {
        try {
          const value = await idbGet(name);
          if (value !== null) {
            return value;
          }
        } catch {
          // Fallback to LocalStorage below
        }
      }

      if (isLocalStorageAvailable()) {
        const localValue = window.localStorage.getItem(name);
        if (localValue !== null) {
          return localValue;
        }
      }

      return memoryFallback.get(name) ?? null;
    } finally {
      hydratedStorageKeys.add(name);
    }
  },

  setItem: async (name: string, value: string): Promise<void> => {
    // 硬性保护：首次读取与 store 水合尚未完成前，丢弃一切抢跑写入，绝不让默认种子覆写用户存档
    if (!hydratedStorageKeys.has(name) || !persistWriteUnlocked) {
      return;
    }

    memoryFallback.set(name, value);

    let wroteToIdb = false;
    if (isIndexedDBAvailable()) {
      try {
        await idbSet(name, value);
        wroteToIdb = true;
      } catch {
        wroteToIdb = false;
      }
    }

    // 当 IndexedDB 不可用时，或作为轻量镜像写入 LocalStorage（忽略配额溢出异常）
    if (isLocalStorageAvailable() && (!wroteToIdb || value.length < 256_000)) {
      try {
        window.localStorage.setItem(name, value);
      } catch {
        // Quota exceeded in LocalStorage is safe to ignore when IndexedDB succeeded
      }
    }
  },

  removeItem: async (name: string): Promise<void> => {
    memoryFallback.delete(name);

    if (isIndexedDBAvailable()) {
      try {
        await idbRemove(name);
      } catch {
        // Ignore IDB removal error
      }
    }

    if (isLocalStorageAvailable()) {
      try {
        window.localStorage.removeItem(name);
      } catch {
        // Ignore LocalStorage removal error
      }
    }
  },
};
