import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';

const artifact = new URL('../dist/github-pages/', import.meta.url);
const base = '/vault-in-time/';
const guideRoutes = [
  'docs/', 'docs/download-and-install/', 'docs/get-started/',
  'docs/record-a-transaction/', 'docs/read-a-report/', 'docs/backup-and-restore/',
  'docs/import-broker-csv/', 'docs/automatic-pricing/', 'docs/privacy/', 'docs/terms/',
  'docs/it/', 'docs/it/get-started/', 'docs/it/import-broker-csv/', 'docs/it/read-a-report/',
];

test('the Pages artifact serves the showcase and guide under the project base', () => {
  for (const file of ['index.html', 'showcase.css', ...guideRoutes.map(route => route + 'index.html')]) {
    assert.ok(existsSync(new URL(file, artifact)), `Missing ${file}`);
  }
  for (const route of guideRoutes) {
    const html = readFileSync(new URL(route + 'index.html', artifact), 'utf8');
    assert.match(html, /\/vault-in-time\/docs\/_astro\//);
    for (const [, reference] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
      if (/^(?:https?:|data:|mailto:|#)/.test(reference)) continue;
      const { pathname } = new URL(reference, 'https://example.test' + base + route);
      assert.ok(pathname.startsWith(base), `Outside project base: ${reference}`);
      const file = pathname.endsWith('/') ? pathname + 'index.html' : pathname;
      assert.ok(existsSync(new URL(file.slice(base.length), artifact)), `Missing target: ${reference}`);
    }
  }
  assert.ok(existsSync(new URL('docs/pagefind/pagefind.js', artifact)));
});

test('staging removes files from an earlier artifact', () => {
  const marker = new URL('docs/old-guide.html', artifact);
  writeFileSync(marker, 'obsolete');
  execFileSync(process.execPath, ['scripts/package-pages.mjs'], { cwd: new URL('../', import.meta.url) });
  assert.equal(existsSync(marker), false);
});

test('the showcase and repository documentation lead readers to the public guide', () => {
  const showcase = readFileSync(new URL('index.html', artifact), 'utf8');
  assert.match(showcase, /href="docs\/"/);
  assert.match(showcase, /href="docs\/download-and-install\/"/);
  const docs = readFileSync(new URL('../docs/README.md', import.meta.url), 'utf8');
  assert.match(docs, /\]\(https:\/\/samsalvatico\.github\.io\/vault-in-time\/docs\/\)/);
  assert.match(docs, /\]\(https:\/\/samsalvatico\.github\.io\/vault-in-time\/docs\/download-and-install\/\)/);
});

test('the published walkthrough matches the fictional showcase report', () => {
  const reports = readFileSync(new URL('docs/read-a-report/index.html', artifact), 'utf8');
  assert.match(reports, /780 EUR/);
  const transaction = readFileSync(new URL('docs/record-a-transaction/index.html', artifact), 'utf8');
  assert.match(transaction, /Save manual price/);
  assert.match(transaction, /Save price/);
});

test('the first broker import guide is available in English and Italian', () => {
  for (const [prefix, lang, label, amount] of [
    ['', 'en', 'Import broker file', '1,760 EUR'],
    ['it/', 'it', 'Importa file del broker', '1.760 EUR'],
  ]) {
    const guide = readFileSync(new URL(`docs/${prefix}import-broker-csv/index.html`, artifact), 'utf8');
    assert.ok(guide.includes(`<html lang="${lang}"`));
    assert.ok(guide.includes(label));
    assert.ok(guide.includes(amount));
    assert.ok(guide.includes(`hreflang="${lang === 'en' ? 'it' : 'en'}"`));
  }
});

test('the public homepage links to the published legal documents', () => {
  const showcase = readFileSync(new URL('index.html', artifact), 'utf8');
  for (const [route, title] of [['privacy', 'Privacy Policy'], ['terms', 'Terms of Service']]) {
    assert.ok(showcase.includes(`href="docs/${route}/">${title}</a>`));
    const page = readFileSync(new URL(`docs/${route}/index.html`, artifact), 'utf8');
    assert.ok(page.includes(`>${title}</h1>`));
    assert.match(page, /mailto:vaultintime@gmail\.com/);
  }
});
