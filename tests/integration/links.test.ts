import { randomInt } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/server/db/client";
import { getPool } from "@/server/db/pool";
import { hashToken } from "@/server/links/token";
import { allowJoinSubmit, allowJoinView } from "@/server/rate-limit/join";
import { getRedis } from "@/server/redis/client";
import { setGroupArchived } from "@/server/services/groups";
import { confirmJoin, getJoinPage, markLinkOpened } from "@/server/services/join";
import { createLink, getLink, linkSchema, listLinks, regenerateLink, revokeLink } from "@/server/services/links";
import { anonymiseStudent, exportStudent } from "@/server/services/student-privacy";
import { deactivateStudent, studentSchema } from "@/server/services/students";
import { createGroupRow, createManager, createPricedPlan, createStudentRow, createSubscriptionRow, groupsOf } from "./factories";

const db = getDb();
const LUANDA = "Africa/Luanda";
let actor: string;
let groupId: string;
let planId: string;

beforeAll(async () => {
  actor = await createManager();
  await getRedis().flushdb(); // index used only by tests
});
beforeEach(async () => {
  [groupId, planId] = await Promise.all([createGroupRow(), createPricedPlan()]).then((rows) => rows.map(({ id }) => id)) as [string, string];
});
afterAll(async () => {
  await getPool().end();
  getRedis().disconnect();
});

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const input = (changes: object = {}) =>
  linkSchema(LUANDA).parse({
    groupId,
    planId,
    name: "",
    country: "",
    phone: "",
    customAmount: "",
    customCurrency: "EUR",
    expiresOn: inDays(7),
    ...changes,
  });

async function newLink(changes: object = {}) {
  const result = await createLink(db, actor, input(changes));
  if (!result.ok) throw new Error(JSON.stringify(result.fields));
  return { ...result.link, tokenHash: hashToken(result.link.token) };
}

const newPhone = () => `9${randomInt(1e7, 1e8)}`;
const person = (changes: object = {}) =>
  studentSchema.parse({ name: "Ana Silva", country: "AO", phone: newPhone(), email: "ana@example.com", ...changes });
const linkRow = (id: string) => db.paymentLink.findUniqueOrThrow({ where: { id } });
const expire = (id: string) => db.paymentLink.update({ where: { id }, data: { expiresAt: new Date(Date.now() - 1000) } });

