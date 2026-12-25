import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  type ClientDTO,
  type EffectiveEndpoints,
  type HttpTrace,
  type RunContext,
  type RunStep,
  SCHEMA_VERSION,
  type Server,
  type StepExecutionContext,
  authorizeStepConfigSchema,
  httpTraceSchema,
  resolveEffectiveEndpoints,
  tokenExchangeStepConfigSchema,
  tokenRefreshStepConfigSchema,
  userinfoStepConfigSchema,
} from '@oidc-playground/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StepRegistry, createDefaultStepRegistry, userinfoStepHandler } from './step-registry.js';
import { applyStepOutputToContext } from './value-source.js';

function makeFixtureObjects(baseUrl: string): {
  server: Server;
  endpoints: EffectiveEndpoints;
  client: ClientDTO;
} {
  const now = new Date().toISOString();
  const serverId = randomUUID();
  const server: Server = {
    schemaVersion: SCHEMA_VERSION,
    id: serverId,
    name: 'Local Test IdP',
    issuerUrl: baseUrl,
    discoveryJson: {
      issuer: baseUrl,
      authorization_endpoint: `${baseUrl}/authorize`,
      token_endpoint: `${baseUrl}/token`,
      userinfo_endpoint: `${baseUrl}/userinfo`,
      jwks_uri: `${baseUrl}/jwks`,
    },
    discoveryFetchedAt: now,
    endpointsOverride: {},
    jwksJson: null,
    jwksFetchedAt: null,
    allowInsecureTls: false,
    createdAt: now,
    updatedAt: now,
  };
  const endpoints = resolveEffectiveEndpoints(server);
  const client: ClientDTO = {
    schemaVersion: SCHEMA_VERSION,
    id: randomUUID(),
    serverId,
    name: 'Test Client',
    clientId: 'test-client-id',
    tokenAuthMethod: 'client_secret_basic',
    redirectUri: 'http://127.0.0.1:4815/callback',
    defaultScopes: 'openid profile email offline_access',
    clientSecretStorage: 'keychain',
    hasClientSecret: true,
    createdAt: now,
    updatedAt: now,
  };
  return { server, endpoints, client };
}

function makeRunStep(type: RunStep['type'], position: number): RunStep {
  const base = {
    id: randomUUID(),
    experimentStepId: null,
    origin: 'ad_hoc' as const,
    position,
    name: `Step ${position}`,
    enabled: true,
    continueOnError: false,
    status: 'running' as const,
    inputsResolved: null,
    outputs: null,
    errorMessage: null,
    traceIds: [],
    startedAt: new Date().toISOString(),
    completedAt: null,
  };

  switch (type) {
    case 'authorize':
      return { ...base, type: 'authorize', configSnapshot: authorizeStepConfigSchema.parse({}) };
    case 'token_exchange':
      return {
        ...base,
        type: 'token_exchange',
        configSnapshot: tokenExchangeStepConfigSchema.parse({}),
      };
    case 'userinfo':
      return { ...base, type: 'userinfo', configSnapshot: userinfoStepConfigSchema.parse({}) };
    case 'token_refresh':
      return {
        ...base,
        type: 'token_refresh',
        configSnapshot: tokenRefreshStepConfigSchema.parse({}),
      };
  }
}

