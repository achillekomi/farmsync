import { defineConfig } from 'vitest/config';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';

export default defineConfig(async () => {
  const migrations = await readD1Migrations('migrations');
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: './wrangler.toml' },
        // Workers AI (photos of the scale) only exists remotely: tests give the Worker a fake.
        remoteBindings: false,
        miniflare: {
          // Generated at every run: no secret is ever written to a file.
          bindings: { AUTH_SECRET: crypto.randomUUID() + crypto.randomUUID(), TEST_MIGRATIONS: migrations },
        },
      }),
    ],
    test: {
      include: ['test/api/**/*.test.js'],
      setupFiles: ['./test/api/apply-migrations.js'],
    },
  };
});
