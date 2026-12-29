import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb } from "@/server/db/client";
import { getPool } from "@/server/db/pool";
import { groupSchema, createGroup, getGroup, listGroups, moveStudents, setGroupArchived, updateGroup } from "@/server/services/groups";
import { deactivateStudent } from "@/server/services/students";
import { createGroupRow, createManager, createPlanRow, createStudentRow, createSubscriptionRow, groupsOf } from "./factories";

const db = getDb();
let actor: string;

beforeAll(async () => {
  actor = await createManager();
});
afterAll(() => getPool().end());

const input = groupSchema.parse({
  name: "Inglês B2",
  description: "",
  level: "B2",
  teacherName: "Rui",
  timeZone: "Europe/Lisbon",
  schedule: [{ weekday: 2, start: "18:00", end: "19:30" }],
  capacity: "10",
  whatsappInviteUrl: "",
});

describe("groups", () => {
  it("creates, edits and records who did it", async () => {
    const { id } = await createGroup(db, actor, input);
    expect(await updateGroup(db, actor, id, { ...input, name: "Inglês B2+" })).toBe(true);
    expect(await getGroup(db, id)).toMatchObject({ name: "Inglês B2+", capacity: 10, schedule: input.schedule, members: [] });
    const log = await db.auditLog.findMany({ where: { entityId: id }, orderBy: { createdAt: "asc" } });
    expect(log.map(({ action, actorId }) => [action, actorId])).toEqual([
      ["group.created", actor],
      ["group.updated", actor],
    ]);
    expect(await updateGroup(db, actor, "missing", input)).toBe(false);
  });

  it("archives only empty groups, and can restore them", async () => {
    const group = await createGroupRow({ name: "Archive me" });
    const student = await createStudentRow({}, group.id);
    expect(await setGroupArchived(db, actor, group.id, true)).toBe("groupHasMembers");

    await db.groupMembership.updateMany({ where: { studentId: student.id }, data: { leftAt: new Date() } });
    expect(await setGroupArchived(db, actor, group.id, true)).toBe("ok");
    const names = async (archived: boolean) => (await listGroups(db, { archived })).map(({ name }) => name);
    expect(await names(true)).toContain("Archive me");
    expect(await names(false)).not.toContain("Archive me");

    expect(await setGroupArchived(db, actor, group.id, false)).toBe("ok");
    expect(await names(false)).toContain("Archive me");
  });
});

