export interface CacheLimits {
  maxEntries: number;
  freshMs: number;
}

interface Entry<T> {
  at: number;
  value: T;
}

interface FreshMap<T> {
  get: (key: string, now: number) => T | undefined;
  set: (key: string, value: T, now: number) => void;
  delete: (key: string) => void;
  size: () => number;
}

const evictOldest = <T>(entries: Map<string, Entry<T>>, maxEntries: number): void => {
  while (entries.size >= maxEntries) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) {
      return;
    }
    entries.delete(oldest);
  }
};

const makeRoom = <T>(entries: Map<string, Entry<T>>, limits: CacheLimits, now: number): void => {
  for (const [key, entry] of entries) {
    if (now - entry.at >= limits.freshMs) {
      entries.delete(key);
    }
  }
  evictOldest(entries, limits.maxEntries);
};

const freshMap = <T>(limits: CacheLimits): FreshMap<T> => {
  const entries = new Map<string, Entry<T>>();
  return {
    get: (key, now) => {
      const entry = entries.get(key);
      return entry !== undefined && now - entry.at < limits.freshMs ? entry.value : undefined;
    },
    set: (key, value, now) => {
      if (!entries.delete(key) && entries.size >= limits.maxEntries) {
        makeRoom(entries, limits, now);
      }
      entries.set(key, { at: now, value });
    },
    delete: (key) => {
      entries.delete(key);
    },
    size: () => entries.size,
  };
};

export interface Cached<T> {
  tenant: T | null;
}

export interface TenantCache<T> {
  lookup: (id: string, now: number) => Cached<T> | undefined;
  remember: (id: string, tenant: T | null, now: number) => void;
  sizes: () => { known: number; missing: number };
}

export const createTenantCache = <T>(known: CacheLimits, missing: CacheLimits): TenantCache<T> => {
  const found = freshMap<T>(known);
  const absent = freshMap<true>(missing);
  return {
    lookup: (id, now) => {
      const tenant = found.get(id, now);
      if (tenant !== undefined) {
        return { tenant };
      }
      return absent.get(id, now) === undefined ? undefined : { tenant: null };
    },
    remember: (id, tenant, now) => {
      if (tenant === null) {
        found.delete(id);
        absent.set(id, true, now);
        return;
      }
      absent.delete(id);
      found.set(id, tenant, now);
    },
    sizes: () => ({ known: found.size(), missing: absent.size() }),
  };
};
