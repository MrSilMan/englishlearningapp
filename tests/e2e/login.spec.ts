import { expect, test, type Page } from "@playwright/test";
import { manager } from "./manager";

async function login(page: Page, password: string) {
  await page.goto("/entrar");
  await page.getByLabel("Email").fill(manager.SEED_MANAGER_EMAIL);
  await page.getByLabel("Palavra-passe").fill(password);
  await page.getByRole("button", { name: "Entrar" }).click();
}

test("visitors are sent to the login page", async ({ page }) => {
  await page.goto("/painel");
  await expect(page).toHaveURL(/\/entrar$/);
});

test("a wrong password shows an error and keeps the email", async ({ page }) => {
  await login(page, "wrong password");
  await expect(page.getByText("Email ou palavra-passe incorretos.")).toBeVisible();
  await expect(page.getByLabel("Email")).toHaveValue(manager.SEED_MANAGER_EMAIL);
  await expect(page).toHaveURL(/\/entrar$/);
});

test("the manager signs in, sees the dashboard and signs out", async ({ page, context }) => {
  await login(page, manager.SEED_MANAGER_PASSWORD);
  await expect(page).toHaveURL(/\/painel$/);
  await expect(page.getByRole("heading", { name: "Olá, Nilton" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "pt-PT");

  const session = (await context.cookies()).find((cookie) => cookie.name.includes("session_token"));
  expect(session).toMatchObject({ httpOnly: true, sameSite: "Lax" });

  await page.getByRole("button", { name: "Sair" }).click();
  await expect(page).toHaveURL(/\/entrar$/);

  // The old cookie must not work again after signing out.
  await context.addCookies([session!]);
  await page.goto("/painel");
  await expect(page).toHaveURL(/\/entrar$/);
});

test("there is no public auth endpoint", async ({ request }) => {
  const response = await request.post("/api/auth/sign-up/email", {
    data: { name: "X", email: "x@example.com", password: "a long password" },
  });
  expect(response.status()).toBe(404);
});

test("Brazilian visitors see Brazilian Portuguese", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "locale", value: "pt-BR", url: baseURL! }]);
  await page.goto("/entrar");
  await expect(page.locator("html")).toHaveAttribute("lang", "pt-BR");
  await expect(page.getByLabel("Senha")).toBeVisible();
});
