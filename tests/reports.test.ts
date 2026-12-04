import { test } from "node:test";
import assert from "node:assert/strict";
import { openDatabase } from "@financial-life/data/node/db";
import { holdingsAt, wealthSeries, comparePeriod } from "@financial-life/data/node/reports";
import { portfolioOverviewAt } from "@financial-life/data/portable/reports";
import { samplePortfolio } from "@financial-life/domain/sample-portfolio";
import { createMetadata, saveBatch, mutateRecord } from "@financial-life/data/node/records";
import { createAuthenticatedApi } from "./helpers/authenticated-api.ts";
import { history } from "./fixtures/history.ts";
const all = { includeCash: true };
test("the fictional sample matches the production valuation and its source records", t => {
  const db = openDatabase(":memory:");
  t.after(() => db.close());
  const account = createMetadata(db, "accounts", { name: "Demo broker", institution: "Example Finance", kind: "broker" });
  const instrument = createMetadata(db, "instruments", { name: "Demo World ETF", assetType: "etf", exposure: "equity", quotation: "per-unit" });
  saveBatch(db, { kind: "transactions", rows: [
    { accountId: account.id, instrumentId: instrument.id, date: "2026-11-01", action: "buy", quantity: "5", quote: "100", fee: "0" },
  ] });
  saveBatch(db, { kind: "prices", rows: [{ instrumentId: instrument.id, date: "2026-11-02", quote: "110" }] });
  saveBatch(db, { kind: "cash", rows: [{ accountId: account.id, date: "2026-11-01", balance: "230" }] });

  const { state, report } = portfolioOverviewAt(db, "2026-11-02");
  assert.equal(state, "complete");
  assert.equal(report.total, "780");
  assert.equal(report.cashValue, "230");
  assert.equal(report.investmentValue, "550");
  assert.deepEqual(samplePortfolio, {
    date: report.date,
    accountName: report.cash[0].accountName,
    total: report.total,
    cash: { date: report.cash[0].sourceDate, balance: report.cashValue },
    investment: {
      name: report.holdings[0].instrumentName,
      quantity: report.holdings[0].quantity,
      priceDate: report.holdings[0].priceDate,
      quote: report.holdings[0].quote,
      value: report.investmentValue,
    },
  });
});
function setup() {
  const db = openDatabase(":memory:");
  db.exec(
    "INSERT INTO accounts(id,name,institution,kind) VALUES('a','Broker','Bank','broker'); INSERT INTO instruments(id,name,asset_type,quotation) VALUES('i','ETF','etf','per-unit')",
  );
  saveBatch(
    db,
    {
      kind: "transactions",
      rows: history.map(({ id, withinDayOrder, ...row }) => row),
    },
    false,
  );
  // Model legacy history whose transactions have no corresponding observations.
  db.exec("DELETE FROM prices");
  return db;
}

test("Overview needs a transaction or cash snapshot to start valuation history", t => {
  const db = openDatabase(":memory:");
  t.after(() => db.close());
  const empty = portfolioOverviewAt(db, "2024-05-01");
  assert.equal(empty.state, "setup");
  assert.equal(empty.report.total, null);

  const account = createMetadata(db, "accounts", { name: "Bank", institution: "Bank", kind: "bank" });
  const instrument = createMetadata(db, "instruments", { name: "ETF", assetType: "etf", quotation: "per-unit" });
  saveBatch(db, { kind: "prices", rows: [{ instrumentId: instrument.id, date: "2024-01-01", quote: "8" }] });

  const { state, firstRecordedDate, report } = portfolioOverviewAt(db, "2024-05-01");
  assert.equal(state, "setup");
  assert.equal(firstRecordedDate, null);
  assert.equal(report.total, null);
  assert.equal(report.knownSubtotal, "0");

  saveBatch(db, { kind: "cash", rows: [{ accountId: account.id, date: "2024-04-04", balance: "0" }] });
  saveBatch(db, { kind: "transactions", rows: [
    { accountId: account.id, instrumentId: instrument.id, date: "2024-04-05", action: "buy", quantity: "1", quote: "8", fee: "0" },
  ] });
  const before = portfolioOverviewAt(db, "2024-04-03");
  assert.equal(before.state, "before-history");
  assert.equal(before.firstRecordedDate, "2024-04-04");
  assert.equal(before.report.total, null);
  assert.equal(before.report.knownSubtotal, "0");
  assert.equal(before.report.cash[0].sourceDate, null);

  const zero = portfolioOverviewAt(db, "2024-04-04");
  assert.equal(zero.state, "complete");
  assert.equal(zero.report.total, "0");
  assert.equal(zero.report.knownSubtotal, "0");
  assert.equal(zero.report.cash[0].sourceDate, "2024-04-04");
});