describe("creating links", () => {
  it("stores only the hash of the token, and never logs or returns the token again", async () => {
    const link = await newLink({ name: "Ana", phone: "+244 923 456 789" });
    const row = await linkRow(link.id);
    expect(row).toMatchObject({ status: "PENDING", tokenHash: link.tokenHash, prefillPhone: "+244923456789", createdById: actor });
    expect(link.country).toBe("AO"); // from the phone prefix
    const everything = JSON.stringify([row, await db.auditLog.findMany({ where: { entityId: link.id } })]);
    expect(everything).not.toContain(link.token);
    const shown = JSON.stringify([await getLink(db, link.id), await listLinks(db, {})]);
    expect(shown).not.toContain(link.token);
    expect(shown).not.toContain(link.tokenHash);
  });

  it("refuses a link that no student could use", async () => {
    const [full, archived, inactive] = await Promise.all([
      createGroupRow({ capacity: 1 }),
      createGroupRow({ archivedAt: new Date() }),
      db.plan.create({ data: { name: "Old", active: false } }),
    ]);
    await createStudentRow({}, full.id);
    const problem = async (changes: object) => {
      const result = await createLink(db, actor, input(changes));
      return result.ok ? null : result.fields;
    };
    expect(await problem({ groupId: full.id })).toEqual({ groupId: "groupFull" });
    expect(await problem({ groupId: archived.id })).toEqual({ groupId: "groupUnavailable" });
    expect(await problem({ planId: inactive.id })).toEqual({ planId: "planUnavailable" });
    expect(await problem({ country: "BR" })).toEqual({ planId: "planPriceMissing" });
    expect(await problem({ country: "BR", customAmount: "100", customCurrency: "BRL" })).toBeNull();
  });

  it("revokes a link once", async () => {
    const link = await newLink();
    expect(await revokeLink(db, actor, link.id)).toBe("ok");
    expect(await revokeLink(db, actor, link.id)).toBe("linkClosed");
    expect(await revokeLink(db, actor, "missing")).toBe("notFound");
    expect((await getJoinPage(db, link.tokenHash))?.state).toBe("revoked");
    expect(await confirmJoin(db, link.tokenHash, person())).toEqual({ ok: false, error: "linkClosed" });
  });

  it("regenerating stops the old link and copies everything to a new one", async () => {
    const old = await newLink({ name: "Ana", country: "AO", customAmount: "15.000", customCurrency: "AOA" });
    const result = await regenerateLink(db, actor, old.id, LUANDA);
    if (!result.ok) throw new Error(result.error);
    expect(result.link.token).not.toBe(old.token);
    expect((await getJoinPage(db, old.tokenHash))?.state).toBe("revoked");
    expect(await getJoinPage(db, hashToken(result.link.token))).toMatchObject({
      state: "open",
      name: "Ana",
      country: "AO",
      prices: { AO: { ok: true, amount: 1_500_000, currency: "AOA" } },
    });
    // An expired link can be replaced too, but never a paid one.
    await expire(result.link.id);
    expect(await regenerateLink(db, actor, result.link.id, LUANDA)).toMatchObject({ ok: true });
    await db.paymentLink.update({ where: { id: old.id }, data: { status: "PAID" } });
    expect(await regenerateLink(db, actor, old.id, LUANDA)).toEqual({ ok: false, error: "linkPaid" });
    expect(await revokeLink(db, actor, old.id)).toBe("linkPaid");
  });

  it("filters by the state at this moment", async () => {
    await db.$executeRaw`TRUNCATE "PaymentLink" CASCADE`;
    const [pending, opened, expired] = [await newLink(), await newLink(), await newLink()];
    await markLinkOpened(db, opened.tokenHash);
    await expire(expired.id);
    const ids = async (state?: "PENDING" | "OPENED" | "EXPIRED" | "PAID") =>
      (await listLinks(db, { state })).links.map(({ id }) => id);
    expect(await ids("PENDING")).toEqual([pending.id]);
    expect(await ids("OPENED")).toEqual([opened.id]);
    expect(await ids("EXPIRED")).toEqual([expired.id]);
    expect(await ids("PAID")).toEqual([]);
    expect(await ids()).toHaveLength(3);
  });
});

describe("opening a link", () => {
  it("shows the group, plan and price, but never the WhatsApp invite", async () => {
    const invite = "https://chat.whatsapp.com/SecretInvite";
    await db.group.update({ where: { id: groupId }, data: { whatsappInviteUrl: invite } });
    const link = await newLink();
    const page = await getJoinPage(db, link.tokenHash);
    expect(page).toMatchObject({
      state: "open",
      group: { name: "Group", level: "A1" },
      prices: {
        AO: { ok: true, currency: "AOA", amount: 2_000_000 },
        PT: { ok: true, currency: "EUR", amount: 2500 },
        BR: { ok: false, reason: "PRICE_MISSING" },
      },
    });
    expect(JSON.stringify(page)).not.toContain("SecretInvite");
    expect(await getJoinPage(db, hashToken("x".repeat(43)))).toBeNull();
  });

  it("changes to opened only once, and not after it expired", async () => {
    const link = await newLink();
    await markLinkOpened(db, link.tokenHash);
    const { status, openedAt } = await linkRow(link.id);
    expect(status).toBe("OPENED");
    await markLinkOpened(db, link.tokenHash);
    expect((await linkRow(link.id)).openedAt).toEqual(openedAt);
    const old = await newLink();
    await expire(old.id);
    await markLinkOpened(db, old.tokenHash);
    expect((await linkRow(old.id)).status).toBe("PENDING");
  });

  it("closes when the link expires, the group fills or is archived, or the plan stops", async () => {
    const small = await createGroupRow({ capacity: 1 });
    const [expired, full, archived] = [await newLink(), await newLink({ groupId: small.id }), await newLink()];
    await expire(expired.id);
    await createStudentRow({}, small.id);
    const attempt = async (link: { tokenHash: string }) => [
      (await getJoinPage(db, link.tokenHash))?.state,
      await confirmJoin(db, link.tokenHash, person()),
    ];
    const closed = { ok: false, error: "linkClosed" };
    expect(await attempt(expired)).toEqual(["expired", closed]);
    expect(await attempt(full)).toEqual(["full", closed]);
    expect(await setGroupArchived(db, actor, groupId, true)).toBe("ok");
    expect(await attempt(archived)).toEqual(["unavailable", closed]);
    await setGroupArchived(db, actor, groupId, false);
    await db.plan.update({ where: { id: planId }, data: { active: false } });
    expect(await attempt(archived)).toEqual(["unavailable", closed]);
  });
});

