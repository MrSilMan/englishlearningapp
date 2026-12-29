import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb } from "@/server/db/client";
import { getPool } from "@/server/db/pool";

const db = getDb();
let planId: string;
let groupId: string;
let studentId: string;

beforeAll(async () => {
  planId = (await db.plan.create({ data: { name: "Plan" } })).id;
  groupId = (
    await db.group.create({
      data: { name: "Group", level: "A1", schedule: [], timeZone: "Africa/Luanda", teacherName: "Teacher" },
    })
  ).id;
  studentId = (
    await db.student.create({
      data: { name: "Student", phone: "+244900000009", country: "AO", locale: "pt-PT", timeZone: "Africa/Luanda" },
    })
  ).id;
});

afterAll(() => getPool().end());

describe("rules enforced by the database", () => {
  it("allows one default price per plan", async () => {
    await db.planPrice.create({ data: { planId, country: null, currency: "EUR", amount: 2500 } });
    await expect(
      db.planPrice.create({ data: { planId, country: null, currency: "USD", amount: 2700 } }),
    ).rejects.toMatchObject({ code: "P2002" });
    // A price for a specific country is still allowed, once.
    await db.planPrice.create({ data: { planId, country: "AO", currency: "AOA", amount: 100 } });
    await expect(
      db.planPrice.create({ data: { planId, country: "AO", currency: "AOA", amount: 200 } }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("allows one active membership per student and group, and lets a student return", async () => {
    const first = await db.groupMembership.create({ data: { studentId, groupId } });
    await expect(db.groupMembership.create({ data: { studentId, groupId } })).rejects.toMatchObject({ code: "P2002" });
    await db.groupMembership.update({ where: { id: first.id }, data: { leftAt: new Date() } });
    await expect(db.groupMembership.create({ data: { studentId, groupId } })).resolves.toBeTruthy();
  });

  it("rejects amounts that are not positive", async () => {
    await expect(
      db.planPrice.create({ data: { planId, country: "BR", currency: "BRL", amount: 0 } }),
    ).rejects.toThrow();
  });

  it("rejects a custom price without its currency", async () => {
    await expect(
      db.paymentLink.create({
        data: { type: "ENROLMENT", groupId, planId, customAmount: 500, expiresAt: new Date() },
      }),
    ).rejects.toThrow();
  });
});
