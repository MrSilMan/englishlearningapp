import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb } from "@/server/db/client";
import { getPool } from "@/server/db/pool";
import { anonymiseStudent, exportStudent } from "@/server/services/student-privacy";
import { deactivateStudent, getStudent, listStudents, STUDENTS_PER_PAGE, studentSchema, updateStudent } from "@/server/services/students";
import { createGroupRow, createManager, createPlanRow, createStudentRow, createSubscriptionRow, groupsOf } from "./factories";

const db = getDb();
let actor: string;

beforeAll(async () => {
  actor = await createManager();
});
afterAll(() => getPool().end());

describe("student list", () => {
  let groupId: string;

  beforeAll(async () => {
    await db.$executeRaw`TRUNCATE "Student" CASCADE`;
    groupId = (await createGroupRow()).id;
    const plan = await createPlanRow();
    await createStudentRow({ name: "Zulmira Costa", country: "BR", phone: "+5511912345678" });
    await createStudentRow({ name: "Álvaro 100%", email: "alvaro@example.com" }, groupId);
    const late = await createStudentRow({ name: "João da Conceição", phone: "+244923456789" }, groupId);
    await createSubscriptionRow({ studentId: late.id, groupId, planId: plan.id }, { status: "PAST_DUE" });
    await createStudentRow({ name: "Beatriz", status: "INACTIVE" });
    await createStudentRow({ name: "—", status: "ANONYMISED", phone: null, email: null });
  });

  const names = async (filters: Parameters<typeof listStudents>[1]) =>
    (await listStudents(db, filters)).students.map(({ name }) => name);

  it("sorts by name, ignoring accents, and hides anonymised students", async () => {
    expect(await names({})).toEqual(["Álvaro 100%", "Beatriz", "João da Conceição", "Zulmira Costa"]);
    expect(await names({ state: "ANONYMISED" })).toEqual(["—"]);
  });

  it("finds a name without accents, a phone number and an email", async () => {
    expect(await names({ search: "joao" })).toEqual(["João da Conceição"]);
    expect(await names({ search: "CONCEIÇÃO" })).toEqual(["João da Conceição"]);
    expect(await names({ search: "923 456" })).toEqual(["João da Conceição"]);
    expect(await names({ search: "alvaro@" })).toEqual(["Álvaro 100%"]);
    expect(await names({ search: "nobody" })).toEqual([]);
  });

  it("treats special characters as text", async () => {
    expect(await names({ search: "%" })).toEqual(["Álvaro 100%"]);
    expect(await names({ search: "_" })).toEqual([]);
    expect(await names({ search: "'; DROP TABLE \"Student\"; --" })).toEqual([]);
  });

  it("combines filters, and separates active from overdue", async () => {
    expect(await names({ state: "PAST_DUE" })).toEqual(["João da Conceição"]);
    expect(await names({ state: "ACTIVE" })).toEqual(["Álvaro 100%", "Zulmira Costa"]);
    expect(await names({ state: "ACTIVE", country: "BR" })).toEqual(["Zulmira Costa"]);
    expect(await names({ groupId, search: "a" })).toEqual(["Álvaro 100%", "João da Conceição"]);
    const [late] = (await listStudents(db, { state: "PAST_DUE" })).students;
    expect(late).toMatchObject({ state: "PAST_DUE", groups: [{ id: groupId }] });
  });

  it("splits long lists into pages, and shows the last page when asked for one too many", async () => {
    await Promise.all(Array.from({ length: STUDENTS_PER_PAGE + 1 }, (_, i) => createStudentRow({ name: `Page ${i}`, country: "TL" })));
    const first = await listStudents(db, { country: "TL" }, 1);
    const last = await listStudents(db, { country: "TL" }, 99);
    expect(first).toMatchObject({ total: STUDENTS_PER_PAGE + 1, page: 1, pages: 2 });
    expect(last.page).toBe(2);
    const ids = [...first.students, ...last.students].map(({ id }) => id);
    expect(new Set(ids).size).toBe(STUDENTS_PER_PAGE + 1);
  });
});

describe("editing a student", () => {
  const input = (changes: object = {}) =>
    studentSchema.parse({ name: "Ana", country: "AO", phone: "923000111", email: "ana@example.com", ...changes });

  it("updates the language and time zone with the country, but not the subscription", async () => {
    const [group, plan, student] = await Promise.all([createGroupRow(), createPlanRow(), createStudentRow()]);
    await createSubscriptionRow({ studentId: student.id, groupId: group.id, planId: plan.id });
    expect(await updateStudent(db, actor, student.id, input({ country: "BR", phone: "11 91234-0000" }))).toBe("ok");
    expect(await getStudent(db, student.id)).toMatchObject({
      phone: "+5511912340000",
      locale: "pt-BR",
      timeZone: "America/Sao_Paulo",
      subscriptions: [{ currency: "AOA", amount: 2_000_000 }],
    });
  });

  it("refuses a phone number that belongs to someone else", async () => {
    const [first, second] = await Promise.all([createStudentRow({ phone: "+244923777888" }), createStudentRow()]);
    expect(await updateStudent(db, actor, second.id, input({ phone: "923777888" }))).toBe("phoneTaken");
    expect((await getStudent(db, second.id))?.phone).toBe(second.phone);
    expect(await updateStudent(db, actor, first.id, input({ phone: "923777888" }))).toBe("ok");
  });
});

