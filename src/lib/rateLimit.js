import { Redis } from '@upstash/redis';

let _client = null;

function getClient() {
  if (_client) return _client;
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    throw new Error('UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN must be set');
  }
  _client = new Redis({ url, token });
  return _client;
}

/**
 * Atomic multi-dimension fixed-window rate limit.
 *
 * Each check has its own counter in Redis. We INCR all counters in a single
 * pipeline and set TTLs on first hit (NX). If any counter exceeds its limit,
 * we deny — but we don't decrement, so attackers who get throttled don't get
 * "free" retries by way of failed validations downstream.
 *
 * Fail-closed on Redis error: returns { ok: false } so callers send a 5xx-equivalent
 * 429. We never silently allow traffic when the limiter is down.
 *
 * @param {Array<{ key: string, limit: number, windowMs: number, label: string }>} checks
 * @returns {Promise<{ ok: true } | { ok: false, denied: string, retryAfterMs: number }>}
 */
export async function checkRateLimits(checks) {
  if (!Array.isArray(checks) || checks.length === 0) return { ok: true };

  let redis;
  try {
    redis = getClient();
  } catch (err) {
    console.error('[rate-limit] Upstash unavailable:', err.message);
    return { ok: false, denied: 'redis-unavailable', retryAfterMs: 5000 };
  }

  try {
    const pipeline = redis.pipeline();
    for (const c of checks) {
      const seconds = Math.max(1, Math.ceil(c.windowMs / 1000));
      pipeline.incr(c.key);
      pipeline.expire(c.key, seconds, 'NX');
    }
    const results = await pipeline.exec();

    for (let i = 0; i < checks.length; i++) {
      const c = checks[i];
      const count = Number(results[i * 2]);
      if (count > c.limit) {
        let retryAfterMs = c.windowMs;
        try {
          const ttl = await redis.pttl(c.key);
          if (ttl > 0) retryAfterMs = ttl;
        } catch {
          // fall back to windowMs
        }
        return { ok: false, denied: c.label, retryAfterMs };
      }
    }
    return { ok: true };
  } catch (err) {
    console.error('[rate-limit] Redis pipeline failed:', err.message);
    return { ok: false, denied: 'redis-error', retryAfterMs: 5000 };
  }
}

/**
 * Increment a failure counter (e.g. failed passcode attempts) and return the new value.
 * Used to enforce a hard per-token cap that survives across IP rotation.
 */
export async function incrementCounter(key, windowMs) {
  try {
    const redis = getClient();
    const seconds = Math.max(1, Math.ceil(windowMs / 1000));
    const pipeline = redis.pipeline();
    pipeline.incr(key);
    pipeline.expire(key, seconds, 'NX');
    const results = await pipeline.exec();
    return Number(results[0]);
  } catch (err) {
    console.error('[rate-limit] incrementCounter failed:', err.message);
    return 0;
  }
}

export async function resetCounter(key) {
  try {
    const redis = getClient();
    await redis.del(key);
  } catch (err) {
    console.error('[rate-limit] resetCounter failed:', err.message);
  }
}
