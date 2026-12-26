import type {
  ClientDTO,
  HttpTrace,
  JwtInspectionResult,
  Run,
  RunStep,
  Server,
} from '@oidc-playground/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { HttpTraceViewer } from './HttpTraceViewer.js';
import { JwtInspectionView } from './JwtInspectionView.js';
import { JwtScratchpadView } from './JwtScratchpadView.js';
import { RunInspectorPanel } from './RunInspectorPanel.js';
import { UserinfoClaimsView } from './UserinfoClaimsView.js';
import { applyExpectedClientIdChecks } from './jwt-client-checks.js';
import { RUN_CONTEXT_TARGET, getContextualInspectorTabs } from './step-inspector-utils.js';
import { resolveStepOwnTokens } from './token-utils.js';

const NOW = '2026-01-01T00:00:00.000Z';
const EXP_EPOCH = 1_767_225_900; // 2026-01-01T00:05:00.000Z

const SAMPLE_SERVER: Server = {
  schemaVersion: 1,
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Local Mock IdP',
  issuerUrl: 'http://127.0.0.1:4900',
  discoveryJson: {
    issuer: 'http://127.0.0.1:4900',
    authorization_endpoint: 'http://127.0.0.1:4900/authorize',
    token_endpoint: 'http://127.0.0.1:4900/token',
  },
  discoveryFetchedAt: NOW,
  endpointsOverride: {},
  jwksJson: { keys: [{ kty: 'RSA', kid: 'key-1', alg: 'RS256' }] },
  jwksFetchedAt: NOW,
  allowInsecureTls: false,
  createdAt: NOW,
  updatedAt: NOW,
};

const SAMPLE_CLIENT: ClientDTO = {
  schemaVersion: 1,
  id: '22222222-2222-4222-8222-222222222222',
  serverId: SAMPLE_SERVER.id,
  name: 'Confidential Client',
  clientId: 'demo-client',
  tokenAuthMethod: 'client_secret_basic',
  redirectUri: 'http://127.0.0.1:4815/callback',
  defaultScopes: 'openid profile email',
  clientSecretStorage: 'keychain',
  hasClientSecret: true,
  createdAt: NOW,
  updatedAt: NOW,
};

const AUTHORIZE_STEP: RunStep = {
  id: 'aaaa1111-1111-4111-8111-111111111111',
  experimentStepId: 'bbbb1111-1111-4111-8111-111111111111',
  origin: 'template',
  position: 0,
  name: 'Authorize (PKCE)',
  enabled: true,
  continueOnError: false,
  type: 'authorize',
  configSnapshot: {
    scopes: 'openid profile email',
    pkceMode: 'S256',
    extraAuthParams: {},
    openMode: 'system_browser',
  },
  status: 'succeeded',
  inputsResolved: { scope: 'openid profile email' },
  outputs: {
    code: 'auth-code-xyz',
    state: 'state-123',
    stateMatched: true,
    nonce: 'nonce-456',
    codeVerifier: 'verifier-secret-value',
    codeChallenge: 'challenge-hashed-value',
    authorizeUrl: 'http://127.0.0.1:4900/authorize?client_id=demo-client&state=state-123',
    callbackParams: { code: 'auth-code-xyz', state: 'state-123', iss: 'http://127.0.0.1:4900' },
  },
  errorMessage: null,
  traceIds: [],
  startedAt: NOW,
  completedAt: NOW,
};

const TOKEN_EXCHANGE_TRACE: HttpTrace = {
  id: '55555555-5555-4555-8555-555555555555',
  runId: '44444444-4444-4444-8444-444444444444',
  runStepId: 'aaaa2222-2222-4222-8222-222222222222',
  seq: 1,
  method: 'POST',
  url: 'http://127.0.0.1:4900/token',
  requestHeaders: {
    'content-type': 'application/x-www-form-urlencoded',
    authorization: 'Basic secret-creds',
  },
  requestBody: 'grant_type=authorization_code&code=abc-123',
  responseStatus: 200,
  responseHeaders: { 'content-type': 'application/json' },
  responseBody: JSON.stringify({ access_token: 'at-1', id_token: 'idt-1', token_type: 'Bearer' }),
  durationMs: 48,
  createdAt: NOW,
};

