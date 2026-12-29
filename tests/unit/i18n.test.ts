import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import { COUNTRY_CODES, isCountryCode, localeForCountry, MARKETS } from "@/config/markets";
import ptBR from "../../messages/pt-BR.json";
import ptPT from "../../messages/pt-PT.json";

function flatten(value: object, prefix = ""): Record<string, string> {
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, item]) =>
      typeof item === "string" ? [[prefix + key, item]] : Object.entries(flatten(item, `${prefix}${key}.`)),
    ),
  );
}

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)/g)].map((match) => match[1]).sort();

describe("translations", () => {
  const portugal = flatten(ptPT);
  const brazil = flatten(ptBR);

  it("have the same keys and placeholders in every language", () => {
    expect(Object.keys(brazil).sort()).toEqual(Object.keys(portugal).sort());
    for (const [key, text] of Object.entries(portugal)) {
      expect(placeholders(brazil[key]!), key).toEqual(placeholders(text));
    }
  });

  it.each([
    [1, "1 minuto."],
    [15, "15 minutos."],
  ])("handles plurals (%i)", (minutes, ending) => {
    const t = createTranslator({ locale: "pt-PT", messages: ptPT, namespace: "login" });
    expect(t("rateLimited", { minutes })).toContain(ending);
  });
});

describe("markets", () => {
  it("uses pt-BR for Brazil and pt-PT everywhere else", () => {
    for (const country of COUNTRY_CODES) {
      expect(localeForCountry(country)).toBe(country === "BR" ? "pt-BR" : "pt-PT");
    }
    expect(localeForCountry(null)).toBe("pt-PT");
  });

  it("uses BRL for Brazil, AOA for Angola and EUR for the others", () => {
    for (const country of COUNTRY_CODES) {
      const expected = country === "BR" ? "BRL" : country === "AO" ? "AOA" : "EUR";
      expect(MARKETS[country].currency).toBe(expected);
    }
  });

  it("only has valid time zones", () => {
    for (const { timeZone } of Object.values(MARKETS)) {
      expect(() => new Intl.DateTimeFormat("pt", { timeZone })).not.toThrow();
    }
  });

  it("rejects unknown countries and object property names", () => {
    expect(isCountryCode("US")).toBe(false);
    expect(isCountryCode("toString")).toBe(false);
  });
});
