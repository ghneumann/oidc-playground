import { createHash } from 'node:crypto';
import { jwksDocumentSchema, oidcDiscoveryDocumentSchema } from '@oidc-playground/shared';
import { createLocalJWKSet, decodeProtectedHeader, jwtVerify } from 'jose';
import { afterEach, describe, expect, it } from 'vitest';
import { startMockOidcServer } from './server.js';
import type { MockOidcServer } from './types.js';

function createS256Challenge(verifier: string): string {
  return createHash('sha256').update(verifier, 'ascii').digest('base64url');
}

function computeExpectedAtHash(accessToken: string): string {
  const digest = createHash('sha256').update(accessToken, 'ascii').digest();
  return digest.subarray(0, 16).toString('base64url');
}

function encodeRfc6749BasicHeader(clientId: string, clientSecret: string): string {
  const encoded = `${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`;
  return `Basic ${Buffer.from(encoded, 'utf8').toString('base64')}`;
}

async function authorizeAndGetCode(
  issuerUrl: string,
  params: Record<string, string>,
): Promise<{ location: string; code: string; state: string | null }> {
  const url = new URL(`${issuerUrl}/authorize`);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  const response = await fetch(url, { redirect: 'manual' });
  expect(response.status).toBe(302);
  const location = response.headers.get('location');
  expect(location).toBeTruthy();
  const redirectUrl = new URL(location as string);
  const code = redirectUrl.searchParams.get('code');
  expect(code).toBeTruthy();
  return {
    location: location as string,
    code: code as string,
    state: redirectUrl.searchParams.get('state'),
  };
}

