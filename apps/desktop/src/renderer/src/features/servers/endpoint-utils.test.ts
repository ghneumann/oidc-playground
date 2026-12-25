import { ENDPOINT_KEYS } from '@oidc-playground/shared';
import { describe, expect, it } from 'vitest';
import {
  buildEndpointRows,
  createEmptyEndpointOverrideDraft,
  sanitizeEndpointOverrides,
  toEndpointOverrideDraft,
} from './endpoint-utils.js';

describe('server endpoint utils', () => {
  it('computes discovered, overridden, and missing rows for all 7 endpoints', () => {
    const discovery = {
      issuer: 'http://127.0.0.1:4900',
      authorization_endpoint: 'http://127.0.0.1:4900/authorize',
      token_endpoint: 'http://127.0.0.1:4900/token',
      jwks_uri: 'http://127.0.0.1:4900/.well-known/jwks.json',
    };
    const draft = toEndpointOverrideDraft({
      token_endpoint: 'http://127.0.0.1:4900/custom-token',
    });

    const rows = buildEndpointRows(discovery, draft);
    expect(rows).toHaveLength(ENDPOINT_KEYS.length);

    const authRow = rows.find((r) => r.key === 'authorization_endpoint');
    expect(authRow?.source).toBe('discovered');
    expect(authRow?.effectiveUrl).toBe('http://127.0.0.1:4900/authorize');

    const tokenRow = rows.find((r) => r.key === 'token_endpoint');
    expect(tokenRow?.source).toBe('overridden');
    expect(tokenRow?.effectiveUrl).toBe('http://127.0.0.1:4900/custom-token');
    expect(tokenRow?.discoveredUrl).toBe('http://127.0.0.1:4900/token');

    const introspectRow = rows.find((r) => r.key === 'introspection_endpoint');
    expect(introspectRow?.source).toBe('missing');
    expect(introspectRow?.effectiveUrl).toBeNull();
  });

  it('sanitizes valid override URLs and reports invalid URLs', () => {
    const draft = createEmptyEndpointOverrideDraft();
    draft.token_endpoint = '  https://auth.example.com/oauth/token  ';
    draft.userinfo_endpoint = 'not-a-url';

    const result = sanitizeEndpointOverrides(draft);
    expect(result.overrides).toEqual({
      token_endpoint: 'https://auth.example.com/oauth/token',
    });
    expect(result.errors.userinfo_endpoint).toBeDefined();
    expect(result.errors.token_endpoint).toBeUndefined();
  });
});
