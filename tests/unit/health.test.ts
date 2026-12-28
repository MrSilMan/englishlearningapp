import { describe, expect, it } from "vitest";
import { checkHealth } from "@/server/services/health";

describe("checkHealth", () => {
  it("reports which service is down", async () => {
    const report = await checkHealth({ postgres: async () => 1, redis: () => Promise.reject(new Error("refused")) });
    expect(report).toEqual({ status: "error", checks: { postgres: "up", redis: "down" } });
  });

  it("does not hang on a service that never answers", async () => {
    const report = await checkHealth({ redis: () => new Promise(() => undefined) }, 20);
    expect(report.checks.redis).toBe("down");
  });
});
