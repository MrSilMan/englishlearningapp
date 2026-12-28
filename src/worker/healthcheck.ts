import { Redis } from "ioredis";
import { getEnv } from "@/config/env";
import { HEARTBEAT_KEY } from "./queues";

// Exit code 0 means the worker processed a heartbeat recently.
const redis = new Redis(getEnv().REDIS_URL, { maxRetriesPerRequest: 1, connectTimeout: 3_000 });
redis.on("error", () => undefined);

const alive = await redis.exists(HEARTBEAT_KEY).catch(() => 0);
redis.disconnect();
process.exit(alive === 1 ? 0 : 1);
