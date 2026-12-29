import { expect, test as setup } from "@playwright/test";
import { manager, MANAGER_SESSION } from "./manager";

/** Signs in once and shares the session, because the login limits how often one account can try. */
setup("sign in as the manager", async ({ page }) => {
  await page.goto("/entrar");
  await page.getByLabel("Email").fill(manager.SEED_MANAGER_EMAIL);
  await page.getByLabel("Palavra-passe").fill(manager.SEED_MANAGER_PASSWORD);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/painel$/);
  await page.context().storageState({ path: MANAGER_SESSION });
});