describe("confirming details", () => {
  it("creates a pending student, without using up the link or giving access to the group", async () => {
    const link = await newLink({ name: "Aninha" });
    const details = person({ country: "BR", phone: "11 91234-5678" });
    await db.planPrice.create({ data: { planId, country: "BR", currency: "BRL", amount: 12_000 } });
    const result = await confirmJoin(db, link.tokenHash, details);
    expect(result).toMatchObject({ ok: true, linkId: link.id });
    const row = await db.paymentLink.findUniqueOrThrow({ where: { id: link.id }, include: { student: true } });
    expect(row).toMatchObject({ status: "OPENED", usedAt: null, confirmedName: "Ana Silva", confirmedCountry: "BR" });
    expect(row.student).toMatchObject({ ...details, status: "PENDING", locale: "pt-BR", timeZone: "America/Sao_Paulo" });
    expect(await groupsOf(row.studentId!)).toEqual([]);
    expect((await getJoinPage(db, link.tokenHash))?.state).toBe("open");
    // The next person to open the same link does not see what the first one typed.
    expect(JSON.stringify(await getJoinPage(db, link.tokenHash))).not.toMatch(/Ana Silva|ana@example|91234/);
    expect((await getLink(db, link.id))?.hasNewDetails).toBe(false);
  });

  it("uses an existing student's record without changing it, and shows the differences to the manager", async () => {
    const student = await createStudentRow({ name: "Ana Antiga", email: "old@example.com", status: "INACTIVE" });
    const link = await newLink();
    const newStudent = await newLink();
    const typed = person({ phone: student.phone, name: "Ana Nova" });
    const [known, unknown] = [
      await confirmJoin(db, link.tokenHash, typed),
      await confirmJoin(db, newStudent.tokenHash, person()),
    ];
    // Same answer for a known and an unknown number, so nobody can find out who is a student.
    expect(Object.keys(known)).toEqual(Object.keys(unknown));
    expect(known).toMatchObject({ ok: true, studentId: student.id });
    expect(await db.student.findUniqueOrThrow({ where: { id: student.id } })).toEqual(student);
    expect(await getLink(db, link.id)).toMatchObject({ hasNewDetails: true, confirmedName: "Ana Nova" });
  });

  it("corrects its own record when the visitor goes back to fix the phone number", async () => {
    const link = await newLink();
    const wrong = person();
    const right = person({ phone: newPhone() });
    const first = await confirmJoin(db, link.tokenHash, wrong);
    const second = await confirmJoin(db, link.tokenHash, right);
    expect(second).toEqual(first);
    expect(await db.student.count({ where: { phone: wrong.phone } })).toBe(0);

    // If the right number belongs to a known student, the mistaken record disappears.
    const known = await createStudentRow({ status: "INACTIVE" });
    expect(await confirmJoin(db, link.tokenHash, person({ phone: known.phone }))).toMatchObject({ studentId: known.id });
    expect(await db.student.count({ where: { phone: right.phone } })).toBe(0);
    // From then on, the visitor can no longer change that record.
    await confirmJoin(db, link.tokenHash, person({ phone: known.phone, name: "Outra Pessoa" }));
    expect((await db.student.findUniqueOrThrow({ where: { id: known.id } })).name).toBe(known.name);
  });

  it("blocks a country the link cannot be paid from, and flags it until it is solved", async () => {
    const special = await newLink({ customAmount: "20", customCurrency: "EUR" });
    const blocked = { ok: false, error: "priceUnavailable" };
    expect(await confirmJoin(db, special.tokenHash, person())).toEqual(blocked);
    expect(await linkRow(special.id)).toMatchObject({ reviewReason: "CURRENCY_MISMATCH", confirmedCountry: "AO", studentId: null });

    const normal = await newLink();
    const brazilian = person({ country: "BR", phone: "11 91234-0001" });
    expect(await confirmJoin(db, normal.tokenHash, brazilian)).toEqual(blocked);
    expect((await linkRow(normal.id)).reviewReason).toBe("PRICE_MISSING");
    expect(await db.student.count({ where: { phone: brazilian.phone } })).toBe(0);

    await db.planPrice.create({ data: { planId, country: "BR", currency: "BRL", amount: 12_000 } });
    expect(await confirmJoin(db, normal.tokenHash, brazilian)).toMatchObject({ ok: true });
    expect((await linkRow(normal.id)).reviewReason).toBeNull();
  });

  it("does not let a student of the group pay twice", async () => {
    const [member, payer] = await Promise.all([createStudentRow({}, groupId), createStudentRow()]);
    await createSubscriptionRow({ studentId: payer.id, groupId, planId }, { status: "PAST_DUE" });
    for (const { phone } of [member, payer]) {
      const link = await newLink();
      expect(await confirmJoin(db, link.tokenHash, person({ phone }))).toEqual({ ok: false, error: "cannotContinue" });
      expect(await linkRow(link.id)).toMatchObject({ reviewReason: "ALREADY_ENROLLED", studentId: null });
    }
    // The same student can still join another group.
    const other = await newLink({ groupId: (await createGroupRow()).id });
    expect(await confirmJoin(db, other.tokenHash, person({ phone: member.phone }))).toMatchObject({ ok: true });
  });

  it("creates one student when the same phone number is sent several times at once", async () => {
    for (let round = 0; round < 15; round++) {
      const links = [await newLink(), await newLink(), await newLink()];
      const details = person();
      const results = await Promise.all([...links, ...links].map(({ tokenHash }) => confirmJoin(db, tokenHash, details)));
      expect(results.every(({ ok }) => ok)).toBe(true);
      expect(await db.student.count({ where: { phone: details.phone } })).toBe(1);
    }
  });

  it("handles two people using the same link at once without mixing their details", async () => {
    for (let round = 0; round < 5; round++) {
      const link = await newLink();
      const people = [person({ name: "Ana", email: "ana@example.com" }), person({ name: "Rui", email: "rui@example.com" })];
      const results = await Promise.all(people.map((details) => confirmJoin(db, link.tokenHash, details)));
      expect(results.every(({ ok }) => ok)).toBe(true);
      const { student, ...row } = await db.paymentLink.findUniqueOrThrow({ where: { id: link.id }, include: { student: true } });
      const last = people.find(({ name }) => name === row.confirmedName)!;
      expect(student).toMatchObject(last);
      expect(row.status).toBe("OPENED");
    }
  });
});