test("Overview starts history when a recorded value can first enter the tracked scope", t => {
  const db = openDatabase(":memory:");
  t.after(() => db.close());
  const closed = createMetadata(db, "accounts", {
    name: "Closed bank", institution: "Bank", kind: "bank", trackingEnd: "2023-12-31",
  });
  saveBatch(db, { kind: "cash", rows: [{ accountId: closed.id, date: "2024-01-01", balance: "99" }] });
  assert.equal(portfolioOverviewAt(db, "2024-02-01").state, "setup");

  const bank = createMetadata(db, "accounts", {
    name: "Tracked bank", institution: "Bank", kind: "bank", trackingStart: "2024-03-01",
  });
  saveBatch(db, { kind: "cash", rows: [{ accountId: bank.id, date: "2024-02-01", balance: "25" }] });
  const before = portfolioOverviewAt(db, "2024-02-29");
  assert.equal(before.state, "before-history");
  assert.equal(before.firstRecordedDate, "2024-03-01");
  assert.equal(before.report.total, null);

  const start = portfolioOverviewAt(db, "2024-03-01");
  assert.equal(start.state, "complete");
  assert.equal(start.report.total, "25");
  assert.equal(start.report.cash[0].sourceDate, "2024-02-01");
});

test("Overview keeps cash entry optional when an existing broker does not track it", t => {
  const db = openDatabase(":memory:");
  t.after(() => db.close());
  assert.equal(portfolioOverviewAt(db, "2024-04-01").canStartWithCash, true);
  createMetadata(db, "accounts", { name: "Broker", institution: "Broker", kind: "broker", holdsCash: false });
  const overview = portfolioOverviewAt(db, "2024-04-01");
  assert.equal(overview.state, "setup");
  assert.equal(overview.canStartWithCash, false);
});

test("Overview shows the known value when a cash snapshot is missing", async t => {
  const db = setup(), { app, inject } = await createAuthenticatedApi({ db });
  t.after(async () => { await app.close(); db.close(); });
  saveBatch(db, { kind: "prices", rows: [{ instrumentId: "i", date: "2024-03-01", quote: "8" }] });

  const url = "/api/reports/overview?date=2024-04-01";
  assert.equal((await app.inject({ url, headers: { host: "localhost" } })).statusCode, 401);
  const response = await inject(url);
  assert.equal(response.statusCode, 200);
  const { state, firstRecordedDate, report } = response.json();
  assert.equal(state, "incomplete");
  assert.equal(firstRecordedDate, "2024-01-01");
  assert.equal(report.total, null);
  assert.equal(report.knownSubtotal, "120");
  assert.deepEqual(report.sources, [
    { component: "Broker · ETF", date: "2024-03-01" },
    { component: "Broker · Cash", date: null },
  ]);
  assert.equal((await inject("/api/reports/overview?date=2024-02-30")).statusCode, 422);
});

