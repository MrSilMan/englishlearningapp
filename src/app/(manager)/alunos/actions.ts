"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionResult, FormState } from "@/lib/form-state";
import { idSchema, text, toFormState } from "@/lib/validation";
import { managerAction } from "@/server/actions/manager-action";
import { getProviders } from "@/server/payments/registry";
import { closeCheckouts } from "@/server/services/checkout";
import { anonymiseStudent } from "@/server/services/student-privacy";
import { deactivateStudent, studentSchema, updateStudent } from "@/server/services/students";

export async function updateStudentAction(id: string, _previous: FormState, formData: FormData): Promise<FormState> {
  const result = await managerAction("student.update", async ({ db, managerId }) => {
    const parsed = studentSchema.safeParse({
      name: text(formData, "name"),
      country: text(formData, "country"),
      phone: text(formData, "phone"),
      email: text(formData, "email"),
    });
    if (!parsed.success) return toFormState(parsed.error);
    const studentId = idSchema.parse(id);
    const updated = await updateStudent(db, managerId, studentId, parsed.data);
    if (updated === "phoneTaken") {
      return { error: "checkFields" as const, fields: { phone: "phoneTaken" as const } };
    }
    return updated === "ok" ? { id: studentId } : { error: updated };
  });
  if (!("id" in result)) return result;
  refresh();
  redirect(`/alunos/${result.id}`);
}

export async function deactivateStudentAction(id: string): Promise<ActionResult> {
  return managerAction("student.deactivate", async ({ db, managerId }) => {
    const studentId = idSchema.parse(id);
    const providers = getProviders();
    const result = await deactivateStudent(db, providers, managerId, studentId);
    if (result !== "ok") return { error: result };
    await closeCheckouts(db, providers, { subscription: { studentId } });
    refresh();
    return {};
  });
}

export async function anonymiseStudentAction(id: string): Promise<ActionResult> {
  return managerAction("student.anonymise", async ({ db, managerId }) => {
    const result = await anonymiseStudent(db, managerId, idSchema.parse(id));
    if (result !== "ok") return { error: result };
    refresh();
    return {};
  });
}
