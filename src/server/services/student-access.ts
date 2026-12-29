import type { StudentStatus } from "@/generated/prisma/client";
import type { Db, DbOrTx } from "@/server/db/client";
import { createToken } from "@/server/links/token";
import { logger } from "@/server/logging/logger";
import { recordAudit } from "./audit";

export const ACCESS_LINK_MINUTES = 30;
export const SESSION_MINUTES = 120;
/** Relatives can share an email address. Each student gets a link of their own. */
const MAX_STUDENTS_PER_EMAIL = 5;

const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60_000);

/** People who never paid have nothing to see yet. Anonymised students have no email address. */
const WITH_A_PAGE: StudentStatus[] = ["ACTIVE", "INACTIVE"];

export async function findStudentsToEmail(db: DbOrTx, email: string): Promise<string[]> {
  const students = await db.student.findMany({
    where: { email, status: { in: WITH_A_PAGE } },
    select: { id: true },
    orderBy: { createdAt: "desc" },
    take: MAX_STUDENTS_PER_EMAIL,
  });
  return students.map(({ id }) => id);
}

/** A one-time link to the student's page. Only the email that is being sent contains the token. */
export async function createAccessLink(db: DbOrTx, studentId: string) {
  const student = await db.student.findFirst({
    where: { id: studentId, status: { in: WITH_A_PAGE }, email: { not: null } },
    select: { name: true, email: true, locale: true },
  });
  if (!student?.email) return null;
  const { token, tokenHash } = createToken();
  await db.studentAccessToken.create({ data: { tokenHash, studentId, expiresAt: inMinutes(ACCESS_LINK_MINUTES) } });
  return { ...student, email: student.email, token };
}

/** Uses up an access link. Two requests at once cannot both succeed. */
export async function openSession(db: Db, accessTokenHash: string) {
  return db.$transaction(async (tx) => {
    const now = new Date();
    const { count } = await tx.studentAccessToken.updateMany({
      where: { tokenHash: accessTokenHash, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    if (count === 0) return null;
    const { student } = await tx.studentAccessToken.findUniqueOrThrow({
      where: { tokenHash: accessTokenHash },
      select: { student: { select: { id: true, locale: true } } },
    });
    const { token, tokenHash } = createToken();
    const expiresAt = inMinutes(SESSION_MINUTES);
    await tx.studentSession.create({ data: { tokenHash, studentId: student.id, expiresAt } });
    await recordAudit(tx, { actorId: null, action: "student.signedIn", entity: "Student", entityId: student.id });
    logger.info("Student signed in", { studentId: student.id });
    return { token, expiresAt, locale: student.locale };
  });
}

export async function isAccessLinkOpen(db: DbOrTx, tokenHash: string): Promise<boolean> {
  return (await db.studentAccessToken.count({ where: { tokenHash, usedAt: null, expiresAt: { gt: new Date() } } })) > 0;
}

export async function findSessionStudent(db: DbOrTx, tokenHash: string) {
  const session = await db.studentSession.findFirst({
    where: { tokenHash, expiresAt: { gt: new Date() }, student: { status: { in: WITH_A_PAGE } } },
    select: { student: { select: { id: true, name: true, email: true, phone: true, locale: true, timeZone: true } } },
  });
  return session?.student ?? null;
}

export async function closeSession(db: DbOrTx, tokenHash: string): Promise<void> {
  await db.studentSession.deleteMany({ where: { tokenHash } });
}

/** Signs the student out everywhere and stops the links already sent, for example to an old email address. */
export async function revokeAccess(tx: DbOrTx, studentId: string): Promise<void> {
  await tx.studentAccessToken.deleteMany({ where: { studentId } });
  await tx.studentSession.deleteMany({ where: { studentId } });
}

export async function deleteExpiredAccess(db: DbOrTx, now = new Date()): Promise<void> {
  const where = { expiresAt: { lte: now } };
  await db.studentAccessToken.deleteMany({ where });
  await db.studentSession.deleteMany({ where });
}