describe("other parts of the app", () => {
  it("deactivating a student stops their link, and anonymising clears what they typed", async () => {
    const link = await newLink({ name: "Ana" });
    const joined = await confirmJoin(db, link.tokenHash, person());
    const studentId = joined.ok ? joined.studentId : "";
    expect(await exportStudent(db, actor, studentId)).toMatchObject({ links: [{ confirmedEmail: "ana@example.com" }] });
    expect(await deactivateStudent(db, [], actor, studentId)).toBe("ok");
    expect((await getJoinPage(db, link.tokenHash))?.state).toBe("revoked");
    expect(await anonymiseStudent(db, actor, studentId)).toBe("ok");
    const nothing = { prefillName: null, prefillPhone: null, confirmedName: null, confirmedEmail: null };
    expect(await linkRow(link.id)).toMatchObject(nothing);
  });

  it("limits attempts per link and per address", async () => {
    const tries = async (count: number, attempt: () => Promise<boolean>) => {
      const results = [];
      for (let i = 0; i < count; i++) results.push(await attempt());
      return results.filter(Boolean).length;
    };
    expect(await tries(20, () => allowJoinSubmit("link-a", null))).toBe(15);
    expect(await allowJoinSubmit("link-b", null)).toBe(true);
    expect(await tries(70, () => allowJoinSubmit(`link-${randomInt(1e9)}`, "203.0.113.9"))).toBe(60);
    expect(await tries(210, () => allowJoinView("203.0.113.10"))).toBe(200);
    expect(await allowJoinView(null)).toBe(true);
  });
});
