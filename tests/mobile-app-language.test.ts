import assert from "node:assert/strict";
import { test } from "node:test";
import { createAppUnlock } from "../apps/mobile/src/app-unlock.ts";
import { createMobileLanguage } from "../apps/mobile/src/app-language.ts";

test("first launch uses the first supported Android language and handles a corrupt choice", async () => {
  for (const saved of [null, "corrupt"]) {
    const preference = createMobileLanguage({
      preferredLanguages: () => ["fr-FR", "it-IT"], read: async () => saved, write: async () => {},
    });
    assert.equal(await preference.load(), "it");
  }
});

test("a language change while locked persists and affects the next prompt", async () => {
  let saved: string | null = null;
  const ports = {
    preferredLanguages: () => ["it-IT"], read: async () => saved, write: async (value: string) => { saved = value; },
  };
  const language = createMobileLanguage(ports);
  const prompts: string[] = [];
  const unlock = createAppUnlock({
    now: () => 0, readEnabled: async () => true, writeEnabled: async () => {}, setCaptureBlocked: async () => {},
    authenticate: async () => { prompts.push(language.prompt()); return { success: false, needsDeviceSecurity: false }; },
  });
  assert.equal(await language.load(), "it");
  assert.equal(unlock.snapshot().covered, true);
  assert.deepEqual(prompts, []);
  await unlock.initialize();
  await unlock.unlock();
  await language.save("en");
  assert.equal(unlock.snapshot().locked, true);
  await unlock.unlock();
  assert.deepEqual(prompts, ["Sblocca Vault In Time", "Unlock Vault In Time"]);
  assert.equal(await createMobileLanguage(ports).load(), "en");
});
