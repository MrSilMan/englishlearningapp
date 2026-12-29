import { expect, test, type Page } from "@playwright/test";
import { expectAccessible } from "./accessible";
import { addGroupWithStudents, addLink, addSubscriber, linkFromEmail } from "./data";
import { MANAGER_SESSION } from "./manager";

/** The mock answers after a few seconds. The last digit of the number that pays chooses the answer. */
const angolanPhone = (lastDigit: number) => `+244 92${Math.random().toString().slice(2, 8)}${lastDigit}`;
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });
const pay = (page: Page) => page.getByRole("button", { name: "Continuar para o pagamento" }).click();

test("an Angolan student approves the payment in the app and appears as active in the group", async ({ page, browser }) => {
  const invite = "https://chat.whatsapp.com/angola";
  const { groupId } = await addGroupWithStudents([], { whatsapp: invite });
  await page.goto(await addLink(groupId));
  await page.getByLabel("País").selectOption("AO");
  await expect(page.getByRole("radio", { name: "Multicaixa Express" })).toBeChecked();
  await expect(page.getByText("Recebe um pedido na aplicação Multicaixa Express")).toBeVisible();
  await expectAccessible(page);

  // The contact phone is Portuguese, so another number has to pay.
  await page.getByLabel("Nome completo").fill("Domingos Neto");
  await page.getByLabel("Telefone").fill(`+351 91${Math.random().toString().slice(2, 9)}`);
  await expect(page.getByLabel("País")).toHaveValue("AO");
  await page.getByLabel("Email").fill("domingos@example.com");
  await pay(page);
  await expect(page.getByLabel("Número do Multicaixa Express")).toBeFocused();
  await expect(page.getByText("Introduza o número angolano registado no Multicaixa Express")).toBeVisible();
  await page.getByLabel("Número do Multicaixa Express").fill(angolanPhone(5));
  await pay(page);

  await expect(heading(page, "Aprove o pagamento no telemóvel")).toBeVisible();
  await expect(page.getByText(/aprove o pagamento de 20\s000,00\sKz até às \d\d:\d\d/)).toBeVisible();
  await expectAccessible(page);
  await expect(heading(page, "Inscrição confirmada")).toBeVisible();
  await expect(page.getByRole("link", { name: "Entrar no grupo do WhatsApp" })).toHaveAttribute("href", invite);

  const context = await browser.newContext({ storageState: MANAGER_SESSION, baseURL: "http://localhost:3106" });
  const manager = await context.newPage();
  await manager.goto(`/grupos/${groupId}`);
  await manager.getByRole("link", { name: "Domingos Neto" }).click();
  await expect(manager.getByText("Ativo", { exact: true })).toBeVisible();
  await expect(manager.getByText("Manual").filter({ visible: true }).first()).toBeVisible();
  await context.close();
});

test("a refused or forgotten request can be tried again, also by card", async ({ page }) => {
  const { groupId } = await addGroupWithStudents([]);
  await page.goto(await addLink(groupId));
  await page.getByLabel("Nome completo").fill("Luísa Paulo");
  await page.getByLabel("Telefone").fill(angolanPhone(1));
  await expect(page.getByLabel("País")).toHaveValue("AO");
  await page.getByLabel("Email").fill("luisa@example.com");
  await pay(page);
  await expect(heading(page, "O pagamento foi recusado")).toBeVisible();
  await expectAccessible(page);

  await page.getByRole("link", { name: "Tentar novamente" }).click();
  await expect(page.getByLabel("Email")).toHaveValue("luisa@example.com");
  await page.getByLabel("Número do Multicaixa Express").fill(angolanPhone(2));
  await pay(page);
  await expect(heading(page, "O tempo para pagar terminou")).toBeVisible();

  await page.getByRole("link", { name: "Tentar novamente" }).click();
  await page.getByRole("radio", { name: "Cartão" }).check();
  await expect(page.getByLabel("Número do Multicaixa Express")).toBeHidden();
  await pay(page);
  await expect(heading(page, "Stripe de teste")).toBeVisible();
  await expect(page.getByText("20000 AOA")).toBeVisible();
  await page.getByRole("button", { name: "Pagar" }).click();
  await expect(heading(page, "Inscrição confirmada")).toBeVisible();
});

test("an Angolan student renews in the app from their own page", async ({ page }) => {
  const { email, name, groupName } = await addSubscriber("Teresa", { country: "AO", daysLeft: -5, status: "PAST_DUE" });
  await page.goto("/conta");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Enviar link" }).click();
  await expect(heading(page, "Veja o seu email")).toBeVisible();
  // The worker writes the address of the production app, which shares the database with this one.
  await page.goto(new URL(await linkFromEmail(email)).pathname);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(heading(page, `Olá, ${name}`)).toBeVisible();
  await expect(page.getByText("Em atraso", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "Renovar" }).click();
  await expect(page.getByText("Recebe um pedido na aplicação Multicaixa Express")).toBeVisible();
  await expectAccessible(page);
  await page.getByLabel("Número do Multicaixa Express").fill("+351 912 345 678");
  await pay(page);
  await expect(page.getByLabel("Número do Multicaixa Express")).toBeFocused();
  await page.getByLabel("Número do Multicaixa Express").fill(angolanPhone(5));
  await pay(page);
  await expect(heading(page, "Aprove o pagamento no telemóvel")).toBeVisible();
  await expect(heading(page, "Renovação confirmada")).toBeVisible();
  await expect(page.getByText(`Continua no grupo ${groupName}.`)).toBeVisible();

  await page.getByRole("link", { name: "Abrir a minha página" }).click();
  await expect(page.getByText("Ativa", { exact: true })).toBeVisible();
  await expect(page.getByText("Próximo vencimento")).toBeVisible();
  await expect(page.getByText(/20\s000,00\sKz$/)).toBeVisible();
});
