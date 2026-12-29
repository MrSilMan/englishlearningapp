import { createHash } from "node:crypto";
import { getRedis } from "@/server/redis/client";

export type RateLimitRule = { name: string; limit: number; windowSeconds: number };
export type RateLimitResult = { allowed: boolean; retryAfterSeconds: number };

// One script, so counting and setting the expiry cannot be interrupted halfway.
const CONSUME = `
local count = redis.call("INCR", KEYS[1])
if count == 1 then redis.call("EXPIRE", KEYS[1], ARGV[1]) end
return { count, redis.call("TTL", KEYS[1]) }
`;

/** Counts one attempt. Throws if Redis is unavailable, so protected actions fail closed. */
export async function consumeRateLimit(rule: RateLimitRule, identifier: string): Promise<RateLimitResult> {
  // Hashed, so emails and IP addresses are not readable in Redis.
  const id = createHash("sha256").update(identifier).digest("base64url");
  const [count, ttl] = (await getRedis().eval(
    CONSUME,
    1,
    `rate-limit:${rule.name}:${id}`,
    rule.windowSeconds,
  )) as [number, number];
  const allowed = count <= rule.limit;
  return { allowed, retryAfterSeconds: allowed ? 0 : Math.max(ttl, 1) };
}
