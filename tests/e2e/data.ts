import { randomInt, randomUUID } from "node:crypto";
import { Client } from "pg";
import { createToken } from "@/server/links/token";
import { linkIn, type ReceivedEmail } from "../fake-smtp/fake-smtp";
import { E2E_REDIS_INDEX, fakeSmtpPort, testEnv } from "../test-database";

async function run<T>(work: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: testEnv("e2e", E2E_REDIS_INDEX).DATABASE_URL });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

/** Students join only by paying, so tests add them straight to the database. */
export async function addGroupWithStudents(names: string[], options: { capacity?: number; whatsapp?: string } = {}) {
  const groupId = randomUUID();
  const groupName = `Turma ${groupId.slice(0, 8)}`;
  const students = names.map((name) => ({ id: randomUUID(), name: `${name} ${groupId.slice(0, 8)}` }));
  await run(async (client) => {
    await client.query(
      `INSERT INTO "Group" ("id", "name", "level", "schedule", "timeZone", "teacherName", "capacity", "whatsappInviteUrl", "updatedAt")
       VALUES ($1, $2, 'A1', '[]', 'Africa/Luanda', 'Rui', $3, $4, now())`,
      [groupId, groupName, options.capacity ?? null, options.whatsapp ?? null],
    );
    for (const { id, name } of students) {
      await client.query(
        `INSERT INTO "Student" ("id", "name", "phone", "email", "country", "locale", "timeZone", "status", "updatedAt")
         VALUES ($1, $2, $3, 'aluno@example.com', 'AO', 'pt-PT', 'Africa/Luanda', 'ACTIVE', now())`,
        [id, name, `+2449${randomInt(1e7, 1e8)}`],
      );
      await client.query(`INSERT INTO "GroupMembership" ("id", "studentId", "groupId") VALUES ($1, $2, $3)`, [
        randomUUID(),
        id,
        groupId,
      ]);
    }
  });
  return { groupId, groupName, students };
}

export async function isArchived(groupId: string): Promise<boolean> {
  return run(async (client) => {
    const { rows } = await client.query(`SELECT "archivedAt" FROM "Group" WHERE "id" = $1`, [groupId]);
    return rows[0]?.archivedAt !== null;
  });
}

/** Puts a link in a state that would take days, or a payment, to reach. */
export async function setLink(id: string, state: "PAID" | "EXPIRED"): Promise<void> {
  const change = state === "PAID" ? `"status" = 'PAID'` : `"expiresAt" = now() - interval '1 minute'`;
  await run((client) => client.query(`UPDATE "PaymentLink" SET ${change} WHERE "id" = $1`, [id]));
}

export async function fillGroup(groupId: string): Promise<void> {
  await run((client) => client.query(`UPDATE "Group" SET "capacity" = 1 WHERE "id" = $1`, [groupId]));
}

/** A new link for the monthly plan, without going through the manager's pages. Returns its path. */
export async function addLink(groupId: string): Promise<string> {
  const { token, tokenHash } = createToken();
  await run((client) =>
    client.query(
      `INSERT INTO "PaymentLink" ("id", "type", "tokenHash", "groupId", "planId", "expiresAt", "updatedAt")
       SELECT $1, 'ENROLMENT', $2, $3, "id", now() + interval '7 days', now() FROM "Plan" WHERE "name" = 'Plano mensal' LIMIT 1`,
      [randomUUID(), tokenHash, groupId],
    ),
  );
  return `/join/${token}`;
}

type Subscriber = { country?: "AO" | "BR"; daysLeft: number; status?: "ACTIVE" | "PAST_DUE"; whatsapp?: string };

/** A student who pays each period, with an email address of their own. Leaves the renewal link to the caller. */
export async function addSubscriber(name: string, { country = "BR", daysLeft, status = "ACTIVE", whatsapp }: Subscriber) {
  const { groupId, groupName, students } = await addGroupWithStudents([name], { whatsapp });
  const student = students[0]!;
  const email = `${student.id}@example.com`;
  const subscriptionId = randomUUID();
  const [locale, timeZone, amount, currency] =
    country === "BR" ? ["pt-BR", "America/Sao_Paulo", 12_000, "BRL"] : ["pt-PT", "Africa/Luanda", 2_000_000, "AOA"];
  await run(async (client) => {
    await client.query(`UPDATE "Student" SET "email" = $2, "country" = $3, "locale" = $4, "timeZone" = $5 WHERE "id" = $1`, [
      student.id,
      email,
      country,
      locale,
      timeZone,
    ]);
    await client.query(
      `INSERT INTO "Subscription" ("id", "studentId", "groupId", "planId", "amount", "currency", "renewalMode", "status",
         "currentPeriodStart", "currentPeriodEnd", "updatedAt")
       SELECT $1, $2, $3, "id", $4, $5, 'MANUAL', $6::"SubscriptionStatus",
         now() - interval '27 days', now() + $7 * interval '1 day', now()
       FROM "Plan" WHERE "name" = 'Plano mensal' LIMIT 1`,
      [subscriptionId, student.id, groupId, amount, currency, status, daysLeft],
    );
  });
  return { ...student, email, groupName, subscriptionId };
}

type PaymentData = { amount: number; currency: string; method: string; status: string; at: string };

/** Payments from the past, for a student who has a subscription. */
export async function addPayments(subscriptionId: string, payments: PaymentData[]): Promise<void> {
  await run(async (client) => {
    for (const { amount, currency, method, status, at } of payments) {
      await client.query(
        `INSERT INTO "Payment" ("id", "subscriptionId", "amount", "currency", "provider", "method", "status", "providerPaymentId",
           "paidAt", "createdAt", "updatedAt")
         VALUES ($1, $2, $3, $4, 'STRIPE', $5::"PaymentMethod", $6::"PaymentStatus", $1,
           CASE WHEN $6 = 'SUCCEEDED' THEN $7::timestamp END, $7::timestamp, now())`,
        [randomUUID(), subscriptionId, amount, currency, method, status, at],
      );
    }
  });
}

/** What the worker's hourly job creates. */
export async function addRenewalLink(subscriptionId: string): Promise<void> {
  await run((client) =>
    client.query(
      `INSERT INTO "PaymentLink" ("id", "type", "groupId", "planId", "studentId", "subscriptionId", "renewalForEnd", "expiresAt", "updatedAt")
       SELECT $1, 'RENEWAL', "groupId", "planId", "studentId", "id", "currentPeriodEnd", "currentPeriodEnd" + interval '30 days', now()
       FROM "Subscription" WHERE "id" = $2`,
      [randomUUID(), subscriptionId],
    ),
  );
}

/** Waits for the worker to send an email, and returns the link in it. */
export async function linkFromEmail(to: string, count = 1): Promise<string> {
  const inbox = `http://127.0.0.1:${fakeSmtpPort(E2E_REDIS_INDEX) + 1}/?to=${encodeURIComponent(to)}`;
  for (let attempt = 0; attempt < 100; attempt++) {
    const emails = (await (await fetch(inbox)).json()) as ReceivedEmail[];
    if (emails.length >= count) return linkIn(emails.at(-1)!);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("The email did not arrive");
}
