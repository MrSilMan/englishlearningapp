import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import * as Sentry from "@sentry/node";
import { expect, it } from "vitest";
import { sharedSentryOptions } from "@/lib/sentry-options";

it("sends errors to Sentry without personal data or tokens", async () => {
  // Created at runtime: Sentry attaches nearby source lines, so a literal would match itself.
  const secret = randomUUID();
  const phone = "+" + String(244_923_456_789);
  const email = ["ana", "example.com"].join("@");
  const bodies: string[] = [];
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    bodies.push(Buffer.concat(chunks).toString());
    response.end("{}");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  try {
    Sentry.init({
      ...sharedSentryOptions,
      dsn: `http://publickey@127.0.0.1:${port}/1`,
      release: "test-release",
    });
    Sentry.addBreadcrumb({ message: `opened /join/${secret}`, data: { email } });
    Sentry.captureException(new Error(`Charge failed for ${phone}`), {
      user: { email },
      extra: { accessToken: secret, studentId: "student_1" },
    });
    await Sentry.flush(3_000);
  } finally {
    await Sentry.close(1_000);
    server.close();
  }

  const sent = bodies.join("\n");
  expect(sent).toContain("Charge failed for");
  expect(sent).toContain("test-release");
  expect(sent).toContain("student_1");
  expect(sent).not.toContain(secret);
  expect(sent).not.toContain(phone);
  expect(sent).not.toContain(email);
});
