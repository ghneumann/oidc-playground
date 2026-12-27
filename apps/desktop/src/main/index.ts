import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startCallbackServer } from '@oidc-playground/callback-server';
import { createDefaultStepRegistry } from '@oidc-playground/oauth-core';
import type { RunUpdatedEvent, ServerUpdatedEvent } from '@oidc-playground/shared';
import { createWorkspaceStorage } from '@oidc-playground/storage';
import {
  BrowserWindow,
  type IpcMainInvokeEvent,
  app,
  clipboard,
  ipcMain,
  safeStorage,
  shell,
} from 'electron';
import { FlowRunner } from './flow-runner.js';
import { createIpcHandlers, registerIpcHandlers } from './ipc-handlers.js';
import { createSafeStorageSecretBridge } from './secret-bridge.js';
import { assertSafeExternalHttpUrl } from './url-guard.js';
import { createMainWindow, isTrustedNavigationUrl } from './window.js';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const preloadPath = path.join(currentDir, '../preload/index.cjs');
const rendererHtmlPath = path.join(currentDir, '../renderer/index.html');

function broadcastRunUpdated(event: RunUpdatedEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send('run:updated', event);
    }
  }
}

function broadcastServerUpdated(event: ServerUpdatedEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send('server:updated', event);
    }
  }
}

async function openSafeExternalUrl(url: string): Promise<void> {
  const safeUrl = assertSafeExternalHttpUrl(url);
  await shell.openExternal(safeUrl);
}

function getRendererDevUrl(): string | undefined {
  const url = process.env.ELECTRON_RENDERER_URL;
  return url && url.trim().length > 0 ? url : undefined;
}

function validateIpcSender(event: unknown, rendererUrl: string | undefined): void {
  const invokeEvent = event as IpcMainInvokeEvent | undefined;
  const senderUrl = invokeEvent?.senderFrame?.url;
  if (typeof senderUrl !== 'string' || senderUrl.length === 0) {
    throw new Error('Rejected IPC call with missing sender frame URL');
  }
  if (!isTrustedNavigationUrl(senderUrl, rendererUrl, rendererHtmlPath)) {
    throw new Error(`Rejected IPC call from untrusted sender origin: "${senderUrl}"`);
  }
}

function bootstrap(): void {
  const rendererUrl = getRendererDevUrl();
  const workspaceDir = path.join(app.getPath('userData'), 'workspace');

  const secretBridge = createSafeStorageSecretBridge(safeStorage);
  const storage = createWorkspaceStorage({
    workspaceDir,
    secretStore: secretBridge,
  });

  const stepRegistry = createDefaultStepRegistry();
  const flowRunner = new FlowRunner({
    servers: storage.servers,
    clients: storage.clients,
    experiments: storage.experiments,
    runs: storage.runs,
    stepRegistry,
    startCallbackServer,
    openExternal: openSafeExternalUrl,
    copyToClipboard: (text) => {
      clipboard.writeText(text);
    },
    onRunUpdated: broadcastRunUpdated,
  });

  const handlers = createIpcHandlers({
    storage,
    flowRunner,
    secretBridge,
    system: {
      openExternal: openSafeExternalUrl,
      copyToClipboard: (text) => {
        clipboard.writeText(text);
      },
    },
    onServerUpdated: broadcastServerUpdated,
  });

  const unregisterIpc = registerIpcHandlers(ipcMain, handlers, {
    validateEvent: (event) => validateIpcSender(event, rendererUrl),
  });

  const openWindow = () =>
    createMainWindow({
      preloadPath,
      rendererUrl,
      rendererHtmlPath,
    });

  openWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      openWindow();
    }
  });

  app.on('before-quit', () => {
    unregisterIpc();
    void flowRunner.shutdown();
  });
}

app.whenReady().then(bootstrap);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
