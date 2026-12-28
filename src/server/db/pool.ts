import { Pool } from "pg";
import { getEnv } from "@/config/env";
import { logger } from "@/server/logging/logger";

// Kept on globalThis so hot reload does not open a new pool each time.
const globalForPool = globalThis as typeof globalThis & { pgPool?: Pool };

export function getPool(): Pool {
  if (!globalForPool.pgPool) {
    const pool = new Pool({ connectionString: getEnv().DATABASE_URL, max: 10, connectionTimeoutMillis: 3_000 });
    // Without a listener, a dropped idle connection would crash the process.
    pool.on("error", (error) => logger.error("PostgreSQL pool error", { error }));
    globalForPool.pgPool = pool;
  }
  return globalForPool.pgPool;
}
