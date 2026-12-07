/**
 * Full Repository Test Runner
 *
 * Dynamically discovers every `*.test.ts` file under `apps/` and `packages/`,
 * runs them cleanly through `tsx --test`, and fails if any test fails or no tests run.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');
const dbDir = path.join(repoRoot, 'packages', 'db');
const tsconfigPath = path.join(repoRoot, 'apps', 'web', 'tsconfig.json');
const localTsx = path.join(dbDir, 'node_modules', '.bin', 'tsx');

function collectTestFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.next' || entry.name === '_archived') {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectTestFiles(full, out);
    } else if (entry.isFile() && /\.test\.ts$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

const allTestFiles = [
  ...collectTestFiles(path.join(repoRoot, 'apps')),
  ...collectTestFiles(path.join(repoRoot, 'packages')),
].sort();

if (allTestFiles.length === 0) {
  console.error('No *.test.ts files discovered.');
  process.exit(1);
}

console.log(`==============================================================================`);
console.log(` KO BROKER — FULL TEST SUITE (${allTestFiles.length} test files)`);
console.log(`==============================================================================`);

const relFiles = allTestFiles.map((f) => path.relative(dbDir, f));
const start = Date.now();

const res = fs.existsSync(localTsx)
  ? spawnSync(
      localTsx,
      ['--tsconfig', tsconfigPath, '--test', '--test-reporter=spec', ...relFiles],
      {
        cwd: dbDir,
        encoding: 'utf8',
        env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
      },
    )
  : spawnSync(
      'pnpm',
      [
        '--filter',
        '@ko/db',
        'exec',
        'tsx',
        '--tsconfig',
        tsconfigPath,
        '--test',
        '--test-reporter=spec',
        ...relFiles,
      ],
      {
        cwd: repoRoot,
        encoding: 'utf8',
        env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
      },
    );

const durationSec = ((Date.now() - start) / 1000).toFixed(2);
const combined = `${res.stdout ?? ''}\n${res.stderr ?? ''}`;

let passCount = 0;
let failCount = 0;
const failingLines: string[] = [];

for (const line of combined.split(/\r?\n/)) {
  const trimmed = line.trim();
  const p = /^ℹ pass (\d+)$/.exec(trimmed);
  if (p) passCount = Number(p[1]);
  const f = /^ℹ fail (\d+)$/.exec(trimmed);
  if (f) failCount = Number(f[1]);
  if (/^\s*✖/.test(line)) failingLines.push(line);
}

if (res.status !== 0 || failCount > 0 || passCount === 0) {
  console.error(combined);
  console.error(
    `\nFAILED: ${passCount} passed, ${failCount} failed across ${allTestFiles.length} file(s) (${durationSec}s)`,
  );
  process.exit(1);
}

console.log(
  `PASS: ${passCount} tests passed, ${failCount} failed across ${allTestFiles.length} file(s) in ${durationSec}s`,
);
for (const f of allTestFiles) {
  console.log(`  ✔ ${path.relative(repoRoot, f)}`);
}
if (failingLines.length > 0) {
  console.error(failingLines.join('\n'));
  process.exit(1);
}
