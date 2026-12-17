import { HubError } from './errors';

/** Caps the number of tool calls running at once; a call over the cap fails fast with OVERLOADED. */
export interface Limiter {
  run<T>(task: () => Promise<T>): Promise<T>;
  readonly active: number;
}

export function concurrencyLimiter(max: number): Limiter {
  if (!Number.isInteger(max) || max < 1) throw new Error('The concurrency limit must be a positive integer.');
  let active = 0;
  return {
    get active() {
      return active;
    },
    async run(task) {
      if (active >= max) throw new HubError('OVERLOADED');
      active += 1;
      try {
        return await task();
      } finally {
        active -= 1;
      }
    },
  };
}

/** A small in-memory cache with a time to live, for read results of one user. */
export interface TtlCache<V> {
  get(key: string): V | undefined;
  set(key: string, value: V): void;
  delete(key: string): void;
}

export function ttlCache<V>(ttlMs: number, now: () => number = Date.now): TtlCache<V> {
  const entries = new Map<string, { value: V; expires: number }>();
  return {
    get(key) {
      const hit = entries.get(key);
      if (!hit) return undefined;
      if (hit.expires <= now()) {
        entries.delete(key);
        return undefined;
      }
      return hit.value;
    },
    set(key, value) {
      entries.set(key, { value, expires: now() + ttlMs });
    },
    delete(key) {
      entries.delete(key);
    },
  };
}
