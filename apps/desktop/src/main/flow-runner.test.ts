import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { type CallbackServerHandle, startCallbackServer } from '@oidc-playground/callback-server';
import {
  StepRegistry,
  authorizeStepHandler,
  createDefaultStepRegistry,
} from '@oidc-playground/oauth-core';
import {
  type CallbackResult,
  type RunUpdatedEvent,
  type SecretStore,
  type StepHandler,
  authorizeStepConfigSchema,
  tokenExchangeStepConfigSchema,
  tokenRefreshStepConfigSchema,
  userinfoStepConfigSchema,
} from '@oidc-playground/shared';
import { createWorkspaceStorage } from '@oidc-playground/storage';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FlowRunner, FlowRunnerError } from './flow-runner.js';

function createDeterministicSecretStore(): SecretStore {
  return {
    isKeychainAvailable: () => true,
    encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8').toString('base64'),
    decrypt: (cipher) => {
      const decoded = Buffer.from(cipher, 'base64').toString('utf8');
      return decoded.startsWith('enc:') ? decoded.slice(4) : decoded;
    },
  };
}

function createDeferredCallbackHandle(redirectUri: string): {
  handle: CallbackServerHandle;
  resolveCallback: (result: CallbackResult) => void;
  cancelSpy: ReturnType<typeof vi.fn>;
} {
  type State =
    | { status: 'pending' }
    | { status: 'resolved'; result: CallbackResult }
    | { status: 'rejected'; error: Error };

  let state: State = { status: 'pending' };
  const waiters: Array<{
    resolve: (result: CallbackResult) => void;
    reject: (error: Error) => void;
  }> = [];

  const resolveCallback = (result: CallbackResult): void => {
    if (state.status !== 'pending') {
      return;
    }
    state = { status: 'resolved', result };
    for (const waiter of waiters.splice(0)) {
      waiter.resolve(result);
    }
  };

  const cancelSpy = vi.fn(() => {
    if (state.status !== 'pending') {
      return;
    }
    const err = new Error('Callback listener was cancelled.');
    err.name = 'CallbackServerError';
    state = { status: 'rejected', error: err };
    for (const waiter of waiters.splice(0)) {
      waiter.reject(err);
    }
  });

  return {
    handle: {
      port: 4815,
      redirectUri,
      waitForCallback: () => {
        if (state.status === 'resolved') {
          return Promise.resolve(state.result);
        }
        if (state.status === 'rejected') {
          return Promise.reject(state.error);
        }
        return new Promise<CallbackResult>((resolve, reject) => {
          waiters.push({ resolve, reject });
        });
      },
      cancel: cancelSpy,
    },
    resolveCallback,
    cancelSpy,
  };
}

