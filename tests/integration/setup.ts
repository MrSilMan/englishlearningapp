import { integrationEnv } from "../test-database";

Object.assign(process.env, integrationEnv(Number(process.env.VITEST_POOL_ID)), { MULTICAIXA_PROVIDER: "mock" });
