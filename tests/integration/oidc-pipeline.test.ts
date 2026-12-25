import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { type CallbackServerHandle, startCallbackServer } from '@oidc-playground/callback-server';
import {
  type MockOidcServer,
  type MockOidcServerOptions,
  startMockOidcServer,
} from '@oidc-playground/mock-oidc-server';
import {
  applyStepOutputToContext,
  createDefaultStepRegistry,
  fetchDiscoveryDocument,
  fetchJwksDocument,
  getRequiredEndpoint,
  inspectJwt,
  resolveEndpoints,
} from '@oidc-playground/oauth-core';
import {
  type ClientDTO,
  type EffectiveEndpoints,
  type Experiment,
  type HttpTrace,
  type JwtClaimCheck,
  type OidcClaimCheckName,
  type Run,
  type RunContext,
  type RunStep,
  type SecretStore,
  type Server,
  type StepExecutionContext,
  type StepExecutionResult,
  runIndexSchema,
} from '@oidc-playground/shared';
import {
  StorageConstraintError,
  type WorkspaceStorage,
  createWorkspaceStorage,
  secretsVaultSchema,
} from '@oidc-playground/storage';
import { afterEach, describe, expect, it } from 'vitest';

function createDeterministicSecretStore(): SecretStore {
  const prefix = 'test-vault-v1:';
  return {
    isKeychainAvailable: () => true,
    encrypt(plaintext: string): string {
      return `${prefix}${Buffer.from(plaintext, 'utf8').toString('base64')}`;
    },
    decrypt(ciphertext: string): string {
      if (!ciphertext.startsWith(prefix)) {
        throw new Error('Invalid ciphertext prefix in deterministic SecretStore');
      }
      return Buffer.from(ciphertext.slice(prefix.length), 'base64').toString('utf8');
    },
  };
}

async function getAvailableLoopbackPort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const probe = net.createServer();
    probe.unref();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address() as AddressInfo | null;
      if (!address) {
        probe.close(() => reject(new Error('Failed to allocate loopback port')));
        return;
      }
      const { port } = address;
      probe.close((err) => {
        if (err) {
          reject(err);
        } else {
          resolve(port);
        }
      });
    });
  });
}

type BrowserSimulator = (authorizeUrl: string) => Promise<void>;

const defaultBrowserSimulator: BrowserSimulator = async (authorizeUrl: string) => {
  const response = await fetch(authorizeUrl);
  await response.arrayBuffer();
  if (!response.ok) {
    throw new Error(`Simulated browser navigation failed with HTTP ${response.status}`);
  }
};

interface ExecutePendingStepsOptions {
  storage: WorkspaceStorage;
  runId: string;
  simulateBrowser?: BrowserSimulator;
  trackCallbackHandle: (handle: CallbackServerHandle) => void;
}

async function executeSingleStep(
  registry: ReturnType<typeof createDefaultStepRegistry>,
  step: RunStep,
  baseContext: Omit<StepExecutionContext<unknown>, 'config'>,
): Promise<StepExecutionResult> {
  switch (step.type) {
    case 'authorize':
      return registry.execute('authorize', {
        ...baseContext,
        config: step.configSnapshot,
      });
    case 'token_exchange':
      return registry.execute('token_exchange', {
        ...baseContext,
        config: step.configSnapshot,
      });
    case 'userinfo':
      return registry.execute('userinfo', {
        ...baseContext,
        config: step.configSnapshot,
      });
    case 'token_refresh':
      return registry.execute('token_refresh', {
        ...baseContext,
        config: step.configSnapshot,
      });
  }
}

