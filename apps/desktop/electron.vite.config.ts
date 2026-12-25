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

export default defineConfig({
  main: {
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
});
