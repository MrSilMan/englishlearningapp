const REDACTED = "[REDACTED]";
const MAX_DEPTH = 8;

const SENSITIVE_KEY =
  /(pass(word|wd)|secret|token|authorization|cookie|api[-_]?key|signature|dsn|phone|telefone|msisdn|e-?mail|database_?url|redis_?url|smtp_?url)/i;

const PATTERNS: ReadonlyArray<[RegExp, string]> = [
  // Credentials inside connection strings
  [/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]*:[^\s/@]*@/gi, `$1${REDACTED}@`],
  // Personal links: /join/<token>, /renovar/<token>, /conta/acesso/<token>
  [/(\/(?:join|renovar|conta\/acesso)\/)[^\s/?#"']+/gi, `$1${REDACTED}`],
  [/([?&](?:token|code|key|signature|q)=)[^\s&#"']+/gi, `$1${REDACTED}`],
  [/\bBearer\s+[\w.~+/=-]+/gi, `Bearer ${REDACTED}`],
  [/\b(?:sk|rk|whsec)_[A-Za-z0-9_]+/g, REDACTED],
  [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, REDACTED],
  // International phone numbers, with or without separators
  [/\+\d(?:[\s().-]?\d){6,14}/g, REDACTED],
];

export function redactText(text: string): string {
  return PATTERNS.reduce((result, [pattern, replacement]) => result.replace(pattern, replacement), text);
}

/** Returns a copy with tokens, secrets, phone numbers and emails removed. */
export function redact(value: unknown): unknown {
  return visit(value, 0, new WeakSet());
}

function visit(value: unknown, depth: number, ancestors: WeakSet<object>): unknown {
  if (typeof value === "string") return redactText(value);
  if (typeof value === "bigint") return value.toString();
  if (typeof value !== "object" || value === null) return value;
  if (value instanceof Date) return value;
  if (ancestors.has(value)) return "[Circular]";
  if (depth >= MAX_DEPTH) return "[Truncated]";

  ancestors.add(value);
  let copy: unknown;
  if (Array.isArray(value)) {
    copy = value.map((item) => visit(item, depth + 1, ancestors));
  } else {
    const entries: [string, unknown][] = Object.entries(value);
    if (value instanceof Error) {
      entries.unshift(["name", value.name], ["message", value.message], ["stack", value.stack]);
      if (value.cause !== undefined) entries.push(["cause", value.cause]);
    }
    copy = Object.fromEntries(
      entries.map(([key, item]) => [
        key,
        SENSITIVE_KEY.test(key) && item !== null && item !== undefined
          ? REDACTED
          : visit(item, depth + 1, ancestors),
      ]),
    );
  }
  ancestors.delete(value);
  return copy;
}
