import { Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import { createLogger } from "@/server/logging/logger";
import { runWithRequestId } from "@/server/logging/request-context";

function capture() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, done) {
      lines.push(String(chunk));
      done();
    },
  });
  return { lines, logger: createLogger({ stream, json: true, level: "debug" }) };
}

describe("logger", () => {
  it("writes JSON with the request ID and without personal data", () => {
    const { lines, logger } = capture();
    runWithRequestId("request-12345", () => logger.info("Link sent to ana@example.com", { phone: "+244923456789" }));

    const entry = JSON.parse(lines[0]!);
    expect(entry).toMatchObject({ level: "info", requestId: "request-12345", phone: "[REDACTED]" });
    expect(entry.message).toBe("Link sent to [REDACTED]");
    expect(entry.timestamp).toBeTruthy();
  });

  it("keeps error details", () => {
    const { lines, logger } = capture();
    logger.error("Failed", { error: new Error("boom") });
    expect(JSON.parse(lines[0]!).error).toMatchObject({ name: "Error", message: "boom" });
  });

  it("replaces an unsafe incoming request ID", () => {
    runWithRequestId("bad id\nfake log line", (id) => expect(id).toMatch(/^[0-9a-f-]{36}$/));
  });
});
