import { createServer, type Socket } from "node:net";

export type ReceivedEmail = { to: string; subject: string; text: string; html: string };

/** A mail server that keeps every email in memory and sends none. Only for tests. */
export class FakeSmtp {
  readonly emails: ReceivedEmail[] = [];
  /** The next email is refused, as if the server were busy. */
  refuseNext = false;
  private readonly sockets = new Set<Socket>();
  private readonly server = createServer((socket) => this.talk(socket));

  listen(port: number): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server.once("error", reject).listen(port, "127.0.0.1", resolve);
    });
  }

  close(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    return new Promise((resolve) => this.server.close(() => resolve()));
  }

  private talk(socket: Socket) {
    this.sockets.add(socket);
    socket.on("close", () => this.sockets.delete(socket)).on("error", () => socket.destroy());
    const answer = (line: string) => socket.write(`${line}\r\n`);
    let buffer = "";
    let to = "";
    let isReadingData = false;
    answer("220 fake ESMTP");
    socket.setEncoding("utf8").on("data", (chunk: string) => {
      buffer += chunk;
      for (;;) {
        const end = isReadingData ? "\r\n.\r\n" : "\r\n";
        const position = buffer.indexOf(end);
        if (position < 0) return;
        const part = buffer.slice(0, position);
        buffer = buffer.slice(position + end.length);
        if (isReadingData) {
          isReadingData = false;
          this.emails.push({ to, ...readEmail(part) });
          answer("250 saved");
          continue;
        }
        const command = part.slice(0, 4).toUpperCase();
        if (command === "RCPT") to = /<(.+)>/.exec(part)?.[1] ?? "";
        if (command === "DATA") {
          isReadingData = true;
          answer("354 go on");
        } else if (command === "QUIT") {
          answer("221 bye");
          socket.end();
        } else if (command === "MAIL" && this.refuseNext) {
          this.refuseNext = false;
          answer("451 busy");
        } else {
          answer("250 ok");
        }
      }
    });
  }
}

/** Reads the two versions of an email with a plain text and an HTML part. */
function readEmail(raw: string) {
  const [headers = "", body = ""] = split(raw);
  const boundary = /boundary="(.+?)"/.exec(headers)?.[1];
  if (!boundary) throw new Error("Expected an email with two versions");
  const parts = body.split(`--${boundary}`).map((part) => split(part.replace(/^\r\n/, "")));
  const content = (type: string) => {
    const [partHeaders = "", text = ""] = parts.find(([part]) => part?.includes(type)) ?? [];
    return decode(text, /Content-Transfer-Encoding: (\S+)/i.exec(partHeaders)?.[1] ?? "7bit").trim();
  };
  const subject = /^Subject: (.*(?:\r\n[ \t].*)*)/m.exec(headers)?.[1] ?? "";
  return { subject: decodeHeader(subject), text: content("text/plain"), html: content("text/html") };
}

function split(text: string): [string, string] {
  const position = text.indexOf("\r\n\r\n");
  return [text.slice(0, position), text.slice(position + 4)];
}

function decode(text: string, encoding: string): string {
  if (encoding === "base64") return Buffer.from(text, "base64").toString();
  if (encoding !== "quoted-printable") return text;
  const bytes = text.replace(/=\r\n/g, "").replace(/=([0-9A-F]{2})/g, (_match, code: string) => String.fromCharCode(parseInt(code, 16)));
  return Buffer.from(bytes, "latin1").toString();
}

const decodeHeader = (text: string) =>
  text.replace(/\r\n[ \t]/g, " ").replace(/=\?UTF-8\?([QB])\?(.*?)\?=\s?/gi, (_match, kind: string, value: string) =>
    decode(value.replace(/_/g, "=20"), kind.toUpperCase() === "B" ? "base64" : "quoted-printable"),
  );

/** The first address in an email that opens a page of the app. */
export const linkIn = ({ text }: ReceivedEmail): string => {
  const link = /https?:\/\/\S+/.exec(text)?.[0];
  if (!link) throw new Error("No link in this email");
  return link;
};
