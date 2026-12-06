import { test } from "node:test";
import assert from "node:assert/strict";
import { openDatabase } from "@financial-life/data/node/db";
import { createAuthenticatedApi } from "./helpers/authenticated-api.ts";

test("the sample portfolio preference defaults to enabled and persists across API instances", async t => {
  const db = openDatabase(":memory:");
  t.after(() => db.close());
  const url = "/api/preferences/sample-portfolio";
  const first = await createAuthenticatedApi({ db });
  try {
    assert.deepEqual((await first.inject(url)).json(), { enabled: true });
    assert.equal((await first.inject({ method: "PUT", url, payload: { enabled: "false" } })).statusCode, 400);
    assert.deepEqual((await first.inject({ method: "PUT", url, payload: { enabled: false } })).json(), { enabled: false });
  } finally {
    await first.app.close();
  }
  const next = await createAuthenticatedApi({ db });
  try {
    assert.deepEqual((await next.inject(url)).json(), { enabled: false });
    assert.deepEqual((await next.inject({ method: "PUT", url, payload: { enabled: true } })).json(), { enabled: true });
  } finally {
    await next.app.close();
  }
});

async function setup() {
  const db = openDatabase(":memory:");
  const {app, inject} = await createAuthenticatedApi({ db });
  const call = async (
    method: string,
    url: string,
    payload?: unknown,
    headers: Record<string, string | undefined> = {},
  ) =>
    inject({
      method: method as any,
      url,
      payload: payload as any,
      headers: { host: "localhost", ...headers },
    });
  const account = (
    await call("POST", "/api/accounts", {
      name: "Broker",
      institution: "Bank",
      kind: "broker",
    })
  ).json();
  const instrument = (
    await call("POST", "/api/instruments", {
      name: "ETF",
      assetType: "etf",
      quotation: "per-unit",
    })
  ).json();
  const row = (patch: Record<string, unknown> = {}) => ({
    date: "2024-01-01",
    accountId: account.id,
    instrumentId: instrument.id,
    action: "buy",
    quantity: "10",
    quote: "5",
    fee: "7",
    actualTotal: null,
    note: "",
    ...patch,
  });
  return {
    db,
    app,
    call,
    account,
    instrument,
    row,
    close: async () => {
      await app.close();
      db.close();
    },
  };
}
test("API CRUD retains exact decimals and protects dependent metadata", async () => {
  const s = await setup();
  try {
    assert.ok(s.account.id);
    assert.ok(s.instrument.id);
    const created = await s.call(
      "POST",
      "/api/transactions",
      s.row({ quote: "5.7000" }),
    );
    assert.equal(created.statusCode, 201);
    const t = created.json();
    assert.equal(t.quote, "5.7000");
    assert.equal(t.withinDayOrder, 1);
    assert.equal(
      (
        await s.call("PATCH", "/api/instruments/" + s.instrument.id, {
          quotation: "percentage",
        })
      ).statusCode,
      409,
    );
    assert.equal(
      (await s.call("DELETE", "/api/accounts/" + s.account.id)).statusCode,
      409,
    );
    assert.equal(
      (await s.call("PATCH", "/api/transactions/" + t.id, { fee: "0" })).json()
        .fee,
      "0",
    );
    assert.equal(
      (
        await s.call("PATCH", `/api/prices/${s.instrument.id}/2024-01-01`, {
          quote: "8",
        })
      ).statusCode,
      200,
    );
    assert.equal(
      (
        await s.call("POST", "/api/cash", {
          accountId: s.account.id,
          date: "2024-01-01",
          balance: "-5.00",
        })
      ).statusCode,
      201,
    );
    assert.equal(
      (
        await s.call("PATCH", `/api/prices/${s.instrument.id}/2024-01-01`, {
          quote: "9",
        })
      ).statusCode,
      200,
    );
    assert.equal(
      (
        await s.call("PATCH", `/api/cash/${s.account.id}/2024-01-01`, {
          balance: "0",
        })
      ).statusCode,
      200,
    );
    assert.equal(
      (await s.call("GET", "/api/transactions?from=2025-01-01")).json().length,
      0,
    );
    for (const url of [
      `/api/transactions/${t.id}`,
      `/api/prices/${s.instrument.id}/2024-01-01`,
      `/api/cash/${s.account.id}/2024-01-01`,
      `/api/instruments/${s.instrument.id}`,
      `/api/accounts/${s.account.id}`,
    ])
      assert.equal((await s.call("DELETE", url)).statusCode, 204, url);
    assert.equal(
      (await s.call("DELETE", "/api/transactions/absent")).statusCode,
      404,
    );
  } finally {
    await s.close();
  }
});
test("API rejects malformed dates, financial numbers, unknown fields, currency and unsafe writes", async () => {
  const s = await setup();
  try {
    for (const patch of [
      { quantity: 2 },
      { quote: "1,2" },
      { quantity: "0" },
      { fee: "-1" },
      { date: "2024-02-30" },
      { currency: "USD" },
      { unexpected: true },
      { instrumentId: "missing" },
    ])
      assert.ok(
        (await s.call("POST", "/api/transactions", s.row(patch))).statusCode >=
          400,
        JSON.stringify(patch),
      );
    assert.equal(
      (
        await s.call("POST", "/api/accounts", {
          name: "Bad",
          institution: "X",
          kind: "bank",
          trackingStart: "2025-01-01",
          trackingEnd: "2024-01-01",
        })
      ).statusCode,
      422,
    );
    for (const headers of [
      { host: "evil.example" },
      { origin: "https://evil.example" },
      { "sec-fetch-site": "cross-site" },
    ])
      assert.equal(
        (await s.call("POST", "/api/transactions", s.row(), headers))
          .statusCode,
        403,
      );
    assert.equal(
      (
        await s.call("POST", "/api/transactions", "not-json", {
          "content-type": "text/plain",
        })
      ).statusCode,
      415,
    );
    assert.equal(
      (
        await s.call("POST", "/api/transactions", s.row(), {
          host: "localhost",
          origin: "http://localhost",
        })
      ).statusCode,
      201,
    );
  } finally {
    await s.close();
  }
});
test("historical edits and deletions revalidate both holdings and roll back on overselling", async () => {
  const s = await setup();
  try {
    const buy = (await s.call("POST", "/api/transactions", s.row())).json();
    const sale = (
      await s.call(
        "POST",
        "/api/transactions",
        s.row({ date: "2024-02-01", action: "sell", quantity: "10" }),
      )
    ).json();
    const other = (
      await s.call("POST", "/api/accounts", {
        name: "Other",
        institution: "B",
        kind: "broker",
      })
    ).json();
    const before = (await s.call("GET", "/api/transactions")).json();
    for (const patch of [
      { quantity: "9" },
      { accountId: other.id },
      { date: "2024-03-01" },
    ]) {
      const response = await s.call(
        "PATCH",
        "/api/transactions/" + buy.id,
        patch,
      );
      assert.equal(response.statusCode, 422);
      assert.equal(response.json().errors[0].conflictingTransactionId, sale.id);
      assert.deepEqual(
        (await s.call("GET", "/api/transactions")).json(),
        before,
      );
    }
    assert.equal(
      (await s.call("DELETE", "/api/transactions/" + buy.id)).statusCode,
      422,
    );
    assert.deepEqual((await s.call("GET", "/api/transactions")).json(), before);
  } finally {
    await s.close();
  }
});
test("same-day reorder is explicit, complete and atomic", async () => {
  const s = await setup();
  try {
    const records = [];
    for (const patch of [
      { fee: "0" },
      { action: "sell", quantity: "5", fee: "0" },
      { quote: "7", fee: "0" },
    ])
      records.push(
        (await s.call("POST", "/api/transactions", s.row(patch))).json(),
      );
    const order = {
      accountId: s.account.id,
      instrumentId: s.instrument.id,
      date: "2024-01-01",
      transactionIds: [records[0].id, records[2].id, records[1].id],
    };
    assert.equal(
      (await s.call("PUT", "/api/transactions/order", order)).statusCode,
      200,
    );
    const before = (await s.call("GET", "/api/transactions")).json();
    assert.deepEqual(
      before.map((t: any) => t.id),
      order.transactionIds,
    );
    assert.equal(
      (
        await s.call("PUT", "/api/transactions/order", {
          ...order,
          transactionIds: [records[1].id, records[0].id, records[2].id],
        })
      ).statusCode,
      422,
    );
    assert.deepEqual((await s.call("GET", "/api/transactions")).json(), before);
    assert.equal(
      (
        await s.call("PUT", "/api/transactions/order", {
          ...order,
          transactionIds: [records[0].id],
        })
      ).statusCode,
      422,
    );
  } finally {
    await s.close();
  }
});
test("batches are atomic, duplicate review is explicit and stale previews are revalidated", async () => {
  const s = await setup();
  try {
    const bad = {
      kind: "transactions",
      rows: [s.row(), s.row({ action: "sell", quantity: "11" })],
    };
    const response = await s.call("POST", "/api/batches", bad);
    assert.equal(response.statusCode, 422);
    assert.equal(response.json().errors[0].row, 2);
    assert.deepEqual((await s.call("GET", "/api/transactions")).json(), []);
    const batch = {
      kind: "transactions",
      rows: [s.row(), s.row({ quote: "5.0" })],
    };
    const preview = (
      await s.call("POST", "/api/batches/preview", batch)
    ).json();
    assert.equal(preview.duplicates.length, 1);
    assert.equal((await s.call("POST", "/api/batches", batch)).statusCode, 409);
    assert.equal(
      (
        await s.call("POST", "/api/batches", {
          ...batch,
          acknowledgedDuplicateKeys: preview.duplicates.map((d: any) => d.key),
        })
      ).statusCode,
      201,
    );
    const next = { kind: "transactions", rows: [s.row()] };
    const p = (await s.call("POST", "/api/batches/preview", next)).json();
    await s.call("POST", "/api/transactions", s.row());
    assert.equal(
      (
        await s.call("POST", "/api/batches", {
          ...next,
          acknowledgedDuplicateKeys: p.duplicates.map((d: any) => d.key),
        })
      ).statusCode,
      409,
    );
    for (const [kind, row] of [
      [
        "prices",
        { instrumentId: s.instrument.id, date: "2024-01-02", quote: "8" },
      ],
      ["cash", { accountId: s.account.id, date: "2024-01-01", balance: "0" }],
    ] as const) {
      const batch = { kind, rows: [row] };
      assert.equal(
        (await s.call("POST", "/api/batches/preview", batch)).json().errors
          .length,
        0,
      );
      await s.call("POST", "/api/" + kind, row);
      assert.equal(
        (await s.call("POST", "/api/batches", batch)).statusCode,
        409,
      );
    }
  } finally {
    await s.close();
  }
});

