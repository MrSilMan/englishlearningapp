import { createTranslator } from "next-intl";
import { DEFAULT_LOCALE, isLocale } from "@/config/markets";
import { ACCESS_LINK_MINUTES } from "@/server/services/student-access";
import ptBR from "../../../messages/pt-BR.json";
import ptPT from "../../../messages/pt-PT.json";
import type { EmailMessage } from "./provider";

const MESSAGES = { "pt-PT": ptPT, "pt-BR": ptBR };

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escape = (text: string) => text.replace(/[&<>"']/g, (character) => ESCAPES[character] ?? character);

/** The email with the one-time link to the student's page. The worker writes it, outside Next.js. */
export function accessEmail(student: { name: string; email: string; locale: string }, url: string): EmailMessage {
  const locale = isLocale(student.locale) ? student.locale : DEFAULT_LOCALE;
  const t = createTranslator({ locale, messages: MESSAGES[locale], namespace: "accessEmail" });
  const greeting = t("greeting", { name: student.name });
  const expiry = t("expiry", { minutes: ACCESS_LINK_MINUTES });
  const html = `<!doctype html>
<html lang="${locale}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(t("subject"))}</title></head>
<body style="margin:0;padding:24px;background:#f1f5f9;font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#0f172a">
<div style="max-width:480px;margin:0 auto;padding:24px;background:#ffffff;border-radius:8px">
<p style="margin:0 0 16px;font-weight:bold">NewFluent</p>
<p style="margin:0 0 16px">${escape(greeting)}</p>
<p style="margin:0 0 24px">${escape(t("text"))}</p>
<p style="margin:0 0 24px"><a href="${escape(url)}" style="display:inline-block;padding:12px 20px;background:#1d4ed8;border-radius:6px;color:#ffffff;text-decoration:none">${escape(t("button"))}</a></p>
<p style="margin:0 0 16px">${escape(expiry)}</p>
<p style="margin:0;color:#475569;font-size:14px">${escape(t("ignore"))}</p>
</div>
</body>
</html>`;
  const text = [greeting, t("text"), url, expiry, t("ignore")].join("\n\n");
  return { to: student.email, subject: t("subject"), text, html };
}
