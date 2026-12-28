import { existsSync } from "node:fs";

// Local runs read .env. CI sets the variables itself.
if (existsSync(".env")) process.loadEnvFile(".env");