test("ISINs are canonical and case-only duplicates are rejected on create and edit", async () => {
  const s = await setup();
  try {
    const payload = {
      name: "Canonical ETF",
      isin: "  ie00AbcDef12  ",
      assetType: "etf",
      quotation: "per-unit",
    };
    const created = await s.call("POST", "/api/instruments", payload);
    assert.equal(created.statusCode, 201);
    const instrument = created.json();
    assert.equal(instrument.isin, "IE00ABCDEF12");
    for (const isin of ["IE00ABCDEF12", "ie00abcdef12", " Ie00AbCdEf12 "]) {
      const duplicate = await s.call("POST", "/api/instruments", {
        ...payload,
        name: "Duplicate ETF",
        isin,
      });
      assert.equal(duplicate.statusCode, 409);
      assert.equal(duplicate.json().errors[0].field, "isin");
    }
    const rejectedEdit = await s.call(
      "PATCH",
      "/api/instruments/" + s.instrument.id,
      { name: "Must roll back", isin: "ie00abcdef12" },
    );
    assert.equal(rejectedEdit.statusCode, 409);
    const unchanged = (await s.call("GET", "/api/instruments"))
      .json()
      .find((row: any) => row.id === s.instrument.id);
    assert.equal(unchanged.name, "ETF");
    assert.equal(unchanged.isin, null);
    const selfEdit = await s.call(
      "PATCH",
      "/api/instruments/" + instrument.id,
      { isin: "ie00abcdef12" },
    );
    assert.equal(selfEdit.statusCode, 200);
    assert.equal(selfEdit.json().isin, "IE00ABCDEF12");
    await s.call("PATCH", "/api/instruments/" + instrument.id, { isin: null });
    assert.equal(
      (
        await s.call("PATCH", "/api/instruments/" + s.instrument.id, {
          isin: "ie00abcdef12",
        })
      ).statusCode,
      200,
    );
  } finally {
    await s.close();
  }
});

