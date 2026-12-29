import { describe, expect, it } from "vitest";
import { parseEnv } from "@/config/env";

const valid = {
  APP_URL: "http://localhost:3000",
  DATABASE_URL: "postgresql://user:hunter2@localhost:5432/db",
  REDIS_URL: "redis://localhost:6379",
  BETTER_AUTH_SECRET: "x".repeat(32),
};

describe("parseEnv", () => {
  it("accepts valid variables and treats empty optional ones as not set", () => {
    const env = parseEnv({ ...valid, SENTRY_DSN: "", LOG_LEVEL: "" });
    expect(env.NODE_ENV).toBe("development");
    expect(env.SENTRY_DSN).toBeUndefined();
    expect(env.LOG_LEVEL).toBeUndefined();
  });

  it("names every missing variable", () => {
    expect(() => parseEnv({})).toThrow(/APP_URL[\s\S]*DATABASE_URL[\s\S]*REDIS_URL/);
  });

  it("rejects the wrong protocol without printing the value", () => {
    let message = "";
    try {
      parseEnv({ ...valid, DATABASE_URL: "mysql://user:hunter2@localhost/db" });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("DATABASE_URL");
    expect(message).not.toContain("hunter2");
  });
});
