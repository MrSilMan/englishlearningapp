"use client";

import { startTransition, useActionState, useEffect, useRef, type FormEvent } from "react";
import type { ActionResult } from "@/lib/form-state";

/**
 * Runs a server action from a form and keeps what was typed when the server finds a problem.
 * React clears a form after an action given only through `action`, so this submits it itself.
 */
export function useFormAction<State extends ActionResult>(
  action: (previous: State, formData: FormData) => Promise<State>,
  initialState: Awaited<State>,
) {
  const [state, dispatch, pending] = useActionState(action, initialState);
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (!state.error) return;
    // The first wrong field, or the message at the top when no field is to blame.
    const find = (selector: string) => form.current?.querySelector<HTMLElement>(selector);
    (find('[aria-invalid="true"]') ?? find('[role="alert"]'))?.focus();
  }, [state]);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(() => dispatch(formData));
  }

  return { state, pending, form, dispatch, onSubmit };
}
