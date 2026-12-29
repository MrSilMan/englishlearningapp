import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getDb } from "@/server/db/client";
import { getPool } from "@/server/db/pool";
import { readToken } from "@/server/links/token";
import { EMAIL_QUEUE, queueAccessEmails } from "@/server/queues/emails";
import { getRedis } from "@/server/redis/client";
import { openSession } from "@/server/services/student-access";
import { startWorker } from "@/worker/worker";
import { FakeSmtp, linkIn } from "../fake-smtp/fake-smtp";
import { createSale, subscriptionRow } from "./checkout-helpers";
import { createStudentRow, createSubscriptionRow } from "./factories";

const db = getDb();
const smtp = new FakeSmtp();
const heartbeatKey = `test:heartbeat:${randomUUID()}`;
let worker: Awaited<ReturnType<typeof startWorker>>;
let student: { id: string };
let subscriptionId: string;
const eventually = (check: () => Promise<void> | void) => vi.waitFor(check, { timeout: 10_000, interval: 50 });

beforeAll(async () => {
  await db.$executeRaw`TRUNCATE "Student", "Group", "Plan" CASCADE`;
  await getRedis().flushdb();
  await smtp.listen(Number(new URL(process.env.SMTP_URL!).port));
  const sale = await createSale();
  student = await createStudentRow({ name: "João <b>Só</b>", email: "joao@example.com" }, sale.groupId);
  const currentPeriodEnd = new Date(Date.now() - 4 * 86_400_000);
  subscriptionId = (await createSubscriptionRow({ studentId: student.id, ...sale }, { currentPeriodEnd })).id;
  worker = await startWorker({ heartbeatKey });
});
afterAll(async () => {
  await worker.close();
  await smtp.close();
  await getRedis().flushdb();
  await getPool().end();
  getRedis().disconnect();
});

describe("the worker", () => {
  it("runs every scheduled job as soon as it starts, and keeps them scheduled", async () => {
    await eventually(async () => expect(await getRedis().exists(heartbeatKey)).toBe(1));
    await eventually(async () => {
      expect((await subscriptionRow(subscriptionId)).status).toBe("PAST_DUE");
      expect(await db.paymentLink.count({ where: { subscriptionId, type: "RENEWAL" } })).toBe(1);
    });
    const schedulers = await worker.queue.getJobSchedulers();
    expect(schedulers.map(({ key, every }) => [key, Number(every) / 60_000]).sort()).toEqual([
      ["due-subscriptions", 60],
      ["expired-links-and-payments", 60],
      ["heartbeat", 0.5],
      ["payment-reconciliation", 5],
      ["renewal-links", 60],
      ["slow-payment-reconciliation", 60],
    ]);
    expect(await worker.queue.getFailedCount()).toBe(0);
  });

  it("sends a one-time link by email and keeps no personal data in Redis", async () => {
    await worker.queue.pause();
    await queueAccessEmails([student.id]);
    const saved = await dumpRedis();
    expect(saved).toContain(student.id);
    expect(saved).not.toMatch(/joao|example\.com|acesso/i);
    await worker.queue.resume();

    await eventually(() => expect(smtp.emails).toHaveLength(1));
    const email = smtp.emails[0]!;
    expect(email).toMatchObject({ to: "joao@example.com", subject: "O seu link para entrar na NewFluent" });
    expect(email.text).toContain("Olá, João <b>Só</b>!");
    // The name comes from the student, so it must not become HTML.
    expect(email.html).toContain("Olá, João &lt;b&gt;Só&lt;/b&gt;!");
    expect(email.html).toContain(`href="${linkIn(email)}"`);

    const url = new URL(linkIn(email));
    expect(url.href).toMatch(/^http:\/\/localhost:3000\/conta\/acesso\/[\w-]{43}$/);
    expect(await openSession(db, readToken(url.pathname.split("/").at(-1))!)).toMatchObject({ locale: "pt-PT" });
    expect(await dumpRedis()).not.toMatch(/joao|example\.com|acesso/i);
  });

  it("writes to Brazilian students in their own Portuguese", async () => {
    const brazilian = await createStudentRow({ locale: "pt-BR", email: "bia@example.com" });
    await queueAccessEmails([brazilian.id]);
    await eventually(() => expect(smtp.emails.some(({ to, text }) => to === "bia@example.com" && text.includes("Se você não pediu este e-mail"))).toBe(true));
  });
});

/** Everything the email queue has stored. */
async function dumpRedis(): Promise<string> {
  const redis = getRedis();
  const keys = await redis.keys(`bull:${EMAIL_QUEUE}:*`);
  const values = await Promise.all(
    keys.map(async (key) => ((await redis.type(key)) === "hash" ? redis.hgetall(key) : (await redis.type(key)) === "stream" ? redis.xrange(key, "-", "+") : key)),
  );
  return JSON.stringify([keys, values]);
}
