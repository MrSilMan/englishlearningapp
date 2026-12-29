import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import type { LinkStatus, PaymentStatus, SubscriptionStatus } from "@/generated/prisma/enums";
import type { StudentState } from "@/lib/student-state";

type StatusBadgeProps =
  | { kind: "student"; status: StudentState }
  | { kind: "subscription"; status: SubscriptionStatus }
  | { kind: "payment"; status: PaymentStatus }
  | { kind: "link"; status: LinkStatus }
  | { kind: "plan"; status: "ACTIVE" | "INACTIVE" };

const GOOD = "bg-emerald-100 text-emerald-900";
const WAITING = "bg-amber-100 text-amber-900";
const BAD = "bg-red-100 text-red-900";
const NEUTRAL = "bg-slate-200 text-slate-800";

const COLOURS: Record<StatusBadgeProps["status"], string> = {
  ACTIVE: GOOD,
  SUCCEEDED: GOOD,
  PAID: GOOD,
  OPENED: "bg-sky-100 text-sky-900",
  PENDING: WAITING,
  PROCESSING: WAITING,
  PAST_DUE: BAD,
  FAILED: BAD,
  EXPIRED: NEUTRAL,
  CANCELED: NEUTRAL,
  REVOKED: NEUTRAL,
  REFUNDED: NEUTRAL,
  INACTIVE: NEUTRAL,
  ANONYMISED: NEUTRAL,
};

export function StatusBadge(props: StatusBadgeProps) {
  const t = useTranslations("status");
  const label = (() => {
    switch (props.kind) {
      case "student":
        return t(`student.${props.status}`);
      case "subscription":
        return t(`subscription.${props.status}`);
      case "payment":
        return t(`payment.${props.status}`);
      case "link":
        return t(`link.${props.status}`);
      case "plan":
        return t(`plan.${props.status}`);
    }
  })();
  return <Badge className={COLOURS[props.status]}>{label}</Badge>;
}
