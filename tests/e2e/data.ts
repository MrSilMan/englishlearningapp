import { randomInt, randomUUID } from "node:crypto";
import { Client } from "pg";
import { testEnv } from "../test-database";

async function run<T>(work: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: testEnv("e2e", 2).DATABASE_URL });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

/** Students join only by paying, so tests add them straight to the database. */
export async function addGroupWithStudents(names: string[], options: { capacity?: number } = {}) {
  const groupId = randomUUID();
  const groupName = `Turma ${groupId.slice(0, 8)}`;
  const students = names.map((name) => ({ id: randomUUID(), name: `${name} ${groupId.slice(0, 8)}` }));
  await run(async (client) => {
    await client.query(
      `INSERT INTO "Group" ("id", "name", "level", "schedule", "timeZone", "teacherName", "capacity", "updatedAt")
       VALUES ($1, $2, 'A1', '[]', 'Africa/Luanda', 'Rui', $3, now())`,
      [groupId, groupName, options.capacity ?? null],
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