async function executePendingRunSteps(options: ExecutePendingStepsOptions): Promise<Run> {
  const { storage, runId, trackCallbackHandle } = options;
  const simulateBrowser = options.simulateBrowser ?? defaultBrowserSimulator;
  const registry = createDefaultStepRegistry();

  const initialRun = await storage.runs.getById(runId);
  if (!initialRun) {
    throw new Error(`Run "${runId}" not found`);
  }

  const server = await storage.servers.getById(initialRun.serverId);
  if (!server) {
    throw new Error(`Server "${initialRun.serverId}" not found`);
  }

  const client = await storage.clients.getById(initialRun.clientId);
  if (!client) {
    throw new Error(`Client "${initialRun.clientId}" not found`);
  }

  const { clientSecret } = await storage.clients.revealSecret(client.id);
  const endpoints: EffectiveEndpoints = resolveEndpoints(
    server.discoveryJson,
    server.endpointsOverride,
  );

  let runContext: RunContext = initialRun.context;
  let nextSeq =
    initialRun.traces.length === 0
      ? 0
      : Math.max(...initialRun.traces.map((trace) => trace.seq)) + 1;

  await storage.runs.updateRunStatus(runId, 'running', null);

  const sortedSteps = [...initialRun.steps].sort((a, b) => a.position - b.position);
  const abortController = new AbortController();

  for (const step of sortedSteps) {
    if (step.status !== 'pending') {
      continue;
    }

    if (!step.enabled) {
      await storage.runs.updateStepExecution(runId, step.id, {
        status: 'skipped',
        completedAt: new Date().toISOString(),
      });
      continue;
    }

    const startedAt = new Date().toISOString();
    await storage.runs.updateStepExecution(runId, step.id, {
      status: 'running',
      startedAt,
    });

    const result = await executeSingleStep(registry, step, {
      runId,
      runStep: step,
      server,
      endpoints,
      client,
      clientSecret,
      runContext,
      signal: abortController.signal,
      nextTraceSeq: () => {
        const seq = nextSeq;
        nextSeq += 1;
        return seq;
      },
      emitTrace: async (trace: HttpTrace) => {
        await storage.runs.appendTrace(runId, trace, { linkToStep: true });
      },
      onWaitingCallback: async () => {
        await storage.runs.updateRunStatus(runId, 'waiting_callback');
        await storage.runs.updateStepExecution(runId, step.id, {
          status: 'waiting_callback',
        });
      },
      waitForCallback: async (redirectUri: string, authorizeUrl: string) => {
        const callbackServer = await startCallbackServer({
          redirectUri,
          timeoutMs: 10_000,
        });
        trackCallbackHandle(callbackServer);

        const callbackPromise = callbackServer.waitForCallback();
        const browserPromise = simulateBrowser(authorizeUrl).catch((error) => {
          callbackServer.cancel();
          throw error;
        });

        const [callbackResult] = await Promise.all([callbackPromise, browserPromise]);
        await storage.runs.updateRunStatus(runId, 'running');
        return callbackResult;
      },
    });

    const completedAt = new Date().toISOString();
    await storage.runs.updateStepExecution(runId, step.id, {
      status: result.status,
      inputsResolved: result.inputsResolved,
      outputs: result.outputs,
      errorMessage: result.errorMessage ?? null,
      completedAt,
    });

    runContext = applyStepOutputToContext(runContext, step.id, result.outputs);
    await storage.runs.updateContext(runId, runContext);

    if (result.status !== 'succeeded' && !step.continueOnError) {
      await storage.runs.updateRunStatus(runId, 'failed', completedAt);
      const failedRun = await storage.runs.getById(runId);
      if (!failedRun) {
        throw new Error(`Run "${runId}" missing after failure`);
      }
      return failedRun;
    }
  }

  await storage.runs.updateRunStatus(runId, 'completed', new Date().toISOString());
  const completedRun = await storage.runs.getById(runId);
  if (!completedRun) {
    throw new Error(`Run "${runId}" missing after completion`);
  }
  return completedRun;
}

function getClaimCheck(checks: readonly JwtClaimCheck[], name: OidcClaimCheckName): JwtClaimCheck {
  const found = checks.find((check) => check.claim === name);
  if (!found) {
    throw new Error(`Expected claim check "${name}" in JWT inspection result`);
  }
  return found;
}

