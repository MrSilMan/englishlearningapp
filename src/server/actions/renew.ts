import "server-only";
import type { Locale } from "@/config/markets";
import type { FormState } from "@/lib/form-state";
import { text, toFormState } from "@/lib/validation";
import { getDb } from "@/server/db/client";
import { getProviders } from "@/server/payments/registry";
import { allowPaymentRequest } from "@/server/rate-limit/join";
import { paymentChoiceSchema, startCheckout } from "@/server/services/checkout";

type RenewalRequest = {
  linkId: string;
  student: { id: string; phone: string | null };
  /** Null when the visitor only has the link, so the payment page shows nothing about the student. */
  email: string | null;
  locale: Locale;
  statusUrl: (reference: string) => string;
  cancelUrl: string;
};

/** Opens the checkout of a renewal. The caller has already checked who is asking. */
export async function startRenewal(request: RenewalRequest, formData: FormData): Promise<FormState & { checkoutUrl?: string }> {
  const { student, ...rest } = request;
  const choice = paymentChoiceSchema(student.phone).safeParse({
    method: text(formData, "method"),
    payerPhone: text(formData, "payerPhone"),
  });
  if (!choice.success) return toFormState(choice.error);
  if (choice.data.payerPhone && !(await allowPaymentRequest(choice.data.payerPhone))) return { error: "rateLimited" };

  const checkout = await startCheckout(getDb(), getProviders(), { ...rest, ...choice.data, studentId: student.id, country: null });
  if (checkout.ok) return { checkoutUrl: checkout.url };
  return { error: checkout.error === "noMethod" ? "methodUnavailable" : checkout.error };
}
