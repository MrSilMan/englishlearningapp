import { expect, test, type Browser, type Page } from "@playwright/test";
import { expectAccessible } from "./accessible";
import { addGroupWithStudents, fillGroup, setLink } from "./data";
import { MANAGER_SESSION } from "./manager";

test.use({ storageState: MANAGER_SESSION });

const heading = (page: Page, name: string | RegExp) => page.getByRole("heading", { level: 1, name });
const portuguesePhone = () => `91${Math.random().toString().slice(2, 9)}`;

/** A student's browser: no manager login and no saved language. */
async function openAsStudent(browser: Browser, url: string) {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.goto(url);
  return page;
}

async function createLink(page: Page, options: { groupId: string; name?: string; phone?: string; euros?: string }) {
  await page.goto(`/links/novo?grupo=${options.groupId}`);
  await expect(page.getByLabel("Grupo")).toHaveValue(options.groupId);
  await page.getByLabel("Plano").selectOption({ label: "Plano mensal (Mensal)" });
  if (options.name) await page.getByLabel("Nome").fill(options.name);
  if (options.phone) await page.getByLabel("Telefone").fill(options.phone);
  if (options.euros) {
    await expect(page.getByLabel("Moeda")).toHaveValue("");
    await page.getByLabel("País").selectOption("AO");
    await expect(page.getByLabel("Moeda")).toHaveValue("AOA");
    await page.getByLabel("País").selectOption("");
    await page.getByLabel("Valor").fill(options.euros);
    await page.getByLabel("Moeda").selectOption("EUR");
  }
  await page.getByRole("button", { name: "Criar link" }).click();
  await expect(page.getByRole("heading", { name: "Link criado" })).toBeFocused();
  const url = await page.getByLabel("Link pessoal").inputValue();
  const id = (await page.getByRole("link", { name: "Ver detalhes" }).getAttribute("href"))!.split("/").at(-1)!;
  return { url, id };
}

