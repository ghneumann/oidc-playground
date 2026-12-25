import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { type CallbackServerHandle, startCallbackServer } from '@oidc-playground/callback-server';
import { StepRegistry, authorizeStepHandler } from '@oidc-playground/oauth-core';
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

  it('cleanly cancels an active authorize step while waiting_callback and tears down callback handle', async () => {
    const { storage, client } = await createTempWorkspace();

    const experiment = await storage.experiments.create({
      clientId: client.id,
      name: 'Cancellable Auth',
      defaultExecutionMode: 'auto',
      steps: [
        { name: 'Authorize', type: 'authorize', config: { openMode: 'system_browser' } },
        { name: 'Exchange', type: 'token_exchange', config: {} },
      ],
    });

    const registry = new StepRegistry().register(authorizeStepHandler).register({
      type: 'token_exchange',
      configSchema: tokenExchangeStepConfigSchema,
      async execute() {
        throw new Error('Should never run after cancellation');
      },
    });

    const openExternal = vi.fn();
    const deferred = createDeferredCallbackHandle(client.redirectUri);

    let resolveWaiting!: (runId: string) => void;
    const waitingPromise = new Promise<string>((resolve) => {
      resolveWaiting = resolve;
    });

    const events: RunUpdatedEvent[] = [];
    const runner = new FlowRunner({
      servers: storage.servers,
      clients: storage.clients,
      experiments: storage.experiments,
      runs: storage.runs,
      stepRegistry: registry,
      startCallbackServer: vi.fn(async () => deferred.handle),
      openExternal,
      copyToClipboard: vi.fn(),
      onRunUpdated: (event) => {
        events.push(event);
        if (event.run.status === 'waiting_callback') {
          expect(event.activeAuthorizeUrl).toMatch(/^http:\/\/127\.0\.0\.1:4900\/authorize\?/);
          resolveWaiting(event.run.id);
        }
      },
    });

    const runPromise = runner.start({ experimentId: experiment.id });
    const activeRunId = await waitingPromise;

    expect(runner.isRunActive(activeRunId)).toBe(true);
    expect(openExternal).toHaveBeenCalledTimes(1);

    const cancelledFromCancel = await runner.cancel(activeRunId);
    const cancelledFromStart = await runPromise;

    expect(deferred.cancelSpy).toHaveBeenCalledTimes(1);
    expect(runner.isRunActive(activeRunId)).toBe(false);
    expect(cancelledFromCancel.status).toBe('cancelled');
    expect(cancelledFromStart.status).toBe('cancelled');
    expect(cancelledFromStart.steps[0]?.status).toBe('cancelled');
    expect(cancelledFromStart.steps[1]?.status).toBe('pending');
    expect(cancelledFromStart.completedAt).not.toBeNull();
    expect(events[events.length - 1]?.activeAuthorizeUrl).toBeNull();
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

  it('binds a real loopback callback-server on authorize and frees the port immediately on cancel', async () => {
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
      name: 'Real Callback Cancel',
      defaultExecutionMode: 'auto',
      steps: [{ name: 'Authorize', type: 'authorize', config: { openMode: 'copy_url' } }],
    });

    const registry = new StepRegistry().register(authorizeStepHandler);

    let resolveWaiting!: (runId: string) => void;
    const waitingPromise = new Promise<string>((resolve) => {
      resolveWaiting = resolve;
    });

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
          resolveWaiting(event.run.id);
        }
      },
    });

    const runPromise = runner.start({ experimentId: experiment.id });
    const runId = await waitingPromise;

    const cancelled = await runner.cancel(runId);
    await runPromise;

    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.steps[0]?.status).toBe('cancelled');

    // Verify the loopback port was immediately released by re-binding it
    const rebound = await startCallbackServer({ redirectUri });
    rebound.cancel();
  });
});
