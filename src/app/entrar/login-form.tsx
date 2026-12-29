"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { loginAction, type LoginState } from "./actions";

const initialState: LoginState = { email: "" };

export function LoginForm() {
  const t = useTranslations("login");
  const [state, action, pending] = useActionState(loginAction, initialState);
  const { error } = state;

  return (
    <form action={action} className="grid gap-5">
      {error && (
        <Alert variant="destructive">
          <AlertTitle className="line-clamp-none">
            {error.key === "rateLimited" ? t("rateLimited", { minutes: error.minutes }) : t(error.key)}
          </AlertTitle>
        </Alert>
      )}
      <div className="grid gap-2">
        <Label htmlFor="email">{t("email")}</Label>
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="username"
          defaultValue={state.email}
          aria-invalid={error?.key === "invalid"}
          className="h-11"
          required
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="password">{t("password")}</Label>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          aria-invalid={error?.key === "invalid"}
          className="h-11"
          required
        />
      </div>
      <Button type="submit" size="lg" className="h-11" disabled={pending}>
        {pending ? t("submitting") : t("submit")}
      </Button>
    </form>
  );
}
