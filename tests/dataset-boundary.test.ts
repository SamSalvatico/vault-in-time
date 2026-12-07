import assert from "node:assert/strict";
import { test } from "node:test";
import { openDatabase } from "@financial-life/data/node/db";
import { createAuthenticatedApi } from "./helpers/authenticated-api.ts";

for (const handlerFails of [false, true]) {
  test(`dataset guard ends before the ${handlerFails ? "error" : "success"} response is delivered`, async () => {
    const db = openDatabase(":memory:");
    const { app, inject } = await createAuthenticatedApi({ db });
    let startSending!: () => void;
    let finishSending!: () => void;
    const sending = new Promise<void>(resolve => { startSending = resolve; });
    const delivery = new Promise<void>(resolve => { finishSending = resolve; });
    app.addHook("onSend", async (request, _reply, payload) => {
      if (request.url === "/api/sync/test") {
        startSending();
        await delivery;
      }
      return payload;
    });
    app.post("/api/sync/test", { config: { syncControl: true, syncExchange: true } }, async () => {
      if (handlerFails) throw new Error("Test operation failed");
      return {};
    });
    app.post("/api/test-write", async () => ({}));

    const pending = inject({ method: "POST", url: "/api/sync/test", payload: {} });
    try {
      await sending;
      const next = await inject({ method: "POST", url: "/api/test-write", payload: {} });
      assert.equal(next.statusCode, 200, next.body);
    } finally {
      finishSending();
      await pending;
      await app.close();
      db.close();
    }
  });
}
