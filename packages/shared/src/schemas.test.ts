import { describe, expect, it } from 'vitest';
import { DEFAULT_REDIRECT_URI, DEFAULT_SCOPES } from './client.js';
import {
  type Experiment,
  type TokenExchangeStepConfig,
  experimentCreateInputSchema,
  experimentSchema,
  experimentStepSchema,
  tokenExchangeStepConfigSchema,
} from './experiment.js';
import {
  IPC_EVENT_CHANNELS,
  IPC_INVOKE_CHANNELS,
  type IpcContract,
  type IpcEventMap,
  type IpcInvokeMap,
} from './ipc.js';
import { jwtInspectionInputSchema, jwtInspectionResultSchema } from './jwt.js';
import type {
  ClientRepository,
  ExperimentRepository,
  RunRepository,
  SecretStore,
  ServerRepository,
} from './repositories.js';
import {
  resolveEffectiveEndpoints,
  serverCreateInputSchema,
  serverPreviewDiscoveryInputSchema,
  serverPreviewDiscoveryResultSchema,
  serverSchema,
  serverUpdatedEventSchema,
} from './server.js';
import type { StepHandler } from './step-handler.js';
import {
  REDACTED_SECRET_MARKER,
  exportedClientSchema,
  keychainStatusSchema,
  workspaceExportSchema,
  workspaceImportOptionsSchema,
  workspaceImportResultSchema,
} from './workspace.js';

const SERVER_ID = '11111111-1111-4111-8111-111111111111';
const CLIENT_ID = '22222222-2222-4222-8222-222222222222';
const EXPERIMENT_ID = '33333333-3333-4333-8333-333333333333';
const STEP_1_ID = '44444444-4444-4444-8444-444444444444';
const STEP_2_ID = '55555555-5555-4555-8555-555555555555';
const STEP_3_ID = '66666666-6666-4666-8666-666666666666';
const STEP_4_ID = '77777777-7777-4777-8777-777777777777';
const NOW = '2026-12-25T12:00:00.000Z';

