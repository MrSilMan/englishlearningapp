import { describe, expect, it } from "vitest";
import { pageHref, readFilters } from "@/app/(manager)/alunos/filters";

describe("student list address", () => {
  it("reads the filters and ignores values that make no sense", () => {
    expect(readFilters({ q: " ana ", grupo: "g1", pais: "AO", estado: "PAST_DUE", pagina: "3" })).toEqual({
      filters: { search: "ana", groupId: "g1", country: "AO", state: "PAST_DUE" },
      page: 3,
    });
    expect(readFilters({ q: "", pais: "US", estado: ["HACKED", "ACTIVE"], pagina: "-1" })).toEqual({ filters: {}, page: 1 });
  });

  it("keeps the filters when changing page", () => {
    const { filters } = readFilters({ q: "ana & rui", pais: "AO" });
    expect(pageHref(filters, 2)).toBe("/alunos?q=ana+%26+rui&pais=AO&pagina=2");
    expect(pageHref({}, 1)).toBe("/alunos");
  });
});
