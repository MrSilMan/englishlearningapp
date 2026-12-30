import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { addGroupWithStudents, isArchived } from "./data";
import { MANAGER_SESSION } from "./manager";

test.use({ storageState: MANAGER_SESSION });

const unique = (name: string) => `${name} ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });

test("creates a group, keeps what was typed after an error, then edits it", async ({ page }) => {
  const name = unique("Inglês A2");
  await page.goto("/grupos");
  await page.getByRole("link", { name: "Novo grupo" }).click();
  await page.getByLabel("Nome").fill(name);
  await page.getByLabel("Nível").selectOption("A2");
  await page.getByLabel("Fuso horário").selectOption({ label: "Portugal" });
  await page.getByLabel("Número máximo de alunos").fill("muitos");
  await page.getByRole("button", { name: "Adicionar aula" }).click();
  await page.getByLabel("Dia").selectOption({ label: "quinta-feira" });
  await page.getByLabel("Início").fill("19:00");
  await page.getByLabel("Fim", { exact: true }).fill("18:00");
  await page.getByRole("button", { name: "Guardar" }).click();

  await expect(page.getByText("Verifique os campos assinalados.")).toBeVisible();
  await expect(page.getByLabel("Professor(a)")).toBeFocused();
  await expect(page.getByLabel("Professor(a)")).toHaveAccessibleDescription("Preencha este campo.");
  await expect(page.getByText("O fim tem de ser depois do início.")).toBeVisible();
  await expect(page.getByLabel("Nome")).toHaveValue(name);
  await expect(page.getByLabel("Nível")).toHaveValue("A2");
  await expect(page.getByLabel("Dia")).toHaveValue("4");

  await page.getByLabel("Professor(a)").fill("Rui Silva");
  await page.getByLabel("Número máximo de alunos").fill("12");
  await page.getByLabel("Fim", { exact: true }).fill("20:30");
  await page.getByRole("button", { name: "Guardar" }).click();

  await expect(heading(page, name)).toBeVisible();
  await expect(page.getByText("quinta-feira, 19:00–20:30")).toBeVisible();
  await expect(page.getByText("0 de 12 alunos")).toBeVisible();

  await page.getByRole("link", { name: "Editar" }).click();
  await expect(page.getByLabel("Início")).toHaveValue("19:00");
  await page.getByRole("button", { name: "Remover aula 1" }).click();
  await page.getByLabel("Nome").fill(`${name} nova`);
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(heading(page, `${name} nova`)).toBeVisible();
  await expect(page.getByText("Sem horário definido")).toBeVisible();
});

test("creates a plan with a price per country and warns about missing ones", async ({ page }) => {
  const name = unique("Plano");
  await page.goto("/planos/novo");
  await page.getByLabel("Nome").fill(name);
  await page.getByLabel("Preço base (EUR)").fill("25,50");
  await page.getByLabel("Angola (AOA)").fill("vinte mil");
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByLabel("Angola (AOA)")).toBeFocused();
  await page.getByLabel("Angola (AOA)").fill("20.000");
  await page.getByRole("button", { name: "Guardar" }).click();

  const plan = page.getByRole("listitem").filter({ hasText: name });
  await expect(plan).toContainText(/25,50\s€/);
  await expect(plan).toContainText(/20\s000,00\sKz/);
  await expect(plan).toContainText("Sem preço, não aceita inscrições: Brasil");

  await plan.getByRole("link", { name: "Editar" }).click();
  await expect(page.getByLabel("Angola (AOA)")).toHaveValue("20000,00");
  await page.getByLabel("Brasil (BRL)").fill("120");
  await page.getByLabel("Plano ativo").uncheck();
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(plan).toContainText("Inativo");
  await expect(plan).not.toContainText("Sem preço");
});

test("moves several students to a group with room, and archives only the empty group", async ({ page }) => {
  const from = await addGroupWithStudents(["Ana", "Bruno", "Carla"]);
  const small = await addGroupWithStudents(["Dário"], { capacity: 2 });
  const large = await addGroupWithStudents([]);

  await page.goto(`/grupos/${from.groupId}`);
  const move = page.getByRole("button", { name: /^Mover/ });
  await move.click();
  await expect(page.getByText("Selecione pelo menos um aluno.")).toBeVisible();

  await page.getByLabel("Selecionar todos").check();
  await page.getByLabel("Mover para").selectOption(small.groupId);
  await page.getByRole("button", { name: "Mover 3 alunos" }).click();
  await expect(page.getByText("O grupo de destino só tem 1 lugar livre. Ninguém foi movido.")).toBeVisible();
  await expect(page.getByLabel(`Selecionar ${from.students[0]!.name}`)).toBeChecked();

  await page.getByRole("button", { name: "Arquivar" }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByRole("button", { name: "Arquivar" }).click();
  await expect(dialog.getByText("Este grupo ainda tem alunos.")).toBeVisible();
  await dialog.getByRole("button", { name: "Cancelar" }).click();

  await page.getByLabel(`Selecionar ${from.students[2]!.name}`).uncheck();
  await page.getByLabel("Mover para").selectOption(large.groupId);
  await page.getByRole("button", { name: "Mover 2 alunos" }).click();
  await expect(page.getByText("2 alunos movidos.")).toBeVisible();
  await expect(page.getByRole("row")).toHaveCount(2); // the header and Carla

  // The last one moves from the student's own page.
  await page.getByRole("link", { name: from.students[2]!.name }).click();
  await expect(heading(page, from.students[2]!.name)).toBeVisible();
  await page.getByLabel("Mover para").selectOption(large.groupId);
  await page.getByRole("button", { name: "Mover", exact: true }).click();
  await expect(page.getByRole("link", { name: large.groupName })).toBeVisible();

  await page.goto(`/grupos/${from.groupId}`);
  await expect(page.getByText("Este grupo ainda não tem alunos.")).toBeVisible();
  await page.getByRole("button", { name: "Arquivar" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Arquivar" }).click();
  await expect(page.getByText(/^Arquivado em/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Restaurar" })).toBeVisible();
});

test("finds a student, corrects their details and sees the payment history", async ({ page }) => {
  await page.goto("/alunos");
  await page.getByLabel("Pesquisar").fill("joao exemplo");
  await page.getByLabel("Estado").selectOption({ label: "Em atraso" });
  await page.getByRole("button", { name: "Filtrar" }).click();
  await expect(page.getByText("1 aluno", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "João Exemplo" }).click();
  await expect(heading(page, "João Exemplo")).toBeVisible();
  await expect(page.getByText("+244 900 000 002")).toBeVisible();
  const payments = page.getByRole("table").last();
  await expect(payments.getByRole("row")).toHaveCount(3);
  await expect(payments).toContainText(/20\s000,00\sKz/);
  await expect(payments).toContainText("Multicaixa Express");

  await page.goto("/alunos?q=joao&estado=PAST_DUE");
  await page.getByRole("link", { name: "Limpar filtros" }).click();
  await expect(page).toHaveURL(/\/alunos$/);
  await expect(page.getByLabel("Pesquisar")).toHaveValue("");

  const { students } = await addGroupWithStudents(["Eva"]);
  await page.goto(`/alunos/${students[0]!.id}/editar`);
  await page.getByLabel("Telefone").fill("900 000 001");
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByLabel("Telefone")).toHaveAccessibleDescription(/Já existe outro aluno com este número\./);
  await page.getByLabel("País").selectOption({ label: "Brasil" });
  await page.getByLabel("Telefone").fill(`11 9${Date.now().toString().slice(-8)}`);
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(heading(page, students[0]!.name)).toBeVisible();
  await expect(page.getByText("Brasil")).toBeVisible();
});

test("exports, deactivates and anonymises a student", async ({ page }) => {
  const { students, groupId } = await addGroupWithStudents(["Filipa"]);
  const [student] = students;
  await page.goto(`/alunos/${student!.id}`);

  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Exportar dados" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe(`aluno-${student!.id}.json`);
  expect(JSON.parse(await readFile(await file.path(), "utf8"))).toMatchObject({ student: { name: student!.name } });

  await page.getByRole("button", { name: "Desativar" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Desativar" }).click();
  await expect(page.getByText("Inativo")).toBeVisible();
  await expect(page.getByText("Não está em nenhum grupo.")).toBeVisible();

  await page.getByRole("button", { name: "Anonimizar" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Anonimizar" }).click();
  await expect(heading(page, "Anonimizado")).toBeVisible();
  await expect(page.getByText(student!.name)).toHaveCount(0);
  await page.goto(`/grupos/${groupId}`);
  await expect(page.getByText("Este grupo ainda não tem alunos.")).toBeVisible();
});

test("nothing works without signing in", async ({ page, playwright, baseURL }) => {
  const { groupId, groupName } = await addGroupWithStudents([]);
  const visitor = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  for (const path of ["/alunos", "/alunos/x", "/alunos/x/exportar", "/grupos", `/grupos/${groupId}`, "/grupos/novo", "/planos", "/planos/novo", "/links", "/links/novo", "/links/x", "/pagamentos", "/pagamentos/exportar"]) {
    const response = await visitor.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(307);
    expect(response.headers().location, path).toBe("/entrar");
  }

  // Take the manager's own request to archive a group, stop it, and send it again without the login cookie.
  await page.goto(`/grupos/${groupId}`);
  await expect(heading(page, groupName)).toBeVisible();
  const captured = page.waitForRequest((request) => request.method() === "POST");
  await page.route("**/*", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
  await page.getByRole("button", { name: "Arquivar" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Arquivar" }).click();
  const request = await captured;
  const { "next-action": action, "content-type": contentType, accept } = request.headers();
  const send = (context: typeof visitor) =>
    context.post(request.url(), {
      headers: { "next-action": action!, "content-type": contentType!, accept: accept!, origin: baseURL! },
      data: request.postData()!,
      maxRedirects: 0,
    });

  const refused = await send(visitor);
  expect(refused.headers()["x-action-redirect"]).toMatch(/^\/entrar;/);
  expect(await refused.text()).not.toContain(groupName);
  expect(await isArchived(groupId)).toBe(false);

  // The same request works with the cookie, so the refusal above came from the login check.
  expect((await send(page.context().request)).ok()).toBe(true);
  expect(await isArchived(groupId)).toBe(true);
  await visitor.dispose();
});

test("shows a clear page for a record that does not exist", async ({ page }) => {
  for (const path of ["/alunos/nada", "/grupos/nada", "/grupos/nada/editar", "/planos/nada/editar"]) {
    await page.goto(path);
    await expect(heading(page, "Registo não encontrado")).toBeVisible();
  }
});

test("pages meet WCAG AA and fit the screen", async ({ page }) => {
  const { groupId, students } = await addGroupWithStudents(["Gonçalo Nome Muito Comprido"]);
  const id = students[0]!.id;
  await page.goto("/alunos?q=joao+exemplo");
  const withPayments = await page.getByRole("link", { name: "João Exemplo" }).getAttribute("href");
  const paths = ["/painel", "/alunos", `/alunos/${id}`, withPayments!, `/alunos/${id}/editar`, "/grupos", `/grupos/${groupId}`, "/grupos/novo", "/planos", "/planos/novo", "/pagamentos", "/pagamentos?estado=FAILED&de=2001-01-01&ate=2001-01-02"];
  for (const path of paths) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect.soft(violations.map((v) => `${v.id}: ${v.nodes.map((node) => node.target).join(", ")}`), path).toEqual([]);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect.soft(overflow, `${path} scrolls sideways`).toBeLessThanOrEqual(0);
  }
});
