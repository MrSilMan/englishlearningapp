import { consumeRateLimit, type RateLimitRule } from "./rate-limit";

const windowSeconds = 15 * 60;
// Protects the inbox of whoever owns the address. The answer never says if it belongs to a student.
const REQUESTS_PER_EMAIL: RateLimitRule = { name: "access-email", limit: 3, windowSeconds };
const REQUESTS_PER_IP: RateLimitRule = { name: "access-email-ip", limit: 20, windowSeconds };
const SIGN_INS_PER_IP: RateLimitRule = { name: "access-link-ip", limit: 60, windowSeconds };

export async function allowAccessRequest(email: string, ip: string | null): Promise<boolean> {
  if (ip && !(await consumeRateLimit(REQUESTS_PER_IP, ip)).allowed) return false;
  return (await consumeRateLimit(REQUESTS_PER_EMAIL, email)).allowed;
}

export async function allowAccessLink(ip: string | null): Promise<boolean> {
  return ip === null || (await consumeRateLimit(SIGN_INS_PER_IP, ip)).allowed;
}
