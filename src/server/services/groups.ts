import { z } from "zod";
import { TIME_ZONES } from "@/config/markets";
import { CefrLevel, Prisma } from "@/generated/prisma/client";
import { studentState } from "@/lib/student-state";
import { fieldError, optionalText, requiredText } from "@/lib/validation";
import type { Db, DbOrTx } from "@/server/db/client";
import { lockGroups, lockStudents } from "@/server/db/locks";
import { recordAudit } from "./audit";

const MAX_CAPACITY = 1000;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const scheduleSchema = z.array(
  z
    .object({
      /** ISO weekday: 1 is Monday, 7 is Sunday. */
      weekday: z.coerce.number().int().min(1).max(7),
      start: z.string().regex(TIME, fieldError("time")),
      end: z.string().regex(TIME, fieldError("time")),
    })
    .refine((lesson) => lesson.end > lesson.start, { path: ["end"], message: fieldError("timeOrder") }),
);
export type Lesson = z.infer<typeof scheduleSchema>[number];

const whatsappInviteUrl = z
  .string()
  .trim()
  .transform((text, context) => {
    if (!text) return null;
    const url = URL.parse(text.includes("://") ? text : `https://${text}`);
    if (url?.protocol === "https:" && url.host === "chat.whatsapp.com" && url.pathname.length > 1) return url.href;
    context.addIssue({ code: "custom", message: fieldError("whatsappUrl") });
    return z.NEVER;
  });

const capacity = z
  .string()
  .trim()
  .transform((text, context) => {
    if (!text) return null;
    const value = Number(text);
    if (/^\d+$/.test(text) && value >= 1 && value <= MAX_CAPACITY) return value;
    context.addIssue({ code: "custom", message: fieldError("capacity") });
    return z.NEVER;
  });

export const groupSchema = z.object({
  name: requiredText(100),
  description: optionalText(1000),
  level: z.enum(CefrLevel),
  teacherName: requiredText(100),
  timeZone: z.enum(TIME_ZONES),
  schedule: scheduleSchema
    .max(21)
    .transform((lessons) => lessons.toSorted((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start))),
  capacity,
  whatsappInviteUrl,
});
export type GroupInput = z.output<typeof groupSchema>;

/** Reads the schedule stored as JSON. */
export function parseSchedule(value: Prisma.JsonValue): Lesson[] {
  return scheduleSchema.parse(value);
}

/** Sorted here because the order of accented letters depends on how the database was created. */
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "pt");

const activeMembers = { where: { leftAt: null } } as const;

export async function listGroups(db: DbOrTx, options: { archived: boolean }) {
  const groups = await db.group.findMany({
    where: { archivedAt: options.archived ? { not: null } : null },
    include: { _count: { select: { memberships: activeMembers } } },
  });
  return groups.toSorted(byName).map(({ _count, schedule, ...group }) => ({
    ...group,
    schedule: parseSchedule(schedule),
    memberCount: _count.memberships,
  }));
}

/** Open groups for a drop-down list. */
export async function listGroupOptions(db: DbOrTx) {
  const groups = await db.group.findMany({
    where: { archivedAt: null },
    select: { id: true, name: true, capacity: true, _count: { select: { memberships: activeMembers } } },
  });
  return groups.toSorted(byName).map(({ _count, capacity, ...group }) => ({
    ...group,
    /** Null means unlimited. */
    freePlaces: capacity === null ? null : Math.max(0, capacity - _count.memberships),
  }));
}

export async function getGroup(db: DbOrTx, id: string) {
  const group = await db.group.findUnique({
    where: { id },
    include: {
      memberships: {
        ...activeMembers,
        select: {
          joinedAt: true,
          student: {
            select: {
              id: true,
              name: true,
              phone: true,
              status: true,
              subscriptions: { where: { status: "PAST_DUE" }, select: { id: true }, take: 1 },
            },
          },
        },
      },
    },
  });
  if (!group) return null;
  const { memberships, schedule, ...details } = group;
  return {
    ...details,
    schedule: parseSchedule(schedule),
    members: memberships
      .map(({ joinedAt, student: { subscriptions, status, ...student } }) => ({
        ...student,
        joinedAt,
        state: studentState(status, subscriptions.length > 0),
      }))
      .sort(byName),
  };
}