describe("moving students", () => {
  it("moves the membership, live subscriptions and unpaid renewal links together", async () => {
    const [from, to, plan] = await Promise.all([createGroupRow(), createGroupRow(), createPlanRow()]);
    const student = await createStudentRow({}, from.id);
    const ids = { studentId: student.id, groupId: from.id, planId: plan.id };
    const live = await createSubscriptionRow(ids, { status: "PAST_DUE" });
    const old = await createSubscriptionRow(ids, { status: "CANCELED" });
    const expiresAt = new Date(Date.now() + 86_400_000);
    const renewal = { ...ids, type: "RENEWAL", subscriptionId: live.id, expiresAt } as const;
    const unpaid = await db.paymentLink.create({ data: { ...renewal, renewalForEnd: new Date(1) } });
    const paid = await db.paymentLink.create({ data: { ...renewal, renewalForEnd: new Date(2), status: "PAID" } });

    const move = { sourceGroupId: from.id, targetGroupId: to.id, studentIds: [student.id, student.id] };
    expect(await moveStudents(db, actor, move)).toEqual({ ok: true, moved: 1 });

    expect(await groupsOf(student.id)).toEqual([to.id]);
    // The past stays in the old group.
    expect(await db.groupMembership.count({ where: { studentId: student.id, groupId: from.id, leftAt: { not: null } } })).toBe(1);
    const groupOf = async (id: string) => (await db.subscription.findUniqueOrThrow({ where: { id } })).groupId;
    expect([await groupOf(live.id), await groupOf(old.id)]).toEqual([to.id, from.id]);
    const linkGroup = async (id: string) => (await db.paymentLink.findUniqueOrThrow({ where: { id } })).groupId;
    expect([await linkGroup(unpaid.id), await linkGroup(paid.id)]).toEqual([to.id, from.id]);
    expect(await db.auditLog.count({ where: { entityId: student.id, action: "student.moved" } })).toBe(1);

    // Sending the same form twice changes nothing more.
    expect(await moveStudents(db, actor, move)).toEqual({ ok: false, reason: "listChanged" });
  });

  it("moves everyone or no one when places run out", async () => {
    const [from, to] = await Promise.all([createGroupRow(), createGroupRow({ capacity: 2 })]);
    await createStudentRow({}, to.id);
    const students = await Promise.all([createStudentRow({}, from.id), createStudentRow({}, from.id)]);
    const move = { sourceGroupId: from.id, targetGroupId: to.id, studentIds: students.map(({ id }) => id) };
    expect(await moveStudents(db, actor, move)).toEqual({ ok: false, reason: "full", freePlaces: 1 });
    expect(await groupsOf(students[0].id)).toEqual([from.id]);
  });

  it("refuses archived, missing and identical groups, and students already there", async () => {
    const [from, to, archived] = await Promise.all([
      createGroupRow(),
      createGroupRow(),
      createGroupRow({ archivedAt: new Date() }),
    ]);
    const student = await createStudentRow({ name: "Já Lá" }, from.id);
    const move = (targetGroupId: string) =>
      moveStudents(db, actor, { sourceGroupId: from.id, targetGroupId, studentIds: [student.id] });
    for (const target of [archived.id, "missing", from.id]) {
      expect(await move(target)).toEqual({ ok: false, reason: "targetUnavailable" });
    }
    await db.groupMembership.create({ data: { studentId: student.id, groupId: to.id } });
    expect(await move(to.id)).toEqual({ ok: false, reason: "alreadyInTarget", names: ["Já Lá"] });
  });

  it("gives the last place to one of several simultaneous moves", async () => {
    const [from, to] = await Promise.all([createGroupRow(), createGroupRow({ capacity: 1 })]);
    const students = await Promise.all(Array.from({ length: 5 }, () => createStudentRow({}, from.id)));
    const results = await Promise.all(
      students.map(({ id }) =>
        moveStudents(db, actor, { sourceGroupId: from.id, targetGroupId: to.id, studentIds: [id] }),
      ),
    );
    expect(results.filter(({ ok }) => ok)).toHaveLength(1);
    expect(await db.groupMembership.count({ where: { groupId: to.id, leftAt: null } })).toBe(1);
  });

  it("never leaves a student in a group archived at the same moment", async () => {
    for (let round = 0; round < 5; round++) {
      const [from, to] = await Promise.all([createGroupRow(), createGroupRow()]);
      const student = await createStudentRow({}, from.id);
      await Promise.all([
        setGroupArchived(db, actor, to.id, true),
        moveStudents(db, actor, { sourceGroupId: from.id, targetGroupId: to.id, studentIds: [student.id] }),
      ]);
      const target = await db.group.findUniqueOrThrow({ where: { id: to.id } });
      expect((await groupsOf(student.id))[0]).toBe(target.archivedAt ? from.id : to.id);
    }
  });

  it("never leaves a student in a group when they are deactivated at the same moment", async () => {
    for (let round = 0; round < 10; round++) {
      const [from, to] = await Promise.all([createGroupRow(), createGroupRow()]);
      const student = await createStudentRow({}, from.id);
      await Promise.all([
        moveStudents(db, actor, { sourceGroupId: from.id, targetGroupId: to.id, studentIds: [student.id] }),
        deactivateStudent(db, [], actor, student.id),
      ]);
      expect(await groupsOf(student.id)).toEqual([]);
    }
  });
});
