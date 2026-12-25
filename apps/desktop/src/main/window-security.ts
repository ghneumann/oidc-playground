import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BrowserWindowConstructorOptions } from 'electron';

/**
 * Builds the hardened `BrowserWindowConstructorOptions` required by `AGENTS.md`:
 * `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`,
 * `webSecurity: true`, and `allowRunningInsecureContent: false`.
 */
export function buildMainWindowOptions(preloadPath: string): BrowserWindowConstructorOptions {
  return {
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: 'OIDC Playground',
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  };
}

export function isTrustedNavigationUrl(
  navigationUrl: string,
  rendererUrl: string | undefined,
  rendererHtmlPath: string,
): boolean {
  let target: URL;
  try {
    target = new URL(navigationUrl);
  } catch {
    return false;
  }

  if (rendererUrl) {
    try {
      const allowedDevOrigin = new URL(rendererUrl).origin;
      return target.origin === allowedDevOrigin;
    } catch {
      return false;
    }
  }

  if (target.protocol !== 'file:') {
    return false;
  }

  try {
    const normalizedHtmlPath = path.resolve(rendererHtmlPath);
    const targetPath = path.resolve(fileURLToPath(target));
    return targetPath === normalizedHtmlPath;
  } catch {
    return false;
  }
}