describe('End-to-End OAuth 2.0 / OIDC Integration Pipeline', () => {
  const tempDirs: string[] = [];
  const mockServers: MockOidcServer[] = [];
  const callbackHandles: CallbackServerHandle[] = [];

  afterEach(async () => {
    for (const handle of callbackHandles.splice(0)) {
      handle.cancel();
    }
    await Promise.all(mockServers.splice(0).map((server) => server.close()));
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  async function createTestWorkspace(): Promise<{
    workspaceDir: string;
    storage: WorkspaceStorage;
  }> {
    const workspaceDir = await mkdtemp(path.join(os.tmpdir(), 'oidc-e2e-'));
    tempDirs.push(workspaceDir);
    const storage = createWorkspaceStorage({
      workspaceDir,
      secretStore: createDeterministicSecretStore(),
    });
    return { workspaceDir, storage };
  }

  async function startTrackedMockIdp(options?: MockOidcServerOptions): Promise<MockOidcServer> {
    const server = await startMockOidcServer(options);
    mockServers.push(server);
    return server;
  }

  async function setupDiscoveredServerAndClient(options: {
    storage: WorkspaceStorage;
    mockIdp: MockOidcServer;
    clientId?: string;
    clientSecret?: string;
    tokenAuthMethod?: ClientDTO['tokenAuthMethod'];
    redirectUri?: string;
  }): Promise<{ server: Server; client: ClientDTO; redirectUri: string }> {
    const redirectUri =
      options.redirectUri ?? `http://127.0.0.1:${await getAvailableLoopbackPort()}/callback`;

    const createdServer = await options.storage.servers.create({
      name: 'Local Mock OIDC IdP',
      issuerUrl: options.mockIdp.issuerUrl,
      allowInsecureTls: false,
    });

    const discovery = await fetchDiscoveryDocument(createdServer.issuerUrl, {
      allowInsecureTls: createdServer.allowInsecureTls,
    });
    const endpoints = resolveEndpoints(discovery.document, createdServer.endpointsOverride);
    const jwksUri = getRequiredEndpoint(endpoints, 'jwks_uri');
    const jwks = await fetchJwksDocument(jwksUri, {
      allowInsecureTls: createdServer.allowInsecureTls,
    });

    const server = await options.storage.servers.update(createdServer.id, {
      discoveryJson: discovery.document,
      discoveryFetchedAt: discovery.fetchedAt,
      jwksJson: jwks.document,
      jwksFetchedAt: jwks.fetchedAt,
    });

    const client = await options.storage.clients.create({
      serverId: server.id,
      name: 'Integration Test Client',
      clientId: options.clientId ?? 'integration-client',
      tokenAuthMethod: options.tokenAuthMethod ?? 'client_secret_basic',
      redirectUri,
      defaultScopes: 'openid profile email offline_access',
      ...(options.clientSecret !== undefined ? { clientSecret: options.clientSecret } : {}),
    });

    return { server, client, redirectUri };
  }

  it('executes full happy-path 4-step pipeline, persists traces/context, and verifies all OIDC claims', async () => {
    const { workspaceDir, storage } = await createTestWorkspace();
    const port = await getAvailableLoopbackPort();
    const redirectUri = `http://127.0.0.1:${port}/callback`;

    const mockIdp = await startTrackedMockIdp({
      autoApprove: true,
      clients: [
        {
          clientId: 'confidential-app',
          clientSecret: 'super-secret-value',
          tokenAuthMethods: ['client_secret_basic'],
          redirectUris: [redirectUri],
        },
      ],
      user: {
        sub: 'user-42',
        name: 'Ada Lovelace',
        email: 'ada@example.test',
        email_verified: true,
      },
    });

    const { server, client } = await setupDiscoveredServerAndClient({
      storage,
      mockIdp,
      clientId: 'confidential-app',
      clientSecret: 'super-secret-value',
      tokenAuthMethod: 'client_secret_basic',
      redirectUri,
    });

    // Secret isolation check on ClientDTO
    expect(client.hasClientSecret).toBe(true);
    expect(client.clientSecretStorage).toBe('keychain');
    expect('plainClientSecret' in client).toBe(false);

    const experiment = await storage.experiments.create({
      clientId: client.id,
      name: 'Full 4-Step OIDC PKCE Flow',
      description: 'Discovery -> Authorize -> Token Exchange -> UserInfo -> Refresh',
      defaultExecutionMode: 'auto',
      steps: [
        {
          name: 'Authorize (PKCE S256)',
          type: 'authorize',
          config: { pkceMode: 'S256', openMode: 'system_browser' },
        },
        {
          name: 'Exchange Code for Tokens',
          type: 'token_exchange',
          config: {
            code: { mode: 'from_context' },
            codeVerifier: { mode: 'from_context' },
          },
        },
        {
          name: 'Fetch UserInfo',
          type: 'userinfo',
          config: {
            method: 'GET',
            accessToken: { mode: 'from_context' },
          },
        },
        {
          name: 'Refresh Access Token',
          type: 'token_refresh',
          config: {
            refreshToken: { mode: 'from_context' },
          },
        },
      ],
    });

    const startedRun = await storage.runs.createFromExperiment({
      experimentId: experiment.id,
      executionMode: 'auto',
    });

    const completedRun = await executePendingRunSteps({
      storage,
      runId: startedRun.id,
      trackCallbackHandle: (handle) => callbackHandles.push(handle),
    });

    expect(completedRun.status).toBe('completed');
    expect(completedRun.completedAt).not.toBeNull();
    expect(completedRun.steps).toHaveLength(4);
    expect(completedRun.steps.every((step) => step.status === 'succeeded')).toBe(true);

    // Reload from disk using a fresh storage instance to verify full persistence
    const reloadedStorage = createWorkspaceStorage({
      workspaceDir,
      secretStore: createDeterministicSecretStore(),
    });
    const persistedRun = await reloadedStorage.runs.getById(completedRun.id);
    expect(persistedRun).not.toBeNull();
    if (!persistedRun) {
      return;
    }

    const runList = await reloadedStorage.runs.list({ experimentId: experiment.id });
    expect(runList).toHaveLength(1);
    expect(runList[0]?.id).toBe(persistedRun.id);
    expect(runList[0]?.status).toBe('completed');

    // HttpTrace[] verification: 3 HTTP steps (token_exchange, userinfo, token_refresh)
    expect(persistedRun.traces).toHaveLength(3);
    expect(persistedRun.traces.map((trace) => trace.seq)).toEqual([0, 1, 2]);
    expect(persistedRun.traces.map((trace) => trace.responseStatus)).toEqual([200, 200, 200]);

    const [authStep, tokenStep, userinfoStep, refreshStep] = persistedRun.steps;
    expect(authStep?.outputs?.stateMatched).toBe(true);
    expect(authStep?.outputs?.code).toBeTruthy();
    expect(authStep?.outputs?.codeVerifier).toBeTruthy();
    expect(authStep?.outputs?.nonce).toBeTruthy();
    expect(authStep?.traceIds).toEqual([]);

    expect(tokenStep?.traceIds).toHaveLength(1);
    expect(tokenStep?.outputs?.accessToken).toBeTruthy();
    expect(tokenStep?.outputs?.refreshToken).toBeTruthy();
    expect(tokenStep?.outputs?.idToken).toBeTruthy();

    expect(userinfoStep?.traceIds).toHaveLength(1);
    expect(userinfoStep?.outputs?.userinfo).toMatchObject({
      sub: 'user-42',
      name: 'Ada Lovelace',
      email: 'ada@example.test',
      email_verified: true,
    });

    expect(refreshStep?.traceIds).toHaveLength(1);
    expect(refreshStep?.outputs?.accessToken).toBeTruthy();
    expect(refreshStep?.outputs?.refreshToken).toBeTruthy();
    expect(refreshStep?.outputs?.refreshToken).not.toBe(tokenStep?.outputs?.refreshToken);

    // RunContext hydrated with latest pointers and all 4 stepOutputs
    expect(Object.keys(persistedRun.context.stepOutputs)).toHaveLength(4);
    expect(persistedRun.context.accessToken).toBe(refreshStep?.outputs?.accessToken);
    expect(persistedRun.context.refreshToken).toBe(refreshStep?.outputs?.refreshToken);

    // Verify ID Token from token_exchange against Server's JWKS and OIDC claims
    const idToken = tokenStep?.outputs?.idToken;
    const accessToken = tokenStep?.outputs?.accessToken;
    const expectedNonce = authStep?.outputs?.nonce;
    expect(typeof idToken).toBe('string');
    expect(typeof accessToken).toBe('string');
    expect(typeof expectedNonce).toBe('string');

    const inspection = await inspectJwt({
      token: idToken as string,
      tokenKind: 'id_token',
      expectedIssuer: server.issuerUrl,
      expectedClientId: client.clientId,
      expectedNonce: expectedNonce as string,
      accessTokenForAtHash: accessToken as string,
      jwks: server.jwksJson,
    });

    expect(inspection.format).toBe('jwt');
    expect(inspection.signatureVerified).toBe(true);
    expect(inspection.error).toBeNull();
    expect(getClaimCheck(inspection.checks, 'signature').status).toBe('pass');
    expect(getClaimCheck(inspection.checks, 'iss').status).toBe('pass');
    expect(getClaimCheck(inspection.checks, 'aud').status).toBe('pass');
    expect(getClaimCheck(inspection.checks, 'azp').status).toBe('pass');
    expect(getClaimCheck(inspection.checks, 'exp').status).toBe('pass');
    expect(getClaimCheck(inspection.checks, 'nonce').status).toBe('pass');
    expect(getClaimCheck(inspection.checks, 'at_hash').status).toBe('pass');
  });

  describe('negative & edge-case flows', () => {
    it('preserves HTTP 400 error in HttpTrace for literal invalid authorization code', async () => {
      const { storage } = await createTestWorkspace();
      const mockIdp = await startTrackedMockIdp({ autoApprove: true });
      const { client } = await setupDiscoveredServerAndClient({
        storage,
        mockIdp,
        tokenAuthMethod: 'none',
      });

      const experiment = await storage.experiments.create({
        clientId: client.id,
        name: 'Literal Invalid Code',
        steps: [
          {
            name: 'Token Exchange With Bad Code',
            type: 'token_exchange',
            config: {
              code: { mode: 'literal', value: 'bad-code' },
              codeVerifier: { mode: 'omit' },
            },
          },
        ],
      });

      const run = await storage.runs.createFromExperiment({ experimentId: experiment.id });
      const completed = await executePendingRunSteps({
        storage,
        runId: run.id,
        trackCallbackHandle: (handle) => callbackHandles.push(handle),
      });

      expect(completed.status).toBe('failed');
      const [step] = completed.steps;
      expect(step?.status).toBe('failed');
      expect(step?.outputs?.oauthError).toBe('invalid_grant');
      expect(step?.errorMessage).toContain('400');

      expect(completed.traces).toHaveLength(1);
      const [trace] = completed.traces;
      expect(trace?.responseStatus).toBe(400);
      expect(trace?.requestBody).toContain('code=bad-code');
      expect(trace?.responseBody).toContain('invalid_grant');
      expect(step?.traceIds).toEqual([trace?.id]);
    });

    it('rejects authorization code replay and honors continueOnError for subsequent steps', async () => {
      const { storage } = await createTestWorkspace();
      const mockIdp = await startTrackedMockIdp({ autoApprove: true });
      const { client } = await setupDiscoveredServerAndClient({
        storage,
        mockIdp,
        tokenAuthMethod: 'none',
      });

      const authStepId = randomUUID();
      const firstExchangeId = randomUUID();
      const replayExchangeId = randomUUID();
      const userinfoStepId = randomUUID();

      const experiment = await storage.experiments.create({
        clientId: client.id,
        name: 'Auth Code Replay + continueOnError',
        steps: [
          {
            id: authStepId,
            name: 'Authorize',
            type: 'authorize',
            config: { pkceMode: 'S256', openMode: 'system_browser' },
          },
          {
            id: firstExchangeId,
            name: 'Initial Token Exchange',
            type: 'token_exchange',
            config: {
              code: { mode: 'from_context', fromStepId: authStepId },
              codeVerifier: { mode: 'from_context', fromStepId: authStepId },
            },
          },
          {
            id: replayExchangeId,
            name: 'Replay Same Authorization Code',
            type: 'token_exchange',
            continueOnError: true,
            config: {
              code: { mode: 'from_context', fromStepId: authStepId },
              codeVerifier: { mode: 'from_context', fromStepId: authStepId },
            },
          },
          {
            id: userinfoStepId,
            name: 'UserInfo After Replay Failure',
            type: 'userinfo',
            config: {
              method: 'GET',
              accessToken: { mode: 'from_context', fromStepId: firstExchangeId },
            },
          },
        ],
      });

      const run = await storage.runs.createFromExperiment({ experimentId: experiment.id });
      const completed = await executePendingRunSteps({
        storage,
        runId: run.id,
        trackCallbackHandle: (handle) => callbackHandles.push(handle),
      });

      expect(completed.status).toBe('completed');
      const [authStep, firstExchange, replayExchange, userinfoStep] = completed.steps;
      expect(authStep?.status).toBe('succeeded');
      expect(firstExchange?.status).toBe('succeeded');
      expect(replayExchange?.status).toBe('failed');
      expect(replayExchange?.outputs?.oauthError).toBe('invalid_grant');
      expect(replayExchange?.outputs?.oauthErrorDescription).toContain('already been used');

      // Verify fromStepId was rewritten from experimentStepId to runStepId in configSnapshot
      expect(replayExchange?.type).toBe('token_exchange');
      if (replayExchange?.type === 'token_exchange') {
        expect(replayExchange.configSnapshot.code).toEqual({
          mode: 'from_context',
          fromStepId: authStep?.id,
        });
      }

      // continueOnError: true allowed UserInfo to execute and succeed
      expect(userinfoStep?.status).toBe('succeeded');
      expect(userinfoStep?.outputs?.userinfo).toBeDefined();

      const replayTrace = completed.traces.find((t) => t.runStepId === replayExchange?.id);
      expect(replayTrace?.responseStatus).toBe(400);
    });

    it('rejects omitted and wrong PKCE code_verifier at the mock IdP', async () => {
      const { storage } = await createTestWorkspace();
      const mockIdp = await startTrackedMockIdp({ autoApprove: true });
      const { client } = await setupDiscoveredServerAndClient({
        storage,
        mockIdp,
        tokenAuthMethod: 'none',
      });

      const authStepId = randomUUID();
      const experiment = await storage.experiments.create({
        clientId: client.id,
        name: 'PKCE Enforcement Negative Tests',
        steps: [
          {
            id: authStepId,
            name: 'Authorize with PKCE S256',
            type: 'authorize',
            config: { pkceMode: 'S256', openMode: 'system_browser' },
          },
          {
            name: 'Token Exchange (Omitted code_verifier)',
            type: 'token_exchange',
            continueOnError: true,
            config: {
              code: { mode: 'from_context', fromStepId: authStepId },
              codeVerifier: { mode: 'omit' },
            },
          },
          {
            name: 'Token Exchange (Wrong literal code_verifier)',
            type: 'token_exchange',
            config: {
              code: { mode: 'from_context', fromStepId: authStepId },
              codeVerifier: {
                mode: 'literal',
                value: 'wrong-verifier-that-does-not-match-challenge-123456',
              },
            },
          },
        ],
      });

      const run = await storage.runs.createFromExperiment({ experimentId: experiment.id });
      const completed = await executePendingRunSteps({
        storage,
        runId: run.id,
        trackCallbackHandle: (handle) => callbackHandles.push(handle),
      });

      expect(completed.status).toBe('failed');
      const [authStep, omittedStep, wrongStep] = completed.steps;
      expect(authStep?.status).toBe('succeeded');

      expect(omittedStep?.status).toBe('failed');
      expect(omittedStep?.outputs?.oauthError).toBe('invalid_grant');
      expect(omittedStep?.outputs?.oauthErrorDescription).toContain('Missing PKCE code_verifier');
      const omittedTrace = completed.traces.find((t) => t.runStepId === omittedStep?.id);
      expect(omittedTrace?.responseStatus).toBe(400);
      expect(omittedTrace?.requestBody).not.toContain('code_verifier=');

      expect(wrongStep?.status).toBe('failed');
      expect(wrongStep?.outputs?.oauthError).toBe('invalid_grant');
      expect(wrongStep?.outputs?.oauthErrorDescription).toContain('Invalid PKCE code_verifier');
      const wrongTrace = completed.traces.find((t) => t.runStepId === wrongStep?.id);
      expect(wrongTrace?.responseStatus).toBe(400);
      expect(wrongTrace?.requestBody).toContain(
        'code_verifier=wrong-verifier-that-does-not-match-challenge-123456',
      );
    });

    it('rejects reusing a rotated old refresh_token via fromStepId reference', async () => {
      const { storage } = await createTestWorkspace();
      const mockIdp = await startTrackedMockIdp({ autoApprove: true });
      const { client } = await setupDiscoveredServerAndClient({
        storage,
        mockIdp,
        tokenAuthMethod: 'none',
      });

      const exchangeStepId = randomUUID();
      const experiment = await storage.experiments.create({
        clientId: client.id,
        name: 'Rotated Refresh Token Reuse',
        steps: [
          {
            name: 'Authorize',
            type: 'authorize',
            config: { pkceMode: 'S256', openMode: 'system_browser' },
          },
          {
            id: exchangeStepId,
            name: 'Initial Token Exchange',
            type: 'token_exchange',
            config: {
              code: { mode: 'from_context' },
              codeVerifier: { mode: 'from_context' },
            },
          },
          {
            name: 'First Refresh (Rotates Refresh Token)',
            type: 'token_refresh',
            config: {
              refreshToken: { mode: 'from_context', fromStepId: exchangeStepId },
            },
          },
          {
            name: 'Reuse Rotated Old Refresh Token',
            type: 'token_refresh',
            config: {
              refreshToken: { mode: 'from_context', fromStepId: exchangeStepId },
            },
          },
        ],
      });

      const run = await storage.runs.createFromExperiment({ experimentId: experiment.id });
      const completed = await executePendingRunSteps({
        storage,
        runId: run.id,
        trackCallbackHandle: (handle) => callbackHandles.push(handle),
      });

      expect(completed.status).toBe('failed');
      const [, exchangeStep, firstRefresh, reuseRefresh] = completed.steps;
      expect(exchangeStep?.status).toBe('succeeded');
      expect(firstRefresh?.status).toBe('succeeded');
      expect(firstRefresh?.outputs?.refreshToken).toBeTruthy();
      expect(firstRefresh?.outputs?.refreshToken).not.toBe(exchangeStep?.outputs?.refreshToken);

      expect(reuseRefresh?.status).toBe('failed');
      expect(reuseRefresh?.outputs?.oauthError).toBe('invalid_grant');
      expect(reuseRefresh?.outputs?.oauthErrorDescription).toContain('already been used');

      const reuseTrace = completed.traces.find((t) => t.runStepId === reuseRefresh?.id);
      expect(reuseTrace?.responseStatus).toBe(400);
      expect(reuseTrace?.requestBody).toContain(
        `refresh_token=${encodeURIComponent(exchangeStep?.outputs?.refreshToken ?? '')}`,
      );
    });

    it('captures state mismatch cleanly (stateMatched: false) while preserving callback query params', async () => {
      const { storage } = await createTestWorkspace();
      const mockIdp = await startTrackedMockIdp({ autoApprove: true });
      const { client } = await setupDiscoveredServerAndClient({
        storage,
        mockIdp,
        tokenAuthMethod: 'none',
      });

      const experiment = await storage.experiments.create({
        clientId: client.id,
        name: 'Callback State Mismatch',
        steps: [
          {
            name: 'Authorize With Tampered State',
            type: 'authorize',
            config: {
              pkceMode: 'S256',
              stateOverride: 'expected-original-state',
              openMode: 'system_browser',
            },
          },
          {
            name: 'Token Exchange (Should Not Run)',
            type: 'token_exchange',
            config: {},
          },
        ],
      });

      const run = await storage.runs.createFromExperiment({ experimentId: experiment.id });
      const completed = await executePendingRunSteps({
        storage,
        runId: run.id,
        trackCallbackHandle: (handle) => callbackHandles.push(handle),
        simulateBrowser: async (authorizeUrl: string) => {
          const authResponse = await fetch(authorizeUrl, { redirect: 'manual' });
          await authResponse.arrayBuffer();
          const location = authResponse.headers.get('location');
          if (!location) {
            throw new Error(`Expected 302 Location from IdP, got HTTP ${authResponse.status}`);
          }
          const tamperedCallbackUrl = new URL(location);
          tamperedCallbackUrl.searchParams.set('state', 'tampered-state-value');
          const callbackResponse = await fetch(tamperedCallbackUrl.toString());
          await callbackResponse.arrayBuffer();
          if (!callbackResponse.ok) {
            throw new Error(`Callback server returned HTTP ${callbackResponse.status}`);
          }
        },
      });

      expect(completed.status).toBe('failed');
      const [authStep, tokenStep] = completed.steps;
      expect(authStep?.status).toBe('failed');
      expect(authStep?.errorMessage).toContain('state mismatch');
      expect(authStep?.outputs?.stateMatched).toBe(false);
      expect(authStep?.outputs?.state).toBe('expected-original-state');
      expect(authStep?.outputs?.code).toBeTruthy();
      expect(authStep?.outputs?.callbackParams).toEqual({
        code: authStep?.outputs?.code,
        state: 'tampered-state-value',
      });

      expect(tokenStep?.status).toBe('pending');
    });
  });

  it('supports appending and executing ad-hoc steps after simulated app restart without mutating parent Experiment', async () => {
    const { workspaceDir, storage } = await createTestWorkspace();
    const mockIdp = await startTrackedMockIdp({
      autoApprove: true,
      user: {
        sub: 'restart-user',
        name: 'Grace Hopper',
        email: 'grace@example.test',
      },
    });
    const { client } = await setupDiscoveredServerAndClient({
      storage,
      mockIdp,
      clientId: 'restart-client',
      clientSecret: 'restart-secret',
      tokenAuthMethod: 'client_secret_post',
    });

    const experiment = await storage.experiments.create({
      clientId: client.id,
      name: 'Two-Step Base Experiment',
      description: 'Must remain untouched when ad-hoc steps run',
      steps: [
        {
          name: 'Authorize',
          type: 'authorize',
          config: { pkceMode: 'S256', openMode: 'system_browser' },
        },
        {
          name: 'Token Exchange',
          type: 'token_exchange',
          config: {},
        },
      ],
    });
    const experimentSnapshotBefore = structuredClone(experiment);

    const initialRun = await storage.runs.createFromExperiment({ experimentId: experiment.id });
    const finishedInitialRun = await executePendingRunSteps({
      storage,
      runId: initialRun.id,
      trackCallbackHandle: (handle) => callbackHandles.push(handle),
    });
    expect(finishedInitialRun.status).toBe('completed');
    expect(finishedInitialRun.steps).toHaveLength(2);
    expect(finishedInitialRun.traces).toHaveLength(1);

    // Simulate full application restart with a new WorkspaceStorage against the same disk dir
    const restartedStorage = createWorkspaceStorage({
      workspaceDir,
      secretStore: createDeterministicSecretStore(),
    });

    const reloadedRun = await restartedStorage.runs.getById(finishedInitialRun.id);
    expect(reloadedRun).not.toBeNull();
    if (!reloadedRun) {
      return;
    }

    // Executed steps must remain immutable
    const firstExecutedStepId = reloadedRun.steps[0]?.id;
    expect(firstExecutedStepId).toBeDefined();
    await expect(
      restartedStorage.runs.updateStepExecution(reloadedRun.id, firstExecutedStepId as string, {
        status: 'pending',
      }),
    ).rejects.toBeInstanceOf(StorageConstraintError);

    // Append ad-hoc userinfo and token_refresh steps
    await restartedStorage.runs.appendAdHocStep({
      runId: reloadedRun.id,
      step: {
        name: 'Ad-hoc UserInfo',
        type: 'userinfo',
        config: {
          method: 'POST',
          accessToken: { mode: 'from_context' },
        },
      },
    });
    const runWithAdHocSteps = await restartedStorage.runs.appendAdHocStep({
      runId: reloadedRun.id,
      step: {
        name: 'Ad-hoc Token Refresh',
        type: 'token_refresh',
        config: {
          refreshToken: { mode: 'from_context' },
        },
      },
    });

    expect(runWithAdHocSteps.status).toBe('paused');
    expect(runWithAdHocSteps.completedAt).toBeNull();
    expect(runWithAdHocSteps.steps).toHaveLength(4);

    const adHocUserinfo = runWithAdHocSteps.steps[2];
    const adHocRefresh = runWithAdHocSteps.steps[3];
    expect(adHocUserinfo?.origin).toBe('ad_hoc');
    expect(adHocUserinfo?.experimentStepId).toBeNull();
    expect(adHocUserinfo?.status).toBe('pending');
    expect(adHocRefresh?.origin).toBe('ad_hoc');
    expect(adHocRefresh?.experimentStepId).toBeNull();
    expect(adHocRefresh?.status).toBe('pending');

    // Execute newly appended ad-hoc steps using hydrated RunContext
    const finalRun = await executePendingRunSteps({
      storage: restartedStorage,
      runId: runWithAdHocSteps.id,
      trackCallbackHandle: (handle) => callbackHandles.push(handle),
    });

    expect(finalRun.status).toBe('completed');
    expect(finalRun.steps.every((step) => step.status === 'succeeded')).toBe(true);
    expect(finalRun.traces).toHaveLength(3);
    expect(finalRun.traces.map((t) => t.seq)).toEqual([0, 1, 2]);
    expect(finalRun.steps[2]?.outputs?.userinfo).toMatchObject({
      sub: 'restart-user',
      name: 'Grace Hopper',
      email: 'grace@example.test',
    });
    expect(finalRun.steps[3]?.outputs?.accessToken).toBeTruthy();
    expect(finalRun.steps[3]?.outputs?.accessToken).not.toBe(
      finishedInitialRun.steps[1]?.outputs?.accessToken,
    );

    // Parent Experiment on disk must be completely untouched
    const reloadedExperiment: Experiment | null = await restartedStorage.experiments.getById(
      experiment.id,
    );
    expect(reloadedExperiment).toEqual(experimentSnapshotBefore);
  });

  it('retries JWKS fetch once on unknown kid after mock IdP key rotation', async () => {
    const { storage } = await createTestWorkspace();
    const mockIdp = await startTrackedMockIdp({ autoApprove: true });
    const { server, client } = await setupDiscoveredServerAndClient({
      storage,
      mockIdp,
      tokenAuthMethod: 'none',
    });

    const staleJwks = server.jwksJson;
    expect(staleJwks?.keys).toHaveLength(1);
    const oldKid = staleJwks?.keys[0]?.kid;
    expect(typeof oldKid).toBe('string');

    // Rotate signing keys on the mock IdP (drops old key from /jwks)
    const rotation = await mockIdp.rotateKeys({ keepPrevious: false });
    expect(rotation.previousKid).toBe(oldKid);
    expect(rotation.kid).not.toBe(oldKid);

    // Run authorize + token_exchange to obtain an ID token signed by the new kid
    const experiment = await storage.experiments.create({
      clientId: client.id,
      name: 'Post-Rotation Token Issuance',
      steps: [
        {
          name: 'Authorize',
          type: 'authorize',
          config: { pkceMode: 'S256', openMode: 'system_browser' },
        },
        {
          name: 'Token Exchange',
          type: 'token_exchange',
          config: {},
        },
      ],
    });
    const run = await storage.runs.createFromExperiment({ experimentId: experiment.id });
    const completed = await executePendingRunSteps({
      storage,
      runId: run.id,
      trackCallbackHandle: (handle) => callbackHandles.push(handle),
    });

    expect(completed.status).toBe('completed');
    const idToken = completed.steps[1]?.outputs?.idToken;
    const accessToken = completed.steps[1]?.outputs?.accessToken;
    const nonce = completed.steps[0]?.outputs?.nonce;
    expect(typeof idToken).toBe('string');
    expect(typeof accessToken).toBe('string');

    const jwksUri = getRequiredEndpoint(
      resolveEndpoints(server.discoveryJson, server.endpointsOverride),
      'jwks_uri',
    );
    let refreshCallCount = 0;

    const inspection = await inspectJwt({
      token: idToken as string,
      tokenKind: 'id_token',
      expectedIssuer: server.issuerUrl,
      expectedClientId: client.clientId,
      expectedNonce: nonce,
      accessTokenForAtHash: accessToken,
      jwks: staleJwks,
      refreshJwks: async () => {
        refreshCallCount += 1;
        const fetched = await fetchJwksDocument(jwksUri, {
          allowInsecureTls: server.allowInsecureTls,
        });
        await storage.servers.update(server.id, {
          jwksJson: fetched.document,
          jwksFetchedAt: fetched.fetchedAt,
        });
        return fetched.document;
      },
    });

    expect(refreshCallCount).toBe(1);
    expect(inspection.signatureVerified).toBe(true);
    expect(inspection.signingKeyId).toBe(rotation.kid);
    expect(inspection.error).toBeNull();

    const sigCheck = getClaimCheck(inspection.checks, 'signature');
    expect(sigCheck.status).toBe('pass');
    expect(sigCheck.message).toContain('refreshed JWKS');

    const updatedServer = await storage.servers.getById(server.id);
    expect(updatedServer?.jwksJson?.keys.map((k) => k.kid)).toEqual([rotation.kid]);
  });

  it('cascade-deletes Server, its Clients, Experiments, Runs, runs/index.json entries, and vault secret', async () => {
    const { workspaceDir, storage } = await createTestWorkspace();
    const mockIdp = await startTrackedMockIdp({ autoApprove: true });

    // Target server + client + experiment + run
    const { server: targetServer, client: targetClient } = await setupDiscoveredServerAndClient({
      storage,
      mockIdp,
      clientId: 'cascade-target-client',
      clientSecret: 'target-secret-123',
      tokenAuthMethod: 'client_secret_basic',
    });

    const targetExperiment = await storage.experiments.create({
      clientId: targetClient.id,
      name: 'Target Experiment',
      steps: [
        {
          name: 'Authorize',
          type: 'authorize',
          config: { pkceMode: 'S256', openMode: 'system_browser' },
        },
        {
          name: 'Token Exchange',
          type: 'token_exchange',
          config: {},
        },
      ],
    });
    const targetRunDraft = await storage.runs.createFromExperiment({
      experimentId: targetExperiment.id,
    });
    const targetRun = await executePendingRunSteps({
      storage,
      runId: targetRunDraft.id,
      trackCallbackHandle: (handle) => callbackHandles.push(handle),
    });

    // Unrelated second server + client + experiment + run to ensure cascade delete is scoped
    const { server: otherServer, client: otherClient } = await setupDiscoveredServerAndClient({
      storage,
      mockIdp,
      clientId: 'unrelated-client',
      clientSecret: 'other-secret-456',
      tokenAuthMethod: 'client_secret_basic',
    });
    const otherExperiment = await storage.experiments.create({
      clientId: otherClient.id,
      name: 'Unrelated Experiment',
      steps: [
        {
          name: 'Authorize',
          type: 'authorize',
          config: { pkceMode: 'S256', openMode: 'system_browser' },
        },
      ],
    });
    const otherRun = await storage.runs.createFromExperiment({
      experimentId: otherExperiment.id,
    });

    // Confirm all files exist prior to delete
    expect(existsSync(storage.paths.serverFile(targetServer.id))).toBe(true);
    expect(existsSync(storage.paths.clientFile(targetClient.id))).toBe(true);
    expect(existsSync(storage.paths.experimentFile(targetExperiment.id))).toBe(true);
    expect(existsSync(storage.paths.runFile(targetRun.id))).toBe(true);
    expect(await storage.vault.getSecret(targetClient.id)).toBe('target-secret-123');

    // Execute cascade delete on targetServer
    await storage.servers.delete(targetServer.id);

    // Target entity files and repository lookups are gone
    expect(existsSync(storage.paths.serverFile(targetServer.id))).toBe(false);
    expect(existsSync(storage.paths.clientFile(targetClient.id))).toBe(false);
    expect(existsSync(storage.paths.experimentFile(targetExperiment.id))).toBe(false);
    expect(existsSync(storage.paths.runFile(targetRun.id))).toBe(false);

    expect(await storage.servers.getById(targetServer.id)).toBeNull();
    expect(await storage.clients.list(targetServer.id)).toEqual([]);
    expect(await storage.experiments.list(targetClient.id)).toEqual([]);
    expect(await storage.runs.getById(targetRun.id)).toBeNull();
    expect(await storage.runs.list({ serverId: targetServer.id })).toEqual([]);
    expect(await storage.vault.getSecret(targetClient.id)).toBeNull();

    // Inspect runs/index.json directly on disk
    const rawIndex = JSON.parse(await readFile(storage.paths.runsIndexFile, 'utf8')) as unknown;
    const parsedIndex = runIndexSchema.parse(rawIndex);
    expect(parsedIndex.runs.some((entry) => entry.id === targetRun.id)).toBe(false);
    expect(parsedIndex.runs.some((entry) => entry.id === otherRun.id)).toBe(true);

    // Inspect secrets.vault directly on disk
    const rawVault = JSON.parse(await readFile(storage.paths.secretsVaultFile, 'utf8')) as unknown;
    const parsedVault = secretsVaultSchema.safeParse(rawVault);
    expect(parsedVault.success).toBe(true);
    if (parsedVault.success) {
      expect(targetClient.id in parsedVault.data.entries).toBe(false);
      expect(otherClient.id in parsedVault.data.entries).toBe(true);
    }

    // Unrelated server entities remain intact
    expect(await storage.servers.getById(otherServer.id)).not.toBeNull();
    expect(await storage.clients.getById(otherClient.id)).not.toBeNull();
    expect(await storage.experiments.getById(otherExperiment.id)).not.toBeNull();
    expect(await storage.runs.getById(otherRun.id)).not.toBeNull();
    expect(await storage.vault.getSecret(otherClient.id)).toBe('other-secret-456');

    // Also ensure workspaceDir was created inside os.tmpdir()
    expect(workspaceDir.startsWith(os.tmpdir())).toBe(true);
  });
});