export async function createGroup(db: Db, actorId: string, input: GroupInput): Promise<{ id: string }> {
  return db.$transaction(async (tx) => {
    const { id } = await tx.group.create({ data: input });
    await recordAudit(tx, { actorId, action: "group.created", entity: "Group", entityId: id });
    return { id };
  });
}

export async function updateGroup(db: Db, actorId: string, id: string, input: GroupInput): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const { count } = await tx.group.updateMany({ where: { id }, data: input });
    if (count === 0) return false;
    await recordAudit(tx, { actorId, action: "group.updated", entity: "Group", entityId: id });
    return true;
  });
}

export type SetArchivedResult = "ok" | "notFound" | "groupHasMembers";

/** A group with students cannot be archived: they would keep paying for a class that has closed. */
export async function setGroupArchived(
  db: Db,
  actorId: string,
  id: string,
  archived: boolean,
): Promise<SetArchivedResult> {
  return db.$transaction(async (tx) => {
    const [group] = await lockGroups(tx, [id]);
    if (!group) return "notFound";
    if (archived === (group.archivedAt !== null)) return "ok";
    if (archived && (await tx.groupMembership.count({ where: { groupId: id, leftAt: null } })) > 0) {
      return "groupHasMembers";
    }
    await tx.group.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
    const action = archived ? "group.archived" : "group.restored";
    await recordAudit(tx, { actorId, action, entity: "Group", entityId: id });
    return "ok";
  });
}

export type MoveResult =
  | { ok: true; moved: number }
  | { ok: false; reason: "targetUnavailable" | "listChanged" }
  | { ok: false; reason: "alreadyInTarget"; names: string[] }
  | { ok: false; reason: "full"; freePlaces: number };

/** Moves students, with their live subscriptions and unpaid renewal links. Moves all of them or none. */
export async function moveStudents(
  db: Db,
  actorId: string,
  input: { sourceGroupId: string; targetGroupId: string; studentIds: string[] },
): Promise<MoveResult> {
  const { sourceGroupId, targetGroupId } = input;
  const studentIds = [...new Set(input.studentIds)];
  if (sourceGroupId === targetGroupId) return { ok: false, reason: "targetUnavailable" };
  if (studentIds.length === 0) return { ok: false, reason: "listChanged" };

  return db.$transaction(async (tx): Promise<MoveResult> => {
    const groups = await lockGroups(tx, [sourceGroupId, targetGroupId]);
    const target = groups.find((group) => group.id === targetGroupId);
    if (!target || target.archivedAt) return { ok: false, reason: "targetUnavailable" };

    await lockStudents(tx, studentIds);
    const inSource = { groupId: sourceGroupId, studentId: { in: studentIds }, leftAt: null };
    if ((await tx.groupMembership.count({ where: inSource })) !== studentIds.length) {
      return { ok: false, reason: "listChanged" };
    }
    const alreadyThere = await tx.groupMembership.findMany({
      where: { groupId: targetGroupId, studentId: { in: studentIds }, leftAt: null },
      select: { student: { select: { name: true } } },
    });
    if (alreadyThere.length > 0) {
      return { ok: false, reason: "alreadyInTarget", names: alreadyThere.map(({ student }) => student.name) };
    }
    if (target.capacity !== null) {
      const members = await tx.groupMembership.count({ where: { groupId: targetGroupId, leftAt: null } });
      const freePlaces = Math.max(0, target.capacity - members);
      if (studentIds.length > freePlaces) return { ok: false, reason: "full", freePlaces };
    }

    await tx.groupMembership.updateMany({ where: inSource, data: { leftAt: new Date() } });
    await tx.groupMembership.createMany({
      data: studentIds.map((studentId) => ({ studentId, groupId: targetGroupId })),
    });
    const current = { studentId: { in: studentIds }, groupId: sourceGroupId };
    await tx.subscription.updateMany({
      where: { ...current, status: { in: ["ACTIVE", "PAST_DUE"] } },
      data: { groupId: targetGroupId },
    });
    await tx.paymentLink.updateMany({
      where: { ...current, type: "RENEWAL", status: { in: ["PENDING", "OPENED"] } },
      data: { groupId: targetGroupId },
    });
    await tx.auditLog.createMany({
      data: studentIds.map((studentId) => ({
        actorId,
        action: "student.moved",
        entity: "Student",
        entityId: studentId,
        metadata: { fromGroupId: sourceGroupId, toGroupId: targetGroupId },
      })),
    });
    return { ok: true, moved: studentIds.length };
  });
}
