import { describe, expect, it } from "vitest";
import { countryFromPhone } from "@/config/markets";
import { linkState } from "@/lib/link-state";
import { toFormState } from "@/lib/validation";
import { whatsappUrl } from "@/lib/whatsapp";
import { createToken, hashToken, readToken } from "@/server/links/token";
import { joinState } from "@/server/services/join";
import { defaultExpiry, linkSchema } from "@/server/services/links";

const now = new Date("2027-01-05T12:00:00Z");
const later = new Date("2027-01-12T12:00:00Z");

describe("link validation", () => {
  it("stops at the expiry moment, before any job runs", () => {
    expect(linkState({ status: "PENDING", expiresAt: later }, now)).toBe("PENDING");
    expect(linkState({ status: "OPENED", expiresAt: later }, now)).toBe("OPENED");
    expect(linkState({ status: "PENDING", expiresAt: now }, now)).toBe("EXPIRED");
    expect(linkState({ status: "OPENED", expiresAt: now }, now)).toBe("EXPIRED");
    // A paid or revoked link keeps its own explanation after its expiry date.
    expect(linkState({ status: "PAID", expiresAt: now }, now)).toBe("PAID");
    expect(linkState({ status: "REVOKED", expiresAt: now }, now)).toBe("REVOKED");
  });

  it("opens the form only when the student could really join", () => {
    const link = {
      status: "OPENED" as const,
      expiresAt: later,
      group: { archivedAt: null as Date | null, capacity: 2 as number | null, _count: { memberships: 1 } },
      plan: { active: true },
    };
    expect(joinState(link, now)).toBe("open");
    expect(joinState({ ...link, status: "PAID" }, now)).toBe("paid");
    expect(joinState({ ...link, status: "REVOKED" }, now)).toBe("revoked");
    expect(joinState({ ...link, expiresAt: now }, now)).toBe("expired");
    expect(joinState({ ...link, plan: { active: false } }, now)).toBe("unavailable");
    expect(joinState({ ...link, group: { ...link.group, archivedAt: now } }, now)).toBe("unavailable");
    expect(joinState({ ...link, group: { ...link.group, _count: { memberships: 2 } } }, now)).toBe("full");
    expect(joinState({ ...link, group: { ...link.group, capacity: null } }, now)).toBe("open");
  });
});

describe("tokens", () => {
  it("are long, different every time and fit in an address", () => {
    const tokens = Array.from({ length: 50 }, () => createToken());
    expect(new Set(tokens.map(({ token }) => token)).size).toBe(50);
    for (const { token, tokenHash } of tokens) {
      expect(token).toMatch(/^[\w-]{43}$/);
      expect(tokenHash).not.toContain(token);
      expect(readToken(token)).toBe(tokenHash);
      expect(hashToken(token)).toBe(tokenHash);
    }
  });

  it.each(["", "short", "a".repeat(44), "a".repeat(42) + "/", undefined, { not: "" }])("refuses %j", (value) => {
    expect(readToken(value)).toBeNull();
  });
});

it("suggests the country from the phone prefix", () => {
  expect(countryFromPhone("+244 923 456 789")).toBe("AO");
  expect(countryFromPhone("00351 912 345 678")).toBe("PT");
  expect(countryFromPhone("+55 (11) 91234-5678")).toBe("BR");
  expect(countryFromPhone("+670 7712 3456")).toBe("TL");
  expect(countryFromPhone("923 456 789")).toBeNull();
  expect(countryFromPhone("+1 202 555 0100")).toBeNull();
  expect(countryFromPhone("")).toBeNull();
});

it("builds a WhatsApp address with the message, and the number if there is one", () => {
  const url = new URL(whatsappUrl("Olá, Ana & Rui!\nhttps://x.test/join/a?b#c", "+244923456789"));
  expect(url.origin + url.pathname).toBe("https://wa.me/244923456789");
  expect(url.searchParams.get("text")).toBe("Olá, Ana & Rui!\nhttps://x.test/join/a?b#c");
  expect(whatsappUrl("Olá", null)).toBe("https://wa.me/?text=Ol%C3%A1");
});

describe("link form", () => {
  const schema = linkSchema("Africa/Luanda", now);
  const form = {
    groupId: "g",
    planId: "p",
    name: "",
    country: "",
    phone: "",
    customAmount: "",
    customCurrency: "EUR",
    expiresOn: "2027-01-12",
  };
  const errors = (changes: object) => {
    const result = schema.safeParse({ ...form, ...changes });
    return result.success ? {} : toFormState(result.error).fields;
  };

  it("needs only a group and a plan", () => {
    expect(schema.parse(form)).toEqual({
      groupId: "g",
      planId: "p",
      name: null,
      country: null,
      phone: null,
      price: null,
      expiresAt: new Date("2027-01-12T22:59:59.999Z"),
    });
    expect(errors({ groupId: "", planId: "" })).toEqual({ groupId: "required", planId: "required" });
  });

  it("reads the phone with the country, or on its own when it has a prefix", () => {
    expect(schema.parse({ ...form, country: "AO", phone: "923 456 789" }).phone).toBe("+244923456789");
    expect(schema.parse({ ...form, phone: "+351 912 345 678" }).phone).toBe("+351912345678");
    expect(errors({ phone: "923 456 789" })).toEqual({ phone: "phone" });
  });

  it("accepts a custom price only in the currency of the chosen country", () => {
    const special = { customAmount: "15.000", customCurrency: "AOA" };
    expect(schema.parse({ ...form, ...special }).price).toEqual({ amount: 1_500_000, currency: "AOA" });
    expect(errors({ ...special, country: "AO" })).toEqual({});
    expect(errors({ ...special, country: "PT" })).toEqual({ customCurrency: "currencyMismatch" });
    expect(errors({ customAmount: "0" })).toEqual({ customAmount: "amount" });
    expect(errors({ customCurrency: "USD" })).toEqual({ customCurrency: "invalid" });
    // Never guess a currency: 20 EUR and 20 AOA are very different offers.
    expect(errors({ customAmount: "20", customCurrency: "" })).toEqual({ customCurrency: "required" });
    expect(schema.parse({ ...form, customCurrency: "" }).price).toBeNull();
  });

  it("expires in 7 days by default, and between today and one year", () => {
    expect(defaultExpiry("Africa/Luanda", now)).toBe("2027-01-12");
    expect(errors({ expiresOn: "2027-01-05" })).toEqual({});
    expect(errors({ expiresOn: "2027-01-04" })).toEqual({ expiresOn: "datePast" });
    expect(errors({ expiresOn: "2028-01-06" })).toEqual({ expiresOn: "datePast" });
    expect(errors({ expiresOn: "" })).toEqual({ expiresOn: "date" });
    expect(errors({ expiresOn: "2027-02-30" })).toEqual({ expiresOn: "date" });
  });
});
