import { authorizeStepConfigSchema } from '@oidc-playground/shared';
import { describe, expect, it } from 'vitest';
import { buildAuthorizeRequest, evaluateAuthorizeCallback } from './authorize.js';
import { computeCodeChallenge, isValidCodeVerifier } from './pkce.js';

describe('authorize', () => {
  it('builds an S256 PKCE authorization URL with generated verifier, state, and nonce', () => {
    const config = authorizeStepConfigSchema.parse({});
    const req = buildAuthorizeRequest({
      authorizationEndpoint: 'https://idp.example.com/oauth2/authorize?tenant=dev',
      clientId: 'demo-client',
      redirectUri: 'http://127.0.0.1:4815/callback',
      defaultScopes: 'openid profile email',
      config,
    });

    const parsed = new URL(req.authorizeUrl);
    expect(parsed.origin + parsed.pathname).toBe('https://idp.example.com/oauth2/authorize');
    expect(parsed.searchParams.get('tenant')).toBe('dev');
    expect(parsed.searchParams.get('response_type')).toBe('code');
    expect(parsed.searchParams.get('client_id')).toBe('demo-client');
    expect(parsed.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:4815/callback');
    expect(parsed.searchParams.get('scope')).toBe('openid profile email');
    expect(parsed.searchParams.get('state')).toBe(req.state);
    expect(parsed.searchParams.get('nonce')).toBe(req.nonce);
    expect(parsed.searchParams.get('code_challenge_method')).toBe('S256');
    expect(req.codeVerifier).toBeDefined();
    expect(isValidCodeVerifier(req.codeVerifier ?? '')).toBe(true);
    expect(parsed.searchParams.get('code_challenge')).toBe(
      computeCodeChallenge(req.codeVerifier ?? '', 'S256'),
    );
  });

  it('supports plain and off PKCE modes, OIDC params, extraAuthParams, and literal overrides', () => {
    const plainConfig = authorizeStepConfigSchema.parse({
      scopes: 'openid offline_access',
      pkceMode: 'plain',
      codeVerifierOverride: 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk',
      stateOverride: 'fixed-state-123',
      nonceOverride: 'fixed-nonce-456',
      prompt: 'consent',
      acrValues: 'urn:mace:incommon:iap:silver',
      loginHint: 'alice@example.com',
      audience: 'https://api.example.com',
      extraAuthParams: {
        resource: 'https://api.example.com/v1',
        max_age: '300',
      },
    });

    const plainReq = buildAuthorizeRequest({
      authorizationEndpoint: 'https://idp.example.com/authorize',
      clientId: 'client-1',
      redirectUri: 'http://127.0.0.1:4815/callback',
      defaultScopes: 'openid',
      config: plainConfig,
    });

    expect(plainReq.state).toBe('fixed-state-123');
    expect(plainReq.nonce).toBe('fixed-nonce-456');
    expect(plainReq.codeVerifier).toBe('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk');
    expect(plainReq.codeChallenge).toBe('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk');
    expect(plainReq.params).toMatchObject({
      scope: 'openid offline_access',
      state: 'fixed-state-123',
      nonce: 'fixed-nonce-456',
      code_challenge: 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk',
      code_challenge_method: 'plain',
      prompt: 'consent',
      acr_values: 'urn:mace:incommon:iap:silver',
      login_hint: 'alice@example.com',
      audience: 'https://api.example.com',
      resource: 'https://api.example.com/v1',
      max_age: '300',
    });

    const offConfig = authorizeStepConfigSchema.parse({
      pkceMode: 'off',
    });
    const offReq = buildAuthorizeRequest({
      authorizationEndpoint: 'https://idp.example.com/authorize',
      clientId: 'client-1',
      redirectUri: 'http://127.0.0.1:4815/callback',
      config: offConfig,
    });
    expect(offReq.codeVerifier).toBeUndefined();
    expect(offReq.codeChallenge).toBeUndefined();
    expect(offReq.params.code_challenge).toBeUndefined();
    expect(offReq.params.code_challenge_method).toBeUndefined();
  });

  it('evaluates callback success, state mismatch, and OAuth error while preserving outputs', () => {
    const req = buildAuthorizeRequest({
      authorizationEndpoint: 'https://idp.example.com/authorize',
      clientId: 'client-1',
      redirectUri: 'http://127.0.0.1:4815/callback',
      config: authorizeStepConfigSchema.parse({
        stateOverride: 'expected-state',
        nonceOverride: 'expected-nonce',
      }),
    });

    const okEval = evaluateAuthorizeCallback(req, {
      url: 'http://127.0.0.1:4815/callback?code=auth-code-1&state=expected-state&iss=https://idp.example.com',
      params: { code: 'auth-code-1', state: 'expected-state', iss: 'https://idp.example.com' },
      receivedAt: new Date().toISOString(),
    });
    expect(okEval.status).toBe('succeeded');
    expect(okEval.errorMessage).toBeNull();
    expect(okEval.outputs.stateMatched).toBe(true);
    expect(okEval.outputs.code).toBe('auth-code-1');
    expect(okEval.outputs.nonce).toBe('expected-nonce');
    expect(okEval.outputs.callbackParams?.iss).toBe('https://idp.example.com');

    const mismatchEval = evaluateAuthorizeCallback(req, {
      url: 'http://127.0.0.1:4815/callback?code=auth-code-2&state=tampered-state',
      params: { code: 'auth-code-2', state: 'tampered-state' },
      receivedAt: new Date().toISOString(),
    });
    expect(mismatchEval.status).toBe('failed');
    expect(mismatchEval.outputs.stateMatched).toBe(false);
    expect(mismatchEval.outputs.code).toBe('auth-code-2');
    expect(mismatchEval.errorMessage).toContain('state mismatch');

    const oauthErrEval = evaluateAuthorizeCallback(req, {
      url: 'http://127.0.0.1:4815/callback?error=access_denied&error_description=User+cancelled&state=expected-state',
      params: {
        error: 'access_denied',
        error_description: 'User cancelled',
        state: 'expected-state',
      },
      receivedAt: new Date().toISOString(),
    });
    expect(oauthErrEval.status).toBe('failed');
    expect(oauthErrEval.outputs.stateMatched).toBe(true);
    expect(oauthErrEval.outputs.oauthError).toBe('access_denied');
    expect(oauthErrEval.outputs.oauthErrorDescription).toBe('User cancelled');
    expect(oauthErrEval.errorMessage).toContain('access_denied');
  });
});