test("Overview keeps a fully sold holding at zero when cash tracking is off", t => {
  const db = setup();
  t.after(() => db.close());
  mutateRecord(db, "accounts", ["a"], { holdsCash: false });
  saveBatch(db, {
    kind: "transactions",
    rows: [{ accountId: "a", instrumentId: "i", date: "2024-04-01", action: "sell", quantity: "15", quote: "8", fee: "0" }],
  });
  mutateRecord(db, "prices", ["i", "2024-04-01"]);
  saveBatch(db, { kind: "cash", rows: [{ accountId: "a", date: "2020-01-01", balance: "99" }] });

  const { state, firstRecordedDate, report } = portfolioOverviewAt(db, "2024-04-01");
  assert.equal(state, "complete");
  assert.equal(firstRecordedDate, "2024-01-01");
  assert.equal(report.total, "0");
  assert.equal(report.knownSubtotal, "0");
  assert.deepEqual(report.sources, []);
  assert.deepEqual(report.missing, []);
});
test("holdings use eligible price and cash independently with explicit source dates", () => {
  const db = setup();
  try {
    saveBatch(db, {
      kind: "prices",
      rows: [
        { instrumentId: "i", date: "2024-03-01", quote: "8" },
        { instrumentId: "i", date: "2024-05-01", quote: "100" },
      ],
    });
    saveBatch(db, {
      kind: "cash",
      rows: [{ accountId: "a", date: "2024-01-01", balance: "0" }],
    });
    const report = holdingsAt(db, "2024-04-01", all);
    assert.equal(report.total, "120");
    assert.equal(report.holdings[0].remainingCost, "97.5");
    assert.equal(report.holdings[0].value, "120");
    assert.equal(report.holdings[0].unrealizedProfitLoss, "22.5");
    assert.equal(report.holdings[0].priceDate, "2024-03-01");
    assert.equal(report.cash[0].sourceDate, "2024-01-01");
    assert.equal(holdingsAt(db, "2024-02-01", all).total, null);
    mutateRecord(db, "prices", ["i", "2024-03-01"], { quote: "9" });
    assert.equal(holdingsAt(db, "2024-04-01", all).total, "135");
    mutateRecord(db, "cash", ["a", "2024-01-01"], { balance: "-5" });
    assert.equal(holdingsAt(db, "2024-04-01", all).total, "130");
  } finally {
    db.close();
  }
});
test("missing observations remain incomplete, zero holdings need no price", () => {
  const db = setup();
  try {
    const missing = holdingsAt(db, "2024-03-01", all);
    assert.equal(missing.complete, false);
    assert.equal(missing.total, null);
    assert.equal(missing.knownSubtotal, "0");
    assert.equal(missing.cash[0].value, null);
    assert.equal(
      comparePeriod(db, "2024-01-01", "2024-03-01", all).absoluteChange,
      null,
    );
    saveBatch(db, {
      kind: "transactions",
      rows: [
        {
          accountId: "a",
          instrumentId: "i",
          date: "2024-04-01",
          action: "redemption",
          quantity: "15",
          quote: "0",
          fee: "0",
          actualTotal: null,
        },
      ],
    });
    mutateRecord(db, "prices", ["i", "2024-04-01"]);
    const zero = holdingsAt(db, "2024-04-01", { includeCash: false });
    assert.equal(zero.total, "0");
    assert.equal(zero.holdings[0].value, "0");
    assert.equal(zero.holdings[0].priceDate, null);
    assert.equal(
      comparePeriod(db, "2024-04-01", "2024-04-02", { includeCash: false })
        .percentageChange,
      null,
    );
  } finally {
    db.close();
  }
});
test("nominal quotations, separate account costs and tracking boundaries respect filters", () => {
  const db = setup();
  try {
    const b = createMetadata(db, "accounts", {
      name: "Second",
      institution: "B",
      kind: "broker",
      trackingStart: "2024-03-01",
      trackingEnd: "2024-03-31",
    });
    const bond = createMetadata(db, "instruments", {
      name: "Bond",
      assetType: "bond",
      quotation: "percentage",
    });
    saveBatch(db, {
      kind: "transactions",
      rows: [
        {
          accountId: b.id,
          instrumentId: bond.id,
          date: "2024-02-01",
          action: "buy",
          quantity: "10000",
          quote: "98",
          fee: "10",
          actualTotal: null,
        },
        {
          accountId: b.id,
          instrumentId: "i",
          date: "2024-02-01",
          action: "buy",
          quantity: "1",
          quote: "20",
          fee: "0",
          actualTotal: null,
        },
      ],
    });
    mutateRecord(db, "prices", [bond.id, "2024-02-01"], { quote: "98.5" });
    mutateRecord(db, "prices", ["i", "2024-02-01"], { quote: "8" });
    saveBatch(db, {
      kind: "cash",
      rows: [{ accountId: b.id, date: "2024-02-01", balance: "0" }],
    });
    const second = holdingsAt(db, "2024-03-01", { ...all, accountIds: [b.id] });
    assert.equal(
      second.holdings.find((h) => h.instrumentId === bond.id)!.value,
      "9850",
    );
    assert.equal(
      second.holdings.find((h) => h.instrumentId === "i")!.averageCost,
      "20",
    );
    assert.equal(
      holdingsAt(db, "2024-02-29", { ...all, accountIds: [b.id] }).total,
      "0",
    );
    assert.equal(
      holdingsAt(db, "2024-03-31", {
        ...all,
        accountIds: [b.id],
        assetTypes: ["bond"],
      }).total,
      "9850",
    );
    assert.equal(
      holdingsAt(db, "2024-04-01", { ...all, accountIds: [b.id] }).total,
      "0",
    );
    assert.equal(
      holdingsAt(db, "2024-03-01", { includeCash: false, accountIds: ["a"] })
        .holdings[0].averageCost,
      "6.5",
    );
  } finally {
    db.close();
  }
});
test("wealth series is end-of-day carried values and comparison is wealth change", () => {
  const db = openDatabase(":memory:");
  try {
    db.exec(
      "INSERT INTO accounts(id,name,institution,kind) VALUES('a','Cash','Bank','bank')",
    );
    saveBatch(db, {
      kind: "cash",
      rows: [
        { accountId: "a", date: "2024-01-02", balance: "100" },
        { accountId: "a", date: "2024-01-04", balance: "125" },
      ],
    });
    assert.deepEqual(
      wealthSeries(db, "2024-01-01", "2024-01-04", all).map((p) => p.total),
      [null, "100", "100", "125"],
    );
    const comparison = comparePeriod(db, "2024-01-02", "2024-01-04", all);
    assert.equal(comparison.absoluteChange, "25");
    assert.equal(comparison.percentageChange, "25");
    assert.throws(() => wealthSeries(db, "2024-01-04", "2024-01-01", all));
    assert.throws(() => holdingsAt(db, "2024-02-30", all));
  } finally {
    db.close();
  }
});
test("report API exposes filtered decimal results and rejects malformed ranges", async () => {
  const db = setup(),
    {app, inject} = await createAuthenticatedApi({ db });
  try {
    const response = await inject(
      "/api/reports/holdings?date=2024-03-01&includeCash=false&accountIds=a",
    );
    assert.equal(response.statusCode, 200);
    assert.equal(response.json().holdings[0].remainingCost, "97.5");
    assert.equal(
      (await inject("/api/reports/wealth?from=2024-04-01&to=2024-01-01"))
        .statusCode,
      422,
    );
  } finally {
    await app.close();
    db.close();
  }
});

