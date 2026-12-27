import { ENDPOINT_KEYS, type Server } from '@oidc-playground/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ServerEditor } from './ServerEditor.js';
import { ServerFormView } from './ServerFormView.js';
import { buildEndpointRows, createEmptyEndpointOverrideDraft } from './endpoint-utils.js';

const NOW = '2026-12-27T12:00:00.000Z';

const CONFIGURED_SERVER: Server = {
  schemaVersion: 1,
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Local Mock IdP',
  issuerUrl: 'http://127.0.0.1:4900',
  discoveryJson: {
    issuer: 'http://127.0.0.1:4900',
    authorization_endpoint: 'http://127.0.0.1:4900/authorize',
    token_endpoint: 'http://127.0.0.1:4900/token',
    userinfo_endpoint: 'http://127.0.0.1:4900/userinfo',
    jwks_uri: 'http://127.0.0.1:4900/.well-known/jwks.json',
  },
  discoveryFetchedAt: NOW,
  endpointsOverride: {
    token_endpoint: 'http://127.0.0.1:4900/override-token',
  },
  jwksJson: {
    keys: [{ kty: 'RSA', kid: 'key-1', alg: 'RS256', use: 'sig' }],
  },
  jwksFetchedAt: NOW,
  allowInsecureTls: false,
  createdAt: NOW,
  updatedAt: NOW,
};

const UNCONFIGURED_SERVER: Server = {
  schemaVersion: 1,
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Fresh Server',
  issuerUrl: 'http://127.0.0.1:4999',
  discoveryJson: null,
  discoveryFetchedAt: null,
  endpointsOverride: {},
  jwksJson: null,
  jwksFetchedAt: null,
  allowInsecureTls: false,
  createdAt: NOW,
  updatedAt: NOW,
};

const OVERRIDE_ONLY_SERVER: Server = {
  ...UNCONFIGURED_SERVER,
  id: '33333333-3333-4333-8333-333333333333',
  name: 'Manual Server',
  endpointsOverride: {
    authorization_endpoint: 'http://127.0.0.1:4999/auth',
    token_endpoint: 'http://127.0.0.1:4999/token',
  },
};

