import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('the API package resolves financial rules and migrates SQLite through workspace exports', () => {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { openDatabase } from '@financial-life/data/node/db';
    import { migrations } from '@financial-life/data/migrations';
    import { settlementTotal } from '@financial-life/domain/finance';
    const db = openDatabase(':memory:');
    try {
      assert.equal(db.pragma('user_version', { simple: true }), migrations.at(-1).version);
      assert.equal(settlementTotal({ quantity: '3', quote: '0.1', fee: '0.02', actualTotal: null, action: 'buy' }, 'per-unit'), '0.32');
    } finally { db.close(); }
  `], { cwd: fileURLToPath(new URL('../apps/api/', import.meta.url)), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});

test('API runtime paths preserve the repository database and built UI from any working directory', async () => {
  const paths = await import('../apps/api/src/paths.ts');
  assert.equal(paths.defaultDatabasePath, fileURLToPath(new URL('../data/financial-life.sqlite', import.meta.url)));
  assert.equal(paths.uiDirectory, fileURLToPath(new URL('../dist/client/', import.meta.url)));
});
