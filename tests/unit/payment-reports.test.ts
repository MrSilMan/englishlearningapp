import { describe, expect, it } from "vitest";
import { paymentsHref, readFilters } from "@/app/(manager)/pagamentos/filters";
import { toCsv } from "@/lib/csv";
import { monthOf, wallClockTime } from "@/lib/time-zone";

describe("payment list address", () => {
  it("reads the filters", () => {
    const params = { estado: "SUCCEEDED", metodo: "PIX", moeda: "BRL", de: "2026-12-01", ate: "2026-12-31", pagina: "2" };
    expect(readFilters(params)).toEqual({
      filters: { status: "SUCCEEDED", method: "PIX", currency: "BRL", from: "2026-12-01", to: "2026-12-31" },
      page: 2,
    });
  });

  it.each(["2026-02-30", "2026-13-01", "9999-12-31", "0001-01-01", "ontem", "2026-12-01' OR 1=1"])("ignores the date %s", (de) => {
    expect(readFilters({ de, estado: "HACKED", metodo: "CASH", moeda: "USD", pagina: "0" })).toEqual({ filters: {}, page: 1 });
  });

  it("keeps the filters for another page and for the file", () => {
    const filters = { status: "SUCCEEDED", currency: "AOA", from: "2026-12-01" } as const;
    expect(paymentsHref(filters, { page: 2 })).toBe("/pagamentos?estado=SUCCEEDED&moeda=AOA&de=2026-12-01&pagina=2");
    expect(paymentsHref({}, { path: "/pagamentos/exportar" })).toBe("/pagamentos/exportar");
  });
});

describe("CSV", () => {
  it("opens in Excel with accents and columns", () => {
    expect(toCsv([["Aluno", "Valor"], ["João", "20000,00"]])).toBe("\uFEFFAluno;Valor\r\nJoão;20000,00\r\n");
  });

  it("keeps separators, quotes and line breaks inside their cell", () => {
    expect(toCsv([["a;b", 'diz "olá"', "duas\nlinhas", ""]])).toBe('\uFEFF"a;b";"diz ""olá""";"duas\nlinhas";\r\n');
  });

  it.each(["=1+1", "+1", "-1", "@SUM(A1)", "\t=1+1", "＝1+1"])("never lets a name run as a formula: %j", (name) => {
    expect(toCsv([[name]])).toBe(`\uFEFF'${name}\r\n`);
  });

  it("quotes a formula that also has quotes", () => {
    expect(toCsv([['=HYPERLINK("http://x";"y")']])).toBe('\uFEFF"\'=HYPERLINK(""http://x"";""y"")"\r\n');
  });
});

describe("months and clocks", () => {
  it("finds the first and last day of a month", () => {
    expect(monthOf("2026-12-29")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(monthOf("2028-02-10")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  });

  it("writes the time on the clock of a country", () => {
    expect(wallClockTime(new Date("2026-12-31T23:30:15.500Z"), "Africa/Luanda")).toBe("2027-01-01T00:30:15");
  });
});
