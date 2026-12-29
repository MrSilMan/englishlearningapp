import { afterAll, describe, expect, it } from "vitest";
import { GET } from "@/app/api/health/route";
import { getPool } from "@/server/db/pool";
import { getRedis } from "@/server/redis/client";

afterAll(async () => {
  await getPool().end();
  getRedis().disconnect();
});

describe("services", () => {
  it("GET /api/health reports PostgreSQL and Redis as up", async () => {
    const response = await GET(new Request("http://localhost/api/health", { headers: { "x-request-id": "test-12345" } }));
    expect(response.status).toBe(200);
    expect(response.headers.get("x-request-id")).toBe("test-12345");
    expect(await response.json()).toEqual({ status: "ok", checks: { postgres: "up", redis: "up" } });
  });
});
