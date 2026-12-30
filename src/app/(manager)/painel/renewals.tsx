import Link from "next/link";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { formatMoney } from "@/lib/money";
import type { listRenewals } from "@/server/services/renewals";
import { sendRenewalAction } from "./actions";
import { SendRenewal } from "./send-renewal";

type RenewalsProps = { renewals: Awaited<ReturnType<typeof listRenewals>>; timeZone: string };

/** Students who pay each period and whose next payment is due soon, or already late. */
export async function Renewals({ renewals, timeZone }: RenewalsProps) {
  if (renewals.length === 0) return null;
  const [t, format, locale] = await Promise.all([getTranslations("renewals"), getFormatter(), getLocale()]);
  const now = new Date();

  return (
    <Card id="renovacoes" className="mt-6 scroll-mt-4">
      <CardHeader>
        <h2 className="font-semibold">{t("title", { count: renewals.length })}</h2>
        <p className="text-sm text-muted-foreground">{t("text")}</p>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {renewals.map(({ id, state, isOverdue, dueAt, student, groupName, amount, currency }) => (
            <li key={id} className="grid gap-3 py-4 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="break-words">
                    <Link href={`/alunos/${student.id}`} className="font-medium underline-offset-4 hover:underline">
                      {student.name}
                    </Link>{" "}
                    · {groupName}
                  </p>
                  <p className="text-sm">
                    {formatMoney(amount, currency, locale)} ·{" "}
                    {t(dueAt <= now ? "overdueSince" : "due", {
                      date: format.dateTime(dueAt, { dateStyle: "medium", timeZone }),
                    })}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {isOverdue && <Badge variant="destructive">{t("overdue")}</Badge>}
                  <Badge variant="secondary">{t(`state.${state}`)}</Badge>
                </div>
              </div>
              {state !== "processing" && (
                <SendRenewal action={sendRenewalAction.bind(null, id)} studentName={student.name} replaces={state !== "toSend"} />
              )}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
