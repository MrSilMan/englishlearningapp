import Link from "next/link";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { ConfirmAction } from "@/components/form/confirm-action";
import { StatusBadge } from "@/components/status-badge";
import { Shell } from "@/components/student/shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { formatMoney } from "@/lib/money";
import type { requireStudent } from "@/server/auth/student-session";
import { getDb } from "@/server/db/client";
import { getAccount } from "@/server/services/student-account";
import { cancelSubscriptionAction, payOverdueAction, signOutAction } from "./actions";
import { PayOverdue } from "./pay-overdue";

type Student = Awaited<ReturnType<typeof requireStudent>>;
type Subscription = Awaited<ReturnType<typeof getAccount>>["subscriptions"][number];

export async function Account({ student }: { student: Student }) {
  const [{ subscriptions, payments }, t, tMethod, locale, messages] = await Promise.all([
    getAccount(getDb(), student.id),
    getTranslations("account"),
    getTranslations("labels.method"),
    getLocale(),
    getMessages(),
  ]);
  const { account, form, actionErrors } = messages;
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: student.timeZone });

  return (
    <Shell
      locale={locale}
      action={
        <form action={signOutAction}>
          <Button type="submit" variant="ghost">
            {t("signOut")}
          </Button>
        </form>
      }
    >
      <NextIntlClientProvider messages={{ account, form, actionErrors }}>
        <h1 className="text-2xl font-semibold break-words">{t("greeting", { name: student.name })}</h1>

        <h2 className="mt-8 mb-3 text-lg font-semibold">{t("subscriptions")}</h2>
        {subscriptions.length === 0 && <p>{t("noSubscriptions")}</p>}
        <ul className="grid gap-4">
          {subscriptions.map((subscription) => (
            <li key={subscription.id}>
              <SubscriptionCard subscription={subscription} timeZone={student.timeZone} />
            </li>
          ))}
        </ul>

        <h2 className="mt-8 mb-3 text-lg font-semibold">{t("payments")}</h2>
        {payments.length === 0 ? (
          <p>{t("noPayments")}</p>
        ) : (
          <Card className="py-2">
            <CardContent>
              <ul className="divide-y">
                {payments.map((payment) => (
                  <li key={payment.id} className="flex items-start justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="font-medium tabular-nums">{formatMoney(payment.amount, payment.currency, locale)}</p>
                      <p className="text-sm break-words text-muted-foreground">
                        {date.format(payment.date)} · {tMethod(payment.method)} · {payment.planName}
                      </p>
                    </div>
                    <StatusBadge kind="payment" status={payment.status} />
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}
      </NextIntlClientProvider>
    </Shell>
  );
}

async function SubscriptionCard({ subscription, timeZone }: { subscription: Subscription; timeZone: string }) {
  const [t, tInterval, locale] = await Promise.all([
    getTranslations("account"),
    getTranslations("labels.perInterval"),
    getLocale(),
  ]);
  const { id, status, isLive, isConfirming, canRenew, canPayOverdue, canCancel, endsAtPeriodEnd, renewalMode } = subscription;
  const endsAt = new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone }).format(subscription.endsAt);
  const isAutomatic = renewalMode === "AUTOMATIC";
  const hasRunOut = status === "PAST_DUE" || (!isAutomatic && subscription.endsAt <= new Date());
  const dateLabel =
    !isLive ? "endedOn"
    : endsAtPeriodEnd ? "endsOn"
    : status === "PAST_DUE" ? "overdueSince"
    : isAutomatic ? "nextCharge"
    : "nextDue";
  const notes = [
    isConfirming && t("confirming"),
    isLive && endsAtPeriodEnd && t("canceledNote"),
    canRenew && endsAtPeriodEnd && t("canceledRenewNote"),
    status === "PAST_DUE" && !isConfirming && t("overdueNote"),
    canRenew && !endsAtPeriodEnd && !hasRunOut && t("renewNote"),
  ].filter((note) => note !== false);

  return (
    <Card>
      <CardContent className="grid gap-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="font-semibold break-words">{subscription.groupName}</h3>
            <p className="text-sm break-words text-muted-foreground">{subscription.planName}</p>
          </div>
          <StatusBadge kind="subscription" status={status} />
        </div>
        <dl className="grid gap-3 sm:grid-cols-2">
          <div>
            <dt className="text-sm text-muted-foreground">{t("price")}</dt>
            <dd>
              {formatMoney(subscription.amount, subscription.currency, locale)} {tInterval(subscription.interval)}
            </dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">{t(dateLabel)}</dt>
            <dd>{endsAt}</dd>
          </div>
        </dl>
        {notes.map((note) => (
          <p key={note}>{note}</p>
        ))}
        {canRenew && (
          <Button asChild size="lg" className="h-12 text-base">
            <Link href={`/conta/renovar/${id}`}>{t("renew")}</Link>
          </Button>
        )}
        {canPayOverdue && <PayOverdue action={payOverdueAction.bind(null, id)} />}
        {(subscription.whatsappInviteUrl || canCancel) && (
          <div className="flex flex-wrap gap-2">
            {subscription.whatsappInviteUrl && (
              <Button asChild variant="outline">
                <a href={subscription.whatsappInviteUrl}>{t("whatsapp")}</a>
              </Button>
            )}
            {canCancel && (
              <ConfirmAction
                action={cancelSubscriptionAction.bind(null, id)}
                label={t("cancel")}
                title={t("cancelTitle")}
                text={hasRunOut ? t("cancelNowText") : t(isAutomatic ? "cancelAutomaticText" : "cancelText", { date: endsAt })}
                destructive
                dismissLabel={t("keep")}
              />
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