describe('serverSchema and resolveEffectiveEndpoints', () => {
  it('validates a Server and overlays endpointsOverride onto discoveryJson', () => {
    const server = serverSchema.parse({
      schemaVersion: 1,
      id: SERVER_ID,
      name: 'Local Mock IdP',
      issuerUrl: 'http://127.0.0.1:4900',
      discoveryJson: {
        issuer: 'http://127.0.0.1:4900',
        authorization_endpoint: 'http://127.0.0.1:4900/authorize',
        token_endpoint: 'http://127.0.0.1:4900/token',
        jwks_uri: 'http://127.0.0.1:4900/jwks',
      },
      discoveryFetchedAt: NOW,
      endpointsOverride: {
        token_endpoint: 'http://127.0.0.1:4900/custom-token',
      },
      jwksJson: {
        keys: [{ kty: 'RSA', kid: 'key-1', alg: 'RS256', use: 'sig' }],
      },
      jwksFetchedAt: NOW,
      allowInsecureTls: false,
      createdAt: NOW,
      updatedAt: NOW,
    });

    const effective = resolveEffectiveEndpoints(server);
    expect(effective.authorization_endpoint).toEqual({
      url: 'http://127.0.0.1:4900/authorize',
      source: 'discovered',
    });
    expect(effective.token_endpoint).toEqual({
      url: 'http://127.0.0.1:4900/custom-token',
      source: 'overridden',
    });
    expect(effective.userinfo_endpoint).toEqual({
      url: null,
      source: 'missing',
    });
  });

  it('defaults allowInsecureTls to false and rejects invalid schemaVersion or non-HTTP URLs', () => {
    const created = serverCreateInputSchema.parse({
      name: 'Prod IdP',
      issuerUrl: 'https://idp.example.com',
    });
    expect(created.allowInsecureTls).toBe(false);
    expect(created.endpointsOverride).toEqual({});

    expect(
      serverSchema.safeParse({
        schemaVersion: 2,
        id: SERVER_ID,
        name: 'Bad Version',
        issuerUrl: 'https://idp.example.com',
        discoveryJson: null,
        discoveryFetchedAt: null,
        endpointsOverride: {},
        jwksJson: null,
        jwksFetchedAt: null,
        allowInsecureTls: false,
        createdAt: NOW,
        updatedAt: NOW,
      }).success,
    ).toBe(false);

    expect(
      serverCreateInputSchema.safeParse({
        name: 'Bad Scheme',
        issuerUrl: 'ftp://idp.example.com',
      }).success,
    ).toBe(false);
  });

  it('validates serverCreateInputSchema with and without discovery fields', () => {
    const discoveryDoc = {
      issuer: 'https://idp.example.com',
      authorization_endpoint: 'https://idp.example.com/authorize',
      token_endpoint: 'https://idp.example.com/token',
      jwks_uri: 'https://idp.example.com/jwks',
    };

    const withDiscovery = serverCreateInputSchema.parse({
      name: 'Discovered IdP',
      issuerUrl: 'https://idp.example.com',
      discoveryJson: discoveryDoc,
      discoveryFetchedAt: NOW,
    });
    expect(withDiscovery.discoveryJson).toEqual(discoveryDoc);
    expect(withDiscovery.discoveryFetchedAt).toBe(NOW);

    const withNullDiscovery = serverCreateInputSchema.parse({
      name: 'Null Discovery IdP',
      issuerUrl: 'https://idp.example.com',
      discoveryJson: null,
      discoveryFetchedAt: null,
    });
    expect(withNullDiscovery.discoveryJson).toBeNull();
    expect(withNullDiscovery.discoveryFetchedAt).toBeNull();

    const withoutDiscovery = serverCreateInputSchema.parse({
      name: 'Plain IdP',
      issuerUrl: 'https://idp.example.com',
    });
    expect(withoutDiscovery.discoveryJson).toBeUndefined();
    expect(withoutDiscovery.discoveryFetchedAt).toBeUndefined();

    expect(
      serverCreateInputSchema.safeParse({
        name: 'Bad Timestamp',
        issuerUrl: 'https://idp.example.com',
        discoveryJson: discoveryDoc,
        discoveryFetchedAt: 'not-a-timestamp',
      }).success,
    ).toBe(false);

    expect(
      serverCreateInputSchema.safeParse({
        name: 'Extra Key',
        issuerUrl: 'https://idp.example.com',
        extra: true,
      }).success,
    ).toBe(false);
  });

  it('validates serverPreviewDiscovery and serverUpdatedEvent schemas strictly', () => {
    const previewInput = serverPreviewDiscoveryInputSchema.parse({
      issuerUrl: 'https://idp.example.com',
    });
    expect(previewInput).toEqual({
      issuerUrl: 'https://idp.example.com',
      allowInsecureTls: false,
    });

    const insecureInput = serverPreviewDiscoveryInputSchema.parse({
      issuerUrl: 'https://self-signed.local',
      allowInsecureTls: true,
    });
    expect(insecureInput.allowInsecureTls).toBe(true);

    expect(
      serverPreviewDiscoveryInputSchema.safeParse({
        issuerUrl: 'ftp://idp.example.com',
      }).success,
    ).toBe(false);
    expect(
      serverPreviewDiscoveryInputSchema.safeParse({
        issuerUrl: 'https://idp.example.com',
        unexpected: 1,
      }).success,
    ).toBe(false);

    const previewResult = serverPreviewDiscoveryResultSchema.parse({
      discoveryUrl: 'https://idp.example.com/.well-known/openid-configuration',
      document: {
        issuer: 'https://idp.example.com',
        jwks_uri: 'https://idp.example.com/jwks',
      },
      fetchedAt: NOW,
    });
    expect(previewResult.discoveryUrl).toBe(
      'https://idp.example.com/.well-known/openid-configuration',
    );
    expect(
      serverPreviewDiscoveryResultSchema.safeParse({
        ...previewResult,
        extra: 'nope',
      }).success,
    ).toBe(false);
    expect(
      serverPreviewDiscoveryResultSchema.safeParse({
        ...previewResult,
        fetchedAt: 'invalid',
      }).success,
    ).toBe(false);

    const validServer = serverSchema.parse({
      schemaVersion: 1,
      id: SERVER_ID,
      name: 'Local IdP',
      issuerUrl: 'http://127.0.0.1:4900',
      discoveryJson: null,
      discoveryFetchedAt: null,
      endpointsOverride: {},
      jwksJson: null,
      jwksFetchedAt: null,
      allowInsecureTls: false,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(serverUpdatedEventSchema.parse({ server: validServer }).server.id).toBe(SERVER_ID);
    expect(serverUpdatedEventSchema.safeParse({ server: validServer, extra: true }).success).toBe(
      false,
    );
  });
});

describe('experimentSchema and all v1 step types', () => {
  it('validates an Experiment containing all four v1 step types', () => {
    const experiment: Experiment = experimentSchema.parse({
      schemaVersion: 1,
      id: EXPERIMENT_ID,
      clientId: CLIENT_ID,
      name: 'Full OIDC Flow',
      description: 'Authorize, exchange, userinfo, and refresh',
      defaultExecutionMode: 'step_by_step',
      steps: [
        {
          id: STEP_1_ID,
          position: 0,
          name: 'Authorize',
          enabled: true,
          continueOnError: false,
          type: 'authorize',
          config: {
            scopes: 'openid profile email offline_access',
            pkceMode: 'S256',
            extraAuthParams: {},
            openMode: 'copy_url',
          },
        },
        {
          id: STEP_2_ID,
          position: 1,
          name: 'Token Exchange',
          enabled: true,
          continueOnError: false,
          type: 'token_exchange',
          config: {
            code: { mode: 'from_context', fromStepId: STEP_1_ID },
            codeVerifier: { mode: 'from_context' },
            extraTokenParams: {},
          },
        },
        {
          id: STEP_3_ID,
          position: 2,
          name: 'UserInfo',
          enabled: true,
          continueOnError: true,
          type: 'userinfo',
          config: {
            method: 'GET',
            accessToken: { mode: 'from_context' },
          },
        },
        {
          id: STEP_4_ID,
          position: 3,
          name: 'Refresh',
          enabled: false,
          continueOnError: false,
          type: 'token_refresh',
          config: {
            refreshToken: { mode: 'from_context', fromStepId: STEP_2_ID },
            extraTokenParams: {},
          },
        },
      ],
      createdAt: NOW,
      updatedAt: NOW,
    });

    expect(experiment.steps).toHaveLength(4);
    expect(experiment.steps[3]?.enabled).toBe(false);
  });

  it('rejects unknown step types and mismatched step configs', () => {
    expect(
      experimentStepSchema.safeParse({
        id: STEP_1_ID,
        position: 0,
        name: 'Future Step',
        enabled: true,
        continueOnError: false,
        type: 'introspect',
        config: {},
      }).success,
    ).toBe(false);

    expect(
      experimentStepSchema.safeParse({
        id: STEP_2_ID,
        position: 1,
        name: 'Bad Authorize Config',
        enabled: true,
        continueOnError: false,
        type: 'authorize',
        config: {
          pkceMode: 'INVALID_PKCE',
        },
      }).success,
    ).toBe(false);

    const createDraft = experimentCreateInputSchema.parse({
      clientId: CLIENT_ID,
      name: 'Blank Experiment',
    });
    expect(createDraft.steps).toEqual([]);
    expect(createDraft.defaultExecutionMode).toBe('auto');
  });
});

describe('jwtInspectionResultSchema and claim checks', () => {
  it('validates JWT inspection inputs and results across pass, warn, fail, and skipped statuses', () => {
    const input = jwtInspectionInputSchema.parse({
      token: 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEifQ.sig',
      tokenKind: 'id_token',
      serverId: SERVER_ID,
      clientId: CLIENT_ID,
      expectedNonce: 'nonce-123',
    });
    expect(input.clockSkewSeconds).toBe(60);

    const result = jwtInspectionResultSchema.parse({
      format: 'jwt',
      raw: input.token,
      header: { alg: 'RS256', kid: 'key-1' },
      payload: { sub: 'user-1', iss: 'http://127.0.0.1:4900' },
      signature: 'sig',
      signatureVerified: true,
      signingKeyId: 'key-1',
      algorithm: 'RS256',
      timestamps: {
        iat: NOW,
        nbf: null,
        exp: '2026-12-25T13:00:00.000Z',
        authTime: null,
        isExpired: false,
      },
      checks: [
        { claim: 'signature', status: 'pass', message: 'Signature verified via JWKS' },
        { claim: 'iss', status: 'pass', message: 'Issuer matches server' },
        { claim: 'exp', status: 'warn', message: 'Expires within 60s skew window' },
        { claim: 'nonce', status: 'fail', message: 'Nonce mismatch', expected: 'a', actual: 'b' },
        { claim: 'at_hash', status: 'skipped', message: 'No access_token available' },
      ],
      error: null,
    });

    expect(result.checks).toHaveLength(5);
    expect(result.format).toBe('jwt');
  });

  it('rejects invalid claim check statuses', () => {
    expect(
      jwtInspectionResultSchema.safeParse({
        format: 'opaque',
        raw: 'opaque-token',
        header: null,
        payload: null,
        signature: null,
        signatureVerified: null,
        signingKeyId: null,
        algorithm: null,
        timestamps: { iat: null, nbf: null, exp: null, authTime: null, isExpired: null },
        checks: [{ claim: 'signature', status: 'unknown_status', message: 'bad' }],
        error: null,
      }).success,
    ).toBe(false);
  });
});

describe('workspace export/import schemas and redacted secrets', () => {
  const validServer = serverSchema.parse({
    schemaVersion: 1,
    id: SERVER_ID,
    name: 'Local IdP',
    issuerUrl: 'http://127.0.0.1:4900',
    discoveryJson: null,
    discoveryFetchedAt: null,
    endpointsOverride: {},
    jwksJson: null,
    jwksFetchedAt: null,
    allowInsecureTls: false,
    createdAt: NOW,
    updatedAt: NOW,
  });

  it('accepts redacted client secrets and rejects raw secrets in exports', () => {
    const validExport = workspaceExportSchema.parse({
      schemaVersion: 1,
      exportedAt: NOW,
      servers: [validServer],
      clients: [
        {
          schemaVersion: 1,
          id: CLIENT_ID,
          serverId: SERVER_ID,
          name: 'Confidential Client',
          clientId: 'conf-app',
          tokenAuthMethod: 'client_secret_basic',
          redirectUri: DEFAULT_REDIRECT_URI,
          defaultScopes: DEFAULT_SCOPES,
          clientSecretStorage: 'keychain',
          hasClientSecret: true,
          clientSecret: REDACTED_SECRET_MARKER,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      experiments: [],
    });

    expect(validExport.clients[0]?.clientSecret).toBe(REDACTED_SECRET_MARKER);

    // Rejects raw unredacted clientSecret
    expect(
      exportedClientSchema.safeParse({
        schemaVersion: 1,
        id: CLIENT_ID,
        serverId: SERVER_ID,
        name: 'Leaked Secret Client',
        clientId: 'conf-app',
        tokenAuthMethod: 'client_secret_basic',
        redirectUri: DEFAULT_REDIRECT_URI,
        defaultScopes: DEFAULT_SCOPES,
        clientSecretStorage: 'keychain',
        hasClientSecret: true,
        clientSecret: 'raw-unredacted-secret',
        createdAt: NOW,
        updatedAt: NOW,
      }).success,
    ).toBe(false);

    // Rejects hasClientSecret=true with null clientSecret
    expect(
      exportedClientSchema.safeParse({
        schemaVersion: 1,
        id: CLIENT_ID,
        serverId: SERVER_ID,
        name: 'Missing Marker Client',
        clientId: 'conf-app',
        tokenAuthMethod: 'client_secret_basic',
        redirectUri: DEFAULT_REDIRECT_URI,
        defaultScopes: DEFAULT_SCOPES,
        clientSecretStorage: 'keychain',
        hasClientSecret: true,
        clientSecret: null,
        createdAt: NOW,
        updatedAt: NOW,
      }).success,
    ).toBe(false);

    expect(workspaceImportOptionsSchema.parse({}).mode).toBe('merge');
    expect(
      workspaceImportResultSchema.parse({
        serversImported: 1,
        clientsImported: 1,
        experimentsImported: 0,
        runsImported: 0,
        redactedClientIds: [CLIENT_ID],
      }).redactedClientIds,
    ).toEqual([CLIENT_ID]);
    expect(keychainStatusSchema.parse({ available: true, warningMessage: null }).available).toBe(
      true,
    );
  });
});

describe('IPC contract and core interface type contracts', () => {
  it('declares all 36 invoke channels and push events from architecture.md §8', () => {
    const expectedInvokeChannels: ReadonlyArray<keyof IpcInvokeMap> = [
      'servers:list',
      'servers:get',
      'servers:create',
      'servers:update',
      'servers:delete',
      'servers:discover',
      'servers:previewDiscovery',
      'servers:fetchJwks',
      'clients:list',
      'clients:get',
      'clients:create',
      'clients:update',
      'clients:delete',
      'clients:revealSecret',
      'experiments:list',
      'experiments:get',
      'experiments:create',
      'experiments:update',
      'experiments:delete',
      'experiments:duplicate',
      'runs:list',
      'runs:get',
      'runs:start',
      'runs:stepNext',
      'runs:continue',
      'runs:pause',
      'runs:delete',
      'runs:appendStep',
      'runs:updatePendingStep',
      'runs:removePendingStep',
      'inspector:inspectJwt',
      'settings:getKeychainStatus',
      'workspace:export',
      'workspace:import',
      'system:openExternal',
      'system:copyToClipboard',
    ];

    expect(IPC_INVOKE_CHANNELS).toEqual(expectedInvokeChannels);
    expect(IPC_INVOKE_CHANNELS).toContain('runs:pause');
    expect(IPC_INVOKE_CHANNELS).not.toContain('runs:cancel');
    expect(IPC_EVENT_CHANNELS).toEqual(['run:updated', 'server:updated']);

    // Compile-time assertions for IpcContract, StepHandler, and Repository interfaces
    const _assertEventKey: keyof IpcEventMap = 'run:updated';
    const _assertServerEventKey: keyof IpcEventMap = 'server:updated';
    expect(_assertEventKey).toBe('run:updated');
    expect(_assertServerEventKey).toBe('server:updated');

    const _tokenHandler: StepHandler<TokenExchangeStepConfig> = {
      type: 'token_exchange',
      configSchema: tokenExchangeStepConfigSchema,
      async execute() {
        return {
          status: 'succeeded',
          inputsResolved: {},
          outputs: {},
          traces: [],
        };
      },
    };
    expect(_tokenHandler.type).toBe('token_exchange');

    type _InterfaceSmokeCheck = {
      ipc: IpcContract;
      secretStore: SecretStore;
      servers: ServerRepository;
      clients: ClientRepository;
      experiments: ExperimentRepository;
      runs: RunRepository;
    };
    const _check: _InterfaceSmokeCheck | null = null;
    expect(_check).toBeNull();

    // Verify IpcContract invoke/on ergonomics at compile time
    const _exerciseIpc = async (api: IpcContract): Promise<void> => {
      await api.invoke('servers:list');
      await api.invoke('clients:list');
      await api.invoke('clients:list', { serverId: SERVER_ID });
      await api.invoke('servers:delete', { id: SERVER_ID });
      const unsubscribe = api.on('run:updated', (event) => {
        expect(event.run.id).toBeDefined();
      });
      const unsubscribeServer = api.on('server:updated', (event) => {
        expect(event.server.id).toBeDefined();
      });
      unsubscribe();
      unsubscribeServer();
    };
    expect(typeof _exerciseIpc).toBe('function');
  });
});
