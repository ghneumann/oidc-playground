import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

const workspacePackageEntries: Array<[string, string]> = [
  ['@oidc-playground/shared', path.resolve(rootDir, 'packages/shared/src/index.ts')],
  ['@oidc-playground/oauth-core', path.resolve(rootDir, 'packages/oauth-core/src/index.ts')],
  [
    '@oidc-playground/callback-server',
    path.resolve(rootDir, 'packages/callback-server/src/index.ts'),
  ],
  ['@oidc-playground/storage', path.resolve(rootDir, 'packages/storage/src/index.ts')],
  [
    '@oidc-playground/mock-oidc-server',
    path.resolve(rootDir, 'tests/mock-oidc-server/src/index.ts'),
  ],
];

const alias = Object.fromEntries(
  workspacePackageEntries.filter(([, entryPath]) => existsSync(entryPath)),
);

export default defineConfig({
  resolve: {
    alias,
  },
  test: {
    environment: 'node',
    include: [
      'packages/*/src/**/*.test.{ts,tsx}',
      'apps/*/src/**/*.test.{ts,tsx}',
      'tests/**/*.test.{ts,tsx}',
    ],
    exclude: ['**/node_modules/**', '**/dist/**', '**/out/**', '**/build/**', '**/release/**'],
    passWithNoTests: false,
  },
});
