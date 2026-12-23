import test from "node:test";
import assert from "node:assert/strict";
import {
  pensionsAt,
  changePension,
  pensionDraft,
  pensionDifference,
  type PensionFund,
} from "@financial-life/domain/pensions";
import { validateTargets } from "@financial-life/domain/planning";
import { openDatabase, migrate } from "@financial-life/data/node/db";
import {
  createBackup,
  previewRestore,
  restoreBackup,
  checksum,
} from "@financial-life/data/node/backups";
import {
  pensionPreferences,
  setPensionPreference,
  listPensions,
  savePension,
} from "@financial-life/data/portable/pensions";
import {
  initializeReplica,
  enrollReplica,
  freezeChanges,
} from "../packages/sync/src/local.ts";
import {
  realizedProfitLoss,
  wealthSeries,
  portfolioOverviewAt,
  historyRange,
  holdingsAt,
} from "@financial-life/data/portable/reports";
import { allocationGroups } from "@financial-life/domain/allocation";
import Database from "better-sqlite3";
import { migrations } from "@financial-life/data/migrations";
import { investmentReturns } from "@financial-life/data/portable/returns";
import {
  contributionPlan,
  savePlanningConfiguration,
} from "@financial-life/data/portable/planning";

const first = {
  date: "2025-01-01",
  contributions: "20000",
  value: "18000",
  withdrawals: "5000",
};
const fund: PensionFund = {
  id: "a",
  name: "A",
  provider: "",
  notes: "",
  closedOn: null,
  snapshots: [first],
};
test("withdrawals affect the difference but never increase assets", () => {
  assert.deepEqual(pensionDifference(first), {
    difference: "3000",
    percentage: "15",
  });
  assert.deepEqual(pensionDifference({ ...first, contributions: "0" }), {
    difference: "23000",
    percentage: null,
  });
});
test("carry forward only known balances, sum before dividing and exclude closures from their date", () => {
  const closed = {
    ...fund,
    closedOn: "2025-04-01",
    snapshots: [
      first,
      { ...first, date: "2025-04-01", withdrawals: "23000", value: "0" },
    ],
  };
  const second = {
    ...fund,
    id: "b",
    snapshots: [
      {
        ...first,
        date: "2025-03-01",
        contributions: "10000",
        value: "11500",
        withdrawals: "0",
      },
    ],
  };
  const funds = [closed, second];
  assert.equal(pensionsAt(funds, "2024-12-31").rows.length, 0);
  assert.equal(pensionsAt(funds, "2025-02-28").value, "18000");
  const march = pensionsAt(funds, "2025-03-31");
  assert.equal(march.value, "29500");
  assert.equal(march.percentage, "15");
  assert.equal(march.rows[0].snapshot.date, first.date);
  assert.equal(pensionsAt(funds, "2025-04-01").contributions, "10000");
});
const today = "2025-05-01";
test("snapshot defaults come from strictly earlier dates and corrections check both neighbors", () => {
  const later = { ...first, date: today, contributions: "25000" };
  const current = { ...fund, snapshots: [first, later] };
  assert.deepEqual(pensionDraft(current, today), {
    date: today,
    contributions: "20000",
    withdrawals: "5000",
    value: "",
  });
  const save = {
    kind: "save" as const,
    snapshot: { ...first, date: "2025-02-01", value: "0" },
  };
  assert.equal(changePension(current, save, today).snapshots.length, 3);
  for (const patch of [
    { date: today },
    { date: "2026-01-01" },
    { value: "-1" },
    { contributions: "" },
    { withdrawals: "-1" },
  ])
    assert.throws(() =>
      changePension(
        current,
        { ...save, snapshot: { ...save.snapshot, ...patch } },
        today,
      ),
    );
  for (const patch of [{ contributions: "26000" }, { withdrawals: "0" }]) {
    const edit = { ...save, snapshot: { ...save.snapshot, ...patch } };
    assert.throws(() => changePension(current, edit, today), /decrease/);
    assert.equal(
      changePension(current, { ...edit, confirmed: true }, today).snapshots
        .length,
      3,
    );
  }
});
test("close adds only the final withdrawal once, protects the closing entry and allows reopening", () => {
  const close = {
    kind: "close" as const,
    date: today,
    finalWithdrawal: "18000",
  };
  const closed = changePension(fund, close, today);
  assert.equal(closed.closedOn, today);
  assert.deepEqual(closed.snapshots.at(-1), {
    ...first,
    date: today,
    value: "0",
    withdrawals: "23000",
  });
  assert.throws(() => changePension(closed, close, today));
  assert.throws(() =>
    changePension(closed, { kind: "delete", date: today }, today),
  );
  const reopened = changePension(closed, { kind: "reopen" }, today);
  assert.equal(reopened.closedOn, null);
  assert.equal(
    changePension(reopened, { kind: "delete", date: today }, today).snapshots
      .length,
    1,
  );
  assert.equal(
    changePension(fund, { ...close, date: first.date }, today).snapshots.length,
    1,
  );
});
test("pension changes sync, round trip and default to empty in legacy backups", () => {
  const db = openDatabase(":memory:"),
    target = openDatabase(":memory:"),
    config = { staleDays: 7, priceDateGapDays: 7 };
  try {
    initializeReplica(db);
    enrollReplica(
      db,
      { datasetId: "p", generationId: "g" },
      createBackup(db, config),
    );
    assert.throws(() => savePension(db, { kind: "fund", name: " " }));
    const { id } = savePension(db, { kind: "fund", name: " A " });
    savePension(db, { kind: "save", id, snapshot: first });
    savePension(db, {
      kind: "close",
      id,
      date: today,
      finalWithdrawal: "18000",
    });
    const backup = createBackup(db, config);
    const changes = JSON.stringify(freezeChanges(db));
    assert.match(changes, /pension_snapshots/);
    assert.match(changes, /pension_funds/);
    const preview = previewRestore(target, backup, config);
    restoreBackup(target, backup, config, preview.token, "round-trip");
    assert.deepEqual(listPensions(target), listPensions(db));
    backup.data.pension_snapshots.pop();
    backup.checksum = checksum(backup);
    assert.throws(() => previewRestore(target, backup, config));
    delete backup.data.pension_funds;
    delete backup.data.pension_snapshots;
    backup.checksum = checksum(backup);
    restoreBackup(
      target,
      backup,
      config,
      previewRestore(target, backup, config).token,
      "legacy",
    );
    assert.deepEqual(listPensions(target), []);
  } finally {
    db.close();
    target.close();
  }
});
test("opt in separately per device and include only remaining balances in history and allocation", () => {
  const db = openDatabase(":memory:");
  try {
    assert.deepEqual(pensionPreferences(db), {
      overview: false,
      reports: false,
    });
    setPensionPreference(db, "reports", true);
    const { id } = savePension(db, { kind: "fund", name: "A" });
    savePension(db, { kind: "save", id, snapshot: first });
    savePension(db, {
      kind: "close",
      id,
      date: today,
      finalWithdrawal: "18000",
    });
    assert.equal(portfolioOverviewAt(db, first.date).report.total, null);
    assert.equal(
      portfolioOverviewAt(db, first.date, true).report.total,
      "18000",
    );
    const filter = { includeCash: true, includePensions: true };
    assert.equal(historyRange(db, filter).from, first.date);
    const report = holdingsAt(db, "2025-03-01", filter);
    assert.equal(report.pensions?.[0].date, first.date);
    assert.equal(allocationGroups(report, "exposure")[0].percentage, "100");
    assert.equal(report.investmentValue, "0");
    assert.deepEqual(
      wealthSeries(db, "2025-04-30", today, filter).map((p) => p.total),
      ["18000", "0"],
    );
    assert.deepEqual(pensionPreferences(db), {
      overview: false,
      reports: true,
    });
    assert.equal(
      createBackup(db, { staleDays: 7, priceDateGapDays: 7 }).data
        .pension_preferences,
      undefined,
    );
  } finally {
    db.close();
  }
});

