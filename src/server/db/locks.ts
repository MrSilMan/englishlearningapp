import { Prisma, type StudentStatus } from "@/generated/prisma/client";
import type { DbOrTx } from "./client";

/*
 * Row locks last until the transaction ends. Checks made after taking a lock still hold when the
 * change is saved, even if someone else is changing the same group or student.
 *
 * To avoid deadlocks, always lock in this order: groups, students, links.
 *
 * "NO KEY" still keeps other changes out, but lets other transactions save rows that point to a locked
 * one, such as a new payment for a student. A plain FOR UPDATE would block those and cause deadlocks.
 */

/** Needed before adding members or archiving, for the capacity and archive checks. */
export async function lockGroups(tx: DbOrTx, ids: string[]) {
  return tx.$queryRaw<{ id: string; capacity: number | null; archivedAt: Date | null }[]>`
    SELECT "id", "capacity", "archivedAt" FROM "Group"
    WHERE "id" IN (${Prisma.join(ids)})
    ORDER BY "id" FOR NO KEY UPDATE`;
}

/** Needed before changing a student's status, details or groups. */
export async function lockStudents(tx: DbOrTx, ids: string[]) {
  return tx.$queryRaw<{ id: string; status: StudentStatus; country: string }[]>`
    SELECT "id", "status", "country" FROM "Student"
    WHERE "id" IN (${Prisma.join(ids)})
    ORDER BY "id" FOR NO KEY UPDATE`;
}

/** Needed before changing a link's status or using it. */
export async function lockLink(tx: DbOrTx, id: string): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "PaymentLink" WHERE "id" = ${id} FOR NO KEY UPDATE`;
}
