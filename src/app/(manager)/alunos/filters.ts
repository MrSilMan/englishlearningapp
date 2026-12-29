import { isCountryCode } from "@/config/markets";
import { STUDENT_STATES } from "@/lib/student-state";
import type { StudentFilters } from "@/server/services/students";

type SearchParams = Record<string, string | string[] | undefined>;

/** Reads the filters from the address. Values that make no sense are ignored. */
export function readFilters(params: SearchParams): { filters: StudentFilters; page: number } {
  const one = (name: string) => {
    const value = params[name];
    return (Array.isArray(value) ? value[0] : value)?.trim() || undefined;
  };
  const country = one("pais");
  const state = one("estado");
  const page = Number(one("pagina"));
  return {
    filters: {
      search: one("q")?.slice(0, 100),
      groupId: one("grupo")?.slice(0, 64),
      country: isCountryCode(country) ? country : undefined,
      state: STUDENT_STATES.find((item) => item === state),
    },
    page: Number.isSafeInteger(page) && page > 0 ? page : 1,
  };
}

/** The address of one page of results, with the same filters. */
export function pageHref({ search, groupId, country, state }: StudentFilters, page: number): string {
  const entries = Object.entries({ q: search, grupo: groupId, pais: country, estado: state });
  const query = new URLSearchParams(entries.filter((entry): entry is [string, string] => Boolean(entry[1])));
  if (page > 1) query.set("pagina", String(page));
  return query.size > 0 ? `/alunos?${query}` : "/alunos";
}