test("upgrade a cash-only v17 vault and count opted-in pension balances once", () => {
  const db = new Database(":memory:");
  try {
    migrate(
      db,
      migrations.filter((m) => m.version <= 17),
    );
    db.exec(
      "INSERT INTO accounts(id,name,institution,kind) VALUES('a','Cash','Bank','bank'); INSERT INTO cash_snapshots VALUES('a','2025-01-01','50000')",
    );
    migrate(db);
    assert.deepEqual(listPensions(db), []);
    for (const value of ["18000", "5500"]) {
      const { id } = savePension(db, { kind: "fund", name: value });
      savePension(db, {
        id,
        kind: "save",
        snapshot: { date: today, value, contributions: "0" },
      });
    }
    assert.equal(portfolioOverviewAt(db, today).report.total, "50000");
    const report = portfolioOverviewAt(db, today, true).report;
    assert.equal(report.total, "73500");
    assert.equal(report.cashValue, "50000");
    assert.equal(report.pensionValue, "23500");
    assert.equal(report.unrealizedProfitLoss, "0");
    assert.equal(report.investmentValue, "0");
    assert.equal(
      portfolioOverviewAt(db, first.date, true).report.total,
      "50000",
    );
  } finally {
    db.close();
  }
});
test("a confirmed cumulative correction does not prevent same-day closure or value-only changes", () => {
  const corrected = { ...first, date: today, contributions: "18000" };
  const current = changePension(
    fund,
    { kind: "save", snapshot: corrected, confirmed: true },
    today,
  );
  const valueOnly = changePension(
    current,
    {
      kind: "save",
      snapshot: { ...corrected, value: "17000" },
      original: today,
    },
    today,
  );
  const closed = changePension(
    valueOnly,
    { kind: "close", date: today, finalWithdrawal: "17000" },
    today,
  );
  assert.equal(closed.snapshots.at(-1)?.withdrawals, "22000");
});

