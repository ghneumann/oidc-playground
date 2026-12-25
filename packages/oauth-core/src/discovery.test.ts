import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DiscoveryError,
  buildDiscoveryUrl,
  fetchDiscoveryDocument,
  fetchJwksDocument,
  getRequiredEndpoint,
  resolveEndpoints,
} from './discovery.js';

describe('discovery', () => {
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

  async function startServer(handler: http.RequestListener): Promise<string> {
    const server = http.createServer(handler);
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    return `http://127.0.0.1:${addr.port}`;
  }

  it('builds discovery URLs cleanly across trailing slash and issuer path variants', () => {
    expect(buildDiscoveryUrl('https://idp.example.com')).toBe(
      'https://idp.example.com/.well-known/openid-configuration',
    );
    expect(buildDiscoveryUrl('https://idp.example.com/')).toBe(
      'https://idp.example.com/.well-known/openid-configuration',
    );
    expect(buildDiscoveryUrl('https://idp.example.com///')).toBe(
      'https://idp.example.com/.well-known/openid-configuration',
    );
    expect(buildDiscoveryUrl('https://idp.example.com/realms/demo')).toBe(
      'https://idp.example.com/realms/demo/.well-known/openid-configuration',
    );
    expect(buildDiscoveryUrl('https://idp.example.com/realms/demo/')).toBe(
      'https://idp.example.com/realms/demo/.well-known/openid-configuration',
    );
    expect(buildDiscoveryUrl('https://idp.example.com/.well-known/openid-configuration')).toBe(
      'https://idp.example.com/.well-known/openid-configuration',
    );

    expect(() => buildDiscoveryUrl('not-a-url')).toThrow(DiscoveryError);
    expect(() => buildDiscoveryUrl('ftp://idp.example.com')).toThrow(DiscoveryError);
  });

  it('fetches discovery metadata and JWKS documents', async () => {
    let baseUrl = '';
    baseUrl = await startServer((req, res) => {
      if (req.url === '/tenant/.well-known/openid-configuration') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            issuer: `${baseUrl}/tenant`,
            authorization_endpoint: `${baseUrl}/tenant/authorize`,
            token_endpoint: `${baseUrl}/tenant/token`,
            userinfo_endpoint: `${baseUrl}/tenant/userinfo`,
            jwks_uri: `${baseUrl}/tenant/jwks`,
            response_types_supported: ['code'],
          }),
        );
        return;
      }
      if (req.url === '/tenant/jwks') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            keys: [{ kty: 'RSA', kid: 'k1', use: 'sig', alg: 'RS256', n: 'abc', e: 'AQAB' }],
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end('not found');
    });

    const discovery = await fetchDiscoveryDocument(`${baseUrl}/tenant/`);
    expect(discovery.discoveryUrl).toBe(`${baseUrl}/tenant/.well-known/openid-configuration`);
    expect(discovery.document.issuer).toBe(`${baseUrl}/tenant`);
    expect(discovery.document.token_endpoint).toBe(`${baseUrl}/tenant/token`);
    expect(discovery.trace.responseStatus).toBe(200);

    const jwks = await fetchJwksDocument(discovery.document.jwks_uri ?? '');
    expect(jwks.document.keys).toHaveLength(1);
    expect(jwks.document.keys[0]?.kid).toBe('k1');
    expect(jwks.trace.responseStatus).toBe(200);
  });

  it('returns typed DiscoveryError for HTTP errors, invalid JSON, and schema failures', async () => {
    const baseUrl = await startServer((req, res) => {
      if (req.url === '/missing/.well-known/openid-configuration') {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not Found');
        return;
      }
      if (req.url === '/bad-json/.well-known/openid-configuration') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end('<html>oops</html>');
        return;
      }
      if (req.url === '/bad-jwks') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ notKeys: [] }));
        return;
      }
      res.writeHead(500);
      res.end('err');
    });

    await expect(fetchDiscoveryDocument(`${baseUrl}/missing`)).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof DiscoveryError && err.code === 'HTTP_ERROR' && err.status === 404,
    );

    await expect(fetchDiscoveryDocument(`${baseUrl}/bad-json`)).rejects.toSatisfy(
      (err: unknown) => err instanceof DiscoveryError && err.code === 'INVALID_JSON',
    );

    await expect(fetchJwksDocument(`${baseUrl}/bad-jwks`)).rejects.toSatisfy(
      (err: unknown) => err instanceof DiscoveryError && err.code === 'INVALID_SCHEMA',
    );
  });

  it('merges discovery endpoints with overrides and tags discovered, overridden, and missing', () => {
    const endpoints = resolveEndpoints(
      {
        issuer: 'https://idp.example.com',
        authorization_endpoint: 'https://idp.example.com/authorize',
        token_endpoint: 'https://idp.example.com/token',
        userinfo_endpoint: '',
        jwks_uri: 'https://idp.example.com/jwks',
      },
      {
        token_endpoint: 'https://override.example.com/custom-token',
        revocation_endpoint: 'https://override.example.com/revoke',
      },
    );

    expect(endpoints.authorization_endpoint).toEqual({
      url: 'https://idp.example.com/authorize',
      source: 'discovered',
    });
    expect(endpoints.token_endpoint).toEqual({
      url: 'https://override.example.com/custom-token',
      source: 'overridden',
    });
    expect(endpoints.revocation_endpoint).toEqual({
      url: 'https://override.example.com/revoke',
      source: 'overridden',
    });
    expect(endpoints.userinfo_endpoint).toEqual({
      url: null,
      source: 'missing',
    });
    expect(endpoints.introspection_endpoint).toEqual({
      url: null,
      source: 'missing',
    });

    expect(getRequiredEndpoint(endpoints, 'token_endpoint')).toBe(
      'https://override.example.com/custom-token',
    );
    expect(() => getRequiredEndpoint(endpoints, 'userinfo_endpoint')).toThrow(
      /Missing required endpoint "userinfo_endpoint"/,
    );
  });
});
