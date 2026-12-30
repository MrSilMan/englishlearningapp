import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { expectAccessible } from "./accessible";
import { addPayments, addSubscriber } from "./data";
import { MANAGER_SESSION } from "./manager";

test.use({ storageState: MANAGER_SESSION });

const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });

test("the manager filters the payments and downloads them", async ({ page }, { project }) => {
  // Each browser has its own year, because both add payments at the same time.
  const year = project.name === "phone" ? 2021 : 2022;
  // Students type their own names, and this one tries to be a formula.
  const { name, subscriptionId } = await addSubscriber("=1+1", { daysLeft: 20 });
  await addPayments(subscriptionId, [
    { amount: 2_000_000, currency: "AOA", method: "CARD", status: "SUCCEEDED", at: `${year}-03-10 10:00` },
    { amount: 12_000, currency: "BRL", method: "PIX", status: "SUCCEEDED", at: `${year}-03-31 22:59` },
    { amount: 12_000, currency: "BRL", method: "PIX", status: "EXPIRED", at: `${year}-03-12 10:00` },
    { amount: 12_000, currency: "BRL", method: "PIX", status: "SUCCEEDED", at: `${year}-03-31 23:00` }, // already April in Luanda
  ]);

  await page.goto("/painel");
  await page.getByRole("link", { name: "Pagamentos", exact: true }).click();
  await expect(heading(page, "Pagamentos")).toBeVisible();
  await page.getByLabel("De", { exact: true }).fill(`${year}-03-01`);
  await page.getByLabel("Até").fill(`${year}-03-31`);
  await page.getByRole("button", { name: "Filtrar" }).click();
  await expect(page.getByText("3 pagamentos", { exact: true })).toBeVisible();
  const received = page.locator("dl");
  await expect(received).toContainText(/20\s000,00\sKz/);
  await expect(received).toContainText(/120,00\sR\$/);
  await expectAccessible(page);

  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Exportar CSV" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^pagamentos-\d{4}-\d\d-\d\d\.csv$/);
  const text = await readFile(await file.path(), "utf8");
  const [header, ...rows] = text.trimEnd().split("\r\n").map((line) => line.split(";"));
  expect(text.startsWith("\uFEFF")).toBe(true);
  expect(header!.join(";")).toBe("\uFEFFIniciado em;Pago em;Aluno;Grupo;Plano;Valor;Moeda;Método;Estado;A rever;Referência");
  expect(rows.map((row) => [row[1], row[2], row[5], row[6], row[7], row[8]])).toEqual([
    [`${year}-03-31 23:59`, `'${name}`, "120,00", "BRL", "Pix", "Pago"],
    ["", `'${name}`, "120,00", "BRL", "Pix", "Expirado"],
    [`${year}-03-10 11:00`, `'${name}`, "20000,00", "AOA", "Cartão", "Pago"],
  ]);

  await page.getByLabel("Estado").selectOption({ label: "Expirado" });
  await page.getByLabel("Método").selectOption({ label: "Pix" });
  await page.getByLabel("Moeda").selectOption("BRL");
  await page.getByRole("button", { name: "Filtrar" }).click();
  await expect(page.getByText("1 pagamento", { exact: true })).toBeVisible();
  await expect(page.getByRole("row").last()).toContainText("Expirado");
  await expect(received).toBeHidden();
  await page.getByRole("link", { name, exact: true }).click();
  await expect(heading(page, name)).toBeVisible();

  await page.goto("/pagamentos?estado=FAILED&de=2020-01-01&ate=2020-01-02");
  await expect(page.getByText("Nenhum pagamento corresponde a estes filtros.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Exportar CSV" })).toBeHidden();
  await page.getByRole("link", { name: "Limpar filtros" }).click();
  await expect(page).toHaveURL(/\/pagamentos$/);
  await expect(page.getByLabel("De", { exact: true })).toHaveValue("");
});

test("each figure on the dashboard opens the list it was counted from", async ({ page }) => {
  // A payment this month in a currency of its own line, and an overdue student.
  const { name, subscriptionId } = await addSubscriber("Olga", { daysLeft: -10, status: "PAST_DUE" });
  await addPayments(subscriptionId, [
    { amount: 12_000, currency: "BRL", method: "PIX", status: "SUCCEEDED", at: new Date().toISOString() },
  ]);
  const lists = [
    { figure: "Alunos ativos", title: "Alunos", filter: "Estado", value: "ACTIVE" },
    { figure: "Alunos em atraso", title: "Alunos", filter: "Estado", value: "PAST_DUE" },
    { figure: "Links por pagar", title: "Links", filter: "Estado", value: "UNPAID" },
  ];
  for (const { figure, title, filter, value } of lists) {
    await page.goto("/painel");
    await page.getByRole("link", { name: figure }).click();
    await expect(heading(page, title)).toBeVisible();
    await expect(page.getByLabel(filter)).toHaveValue(value);
  }

  await page.goto("/painel");
  await expectAccessible(page);
  await page.getByRole("link", { name: /pagamentos? em BRL$/ }).click();
  await expect(heading(page, "Pagamentos")).toBeVisible();
  await expect(page.getByLabel("Estado")).toHaveValue("SUCCEEDED");
  await expect(page.getByLabel("Moeda")).toHaveValue("BRL");
  await expect(page.getByLabel("De", { exact: true })).toHaveValue(/-01$/);
  await expect(page.getByRole("row").filter({ hasText: name })).toContainText(/120,00\sR\$/);
});
