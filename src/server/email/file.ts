import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { EmailProvider } from "./provider";

/** Development only: saves each email as a page to open in the browser, and sends nothing. */
export function createFileProvider(folder: string): EmailProvider {
  return {
    async send({ to, subject, text, html }) {
      await mkdir(folder, { recursive: true });
      const name = `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`;
      await writeFile(join(folder, `${name}.html`), html);
      await writeFile(join(folder, `${name}.txt`), `Para: ${to}\nAssunto: ${subject}\n\n${text}\n`);
    },
  };
}
