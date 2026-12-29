import { createTransport } from "nodemailer";
import type { EmailProvider } from "./provider";

const TIMEOUT_MS = 15_000;

/** Works with any email service: all of them accept SMTP. */
export function createSmtpProvider({ url, from }: { url: string; from: string }): EmailProvider {
  const isLocal = ["localhost", "127.0.0.1"].includes(new URL(url).hostname);
  const transport = createTransport({
    url,
    // These emails contain sign-in links, so they never travel unencrypted.
    requireTLS: !isLocal,
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
  });
  return {
    async send(message) {
      await transport.sendMail({ from, ...message });
    },
  };
}
