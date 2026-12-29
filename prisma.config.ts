import { existsSync } from "node:fs";
import { defineConfig } from "prisma/config";

if (existsSync(".env") && !process.env.DATABASE_URL) process.loadEnvFile(".env");

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  // `prisma generate` also runs where no database is configured, such as image builds.
  datasource: { url: process.env.DATABASE_URL ?? "" },
});
