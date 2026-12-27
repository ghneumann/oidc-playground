import { ENDPOINT_KEYS, type Server } from '@oidc-playground/shared';
import { describe, expect, it } from 'vitest';
import {
  type DiscoveryPreviewState,
  applyServerUpdatedEvent,
  buildEndpointRows,
  createEmptyEndpointOverrideDraft,
  deriveDiscoveryUrlPreview,
  getDiscoveryStaleState,
  hasAnyManualOverride,
  hasMatchingDiscoveryPreview,
  isServerEndpointsUnconfigured,
  sanitizeEndpointOverrides,
  shouldResetServerDraft,
  summarizeJwksKeys,
  toEndpointOverrideDraft,
} from './endpoint-utils.js';

const NOW = '2026-12-27T12:00:00.000Z';

const SAMPLE_SERVER: Server = {
  schemaVersion: 1,
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Server One',
  issuerUrl: 'http://127.0.0.1:4900',
  discoveryJson: null,
  discoveryFetchedAt: null,
  endpointsOverride: {},
  jwksJson: null,
  jwksFetchedAt: null,
  allowInsecureTls: false,
  createdAt: NOW,
  updatedAt: NOW,
};

const OTHER_SERVER: Server = {
  ...SAMPLE_SERVER,
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Server Two',
  issuerUrl: 'https://idp.example.com',
};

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

  it('derives the OIDC discovery URL preview for valid issuers and rejects invalid inputs', () => {
    expect(deriveDiscoveryUrlPreview('')).toBeNull();
    expect(deriveDiscoveryUrlPreview('   ')).toBeNull();
    expect(deriveDiscoveryUrlPreview('not-a-url')).toBeNull();
    expect(deriveDiscoveryUrlPreview('ftp://example.com')).toBeNull();

    expect(deriveDiscoveryUrlPreview('http://127.0.0.1:4900')).toBe(
      'http://127.0.0.1:4900/.well-known/openid-configuration',
    );
    expect(deriveDiscoveryUrlPreview('  https://auth.example.com/realms/demo///  ')).toBe(
      'https://auth.example.com/realms/demo/.well-known/openid-configuration',
    );
    expect(
      deriveDiscoveryUrlPreview('https://auth.example.com/.well-known/openid-configuration'),
    ).toBe('https://auth.example.com/.well-known/openid-configuration');
  });

  it('detects unconfigured endpoints and manual overrides accurately', () => {
    expect(isServerEndpointsUnconfigured(null, {})).toBe(true);
    expect(isServerEndpointsUnconfigured(null, { jwks_uri: 'http://127.0.0.1:4900/jwks' })).toBe(
      true,
    );
    expect(
      isServerEndpointsUnconfigured(null, {
        authorization_endpoint: 'http://127.0.0.1:4900/authorize',
      }),
    ).toBe(false);
    expect(
      isServerEndpointsUnconfigured({ token_endpoint: 'http://127.0.0.1:4900/token' }, {}),
    ).toBe(false);

    expect(hasAnyManualOverride(undefined)).toBe(false);
    expect(hasAnyManualOverride({})).toBe(false);
    expect(hasAnyManualOverride({ jwks_uri: 'https://example.com/jwks' })).toBe(true);
  });

  it('guards unsaved edit drafts from resetting on same-server updates', () => {
    expect(shouldResetServerDraft('edit', SAMPLE_SERVER.id, SAMPLE_SERVER.id)).toBe(false);
    expect(shouldResetServerDraft('summary', SAMPLE_SERVER.id, SAMPLE_SERVER.id)).toBe(true);
    expect(shouldResetServerDraft('edit', SAMPLE_SERVER.id, OTHER_SERVER.id)).toBe(true);
    expect(shouldResetServerDraft('edit', SAMPLE_SERVER.id, null)).toBe(true);
    expect(shouldResetServerDraft('edit', null, SAMPLE_SERVER.id)).toBe(true);
  });

  it('evaluates matching discovery preview and stale-cache states', () => {
    const preview: DiscoveryPreviewState = {
      document: { issuer: 'http://127.0.0.1:4900' },
      fetchedAt: NOW,
      discoveryUrl: 'http://127.0.0.1:4900/.well-known/openid-configuration',
      issuerUrl: 'http://127.0.0.1:4900',
    };

    expect(hasMatchingDiscoveryPreview(null, 'http://127.0.0.1:4900')).toBe(false);
    expect(hasMatchingDiscoveryPreview(preview, '  http://127.0.0.1:4900  ')).toBe(true);
    expect(hasMatchingDiscoveryPreview(preview, 'http://127.0.0.1:5000')).toBe(false);

    expect(
      getDiscoveryStaleState({
        isCreateMode: true,
        savedIssuerUrl: null,
        hasSavedDiscovery: false,
        draftIssuerUrl: 'http://127.0.0.1:4900',
        preview,
      }),
    ).toBe('none');

    expect(
      getDiscoveryStaleState({
        isCreateMode: true,
        savedIssuerUrl: null,
        hasSavedDiscovery: false,
        draftIssuerUrl: 'http://127.0.0.1:5000',
        preview,
      }),
    ).toBe('preview_stale');

    expect(
      getDiscoveryStaleState({
        isCreateMode: false,
        savedIssuerUrl: 'http://127.0.0.1:4900',
        hasSavedDiscovery: true,
        draftIssuerUrl: 'http://127.0.0.1:5000',
        preview: null,
      }),
    ).toBe('saved_stale');

    expect(
      getDiscoveryStaleState({
        isCreateMode: false,
        savedIssuerUrl: 'http://127.0.0.1:4900',
        hasSavedDiscovery: false,
        draftIssuerUrl: 'http://127.0.0.1:5000',
        preview: null,
      }),
    ).toBe('none');

    expect(
      getDiscoveryStaleState({
        isCreateMode: false,
        savedIssuerUrl: 'http://127.0.0.1:4900',
        hasSavedDiscovery: true,
        draftIssuerUrl: 'http://127.0.0.1:4900',
        preview: null,
      }),
    ).toBe('none');
  });

  it('summarizes JWKS keys with fallbacks for optional fields', () => {
    expect(summarizeJwksKeys(null)).toEqual([]);
    expect(
      summarizeJwksKeys({
        keys: [{ kty: 'RSA', kid: 'rsa-1', alg: 'RS256', use: 'sig' }, { kty: 'EC' }],
      }),
    ).toEqual([
      { index: 0, kid: 'rsa-1', kty: 'RSA', alg: 'RS256', use: 'sig' },
      { index: 1, kid: null, kty: 'EC', alg: null, use: null },
    ]);
  });

  it('applies server:updated events only when the server exists in state', () => {
    const updatedServer: Server = {
      ...SAMPLE_SERVER,
      jwksJson: { keys: [{ kty: 'RSA', kid: 'rotated-1', alg: 'RS256' }] },
      jwksFetchedAt: NOW,
    };

    const next = applyServerUpdatedEvent([SAMPLE_SERVER, OTHER_SERVER], updatedServer);
    expect(next).toHaveLength(2);
    expect(next[0]?.jwksJson?.keys[0]?.kid).toBe('rotated-1');
    expect(next[1]).toBe(OTHER_SERVER);

    const unknown: Server = {
      ...SAMPLE_SERVER,
      id: '33333333-3333-4333-8333-333333333333',
    };
    const unchanged = applyServerUpdatedEvent([SAMPLE_SERVER, OTHER_SERVER], unknown);
    expect(unchanged).toEqual([SAMPLE_SERVER, OTHER_SERVER]);
  });
});
