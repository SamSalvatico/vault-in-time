import { test, expect, type Page } from "./fixtures.ts";
import { openApp, openDestination, seed } from "./helpers.ts";

async function openBrokerImport(page: Page) {
  await openDestination(page, "CSV import");
  await page.getByRole("button", { name: "Broker CSV", exact: true }).click();
}

async function upload(page: Page, name: string, csv: string) {
  const input = page.getByRole("button", { name: "CSV file", exact: true });
  await expect(input).toBeEnabled();
  await input.setInputFiles({
    name,
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
}

test("Welcome leads from a local Directa file to a verified value and a repeat import", async ({ page, request, vault }, testInfo) => {
  const outsideRequests: string[] = [];
  await page.context().route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin === vault.origin) return route.continue();
    outsideRequests.push(url.origin);
    return route.abort("internetdisconnected");
  });
  const csv = [
    "Data estrazione : 2026/11/02 16:55:14;;;;;;;",
    "Strumento;Ticker;Isin;Prezzo;Quantita;Valore di carico;Valore attuale;Divisa",
    "Demo World ETF;DEMOETF;XX0000000001;110,00;5;500,00;550,00;EUR",
    "Demo Bond;DEMOBOND;XX0000000002;;1000;970,00;;EUR",
    "Demo Unsupported;DEMOUSD;XX0000000003;10,00;1;9,00;10,00;USD",
  ].join("\n");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const noOverflow = () => expect(page.evaluate(() =>
    document.documentElement.scrollWidth === document.documentElement.clientWidth)).resolves.toBe(true);
  const totalFor = (label: string) => page.getByRole("status").locator("dl > div")
    .filter({ hasText: label }).locator("dd");

  await openApp(page);
  const welcome = page.getByRole("heading", { name: "Welcome", exact: true });
  await expect(welcome).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("welcome-1440.png") });
  await button("Import broker file").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Import", exact: true })).toBeFocused();
  await expect(button("Broker CSV")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Tab");
  await expect(button("Vault In Time templates")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(button("Broker CSV")).toBeFocused();

  await upload(page, "empty.csv", "");
  const importError = page.getByRole("alert").filter({ hasText: /csv|header|file/i });
  await expect(importError).toBeFocused();
  await upload(page, "demo-portfolio.csv", csv);
  await expect(page.getByRole("combobox", { name: "Import format", exact: true })).toHaveValue("directa");
  await expect(page.getByLabel("Opening date", { exact: true })).toHaveValue("02/11/2026");

  await page.setViewportSize({ width: 390, height: 844 });
  await button("Add broker account").press("Enter");
  await expect(page.getByRole("heading", { name: "Add broker account" })).toBeFocused();
  await page.getByLabel("Account name", { exact: true }).press("Escape");
  await expect(button("Add broker account")).toBeFocused();
  await expect(page.getByLabel("Opening date", { exact: true })).toHaveValue("02/11/2026");
  await button("Add broker account").press("Enter");
  await page.getByLabel("Account name", { exact: true }).fill("Demo broker");
  await page.getByLabel("Institution", { exact: true }).fill("Example Finance");
  await button("Save account").press("Enter");
  const accountSelect = page.getByRole("combobox", { name: "Broker account", exact: true });
  await expect(accountSelect).toBeFocused();
  await expect(accountSelect.locator("option:checked")).toHaveText("Demo broker");
  const accountId = await accountSelect.inputValue();
  await noOverflow();

  await button("Preview").press("Enter");
  await expect(page.getByRole("heading", { name: "Review broker import" })).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: /Currency USD is unsupported/ })).toBeFocused();
  await expect(page.getByText("Unresolved rows: 3.", { exact: false })).toBeVisible();
  await expect(button("Save reviewed import")).toBeDisabled();
  for (const [instrument, assetType, quotation] of [
    ["Demo World ETF", "etf", "per-unit"],
    ["Demo Bond", "bond", "percentage"],
  ]) {
    const form = page.locator("form").filter({ has: page.getByRole("heading", { name: `Resolve ${instrument}` }) });
    await form.getByRole("button", { name: "Create instrument", exact: true }).click();
    await form.getByRole("combobox", { name: "Asset type", exact: true }).selectOption(assetType);
    await form.getByRole("combobox", { name: "Quotation", exact: true }).selectOption(quotation);
    await form.getByRole("button", { name: "Apply instrument decision" }).press("Enter");
  }
  const etfRow = page.getByRole("row").filter({ hasText: "Demo World ETF" });
  await etfRow.getByRole("combobox", { name: /Price observation on/ }).selectOption({ index: 1 });
  const applyQuote = etfRow.getByRole("button", { name: "Apply price choice" });
  await expect(applyQuote).toBeEnabled();
  await applyQuote.press("Enter");
  await expect(page.getByText(/Ready to save 2 instruments, 2 opening positions, 0 transactions, 1 price observations/)).toBeVisible();
  const exclude = page.getByRole("row").filter({ hasText: "Demo Unsupported" }).getByRole("button", { name: "Exclude row" });
  await expect(exclude).toBeEnabled();
  await exclude.press("Enter");
  await expect(button("Save reviewed import")).toBeEnabled();
  await button("Save reviewed import").press("Enter");
  await expect(page.getByRole("heading", { name: "Broker import result" })).toBeFocused();
  await expect(totalFor("Records saved")).toHaveText("5");
  await expect(totalFor("Source rows skipped")).toHaveText("1");
  await expect(totalFor("Rows to check")).toHaveText("1");
  await expect(page.getByText("Instruments 2 · Opening positions 2 · Prices added 1")).toBeVisible();
  await page.getByText("Skipped rows and items to check", { exact: true }).click();
  await expect(page.getByText("Excluded", { exact: true })).toBeVisible();
  await noOverflow();
  await page.screenshot({ path: testInfo.outputPath("import-result-390.png") });

  await button("Check value on 02/11/2026").press("Enter");
  await expect(page.getByRole("heading", { name: "Overview", exact: true })).toBeFocused();
  const amount = page.locator(".overview-amount dd");
  await expect(amount).toHaveText("550.00 EUR");
  await expect(page.getByText("Known subtotal", { exact: true })).toBeVisible();
  await expect(page.getByText("As of 02/11/2026", { exact: true })).toBeVisible();
  await expect(page.getByText("2 missing values", { exact: true })).toBeVisible();
  await expect(page.getByText("Units: 5", { exact: true })).toBeVisible();
  await expect(page.getByText("110 EUR per unit", { exact: true })).toBeVisible();
  await noOverflow();

  await button("Add price for Demo Bond in Demo broker").press("Enter");
  await expect(page.getByLabel("Date", { exact: true })).toHaveValue("02/11/2026");
  await expect(page.getByRole("combobox", { name: "Instrument", exact: true })).toHaveValue("Demo Bond · XX0000000002");
  await page.getByLabel("Quote", { exact: true }).fill("98");
  await button("Save price").press("Enter");
  await expect(amount).toHaveText("1,530.00 EUR");

  await button("Add balance for Demo broker").press("Enter");
  await expect(page.getByLabel("Date", { exact: true })).toHaveValue("02/11/2026");
  await page.getByLabel("Balance", { exact: true }).fill("230");
  await button("Save cash snapshot").press("Enter");
  await expect(amount).toHaveText("1,760.00 EUR");
  await expect(page.getByText("0 missing values", { exact: true })).toBeVisible();
  await expect(page.getByText("98 % of nominal", { exact: true })).toBeVisible();
  for (const width of [390, 1100, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await noOverflow();
    const receipt = page.getByRole("region", { name: "Broker import result" });
    const breakdown = await receipt.getByText("Instruments 2 · Opening positions 2 · Prices added 1").boundingBox();
    const details = await button("View import details").boundingBox();
    expect(details!.y - (breakdown!.y + breakdown!.height)).toBeGreaterThanOrEqual(8);
    await page.screenshot({ path: testInfo.outputPath(`valuation-${width}.png`) });
  }

  let releaseFormats = () => {};
  const pendingFormats = new Promise<void>(resolve => { releaseFormats = resolve; });
  await page.route("**/api/import-formats", async route => {
    await pendingFormats;
    await route.continue();
  }, { times: 1 });
  try {
    await button("View import details").press("Enter");
    await button("Start another import").press("Enter");
    await expect(button("CSV file")).toBeDisabled();
  } finally {
    releaseFormats();
  }
  await expect(button("CSV file")).toBeFocused();
  await upload(page, "demo-portfolio.csv", csv);
  await accountSelect.selectOption(accountId);
  await button("Preview").click();
  await page.getByRole("row").filter({ hasText: "Demo Unsupported" }).getByRole("button", { name: "Exclude row" }).click();
  await button("Save reviewed import").click();
  await expect(totalFor("Records saved")).toHaveText("0");
  await expect(totalFor("Source rows skipped")).toHaveText("3");
  await button("Check value on 02/11/2026").click();
  await expect(amount).toHaveText("1,760.00 EUR");
  await page.getByLabel("Valuation date", { exact: true }).fill("03/11/2026");
  await button("Update valuation").click();
  await expect(page.getByText("As of 03/11/2026", { exact: true })).toBeVisible();
  await expect(page.getByText("Some prices or balances come from earlier dates.", { exact: true })).toBeVisible();
  await expect(amount).toHaveText("1,760.00 EUR");
  for (const [kind, count] of [["accounts", 1], ["instruments", 2], ["opening-positions", 2], ["prices", 2], ["cash", 1]] as const) {
    const response = await request.get(`/api/${kind}`);
    expect(await response.json()).toHaveLength(count);
  }
  expect(outsideRequests).toEqual([]);
});

