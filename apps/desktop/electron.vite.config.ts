import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';

const rootDir = fileURLToPath(new URL('.', import.meta.url));

const WORKSPACE_PACKAGES = [
  '@oidc-playground/shared',
  '@oidc-playground/oauth-core',
  '@oidc-playground/callback-server',
  '@oidc-playground/storage',
];

const SHARED_SRC = resolve(rootDir, '../../packages/shared/src/index.ts');

const MAIN_DEV_ALIASES = {
  '@oidc-playground/shared': SHARED_SRC,
  '@oidc-playground/oauth-core': resolve(rootDir, '../../packages/oauth-core/src/index.ts'),
  '@oidc-playground/callback-server': resolve(
    rootDir,
    '../../packages/callback-server/src/index.ts',
  ),
  '@oidc-playground/storage': resolve(rootDir, '../../packages/storage/src/index.ts'),
};

const SHARED_ONLY_DEV_ALIAS = {
  '@oidc-playground/shared': SHARED_SRC,
};

export default defineConfig(({ command }) => {
  const isDev = command === 'serve';

  return {
    main: {
      ...(isDev ? { resolve: { alias: MAIN_DEV_ALIASES } } : {}),
      plugins: [externalizeDepsPlugin({ exclude: WORKSPACE_PACKAGES })],
      build: {
        outDir: 'out/main',
        rollupOptions: {
          input: {
            index: resolve(rootDir, 'src/main/index.ts'),
          },
        },
      },
    },
    preload: {
      // Do not externalize workspace packages in preload: sandboxed Electron
      // preloads may only require('electron'), so shared channel constants must
      // be bundled directly into out/preload/index.cjs.
      ...(isDev ? { resolve: { alias: SHARED_ONLY_DEV_ALIAS } } : {}),
      build: {
        outDir: 'out/preload',
        rollupOptions: {
          input: {
            index: resolve(rootDir, 'src/preload/index.ts'),
          },
          external: ['electron'],
          output: {
            format: 'cjs',
            entryFileNames: '[name].cjs',
          },
        },
      },
    },
    renderer: {
      root: resolve(rootDir, 'src/renderer'),
      ...(isDev ? { resolve: { alias: SHARED_ONLY_DEV_ALIAS } } : {}),
      plugins: [react(), tailwindcss()],
      build: {
        outDir: resolve(rootDir, 'out/renderer'),
        rollupOptions: {
          input: {
            index: resolve(rootDir, 'src/renderer/index.html'),
          },
        },
      },
    },
  };
});
