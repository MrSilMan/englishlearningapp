import { isIP } from "node:net";

/**
 * Finds the visitor's IP in X-Forwarded-For.
 *
 * Each proxy appends the address it saw, so only the last `trustedHops` entries are reliable.
 * Anything further left can be typed in by the visitor. Returns null when there is no trusted proxy.
 */
export function getClientIp(headers: Pick<Headers, "get">, trustedHops: number): string | null {
  if (trustedHops < 1) return null;
  const addresses = (headers.get("x-forwarded-for") ?? "").split(",").map((part) => part.trim());
  const candidate = addresses.at(-trustedHops);
  return candidate && isIP(candidate) ? candidate : null;
}
