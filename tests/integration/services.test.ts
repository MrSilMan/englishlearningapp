import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/health/route";
import { getPool } from "@/server/db/pool";
import { getRedis } from "@/server/redis/client";
import { startWorker } from "@/worker/worker";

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

  it("the worker runs a scheduled job", async () => {
    // Unique names, so a worker running in development is not affected.
    const id = randomUUID();
    const heartbeatKey = `test:heartbeat:${id}`;
    const worker = await startWorker({ queueName: `test-${id}`, heartbeatKey });
    try {
      await vi.waitFor(async () => expect(await getRedis().exists(heartbeatKey)).toBe(1), { timeout: 10_000 });
    } finally {
      await worker.queue.obliterate({ force: true });
      await worker.close();
      await getRedis().del(heartbeatKey);
    }
  });
});