describe("deactivating and anonymising", () => {
  async function enrolled(subscription: Parameters<typeof createSubscriptionRow>[1] = {}) {
    const [group, plan] = await Promise.all([createGroupRow(), createPlanRow()]);
    const student = await createStudentRow({ name: "Maria", stripeCustomerId: `cus_${group.id}` }, group.id);
    const ids = { studentId: student.id, groupId: group.id, planId: plan.id };
    const { id: subscriptionId } = await createSubscriptionRow(ids, subscription);
    const link = await db.paymentLink.create({
      data: { ...ids, type: "ENROLMENT", expiresAt: new Date(), prefillName: "Maria", prefillPhone: student.phone },
    });
    await db.payment.create({
      data: { subscriptionId, amount: 2_000_050, currency: "AOA", provider: "MULTICAIXA_EXPRESS", method: "MULTICAIXA_EXPRESS", status: "SUCCEEDED", paidAt: new Date() },
    });
    return { student, subscriptionId, link, ids };
  }

  it("ends groups, manual subscriptions and unpaid links", async () => {
    const { student, subscriptionId, link } = await enrolled();
    expect(await deactivateStudent(db, actor, student.id)).toBe("ok");
    expect(await groupsOf(student.id)).toEqual([]);
    expect(await db.subscription.findUniqueOrThrow({ where: { id: subscriptionId } })).toMatchObject({ status: "CANCELED" });
    expect(await db.paymentLink.findUniqueOrThrow({ where: { id: link.id } })).toMatchObject({ status: "REVOKED" });
    expect(await deactivateStudent(db, actor, student.id)).toBe("studentNotActive");
    expect(await deactivateStudent(db, actor, "missing")).toBe("notFound");
  });

  it("refuses while a card is still charged automatically", async () => {
    const { student, subscriptionId } = await enrolled({ renewalMode: "AUTOMATIC" });
    expect(await deactivateStudent(db, actor, student.id)).toBe("automaticRenewal");
    expect(await groupsOf(student.id)).toHaveLength(1);
    await db.subscription.update({ where: { id: subscriptionId }, data: { cancelAtPeriodEnd: true } });
    expect(await deactivateStudent(db, actor, student.id)).toBe("ok");
  });

  it("exports everything stored about one student", async () => {
    const { student } = await enrolled();
    const file = await exportStudent(db, actor, student.id);
    expect(file).toMatchObject({
      student: { name: "Maria", phone: student.phone, email: student.email },
      groups: [{ name: "Group", leftAt: null }],
      links: [{ prefillName: "Maria" }],
      subscriptions: [{ amount: "20000.00", currency: "AOA", payments: [{ amount: "20000.50", status: "SUCCEEDED" }] }],
    });
    expect(await db.auditLog.count({ where: { entityId: student.id, action: "student.exported" } })).toBe(1);
    expect(await exportStudent(db, actor, "missing")).toBeNull();
  });

  it("removes every personal detail but keeps the payments", async () => {
    const { student, link, ids } = await enrolled();
    // Another link made for the same phone number, never opened, so not connected to the student.
    const { groupId, planId } = ids;
    const loose = await db.paymentLink.create({
      data: { groupId, planId, type: "ENROLMENT", expiresAt: new Date(), prefillName: "Maria", prefillPhone: student.phone },
    });
    expect(await anonymiseStudent(db, actor, student.id)).toBe("studentNotInactive");
    await deactivateStudent(db, actor, student.id);
    expect(await anonymiseStudent(db, actor, student.id)).toBe("ok");

    const after = await getStudent(db, student.id);
    expect(after).toMatchObject({ name: "—", phone: null, email: null, stripeCustomerId: null, status: "ANONYMISED" });
    expect(after?.payments).toMatchObject([{ amount: 2_000_050, status: "SUCCEEDED" }]);
    for (const { id } of [link, loose]) {
      expect(await db.paymentLink.findUniqueOrThrow({ where: { id } })).toMatchObject({ prefillName: null, prefillPhone: null });
    }
    const logs = JSON.stringify(await db.auditLog.findMany({ where: { entityId: student.id } }));
    expect(logs).not.toContain("Maria");
    expect(logs).not.toContain(student.phone);

    const input = studentSchema.parse({ name: "Back", country: "AO", phone: "923999000", email: "b@example.com" });
    expect(await updateStudent(db, actor, student.id, input)).toBe("notFound");
  });
});