test("opted-in pensions leave returns, profit and contribution plans unchanged", () => {
  const db = openDatabase(":memory:");
  try {
    db.exec(`INSERT INTO accounts(id,name,institution,kind) VALUES('a','Broker','Bank','broker');
 INSERT INTO instruments(id,name,asset_type,quotation,exposure) VALUES('i','ETF','etf','per-unit','equity');
 INSERT INTO transactions(id,account_id,instrument_id,date,within_day_order,action,quantity,quote,fee) VALUES('b','a','i','2025-01-01',1,'buy','2','100','0'),('s','a','i','2025-02-01',1,'sell','1','105','0');
 INSERT INTO prices(instrument_id,date,quote) VALUES('i','2025-04-30','120');`);
    savePlanningConfiguration(db, {
      accountIds: ["a"],
      targets: validateTargets({ equity: "100" }),
    });
    const filter = { includePensions: true, includeCash: false };
    const metrics = () => ({
      returns: investmentReturns(db, first.date, today, filter),
      realized: realizedProfitLoss(db, first.date, today, filter),
      plan: contributionPlan(db, today, "50"),
      unrealized: holdingsAt(db, today, filter).unrealizedProfitLoss,
    });
    const before = metrics();
    assert.equal(before.unrealized, "20");
    assert.equal(before.realized.total.profitLoss, "5");
    assert.equal(before.plan.currentTotal, "120");
    const { id } = savePension(db, { kind: "fund", name: "Plan" });
    savePension(db, { id, kind: "save", snapshot: first });
    assert.deepEqual(metrics(), before);
    assert.equal(holdingsAt(db, today, filter).total, "18120");
  } finally {
    db.close();
  }
});
