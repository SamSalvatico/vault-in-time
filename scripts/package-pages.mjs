import { cpSync, rmSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const output = new URL('dist/github-pages/', root);
const guide = new URL('apps/docs/dist/', root);

statSync(new URL('index.html', guide));
rmSync(output, { recursive: true, force: true });
cpSync(fileURLToPath(new URL('showcase/', root)), fileURLToPath(output), { recursive: true });
cpSync(fileURLToPath(guide), fileURLToPath(new URL('docs/', output)), { recursive: true });
