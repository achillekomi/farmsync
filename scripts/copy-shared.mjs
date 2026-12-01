// Copies shared/*.js into public/shared/ so the browser loads the same registry and
// field rules as the Worker. No bundling, no transformation: a byte-for-byte copy.
import { readdirSync, mkdirSync, copyFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = `${root}public/shared/`;
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const f of readdirSync(`${root}shared`)) if (f.endsWith('.js')) copyFileSync(`${root}shared/${f}`, out + f);