test("daily timeline reads source collections once and preserves boundary-day values", () => {
  const db = openDatabase(":memory:");
  try {
    db.exec(`INSERT INTO accounts(id,name,institution,kind,tracking_start,tracking_end) VALUES('a','Main','Bank','broker','2024-01-02','2024-01-05');
 INSERT INTO instruments(id,name,asset_type,quotation) VALUES('i','ETF','etf','per-unit');
 INSERT INTO transactions(id,account_id,instrument_id,date,within_day_order,action,quantity,quote,fee) VALUES('buy','a','i','2024-01-02',1,'buy','3','1','0'),('sale','a','i','2024-01-04',1,'sell','1','2','0');
 INSERT INTO prices VALUES('i','2024-01-03','2'),('i','2024-01-05','3'),('i','2024-01-07','999');
 INSERT INTO cash_snapshots VALUES('a','2024-01-04','10');`);
    let reads = 0;
    const prepare = db.prepare.bind(db);
    db.prepare = ((sql: string) => {
      if (/^SELECT /i.test(sql)) reads++;
      return prepare(sql);
    }) as typeof db.prepare;
    const series = wealthSeries(db, "2024-01-01", "2024-01-06", {
      includeCash: true,
    });
    assert.deepEqual(
      series.map((p) => p.total),
      ["0", null, null, "14", "16", "0"],
    );
    assert.deepEqual(
      series[2].sources.map((s) => s.date),
      ["2024-01-03", null],
    );
    assert.deepEqual(
      series[4].sources.map((s) => s.date),
      ["2024-01-05", "2024-01-04"],
    );
    assert.ok(
      reads <= 6,
      `Read ${reads} collections; expected at most one read of each source collection per series`,
    );
    db.prepare = prepare;
    db.exec("UPDATE prices SET quote='4' WHERE date='2024-01-05'");
    assert.equal(
      wealthSeries(db, "2024-01-05", "2024-01-05", { includeCash: true })[0]
        .total,
      "18",
    );
  } finally {
    db.close();
  }
});