const TOKEN_EXCHANGE_STEP: RunStep = {
  id: 'aaaa2222-2222-4222-8222-222222222222',
  experimentStepId: 'bbbb2222-2222-4222-8222-222222222222',
  origin: 'template',
  position: 1,
  name: 'Token Exchange',
  enabled: true,
  continueOnError: false,
  type: 'token_exchange',
  configSnapshot: {
    code: { mode: 'from_context' },
    codeVerifier: { mode: 'from_context' },
    extraTokenParams: {},
  },
  status: 'succeeded',
  inputsResolved: { grant_type: 'authorization_code' },
  outputs: { idToken: 'header.payload.signature', accessToken: 'at-1' },
  errorMessage: null,
  traceIds: [TOKEN_EXCHANGE_TRACE.id],
  startedAt: NOW,
  completedAt: NOW,
};

const USERINFO_STEP: RunStep = {
  id: 'aaaa3333-3333-4333-8333-333333333333',
  experimentStepId: 'bbbb3333-3333-4333-8333-333333333333',
  origin: 'template',
  position: 2,
  name: 'Fetch UserInfo',
  enabled: true,
  continueOnError: false,
  type: 'userinfo',
  configSnapshot: {
    method: 'GET',
    accessToken: { mode: 'from_context' },
  },
  status: 'succeeded',
  inputsResolved: { method: 'GET' },
  outputs: {
    userinfo: {
      sub: 'user-42',
      name: 'Ada Lovelace',
      email: 'ada@example.test',
      email_verified: true,
    },
  },
  errorMessage: null,
  traceIds: [],
  startedAt: NOW,
  completedAt: NOW,
};

const REFRESH_STEP: RunStep = {
  id: 'aaaa4444-4444-4444-8444-444444444444',
  experimentStepId: null,
  origin: 'ad_hoc',
  position: 3,
  name: 'Refresh Token (Ad-hoc)',
  enabled: true,
  continueOnError: false,
  type: 'token_refresh',
  configSnapshot: {
    refreshToken: { mode: 'from_context' },
    extraTokenParams: {},
  },
  status: 'succeeded',
  inputsResolved: { grant_type: 'refresh_token' },
  outputs: { accessToken: 'refreshed-access-token' },
  errorMessage: null,
  traceIds: [],
  startedAt: NOW,
  completedAt: NOW,
};

const SAMPLE_RUN: Run = {
  schemaVersion: 1,
  id: '44444444-4444-4444-8444-444444444444',
  experimentId: '33333333-3333-4333-8333-333333333333',
  clientId: SAMPLE_CLIENT.id,
  serverId: SAMPLE_SERVER.id,
  executionMode: 'auto',
  status: 'completed',
  context: {
    idToken: 'header.payload.signature',
    accessToken: 'refreshed-access-token',
    refreshToken: 'rt-1',
    stepOutputs: {},
  },
  steps: [AUTHORIZE_STEP, TOKEN_EXCHANGE_STEP, USERINFO_STEP, REFRESH_STEP],
  traces: [TOKEN_EXCHANGE_TRACE],
  startedAt: NOW,
  completedAt: NOW,
};

const SAMPLE_JWT_RESULT: JwtInspectionResult = {
  format: 'jwt',
  raw: 'eyJhbGciOiJSUzI1NiJ9.eyJpc3MiOiJodHRwOi8vMTI3LjAuMC4xOjQ5MDAifQ.sig',
  header: { alg: 'RS256', kid: 'key-1', typ: 'JWT' },
  payload: {
    iss: 'http://127.0.0.1:4900',
    aud: 'demo-client',
    exp: EXP_EPOCH,
    iat: EXP_EPOCH - 300,
  },
  signature: 'sig',
  signatureVerified: true,
  signingKeyId: 'key-1',
  algorithm: 'RS256',
  timestamps: {
    iat: NOW,
    nbf: null,
    exp: '2026-01-01T00:05:00.000Z',
    authTime: null,
    isExpired: false,
  },
  checks: [
    { claim: 'signature', status: 'pass', message: 'Signature verified against JWKS' },
    { claim: 'iss', status: 'pass', message: 'Issuer matches expected server issuer' },
    { claim: 'aud', status: 'pass', message: 'Audience contains expected client_id' },
    { claim: 'azp', status: 'skipped', message: '"azp" claim is not present' },
    { claim: 'exp', status: 'pass', message: 'Token has not expired' },
    { claim: 'nbf', status: 'skipped', message: '"nbf" claim is not present' },
    { claim: 'nonce', status: 'warn', message: 'Expected nonce missing' },
    { claim: 'at_hash', status: 'fail', message: 'at_hash mismatch' },
  ],
  error: null,
};

