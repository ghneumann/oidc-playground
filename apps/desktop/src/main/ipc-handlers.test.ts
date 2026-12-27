import { createSign, generateKeyPairSync } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { CallbackServerHandle } from '@oidc-playground/callback-server';
import { createDefaultStepRegistry } from '@oidc-playground/oauth-core';
import {
  type CallbackResult,
  IPC_INVOKE_CHANNELS,
  REDACTED_SECRET_MARKER,
  type RunUpdatedEvent,
  type ServerUpdatedEvent,
} from '@oidc-playground/shared';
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
    startCallbackServer?: ConstructorParameters<typeof FlowRunner>[0]['startCallbackServer'];
    onRunUpdated?: (event: RunUpdatedEvent) => void;
    onServerUpdated?: (event: ServerUpdatedEvent) => void;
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
      startCallbackServer: options?.startCallbackServer,
      onRunUpdated: options?.onRunUpdated,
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
      onServerUpdated: options?.onServerUpdated,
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

    await expect(handlers['runs:pause']({ runId: 'bad-uuid' })).rejects.toMatchObject({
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

    const onServerUpdated = vi.fn();
    const { handlers } = await setupHarness({ fetchDiscovery, fetchJwks, onServerUpdated });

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

    // Cached JWKS should now be persisted on disk and server:updated emitted
    const updatedServer = await handlers['servers:get']({ id: server.id });
    expect(updatedServer?.jwksJson?.keys).toHaveLength(1);
    expect(onServerUpdated).toHaveBeenCalledTimes(1);
    expect(onServerUpdated).toHaveBeenCalledWith({ server: updatedServer });

    // Re-inspecting with valid cached JWKS does NOT refetch or emit server:updated again
    const cachedInspection = await handlers['inspector:inspectJwt']({
      token: idToken,
      tokenKind: 'id_token',
      serverId: server.id,
      clientId: client.id,
      expectedNonce: 'nonce-abc',
    });
    expect(cachedInspection.signatureVerified).toBe(true);
    expect(fetchJwks).toHaveBeenCalledTimes(1);
    expect(onServerUpdated).toHaveBeenCalledTimes(1);

    // Explicit servers:fetchJwks updates jwksFetchedAt
    const fetchedJwksServer = await handlers['servers:fetchJwks']({ id: server.id });
    expect(fetchedJwksServer.jwksJson?.keys).toHaveLength(1);
  });

  it('supports stateless servers:previewDiscovery with per-request TLS forwarding and no storage mutation', async () => {
    const issuer = 'https://preview.example.com';
    const fetchedAt = '2026-12-27T12:00:00.000Z';
    const discoveryDoc = {
      issuer,
      authorization_endpoint: `${issuer}/authorize`,
      token_endpoint: `${issuer}/token`,
      jwks_uri: `${issuer}/jwks`,
    };
    const fetchDiscovery = vi.fn(async (targetIssuer: string) => ({
      discoveryUrl: `${targetIssuer}/.well-known/openid-configuration`,
      document: discoveryDoc,
      fetchedAt,
      trace: {
        method: 'GET',
        url: `${targetIssuer}/.well-known/openid-configuration`,
        requestHeaders: {},
        requestBody: null,
        responseStatus: 200,
        responseHeaders: {},
        responseBody: '{}',
        durationMs: 1,
        createdAt: fetchedAt,
      },
    }));

    const originalTlsEnv = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    const { handlers } = await setupHarness({ fetchDiscovery });

    const defaultResult = await handlers['servers:previewDiscovery']({
      issuerUrl: issuer,
    });
    expect(defaultResult).toEqual({
      discoveryUrl: `${issuer}/.well-known/openid-configuration`,
      document: discoveryDoc,
      fetchedAt,
    });
    expect(fetchDiscovery).toHaveBeenCalledWith(issuer, { allowInsecureTls: false });

    const insecureResult = await handlers['servers:previewDiscovery']({
      issuerUrl: issuer,
      allowInsecureTls: true,
    });
    expect(insecureResult.document).toEqual(discoveryDoc);
    expect(fetchDiscovery).toHaveBeenCalledWith(issuer, { allowInsecureTls: true });

    // No server created or modified in storage; global TLS env untouched
    expect(await handlers['servers:list'](undefined)).toEqual([]);
    expect(process.env.NODE_TLS_REJECT_UNAUTHORIZED).toBe(originalTlsEnv);

    // Rejects invalid inputs strictly
    await expect(
      handlers['servers:previewDiscovery']({ issuerUrl: 'ftp://bad.example.com' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(
      handlers['servers:previewDiscovery']({ issuerUrl: issuer, extra: true }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('never implicitly calls fetchDiscovery in inspector:inspectJwt and emits server:updated on kid rotation', async () => {
    const createRsaKey = (kid: string) => {
      const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
      const jwk = {
        ...(publicKey.export({ format: 'jwk' }) as Record<string, unknown>),
        kty: 'RSA',
        kid,
        use: 'sig',
        alg: 'RS256',
      };
      return { privateKey, jwk };
    };
    const signToken = (privateKey: ReturnType<typeof createRsaKey>['privateKey'], kid: string) => {
      const nowSec = Math.floor(Date.now() / 1000);
      const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid })).toString('base64url');
      const payload = Buffer.from(
        JSON.stringify({
          iss: 'https://no-discovery.example.com',
          sub: 'u1',
          iat: nowSec,
          exp: nowSec + 600,
        }),
      ).toString('base64url');
      const input = `${header}.${payload}`;
      const sig = createSign('RSA-SHA256')
        .update(input)
        .end()
        .sign(privateKey)
        .toString('base64url');
      return `${input}.${sig}`;
    };

    const key1 = createRsaKey('kid-1');
    const key2 = createRsaKey('kid-2');
    const issuer = 'https://no-discovery.example.com';

    const fetchDiscovery = vi.fn();
    const fetchJwks = vi.fn(async () => ({
      jwksUri: `${issuer}/override-jwks`,
      document: { keys: [key1.jwk, key2.jwk] },
      fetchedAt: new Date().toISOString(),
      trace: {
        method: 'GET',
        url: `${issuer}/override-jwks`,
        requestHeaders: {},
        requestBody: null,
        responseStatus: 200,
        responseHeaders: {},
        responseBody: '{}',
        durationMs: 1,
        createdAt: new Date().toISOString(),
      },
    }));
    const onServerUpdated = vi.fn();

    const { handlers } = await setupHarness({ fetchDiscovery, fetchJwks, onServerUpdated });

    // Server without discoveryJson or jwks_uri override
    const unconfiguredServer = await handlers['servers:create']({
      name: 'No Discovery Server',
      issuerUrl: issuer,
    });
    const skippedInspection = await handlers['inspector:inspectJwt']({
      token: signToken(key1.privateKey, 'kid-1'),
      tokenKind: 'id_token',
      serverId: unconfiguredServer.id,
    });

    expect(fetchDiscovery).not.toHaveBeenCalled();
    expect(fetchJwks).not.toHaveBeenCalled();
    expect(onServerUpdated).not.toHaveBeenCalled();
    expect(skippedInspection.signatureVerified).toBeNull();
    const sigCheck = skippedInspection.checks.find((c) => c.claim === 'signature');
    expect(sigCheck?.status).toBe('skipped');
    expect(sigCheck?.message).toContain('OIDC Discovery');
    expect(sigCheck?.message).toContain('jwks_uri');

    // Server with jwks_uri override (no discoveryJson): auto-fetches JWKS and refreshes on kid rotation without calling fetchDiscovery
    const overrideServer = await handlers['servers:create']({
      name: 'Override JWKS Server',
      issuerUrl: issuer,
      endpointsOverride: { jwks_uri: `${issuer}/override-jwks` },
    });
    await handlers['servers:update']({
      id: overrideServer.id,
      patch: {
        jwksJson: { keys: [key1.jwk] },
        jwksFetchedAt: new Date().toISOString(),
      },
    });

    const rotatedInspection = await handlers['inspector:inspectJwt']({
      token: signToken(key2.privateKey, 'kid-2'),
      tokenKind: 'id_token',
      serverId: overrideServer.id,
    });
    expect(fetchDiscovery).not.toHaveBeenCalled();
    expect(fetchJwks).toHaveBeenCalledTimes(1);
    expect(rotatedInspection.signatureVerified).toBe(true);
    expect(onServerUpdated).toHaveBeenCalledTimes(1);
    expect(onServerUpdated.mock.calls[0]?.[0]?.server.id).toBe(overrideServer.id);
    expect(onServerUpdated.mock.calls[0]?.[0]?.server.jwksJson?.keys).toHaveLength(2);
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

  it('routes runs:pause and aborts active runs cleanly on runs:delete and parent deletes', async () => {
    const cancelSpies: Array<ReturnType<typeof vi.fn>> = [];
    const makeDeferredHandle = (redirectUri: string): CallbackServerHandle => {
      let rejectWaiter: ((err: Error) => void) | null = null;
      const cancelSpy = vi.fn(() => {
        const err = new Error('Callback listener closed');
        err.name = 'AbortError';
        rejectWaiter?.(err);
      });
      cancelSpies.push(cancelSpy);
      return {
        port: 4815,
        redirectUri,
        waitForCallback: () =>
          new Promise<CallbackResult>((_resolve, reject) => {
            rejectWaiter = reject;
          }),
        cancel: cancelSpy,
      };
    };

    const waitingRunResolvers: Array<(runId: string) => void> = [];
    const nextWaitingRun = () =>
      new Promise<string>((resolve) => {
        waitingRunResolvers.push(resolve);
      });

    const { handlers, flowRunner } = await setupHarness({
      startCallbackServer: vi.fn(async ({ redirectUri }) => makeDeferredHandle(redirectUri)),
      onRunUpdated: (event) => {
        if (event.run.status === 'waiting_callback') {
          waitingRunResolvers.shift()?.(event.run.id);
        }
      },
    });

    const server = await handlers['servers:create']({
      name: 'Pause IPC Server',
      issuerUrl: 'http://127.0.0.1:4900',
      endpointsOverride: {
        authorization_endpoint: 'http://127.0.0.1:4900/authorize',
      },
    });
    const client = await handlers['clients:create']({
      serverId: server.id,
      name: 'Pause IPC Client',
      clientId: 'pause-ipc-client',
    });
    const experiment = await handlers['experiments:create']({
      clientId: client.id,
      name: 'Pause IPC Experiment',
      defaultExecutionMode: 'auto',
      steps: [{ name: 'Authorize', type: 'authorize', config: { openMode: 'copy_url' } }],
    });

    // 1. runs:pause reverts the active step to pending and pauses the run
    const waiting1 = nextWaitingRun();
    const start1Promise = handlers['runs:start']({ experimentId: experiment.id });
    const run1Id = await waiting1;
    expect(flowRunner.isRunActive(run1Id)).toBe(true);

    const paused = await handlers['runs:pause']({ runId: run1Id });
    const started1 = await start1Promise;
    expect(paused).toEqual(started1);
    expect(paused.status).toBe('paused');
    expect(paused.completedAt).toBeNull();
    expect(paused.steps[0]?.status).toBe('pending');
    expect(cancelSpies[0]).toHaveBeenCalledTimes(1);

    // 2. runs:delete aborts active run without re-creating the deleted run file
    const waiting2 = nextWaitingRun();
    const start2Promise = handlers['runs:start']({ experimentId: experiment.id });
    const run2Id = await waiting2;
    expect(flowRunner.isRunActive(run2Id)).toBe(true);

    await handlers['runs:delete']({ id: run2Id });
    await start2Promise;
    expect(cancelSpies[1]).toHaveBeenCalledTimes(1);
    expect(flowRunner.isRunActive(run2Id)).toBe(false);
    expect(await handlers['runs:get']({ id: run2Id })).toBeNull();

    // 3. experiments:delete cascades and aborts active run cleanly
    const expToDelete = await handlers['experiments:create']({
      clientId: client.id,
      name: 'Experiment Delete While Active',
      defaultExecutionMode: 'auto',
      steps: [{ name: 'Authorize', type: 'authorize', config: { openMode: 'copy_url' } }],
    });
    const waiting3 = nextWaitingRun();
    const start3Promise = handlers['runs:start']({ experimentId: expToDelete.id });
    const run3Id = await waiting3;
    expect(flowRunner.isRunActive(run3Id)).toBe(true);

    await handlers['experiments:delete']({ id: expToDelete.id });
    await start3Promise;
    expect(cancelSpies[2]).toHaveBeenCalledTimes(1);
    expect(flowRunner.isRunActive(run3Id)).toBe(false);
    expect(await handlers['runs:get']({ id: run3Id })).toBeNull();

    // 4. clients:delete cascades and aborts active run cleanly
    const clientToDelete = await handlers['clients:create']({
      serverId: server.id,
      name: 'Client Delete While Active',
      clientId: 'client-delete-active',
    });
    const expOnClient = await handlers['experiments:create']({
      clientId: clientToDelete.id,
      name: 'Client Child Experiment',
      defaultExecutionMode: 'auto',
      steps: [{ name: 'Authorize', type: 'authorize', config: { openMode: 'copy_url' } }],
    });
    const waiting4 = nextWaitingRun();
    const start4Promise = handlers['runs:start']({ experimentId: expOnClient.id });
    const run4Id = await waiting4;
    expect(flowRunner.isRunActive(run4Id)).toBe(true);

    await handlers['clients:delete']({ id: clientToDelete.id });
    await start4Promise;
    expect(cancelSpies[3]).toHaveBeenCalledTimes(1);
    expect(flowRunner.isRunActive(run4Id)).toBe(false);
    expect(await handlers['runs:get']({ id: run4Id })).toBeNull();

    // 5. servers:delete cascades and aborts active run cleanly
    const waiting5 = nextWaitingRun();
    const start5Promise = handlers['runs:start']({ experimentId: experiment.id });
    const run5Id = await waiting5;
    expect(flowRunner.isRunActive(run5Id)).toBe(true);

    await handlers['servers:delete']({ id: server.id });
    await start5Promise;
    expect(cancelSpies[4]).toHaveBeenCalledTimes(1);
    expect(flowRunner.isRunActive(run5Id)).toBe(false);
    expect(await handlers['runs:get']({ id: run5Id })).toBeNull();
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