test("existing mixed-case ISIN records remain intact while new collisions are rejected", async () => {
  const s = await setup();
  try {
    s.db
      .prepare("UPDATE instruments SET isin=? WHERE id=?")
      .run("ie00legacy12", s.instrument.id);
    s.db
      .prepare(
        "INSERT INTO instruments(id,name,isin,asset_type,quotation) VALUES(?,?,?,?,?)",
      )
      .run("legacy-twin", "Legacy twin", "IE00LEGACY12", "etf", "per-unit");
    await s.call("POST", "/api/transactions", s.row());
    const before = (await s.call("GET", "/api/instruments")).json();
    const transactions = (await s.call("GET", "/api/transactions")).json();
    const collision = await s.call("POST", "/api/instruments", {
      name: "Third copy",
      isin: "Ie00Legacy12",
      assetType: "etf",
      quotation: "per-unit",
    });
    assert.equal(collision.statusCode, 409);
    assert.deepEqual((await s.call("GET", "/api/instruments")).json(), before);
    assert.deepEqual(
      (await s.call("GET", "/api/transactions")).json(),
      transactions,
    );
    assert.equal(
      (await s.call("PATCH", "/api/instruments/legacy-twin", { isin: null }))
        .statusCode,
      200,
    );
    const corrected = await s.call(
      "PATCH",
      "/api/instruments/" + s.instrument.id,
      { name: "Corrected original" },
    );
    assert.equal(corrected.statusCode, 200);
    assert.equal(corrected.json().isin, "IE00LEGACY12");
    assert.deepEqual(
      (await s.call("GET", "/api/transactions")).json(),
      transactions,
    );
  } finally {
    await s.close();
  }
});


