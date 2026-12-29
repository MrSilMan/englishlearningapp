import { getDb } from "@/server/db/client";
import { getPool } from "@/server/db/pool";
import { seedDemoData, seedManager, seedManagerSchema } from "@/server/services/seed";

const flags = new Set(process.argv.slice(2));
const print = (text: string) => process.stdout.write(`${text}\n`);

async function main() {
  const manager = seedManagerSchema.safeParse(process.env);
  if (!manager.success) {
    const problems = manager.error.issues.map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`);
    throw new Error(`Set these variables before seeding:\n${problems.join("\n")}`);
  }
  if (flags.has("--demo") && process.env.NODE_ENV === "production") {
    throw new Error("Demo data cannot be added in production.");
  }

  print(`Manager: ${await seedManager(getDb(), manager.data, { resetPassword: flags.has("--reset-password") })}`);
  if (flags.has("--demo")) print(`Demo data: ${await seedDemoData(getDb())}`);
}

main()
  .catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  })
  .finally(() => getPool().end());