test("history range respects account, asset and cash filters and includes relevant observations", async t => {
  const db = openDatabase(":memory:"), {app, inject} = await createAuthenticatedApi({ db });
  t.after(async () => { await app.close(); db.close(); });
  db.exec(`INSERT INTO accounts(id,name,institution,kind) VALUES('a','A','Bank','broker'),('b','B','Bank','broker');
    INSERT INTO instruments(id,name,asset_type,quotation) VALUES('i','ETF','etf','per-unit'),('j','Bond','bond','per-unit'),('unused','Unused ETF','etf','per-unit');
    INSERT INTO transactions(id,account_id,instrument_id,date,within_day_order,action,quantity,quote,fee) VALUES('buy','a','i','2026-08-04',1,'buy','1','1','0'),('bond','b','j','2020-01-01',1,'buy','1','1','0');
    INSERT INTO prices VALUES('i','2026-07-01','2'),('i','2027-01-01','3'),('unused','2000-01-01','1');
    INSERT INTO cash_snapshots VALUES('a','2026-05-28','10'),('b','2010-01-01','1');`);
  const get = async (query: string) => {
    const response = await inject("/api/reports/history?" + query);
    assert.equal(response.statusCode, 200); return response.json();
  };
  assert.deepEqual(await get("accountIds=a"), { from: "2026-05-28", to: "2027-01-01" });
  assert.deepEqual(await get("accountIds=a&includeCash=false"), { from: "2026-07-01", to: "2027-01-01" });
  assert.deepEqual(await get("accountIds=a&assetTypes=bond&includeCash=false"), { from: null, to: null });
  assert.deepEqual(await get("accountIds=a&assetTypes=bond"), { from: "2026-05-28", to: "2026-05-28" });
  assert.deepEqual(await get("accountIds=missing"), { from: null, to: null });
});

test("cash-less accounts keep investments in complete reports without hiding genuine missing cash", async t => {
  const db = setup(), {app, inject} = await createAuthenticatedApi({ db });
  t.after(async () => { await app.close(); db.close(); });
  saveBatch(db, { kind: "prices", rows: [{ instrumentId: "i", date: "2024-03-01", quote: "8" }] });
  assert.equal(holdingsAt(db, "2024-03-01", all).complete, false);
  const update = await inject({ method: "PATCH", url: "/api/accounts/a", headers: { host: "localhost" }, payload: { holdsCash: false } });
  assert.equal(update.statusCode, 200);
  assert.equal(update.json().holdsCash, false);
  assert.equal((await inject("/api/accounts")).json()[0].holdsCash, false);
  const report = holdingsAt(db, "2024-03-01", all);
  assert.equal(report.complete, true); assert.equal(report.total, "120");
  assert.deepEqual(report.cash, []); assert.deepEqual(report.missing, []);
  assert.equal(wealthSeries(db, "2024-03-01", "2024-03-02", all)[1].total, "120");
  saveBatch(db, { kind: "cash", rows: [{ accountId: "a", date: "2000-01-01", balance: "99" }] });
  assert.equal(holdingsAt(db, "2024-03-01", all).total, "120");
  assert.equal((await inject("/api/reports/history")).json().from, "2024-01-01");
  const other = createMetadata(db, "accounts", { name: "Missing cash", institution: "Bank", kind: "bank" });
  assert.equal(other.holdsCash, true);
  assert.ok(holdingsAt(db, "2024-03-01", all).missing.includes("Missing cash snapshot: Missing cash"));
  assert.equal(holdingsAt(db, "2024-03-01", { ...all, accountIds: ["a"] }).complete, true);
  await inject({ method: "PATCH", url: "/api/accounts/a", headers: { host: "localhost" }, payload: { holdsCash: true } });
  assert.equal(holdingsAt(db, "2024-03-01", { ...all, accountIds: ["a"] }).total, "219");
});
