import winston from "winston";
import { redact } from "@/lib/redact";
import { getRequestId } from "./request-context";

type LogMeta = Record<string, unknown>;
type Level = "error" | "warn" | "info" | "http" | "debug";

const isProduction = process.env.NODE_ENV === "production";

const readable = winston.format.printf(({ timestamp, level, message, ...meta }) => {
  const { service, ...rest } = meta;
  const details = Object.keys(rest).length > 0 ? ` ${JSON.stringify(rest)}` : "";
  return `${String(timestamp)} ${level} ${String(message)}${details}`;
});

export function createLogger(options: { stream?: NodeJS.WritableStream; json?: boolean; level?: string } = {}) {
  const json = options.json ?? isProduction;
  const base = winston.createLogger({
    level: options.level ?? (process.env.LOG_LEVEL || (isProduction ? "info" : "debug")),
    defaultMeta: { service: process.env.SERVICE_NAME ?? "app" },
    format: json
      ? winston.format.combine(winston.format.timestamp(), winston.format.json())
      : winston.format.combine(winston.format.timestamp(), winston.format.colorize(), readable),
    transports: [
      options.stream
        ? new winston.transports.Stream({ stream: options.stream })
        : new winston.transports.Console(),
    ],
  });

  // Redact before Winston sees the data, so no transport can leak it.
  const write = (level: Level, message: string, meta: LogMeta = {}) => {
    const requestId = getRequestId();
    const safe = redact({ ...meta, ...(requestId ? { requestId } : {}) }) as LogMeta;
    base.log({ ...safe, level, message: redact(message) as string });
  };

  return {
    error: (message: string, meta?: LogMeta) => write("error", message, meta),
    warn: (message: string, meta?: LogMeta) => write("warn", message, meta),
    info: (message: string, meta?: LogMeta) => write("info", message, meta),
    http: (message: string, meta?: LogMeta) => write("http", message, meta),
    debug: (message: string, meta?: LogMeta) => write("debug", message, meta),
  };
}

export const logger = createLogger();
