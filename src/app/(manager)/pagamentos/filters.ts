import { CURRENCIES } from "@/config/markets";
import { PaymentMethod, PaymentStatus } from "@/generated/prisma/enums";
import type { PaymentFilters } from "@/server/services/payment-reports";

type SearchParams = Record<string, string | string[] | undefined>;

export const PAYMENT_STATUSES = Object.values(PaymentStatus);
export const PAYMENT_METHODS = Object.values(PaymentMethod);

/** A real date from this century, as YYYY-MM-DD. */
function readDate(value: string | undefined): string | undefined {
  if (!value || !/^20\d\d-\d\d-\d\d$/.test(value)) return undefined;
  const date = new Date(`${value}T00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value) ? value : undefined;
}

/** Reads the filters from the address. Values that make no sense are ignored. */
export function readFilters(params: SearchParams): { filters: PaymentFilters; page: number } {
  const one = (name: string) => {
    const value = params[name];
    return (Array.isArray(value) ? value[0] : value) || undefined;
  };
  const page = Number(one("pagina"));
  return {
    filters: {
      status: PAYMENT_STATUSES.find((item) => item === one("estado")),
      method: PAYMENT_METHODS.find((item) => item === one("metodo")),
      currency: CURRENCIES.find((item) => item === one("moeda")),
      from: readDate(one("de")),
      to: readDate(one("ate")),
    },
    page: Number.isSafeInteger(page) && page > 0 ? page : 1,
  };
}

/** The address of the list, or of its file, with these filters. */
export function paymentsHref(
  { status, method, currency, from, to }: PaymentFilters,
  { page = 1, path = "/pagamentos" }: { page?: number; path?: string } = {},
): string {
  const entries = Object.entries({ estado: status, metodo: method, moeda: currency, de: from, ate: to });
  const query = new URLSearchParams(entries.filter((entry): entry is [string, string] => Boolean(entry[1])));
  if (page > 1) query.set("pagina", String(page));
  return query.size > 0 ? `${path}?${query}` : path;
}
