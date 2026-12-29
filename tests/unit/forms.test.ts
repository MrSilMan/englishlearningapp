import { describe, expect, it } from "vitest";
import { formatPhone, parsePhone } from "@/lib/phone";
import { toFormState } from "@/lib/validation";
import { groupSchema } from "@/server/services/groups";
import { planSchema } from "@/server/services/plans";
import { studentSchema } from "@/server/services/students";
import type { z } from "zod";

function errorsOf(schema: z.ZodType, input: unknown) {
  const result = schema.safeParse(input);
  return result.success ? {} : toFormState(result.error).fields;
}

describe("phone numbers", () => {
  it.each([
    ["923 456 789", "AO", "+244923456789"],
    ["+244 923 456 789", "PT", "+244923456789"],
    ["00244923456789", "AO", "+244923456789"],
    ["(11) 91234-5678", "BR", "+5511912345678"],
    ["912 345 678", "PT", "+351912345678"],
    ["84 123 4567", "MZ", "+258841234567"],
  ] as const)("reads %s from %s", (text, country, expected) => {
    expect(parsePhone(text, country)).toBe(expected);
  });

  it.each(["", "abc", "123", "+244 1", "912345678901234"])("refuses %j", (text) => {
    expect(parsePhone(text, "AO")).toBeNull();
  });

  it("shows numbers the way their country writes them", () => {
    expect(formatPhone("+244923456789")).toBe("+244 923 456 789");
    expect(formatPhone("+5511912345678")).toBe("+55 11 91234 5678");
  });
});

describe("student form", () => {
  const student = { name: " Ana Silva ", country: "AO", phone: "923456789", email: " Ana@Example.com " };

  it("cleans up what was typed", () => {
    expect(studentSchema.parse(student)).toEqual({
      name: "Ana Silva",
      country: "AO",
      phone: "+244923456789",
      email: "ana@example.com",
    });
  });

  it("names each problem", () => {
    expect(errorsOf(studentSchema, { name: "", country: "AO", phone: "", email: "" })).toEqual({
      name: "required",
      phone: "required",
      email: "required",
    });
    expect(errorsOf(studentSchema, { ...student, phone: "12", email: "ana@" })).toMatchObject({ email: "email" });
    expect(errorsOf(studentSchema, { ...student, phone: "12" })).toEqual({ phone: "phone" });
    expect(errorsOf(studentSchema, { ...student, country: "US" })).toEqual({ country: "invalid" });
  });
});

describe("group form", () => {
  const group = {
    name: "A1",
    description: "",
    level: "A1",
    teacherName: "Rui",
    timeZone: "Africa/Luanda",
    schedule: [
      { weekday: "3", start: "19:00", end: "20:00" },
      { weekday: "1", start: "19:00", end: "20:00" },
    ],
    capacity: "",
    whatsappInviteUrl: "",
  };

  it("turns empty optional fields into null and sorts the lessons", () => {
    expect(groupSchema.parse(group)).toMatchObject({
      description: null,
      capacity: null,
      whatsappInviteUrl: null,
      schedule: [{ weekday: 1 }, { weekday: 3 }],
    });
  });

  it("accepts only WhatsApp group invites", () => {
    const invite = (whatsappInviteUrl: string) => errorsOf(groupSchema, { ...group, whatsappInviteUrl });
    expect(invite("https://chat.whatsapp.com/AbCdEf123")).toEqual({});
    expect(invite("chat.whatsapp.com/AbCdEf123")).toEqual({});
    for (const url of [
      "https://example.com/x",
      "javascript:alert(1)",
      "https://chat.whatsapp.com.evil.com/x",
      "https://chat.whatsapp.com/",
      "not a link",
    ]) {
      expect(invite(url), url).toEqual({ whatsappInviteUrl: "whatsappUrl" });
    }
  });

  it("names each problem", () => {
    expect(errorsOf(groupSchema, { ...group, capacity: "2.5" })).toEqual({ capacity: "capacity" });
    expect(errorsOf(groupSchema, { ...group, capacity: "0" })).toEqual({ capacity: "capacity" });
    expect(
      errorsOf(groupSchema, {
        ...group,
        schedule: [
          { weekday: "1", start: "", end: "20:00" },
          { weekday: "2", start: "20:00", end: "19:00" },
        ],
      }),
    ).toEqual({ "schedule.0.start": "time", "schedule.1.end": "timeOrder" });
  });
});

describe("plan form", () => {
  const plan = { name: "Mensal", interval: "MONTH", active: true };

  it("takes the currency from the country, and ignores keys that are not countries", () => {
    const parsed = planSchema.parse({ ...plan, prices: { default: "25", AO: "20.000,00", BR: "", US: "10" } });
    expect(parsed.prices).toEqual([
      { country: null, currency: "EUR", amount: 2500 },
      { country: "AO", currency: "AOA", amount: 2_000_000 },
    ]);
  });

  it("names each problem", () => {
    const prices = (typed: Record<string, string>) => errorsOf(planSchema, { ...plan, prices: typed });
    expect(prices({})).toEqual({ "prices.default": "priceRequired" });
    expect(prices({ default: "0", AO: "abc" })).toEqual({ "prices.default": "amount", "prices.AO": "amount" });
    expect(prices({ default: "99999999999" })).toEqual({ "prices.default": "amountTooLarge" });
  });
});