test("Directa preview leaves records intact until a snapshot is saved", async ({ page, request }, testInfo) => {
  const { a } = await seed(request, "opening-directa");
  await openApp(page);
  await openBrokerImport(page);
  const notes = page.locator("summary").filter({ hasText: /^Import notes$/ });
  const instructions = page.getByText('select "Export as CSV"', { exact: false });
  await expect(instructions).toBeHidden();
  await notes.click();
  await expect(instructions).toBeVisible();
  await notes.click();
  await upload(page, "portfolio.csv", [
    "Data estrazione : 2024/12/12 16:55:14;;;;;;",
    "",
    "Strumento;Ticker;Isin;Prezzo;Quantita;Valore di carico;Valore attuale;Divisa",
    "New World ETF;TNEW;IE00B4L5Y983;43,25;3;120,45;129,75;EUR",
    "New World ETF;TNEW2;IE00B4L5Y983;45,50;2;40,12;91,00;EUR",
  ].join("\n"));
  await expect(page.getByRole("combobox", { name: "Import format", exact: true })).toHaveValue("directa");
  await page.getByRole("combobox", { name: "Broker account", exact: true }).selectOption(a.id);
  await expect(page.getByLabel("Opening date", { exact: true })).toHaveValue("12/12/2024");
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(page.getByRole("button", { name: "Save reviewed import" })).toBeDisabled();
  await page.getByRole("button", { name: "Create instrument", exact: true }).click();
  await page.getByRole("combobox", { name: "Asset type", exact: true }).selectOption("etf");
  await page.getByRole("combobox", { name: "Quotation", exact: true }).selectOption("per-unit");
  await page.getByRole("button", { name: "Apply instrument decision" }).click();
  const quote = page.getByRole("combobox", { name: "Price observation on 12/12/2024", exact: true });
  await test.step("keep the complete quote choice and its actions aligned", async () => {
    const cell = page.getByRole("cell").filter({ has: quote });
    const apply = cell.getByRole("button", { name: "Apply price choice" });
    const exclude = cell.getByRole("button", { name: "Exclude row" });
    for (const viewport of [{ width: 1440, height: 900 }, { width: 1100, height: 900 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport);
      await cell.scrollIntoViewIfNeeded();
      await quote.focus();
      await expect(quote).toHaveValue("skip");
      await page.screenshot({ path: testInfo.outputPath(`broker-review-${viewport.width}.png`) });
      await expect(quote).toBeInViewport({ ratio: 1 });
      for (const name of ["Row", "Result", "Actions"]) {
        const header = page.getByRole("columnheader", { name, exact: true });
        const headerFits = await header.evaluate(heading => {
          const text = document.createRange();
          text.selectNodeContents(heading);
          return text.getClientRects().length === 1;
        });
        expect(headerFits, `${name} column heading fits at ${viewport.width}px`).toBe(true);
      }
      expect(await page.evaluate(() => {
        const documentRoot = document.documentElement;
        return documentRoot.scrollWidth === documentRoot.clientWidth;
      })).toBe(true);
      const field = (await quote.boundingBox())!;
      const applyButton = (await apply.boundingBox())!;
      const excludeButton = (await exclude.boundingBox())!;
      expect(applyButton.y - (field.y + field.height)).toBeGreaterThanOrEqual(8);
      expect(excludeButton.y - (applyButton.y + applyButton.height)).toBeGreaterThanOrEqual(8);
      expect(applyButton.x).toBeCloseTo(field.x);
      expect(excludeButton.x).toBeCloseTo(field.x);
      const labelFits = await quote.evaluate((select: HTMLSelectElement) => {
        const style = getComputedStyle(select);
        const context = document.createElement("canvas").getContext("2d")!;
        context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const textWidth = context.measureText(select.selectedOptions[0].text).width;
        const arrowWidth = parseFloat(style.fontSize);
        return textWidth + parseFloat(style.paddingLeft) + arrowWidth <= select.clientWidth;
      });
      expect(labelFits).toBe(true);
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
  });
  await quote.selectOption("5");
  await page.getByRole("button", { name: "Apply price choice" }).click();
  await expect(page.getByRole("button", { name: "Save reviewed import" })).toBeEnabled();

  const before = await request.get("/api/opening-positions");
  expect(before.ok()).toBe(true);
  expect((await before.json()).some((position: { accountId: string }) => position.accountId === a.id)).toBe(false);

  await page.getByRole("button", { name: "Save reviewed import" }).click();
  await page.getByRole("button", { name: "View opening positions" }).click();
  const row = page.getByRole("row").filter({ hasText: a.name });
  await expect(row).toContainText("New World ETF");
  await expect(row).toContainText("160.57");
  await expect(row).toContainText("portfolio.csv");
  await row.getByRole("button", { name: "Edit opening position" }).click();
  await page.getByLabel("Remaining cost (EUR)").fill("121.25");
  await page.getByLabel("Source reference", { exact: true }).fill("Directa archive, December 2024");
  await page.getByRole("button", { name: "Save opening position" }).click();
  await expect(row).toContainText("121.25");
  await expect(row).toContainText("Directa archive, December 2024");

  await openDestination(page, "Overview");
  const holding = page.getByRole("listitem").filter({ hasText: "New World ETF" });
  await expect(holding).toContainText("227.50 EUR");
});

test("Directa reviews Prezzo for a tracked holding when Valore attuale uses Bid", async ({ page, request }) => {
  const { a, i } = await seed(request, "directa-price");
  const instruments = [i];
  for (const suffix of ["no-market-match", "missing"]) {
    const response = await request.post("/api/instruments", { data: {
      name: `Directa ${suffix}`, isin: `DIRECTA-${suffix}`, assetType: "etf", quotation: "per-unit",
    } });
    expect(response.ok()).toBe(true);
    instruments.push(await response.json());
  }
  for (const instrument of instruments) {
    const response = await request.post("/api/transactions", { data: {
      accountId: a.id, instrumentId: instrument.id, date: "2024-12-10", action: "buy", quantity: "3", quote: "40", fee: "0",
    } });
    expect(response.ok()).toBe(true);
  }

  const csv = [
    "Data estrazione : 2024/12/12 16:55:14;;;;;;",
    "Strumento;Ticker;Isin;Prezzo;Quantita;Valore di carico;Valore attuale;Bid;Divisa",
    `${i.name};VALID;${i.isin};43,25;3;120;129,60;43,20;EUR`,
    `${instruments[1].name};NO-MATCH;${instruments[1].isin};43,25;3;120;50;-;EUR`,
    `${instruments[2].name};MISSING;${instruments[2].isin};;3;120;;-;EUR`,
  ].join("\n");

  await openApp(page);
  await openBrokerImport(page);
  await upload(page, "portfolio.csv", csv);
  await page.getByRole("combobox", { name: "Broker account", exact: true }).selectOption(a.id);
  await page.getByLabel("Price observation date", { exact: true }).fill("13/12/2024");
  await page.getByRole("button", { name: "Preview", exact: true }).click();

  const matched = page.getByRole("row").filter({ hasText: i.name });
  await expect(matched).toContainText("Matches existing holding");
  await expect(matched).toContainText("Add price for 13/12/2024");
  const noMarketMatch = page.getByRole("row").filter({ hasText: instruments[1].name });
  await expect(noMarketMatch).toContainText("Matches existing holding");
  await expect(noMarketMatch).toContainText("Add price for 13/12/2024");
  const missing = page.getByRole("row").filter({ hasText: instruments[2].name });
  await expect(missing).toContainText("Matches existing holding");
  await expect(missing).toContainText("Directa did not report a price in Prezzo for this row.");
  await expect(missing.getByRole("combobox")).toHaveCount(0);

  await matched.getByRole("combobox", { name: "Price observation on 13/12/2024" }).selectOption("3");
  await matched.getByRole("button", { name: "Apply price choice" }).click();
  await expect(page.getByText("Ready to save 0 instruments, 0 opening positions, 0 transactions, 1 price observations, 0 price replacements. 3 source rows, 2 to skip.")).toBeVisible();
  await page.getByRole("button", { name: "Save reviewed import" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Prices added 1" })).toBeVisible();
  const response = await request.get("/api/prices");
  expect(response.ok()).toBe(true);
  expect(await response.json()).toContainEqual(expect.objectContaining({ instrumentId: i.id, date: "2024-12-13", quote: "43.25" }));
});

test("custom opening mappings survive Back and can be saved for another file", async ({ page, request }) => {
  const { a, i } = await seed(request, "opening-custom");
  await openApp(page);
  await openBrokerImport(page);
  const csv = `Security;Units;Book Cost;Source price\n${i.isin};5,5;12,34;\n${i.isin};1;;n/a`;
  await upload(page, "custom.csv", csv);
  await page.getByRole("combobox", { name: "Record type", exact: true }).selectOption("openingPositions");
  await page.getByRole("combobox", { name: "Decimal separator", exact: true }).selectOption(",");
  await page.getByRole("combobox", { name: "ISIN", exact: true }).selectOption("Security");
  await page.getByRole("combobox", { name: "Quantity or nominal amount", exact: true }).selectOption("Units");
  await page.getByRole("combobox", { name: "Remaining cost", exact: true }).selectOption("Book Cost");
  await page.getByRole("combobox", { name: "Quote", exact: true }).selectOption("Source price");
  await page.getByRole("combobox", { name: "Broker account", exact: true }).selectOption(a.id);
  await page.getByLabel("Opening date", { exact: true }).fill("12/12/2024");
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(page.getByRole("alert")).toBeFocused();
  await expect(page.getByText("This row has no usable source quote.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save reviewed import" })).toBeDisabled();
  await page.getByLabel("Remaining cost for row 3 (EUR)").fill("0");
  await page.getByRole("button", { name: "Confirm cost" }).click();
  await page.getByRole("button", { name: "All rows" }).click();
  await expect(page.getByRole("table", { name: "Broker import preview" })).toContainText("12.34");
  await page.getByRole("button", { name: "Back to format" }).click();
  await expect(page.getByRole("combobox", { name: "Remaining cost", exact: true })).toHaveValue("Book Cost");
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await page.getByRole("button", { name: "Save reviewed import" }).click();
  await page.getByLabel("Format name", { exact: true }).fill("Custom browser holdings");
  const englishNotes = "Download the holdings export as CSV.";
  await page.getByLabel("Notes in English", { exact: false }).fill(englishNotes);
  await page.getByRole("button", { name: "Save import format", exact: true }).click();
  await expect(page.getByLabel("Format name", { exact: true })).toBeHidden();
  await page.getByRole("button", { name: "Check value on 12/12/2024", exact: true }).click();
  await expect(page.getByText("As of 12/12/2024", { exact: true })).toBeVisible();
  await expect(page.getByText("Known subtotal", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "View import details", exact: true }).click();
  await page.getByRole("button", { name: "Start another import" }).click();
  await upload(page, "next.csv", csv);
  const selected = page.getByRole("combobox", { name: "Import format", exact: true }).locator("option:checked");
  await expect(selected).toHaveText("Custom browser holdings");
  await expect(page.getByRole("combobox", { name: "Broker account", exact: true })).toHaveValue("");

  await openDestination(page, "Settings");
  await page.getByRole("combobox", { name: "App language", exact: true }).selectOption("it");
  await page.getByRole("region", { name: "Backup e ripristino" }).getByRole("button", { name: "Importa CSV", exact: true }).click();
  await page.getByRole("button", { name: "CSV del broker", exact: true }).click();
  await page.locator("summary").filter({ hasText: /^Note di importazione$/ }).click();
  const importNotes = page.locator(".broker-import-notes");
  await expect(importNotes.getByText('seleziona "Esporta come CSV"')).toHaveAttribute("lang", "it");
  const english = importNotes.getByText(englishNotes, { exact: true });
  await expect(english).toBeVisible();
  await expect(english).toHaveAttribute("lang", "en");

  await page.locator("summary").filter({ hasText: /^Formati di importazione salvati$/ }).click();
  await page.getByRole("combobox", { name: "Formati di importazione salvati", exact: true }).selectOption({ label: "Custom browser holdings" });
  const italianNotes = "Scarica il portafoglio come CSV.";
  const italianInput = page.getByLabel("Note in italiano", { exact: false });
  const englishInput = page.getByLabel("Note in inglese", { exact: false });
  const saveChanges = page.getByRole("button", { name: "Salva modifiche al formato", exact: true });
  const italian = importNotes.getByText(italianNotes, { exact: true });
  await italianInput.fill(italianNotes);
  await saveChanges.click();
  await expect(italian).toHaveAttribute("lang", "it");
  await expect(english).toBeHidden();
  await italianInput.clear();
  await englishInput.clear();
  await saveChanges.click();
  await expect(italian).toBeHidden();
  await expect(importNotes).not.toContainText("Custom browser holdings");
});
