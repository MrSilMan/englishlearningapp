import { describe, expect, it } from "vitest";
import { getClientIp } from "@/server/rate-limit/client-ip";

const headers = (value: string) => new Headers({ "x-forwarded-for": value });

describe("getClientIp", () => {
  it("ignores the header when no proxy is trusted", () => {
    expect(getClientIp(headers("203.0.113.5"), 0)).toBeNull();
  });

  it("takes the address added by the trusted proxy, not one the visitor sent", () => {
    expect(getClientIp(headers("1.1.1.1, 203.0.113.5"), 1)).toBe("203.0.113.5");
    expect(getClientIp(headers("1.1.1.1, 203.0.113.5, 10.0.0.2"), 2)).toBe("203.0.113.5");
  });

  it("returns null for missing, short or invalid values", () => {
    expect(getClientIp(new Headers(), 1)).toBeNull();
    expect(getClientIp(headers("203.0.113.5"), 2)).toBeNull();
    expect(getClientIp(headers("not-an-ip"), 1)).toBeNull();
  });
});
