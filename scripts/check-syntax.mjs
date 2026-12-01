// `node --check` on every JavaScript file of the project (not node_modules).
import { readdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const skip = new Set(['node_modules', '.wrangler', '.git', 'test-results', 'playwright-report']);
const files = [];
(function walk(dir) {
  for (const f of readdirSync(dir)) {
    if (skip.has(f)) continue;
    const p = `${dir}/${f}`;
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(m?js)$/.test(f)) files.push(p);
  }
})('.');
let failed = 0;
for (const f of files) {
  try {
    execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
  } catch (e) {
    failed++;
    console.error(String(e.stderr));
  }
}
console.log(`${files.length - failed}/${files.length} files pass node --check`);
process.exit(failed ? 1 : 0);