describe('ServerEditor views', () => {
  it('renders unified Create form with all 7 endpoints, inline Fetch Discovery, and Create & Discover', () => {
    const html = renderToStaticMarkup(
      <ServerEditor
        server={null}
        onCreated={vi.fn()}
        onUpdated={vi.fn()}
        onDeleted={vi.fn()}
        onCancelCreate={vi.fn()}
      />,
    );

    expect(html).toContain('Server Identity &amp; Connection');
    expect(html).toContain('Endpoints (Discovery &amp; Overrides)');
    expect(html).toContain('Fetch Discovery');
    expect(html).toContain('Create Server');
    expect(html).toContain('Create &amp; Discover');
    expect(html).toContain('Overrides take precedence over discovery and survive re-discovery');
    for (const key of ENDPOINT_KEYS) {
      expect(html).toContain(key);
    }
  });

  it('renders Edit mode with flat 7-endpoint table, live source badges, and Re-fetch Discovery', () => {
    const html = renderToStaticMarkup(
      <ServerEditor
        server={CONFIGURED_SERVER}
        initialMode="edit"
        onCreated={vi.fn()}
        onUpdated={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );

    expect(html).toContain('Editing');
    expect(html).toContain('Re-fetch Discovery');
    expect(html).toContain('Save Changes');
    expect(html).toContain('Discovered');
    expect(html).toContain('Overridden');
    expect(html).toContain('Missing');
    expect(html).toContain('http://127.0.0.1:4900/.well-known/openid-configuration');
    for (const key of ENDPOINT_KEYS) {
      expect(html).toContain(key);
    }
  });

  it('renders stale-cache warning in ServerFormView when Issuer URL diverges from saved discovery', () => {
    const html = renderToStaticMarkup(
      <ServerFormView
        formId="test-form"
        isCreateMode={false}
        serverId={CONFIGURED_SERVER.id}
        name={CONFIGURED_SERVER.name}
        issuerUrl="http://127.0.0.1:5000"
        allowInsecureTls={false}
        derivedDiscoveryUrl="http://127.0.0.1:5000/.well-known/openid-configuration"
        endpointRows={buildEndpointRows(
          CONFIGURED_SERVER.discoveryJson,
          createEmptyEndpointOverrideDraft(),
        )}
        overrideErrors={{}}
        hasActiveDiscovery={true}
        discoveryPreview={null}
        hasMatchingPreview={false}
        staleState="saved_stale"
        saving={false}
        previewingDiscovery={false}
        onNameChange={vi.fn()}
        onIssuerUrlChange={vi.fn()}
        onAllowInsecureTlsChange={vi.fn()}
        onOverrideChange={vi.fn()}
        onClearOverride={vi.fn()}
        onPreviewDiscovery={vi.fn()}
        onSubmit={vi.fn()}
      />,
    );

    expect(html).toContain('Cached discovery no longer matches Issuer URL');
    expect(html).toContain('Re-fetch Discovery');
    expect(html).toContain('clear the stale discovery cache');
  });

  it('renders clean Summary header, auto-managed JWKS, and overridden discovered URL', () => {
    const html = renderToStaticMarkup(
      <ServerEditor
        server={CONFIGURED_SERVER}
        onCreated={vi.fn()}
        onUpdated={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );

    expect(html).toContain('Edit');
    expect(html).toContain('Server actions');
    expect(html).not.toContain('Fetch Discovery');
    expect(html).not.toContain('Fetch JWKS');
    expect(html).not.toContain('Endpoints not configured yet');
    expect(html).toContain('1 key cached · auto-managed');
    expect(html).toContain('http://127.0.0.1:4900/override-token');
    expect(html).toContain('Discovered:');
    expect(html).toContain('http://127.0.0.1:4900/token');
  });

  it('renders unconfigured-endpoints setup banner when discovery and core overrides are missing', () => {
    const html = renderToStaticMarkup(
      <ServerEditor
        server={UNCONFIGURED_SERVER}
        onCreated={vi.fn()}
        onUpdated={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );

    expect(html).toContain('Endpoints not configured yet');
    expect(html).toContain('Fetch Discovery');
    expect(html).toContain('Configure Manually');
    expect(html).toContain('Not fetched');
    expect(html).toContain('No jwks_uri configured');
  });

  it('renders Manual overrides status without unconfigured banner when overrides exist', () => {
    const html = renderToStaticMarkup(
      <ServerEditor
        server={OVERRIDE_ONLY_SERVER}
        onCreated={vi.fn()}
        onUpdated={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );

    expect(html).not.toContain('Endpoints not configured yet');
    expect(html).toContain('Manual overrides');
  });

  it('renders contextual Refresh Discovery inside Discovery JSON tab', () => {
    const html = renderToStaticMarkup(
      <ServerEditor
        server={CONFIGURED_SERVER}
        initialTab="discovery"
        onCreated={vi.fn()}
        onUpdated={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );

    expect(html).toContain('Refresh Discovery');
    expect(html).toContain('http://127.0.0.1:4900/.well-known/openid-configuration');
    expect(html).toContain('Last fetched');
  });

  it('renders JWKS tab with key summary when cached and disabled fetch hint when jwks_uri is missing', () => {
    const withJwksHtml = renderToStaticMarkup(
      <ServerEditor
        server={CONFIGURED_SERVER}
        initialTab="jwks"
        onCreated={vi.fn()}
        onUpdated={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );
    expect(withJwksHtml).toContain('Auto-managed on JWT check &amp; key rotation');
    expect(withJwksHtml).toContain('Last fetched');
    expect(withJwksHtml).toContain('http://127.0.0.1:4900/.well-known/jwks.json');
    expect(withJwksHtml).toContain('Cached Keys (1)');
    expect(withJwksHtml).toContain('key-1');
    expect(withJwksHtml).toContain('RS256');
    expect(withJwksHtml).toContain('sig');
    expect(withJwksHtml).toContain('Refresh JWKS');

    const missingJwksHtml = renderToStaticMarkup(
      <ServerEditor
        server={UNCONFIGURED_SERVER}
        initialTab="jwks"
        onCreated={vi.fn()}
        onUpdated={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );
    expect(missingJwksHtml).toContain('No jwks_uri configured');
    expect(missingJwksHtml).toContain('Fetch JWKS');
    expect(missingJwksHtml).toContain('disabled=""');
    expect(missingJwksHtml).toContain('override to enable JWKS fetching');
  });
});
