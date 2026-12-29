import { recreateDatabase, testEnv } from "../test-database";

export default async function setup() {
  await recreateDatabase(testEnv("test", 1).DATABASE_URL!);
}
