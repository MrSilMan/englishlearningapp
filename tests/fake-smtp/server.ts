import { createServer } from "node:http";
import { FakeSmtp } from "./fake-smtp";

/** For the browser tests: receives emails on one port and shows them as JSON on the next one. */
const port = Number(process.env.FAKE_SMTP_PORT);
const smtp = new FakeSmtp();
await smtp.listen(port);
createServer((request, response) => {
  const to = new URL(request.url ?? "/", "http://localhost").searchParams.get("to");
  response.writeHead(200, { "Content-Type": "application/json" });
  response.end(JSON.stringify(smtp.emails.filter((email) => email.to === to)));
}).listen(port + 1, "127.0.0.1");
