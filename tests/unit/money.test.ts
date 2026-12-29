import { describe, expect, it } from "vitest";
import { amountToDecimal, amountToInput, formatMoney, parseAmount } from "@/lib/money";

describe("parseAmount", () => {
  it.each([
    ["25", 25_00],
    ["25,5", 25_50],
    ["25,50", 25_50],
    ["25.50", 25_50],
    ["0,05", 5],
    ["20.000", 20_000_00],
    ["20 000", 20_000_00],
    ["20\u00a0000,00", 20_000_00],
    ["1.234.567,89", 1_234_567_89],
    [" 19,99 ", 19_99],
  ])("reads %j", (text, amount) => {
    expect(parseAmount(text, "EUR")).toBe(amount);
  });

  it.each(["", "abc", "-5", "1,234", "25,", ",50", "1.23.456", "5 50", "20,000.00", "1e3", "25 €", "٢٥"])(
    "refuses %j instead of guessing",
    (text) => {
      expect(parseAmount(text, "EUR")).toBeNull();
    },
  );

  it("uses the number of decimals of the currency", () => {
    expect(parseAmount("500", "JPY")).toBe(500);
    expect(parseAmount("500,00", "JPY")).toBeNull();
  });
});

describe("showing amounts", () => {
  it.each([5, 25_00, 19_99, 20_000_00, 2_147_483_647])("%i survives a round trip through the form", (amount) => {
    expect(parseAmount(amountToInput(amount, "AOA"), "AOA")).toBe(amount);
  });

  it("writes exact decimals", () => {
    expect(amountToDecimal(5, "EUR")).toBe("0.05");
    expect(amountToDecimal(1999, "EUR")).toBe("19.99");
    expect(amountToDecimal(500, "JPY")).toBe("500");
  });

  it("formats each currency for the reader's language", () => {
    const plainSpaces = (text: string) => text.replace(/\s/g, " ");
    expect(plainSpaces(formatMoney(20_000_00, "AOA", "pt-PT"))).toBe("20 000,00 Kz");
    expect(plainSpaces(formatMoney(120_00, "BRL", "pt-BR"))).toBe("R$ 120,00");
    expect(plainSpaces(formatMoney(25_00, "EUR", "pt-PT"))).toBe("25,00 €");
  });
});