describe('FlowRunner', () => {
  const tempDirs: string[] = [];

  async function createTempWorkspace() {
    const workspaceDir = await mkdtemp(path.join(tmpdir(), 'oidc-flow-runner-'));
    tempDirs.push(workspaceDir);
    const secretStore = createDeterministicSecretStore();
    const storage = createWorkspaceStorage({ workspaceDir, secretStore });

    const server = await storage.servers.create({
      name: 'Mock IdP',
      issuerUrl: 'http://127.0.0.1:4900',
      endpointsOverride: {
        authorization_endpoint: 'http://127.0.0.1:4900/authorize',
        token_endpoint: 'http://127.0.0.1:4900/token',
        userinfo_endpoint: 'http://127.0.0.1:4900/userinfo',
      },
    });

    const client = await storage.clients.create({
      serverId: server.id,
      name: 'Playground Client',
      clientId: 'playground-client',
      tokenAuthMethod: 'client_secret_basic',
      redirectUri: 'http://127.0.0.1:4815/callback',
      defaultScopes: 'openid profile email offline_access',
      clientSecret: 'super-secret-client-credential',
    });

    return { workspaceDir, secretStore, storage, server, client };
  }

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        await rm(dir, { recursive: true, force: true });
      }
    }
  });

  it('runs auto mode end-to-end, rewrites fromStepId snapshot references, persists traces, and isolates clientSecret', async () => {
    const { storage, client } = await createTempWorkspace();

    const authStepId = randomUUID();
    const tokenStepId = randomUUID();
    const userinfoStepId = randomUUID();

    const experiment = await storage.experiments.create({
      clientId: client.id,
      name: 'Full Auth Code + UserInfo',
      defaultExecutionMode: 'auto',
      steps: [
        {
          id: authStepId,
          position: 0,
          name: 'Authorize',
          type: 'authorize',
          config: { openMode: 'copy_url', pkceMode: 'S256' },
        },
        {
          id: tokenStepId,
          position: 1,
          name: 'Exchange Code',
          type: 'token_exchange',
          config: {
            code: { mode: 'from_context', fromStepId: authStepId },
            codeVerifier: { mode: 'from_context', fromStepId: authStepId },
          },
        },
        {
          id: userinfoStepId,
          position: 2,
          name: 'Fetch UserInfo',
          type: 'userinfo',
          config: {
            method: 'GET',
            accessToken: { mode: 'from_context', fromStepId: tokenStepId },
          },
        },
      ],
    });

    const observedSecrets: Array<string | null> = [];
    const observedFromStepIds: Record<string, string | undefined> = {};

    const registry = new StepRegistry()
      .register(authorizeStepHandler)
      .register({
        type: 'token_exchange',
        configSchema: tokenExchangeStepConfigSchema,
        async execute(ctx) {
          observedSecrets.push(ctx.clientSecret);
          const fromStepId =
            ctx.config.code.mode === 'from_context' ? ctx.config.code.fromStepId : undefined;
          observedFromStepIds.tokenExchangeCodeFromStepId = fromStepId;

          const resolvedCode = fromStepId
            ? ctx.runContext.stepOutputs[fromStepId]?.code
            : ctx.runContext.code;
          const resolvedVerifier =
            ctx.config.codeVerifier.mode === 'from_context' && ctx.config.codeVerifier.fromStepId
              ? ctx.runContext.stepOutputs[ctx.config.codeVerifier.fromStepId]?.codeVerifier
              : ctx.runContext.codeVerifier;

          expect(resolvedCode).toBe('auth-code-xyz');
          expect(typeof resolvedVerifier).toBe('string');

          const trace = {
            id: randomUUID(),
            runId: ctx.runId,
            runStepId: ctx.runStep.id,
            seq: ctx.nextTraceSeq(),
            method: 'POST',
            url: 'http://127.0.0.1:4900/token',
            requestHeaders: { 'Content-Type': 'application/x-www-form-urlencoded' },
            requestBody: 'grant_type=authorization_code&code=auth-code-xyz',
            responseStatus: 200,
            responseHeaders: { 'content-type': 'application/json' },
            responseBody: '{"access_token":"at-123","refresh_token":"rt-123"}',
            durationMs: 12,
            createdAt: new Date().toISOString(),
          };
          await ctx.emitTrace(trace);

          return {
            status: 'succeeded',
            inputsResolved: {
              tokenEndpoint: ctx.endpoints.token_endpoint.url,
              hasClientSecret: ctx.clientSecret !== null,
              // Even if a handler accidentally sets clientSecret, FlowRunner strips it.
              clientSecret: ctx.clientSecret,
            },
            outputs: {
              accessToken: 'at-123',
              refreshToken: 'rt-123',
              tokenType: 'Bearer',
            },
            traces: [trace],
          };
        },
      })
      .register({
        type: 'userinfo',
        configSchema: userinfoStepConfigSchema,
        async execute(ctx) {
          const fromStepId =
            ctx.config.accessToken.mode === 'from_context'
              ? ctx.config.accessToken.fromStepId
              : undefined;
          observedFromStepIds.userinfoAccessTokenFromStepId = fromStepId;
          const accessToken = fromStepId
            ? ctx.runContext.stepOutputs[fromStepId]?.accessToken
            : ctx.runContext.accessToken;
          expect(accessToken).toBe('at-123');

          const trace = {
            id: randomUUID(),
            runId: ctx.runId,
            runStepId: ctx.runStep.id,
            seq: ctx.nextTraceSeq(),
            method: 'GET',
            url: 'http://127.0.0.1:4900/userinfo',
            requestHeaders: { Authorization: 'Bearer at-123' },
            requestBody: null,
            responseStatus: 200,
            responseHeaders: { 'content-type': 'application/json' },
            responseBody: '{"sub":"user-1"}',
            durationMs: 8,
            createdAt: new Date().toISOString(),
          };
          await ctx.emitTrace(trace);

          return {
            status: 'succeeded',
            inputsResolved: { method: 'GET' },
            outputs: { userinfo: { sub: 'user-1' } },
            traces: [trace],
          };
        },
      });

    const events: RunUpdatedEvent[] = [];
    const openExternal = vi.fn();
    const copyToClipboard = vi.fn();
    const deferred = createDeferredCallbackHandle(client.redirectUri);

    const runner = new FlowRunner({
      servers: storage.servers,
      clients: storage.clients,
      experiments: storage.experiments,
      runs: storage.runs,
      stepRegistry: registry,
      startCallbackServer: vi.fn(async () => deferred.handle),
      openExternal,
      copyToClipboard,
      onRunUpdated: (event) => {
        events.push(event);
        if (event.run.status === 'waiting_callback' && event.activeAuthorizeUrl) {
          const authUrl = new URL(event.activeAuthorizeUrl);
          const state = authUrl.searchParams.get('state') ?? '';
          deferred.resolveCallback({
            url: `${client.redirectUri}?code=auth-code-xyz&state=${encodeURIComponent(state)}`,
            params: { code: 'auth-code-xyz', state },
            receivedAt: new Date().toISOString(),
          });
        }
      },
    });

    const completedRun = await runner.start({ experimentId: experiment.id });

    expect(completedRun.status).toBe('completed');
    expect(completedRun.completedAt).not.toBeNull();
    expect(completedRun.steps).toHaveLength(3);
    expect(completedRun.steps.every((s) => s.status === 'succeeded')).toBe(true);

    // Verify openMode: 'copy_url' copied URL instead of opening browser
    expect(copyToClipboard).toHaveBeenCalledTimes(1);
    expect(openExternal).not.toHaveBeenCalled();

    // Verify fromStepId snapshot rewriting: experimentStepId -> runStepId
    const [runAuthStep, runTokenStep, runUserinfoStep] = completedRun.steps;
    expect(runAuthStep?.id).not.toBe(authStepId);
    expect(runAuthStep?.experimentStepId).toBe(authStepId);
    expect(runTokenStep?.id).not.toBe(tokenStepId);
    expect(runTokenStep?.experimentStepId).toBe(tokenStepId);
    expect(runUserinfoStep?.id).not.toBe(userinfoStepId);
    expect(runUserinfoStep?.experimentStepId).toBe(userinfoStepId);

    if (runTokenStep?.type === 'token_exchange') {
      expect(runTokenStep.configSnapshot.code).toEqual({
        mode: 'from_context',
        fromStepId: runAuthStep?.id,
      });
      expect(runTokenStep.configSnapshot.codeVerifier).toEqual({
        mode: 'from_context',
        fromStepId: runAuthStep?.id,
      });
    }
    if (runUserinfoStep?.type === 'userinfo') {
      expect(runUserinfoStep.configSnapshot.accessToken).toEqual({
        mode: 'from_context',
        fromStepId: runTokenStep?.id,
      });
    }
    expect(observedFromStepIds.tokenExchangeCodeFromStepId).toBe(runAuthStep?.id);
    expect(observedFromStepIds.userinfoAccessTokenFromStepId).toBe(runTokenStep?.id);

    // Verify traces persisted with monotonic sequence numbers
    expect(completedRun.traces).toHaveLength(2);
    expect(completedRun.traces.map((t) => t.seq)).toEqual([0, 1]);
    expect(runTokenStep?.traceIds).toEqual([completedRun.traces[0]?.id]);
    expect(runUserinfoStep?.traceIds).toEqual([completedRun.traces[1]?.id]);

    // Verify clientSecret was provided to handler in memory, never serialized into Run or events
    expect(observedSecrets).toEqual(['super-secret-client-credential']);
    expect(JSON.stringify(completedRun)).not.toContain('super-secret-client-credential');
    expect(JSON.stringify(events)).not.toContain('super-secret-client-credential');

    // Verify persisted Run on disk matches returned Run
    const persisted = await storage.runs.getById(completedRun.id);
    expect(persisted).toEqual(completedRun);
  });

  it('supports step_by_step execution, skipping disabled steps, and continue()', async () => {
    const { storage, client } = await createTempWorkspace();

    const experiment = await storage.experiments.create({
      clientId: client.id,
      name: 'Step-by-step test',
      defaultExecutionMode: 'step_by_step',
      steps: [
        { name: 'Step 1', type: 'token_exchange', enabled: true, config: {} },
        { name: 'Step 2 (disabled)', type: 'userinfo', enabled: false, config: {} },
        { name: 'Step 3', type: 'userinfo', enabled: true, config: {} },
        { name: 'Step 4', type: 'token_refresh', enabled: true, config: {} },
      ],
    });

    const executedNames: string[] = [];
    const registry = new StepRegistry()
      .register({
        type: 'token_exchange',
        configSchema: tokenExchangeStepConfigSchema,
        async execute(ctx) {
          executedNames.push(ctx.runStep.name);
          return {
            status: 'succeeded',
            inputsResolved: {},
            outputs: { accessToken: 'at-1', refreshToken: 'rt-1' },
            traces: [],
          };
        },
      })
      .register({
        type: 'userinfo',
        configSchema: userinfoStepConfigSchema,
        async execute(ctx) {
          executedNames.push(ctx.runStep.name);
          return {
            status: 'succeeded',
            inputsResolved: {},
            outputs: { userinfo: { sub: 'alice' } },
            traces: [],
          };
        },
      })
      .register({
        type: 'token_refresh',
        configSchema: tokenRefreshStepConfigSchema,
        async execute(ctx) {
          executedNames.push(ctx.runStep.name);
          return {
            status: 'succeeded',
            inputsResolved: {},
            outputs: { accessToken: 'at-2', refreshToken: 'rt-2' },
            traces: [],
          };
        },
      });

    const runner = new FlowRunner({
      servers: storage.servers,
      clients: storage.clients,
      experiments: storage.experiments,
      runs: storage.runs,
      stepRegistry: registry,
      openExternal: vi.fn(),
      copyToClipboard: vi.fn(),
    });

    const started = await runner.start({
      experimentId: experiment.id,
      executionMode: 'step_by_step',
    });
    expect(started.status).toBe('pending');
    expect(started.steps.every((s) => s.status === 'pending')).toBe(true);
    expect(executedNames).toEqual([]);

    const afterStep1 = await runner.stepNext(started.id);
    expect(afterStep1.status).toBe('paused');
    expect(afterStep1.steps[0]?.status).toBe('succeeded');
    expect(afterStep1.steps[1]?.status).toBe('pending');
    expect(executedNames).toEqual(['Step 1']);

    // Next stepNext skips disabled Step 2 and executes Step 3, then pauses before Step 4
    const afterStep3 = await runner.stepNext(started.id);
    expect(afterStep3.status).toBe('paused');
    expect(afterStep3.steps[1]?.status).toBe('skipped');
    expect(afterStep3.steps[2]?.status).toBe('succeeded');
    expect(afterStep3.steps[3]?.status).toBe('pending');
    expect(executedNames).toEqual(['Step 1', 'Step 3']);

    // continue() finishes Step 4 and transitions Run to completed
    const finalRun = await runner.continue(started.id);
    expect(finalRun.status).toBe('completed');
    expect(finalRun.steps[3]?.status).toBe('succeeded');
    expect(finalRun.context.refreshToken).toBe('rt-2');
    expect(executedNames).toEqual(['Step 1', 'Step 3', 'Step 4']);
  });

  it('re-hydrates a completed Run from disk after simulated restart to append, edit, remove, and run ad-hoc steps', async () => {
    const { workspaceDir, secretStore, storage, client } = await createTempWorkspace();

    const experiment = await storage.experiments.create({
      clientId: client.id,
      name: 'Initial Run',
      defaultExecutionMode: 'auto',
      steps: [{ name: 'Exchange', type: 'token_exchange', config: {} }],
    });

    const makeRegistry = (seenRefreshTokens: string[]) =>
      new StepRegistry()
        .register({
          type: 'token_exchange',
          configSchema: tokenExchangeStepConfigSchema,
          async execute(ctx) {
            const trace = {
              id: randomUUID(),
              runId: ctx.runId,
              runStepId: ctx.runStep.id,
              seq: ctx.nextTraceSeq(),
              method: 'POST',
              url: 'http://127.0.0.1:4900/token',
              requestHeaders: {},
              requestBody: 'grant_type=authorization_code',
              responseStatus: 200,
              responseHeaders: {},
              responseBody: '{"access_token":"at-initial","refresh_token":"rt-persisted"}',
              durationMs: 5,
              createdAt: new Date().toISOString(),
            };
            await ctx.emitTrace(trace);
            return {
              status: 'succeeded',
              inputsResolved: {},
              outputs: { accessToken: 'at-initial', refreshToken: 'rt-persisted' },
              traces: [trace],
            };
          },
        })
        .register({
          type: 'token_refresh',
          configSchema: tokenRefreshStepConfigSchema,
          async execute(ctx) {
            seenRefreshTokens.push(ctx.runContext.refreshToken ?? '<missing>');
            const trace = {
              id: randomUUID(),
              runId: ctx.runId,
              runStepId: ctx.runStep.id,
              seq: ctx.nextTraceSeq(),
              method: 'POST',
              url: 'http://127.0.0.1:4900/token',
              requestHeaders: {},
              requestBody: `grant_type=refresh_token&refresh_token=${ctx.runContext.refreshToken ?? ''}`,
              responseStatus: 200,
              responseHeaders: {},
              responseBody: '{"access_token":"at-refreshed","refresh_token":"rt-rotated"}',
              durationMs: 6,
              createdAt: new Date().toISOString(),
            };
            await ctx.emitTrace(trace);
            return {
              status: 'succeeded',
              inputsResolved: { scope: ctx.config.scope },
              outputs: { accessToken: 'at-refreshed', refreshToken: 'rt-rotated' },
              traces: [trace],
            };
          },
        })
        .register({
          type: 'userinfo',
          configSchema: userinfoStepConfigSchema,
          async execute() {
            return { status: 'succeeded', inputsResolved: {}, outputs: {}, traces: [] };
          },
        });

    // Run 1 in initial process instance
    const runner1 = new FlowRunner({
      servers: storage.servers,
      clients: storage.clients,
      experiments: storage.experiments,
      runs: storage.runs,
      stepRegistry: makeRegistry([]),
      openExternal: vi.fn(),
      copyToClipboard: vi.fn(),
    });
    const completedRun = await runner1.start({ experimentId: experiment.id });
    expect(completedRun.status).toBe('completed');
    expect(completedRun.traces.map((t) => t.seq)).toEqual([0]);

    // Simulate full Electron restart: fresh WorkspaceStorage + fresh FlowRunner pointing to same disk dir
    const restartedStorage = createWorkspaceStorage({ workspaceDir, secretStore });
    const seenRefreshTokens: string[] = [];
    const runner2 = new FlowRunner({
      servers: restartedStorage.servers,
      clients: restartedStorage.clients,
      experiments: restartedStorage.experiments,
      runs: restartedStorage.runs,
      stepRegistry: makeRegistry(seenRefreshTokens),
      openExternal: vi.fn(),
      copyToClipboard: vi.fn(),
    });

    // Cannot mutate already-executed template step
    await expect(
      runner2.updatePendingStep({
        runId: completedRun.id,
        runStepId: completedRun.steps[0]?.id ?? '',
        patch: { type: 'token_exchange', name: 'Illegal Edit' },
      }),
    ).rejects.toMatchObject({ code: 'INVALID_STEP_STATE' });

    // Append two ad-hoc steps to the completed historical run
    const withRefresh = await runner2.appendStep({
      runId: completedRun.id,
      step: {
        name: 'Ad-hoc Refresh',
        type: 'token_refresh',
        config: { refreshToken: { mode: 'from_context' } },
      },
    });
    expect(withRefresh.status).toBe('paused');
    expect(withRefresh.completedAt).toBeNull();
    const adHocRefreshStep = withRefresh.steps[1];
    expect(adHocRefreshStep?.origin).toBe('ad_hoc');
    expect(adHocRefreshStep?.experimentStepId).toBeNull();

    const withExtraUserinfo = await runner2.appendStep({
      runId: completedRun.id,
      step: { name: 'Temporary UserInfo', type: 'userinfo', config: {} },
    });
    const tempStep = withExtraUserinfo.steps[2];
    expect(tempStep?.position).toBe(2);

    // Edit the pending ad-hoc refresh step
    const edited = await runner2.updatePendingStep({
      runId: completedRun.id,
      runStepId: adHocRefreshStep?.id ?? '',
      patch: {
        type: 'token_refresh',
        name: 'Ad-hoc Refresh (Edited)',
        config: {
          refreshToken: { mode: 'from_context' },
          scope: 'openid profile',
          extraTokenParams: {},
        },
      },
    });
    expect(edited.steps[1]?.name).toBe('Ad-hoc Refresh (Edited)');

    // Remove the temporary pending userinfo step
    const removed = await runner2.removePendingStep({
      runId: completedRun.id,
      runStepId: tempStep?.id ?? '',
    });
    expect(removed.steps).toHaveLength(2);

    // Execute the ad-hoc refresh step from the restarted FlowRunner
    const finalRun = await runner2.stepNext(completedRun.id);
    expect(finalRun.status).toBe('completed');
    expect(seenRefreshTokens).toEqual(['rt-persisted']);
    expect(finalRun.context.accessToken).toBe('at-refreshed');
    expect(finalRun.context.refreshToken).toBe('rt-rotated');
    expect(finalRun.traces.map((t) => t.seq)).toEqual([0, 1]);

    // Original Experiment template must remain untouched
    const originalExperiment = await restartedStorage.experiments.getById(experiment.id);
    expect(originalExperiment?.steps).toHaveLength(1);
  });

  it('pauses an active authorize step while waiting_callback, tears down callback handle, reverts step to pending, and allows immediate edit + retry', async () => {
    const { storage, client } = await createTempWorkspace();

    const experiment = await storage.experiments.create({
      clientId: client.id,
      name: 'Pausable Auth',
      defaultExecutionMode: 'auto',
      steps: [
        {
          name: 'Authorize',
          type: 'authorize',
          config: { scopes: 'openid', openMode: 'system_browser' },
        },
        { name: 'Exchange', type: 'token_exchange', config: {} },
      ],
    });

    const tokenExchangeSpy = vi.fn(async (ctx) => ({
      status: 'succeeded' as const,
      inputsResolved: { code: ctx.runContext.code },
      outputs: { accessToken: 'at-after-retry', tokenType: 'Bearer' },
      traces: [],
    }));

    const registry = new StepRegistry().register(authorizeStepHandler).register({
      type: 'token_exchange',
      configSchema: tokenExchangeStepConfigSchema,
      execute: tokenExchangeSpy,
    });

    const openExternal = vi.fn();
    const copyToClipboard = vi.fn();
    const firstDeferred = createDeferredCallbackHandle(client.redirectUri);
    const secondDeferred = createDeferredCallbackHandle(client.redirectUri);
    const startCallbackServerMock = vi
      .fn()
      .mockResolvedValueOnce(firstDeferred.handle)
      .mockResolvedValueOnce(secondDeferred.handle);

    let resolveFirstWaiting!: (runId: string) => void;
    const firstWaitingPromise = new Promise<string>((resolve) => {
      resolveFirstWaiting = resolve;
    });

    let waitingCount = 0;
    const events: RunUpdatedEvent[] = [];
    const runner = new FlowRunner({
      servers: storage.servers,
      clients: storage.clients,
      experiments: storage.experiments,
      runs: storage.runs,
      stepRegistry: registry,
      startCallbackServer: startCallbackServerMock,
      openExternal,
      copyToClipboard,
      onRunUpdated: (event) => {
        events.push(event);
        if (event.run.status === 'waiting_callback') {
          waitingCount += 1;
          expect(event.activeAuthorizeUrl).toMatch(/^http:\/\/127\.0\.0\.1:4900\/authorize\?/);
          if (waitingCount === 1) {
            resolveFirstWaiting(event.run.id);
          } else if (waitingCount === 2 && event.activeAuthorizeUrl) {
            const authUrl = new URL(event.activeAuthorizeUrl);
            expect(authUrl.searchParams.get('scope')).toBe('openid profile email');
            const state = authUrl.searchParams.get('state') ?? '';
            secondDeferred.resolveCallback({
              url: `${client.redirectUri}?code=retried-code-999&state=${encodeURIComponent(state)}`,
              params: { code: 'retried-code-999', state },
              receivedAt: new Date().toISOString(),
            });
          }
        }
      },
    });

    const runPromise = runner.start({ experimentId: experiment.id });
    const activeRunId = await firstWaitingPromise;

    expect(runner.isRunActive(activeRunId)).toBe(true);
    expect(openExternal).toHaveBeenCalledTimes(1);

    const pausedFromPause = await runner.pause(activeRunId);
    const pausedFromStart = await runPromise;

    expect(firstDeferred.cancelSpy).toHaveBeenCalledTimes(1);
    expect(runner.isRunActive(activeRunId)).toBe(false);
    expect(tokenExchangeSpy).not.toHaveBeenCalled();
    expect(pausedFromPause).toEqual(pausedFromStart);
    expect(pausedFromStart.status).toBe('paused');
    expect(pausedFromStart.completedAt).toBeNull();
    expect(pausedFromStart.steps[0]).toMatchObject({
      status: 'pending',
      startedAt: null,
      completedAt: null,
      inputsResolved: null,
      outputs: null,
      errorMessage: null,
      traceIds: [],
    });
    expect(pausedFromStart.steps[1]?.status).toBe('pending');
    expect(pausedFromStart.context.state).toBeUndefined();
    expect(events[events.length - 1]?.run.status).toBe('paused');
    expect(events[events.length - 1]?.activeAuthorizeUrl).toBeNull();

    // Immediately edit the reverted authorize step and retry via continue()
    const authStepId = pausedFromStart.steps[0]?.id ?? '';
    const edited = await runner.updatePendingStep({
      runId: activeRunId,
      runStepId: authStepId,
      patch: {
        type: 'authorize',
        name: 'Authorize (Updated Scopes)',
        config: {
          scopes: 'openid profile email',
          pkceMode: 'S256',
          extraAuthParams: {},
          openMode: 'copy_url',
        },
      },
    });
    expect(edited.steps[0]?.name).toBe('Authorize (Updated Scopes)');

    const completed = await runner.continue(activeRunId);
    expect(completed.status).toBe('completed');
    expect(completed.completedAt).not.toBeNull();
    expect(completed.steps[0]?.status).toBe('succeeded');
    expect(completed.steps[1]?.status).toBe('succeeded');
    expect(completed.context.code).toBe('retried-code-999');
    expect(completed.context.accessToken).toBe('at-after-retry');
    expect(copyToClipboard).toHaveBeenCalledTimes(1);
    expect(tokenExchangeSpy).toHaveBeenCalledTimes(1);
  });

  it('pauses an in-flight HTTP step (running), aborts request, preserves earlier step traces, and retries cleanly', async () => {
    const httpServers: http.Server[] = [];
    let userinfoRequestAborted = false;
    let userinfoAttempts = 0;
    let resolveUserinfoInFlight!: () => void;
    const userinfoInFlightPromise = new Promise<void>((resolve) => {
      resolveUserinfoInFlight = resolve;
    });

    const serverInstance = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        if (req.url === '/token' && req.method === 'POST') {
          const body = Buffer.concat(chunks).toString('utf8');
          const params = new URLSearchParams(body);
          if (params.get('grant_type') === 'authorization_code') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                access_token: 'at-live',
                refresh_token: 'rt-live',
                token_type: 'Bearer',
              }),
            );
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              access_token: 'at-refreshed',
              refresh_token: 'rt-refreshed',
              token_type: 'Bearer',
            }),
          );
          return;
        }

        if (req.url === '/userinfo' && req.method === 'GET') {
          userinfoAttempts += 1;
          if (userinfoAttempts === 1) {
            req.on('close', () => {
              if (!res.writableEnded) {
                userinfoRequestAborted = true;
              }
            });
            resolveUserinfoInFlight();
            // Intentionally leave response hanging until AbortController aborts it
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ sub: 'user-retried', name: 'Grace Hopper' }));
          return;
        }

        res.writeHead(404);
        res.end('not found');
      });
    });
    httpServers.push(serverInstance);

    try {
      await new Promise<void>((resolve) => serverInstance.listen(0, '127.0.0.1', resolve));
      const addr = serverInstance.address() as AddressInfo;
      const baseUrl = `http://127.0.0.1:${addr.port}`;

      const { storage } = await createTempWorkspace();
      const idpServer = await storage.servers.create({
        name: 'Slow IdP',
        issuerUrl: baseUrl,
        endpointsOverride: {
          authorization_endpoint: `${baseUrl}/authorize`,
          token_endpoint: `${baseUrl}/token`,
          userinfo_endpoint: `${baseUrl}/userinfo`,
        },
      });
      const client = await storage.clients.create({
        serverId: idpServer.id,
        name: 'HTTP Pause Client',
        clientId: 'http-pause-client',
        tokenAuthMethod: 'none',
      });
      const experiment = await storage.experiments.create({
        clientId: client.id,
        name: 'HTTP Pause Pipeline',
        defaultExecutionMode: 'auto',
        steps: [
          {
            name: 'Token Exchange',
            type: 'token_exchange',
            config: {
              code: { mode: 'literal', value: 'good-code' },
              codeVerifier: { mode: 'omit' },
            },
          },
          {
            name: 'Slow UserInfo',
            type: 'userinfo',
            config: { method: 'GET', accessToken: { mode: 'from_context' } },
          },
          {
            name: 'Follow-up Refresh',
            type: 'token_refresh',
            config: { refreshToken: { mode: 'from_context' } },
          },
        ],
      });

      let activeRunId = '';
      const runner = new FlowRunner({
        servers: storage.servers,
        clients: storage.clients,
        experiments: storage.experiments,
        runs: storage.runs,
        stepRegistry: createDefaultStepRegistry(),
        openExternal: vi.fn(),
        copyToClipboard: vi.fn(),
        onRunUpdated: (event) => {
          activeRunId = event.run.id;
        },
      });

      const runPromise = runner.start({ experimentId: experiment.id });
      await userinfoInFlightPromise;

      expect(activeRunId).not.toBe('');
      expect(runner.isRunActive(activeRunId)).toBe(true);

      const pausedFromPause = await runner.pause(activeRunId);
      const pausedFromStart = await runPromise;

      expect(pausedFromPause).toEqual(pausedFromStart);
      expect(runner.isRunActive(activeRunId)).toBe(false);
      expect(pausedFromStart.status).toBe('paused');
      expect(pausedFromStart.completedAt).toBeNull();

      // Step 1 stays succeeded with its trace and context intact
      expect(pausedFromStart.steps[0]?.status).toBe('succeeded');
      expect(pausedFromStart.steps[0]?.traceIds).toHaveLength(1);
      expect(pausedFromStart.context.accessToken).toBe('at-live');
      expect(pausedFromStart.traces).toHaveLength(1);

      // Step 2 (aborted in-flight HTTP) reverted cleanly back to pending with no partial trace or error
      expect(pausedFromStart.steps[1]).toMatchObject({
        status: 'pending',
        startedAt: null,
        completedAt: null,
        inputsResolved: null,
        outputs: null,
        errorMessage: null,
        traceIds: [],
      });

      // Step 3 remains pending untouched
      expect(pausedFromStart.steps[2]?.status).toBe('pending');

      // Persisted state matches returned state
      const persisted = await storage.runs.getById(activeRunId);
      expect(persisted).toEqual(pausedFromStart);

      // Retry immediately via continue() -> completes Step 2 & Step 3 cleanly
      const completed = await runner.continue(activeRunId);
      expect(userinfoRequestAborted).toBe(true);
      expect(completed.status).toBe('completed');
      expect(completed.steps.every((s) => s.status === 'succeeded')).toBe(true);
      expect(completed.steps[1]?.outputs?.userinfo).toEqual({
        sub: 'user-retried',
        name: 'Grace Hopper',
      });
      expect(completed.context.accessToken).toBe('at-refreshed');
      expect(completed.traces.map((t) => t.seq)).toEqual([0, 1, 2]);
    } finally {
      await Promise.all(
        httpServers.map(
          (s) =>
            new Promise<void>((resolve) => {
              s.closeAllConnections?.();
              s.close(() => resolve());
            }),
        ),
      );
    }
  });

  it('aborts active runs cleanly during entity deletion without persisting deleted runs', async () => {
    const { storage, client } = await createTempWorkspace();

    const experiment = await storage.experiments.create({
      clientId: client.id,
      name: 'Delete While Running',
      defaultExecutionMode: 'auto',
      steps: [{ name: 'Authorize', type: 'authorize', config: { openMode: 'copy_url' } }],
    });

    const deferred = createDeferredCallbackHandle(client.redirectUri);
    let resolveWaiting!: (runId: string) => void;
    const waitingPromise = new Promise<string>((resolve) => {
      resolveWaiting = resolve;
    });

    const runner = new FlowRunner({
      servers: storage.servers,
      clients: storage.clients,
      experiments: storage.experiments,
      runs: storage.runs,
      stepRegistry: new StepRegistry().register(authorizeStepHandler),
      startCallbackServer: vi.fn(async () => deferred.handle),
      openExternal: vi.fn(),
      copyToClipboard: vi.fn(),
      onRunUpdated: (event) => {
        if (event.run.status === 'waiting_callback') {
          resolveWaiting(event.run.id);
        }
      },
    });

    const runPromise = runner.start({ experimentId: experiment.id });
    const runId = await waitingPromise;

    await runner.abortRunsFor({ experimentId: experiment.id });
    await storage.runs.delete(runId);
    const unwound = await runPromise;

    expect(deferred.cancelSpy).toHaveBeenCalledTimes(1);
    expect(runner.isRunActive(runId)).toBe(false);
    expect(unwound.status).toBe('paused');
    expect(unwound.steps[0]?.status).toBe('pending');
    expect(await storage.runs.getById(runId)).toBeNull();
  });

  it('respects continueOnError=false (stops) and continueOnError=true (continues pipeline)', async () => {
    const { storage, client } = await createTempWorkspace();

    const failingHandler: StepHandler = {
      type: 'token_exchange',
      configSchema: tokenExchangeStepConfigSchema,
      async execute() {
        return {
          status: 'failed',
          inputsResolved: { code: 'bad-code' },
          outputs: { oauthError: 'invalid_grant' },
          traces: [],
          errorMessage: 'Token endpoint returned HTTP 400: invalid_grant',
        };
      },
    };

    const userinfoSpy = vi.fn(async () => ({
      status: 'succeeded' as const,
      inputsResolved: {},
      outputs: { userinfo: { sub: 'after-error' } },
      traces: [],
    }));

    const registry = new StepRegistry().register(failingHandler).register({
      type: 'userinfo',
      configSchema: userinfoStepConfigSchema,
      execute: userinfoSpy,
    });

    const runner = new FlowRunner({
      servers: storage.servers,
      clients: storage.clients,
      experiments: storage.experiments,
      runs: storage.runs,
      stepRegistry: registry,
      openExternal: vi.fn(),
      copyToClipboard: vi.fn(),
    });

    // Case 1: continueOnError = false -> pipeline stops on failure
    const stopExp = await storage.experiments.create({
      clientId: client.id,
      name: 'Stop on error',
      defaultExecutionMode: 'auto',
      steps: [
        { name: 'Failing Exchange', type: 'token_exchange', continueOnError: false, config: {} },
        { name: 'Follow-up UserInfo', type: 'userinfo', config: {} },
      ],
    });

    const failedRun = await runner.start({ experimentId: stopExp.id });
    expect(failedRun.status).toBe('failed');
    expect(failedRun.steps[0]?.status).toBe('failed');
    expect(failedRun.steps[1]?.status).toBe('pending');
    expect(userinfoSpy).not.toHaveBeenCalled();

    // Case 2: continueOnError = true -> pipeline continues to subsequent step
    const continueExp = await storage.experiments.create({
      clientId: client.id,
      name: 'Continue on error',
      defaultExecutionMode: 'auto',
      steps: [
        { name: 'Intentional Failure', type: 'token_exchange', continueOnError: true, config: {} },
        { name: 'Verify After Error', type: 'userinfo', config: {} },
      ],
    });

    const completedRun = await runner.start({ experimentId: continueExp.id });
    expect(completedRun.status).toBe('completed');
    expect(completedRun.steps[0]?.status).toBe('failed');
    expect(completedRun.steps[1]?.status).toBe('succeeded');
    expect(userinfoSpy).toHaveBeenCalledTimes(1);
  });

  it('rejects stepNext on a terminal run until an ad-hoc step is appended', async () => {
    const { storage, client } = await createTempWorkspace();
    const exp = await storage.experiments.create({
      clientId: client.id,
      name: 'Single step',
      defaultExecutionMode: 'auto',
      steps: [{ name: 'Auth', type: 'authorize', config: {} }],
    });

    const registry = new StepRegistry().register({
      type: 'authorize',
      configSchema: authorizeStepConfigSchema,
      async execute() {
        return { status: 'succeeded', inputsResolved: {}, outputs: { code: 'ok' }, traces: [] };
      },
    });

    const runner = new FlowRunner({
      servers: storage.servers,
      clients: storage.clients,
      experiments: storage.experiments,
      runs: storage.runs,
      stepRegistry: registry,
      openExternal: vi.fn(),
      copyToClipboard: vi.fn(),
    });

    const run = await runner.start({ experimentId: exp.id });
    expect(run.status).toBe('completed');

    await expect(runner.stepNext(run.id)).rejects.toBeInstanceOf(FlowRunnerError);
    await expect(runner.stepNext(run.id)).rejects.toMatchObject({ code: 'RUN_NOT_RESUMABLE' });
  });

  it('binds a real loopback callback-server on authorize, frees the port immediately on pause, and retries on the same port', async () => {
    const freePort = await new Promise<number>((resolve, reject) => {
      const probe = net.createServer();
      probe.once('error', reject);
      probe.listen(0, '127.0.0.1', () => {
        const address = probe.address();
        if (!address || typeof address === 'string') {
          probe.close();
          reject(new Error('Could not determine ephemeral port'));
          return;
        }
        const { port } = address;
        probe.close(() => resolve(port));
      });
    });

    const { storage, server } = await createTempWorkspace();
    const redirectUri = `http://127.0.0.1:${freePort}/callback`;
    const client = await storage.clients.create({
      serverId: server.id,
      name: 'Loopback Client',
      clientId: 'loopback-client',
      redirectUri,
    });
    const experiment = await storage.experiments.create({
      clientId: client.id,
      name: 'Real Callback Pause',
      defaultExecutionMode: 'auto',
      steps: [{ name: 'Authorize', type: 'authorize', config: { openMode: 'copy_url' } }],
    });

    const registry = new StepRegistry().register(authorizeStepHandler);

    let resolveFirstWaiting!: (runId: string) => void;
    const firstWaitingPromise = new Promise<string>((resolve) => {
      resolveFirstWaiting = resolve;
    });
    let waitingCount = 0;

    const runner = new FlowRunner({
      servers: storage.servers,
      clients: storage.clients,
      experiments: storage.experiments,
      runs: storage.runs,
      stepRegistry: registry,
      startCallbackServer,
      openExternal: vi.fn(),
      copyToClipboard: vi.fn(),
      onRunUpdated: (event) => {
        if (event.run.status === 'waiting_callback') {
          waitingCount += 1;
          if (waitingCount === 1) {
            resolveFirstWaiting(event.run.id);
          } else if (waitingCount === 2 && event.activeAuthorizeUrl) {
            const authUrl = new URL(event.activeAuthorizeUrl);
            const state = authUrl.searchParams.get('state') ?? '';
            // Trigger real loopback callback on the exact same port after pause
            void fetch(`${redirectUri}?code=loopback-retried&state=${encodeURIComponent(state)}`);
          }
        }
      },
    });

    const runPromise = runner.start({ experimentId: experiment.id });
    const runId = await firstWaitingPromise;

    const paused = await runner.pause(runId);
    await runPromise;

    expect(paused.status).toBe('paused');
    expect(paused.completedAt).toBeNull();
    expect(paused.steps[0]).toMatchObject({
      status: 'pending',
      startedAt: null,
      completedAt: null,
      inputsResolved: null,
      outputs: null,
      errorMessage: null,
      traceIds: [],
    });

    // Verify the loopback port was immediately released by re-binding it
    const rebound = await startCallbackServer({ redirectUri });
    rebound.cancel();

    // Immediately retry the reverted step on the exact same loopback port
    const retried = await runner.stepNext(runId);
    expect(retried.status).toBe('completed');
    expect(retried.steps[0]?.status).toBe('succeeded');
    expect(retried.context.code).toBe('loopback-retried');
  });

  it('recovers stale non-active running runs on pause and keeps terminal/paused runs idempotent', async () => {
    const { storage, client } = await createTempWorkspace();
    const exp = await storage.experiments.create({
      clientId: client.id,
      name: 'Stale Recovery',
      defaultExecutionMode: 'step_by_step',
      steps: [{ name: 'Token Exchange', type: 'token_exchange', config: {} }],
    });

    const created = await storage.runs.createFromExperiment({ experimentId: exp.id });
    const stepId = created.steps[0]?.id ?? '';
    await storage.runs.updateStepExecution(created.id, stepId, {
      status: 'running',
      startedAt: new Date().toISOString(),
    });
    await storage.runs.updateRunStatus(created.id, 'running', null);

    const runner = new FlowRunner({
      servers: storage.servers,
      clients: storage.clients,
      experiments: storage.experiments,
      runs: storage.runs,
      stepRegistry: new StepRegistry().register({
        type: 'token_exchange',
        configSchema: tokenExchangeStepConfigSchema,
        async execute() {
          return { status: 'succeeded', inputsResolved: {}, outputs: {}, traces: [] };
        },
      }),
      openExternal: vi.fn(),
      copyToClipboard: vi.fn(),
    });

    const recovered = await runner.pause(created.id);
    expect(recovered.status).toBe('paused');
    expect(recovered.completedAt).toBeNull();
    expect(recovered.steps[0]).toMatchObject({
      status: 'pending',
      startedAt: null,
      completedAt: null,
      inputsResolved: null,
      outputs: null,
      errorMessage: null,
      traceIds: [],
    });

    // Second pause on already paused run is idempotent
    const pausedAgain = await runner.pause(created.id);
    expect(pausedAgain).toEqual(recovered);

    // Completing the run then pausing it leaves completed status unchanged
    const completed = await runner.stepNext(created.id);
    expect(completed.status).toBe('completed');
    const afterPauseOnCompleted = await runner.pause(created.id);
    expect(afterPauseOnCompleted).toEqual(completed);
  });
});
