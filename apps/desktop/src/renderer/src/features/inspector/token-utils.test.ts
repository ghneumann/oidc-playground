import type { Run } from '@oidc-playground/shared';
import { describe, expect, it } from 'vitest';
import { resolveAllRunTokens, resolveRunToken } from './token-utils.js';

const NOW = '2026-01-01T00:00:00.000Z';

const SAMPLE_RUN: Run = {
  schemaVersion: 1,
  id: '44444444-4444-4444-8444-444444444444',
  experimentId: '33333333-3333-4333-8333-333333333333',
  clientId: '22222222-2222-4222-8222-222222222222',
  serverId: '11111111-1111-4111-8111-111111111111',
  executionMode: 'auto',
  status: 'completed',
  context: {
    code: 'code-1',
    nonce: 'ctx-nonce',
    idToken: 'ctx-id-token',
    accessToken: 'ctx-access-token',
    refreshToken: 'ctx-refresh-token',
    stepOutputs: {},
  },
  steps: [
    {
      id: 'aaaa1111-1111-4111-8111-111111111111',
      experimentStepId: 'bbbb1111-1111-4111-8111-111111111111',
      origin: 'template',
      position: 0,
      name: 'Authorize with PKCE',
      enabled: true,
      continueOnError: false,
      type: 'authorize',
      configSnapshot: { pkceMode: 'S256', extraAuthParams: {}, openMode: 'system_browser' },
      status: 'succeeded',
      inputsResolved: null,
      outputs: {
        code: 'code-1',
        nonce: 'auth-nonce-1',
      },
      errorMessage: null,
      traceIds: [],
      startedAt: NOW,
      completedAt: NOW,
    },
    {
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
      outputs: {
        idToken: 'step2-id-token',
        accessToken: 'step2-access-token',
        refreshToken: 'step2-refresh-token',
      },
      errorMessage: null,
      traceIds: [],
      startedAt: NOW,
      completedAt: NOW,
    },
    {
      id: 'aaaa3333-3333-4333-8333-333333333333',
      experimentStepId: null,
      origin: 'ad_hoc',
      position: 2,
      name: 'Refresh Token Grant',
      enabled: true,
      continueOnError: false,
      type: 'token_refresh',
      configSnapshot: {
        refreshToken: { mode: 'from_context' },
        extraTokenParams: {},
      },
      status: 'succeeded',
      inputsResolved: { grant_type: 'refresh_token' },
      outputs: {
        accessToken: 'step3-access-token',
      },
      errorMessage: null,
      traceIds: [],
      startedAt: NOW,
      completedAt: NOW,
    },
  ],
  traces: [],
  startedAt: NOW,
  completedAt: NOW,
};

describe('token-utils', () => {
  it('returns null tokens when run is null', () => {
    const resolved = resolveAllRunTokens(null, null);
    expect(resolved.id_token.token).toBeNull();
    expect(resolved.access_token.token).toBeNull();
    expect(resolved.refresh_token.token).toBeNull();
  });

  it('prefers tokens emitted by the selected step and tracks step source + nonce + at_hash pairing', () => {
    const idResolved = resolveRunToken(
      SAMPLE_RUN,
      'aaaa2222-2222-4222-8222-222222222222',
      'id_token',
    );
    expect(idResolved).toEqual({
      kind: 'id_token',
      token: 'step2-id-token',
      sourceLabel: 'Token Exchange',
      sourceStepId: 'aaaa2222-2222-4222-8222-222222222222',
      expectedNonce: 'auth-nonce-1',
      accessTokenForAtHash: 'step2-access-token',
    });
  });

  it('falls back to run.context when selected step did not emit the requested token', () => {
    // Step 3 only emitted accessToken; id_token and refresh_token fall back to Run context
    const all = resolveAllRunTokens(SAMPLE_RUN, 'aaaa3333-3333-4333-8333-333333333333');
    expect(all.access_token.token).toBe('step3-access-token');
    expect(all.access_token.sourceLabel).toBe('Refresh Token Grant');

    expect(all.id_token.token).toBe('ctx-id-token');
    expect(all.id_token.sourceLabel).toBe('Run context');
    expect(all.id_token.expectedNonce).toBe('ctx-nonce');
    expect(all.id_token.accessTokenForAtHash).toBe('ctx-access-token');

    expect(all.refresh_token.token).toBe('ctx-refresh-token');
    expect(all.refresh_token.sourceLabel).toBe('Run context');
  });
});
