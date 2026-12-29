import { randomInt, randomUUID } from "node:crypto";
import { Client } from "pg";
import { createToken } from "@/server/links/token";
import { E2E_REDIS_INDEX, testEnv } from "../test-database";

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
