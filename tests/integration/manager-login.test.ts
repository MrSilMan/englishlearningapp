import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getAuth } from "@/server/auth/auth";
import { getDb } from "@/server/db/client";
import { getPool } from "@/server/db/pool";
import { getRedis } from "@/server/redis/client";
import { loginManager } from "@/server/services/manager-login";
import { seedDemoData, seedManager } from "@/server/services/seed";

const db = getDb();
const manager = {
  SEED_MANAGER_NAME: "Nilton",
  SEED_MANAGER_EMAIL: `manager-${randomUUID()}@example.com`,
  SEED_MANAGER_PASSWORD: "correct horse battery",
};
const login = (password: string, email = manager.SEED_MANAGER_EMAIL, ip: string | null = null) =>
  loginManager({ email, password, ip, headers: new Headers() });

beforeAll(async () => {
  await getRedis().flushdb(); // index used only by tests
  expect(await seedManager(db, manager)).toBe("created");
});

afterAll(async () => {
  await getPool().end();
  getRedis().disconnect();
});

describe("manager login", () => {
  it("signs in the seeded manager and records it", async () => {
    expect(await login(manager.SEED_MANAGER_PASSWORD, manager.SEED_MANAGER_EMAIL.toUpperCase())).toEqual({ ok: true });
    const user = await db.user.findUniqueOrThrow({
      where: { email: manager.SEED_MANAGER_EMAIL },
      include: { sessions: true, auditLogs: true },
    });
    expect(user.role).toBe("manager");
    expect(user.sessions).toHaveLength(1);
    expect(user.auditLogs.map((entry) => entry.action)).toContain("manager.login");
  });

  it("gives the same answer for a wrong password and an unknown email", async () => {
    expect(await login("wrong password")).toEqual({ ok: false, reason: "invalid" });
    expect(await login("wrong password", "nobody@example.com")).toEqual({ ok: false, reason: "invalid" });
  });

  it("does not allow public sign-up", async () => {
    await expect(
      getAuth().api.signUpEmail({ body: { name: "X", email: "x@example.com", password: "a long password" } }),
    ).rejects.toThrow();
    expect(await db.user.count({ where: { email: "x@example.com" } })).toBe(0);
  });

  it("blocks repeated attempts, even with the right password", async () => {
    const email = `blocked-${randomUUID()}@example.com`;
    await seedManager(db, { ...manager, SEED_MANAGER_EMAIL: email });
    for (let attempt = 0; attempt < 10; attempt++) await login("wrong password", email, "203.0.113.5");

    const result = await login(manager.SEED_MANAGER_PASSWORD, email, "203.0.113.5");
    expect(result).toMatchObject({ ok: false, reason: "rateLimited" });
    // The real manager can still sign in from another address.
    expect(await login(manager.SEED_MANAGER_PASSWORD, email, "203.0.113.6")).toEqual({ ok: true });
  });
});

describe("seed", () => {
  it("can run again without changing the password", async () => {
    expect(await seedManager(db, { ...manager, SEED_MANAGER_PASSWORD: "another password" })).toBe("unchanged");
    expect(await login(manager.SEED_MANAGER_PASSWORD)).toEqual({ ok: true });
  });

  it("resets the password only when asked, and signs out old sessions", async () => {
    const changed = { ...manager, SEED_MANAGER_PASSWORD: "a brand new password" };
    expect(await seedManager(db, changed, { resetPassword: true })).toBe("password reset");
    expect(await db.session.count({ where: { user: { email: manager.SEED_MANAGER_EMAIL } } })).toBe(0);
    expect(await login(manager.SEED_MANAGER_PASSWORD)).toEqual({ ok: false, reason: "invalid" });
    expect(await login(changed.SEED_MANAGER_PASSWORD)).toEqual({ ok: true });
  });

  it("adds demo data once", async () => {
    await db.$executeRaw`TRUNCATE "Group", "Plan", "Student" CASCADE`;
    expect(await seedDemoData(db)).toBe("created");
    expect(await seedDemoData(db)).toBe("unchanged");
    expect(await db.planPrice.count()).toBe(3);
  });
});
