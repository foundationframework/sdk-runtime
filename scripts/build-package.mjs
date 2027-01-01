#!/usr/bin/env node
/**
 * Build one Foundation package: emit ESM JavaScript, .d.ts and source maps into dist/, then
 * copy declared non-TypeScript assets. Runtime entries never point at source.
 */
import { spawnSync } from 'node:child_process';
import {
  readFileSync,
  readdirSync,
  copyFileSync,
  mkdirSync,
  existsSync,
  rmSync,
  statSync,
} from 'node:fs';
import { join, relative, sep } from 'node:path';

const cwd = process.cwd();
const pkg = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'));

/**
 * `dist` is emptied before the compiler writes into it.
 *
 * `tsc` overwrites what it emits and removes nothing, so a module deleted from `src` keeps its
 * `.js`, `.d.ts` and both source maps in `dist` for as long as that directory survives — and
 * `npm pack` then ships them. This was not theoretical: `foundation-tui` published a
 * `renderer.js` whose source had been deleted, and `foundation-ui` published `shell.js` and
 * `tokens.js` the same way. Only a fresh clone showed it, because a fresh clone has no stale
 * `dist` to carry the files forward.
 */
rmSync(join(cwd, 'dist'), { recursive: true, force: true });

const tsc = spawnSync(
  process.execPath,
  [join(cwd, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', 'tsconfig.json'],
  { cwd, stdio: 'inherit' },
);
if (tsc.status !== 0) process.exit(tsc.status ?? 1);

// Assets (CSS and friends) are copied explicitly. There is no bundler guessing here.
const src = join(cwd, 'src');
const walk = (dir) =>
  readdirSync(dir).flatMap((e) => {
    const abs = join(dir, e);
    return statSync(abs).isDirectory() ? walk(abs) : [abs];
  });
let assets = 0;
if (existsSync(src)) {
  for (const abs of walk(src)) {
    if (/\.tsx?$/.test(abs)) continue;
    const rel = relative(src, abs).split(sep).join('/');
    const dst = join(cwd, 'dist', rel);
    mkdirSync(join(dst, '..'), { recursive: true });
    copyFileSync(abs, dst);
    assets += 1;
  }
}
console.log(`ok   ${pkg.name} built${assets ? ` (+${assets} asset${assets > 1 ? 's' : ''})` : ''}`);
