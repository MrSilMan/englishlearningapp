import { createHash, randomBytes } from "node:crypto";

const FORMAT = /^[\w-]{43}$/;

/** Only the hash. A stolen database does not contain usable links. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("base64url");
}

/** 256 random bits. The token goes to the manager once; the hash goes to the database. */
export function createToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, tokenHash: hashToken(token) };
}

/** The hash of a token from an address, or null when it cannot be one of ours. */
export function readToken(value: unknown): string | null {
  return typeof value === "string" && FORMAT.test(value) ? hashToken(value) : null;
}
