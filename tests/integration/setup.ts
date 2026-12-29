import { testEnv } from "../test-database";

Object.assign(process.env, testEnv("test", 1));
