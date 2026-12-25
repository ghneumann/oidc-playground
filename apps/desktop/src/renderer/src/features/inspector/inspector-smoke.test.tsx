import type {
  ClientDTO,
  HttpTrace,
  JwtInspectionResult,
  Run,
  Server,
} from '@oidc-playground/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { HttpTraceViewer } from './HttpTraceViewer.js';
import { JwtInspectionView } from './JwtInspectionView.js';
import { JwtScratchpadView } from './JwtScratchpadView.js';
import { RunInspectorPanel } from './RunInspectorPanel.js';
import { applyExpectedClientIdChecks } from './jwt-client-checks.js';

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

const SAMPLE_TRACE: HttpTrace = {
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
    accessToken: 'opaque-access-token',
    stepOutputs: {},
  },
  steps: [
    {
      id: 'aaaa2222-2222-4222-8222-222222222222',
      experimentStepId: 'bbbb2222-2222-4222-8222-222222222222',
      origin: 'template',
      position: 0,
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
      outputs: { idToken: 'header.payload.signature' },
      errorMessage: null,
      traceIds: [SAMPLE_TRACE.id],
      startedAt: NOW,
      completedAt: NOW,
    },
  ],
  traces: [SAMPLE_TRACE],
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

describe('inspector UI smoke tests', () => {
  it('renders RunInspectorPanel in idle and active run states cleanly', () => {
    const idleHtml = renderToStaticMarkup(
      <RunInspectorPanel
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        run={null}
        selectedStepId={null}
      />,
    );
    expect(idleHtml).toContain('Inspector');
    expect(idleHtml).toContain('No run selected');

    const activeHtml = renderToStaticMarkup(
      <RunInspectorPanel
        server={SAMPLE_SERVER}
        client={SAMPLE_CLIENT}
        run={SAMPLE_RUN}
        selectedStepId={SAMPLE_RUN.steps[0]?.id ?? null}
      />,
    );
    expect(activeHtml).toContain('Tokens');
    expect(activeHtml).toContain('HTTP');
    expect(activeHtml).toContain('Outputs');
    expect(activeHtml).toContain('ID Token');
    expect(activeHtml).toContain('Access Token');
    expect(activeHtml).toContain('Refresh Token');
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
    expect(jwtHtml).toContain('OIDC Claim Validation Checklist');
    expect(jwtHtml).toContain('PASS');
    expect(jwtHtml).toContain('WARN');
    expect(jwtHtml).toContain('FAIL');
    expect(jwtHtml).toContain('SKIPPED');
    expect(jwtHtml).toContain('Decoded Header');
    expect(jwtHtml).toContain('Decoded Payload');
    expect(jwtHtml).toContain('Show raw token');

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

  it('renders HttpTraceViewer with Copy as cURL, redaction checkbox checked by default, and step filter', () => {
    const html = renderToStaticMarkup(
      <HttpTraceViewer
        traces={SAMPLE_RUN.traces}
        steps={SAMPLE_RUN.steps}
        selectedStepId={SAMPLE_RUN.steps[0]?.id ?? null}
      />,
    );
    expect(html).toContain('Selected step');
    expect(html).toContain('All run traces (1)');
    expect(html).toContain('Redact secrets/tokens in cURL');
    expect(html).toContain('checked=""');
    expect(html).toContain('Copy as cURL');
    expect(html).toContain('POST');
    expect(html).toContain('200');
    expect(html).toContain('48 ms');
    expect(html).toContain('Request Headers');
    expect(html).toContain('Response Headers');
    expect(html).toContain('Formatted JSON');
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
