import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { getPool } from "./pool";

const globalForDb = globalThis as typeof globalThis & { prismaClient?: PrismaClient };

/** Created on first use, so `next build` does not need a database. */
export function getDb(): PrismaClient {
  globalForDb.prismaClient ??= new PrismaClient({ adapter: new PrismaPg(getPool()) });
  return globalForDb.prismaClient;
}

export type Db = PrismaClient;
/** Accepts the client or an open transaction. */
export type DbOrTx = Omit<PrismaClient, "$connect" | "$disconnect" | "$on" | "$transaction" | "$extends">;
