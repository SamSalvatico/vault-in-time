import { randomUUID } from "node:crypto";
import { openDatabase } from "@financial-life/data/node/db";
import { putProperty } from "../../packages/sync/src/replica-support.ts";
import { expect, test } from "./fixtures.ts";
import { openDestination, fillTransaction, openApp, seed } from "./helpers.ts";

test("uses a supported preference further down the browser list", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "languages", { value: ["fr-FR", "it-IT"] }));
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("lang", "it");
  await expect(page.getByRole("heading", { name: "Sblocca Vault In Time" })).toBeVisible();
  await expect(page.getByLabel("Lingua dell’app")).toHaveValue("it");
});

test("can switch while locked and keeps the choice on reload", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "languages", { value: ["de-DE"] }));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Unlock Vault In Time" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await page.getByLabel("App language").selectOption("it");
  await expect(page.getByRole("heading", { name: "Sblocca Vault In Time" })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Lingua dell’app")).toHaveValue("it");
  await expect(page.locator("html")).toHaveAttribute("lang", "it");
});

test("the language panel matches nearby Settings panels", async ({ page }) => {
  await openApp(page);
  await openDestination(page, "Settings");
  const languagePanel = page.getByRole("region", { name: "App language", exact: true });
  const samplePanel = page.getByRole("region", { name: "Sample portfolio", exact: true });
  const heading = languagePanel.getByRole("heading", { name: "App language", level: 2 });
  const language = languagePanel.getByRole("combobox", { name: "App language", exact: true });
  const residence = page.getByRole("combobox", { name: "Country of tax residence", exact: true });
  await expect(heading).toBeVisible();
  await expect(language).toBeVisible();

  for (const viewport of [{ width: 1440, height: 900 }, { width: 1100, height: 900 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    const [panelBounds, sampleBounds, headingBounds, dropdownBounds, residenceBounds] = await Promise.all([
      languagePanel.boundingBox(), samplePanel.boundingBox(), heading.boundingBox(), language.boundingBox(), residence.boundingBox(),
    ]);
    expect(panelBounds!.x).toBe(sampleBounds!.x);
    expect(panelBounds!.width).toBe(sampleBounds!.width);
    expect(dropdownBounds!.x).toBe(headingBounds!.x);
    expect(dropdownBounds!.width, `Dropdown width at ${viewport.width}px`).toBe(residenceBounds!.width);
  }
});

test("changing language keeps a PIN setup draft", async ({ page }) => {
  await page.route("**/api/access/status", route => route.fulfill({ json: { configured: false, unlocked: false } }));
  await page.goto("/#purpose=setup&capability=" + "a".repeat(64));
  await page.getByLabel("New PIN", { exact: true }).fill("123");
  await page.getByLabel("App language").selectOption("it");
  await expect(page.getByLabel("Nuovo PIN", { exact: true })).toHaveValue("123");
  await expect(page.getByRole("heading", { name: "Crea il tuo PIN" })).toBeVisible();
});

test("localizes navigation, transaction validation, displayed values and CSV guidance", async ({ page, request }) => {
  const { a, i } = await seed(request, "localization");
  await openApp(page);
  await openDestination(page, "Transactions");
  await fillTransaction(page, a.name, i.name);
  await page.getByLabel("Quote", { exact: true }).fill("1234.56");
  await page.getByRole("button", { name: "Save transaction", exact: true }).click();
  await expect(page.getByRole("row").filter({ hasText: i.name })).toContainText("1,234.56");
  await openDestination(page, "Settings");
  await page.getByRole("combobox", { name: "App language" }).selectOption("it");
  const navigation = page.getByRole("navigation", { name: "Navigazione principale" });
  await navigation.getByRole("button", { name: "Registri", exact: true }).click();
  await expect(page.getByRole("navigation", { name: "Sezioni dei registri" }).getByRole("button", { name: "Operazioni", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("row").filter({ hasText: i.name })).toContainText("1.234,56");
  await page.getByRole("button", { name: "Aggiungi operazione", exact: true }).click();
  await page.getByRole("button", { name: "Salva operazione", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Usa una virgola o un punto per i decimali, senza separatori delle migliaia.");
  await navigation.getByRole("button", { name: "Impostazioni", exact: true }).click();
  await page.getByRole("region", { name: "Backup e ripristino" }).getByRole("button", { name: "Importa CSV", exact: true }).click();
  await expect(page.getByText("Scegli un file CSV, controlla l’anteprima delle righe, poi salva l’importazione.")).toBeVisible();
  await page.getByRole("combobox", { name: "Tipo di CSV" }).selectOption("transactions");
  await page.locator(".column-guide > summary").click();
  await expect(page.getByRole("row").filter({ hasText: "actual_total" })).toContainText("9857.00");
});

test("live review warnings change language and keep completed review evidence", async ({ page, request }) => {
  const { a } = await seed(request, "localized-review");
  const path = "/api/reviews/2026-10";
  const query = "?today=2026-11-29&staleDays=3";
  const initial = await (await request.get(path + query)).json();
  const account = initial.accounts.find((item: any) => item.account.id === a.id);
  for (const check of account.checks) {
    const checked = await request.put(path + "/accounts/" + a.id + "/checks/" + check.key + query, {
      data: { decision: check.issues.length ? "exception" : "ok", reason: "Pending statement", fingerprint: check.fingerprint },
    });
    expect(checked.ok(), await checked.text()).toBe(true);
  }
  const completed = await request.post(path + "/accounts/" + a.id + "/complete" + query, { data: {} });
  expect(completed.ok(), await completed.text()).toBe(true);
  await page.clock.setFixedTime(new Date("2026-11-29T12:00:00"));
  await openApp(page, "/?view=review");
  await page.getByLabel("Review account").selectOption(a.id);
  await expect(page.getByText("Missing statement balance date", { exact: true })).toBeVisible();
  await expect(page.getByTestId("selected-review-status")).toHaveText("Completed with exceptions");
  await openDestination(page, "Settings");
  await page.getByRole("combobox", { name: "App language" }).selectOption("it");
  await page.goto("/?view=review");
  await page.getByLabel("Conto da revisionare").selectOption(a.id);
  await expect(page.getByText("Manca la data del saldo dell’estratto conto", { exact: true })).toBeVisible();
  await expect(page.getByTestId("selected-review-status")).toHaveText("Completata con eccezioni");
  const after = await (await request.get(path + query)).json();
  const current = after.accounts.find((item: any) => item.account.id === a.id);
  expect(current.checks.map((check: any) => check.fingerprint)).toEqual(account.checks.map((check: any) => check.fingerprint));
  expect(current.status).toBe("completed-exceptions");
});

test("localizes shared reference text and table controls at a narrow width", async ({ page, request }) => {
  const { a, i } = await seed(request, "localized-table");
  const saved = await request.post("/api/transactions", { data: { accountId: a.id, instrumentId: i.id, date: "2026-11-18", action: "buy", quantity: "1", quote: "25", fee: "0" } });
  expect(saved.ok()).toBe(true);
  await openApp(page);
  await openDestination(page, "Settings");
  await page.getByRole("combobox", { name: "App language" }).selectOption("it");
  await page.getByRole("button", { name: "Guida agli strumenti", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Certificato", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Scheda Fidelity" })).toBeVisible();
  await page.getByRole("button", { name: "Torna a Impostazioni", exact: true }).click();
  await page.getByRole("button", { name: "Regole fiscali condivise", exact: true }).click();
  await expect(page.getByText(/12,50%/)).toBeVisible();
  await page.getByRole("navigation", { name: "Navigazione principale" }).getByRole("button", { name: "Registri", exact: true }).click();
  await expect(page.getByRole("group", { name: "Controlli tabella: operazioni salvate" })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("installation preference failures allow unlock and an explicit save retry", async ({ page }) => {
  let readable = false;
  let writable = false;
  let savedLanguage = "en";
  await page.route("**/api/preferences/app-language", async route => {
    if (route.request().method() === "PUT") {
      if (!writable) return route.fulfill({ status: 500 });
      savedLanguage = route.request().postDataJSON().language;
      return route.fulfill({ status: 204 });
    }
    return readable
      ? route.fulfill({ json: { mode: "installation", language: savedLanguage } })
      : route.fulfill({ status: 500 });
  });
  await openApp(page);
  readable = true;
  await openDestination(page, "Settings");
  await page.getByRole("combobox", { name: "App language" }).selectOption("it");
  await expect(page.getByRole("alert")).toContainText("Impossibile salvare la lingua dell’app. Riprova.");
  await expect(page.getByRole("heading", { name: "Impostazioni", exact: true })).toBeVisible();
  writable = true;
  await page.getByRole("button", { name: "Riprova", exact: true }).click();
  await expect(page.getByText("Impossibile salvare la lingua dell’app. Riprova.")).toHaveCount(0);
  expect(savedLanguage).toBe("it");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "it");
});

test("separate browser profiles keep their languages when shared data updates", async ({ page, browser, vault }) => {
  const otherContext = await browser.newContext({ baseURL: vault.origin, locale: "en-GB" });
  try {
    const other = await otherContext.newPage();
    await openApp(page);
    await openApp(other);
    await openDestination(page, "Settings");
    await page.getByRole("combobox", { name: "App language" }).selectOption("it");
    const db = openDatabase(vault.databasePath);
    try {
      const generation = randomUUID();
      db.transaction(() => {
        db.prepare("UPDATE dataset_generation SET generation=?").run(generation);
        putProperty(db, "automaticSyncGeneration", generation);
      }).immediate();
    } finally { db.close(); }
    for (const tab of [page, other]) {
      await tab.evaluate(() => window.dispatchEvent(new Event("focus")));
    }
    await expect(page.getByText("I dati di Google Drive sono stati caricati.")).toBeVisible();
    await expect(other.getByText("Data from Google Drive has been loaded.")).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Lingua dell’app" })).toHaveValue("it");
    await expect(other.locator("html")).toHaveAttribute("lang", "en");
  } finally { await otherContext.close(); }
});

test("previews and restores a backup in Italian while preserving local language", async ({ page, request }) => {
  const { a } = await seed(request, "localized-backup");
  const response = await request.post("/api/backups/download", {
    headers: { "x-app-pin": "123456" }, data: { configuration: { staleDays: 7 } },
  });
  expect(response.ok()).toBe(true);
  const backup = await response.json();
  await openApp(page);
  await openDestination(page, "Settings");
  await page.getByRole("combobox", { name: "App language" }).selectOption("it");
  await page.getByLabel("Seleziona backup", { exact: true }).setInputFiles({
    name: "localized-backup.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(backup)),
  });
  await page.getByRole("button", { name: "Anteprima della sostituzione", exact: true }).click();
  await expect(page.getByText("Giorni di validità del prezzo: 7 nel backup, 3 nella destinazione. Si mantiene la configurazione della destinazione.")).toBeVisible();
  await page.getByLabel("Ho capito che l’intero set di dati attuale verrà sostituito.").check();
  await page.getByRole("button", { name: "Sostituisci set di dati", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Conferma con il PIN" });
  await dialog.getByLabel("PIN dell’app", { exact: true }).fill("123456");
  await dialog.getByRole("button", { name: "Conferma azione", exact: true }).click();
  await expect(page.getByText("Set di dati sostituito. I dati precedenti sono disponibili come copia di recupero.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Lingua dell’app" })).toHaveValue("it");
  const accounts = await (await request.get("/api/accounts")).json();
  expect(accounts).toContainEqual(expect.objectContaining({ id: a.id, name: a.name }));
});
