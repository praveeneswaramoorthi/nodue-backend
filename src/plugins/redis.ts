import Redis from "ioredis";
import { env } from "../config/env";

export const redis = new Redis(env.REDIS_URL, {
  maxRetriesPerRequest: 1,
  connectTimeout: 1500,
  commandTimeout: 400,
  enableOfflineQueue: false,
  retryStrategy(times) {
    const delay = Math.min(times * 500, 5000);
    return delay;
  },
  enableReadyCheck: true,
  lazyConnect: true,
});

redis.on("error", (err) => {
  console.warn("⚠️ Redis warning/error:", err.message);
});

// Dedicated client for the distributed rate limiter (shared counters across
// backend instances). Tight failure budget: a degraded Redis must fail fast
// so request handling never queues behind store retries (the limiter is
// configured to skip on store errors — see app.ts for the rationale).
export const rateLimitRedis = new Redis(env.REDIS_URL, {
  maxRetriesPerRequest: 1,
  connectTimeout: 1500,
  commandTimeout: 400,
  enableOfflineQueue: false,
  retryStrategy(times) {
    return Math.min(times * 500, 5000);
  },
  enableReadyCheck: true,
  lazyConnect: true,
});

rateLimitRedis.on("error", (err) => {
  console.warn("⚠️ Rate-limit Redis warning/error:", err.message);
});

// Fast in-process L1 cache with TTL so hot keys (user:active, dashboards,
// departments) resolve in <0.05ms even when Redis is remote or offline.
const L1_MAX_ENTRIES = 2000;
const L1_DEFAULT_TTL_MS = 30_000;
const l1Cache = new Map<string, { value: unknown; expiresAt: number }>();

function l1Set(key: string, value: unknown, ttlSeconds?: number): void {
  if (l1Cache.size >= L1_MAX_ENTRIES) {
    const now = Date.now();
    for (const [k, entry] of l1Cache) {
      if (entry.expiresAt <= now) l1Cache.delete(k);
    }
    if (l1Cache.size >= L1_MAX_ENTRIES) l1Cache.clear();
  }
  const ttlMs = ttlSeconds ? Math.min(ttlSeconds * 1000, 120_000) : L1_DEFAULT_TTL_MS;
  l1Cache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

function globToRegex(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`);
}

export const cacheService = {
  async get<T>(key: string): Promise<T | null> {
    const local = l1Cache.get(key);
    if (local) {
      if (local.expiresAt > Date.now()) {
        return local.value as T;
      }
      l1Cache.delete(key);
    }

    if (redis.status !== "ready") {
      return null;
    }

    try {
      const data = await redis.get(key);
      if (!data) return null;
      const parsed = JSON.parse(data) as T;
      l1Set(key, parsed, 30);
      return parsed;
    } catch {
      return null;
    }
  },

  async set(key: string, value: unknown, ttlSeconds?: number): Promise<void> {
    l1Set(key, value, ttlSeconds);
    if (redis.status !== "ready") return;
    try {
      const serialized = JSON.stringify(value);
      if (ttlSeconds) {
        await redis.set(key, serialized, "EX", ttlSeconds);
      } else {
        await redis.set(key, serialized);
      }
    } catch {
      // L1 cache remains valid; Redis failures must never stall requests
    }
  },

  async del(key: string): Promise<void> {
    l1Cache.delete(key);
    if (redis.status !== "ready") return;
    try {
      await redis.del(key);
    } catch {
      // Non-fatal
    }
  },

  async invalidatePattern(pattern: string): Promise<void> {
    const re = globToRegex(pattern);
    for (const k of l1Cache.keys()) {
      if (re.test(k)) l1Cache.delete(k);
    }
    if (redis.status !== "ready") return;
    try {
      let cursor = "0";
      do {
        const [nextCursor, keys] = await redis.scan(cursor, "MATCH", pattern, "COUNT", 100);
        cursor = nextCursor;
        if (keys.length > 0) {
          await redis.del(...keys);
        }
      } while (cursor !== "0");
    } catch {
      // Non-fatal
    }
  },
};

export async function connectRedis(): Promise<void> {
  try {
    await redis.connect();
    console.log("✅ Redis connected successfully");
  } catch (err) {
    console.warn("⚠️ Redis connection failed on startup, caching will fallback gracefully:", (err as Error).message);
  }
}

export async function disconnectRedis(): Promise<void> {
  try {
    await rateLimitRedis.quit();
  } catch {
    rateLimitRedis.disconnect();
  }
  try {
    await redis.quit();
  } catch {
    redis.disconnect();
  }
}

export async function checkRedisHealth(): Promise<boolean> {
  try {
    const res = await redis.ping();
    return res === "PONG";
  } catch {
    return false;
  }
}
