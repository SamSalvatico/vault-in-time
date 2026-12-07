import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDesktopDatabase } from "../apps/api/src/desktop-database.ts";

test("desktop startup uses the retained OS key and does not replace a missing key", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "vault-desktop-credentials-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "ledger.sqlite");
  const values = new Map<string, string>();
  let writes = 0;
  const vault = {
    async get(id: string) { return values.get(id) ?? null; },
    async set(id: string, value: string) { writes++; values.set(id, value); },
  };
  const first = await openDesktopDatabase(path, vault);
  first.exec("CREATE TABLE retained (value TEXT); INSERT INTO retained VALUES ('fictional')");
  first.close();
  assert.equal(writes, 1);
  const second = await openDesktopDatabase(path, vault);
  assert.deepEqual(second.prepare("SELECT value FROM retained").get(), { value: "fictional" });
  second.close();
  assert.equal(writes, 1);
  const before = readFileSync(path);
  values.clear();
  await assert.rejects(() => openDesktopDatabase(path, vault), /database key is missing/i);
  assert.equal(writes, 1);
  assert.deepEqual(readFileSync(path), before);
});
