import { z } from "zod";
import { FIELD_ERRORS, type FieldError, type FormState } from "./form-state";

/** Zod messages are translation keys, so the server never sends text in a fixed language. */
export const fieldError = (key: FieldError): FieldError => key;

export const idSchema = z.string().min(1).max(64);

export const requiredText = (max: number) =>
  z.string().trim().min(1, fieldError("required")).max(max, fieldError("tooLong"));

/** Empty text becomes null. */
export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, fieldError("tooLong"))
    .transform((text) => text || null);

/** Lower case, so the same address always finds the same student. */
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, fieldError("required"))
  .pipe(z.email(fieldError("email")).max(254, fieldError("tooLong")));

function isFieldError(message: string): message is FieldError {
  return FIELD_ERRORS.some((key) => key === message);
}

/** Keeps the first problem of each field. */
export function toFormState(error: Pick<z.ZodError, "issues">): FormState {
  const fields: Record<string, FieldError> = {};
  for (const issue of error.issues) {
    const name = issue.path.join(".");
    fields[name] ??= isFieldError(issue.message) ? issue.message : "invalid";
  }
  return { error: "checkFields", fields };
}

/** Reads one text field. A missing field or an uploaded file counts as empty. */
export function text(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}