describe('contextual step inspector tab mapping & token isolation', () => {
  it('maps each step type and run_context strictly to its contextual tabs', () => {
    expect(getContextualInspectorTabs({ kind: 'step', step: TOKEN_EXCHANGE_STEP }, 1)).toEqual([
      { id: 'tokens', label: 'Tokens' },
      { id: 'http', label: 'HTTP', count: 1 },
      { id: 'inputs_outputs', label: 'Inputs & Outputs' },
    ]);

    expect(getContextualInspectorTabs({ kind: 'step', step: REFRESH_STEP }, 0)).toEqual([
      { id: 'tokens', label: 'Tokens' },
      { id: 'http', label: 'HTTP', count: 0 },
      { id: 'inputs_outputs', label: 'Inputs & Outputs' },
    ]);

    expect(getContextualInspectorTabs({ kind: 'step', step: AUTHORIZE_STEP }, 0)).toEqual([
      { id: 'callback_params', label: 'Callback & Params' },
      { id: 'inputs_outputs', label: 'Inputs & Outputs' },
    ]);

    expect(getContextualInspectorTabs({ kind: 'step', step: USERINFO_STEP }, 1)).toEqual([
      { id: 'claims_response', label: 'Claims Response' },
      { id: 'http', label: 'HTTP', count: 1 },
      { id: 'inputs_outputs', label: 'Inputs & Outputs' },
    ]);

    expect(getContextualInspectorTabs({ kind: 'run_context' })).toEqual([
      { id: 'latest_tokens', label: 'Latest Tokens' },
      { id: 'full_context', label: 'Full Context' },
    ]);
  });

  it('resolves strictly step-owned tokens without leaking prior run.context tokens', () => {
    const refreshOwn = resolveStepOwnTokens(SAMPLE_RUN, REFRESH_STEP.id);
    expect(refreshOwn.access_token.token).toBe('refreshed-access-token');
    expect(refreshOwn.id_token.token).toBeNull();
    expect(refreshOwn.refresh_token.token).toBeNull();
  });
});

