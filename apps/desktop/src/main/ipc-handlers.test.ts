import { createSign, generateKeyPairSync } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createDefaultStepRegistry } from '@oidc-playground/oauth-core';
import { IPC_INVOKE_CHANNELS, REDACTED_SECRET_MARKER } from '@oidc-playground/shared';
import { createWorkspaceStorage } from '@oidc-playground/storage';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FlowRunner } from './flow-runner.js';
import {
  IpcHandlerError,
  type IpcMainLike,
  createIpcHandlers,
  registerIpcHandlers,
} from './ipc-handlers.js';
import { createSafeStorageSecretBridge } from './secret-bridge.js';
import { buildMainWindowOptions, isTrustedNavigationUrl } from './window-security.js';

describe('IPC handlers & Electron security invariants', () => {
  const tempDirs: string[] = [];

  async function setupHarness(options?: {
    keychainAvailable?: boolean;
    fetchDiscovery?: Parameters<typeof createIpcHandlers>[0]['fetchDiscovery'];
    fetchJwks?: Parameters<typeof createIpcHandlers>[0]['fetchJwks'];
  }) {
    const workspaceDir = await mkdtemp(path.join(tmpdir(), 'oidc-ipc-handlers-'));
    tempDirs.push(workspaceDir);

    const keychainAvailable = options?.keychainAvailable ?? true;
    const secretBridge = createSafeStorageSecretBridge(
      {
        isEncryptionAvailable: () => keychainAvailable,
        encryptString: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
        decryptString: (buf) => buf.toString('utf8').replace(/^enc:/, ''),
        getSelectedStorageBackend: () => (keychainAvailable ? 'gnome_libsecret' : 'basic_text'),
      },
      { platform: 'linux' },
    );

    const storage = createWorkspaceStorage({ workspaceDir, secretStore: secretBridge });
    const openExternal = vi.fn();
    const copyToClipboard = vi.fn();

    const flowRunner = new FlowRunner({
      servers: storage.servers,
      clients: storage.clients,
      experiments: storage.experiments,
      runs: storage.runs,
      stepRegistry: createDefaultStepRegistry(),
      openExternal,
      copyToClipboard,
    });

    const handlers = createIpcHandlers({
      storage,
      flowRunner,
      secretBridge,
      system: { openExternal, copyToClipboard },
      fetchDiscovery: options?.fetchDiscovery,
      fetchJwks: options?.fetchJwks,
    });

    return { storage, flowRunner, secretBridge, handlers, openExternal, copyToClipboard };
  }

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        await rm(dir, { recursive: true, force: true });
      }
    }
  });

  it('registers and unregisters every channel defined in IPC_INVOKE_CHANNELS', async () => {
    const { handlers } = await setupHarness();
    const registered = new Map<string, (...args: unknown[]) => unknown>();

    const mockIpcMain: IpcMainLike = {
      handle: (channel, listener) => {
        registered.set(channel, listener);
      },
      removeHandler: (channel) => {
        registered.delete(channel);
      },
    };

    const unregister = registerIpcHandlers(mockIpcMain, handlers);
    expect([...registered.keys()].sort()).toEqual([...IPC_INVOKE_CHANNELS].sort());

    const statusHandler = registered.get('settings:getKeychainStatus');
    const status = await statusHandler?.({}, undefined);
    expect(status).toEqual({
      available: true,
      backend: 'gnome_libsecret',
      warningMessage: null,
    });

    unregister();
    expect(registered.size).toBe(0);
  });

  it('validates payloads strictly with Zod and throws VALIDATION_ERROR on malformed inputs', async () => {
    const { handlers } = await setupHarness();

    await expect(
      handlers['servers:create']({ name: '', issuerUrl: 'not-a-url' }),
    ).rejects.toMatchObject({
      name: 'IpcHandlerError',
      code: 'VALIDATION_ERROR',
    });

    await expect(handlers['servers:get']({ id: 'not-a-uuid' })).rejects.toBeInstanceOf(
      IpcHandlerError,
    );

    await expect(handlers['servers:list']({ unexpected: true })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });

    await expect(handlers['runs:stepNext']({ runId: 'bad-uuid' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });

    await expect(
      handlers['inspector:inspectJwt']({ token: '', extraField: 123 }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('enforces client secret isolation across clients:list/get/create/update vs clients:revealSecret', async () => {
    const { handlers } = await setupHarness();

    const server = await handlers['servers:create']({
      name: 'IdP',
      issuerUrl: 'https://idp.example.com',
    });

    const created = await handlers['clients:create']({
      serverId: server.id,
      name: 'Confidential App',
      clientId: 'conf-app',
      tokenAuthMethod: 'client_secret_basic',
      clientSecret: 'ultra-sensitive-secret',
    });

    expect(created.hasClientSecret).toBe(true);
    expect(created.clientSecretStorage).toBe('keychain');
    expect('clientSecret' in created).toBe(false);
    expect('plainClientSecret' in created).toBe(false);

    const listed = await handlers['clients:list']({ serverId: server.id });
    expect(listed).toHaveLength(1);
    expect(JSON.stringify(listed)).not.toContain('ultra-sensitive-secret');

    const fetched = await handlers['clients:get']({ id: created.id });
    expect(fetched).toEqual(created);
    expect(JSON.stringify(fetched)).not.toContain('ultra-sensitive-secret');

    const updated = await handlers['clients:update']({
      id: created.id,
      patch: { clientSecret: 'rotated-secret-value' },
    });
    expect(JSON.stringify(updated)).not.toContain('rotated-secret-value');

    const revealed = await handlers['clients:revealSecret']({ id: created.id });
    expect(revealed).toEqual({
      clientSecret: 'rotated-secret-value',
      storage: 'keychain',
    });

    // Workspace export must redact the secret
    const exported = await handlers['workspace:export'](undefined);
    expect(exported.clients[0]?.clientSecret).toBe(REDACTED_SECRET_MARKER);
    expect(JSON.stringify(exported)).not.toContain('rotated-secret-value');
  });

  it('enforces strict http:/https: scheme guard on system:openExternal', async () => {
    const { handlers, openExternal, copyToClipboard } = await setupHarness();

    const blockedUrls = [
      'file:///etc/passwd',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'shell://open/calc',
      'ftp://example.com/file',
      'https://example.com/\nnewline',
    ];

    for (const badUrl of blockedUrls) {
      await expect(handlers['system:openExternal']({ url: badUrl })).rejects.toMatchObject({
        name: 'IpcHandlerError',
        code: 'FORBIDDEN_URL',
      });
    }
    expect(openExternal).not.toHaveBeenCalled();

    await handlers['system:openExternal']({ url: 'http://127.0.0.1:4900/authorize?a=1' });
    await handlers['system:openExternal']({ url: 'https://idp.example.com/authorize' });
    expect(openExternal).toHaveBeenCalledTimes(2);
    expect(openExternal).toHaveBeenNthCalledWith(1, 'http://127.0.0.1:4900/authorize?a=1');
    expect(openExternal).toHaveBeenNthCalledWith(2, 'https://idp.example.com/authorize');

    await handlers['system:copyToClipboard']({ text: 'copied-text' });
    expect(copyToClipboard).toHaveBeenCalledWith('copied-text');
  });

  it('wires servers:discover, servers:fetchJwks, and inspector:inspectJwt with JWKS auto-refresh', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const exportedJwk = publicKey.export({ format: 'jwk' }) as Record<string, unknown>;
    const publicJwk = {
      ...exportedJwk,
      kty: 'RSA',
      kid: 'key-1',
      use: 'sig',
      alg: 'RS256',
    };
    const jwksDoc = { keys: [publicJwk] };
    const issuer = 'https://idp.example.com';

    const fetchDiscovery = vi.fn(async () => ({
      discoveryUrl: `${issuer}/.well-known/openid-configuration`,
      document: {
        issuer,
        authorization_endpoint: `${issuer}/authorize`,
        token_endpoint: `${issuer}/token`,
        jwks_uri: `${issuer}/.well-known/jwks.json`,
      },
      fetchedAt: new Date().toISOString(),
      trace: {
        method: 'GET',
        url: `${issuer}/.well-known/openid-configuration`,
        requestHeaders: {},
        requestBody: null,
        responseStatus: 200,
        responseHeaders: {},
        responseBody: '{}',
        durationMs: 1,
        createdAt: new Date().toISOString(),
      },
    }));

    const fetchJwks = vi.fn(async () => ({
      jwksUri: `${issuer}/.well-known/jwks.json`,
      document: jwksDoc,
      fetchedAt: new Date().toISOString(),
      trace: {
        method: 'GET',
        url: `${issuer}/.well-known/jwks.json`,
        requestHeaders: {},
        requestBody: null,
        responseStatus: 200,
        responseHeaders: {},
        responseBody: '{}',
        durationMs: 1,
        createdAt: new Date().toISOString(),
      },
    }));

    const { handlers } = await setupHarness({ fetchDiscovery, fetchJwks });

    const server = await handlers['servers:create']({
      name: 'RS256 IdP',
      issuerUrl: issuer,
      allowInsecureTls: true,
    });
    const client = await handlers['clients:create']({
      serverId: server.id,
      name: 'SPA',
      clientId: 'my-oauth-client-id',
    });

    const discovered = await handlers['servers:discover']({ id: server.id });
    expect(discovered.discoveryJson?.jwks_uri).toBe(`${issuer}/.well-known/jwks.json`);
    expect(fetchDiscovery).toHaveBeenCalledWith(issuer, { allowInsecureTls: true });

    const nowSec = Math.floor(Date.now() / 1000);
    const headerSegment = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'key-1' })).toString(
      'base64url',
    );
    const payloadSegment = Buffer.from(
      JSON.stringify({
        iss: issuer,
        sub: 'user-42',
        aud: 'my-oauth-client-id',
        nonce: 'nonce-abc',
        iat: nowSec,
        exp: nowSec + 600,
      }),
    ).toString('base64url');
    const signingInput = `${headerSegment}.${payloadSegment}`;
    const signatureSegment = createSign('RSA-SHA256')
      .update(signingInput)
      .end()
      .sign(privateKey)
      .toString('base64url');
    const idToken = `${signingInput}.${signatureSegment}`;

    // JWKS is not cached yet; inspectJwt should auto-fetch JWKS and persist it on the server
    const inspection = await handlers['inspector:inspectJwt']({
      token: idToken,
      tokenKind: 'id_token',
      serverId: server.id,
      clientId: client.id,
      expectedNonce: 'nonce-abc',
    });

    expect(inspection.format).toBe('jwt');
    expect(inspection.signatureVerified).toBe(true);
    expect(inspection.checks.find((c) => c.claim === 'signature')?.status).toBe('pass');
    expect(inspection.checks.find((c) => c.claim === 'iss')?.status).toBe('pass');
    expect(inspection.checks.find((c) => c.claim === 'aud')?.status).toBe('pass');
    expect(inspection.checks.find((c) => c.claim === 'nonce')?.status).toBe('pass');
    expect(fetchJwks).toHaveBeenCalledWith(`${issuer}/.well-known/jwks.json`, {
      allowInsecureTls: true,
    });

    // Cached JWKS should now be persisted on disk
    const updatedServer = await handlers['servers:get']({ id: server.id });
    expect(updatedServer?.jwksJson?.keys).toHaveLength(1);

    // Explicit servers:fetchJwks updates jwksFetchedAt
    const fetchedJwksServer = await handlers['servers:fetchJwks']({ id: server.id });
    expect(fetchedJwksServer.jwksJson?.keys).toHaveLength(1);
  });

  it('wires experiments, runs, and workspace export/import channels end-to-end', async () => {
    const { handlers } = await setupHarness();

    const server = await handlers['servers:create']({
      name: 'Workspace Server',
      issuerUrl: 'http://127.0.0.1:4900',
    });
    const client = await handlers['clients:create']({
      serverId: server.id,
      name: 'Workspace Client',
      clientId: 'ws-client',
    });
    const experiment = await handlers['experiments:create']({
      clientId: client.id,
      name: 'Step Template',
      defaultExecutionMode: 'step_by_step',
      steps: [{ name: 'UserInfo', type: 'userinfo', config: {} }],
    });

    const duplicated = await handlers['experiments:duplicate']({
      id: experiment.id,
      newName: 'Step Template Copy',
    });
    expect(duplicated.name).toBe('Step Template Copy');

    const run = await handlers['runs:start']({
      experimentId: experiment.id,
      executionMode: 'step_by_step',
    });
    expect(run.status).toBe('pending');

    const appended = await handlers['runs:appendStep']({
      runId: run.id,
      step: { name: 'Extra Refresh', type: 'token_refresh', config: {} },
    });
    expect(appended.steps).toHaveLength(2);

    const summaries = await handlers['runs:list']({ experimentId: experiment.id });
    expect(summaries).toHaveLength(1);

    const exported = await handlers['workspace:export']({ includeRuns: true });
    expect(exported.servers).toHaveLength(1);
    expect(exported.experiments).toHaveLength(2);
    expect(exported.runs).toHaveLength(1);

    const imported = await handlers['workspace:import']({
      data: exported,
      options: { mode: 'replace' },
    });
    expect(imported.serversImported).toBe(1);
    expect(imported.experimentsImported).toBe(2);
    expect(imported.runsImported).toBe(1);
  });

  it('enforces Electron BrowserWindow hardening flags and trusted navigation rules', () => {
    const preloadPath = '/app/out/preload/index.cjs';
    const options = buildMainWindowOptions(preloadPath);

    expect(options.webPreferences).toMatchObject({
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    });

    const htmlPath = '/app/out/renderer/index.html';
    expect(isTrustedNavigationUrl('file:///app/out/renderer/index.html', undefined, htmlPath)).toBe(
      true,
    );
    expect(isTrustedNavigationUrl('file:///etc/passwd', undefined, htmlPath)).toBe(false);
    expect(isTrustedNavigationUrl('https://evil.example.com', undefined, htmlPath)).toBe(false);
    expect(
      isTrustedNavigationUrl('http://localhost:5173/settings', 'http://localhost:5173', htmlPath),
    ).toBe(true);
    expect(
      isTrustedNavigationUrl('https://evil.example.com', 'http://localhost:5173', htmlPath),
    ).toBe(false);
  });
});
