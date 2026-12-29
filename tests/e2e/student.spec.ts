import { expect, test, type Page } from "@playwright/test";
import { expectAccessible } from "./accessible";
import { addRenewalLink, addSubscriber, linkFromEmail } from "./data";
import { MANAGER_SESSION } from "./manager";

const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });

/** Pages start in the Portuguese of Portugal. After signing in, each student sees their own. */
async function signIn(page: Page, email: string) {
  await page.goto("/conta");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Enviar link" }).click();
  await expect(heading(page, "Veja o seu email")).toBeFocused();
  const link = await linkFromEmail(email);
  await page.goto(link);
  await page.getByRole("button", { name: "Entrar" }).click();
  return link;
}

test("a student signs in with a one-time link, sees the subscription and cancels it", async ({ page, browser }) => {
  const invite = "https://chat.whatsapp.com/aluno";
  const { email, name, groupName } = await addSubscriber("Bianca", { daysLeft: 12, whatsapp: invite });
  await page.goto("/");
  await page.getByRole("link", { name: "Já é aluno? Abra a sua página" }).click();
  await expect(heading(page, "Página do aluno")).toBeVisible();
  await expectAccessible(page);
  await page.getByLabel("Email").fill("errado");
  await page.getByRole("button", { name: "Enviar link" }).click();
  await expect(page.getByLabel("Email")).toBeFocused();
  await expect(page.getByText("Introduza um email válido")).toBeVisible();

  const link = await signIn(page, email);
  await expect(heading(page, `Olá, ${name}`)).toBeVisible();
  await expect(page).toHaveURL("/conta");
  // Brazilian Portuguese, from the student's country.
  await expect(page.getByRole("heading", { name: "Assinaturas" })).toBeVisible();
  await expect(page.getByRole("heading", { name: groupName })).toBeVisible();
  await expect(page.getByText(/R\$\s120,00 por mês/)).toBeVisible();
  await expect(page.getByText("Próximo vencimento")).toBeVisible();
  await expect(page.getByRole("link", { name: "Abrir o grupo do WhatsApp" })).toHaveAttribute("href", invite);
  // Too early to renew.
  await expect(page.getByRole("link", { name: "Renovar" })).toBeHidden();
  await expectAccessible(page);

  // Someone who finds the email later cannot use its link.
  const other = await browser.newContext({ baseURL: "http://localhost:3106" });
  const stranger = await other.newPage();
  await stranger.goto(link);
  await expect(heading(stranger, "Este link já não funciona")).toBeVisible();
  await stranger.goto("/conta/pagamento?sessao=x");
  await expect(heading(stranger, "Página do aluno")).toBeVisible();
  await other.close();

  await page.getByRole("button", { name: "Cancelar assinatura" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByText("O que já pagou não é reembolsado.")).toBeVisible();
  await expectAccessible(page);
  await dialog.getByRole("button", { name: "Manter assinatura" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Você cancelou esta assinatura.")).toBeHidden();
  await page.getByRole("button", { name: "Cancelar assinatura" }).click();
  await dialog.getByRole("button", { name: "Cancelar assinatura" }).click();
  await expect(page.getByText("Você cancelou esta assinatura.")).toBeVisible();
  await expect(page.getByText("Termina em")).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancelar assinatura" })).toBeHidden();

  await page.getByRole("button", { name: "Sair" }).click();
  await expect(heading(page, "Página do aluno")).toBeVisible();
  await page.reload();
  await expect(heading(page, "Página do aluno")).toBeVisible();
});

test("the answer is the same for an address that no student has", async ({ page }) => {
  await page.goto("/conta");
  await page.getByLabel("Email").fill("ninguem@example.com");
  await page.getByRole("button", { name: "Enviar link" }).click();
  await expect(heading(page, "Veja o seu email")).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Usar outro email" }).click();
  await expect(page.getByLabel("Email")).toHaveValue("");
});

test("the manager sends a renewal from the dashboard, and the student pays it with Pix", async ({ page, browser }) => {
  const { name, groupName, subscriptionId } = await addSubscriber("Caio", { daysLeft: 3 });
  await addRenewalLink(subscriptionId);
  const context = await browser.newContext({ storageState: MANAGER_SESSION, baseURL: "http://localhost:3106" });
  const manager = await context.newPage();
  await manager.goto("/painel");
  const row = manager.getByRole("listitem").filter({ hasText: name });
  await expect(row.getByText("Por enviar")).toBeVisible();
  await row.getByRole("button", { name: `Criar link: ${name}` }).click();
  await expect(row.getByText("Link criado")).toBeVisible();
  const address = await row.getByLabel("Link pessoal").inputValue();
  const message = new URL((await row.getByRole("link", { name: "Enviar pelo WhatsApp" }).getAttribute("href"))!).searchParams.get("text");
  expect(message).toContain(`Olá, ${name}! A sua assinatura do grupo ${groupName}`);
  expect(message).toContain(address);
  await expectAccessible(manager);

  await page.goto(address);
  await expect(heading(page, "Renovar a assinatura")).toBeVisible();
  await expect(page.getByText(groupName)).toBeVisible();
  // The link can be forwarded, so the page does not say whose it is.
  await expect(page.getByText(name)).toBeHidden();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Continuar para o pagamento" }).click();
  await expect(heading(page, "Stripe de teste")).toBeVisible();
  await expect(page.getByText("120 BRL")).toBeVisible();
  await page.getByRole("button", { name: "Pagar" }).click();
  await expect(heading(page, "Renovação confirmada")).toBeVisible();
  await expectAccessible(page);
  await page.goto(address);
  await expect(heading(page, "Esta renovação já está paga")).toBeVisible();

  await manager.reload();
  await expect(manager.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(row).toBeHidden();
  await context.close();
});

test("a replaced renewal link explains what happened", async ({ page }) => {
  await page.goto(`/renovar/${"x".repeat(43)}`);
  await expect(heading(page, "Este link já não é válido")).toBeVisible();
  await expect(page.getByText("Pode ter sido substituído por outro mais recente.")).toBeVisible();
});