describe('inspector UI smoke tests', () => {
  it('renders RunInspectorPanel contextually for idle, authorize, token_exchange, userinfo, and run_context', () => {
    const idleHtml = renderToStaticMarkup(
      <RunInspectorPanel
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        run={null}
        selectedStepId={null}
      />,
    );
    expect(idleHtml).toContain('Step Inspector');
    expect(idleHtml).toContain('No run selected');
    expect(idleHtml).not.toContain('data-issue');

    // authorize -> Callback & Params + Inputs & Outputs
    const authHtml = renderToStaticMarkup(
      <RunInspectorPanel
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        run={SAMPLE_RUN}
        selectedStepId={AUTHORIZE_STEP.id}
      />,
    );
    expect(authHtml).toContain('Callback &amp; Params');
    expect(authHtml).toContain('Inputs &amp; Outputs');
    expect(authHtml).toContain('State matched');
    expect(authHtml).toContain('auth-code-xyz');
    expect(authHtml).toContain('verifier-secret-value');
    expect(authHtml).toContain('Open in Browser');
    expect(authHtml).not.toContain('>Tokens<');

    // token_exchange -> Tokens + HTTP + Inputs & Outputs
    const exchangeHtml = renderToStaticMarkup(
      <RunInspectorPanel
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        run={SAMPLE_RUN}
        selectedStepId={TOKEN_EXCHANGE_STEP.id}
      />,
    );
    expect(exchangeHtml).toContain('Tokens');
    expect(exchangeHtml).toContain('HTTP');
    expect(exchangeHtml).toContain('Inputs &amp; Outputs');
    expect(exchangeHtml).toContain('ID Token');
    expect(exchangeHtml).toContain('Access Token');
    expect(exchangeHtml).toContain('Refresh Token');

    // userinfo -> Claims Response + HTTP + Inputs & Outputs
    const userinfoHtml = renderToStaticMarkup(
      <RunInspectorPanel
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        run={SAMPLE_RUN}
        selectedStepId={USERINFO_STEP.id}
      />,
    );
    expect(userinfoHtml).toContain('Claims Response');
    expect(userinfoHtml).toContain('HTTP');
    expect(userinfoHtml).toContain('Inputs &amp; Outputs');
    expect(userinfoHtml).toContain('Ada Lovelace');
    expect(userinfoHtml).toContain('ada@example.test');
    expect(userinfoHtml).toContain('aria-label="Copy sub"');

    // Run Context / Latest Tokens -> Latest Tokens + Full Context
    const contextHtml = renderToStaticMarkup(
      <RunInspectorPanel
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        run={SAMPLE_RUN}
        selectedStepId={RUN_CONTEXT_TARGET}
      />,
    );
    expect(contextHtml).toContain('Run Context / Latest Tokens');
    expect(contextHtml).toContain('Latest Tokens');
    expect(contextHtml).toContain('Full Context');

    const fullContextTabHtml = renderToStaticMarkup(
      <RunInspectorPanel
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        run={SAMPLE_RUN}
        selectedStepId={RUN_CONTEXT_TARGET}
        initialTab="full_context"
      />,
    );
    expect(fullContextTabHtml).toContain('Run Context (run.context)');
    expect(fullContextTabHtml).toContain('refreshed-access-token');

    // Negative path: authorize callback state mismatch & OAuth error
    const mismatchStep: RunStep = {
      ...AUTHORIZE_STEP,
      status: 'failed',
      errorMessage: 'Callback state mismatch',
      outputs: {
        state: 'expected-state',
        stateMatched: false,
        oauthError: 'access_denied',
        oauthErrorDescription: 'User denied consent',
        callbackParams: {
          error: 'access_denied',
          error_description: 'User denied consent',
          state: 'tampered-state',
        },
      },
    };
    const mismatchHtml = renderToStaticMarkup(
      <RunInspectorPanel
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        run={{ ...SAMPLE_RUN, steps: [mismatchStep] }}
        selectedStepId={mismatchStep.id}
      />,
    );
    expect(mismatchHtml).toContain('State mismatch');
    expect(mismatchHtml).toContain('access_denied');
    expect(mismatchHtml).toContain('User denied consent');
    expect(mismatchHtml).toContain('Callback state mismatch');
    // Step error strip is rendered above the contextual tab bar
    expect(mismatchHtml.indexOf('Callback state mismatch')).toBeLessThan(
      mismatchHtml.indexOf('role="tablist"'),
    );

    // Failed token_exchange with HTTP trace and no tokens defaults to the HTTP tab
    const failedExchangeStep: RunStep = {
      ...TOKEN_EXCHANGE_STEP,
      status: 'failed',
      outputs: null,
      errorMessage: 'Token endpoint returned HTTP 400 (invalid_grant)',
    };
    const failedExchangeHtml = renderToStaticMarkup(
      <RunInspectorPanel
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        run={{ ...SAMPLE_RUN, steps: [failedExchangeStep] }}
        selectedStepId={failedExchangeStep.id}
      />,
    );
    expect(failedExchangeHtml).toContain('Token endpoint returned HTTP 400 (invalid_grant)');
    expect(failedExchangeHtml.indexOf('Token endpoint returned HTTP 400')).toBeLessThan(
      failedExchangeHtml.indexOf('role="tablist"'),
    );
    expect(failedExchangeHtml).toContain('aria-label="HTTP"');
    expect(failedExchangeHtml).toContain('http://127.0.0.1:4900/token');
  });

  it('renders JwtInspectionView for both Compact JWS and Opaque tokens', () => {
    const jwtHtml = renderToStaticMarkup(
      <JwtInspectionView
        result={SAMPLE_JWT_RESULT}
        sourceLabel="Token Exchange"
        initialNowMs={(EXP_EPOCH - 252) * 1000}
      />,
    );
    expect(jwtHtml).toContain('Compact JWS');
    expect(jwtHtml).toContain('Signature Verified');
    expect(jwtHtml).toContain('RS256');
    expect(jwtHtml).toContain('key-1');
    expect(jwtHtml).toContain('Expires in 4m 12s');
    expect(jwtHtml).toContain('Decoded Header');
    expect(jwtHtml).toContain('Decoded Payload');
    expect(jwtHtml).toContain('OIDC Claim Validation Checklist');
    expect(jwtHtml).toContain('1 failed');
    expect(jwtHtml).toContain('4 pass');
    expect(jwtHtml).toContain('1 warn');
    expect(jwtHtml).toContain('1 fail');
    expect(jwtHtml).toContain('2 skipped');
    expect(jwtHtml).toContain('at_hash (fail)');
    expect(jwtHtml).toContain('nonce (warn)');
    expect(jwtHtml).toContain('Show raw token');

    // Decoded Header & Payload precede the validation checklist, which is collapsed by default
    expect(jwtHtml.indexOf('Decoded Header')).toBeLessThan(
      jwtHtml.indexOf('OIDC Claim Validation Checklist'),
    );
    expect(jwtHtml.indexOf('Decoded Payload')).toBeLessThan(
      jwtHtml.indexOf('OIDC Claim Validation Checklist'),
    );
    expect(jwtHtml).toContain('aria-expanded="false"');
    expect(jwtHtml).not.toContain('Signature verified against JWKS');

    // When expanded, individual claim checks are rendered
    const expandedJwtHtml = renderToStaticMarkup(
      <JwtInspectionView
        result={SAMPLE_JWT_RESULT}
        sourceLabel="Token Exchange"
        initialNowMs={(EXP_EPOCH - 252) * 1000}
        defaultValidationExpanded
      />,
    );
    expect(expandedJwtHtml).toContain('aria-expanded="true"');
    expect(expandedJwtHtml).toContain('PASS');
    expect(expandedJwtHtml).toContain('WARN');
    expect(expandedJwtHtml).toContain('FAIL');
    expect(expandedJwtHtml).toContain('SKIPPED');
    expect(expandedJwtHtml).toContain('Signature verified against JWKS');
    expect(expandedJwtHtml).toContain('at_hash mismatch');

    const opaqueHtml = renderToStaticMarkup(
      <JwtInspectionView
        result={{
          format: 'opaque',
          raw: 'opaque-refresh-token-xyz',
          header: null,
          payload: null,
          signature: null,
          signatureVerified: null,
          signingKeyId: null,
          algorithm: null,
          timestamps: { iat: null, nbf: null, exp: null, authTime: null, isExpired: null },
          checks: [],
          error: null,
        }}
        sourceLabel="Run context"
      />,
    );
    expect(opaqueHtml).toContain('Opaque Token');
    expect(opaqueHtml).toContain('opaque-refresh-token-xyz');
    expect(opaqueHtml).toContain('Copy Token');
  });

  it('renders HttpTraceViewer strictly for selectedStepId without scope toggle, keeps redaction checked, and shows step empty state', () => {
    const otherStepTrace: HttpTrace = {
      ...TOKEN_EXCHANGE_TRACE,
      id: '66666666-6666-4666-8666-666666666666',
      runStepId: USERINFO_STEP.id,
      seq: 2,
      method: 'GET',
      url: 'http://127.0.0.1:4900/userinfo',
      requestBody: null,
    };

    const html = renderToStaticMarkup(
      <HttpTraceViewer
        traces={[otherStepTrace, TOKEN_EXCHANGE_TRACE]}
        selectedStepId={TOKEN_EXCHANGE_STEP.id}
      />,
    );
    expect(html).not.toContain('Selected step');
    expect(html).not.toContain('All run traces');
    expect(html).not.toContain('Step:');
    expect(html).toContain('http://127.0.0.1:4900/token');
    expect(html).not.toContain('http://127.0.0.1:4900/userinfo');
    expect(html).toContain('Redact secrets/tokens in cURL');
    expect(html).toContain('checked=""');
    expect(html).toContain('Copy as cURL');
    expect(html).toContain('POST');
    expect(html).toContain('200');
    expect(html).toContain('48 ms');
    expect(html).toContain('Request Headers');
    expect(html).toContain('Response Headers');
    expect(html).toContain('Formatted JSON');

    const emptyHtml = renderToStaticMarkup(
      <HttpTraceViewer traces={[TOKEN_EXCHANGE_TRACE]} selectedStepId={USERINFO_STEP.id} />,
    );
    expect(emptyHtml).toContain('No HTTP traces for this step');
    expect(emptyHtml).toContain('This step has not recorded any outbound HTTP requests yet.');
    expect(emptyHtml).not.toContain('All run traces');
    expect(emptyHtml).not.toContain('Selected step');
  });

  it('renders UserinfoClaimsView once without duplicating claims across JSON and Table modes', () => {
    const stepWithCustomFirst: RunStep = {
      ...USERINFO_STEP,
      outputs: {
        userinfo: {
          custom_role: 'admin',
          email: 'ada@example.test',
          sub: 'user-42',
          name: 'Ada Lovelace',
        },
      },
    };

    const tableHtml = renderToStaticMarkup(<UserinfoClaimsView step={stepWithCustomFirst} />);
    expect(tableHtml).not.toContain('UserInfo JSON');
    expect(tableHtml).toContain('4 claims');
    expect(tableHtml).toContain('aria-label="Copy sub"');
    expect(tableHtml).toContain('custom_role');
    expect(tableHtml.indexOf('>Table<')).toBeLessThan(tableHtml.indexOf('>JSON<'));
    // Each claim value appears once (no highlight cards or simultaneous JSON)
    expect(tableHtml.match(/Ada Lovelace/g)).toHaveLength(1);
    // Standard identity claims are sorted ahead of custom claims
    expect(tableHtml.indexOf('>sub<')).toBeLessThan(tableHtml.indexOf('>name<'));
    expect(tableHtml.indexOf('>name<')).toBeLessThan(tableHtml.indexOf('>email<'));
    expect(tableHtml.indexOf('>email<')).toBeLessThan(tableHtml.indexOf('>custom_role<'));

    const jsonHtml = renderToStaticMarkup(
      <UserinfoClaimsView step={stepWithCustomFirst} defaultView="json" />,
    );
    expect(jsonHtml).toContain('UserInfo JSON');
    expect(jsonHtml).toContain('Ada Lovelace');
    expect(jsonHtml).not.toContain('aria-label="Copy sub"');
    expect(jsonHtml.match(/Ada Lovelace/g)).toHaveLength(1);
  });

  it('renders JwtScratchpadView with server JWKS selector and verification inputs', () => {
    const html = renderToStaticMarkup(<JwtScratchpadView servers={[SAMPLE_SERVER]} />);
    expect(html).toContain('JWT Scratchpad');
    expect(html).toContain('Verify against Server JWKS');
    expect(html).toContain('Local Mock IdP');
    expect(html).toContain('Expected Client ID');
    expect(html).toContain('Expected Nonce');
    expect(html).toContain('Inspect / Verify');
  });

  it('evaluates expectedClientId locally in applyExpectedClientIdChecks when needed', () => {
    const passResult = applyExpectedClientIdChecks(SAMPLE_JWT_RESULT, 'demo-client', 'id_token');
    expect(passResult.checks.find((c) => c.claim === 'aud')?.status).toBe('pass');

    const failResult = applyExpectedClientIdChecks(SAMPLE_JWT_RESULT, 'other-client', 'id_token');
    expect(failResult.checks.find((c) => c.claim === 'aud')?.status).toBe('fail');
  });
});
