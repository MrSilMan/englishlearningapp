/** Amounts are integers in the smallest currency unit, for example cents. */

/** Largest value a PostgreSQL integer can hold. */
export const MAX_AMOUNT = 2_147_483_647;

export function currencyDecimals(currency: string): number {
  return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
}

export function formatMoney(amount: number, currency: string, locale: string): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency, currencyDisplay: "narrowSymbol" }).format(
    amount / 10 ** currencyDecimals(currency),
  );
}

/** 2050 EUR becomes "20.50". Uses text, not division, so the result is always exact. */
export function amountToDecimal(amount: number, currency: string): string {
  const decimals = currencyDecimals(currency);
  if (decimals === 0) return String(amount);
  const digits = String(amount).padStart(decimals + 1, "0");
  return `${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`;
}

/** The same value as a Portuguese speaker would type it: "20,50". */
export function amountToInput(amount: number, currency: string): string {
  return amountToDecimal(amount, currency).replace(".", ",");
}

/**
 * Reads an amount typed the Portuguese way: "25", "25,50", "20.000,00" or "20 000".
 * "25.50" is also accepted, but "20.000" always means twenty thousand.
 * Returns null when the text could be read in more than one way or is not an amount.
 */
export function parseAmount(text: string, currency: string): number | null {
  const value = text.trim().replace(/\s/g, " ");
  const match = /^(\d+|\d{1,3}(?:[ .]\d{3})+)(?:,(\d+))?$/.exec(value) ?? /^(\d+)\.(\d{1,2})$/.exec(value);
  if (!match) return null;

  const decimals = currencyDecimals(currency);
  const fraction = match[2] ?? "";
  if (fraction.length > decimals) return null;
  const amount = Number(match[1]!.replace(/[ .]/g, "") + fraction.padEnd(decimals, "0"));
  return Number.isSafeInteger(amount) ? amount : null;
}