test("the manager sends a link, the student pays and appears as active in the group", async ({ page, browser, context }) => {
  const invite = "https://chat.whatsapp.com/turma";
  const { groupId, groupName } = await addGroupWithStudents([], { whatsapp: invite });
  const phone = portuguesePhone();
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(`/grupos/${groupId}`);
  await page.getByRole("link", { name: "Novo link" }).click();
  await expect(heading(page, "Novo link")).toBeVisible();
  const { url, id } = await createLink(page, { groupId, name: "Marta Reis", phone: `+351 ${phone}` });
  expect(url).toMatch(/\/join\/[\w-]{43}$/);

  await page.getByRole("button", { name: "Copiar link" }).click();
  await expect(page.getByText("Link copiado.")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url);
  const whatsapp = new URL((await page.getByRole("link", { name: "Enviar pelo WhatsApp" }).getAttribute("href"))!);
  expect(whatsapp.pathname).toBe(`/351${phone}`);
  expect(whatsapp.searchParams.get("text")).toContain(`Olá, Marta Reis! Aqui está o seu link para se inscrever no grupo ${groupName}`);
  expect(whatsapp.searchParams.get("text")).toContain(url);

  // The address is shown once. WhatsApp's preview and the manager's own visit do not count as opened.
  await page.request.get(url);
  await page.goto(url);
  await expect(heading(page, "Inscrição")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page.goto(`/links/${id}`);
  await expect(page.getByText("Pendente")).toBeVisible();
  expect(await page.content()).not.toContain(url.split("/").at(-1)!);

  const student = await openAsStudent(browser, url);
  await expect(student.getByRole("heading", { name: groupName })).toBeVisible();
  // The student's page carries no texts from the manager's area or the login page.
  const html = await (await student.request.get(url)).text();
  for (const text of ["Gerar novo link", "Palavra-passe", "Arquivar"]) expect(html).not.toContain(text);
  await expect(student.getByLabel("Nome completo")).toHaveValue("Marta Reis");
  await expect(student.getByLabel("País")).toHaveValue("PT");
  await expect(student.getByText(/^25,00\s€ por mês$/)).toBeVisible();
  await expect(student.getByText("O cartão é cobrado automaticamente todos os meses, até cancelar.")).toBeVisible();
  await expectAccessible(student);

  // Another country changes the price, and Brazil also the language. Nothing typed is lost.
  await student.getByLabel("Nome completo").fill("Marta Sousa Reis");
  await student.getByLabel("País").selectOption("AO");
  await expect(student.getByText(/^20\s000,00\sKz por mês$/)).toBeVisible();
  await student.getByLabel("País").selectOption("BR");
  await expect(student.getByText(/^R\$\s120,00 por mês$/)).toBeVisible();
  await expect(student.getByLabel("E-mail")).toBeVisible();
  await expect(student.locator("html")).toHaveAttribute("lang", "pt-BR");
  await student.getByLabel("País").selectOption("PT");
  await expect(student.getByLabel("Email")).toBeVisible();
  await expect(student.getByLabel("Nome completo")).toHaveValue("Marta Sousa Reis");

  await student.getByRole("button", { name: "Continuar" }).click();
  await expect(student.getByLabel("Email")).toBeFocused();
  await student.getByLabel("Email").fill("marta@example.com");
  await student.getByRole("button", { name: "Continuar para o pagamento" }).click();

  // Going back from the checkout keeps what was typed, only in this browser.
  await expect(heading(student, "Stripe de teste")).toBeVisible();
  await expect(student.getByText("25 EUR")).toBeVisible();
  await student.getByRole("link", { name: "Voltar" }).click();
  await expect(student.getByLabel("Email")).toHaveValue("marta@example.com");
  await expect(student.getByLabel("Nome completo")).toHaveValue("Marta Sousa Reis");
  const stranger = await openAsStudent(browser, url);
  await expect(stranger.getByLabel("Email")).toHaveValue("");

  await page.reload();
  await expect(page.getByText("Aberto", { exact: true })).toBeVisible();
  await expect(page.getByText("marta@example.com")).toBeVisible();
  await page.getByRole("link", { name: "Abrir ficha do aluno" }).click();
  await expect(heading(page, "Marta Sousa Reis")).toBeVisible();
  await expect(page.getByText("Não está em nenhum grupo.")).toBeVisible();

  // The page waits for the webhook, and then shows the invite.
  await student.getByRole("button", { name: "Continuar para o pagamento" }).click();
  await student.getByRole("button", { name: "Pagar" }).click();
  await expect(heading(student, "A confirmar o pagamento…")).toBeVisible();
  await expectAccessible(student);
  await expect(heading(student, "Inscrição confirmada")).toBeVisible({ timeout: 15_000 });
  await expect(student.getByRole("link", { name: "Entrar no grupo do WhatsApp" })).toHaveAttribute("href", invite);
  await expectAccessible(student);

  await page.reload();
  await expect(page.getByText("Ativo", { exact: true })).toBeVisible();
  await expect(page.getByText("Automática").filter({ visible: true })).toBeVisible();
  await expect(page.getByText("Pago", { exact: true })).toBeVisible();
  await expectAccessible(page);
  await page.goto(`/grupos/${groupId}`);
  await expect(page.getByRole("link", { name: "Marta Sousa Reis" })).toBeVisible();

  await page.goto("/pagamentos?estado=SUCCEEDED&moeda=EUR");
  await expect(page.getByRole("row").filter({ hasText: "Marta Sousa Reis" }).first()).toContainText(/25,00\s€/);

  // Opening the link again leads back to the invite in the browser that paid.
  await student.goto(url);
  await expect(student.getByRole("link", { name: "Entrar no grupo do WhatsApp" })).toBeVisible();

  // The link is used up, and it does not give the invite to anyone else.
  await stranger.reload();
  await expect(heading(stranger, "Este link já foi usado")).toBeVisible();
  expect(await stranger.content()).not.toContain(invite);
  await Promise.all([student, stranger].map((other) => other.context().close()));
});

test("a Brazilian student pays with Pix after letting the first code expire", async ({ page, browser }) => {
  const invite = "https://chat.whatsapp.com/brasil";
  const { groupId, groupName } = await addGroupWithStudents([], { whatsapp: invite });
  const { url } = await createLink(page, { groupId, name: "João Souza" });
  const student = await openAsStudent(browser, url);
  await student.getByLabel("Telefone").fill(`+55 119${Math.random().toString().slice(2, 10)}`);
  await student.getByLabel("E-mail").fill("joao@example.com");
  await expect(student.getByRole("radio", { name: "Cartão" })).toBeChecked();
  await expect(student.getByText("Você paga um mês agora.")).toBeVisible();
  await expect(student.getByText("Esse imposto é pago por você.")).toBeVisible();
  await student.getByRole("radio", { name: "Pix" }).check();
  await expectAccessible(student);
  await student.getByRole("button", { name: "Continuar para o pagamento" }).click();

  await expect(heading(student, "Stripe de teste")).toBeVisible();
  await expect(student.getByText("Método: pix")).toBeVisible();
  await expect(student.getByText("120 BRL")).toBeVisible();
  await student.getByRole("button", { name: "Deixar o código expirar" }).click();
  await expect(heading(student, "Aguardando o pagamento")).toBeVisible();
  await expect(heading(student, "O tempo para pagar terminou")).toBeVisible({ timeout: 15_000 });
  await expectAccessible(student);

  // What was typed and chosen is still there.
  await student.getByRole("link", { name: "Tentar de novo" }).click();
  await expect(student.getByLabel("E-mail")).toHaveValue("joao@example.com");
  await expect(student.getByRole("radio", { name: "Pix" })).toBeChecked();
  await student.getByRole("button", { name: "Continuar para o pagamento" }).click();
  await student.getByRole("button", { name: "Pagar" }).click();
  await expect(heading(student, "Inscrição confirmada")).toBeVisible({ timeout: 15_000 });
  await expect(student.getByRole("link", { name: "Entrar no grupo do WhatsApp" })).toHaveAttribute("href", invite);

  await page.goto(`/grupos/${groupId}`);
  await expect(heading(page, groupName)).toBeVisible();
  await page.getByRole("link", { name: "João Souza" }).click();
  await expect(page.getByText("Ativo", { exact: true })).toBeVisible();
  await expect(page.getByText("Pix", { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await student.context().close();
});

test("a price in the wrong currency is blocked and flagged for the manager", async ({ page, browser }) => {
  const { groupId } = await addGroupWithStudents([]);
  const { url, id } = await createLink(page, { groupId, name: "Rosa", euros: "20" });

  const student = await openAsStudent(browser, url);
  await expect(student.getByText("Escolha o país para ver o preço.")).toBeVisible();
  await student.getByLabel("Telefone").fill(`+244 92${Math.random().toString().slice(2, 9)}`);
  await expect(student.getByLabel("País")).toHaveValue("AO"); // suggested by the prefix
  await expect(student.getByText("Este link não tem preço para o país escolhido.")).toBeVisible();
  await student.getByLabel("Email").fill("rosa@example.com");
  await student.getByRole("button", { name: "Continuar" }).click();
  await expect(student.getByText(/^Não é possível pagar com este link no país escolhido\./)).toBeVisible();
  await expect(student.getByLabel("Email")).toHaveValue("rosa@example.com");

  await page.goto(`/links/${id}`);
  await expect(page.getByText(/^O aluno escolheu Angola, que paga noutra moeda\./)).toBeVisible();
  await expectAccessible(page);
  await page.goto("/links?estado=OPENED");
  await expect(page.getByRole("row").filter({ has: page.locator(`a[href="/links/${id}"]`) })).toContainText("A rever");

  // With the country chosen by hand, the phone prefix no longer changes it.
  await student.getByLabel("País").selectOption("PT");
  await expect(student.getByText(/^20,00\s€ por mês$/)).toBeVisible();
  await student.getByLabel("Telefone").fill("+244 923 000 000");
  await expect(student.getByLabel("País")).toHaveValue("PT");
  await student.context().close();
});

test("a payment that cannot give a place goes to the manager", async ({ page, browser }) => {
  const { groupId, groupName } = await addGroupWithStudents(["Rui"]);
  const { url } = await createLink(page, { groupId, name: "Carla Dias", phone: `+351 ${portuguesePhone()}` });
  const student = await openAsStudent(browser, url);
  await student.getByLabel("Email").fill("carla@example.com");
  await student.getByRole("button", { name: "Continuar para o pagamento" }).click();
  await expect(heading(student, "Stripe de teste")).toBeVisible();
  await fillGroup(groupId);
  await student.getByRole("button", { name: "Pagar" }).click();
  await expect(heading(student, "Recebemos o seu pagamento")).toBeVisible({ timeout: 15_000 });
  await expect(student.getByText(/não haverá mais cobranças/)).toBeVisible();
  await expectAccessible(student);

  await page.goto("/painel");
  const payment = page.getByRole("listitem").filter({ hasText: groupName });
  await expect(payment).toContainText("O pagamento chegou depois de o grupo encher.");
  await expect(payment).toContainText(/25,00\s€/);
  await expectAccessible(page);
  await payment.getByRole("button", { name: "Marcar como resolvido" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Marcar como resolvido" }).click();
  await expect(payment).toBeHidden();
  await student.context().close();
});

test("links that stopped working explain why", async ({ page, browser }) => {
  const { groupId } = await addGroupWithStudents(["Ana"]);
  const revoked = await createLink(page, { groupId, name: "Lia" });
  const student = await openAsStudent(browser, revoked.url);
  await expect(heading(student, "Inscrição")).toBeVisible();

  await page.goto(`/links/${revoked.id}`);
  await page.getByRole("button", { name: "Gerar novo link" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Gerar novo link" }).click();
  await expect(page.getByRole("heading", { name: "Link criado" })).toBeFocused();
  const url = await page.getByLabel("Link pessoal").inputValue();
  const id = (await page.getByRole("link", { name: "Ver detalhes" }).getAttribute("href"))!.split("/").at(-1)!;
  expect(url).not.toBe(revoked.url);

  // The student still had the old page open: sending the form shows the explanation.
  await student.getByLabel("Telefone").fill(`+351 ${portuguesePhone()}`);
  await student.getByLabel("Email").fill("lia@example.com");
  await student.getByRole("button", { name: "Continuar" }).click();
  await expect(heading(student, "Este link já não é válido")).toBeVisible();
  await expectAccessible(student);

  await student.goto(url);
  await expect(student.getByLabel("Nome completo")).toHaveValue("Lia");
  await fillGroup(groupId);
  await student.reload();
  await expect(heading(student, "O grupo está cheio")).toBeVisible();
  await setLink(id, "EXPIRED");
  await student.reload();
  await expect(heading(student, "Este link expirou")).toBeVisible();
  await setLink(id, "PAID");
  await student.reload();
  await expect(heading(student, "Este link já foi usado")).toBeVisible();
  await page.goto(`/links/${id}`);
  await expect(page.getByText("Pago", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Gerar novo link" })).toHaveCount(0);

  const { groupId: other } = await addGroupWithStudents([]);
  const stopped = await createLink(page, { groupId: other });
  await page.goto(`/links/${stopped.id}`);
  await page.getByRole("button", { name: "Revogar" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Revogar" }).click();
  await expect(page.getByText("Revogado")).toBeVisible();
  await student.goto(stopped.url);
  await expect(heading(student, "Este link já não é válido")).toBeVisible();

  for (const wrong of ["/join/abc", `/join/${"x".repeat(43)}`]) {
    expect((await student.goto(wrong))?.status()).toBe(404);
    await expect(heading(student, "Página não encontrada")).toBeVisible();
  }
  await student.context().close();
});

test("the link list and form meet WCAG AA and fit the screen", async ({ page }) => {
  const { groupId } = await addGroupWithStudents([]);
  await createLink(page, { groupId, name: "Nome Bastante Comprido Para Um Telemóvel" });
  await expectAccessible(page);
  await page.getByRole("button", { name: "Criar outro link" }).click();
  await expect(page.getByLabel("Nome")).toHaveValue("");
  await expectAccessible(page);
  await page.goto("/links");
  await expect(heading(page, "Links")).toBeVisible();
  await expectAccessible(page);
});
