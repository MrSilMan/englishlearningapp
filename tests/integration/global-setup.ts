import type { TestProject } from "vitest/node";
import { createIntegrationDatabases } from "../test-database";

export default function setup(project: TestProject) {
  return createIntegrationDatabases(project.config.maxWorkers);
}
