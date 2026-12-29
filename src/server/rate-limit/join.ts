import { consumeRateLimit, type RateLimitRule } from "./rate-limit";

const windowSeconds = 15 * 60;
// Many phones on one mobile network can share an IP address, so these limits are generous.
const VIEWS_PER_IP: RateLimitRule = { name: "join-view-ip", limit: 200, windowSeconds };
// The page after the checkout checks again every few seconds until the payment is confirmed.
const STATUS_PER_IP: RateLimitRule = { name: "join-status-ip", limit: 1000, windowSeconds };
const SUBMITS_PER_IP: RateLimitRule = { name: "join-submit-ip", limit: 60, windowSeconds };
const SUBMITS_PER_LINK: RateLimitRule = { name: "join-submit-link", limit: 15, windowSeconds };

// Each request makes a phone ring, and the phone may belong to someone else.
const REQUESTS_PER_PHONE: RateLimitRule = { name: "payment-request-phone", limit: 8, windowSeconds };

export async function allowJoinView(ip: string | null): Promise<boolean> {
  return ip === null || (await consumeRateLimit(VIEWS_PER_IP, ip)).allowed;
}

export async function allowJoinStatus(ip: string | null): Promise<boolean> {
  return ip === null || (await consumeRateLimit(STATUS_PER_IP, ip)).allowed;
}

export async function allowJoinSubmit(tokenHash: string, ip: string | null): Promise<boolean> {
  const checks = [consumeRateLimit(SUBMITS_PER_LINK, tokenHash)];
  if (ip) checks.push(consumeRateLimit(SUBMITS_PER_IP, ip));
  return (await Promise.all(checks)).every(({ allowed }) => allowed);
}

export async function allowPaymentRequest(phone: string): Promise<boolean> {
  return (await consumeRateLimit(REQUESTS_PER_PHONE, phone)).allowed;
}