describe('mock-oidc-server', () => {
  const activeServers: MockOidcServer[] = [];

  async function launchServer(
    options?: Parameters<typeof startMockOidcServer>[0],
  ): Promise<MockOidcServer> {
    const server = await startMockOidcServer(options);
    activeServers.push(server);
    return server;
  }

  afterEach(async () => {
    while (activeServers.length > 0) {
      const server = activeServers.pop();
      if (server) {
        await server.close();
      }
    }
  });

  it('serves OIDC discovery metadata and RS256 JWKS', async () => {
    const server = await launchServer();

    const discoveryRes = await fetch(`${server.issuerUrl}/.well-known/openid-configuration`);
    expect(discoveryRes.status).toBe(200);
    const discoveryJson = oidcDiscoveryDocumentSchema.parse(await discoveryRes.json());
    expect(discoveryJson.issuer).toBe(server.issuerUrl);
    expect(discoveryJson.authorization_endpoint).toBe(`${server.issuerUrl}/authorize`);
    expect(discoveryJson.token_endpoint).toBe(`${server.issuerUrl}/token`);
    expect(discoveryJson.userinfo_endpoint).toBe(`${server.issuerUrl}/userinfo`);
    expect(discoveryJson.jwks_uri).toBe(`${server.issuerUrl}/jwks`);
    expect(discoveryJson.id_token_signing_alg_values_supported).toEqual(['RS256']);
    expect(discoveryJson.code_challenge_methods_supported).toEqual(['S256', 'plain']);

    const jwksRes = await fetch(`${server.issuerUrl}/jwks`);
    expect(jwksRes.status).toBe(200);
    const jwksJson = jwksDocumentSchema.parse(await jwksRes.json());
    expect(jwksJson.keys).toHaveLength(1);
    expect(jwksJson.keys[0]?.kty).toBe('RSA');
    expect(jwksJson.keys[0]?.alg).toBe('RS256');
    expect(jwksJson.keys[0]?.use).toBe('sig');
    expect(jwksJson.keys[0]?.kid).toBeTruthy();
  });

  it('completes Authorization Code + PKCE (S256) flow and validates id_token with nonce & at_hash', async () => {
    const server = await launchServer();
    const redirectUri = 'http://127.0.0.1:4815/callback';
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk-verifier';
    const challenge = createS256Challenge(verifier);
    const state = 'state-xyz-123';
    const nonce = 'nonce-abc-789';

    const authResult = await authorizeAndGetCode(server.issuerUrl, {
      response_type: 'code',
      client_id: 'playground-public',
      redirect_uri: redirectUri,
      scope: 'openid profile email',
      state,
      nonce,
      code_challenge: challenge,
      code_challenge_method: 'S256',
    });

    expect(authResult.state).toBe(state);

    const tokenRes = await fetch(`${server.issuerUrl}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: authResult.code,
        redirect_uri: redirectUri,
        client_id: 'playground-public',
        code_verifier: verifier,
      }),
    });

    expect(tokenRes.status).toBe(200);
    const tokens = (await tokenRes.json()) as {
      access_token: string;
      id_token: string;
      refresh_token: string;
      token_type: string;
      expires_in: number;
      scope: string;
    };

    expect(tokens.token_type).toBe('Bearer');
    expect(tokens.expires_in).toBe(3600);
    expect(tokens.scope).toBe('openid profile email');
    expect(tokens.refresh_token).toBeTruthy();

    const jwksRes = await fetch(`${server.issuerUrl}/jwks`);
    const jwks = jwksDocumentSchema.parse(await jwksRes.json());
    const keySet = createLocalJWKSet(jwks);

    const verifiedAccess = await jwtVerify(tokens.access_token, keySet, {
      issuer: server.issuerUrl,
      audience: 'playground-public',
    });
    expect(verifiedAccess.payload.sub).toBe('mock-user-1');
    expect(verifiedAccess.payload.token_use).toBe('access');

    const verifiedId = await jwtVerify(tokens.id_token, keySet, {
      issuer: server.issuerUrl,
      audience: 'playground-public',
    });
    expect(verifiedId.payload.sub).toBe('mock-user-1');
    expect(verifiedId.payload.azp).toBe('playground-public');
    expect(verifiedId.payload.nonce).toBe(nonce);
    expect(verifiedId.payload.at_hash).toBe(computeExpectedAtHash(tokens.access_token));
    expect(verifiedId.payload.email).toBe('mock.user@example.test');
  });

  it('supports plain PKCE code_challenge_method', async () => {
    const server = await launchServer();
    const redirectUri = 'http://127.0.0.1:4815/callback';
    const verifier = 'plain-verifier-value-at-least-43-characters-long';

    const authResult = await authorizeAndGetCode(server.issuerUrl, {
      response_type: 'code',
      client_id: 'plain-client',
      redirect_uri: redirectUri,
      scope: 'openid',
      code_challenge: verifier,
      code_challenge_method: 'plain',
    });

    const tokenRes = await fetch(`${server.issuerUrl}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: authResult.code,
        redirect_uri: redirectUri,
        client_id: 'plain-client',
        code_verifier: verifier,
      }),
    });

    expect(tokenRes.status).toBe(200);
  });

  it('renders interactive HTML Approve/Deny page with escaped params when autoApprove is false', async () => {
    const server = await launchServer({ autoApprove: false });
    const redirectUri = 'http://127.0.0.1:4815/callback';
    const xssPayload = '<script>alert("xss")</script>';

    const getRes = await fetch(
      `${server.issuerUrl}/authorize?${new URLSearchParams({
        response_type: 'code',
        client_id: `client-${xssPayload}`,
        redirect_uri: redirectUri,
        scope: 'openid email',
        state: xssPayload,
      })}`,
    );

    expect(getRes.status).toBe(200);
    const html = await getRes.text();
    expect(html).toContain('Approve');
    expect(html).toContain('Deny');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');

    const reqIdMatch = /name="request_id"\s+value="([^"]+)"/.exec(html);
    expect(reqIdMatch?.[1]).toBeTruthy();
    const requestId = reqIdMatch?.[1] as string;

    // Approve submits and redirects with code + state
    const approveRes = await fetch(`${server.issuerUrl}/authorize`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        request_id: requestId,
        decision: 'approve',
      }),
    });
    expect(approveRes.status).toBe(302);
    const approveLocation = new URL(approveRes.headers.get('location') as string);
    expect(approveLocation.searchParams.get('code')).toBeTruthy();
    expect(approveLocation.searchParams.get('state')).toBe(xssPayload);

    // Second request denied returns access_denied
    const secondGet = await fetch(
      `${server.issuerUrl}/authorize?${new URLSearchParams({
        response_type: 'code',
        client_id: 'manual-client',
        redirect_uri: redirectUri,
        scope: 'openid',
        state: 'deny-state',
      })}`,
    );
    const secondHtml = await secondGet.text();
    const secondReqId = /name="request_id"\s+value="([^"]+)"/.exec(secondHtml)?.[1] as string;

    const denyRes = await fetch(`${server.issuerUrl}/authorize`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        request_id: secondReqId,
        decision: 'deny',
      }),
    });
    expect(denyRes.status).toBe(302);
    const denyLocation = new URL(denyRes.headers.get('location') as string);
    expect(denyLocation.searchParams.get('error')).toBe('access_denied');
    expect(denyLocation.searchParams.get('state')).toBe('deny-state');
  });

  it('rejects invalid code, replayed code, wrong verifier, missing verifier, and client mismatch', async () => {
    const server = await launchServer();
    const redirectUri = 'http://127.0.0.1:4815/callback';
    const verifier = 'correct-verifier-value-with-sufficient-entropy-12345';
    const challenge = createS256Challenge(verifier);

    // 1. Invalid code
    const invalidCodeRes = await fetch(`${server.issuerUrl}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: 'non-existent-code',
        redirect_uri: redirectUri,
        client_id: 'c1',
      }),
    });
    expect(invalidCodeRes.status).toBe(400);
    expect(((await invalidCodeRes.json()) as { error: string }).error).toBe('invalid_grant');

    // Mint a real PKCE-protected code
    const { code } = await authorizeAndGetCode(server.issuerUrl, {
      response_type: 'code',
      client_id: 'c1',
      redirect_uri: redirectUri,
      code_challenge: challenge,
      code_challenge_method: 'S256',
    });

    // 2. Missing verifier
    const missingVerifierRes = await fetch(`${server.issuerUrl}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: 'c1',
      }),
    });
    expect(missingVerifierRes.status).toBe(400);
    expect(((await missingVerifierRes.json()) as { error: string }).error).toBe('invalid_grant');

    // 3. Wrong verifier
    const wrongVerifierRes = await fetch(`${server.issuerUrl}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: 'c1',
        code_verifier: 'wrong-verifier-value-with-sufficient-entropy-99999',
      }),
    });
    expect(wrongVerifierRes.status).toBe(400);
    expect(((await wrongVerifierRes.json()) as { error: string }).error).toBe('invalid_grant');

    // 4. Mismatched client_id
    const wrongClientRes = await fetch(`${server.issuerUrl}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: 'other-client',
        code_verifier: verifier,
      }),
    });
    expect(wrongClientRes.status).toBe(400);
    expect(((await wrongClientRes.json()) as { error: string }).error).toBe('invalid_grant');

    // 5. Valid exchange succeeds
    const validRes = await fetch(`${server.issuerUrl}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: 'c1',
        code_verifier: verifier,
      }),
    });
    expect(validRes.status).toBe(200);

    // 6. Replaying the same code fails (single-use)
    const replayRes = await fetch(`${server.issuerUrl}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: 'c1',
        code_verifier: verifier,
      }),
    });
    expect(replayRes.status).toBe(400);
    expect(((await replayRes.json()) as { error: string }).error).toBe('invalid_grant');
  });

  it('enforces client authentication methods: none, client_secret_basic (RFC 6749 §2.3.1), and client_secret_post', async () => {
    const redirectUri = 'http://127.0.0.1:4815/callback';
    const basicClientId = 'basic+client@example';
    const basicClientSecret = 'sec:ret/+=&123';

    const server = await launchServer({
      clients: [
        {
          clientId: 'public-client',
          tokenAuthMethods: ['none'],
          redirectUris: [redirectUri],
        },
        {
          clientId: basicClientId,
          clientSecret: basicClientSecret,
          tokenAuthMethods: ['client_secret_basic'],
          redirectUris: [redirectUri],
        },
        {
          clientId: 'post-client',
          clientSecret: 'post-secret-xyz',
          tokenAuthMethods: ['client_secret_post'],
          redirectUris: [redirectUri],
        },
      ],
    });

    // Public client (`none`)
    const pubAuth = await authorizeAndGetCode(server.issuerUrl, {
      response_type: 'code',
      client_id: 'public-client',
      redirect_uri: redirectUri,
    });
    const pubToken = await fetch(`${server.issuerUrl}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: pubAuth.code,
        redirect_uri: redirectUri,
        client_id: 'public-client',
      }),
    });
    expect(pubToken.status).toBe(200);

    // Basic auth client with wrong secret -> 401 invalid_client
    const basicAuth = await authorizeAndGetCode(server.issuerUrl, {
      response_type: 'code',
      client_id: basicClientId,
      redirect_uri: redirectUri,
    });
    const basicWrongRes = await fetch(`${server.issuerUrl}/token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: encodeRfc6749BasicHeader(basicClientId, 'wrong-secret'),
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: basicAuth.code,
        redirect_uri: redirectUri,
      }),
    });
    expect(basicWrongRes.status).toBe(401);
    expect(((await basicWrongRes.json()) as { error: string }).error).toBe('invalid_client');

    // Basic auth client with valid RFC 6749 §2.3.1 encoded credentials -> 200
    const basicOkRes = await fetch(`${server.issuerUrl}/token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: encodeRfc6749BasicHeader(basicClientId, basicClientSecret),
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: basicAuth.code,
        redirect_uri: redirectUri,
      }),
    });
    expect(basicOkRes.status).toBe(200);

    // Post auth client with valid secret -> 200
    const postAuth = await authorizeAndGetCode(server.issuerUrl, {
      response_type: 'code',
      client_id: 'post-client',
      redirect_uri: redirectUri,
    });
    const postWrongRes = await fetch(`${server.issuerUrl}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: postAuth.code,
        redirect_uri: redirectUri,
        client_id: 'post-client',
        client_secret: 'wrong',
      }),
    });
    expect(postWrongRes.status).toBe(400);
    expect(((await postWrongRes.json()) as { error: string }).error).toBe('invalid_client');

    const postOkRes = await fetch(`${server.issuerUrl}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: postAuth.code,
        redirect_uri: redirectUri,
        client_id: 'post-client',
        client_secret: 'post-secret-xyz',
      }),
    });
    expect(postOkRes.status).toBe(200);
  });

  it('serves GET and POST /userinfo for valid access_token and returns 401 on invalid/missing tokens', async () => {
    const server = await launchServer({
      user: {
        sub: 'alice-42',
        name: 'Alice Example',
        email: 'alice@example.test',
        email_verified: true,
      },
    });
    const redirectUri = 'http://127.0.0.1:4815/callback';

    const { code } = await authorizeAndGetCode(server.issuerUrl, {
      response_type: 'code',
      client_id: 'ui-client',
      redirect_uri: redirectUri,
      scope: 'openid profile email',
    });

    const tokenRes = await fetch(`${server.issuerUrl}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: 'ui-client',
      }),
    });
    const tokens = (await tokenRes.json()) as { access_token: string; id_token: string };

    // GET /userinfo -> 200
    const getInfoRes = await fetch(`${server.issuerUrl}/userinfo`, {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    expect(getInfoRes.status).toBe(200);
    const userInfo = (await getInfoRes.json()) as Record<string, unknown>;
    expect(userInfo.sub).toBe('alice-42');
    expect(userInfo.name).toBe('Alice Example');
    expect(userInfo.email).toBe('alice@example.test');

    // POST /userinfo -> 200
    const postInfoRes = await fetch(`${server.issuerUrl}/userinfo`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    expect(postInfoRes.status).toBe(200);
    expect(((await postInfoRes.json()) as { sub: string }).sub).toBe('alice-42');

    // Missing token -> 401
    const missingRes = await fetch(`${server.issuerUrl}/userinfo`);
    expect(missingRes.status).toBe(401);

    // Invalid token -> 401
    const invalidRes = await fetch(`${server.issuerUrl}/userinfo`, {
      headers: { Authorization: 'Bearer not-a-valid-jwt' },
    });
    expect(invalidRes.status).toBe(401);

    // Passing id_token instead of access_token -> 401
    const idTokenRes = await fetch(`${server.issuerUrl}/userinfo`, {
      headers: { Authorization: `Bearer ${tokens.id_token}` },
    });
    expect(idTokenRes.status).toBe(401);
  });

  it('rotates refresh_token on refresh grant and rejects reuse of old refresh tokens', async () => {
    const server = await launchServer();
    const redirectUri = 'http://127.0.0.1:4815/callback';

    const { code } = await authorizeAndGetCode(server.issuerUrl, {
      response_type: 'code',
      client_id: 'refresh-client',
      redirect_uri: redirectUri,
      scope: 'openid profile email offline_access',
    });

    const tokenRes = await fetch(`${server.issuerUrl}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: 'refresh-client',
      }),
    });
    const initialTokens = (await tokenRes.json()) as {
      access_token: string;
      refresh_token: string;
    };

    // First refresh succeeds and rotates refresh_token
    const refreshRes = await fetch(`${server.issuerUrl}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: initialTokens.refresh_token,
        client_id: 'refresh-client',
      }),
    });
    expect(refreshRes.status).toBe(200);
    const rotatedTokens = (await refreshRes.json()) as {
      access_token: string;
      id_token: string;
      refresh_token: string;
    };
    expect(rotatedTokens.refresh_token).toBeTruthy();
    expect(rotatedTokens.refresh_token).not.toBe(initialTokens.refresh_token);
    expect(rotatedTokens.id_token).toBeTruthy();

    // Reusing the old refresh_token is rejected and revokes the token family
    const reuseRes = await fetch(`${server.issuerUrl}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: initialTokens.refresh_token,
        client_id: 'refresh-client',
      }),
    });
    expect(reuseRes.status).toBe(400);
    expect(((await reuseRes.json()) as { error: string }).error).toBe('invalid_grant');

    // Rotated token from the compromised family is now also revoked
    const revokedFamilyRes = await fetch(`${server.issuerUrl}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: rotatedTokens.refresh_token,
        client_id: 'refresh-client',
      }),
    });
    expect(revokedFamilyRes.status).toBe(400);
    expect(((await revokedFamilyRes.json()) as { error: string }).error).toBe('invalid_grant');
  });

  it('rotates RS256 signing keys via rotateKeys() and updates JWKS kid', async () => {
    const server = await launchServer();
    const redirectUri = 'http://127.0.0.1:4815/callback';

    const jwksBefore = jwksDocumentSchema.parse(
      await (await fetch(`${server.issuerUrl}/jwks`)).json(),
    );
    const oldKid = jwksBefore.keys[0]?.kid;
    expect(oldKid).toBeTruthy();

    const rotated = await server.rotateKeys();
    expect(rotated.previousKid).toBe(oldKid);
    expect(rotated.kid).not.toBe(oldKid);

    const jwksAfter = jwksDocumentSchema.parse(
      await (await fetch(`${server.issuerUrl}/jwks`)).json(),
    );
    expect(jwksAfter.keys).toHaveLength(1);
    expect(jwksAfter.keys[0]?.kid).toBe(rotated.kid);

    const { code } = await authorizeAndGetCode(server.issuerUrl, {
      response_type: 'code',
      client_id: 'kid-client',
      redirect_uri: redirectUri,
      scope: 'openid',
    });

    const tokenRes = await fetch(`${server.issuerUrl}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: 'kid-client',
      }),
    });
    const tokens = (await tokenRes.json()) as { id_token: string };
    const header = decodeProtectedHeader(tokens.id_token);
    expect(header.kid).toBe(rotated.kid);

    // Fails against stale cached JWKS (kid miss), succeeds against fresh JWKS
    const staleSet = createLocalJWKSet(jwksBefore);
    await expect(
      jwtVerify(tokens.id_token, staleSet, { issuer: server.issuerUrl }),
    ).rejects.toThrow();

    const freshSet = createLocalJWKSet(jwksAfter);
    const verified = await jwtVerify(tokens.id_token, freshSet, { issuer: server.issuerUrl });
    expect(verified.payload.sub).toBe('mock-user-1');
  });

  it('handles authorize validation errors and dual token auth rejection safely', async () => {
    const server = await launchServer();
    const redirectUri = 'http://127.0.0.1:4815/callback';

    // Invalid redirect_uri -> 400 HTML page without redirect
    const badRedirectRes = await fetch(
      `${server.issuerUrl}/authorize?${new URLSearchParams({
        response_type: 'code',
        client_id: 'c1',
        redirect_uri: 'javascript:alert(1)',
      })}`,
      { redirect: 'manual' },
    );
    expect(badRedirectRes.status).toBe(400);
    expect(badRedirectRes.headers.get('location')).toBeNull();

    // Unsupported response_type -> 302 redirect with error & preserved state
    const badRespTypeRes = await fetch(
      `${server.issuerUrl}/authorize?${new URLSearchParams({
        response_type: 'token',
        client_id: 'c1',
        redirect_uri: redirectUri,
        state: 'keep-this-state',
      })}`,
      { redirect: 'manual' },
    );
    expect(badRespTypeRes.status).toBe(302);
    const errLoc = new URL(badRespTypeRes.headers.get('location') as string);
    expect(errLoc.searchParams.get('error')).toBe('unsupported_response_type');
    expect(errLoc.searchParams.get('state')).toBe('keep-this-state');

    // Dual client auth (Basic header + client_secret in body) -> 400 invalid_request
    const { code } = await authorizeAndGetCode(server.issuerUrl, {
      response_type: 'code',
      client_id: 'dual-client',
      redirect_uri: redirectUri,
    });
    const dualAuthRes = await fetch(`${server.issuerUrl}/token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: encodeRfc6749BasicHeader('dual-client', 'secret-a'),
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: 'dual-client',
        client_secret: 'secret-a',
      }),
    });
    expect(dualAuthRes.status).toBe(400);
    expect(((await dualAuthRes.json()) as { error: string }).error).toBe('invalid_request');
  });
});
