import { BrowserWindow } from 'electron';
import { buildMainWindowOptions, isTrustedNavigationUrl } from './window-security.js';

export { buildMainWindowOptions, isTrustedNavigationUrl } from './window-security.js';

export interface MainWindowConfigOptions {
  preloadPath: string;
  rendererUrl?: string;
  rendererHtmlPath: string;
}

export function createMainWindow(options: MainWindowConfigOptions): BrowserWindow {
  const window = new BrowserWindow(buildMainWindowOptions(options.preloadPath));

  window.once('ready-to-show', () => {
    window.show();
  });

  // Never permit renderer-triggered popup windows; external URLs go through system:openExternal.
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  // Prevent navigation away from the local desktop renderer bundle.
  window.webContents.on('will-navigate', (event, navigationUrl) => {
    if (!isTrustedNavigationUrl(navigationUrl, options.rendererUrl, options.rendererHtmlPath)) {
      event.preventDefault();
    }
  });

  if (options.rendererUrl) {
    void window.loadURL(options.rendererUrl);
  } else {
    void window.loadFile(options.rendererHtmlPath);
  }

  return window;
}