test("transaction references are optional and survive ordinary edits", async () => {
  const s = await setup();
  try {
    const posted = await s.call("POST", "/api/transactions", s.row({ transactionRef: " 000123 " }));
    assert.equal(posted.statusCode, 201);
    const saved = posted.json();
    assert.equal(saved.transactionRef, "000123");
    const edited = await s.call("PATCH", "/api/transactions/" + saved.id, { note: "corrected" });
    assert.equal(edited.json().transactionRef, "000123");
    assert.equal((await s.call("POST", "/api/transactions", s.row({ transactionRef: "000123" }))).statusCode, 409);
    assert.equal((await s.call("POST", "/api/transactions", s.row({ transactionRef: "123" }))).statusCode, 201);
    assert.equal((await s.call("POST", "/api/transactions", s.row({ transactionRef: " " }))).json().transactionRef, null);
  } finally { await s.close(); }
});


test("transaction reference uniqueness is scoped to account and enforced on edits and batches", async () => {
  const s = await setup();
  try {
    const other = (await s.call("POST", "/api/accounts", { name: "Other", institution: "Bank", kind: "broker" })).json();
    const one = (await s.call("POST", "/api/transactions", s.row({ transactionRef: "Ref" }))).json();
    const two = await s.call("POST", "/api/transactions", s.row({ accountId: other.id, transactionRef: "Ref" }));
    assert.equal(two.statusCode, 201);
    assert.equal((await s.call("POST", "/api/transactions", s.row({ transactionRef: "ref" }))).statusCode, 201);
    assert.equal((await s.call("PATCH", "/api/transactions/" + two.json().id, { accountId: s.account.id })).statusCode, 409);
    assert.equal((await s.call("PATCH", "/api/transactions/" + one.id, { transactionRef: "ref" })).statusCode, 409);
    const batch = { kind: "transactions", rows: [s.row({ transactionRef: "batch" }), s.row({ transactionRef: "batch" })] };
    const preview = (await s.call("POST", "/api/batches/preview", batch)).json();
    assert.equal((await s.call("POST", "/api/batches", { ...batch, acknowledgedDuplicateKeys: preview.duplicates.map((d: any) => d.key) })).statusCode, 409);
  } finally { await s.close(); }
});
