import { globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const area = "src/app/(manager)/**";
const read = (file: string) => readFileSync(file, "utf8");

/** A forgotten check would open the manager area to everyone, so new files are covered automatically. */
describe("every entry point of the manager area checks the login", () => {
  const pages = globSync([`${area}/page.tsx`, `${area}/route.ts`]);
  const actions = globSync(`${area}/actions.ts`).flatMap((file) =>
    read(file)
      .split(/^export async function /m)
      .slice(1)
      .map((code) => [`${file}: ${code.slice(0, code.indexOf("("))}`, code] as const),
  );

  it("finds the files", () => {
    expect(pages.length).toBeGreaterThanOrEqual(11);
    expect(actions.length).toBeGreaterThanOrEqual(7);
  });

  it.each(pages)("%s", (file) => {
    expect(read(file)).toContain("await requireManager()");
  });

  it.each(actions)("%s", (_name, code) => {
    expect(code).toContain("managerAction(");
  });
});