describe('StepRegistry & v1 StepHandlers', () => {
  const servers: http.Server[] = [];

  afterEach(async () => {
    await Promise.all(
      servers.splice(0).map(
        (server) =>
          new Promise<void>((resolve) => {
            server.close(() => resolve());
          }),
      ),
    );
  });

  async function startMockIdp(): Promise<string> {
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        const params = new URLSearchParams(body);

        if (req.url === '/token' && req.method === 'POST') {
          const grantType = params.get('grant_type');
          if (grantType === 'authorization_code') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                access_token: 'at-initial',
                refresh_token: 'rt-initial',
                id_token: 'id-initial',
                token_type: 'Bearer',
                expires_in: 3600,
              }),
            );
            return;
          }
          if (grantType === 'refresh_token') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                access_token: 'at-refreshed',
                refresh_token: 'rt-rotated',
                token_type: 'Bearer',
                expires_in: 3600,
              }),
            );
            return;
          }
        }

        if (req.url === '/userinfo' && req.method === 'GET') {
          if (req.headers.authorization === 'Bearer at-initial') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ sub: 'sub-42', name: 'Ada Lovelace' }));
            return;
          }
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'invalid_token' }));
          return;
        }

        res.writeHead(404);
        res.end('not found');
      });
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    return `http://127.0.0.1:${addr.port}`;
  }

  it('registers all 4 v1 step types by default and enforces duplicate/missing guards', () => {
    const registry = createDefaultStepRegistry();
    expect(registry.listTypes()).toEqual([
      'authorize',
      'token_exchange',
      'userinfo',
      'token_refresh',
    ]);
    expect(registry.has('authorize')).toBe(true);

    expect(() => registry.register(userinfoStepHandler)).toThrow(/already registered/);
    expect(() => registry.register(userinfoStepHandler, { overwrite: true })).not.toThrow();

    const empty = new StepRegistry();
    expect(() => empty.getOrThrow('userinfo')).toThrow(/No StepHandler registered/);
    empty.register(userinfoStepHandler);
    expect(empty.unregister('userinfo')).toBe(true);
    expect(empty.has('userinfo')).toBe(false);
  });

  it('executes the full 4-step pipeline (authorize -> token_exchange -> userinfo -> token_refresh)', async () => {
    const baseUrl = await startMockIdp();
    const registry = createDefaultStepRegistry();
    const { server, endpoints, client } = makeFixtureObjects(baseUrl);
    const runId = randomUUID();
    const emittedTraces: HttpTrace[] = [];
    let seqCounter = 0;
    const nextTraceSeq = (): number => seqCounter++;
    const emitTrace = (trace: HttpTrace): void => {
      httpTraceSchema.parse(trace);
      emittedTraces.push(trace);
    };

    let runContext: RunContext = { stepOutputs: {} };

    // Step 1: authorize
    const authStep = makeRunStep('authorize', 0);
    const onWaitingCallback = vi.fn();
    const authResult = await registry.execute('authorize', {
      runId,
      runStep: authStep,
      config: authorizeStepConfigSchema.parse({ pkceMode: 'S256' }),
      server,
      endpoints,
      client,
      clientSecret: 'super-secret',
      runContext,
      signal: new AbortController().signal,
      nextTraceSeq,
      emitTrace,
      onWaitingCallback,
      waitForCallback: async (_redirectUri, authorizeUrl) => {
        const parsed = new URL(authorizeUrl);
        const state = parsed.searchParams.get('state') ?? '';
        return {
          url: `http://127.0.0.1:4815/callback?code=code-123&state=${encodeURIComponent(state)}`,
          params: { code: 'code-123', state },
          receivedAt: new Date().toISOString(),
        };
      },
    });
    expect(authResult.status).toBe('succeeded');
    expect(onWaitingCallback).toHaveBeenCalledTimes(1);
    expect(authResult.outputs.code).toBe('code-123');
    expect(authResult.outputs.stateMatched).toBe(true);
    runContext = applyStepOutputToContext(runContext, authStep.id, authResult.outputs);

    // Step 2: token_exchange
    const tokenStep = makeRunStep('token_exchange', 1);
    const tokenResult = await registry.execute('token_exchange', {
      runId,
      runStep: tokenStep,
      config: tokenExchangeStepConfigSchema.parse({}),
      server,
      endpoints,
      client,
      clientSecret: 'super-secret',
      runContext,
      signal: new AbortController().signal,
      nextTraceSeq,
      emitTrace,
    });
    expect(tokenResult.status).toBe('succeeded');
    expect(tokenResult.outputs.accessToken).toBe('at-initial');
    expect(tokenResult.outputs.refreshToken).toBe('rt-initial');
    expect(tokenResult.traces).toHaveLength(1);
    runContext = applyStepOutputToContext(runContext, tokenStep.id, tokenResult.outputs);

    // Step 3: userinfo
    const userinfoStep = makeRunStep('userinfo', 2);
    const userinfoResult = await registry.execute('userinfo', {
      runId,
      runStep: userinfoStep,
      config: userinfoStepConfigSchema.parse({ method: 'GET' }),
      server,
      endpoints,
      client,
      clientSecret: 'super-secret',
      runContext,
      signal: new AbortController().signal,
      nextTraceSeq,
      emitTrace,
    });
    expect(userinfoResult.status).toBe('succeeded');
    expect(userinfoResult.outputs.userinfo).toEqual({ sub: 'sub-42', name: 'Ada Lovelace' });
    runContext = applyStepOutputToContext(runContext, userinfoStep.id, userinfoResult.outputs);

    // Step 4: token_refresh
    const refreshStep = makeRunStep('token_refresh', 3);
    const refreshResult = await registry.execute('token_refresh', {
      runId,
      runStep: refreshStep,
      config: tokenRefreshStepConfigSchema.parse({}),
      server,
      endpoints,
      client,
      clientSecret: 'super-secret',
      runContext,
      signal: new AbortController().signal,
      nextTraceSeq,
      emitTrace,
    });
    expect(refreshResult.status).toBe('succeeded');
    expect(refreshResult.outputs.accessToken).toBe('at-refreshed');
    expect(refreshResult.outputs.refreshToken).toBe('rt-rotated');
    runContext = applyStepOutputToContext(runContext, refreshStep.id, refreshResult.outputs);

    expect(emittedTraces.map((t) => t.seq)).toEqual([0, 1, 2]);
    expect(runContext.nonce).toBe(authResult.outputs.nonce);
    expect(runContext.accessToken).toBe('at-refreshed');
    expect(Object.keys(runContext.stepOutputs)).toHaveLength(4);
  });

  it('handles missing endpoints and cancelled authorize callbacks cleanly', async () => {
    const registry = createDefaultStepRegistry();
    const { server, client } = makeFixtureObjects('http://127.0.0.1:4999');
    const emptyEndpoints = resolveEffectiveEndpoints({
      discoveryJson: null,
      endpointsOverride: {},
    });

    const baseCtx = <T>(
      type: RunStep['type'],
      config: T,
      overrideEndpoints = emptyEndpoints,
    ): StepExecutionContext<T> => ({
      runId: randomUUID(),
      runStep: makeRunStep(type, 0),
      config,
      server,
      endpoints: overrideEndpoints,
      client,
      clientSecret: 'sec',
      runContext: { stepOutputs: {} },
      signal: new AbortController().signal,
      nextTraceSeq: () => 0,
      emitTrace: () => {},
    });

    const noAuthEp = await registry.execute(
      'authorize',
      baseCtx('authorize', authorizeStepConfigSchema.parse({})),
    );
    expect(noAuthEp.status).toBe('failed');
    expect(noAuthEp.errorMessage).toContain('Missing authorization_endpoint');

    const noTokenEp = await registry.execute(
      'token_exchange',
      baseCtx('token_exchange', tokenExchangeStepConfigSchema.parse({})),
    );
    expect(noTokenEp.status).toBe('failed');
    expect(noTokenEp.errorMessage).toContain('Missing token_endpoint');

    const noUserinfoEp = await registry.execute(
      'userinfo',
      baseCtx('userinfo', userinfoStepConfigSchema.parse({})),
    );
    expect(noUserinfoEp.status).toBe('failed');
    expect(noUserinfoEp.errorMessage).toContain('Missing userinfo_endpoint');

    const noRefreshEp = await registry.execute(
      'token_refresh',
      baseCtx('token_refresh', tokenRefreshStepConfigSchema.parse({})),
    );
    expect(noRefreshEp.status).toBe('failed');
    expect(noRefreshEp.errorMessage).toContain('Missing token_endpoint');

    // Cancelled authorize callback preserves pre-callback outputs (authorizeUrl/state/nonce)
    const validEndpoints = resolveEffectiveEndpoints(server);
    const abortController = new AbortController();
    const cancelledAuth = await registry.execute('authorize', {
      ...baseCtx('authorize', authorizeStepConfigSchema.parse({}), validEndpoints),
      signal: abortController.signal,
      waitForCallback: async () => {
        abortController.abort();
        const err = new Error('Cancelled');
        err.name = 'AbortError';
        throw err;
      },
    });
    expect(cancelledAuth.status).toBe('cancelled');
    expect(cancelledAuth.outputs.authorizeUrl).toContain('/authorize');
    expect(cancelledAuth.outputs.state).toBeDefined();
  });
});
