/** Every problem a field can have. Each one has a translation under "fieldErrors". */
export const FIELD_ERRORS = [
  "required",
  "tooLong",
  "invalid",
  "email",
  "phone",
  "phoneTaken",
  "angolanPhone",
  "capacity",
  "whatsappUrl",
  "time",
  "timeOrder",
  "amount",
  "amountTooLarge",
  "priceRequired",
  "intervalLocked",
  "date",
  "datePast",
  "currencyMismatch",
  "planPriceMissing",
  "groupUnavailable",
  "groupFull",
  "planUnavailable",
] as const;
export type FieldError = (typeof FIELD_ERRORS)[number];

/** Problems with the whole action. Each one has a translation under "actionErrors". */
export type ActionError =
  | "checkFields"
  | "unexpected"
  | "notFound"
  | "groupHasMembers"
  | "automaticRenewal"
  | "studentNotActive"
  | "studentNotInactive"
  | "linkClosed"
  | "linkPaid"
  | "rateLimited"
  | "priceUnavailable"
  | "methodUnavailable"
  | "nothingToPay"
  | "planPriceMissing"
  | "groupUnavailable"
  | "groupFull"
  | "planUnavailable"
  | "cannotContinue";

export type ActionResult = { error?: ActionError };

export type FormState = ActionResult & {
  /** Keyed by field name, for example "name" or "schedule.0.end". */
  fields?: Record<string, FieldError>;
};
