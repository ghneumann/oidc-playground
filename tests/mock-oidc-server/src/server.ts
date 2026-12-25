import { randomUUID } from 'node:crypto';
import { type IncomingMessage, type ServerResponse, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { TokenAuthMethod } from '@oidc-playground/shared';
import { createLocalJWKSet, jwtVerify } from 'jose';
import {
  type SigningKeyPair,
  computeAtHash,
  computeS256Challenge,
  constantTimeEqual,
  generateOpaqueToken,
  generateSigningKeyPair,
  signRs256Jwt,
} from './crypto.js';
import { renderAuthorizePage, renderErrorPage } from './html.js';
import type {
  MockOidcClientConfig,
  MockOidcServer,
  MockOidcServerOptions,
  MockOidcUserClaims,
  RotateKeysOptions,
  RotateKeysResult,
} from './types.js';

const MAX_BODY_BYTES = 64 * 1024;

const DEFAULT_USER_CLAIMS: MockOidcUserClaims = {
  sub: 'mock-user-1',
  name: 'Mock User',
  given_name: 'Mock',
  family_name: 'User',
  preferred_username: 'mock.user',
  email: 'mock.user@example.test',
  email_verified: true,
};

const PROFILE_CLAIM_KEYS = new Set([
  'name',
  'given_name',
  'family_name',
  'preferred_username',
  'picture',
]);

const EMAIL_CLAIM_KEYS = new Set(['email', 'email_verified']);

interface PendingAuthRequest {
  id: string;
  clientId: string;
  redirectUri: string;
  scope: string;
  state?: string;
  nonce?: string;
  codeChallenge?: string;
  codeChallengeMethod?: 'S256' | 'plain';
  expiresAt: number;
}

interface AuthorizationCodeRecord {
  code: string;
  clientId: string;
  redirectUri: string;
  scope: string;
  nonce?: string;
  codeChallenge?: string;
  codeChallengeMethod?: 'S256' | 'plain';
  subject: string;
  authTime: number;
  used: boolean;
  expiresAt: number;
}

interface RefreshTokenRecord {
  token: string;
  familyId: string;
  clientId: string;
  scope: string;
  subject: string;
  authTime: number;
  used: boolean;
  revoked: boolean;
  expiresAt: number;
}

class HttpRequestError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

function sendJson(
  res: ServerResponse,
  statusCode: number,
  body: unknown,
  extraHeaders: Record<string, string> = {},
): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    Pragma: 'no-cache',
    ...extraHeaders,
  });
  res.end(payload);
}

function sendHtml(res: ServerResponse, statusCode: number, html: string): void {
  res.writeHead(statusCode, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'",
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(html);
}

function sendRedirect(res: ServerResponse, targetUrl: string): void {
  res.writeHead(302, {
    Location: targetUrl,
    'Cache-Control': 'no-store',
  });
  res.end();
}

function sendTokenError(
  res: ServerResponse,
  statusCode: number,
  error: string,
  description: string,
  extraHeaders: Record<string, string> = {},
): void {
  sendJson(
    res,
    statusCode,
    {
      error,
      error_description: description,
    },
    extraHeaders,
  );
}

async function readFormBody(req: IncomingMessage): Promise<URLSearchParams> {
  const contentType = req.headers['content-type'] ?? '';
  const mediaType = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (mediaType !== 'application/x-www-form-urlencoded') {
    throw new HttpRequestError(400, 'Expected application/x-www-form-urlencoded content type');
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buffer.byteLength;
    if (totalBytes > MAX_BODY_BYTES) {
      throw new HttpRequestError(413, 'Request body exceeds size limit');
    }
    chunks.push(buffer);
  }

  const rawBody = Buffer.concat(chunks).toString('utf8');
  return new URLSearchParams(rawBody);
}

function decodeFormComponent(value: string): string {
  return decodeURIComponent(value.replace(/\+/g, ' '));
}

function buildRedirectUrl(redirectUri: string, params: Record<string, string | undefined>): string {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) {
      url.searchParams.set(key, value);
    }
  }
  return url.toString();
}

function validateRedirectUri(rawRedirectUri: string | null): URL | null {
  if (!rawRedirectUri) {
    return null;
  }
  try {
    const parsed = new URL(rawRedirectUri);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (parsed.hash.length > 0) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function buildUserClaimsForScope(user: MockOidcUserClaims, scope: string): Record<string, unknown> {
  const scopes = new Set(scope.split(/\s+/).filter(Boolean));
  const result: Record<string, unknown> = {
    sub: user.sub,
  };

  for (const [key, value] of Object.entries(user)) {
    if (key === 'sub' || value === undefined) {
      continue;
    }
    if (PROFILE_CLAIM_KEYS.has(key)) {
      if (scopes.has('profile')) {
        result[key] = value;
      }
      continue;
    }
    if (EMAIL_CLAIM_KEYS.has(key)) {
      if (scopes.has('email')) {
        result[key] = value;
      }
      continue;
    }
    result[key] = value;
  }

  return result;
}

interface ParsedClientAuth {
  ok: true;
  clientId: string;
  authMethod: TokenAuthMethod;
}

interface FailedClientAuth {
  ok: false;
  statusCode: number;
  error: 'invalid_client' | 'invalid_request';
  description: string;
  wwwAuthenticate?: string;
}

function parseAndAuthenticateClient(
  req: IncomingMessage,
  params: URLSearchParams,
  clientsMap: Map<string, MockOidcClientConfig> | null,
): ParsedClientAuth | FailedClientAuth {
  const authHeader = req.headers.authorization;
  const bodyClientId = params.get('client_id');
  const bodyClientSecret = params.get('client_secret');

  let clientId: string;
  let clientSecret: string | undefined;
  let authMethod: TokenAuthMethod;

  if (authHeader !== undefined) {
    const match = /^Basic\s+(.+)$/i.exec(authHeader.trim());
    if (!match?.[1]) {
      return {
        ok: false,
        statusCode: 401,
        error: 'invalid_client',
        description: 'Unsupported or malformed Authorization header',
        wwwAuthenticate: 'Basic realm="mock-oidc"',
      };
    }

    let decoded: string;
    try {
      decoded = Buffer.from(match[1], 'base64').toString('utf8');
    } catch {
      return {
        ok: false,
        statusCode: 401,
        error: 'invalid_client',
        description: 'Invalid base64 Basic credentials',
        wwwAuthenticate: 'Basic realm="mock-oidc"',
      };
    }

    const separatorIdx = decoded.indexOf(':');
    if (separatorIdx === -1) {
      return {
        ok: false,
        statusCode: 401,
        error: 'invalid_client',
        description: 'Basic credentials must be formatted as client_id:client_secret',
        wwwAuthenticate: 'Basic realm="mock-oidc"',
      };
    }

    try {
      clientId = decodeFormComponent(decoded.slice(0, separatorIdx));
      clientSecret = decodeFormComponent(decoded.slice(separatorIdx + 1));
    } catch {
      return {
        ok: false,
        statusCode: 401,
        error: 'invalid_client',
        description: 'Malformed percent-encoding in Basic credentials',
        wwwAuthenticate: 'Basic realm="mock-oidc"',
      };
    }

    if (bodyClientSecret !== null) {
      return {
        ok: false,
        statusCode: 400,
        error: 'invalid_request',
        description: 'Multiple client authentication methods must not be combined',
      };
    }

    if (bodyClientId !== null && bodyClientId !== clientId) {
      return {
        ok: false,
        statusCode: 400,
        error: 'invalid_request',
        description: 'client_id in body does not match Basic Authorization header',
      };
    }

    if (!clientId || !clientSecret) {
      return {
        ok: false,
        statusCode: 401,
        error: 'invalid_client',
        description: 'Basic credentials require non-empty client_id and client_secret',
        wwwAuthenticate: 'Basic realm="mock-oidc"',
      };
    }

    authMethod = 'client_secret_basic';
  } else if (bodyClientSecret !== null) {
    if (!bodyClientId || !bodyClientSecret) {
      return {
        ok: false,
        statusCode: 401,
        error: 'invalid_client',
        description: 'client_secret_post requires non-empty client_id and client_secret',
      };
    }
    clientId = bodyClientId;
    clientSecret = bodyClientSecret;
    authMethod = 'client_secret_post';
  } else {
    if (!bodyClientId) {
      return {
        ok: false,
        statusCode: 400,
        error: 'invalid_request',
        description: 'Missing required parameter: client_id',
      };
    }
    clientId = bodyClientId;
    authMethod = 'none';
  }

  if (clientsMap !== null) {
    const config = clientsMap.get(clientId);
    if (!config) {
      return {
        ok: false,
        statusCode: authMethod === 'client_secret_basic' ? 401 : 400,
        error: 'invalid_client',
        description: 'Unknown client_id',
        wwwAuthenticate:
          authMethod === 'client_secret_basic' ? 'Basic realm="mock-oidc"' : undefined,
      };
    }

    if (config.tokenAuthMethods && !config.tokenAuthMethods.includes(authMethod)) {
      return {
        ok: false,
        statusCode: authMethod === 'client_secret_basic' ? 401 : 400,
        error: 'invalid_client',
        description: `Client is not permitted to use token auth method "${authMethod}"`,
        wwwAuthenticate:
          authMethod === 'client_secret_basic' ? 'Basic realm="mock-oidc"' : undefined,
      };
    }

    if (config.clientSecret !== undefined) {
      if (
        authMethod === 'none' ||
        clientSecret === undefined ||
        !constantTimeEqual(clientSecret, config.clientSecret)
      ) {
        return {
          ok: false,
          statusCode: authMethod === 'client_secret_basic' ? 401 : 400,
          error: 'invalid_client',
          description: 'Invalid client credentials',
          wwwAuthenticate:
            authMethod === 'client_secret_basic' ? 'Basic realm="mock-oidc"' : undefined,
        };
      }
    }
  }

  return { ok: true, clientId, authMethod };
}

function extractBearerToken(
  req: IncomingMessage,
  formParams?: URLSearchParams,
): { token: string } | { error: string } {
  const authHeader = req.headers.authorization;
  if (authHeader !== undefined) {
    const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
    if (!match?.[1]) {
      return { error: 'Malformed Authorization Bearer header' };
    }
    return { token: match[1] };
  }

  if (formParams) {
    const bodyToken = formParams.get('access_token');
    if (bodyToken && bodyToken.length > 0) {
      return { token: bodyToken };
    }
  }

  return { error: 'Missing Bearer access token' };
}

/**
 * Starts a local RS256 OIDC Identity Provider for automated and manual testing.
 */
export async function startMockOidcServer(
  options: MockOidcServerOptions = {},
): Promise<MockOidcServer> {
  const host = options.host ?? '127.0.0.1';
  const requestedPort = options.port ?? 0;
  const autoApprove = options.autoApprove ?? true;
  const accessTokenTtlSeconds = options.accessTokenTtlSeconds ?? 3600;
  const idTokenTtlSeconds = options.idTokenTtlSeconds ?? 3600;
  const authCodeTtlSeconds = options.authCodeTtlSeconds ?? 300;
  const refreshTokenTtlSeconds = options.refreshTokenTtlSeconds ?? 86400;

  const user: MockOidcUserClaims = {
    ...DEFAULT_USER_CLAIMS,
    ...options.user,
    sub: options.user?.sub ?? DEFAULT_USER_CLAIMS.sub,
  };

  const clientsMap: Map<string, MockOidcClientConfig> | null = options.clients
    ? new Map(options.clients.map((client) => [client.clientId, client]))
    : null;

  let activeKey: SigningKeyPair = await generateSigningKeyPair();
  let publishedKeys: SigningKeyPair[] = [activeKey];

  const pendingAuthRequests = new Map<string, PendingAuthRequest>();
  const authorizationCodes = new Map<string, AuthorizationCodeRecord>();
  const refreshTokens = new Map<string, RefreshTokenRecord>();

  let resolvedIssuerUrl = options.issuerUrl ?? '';

  const issueTokens = async (params: {
    clientId: string;
    scope: string;
    subject: string;
    authTime: number;
    nonce?: string;
  }) => {
    const nowSeconds = Math.floor(Date.now() / 1000);
    const accessToken = await signRs256Jwt(
      {
        jti: randomUUID(),
        scope: params.scope,
        client_id: params.clientId,
        token_use: 'access',
      },
      activeKey,
      {
        issuer: resolvedIssuerUrl,
        subject: params.subject,
        audience: params.clientId,
        expiresInSeconds: accessTokenTtlSeconds,
        issuedAtSeconds: nowSeconds,
      },
    );

    const scopes = new Set(params.scope.split(/\s+/).filter(Boolean));
    let idToken: string | undefined;

    if (scopes.has('openid')) {
      const { sub: _sub, ...scopedClaims } = buildUserClaimsForScope(user, params.scope);
      const idTokenClaims: Record<string, unknown> = {
        ...scopedClaims,
        azp: params.clientId,
        auth_time: params.authTime,
        at_hash: computeAtHash(accessToken),
      };

      if (params.nonce !== undefined) {
        idTokenClaims.nonce = params.nonce;
      }

      idToken = await signRs256Jwt(idTokenClaims, activeKey, {
        issuer: resolvedIssuerUrl,
        subject: params.subject,
        audience: params.clientId,
        expiresInSeconds: idTokenTtlSeconds,
        issuedAtSeconds: nowSeconds,
      });
    }

    return { accessToken, idToken };
  };

  const mintAuthorizationCode = (reqData: {
    clientId: string;
    redirectUri: string;
    scope: string;
    nonce?: string;
    codeChallenge?: string;
    codeChallengeMethod?: 'S256' | 'plain';
  }): string => {
    const code = generateOpaqueToken(24);
    authorizationCodes.set(code, {
      code,
      clientId: reqData.clientId,
      redirectUri: reqData.redirectUri,
      scope: reqData.scope,
      nonce: reqData.nonce,
      codeChallenge: reqData.codeChallenge,
      codeChallengeMethod: reqData.codeChallengeMethod,
      subject: user.sub,
      authTime: Math.floor(Date.now() / 1000),
      used: false,
      expiresAt: Date.now() + authCodeTtlSeconds * 1000,
    });
    return code;
  };

  const revokeRefreshTokenFamily = (familyId: string): void => {
    for (const record of refreshTokens.values()) {
      if (record.familyId === familyId) {
        record.revoked = true;
      }
    }
  };

  const handleDiscovery = (res: ServerResponse): void => {
    sendJson(res, 200, {
      issuer: resolvedIssuerUrl,
      authorization_endpoint: `${resolvedIssuerUrl}/authorize`,
      token_endpoint: `${resolvedIssuerUrl}/token`,
      userinfo_endpoint: `${resolvedIssuerUrl}/userinfo`,
      jwks_uri: `${resolvedIssuerUrl}/jwks`,
      response_types_supported: ['code'],
      subject_types_supported: ['public'],
      id_token_signing_alg_values_supported: ['RS256'],
      scopes_supported: ['openid', 'profile', 'email', 'offline_access'],
      token_endpoint_auth_methods_supported: ['none', 'client_secret_basic', 'client_secret_post'],
      claims_supported: [
        'sub',
        'iss',
        'aud',
        'azp',
        'exp',
        'iat',
        'auth_time',
        'nonce',
        'at_hash',
        'name',
        'given_name',
        'family_name',
        'preferred_username',
        'email',
        'email_verified',
      ],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256', 'plain'],
    });
  };

  const handleJwks = (res: ServerResponse): void => {
    sendJson(res, 200, {
      keys: publishedKeys.map((key) => key.publicJwk),
    });
  };

  const handleAuthorizeGet = (url: URL, res: ServerResponse): void => {
    const clientId = url.searchParams.get('client_id');
    const rawRedirectUri = url.searchParams.get('redirect_uri');
    const parsedRedirectUri = validateRedirectUri(rawRedirectUri);

    if (!clientId) {
      sendHtml(
        res,
        400,
        renderErrorPage('Invalid Authorization Request', 'Missing required parameter: client_id.'),
      );
      return;
    }

    if (!parsedRedirectUri || !rawRedirectUri) {
      sendHtml(
        res,
        400,
        renderErrorPage(
          'Invalid Authorization Request',
          'Missing or invalid redirect_uri parameter.',
        ),
      );
      return;
    }

    if (clientsMap !== null) {
      const clientConfig = clientsMap.get(clientId);
      if (!clientConfig) {
        sendHtml(
          res,
          400,
          renderErrorPage('Unauthorized Client', `Unknown client_id "${clientId}".`),
        );
        return;
      }
      if (clientConfig.redirectUris && !clientConfig.redirectUris.includes(rawRedirectUri)) {
        sendHtml(
          res,
          400,
          renderErrorPage(
            'Invalid Redirect URI',
            `redirect_uri "${rawRedirectUri}" is not registered for client "${clientId}".`,
          ),
        );
        return;
      }
    }

    const rawState = url.searchParams.get('state');
    const state = rawState !== null && rawState.length > 0 ? rawState : undefined;

    const responseType = url.searchParams.get('response_type');
    if (responseType !== 'code') {
      sendRedirect(
        res,
        buildRedirectUrl(rawRedirectUri, {
          error: 'unsupported_response_type',
          error_description: 'Only response_type=code is supported',
          state,
        }),
      );
      return;
    }

    const rawCodeChallenge = url.searchParams.get('code_challenge');
    const rawCodeChallengeMethod = url.searchParams.get('code_challenge_method');
    let codeChallenge: string | undefined;
    let codeChallengeMethod: 'S256' | 'plain' | undefined;

    if (rawCodeChallenge !== null && rawCodeChallenge.length > 0) {
      codeChallenge = rawCodeChallenge;
      const method = rawCodeChallengeMethod ?? 'plain';
      if (method !== 'S256' && method !== 'plain') {
        sendRedirect(
          res,
          buildRedirectUrl(rawRedirectUri, {
            error: 'invalid_request',
            error_description: `Unsupported code_challenge_method "${method}"`,
            state,
          }),
        );
        return;
      }
      codeChallengeMethod = method;
    } else if (rawCodeChallengeMethod !== null && rawCodeChallengeMethod.length > 0) {
      sendRedirect(
        res,
        buildRedirectUrl(rawRedirectUri, {
          error: 'invalid_request',
          error_description: 'code_challenge_method requires code_challenge',
          state,
        }),
      );
      return;
    }

    const rawScope = url.searchParams.get('scope')?.trim();
    const scope = rawScope && rawScope.length > 0 ? rawScope : 'openid';
    const rawNonce = url.searchParams.get('nonce');
    const nonce = rawNonce !== null && rawNonce.length > 0 ? rawNonce : undefined;

    if (autoApprove) {
      const code = mintAuthorizationCode({
        clientId,
        redirectUri: rawRedirectUri,
        scope,
        nonce,
        codeChallenge,
        codeChallengeMethod,
      });
      sendRedirect(
        res,
        buildRedirectUrl(rawRedirectUri, {
          code,
          state,
        }),
      );
      return;
    }

    const requestId = randomUUID();
    pendingAuthRequests.set(requestId, {
      id: requestId,
      clientId,
      redirectUri: rawRedirectUri,
      scope,
      state,
      nonce,
      codeChallenge,
      codeChallengeMethod,
      expiresAt: Date.now() + authCodeTtlSeconds * 1000,
    });

    sendHtml(
      res,
      200,
      renderAuthorizePage({
        requestId,
        clientId,
        redirectUri: rawRedirectUri,
        scope,
        state,
        nonce,
        codeChallenge,
        codeChallengeMethod,
        userSubject: user.sub,
        userEmail: typeof user.email === 'string' ? user.email : undefined,
      }),
    );
  };

  const handleAuthorizePost = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const form = await readFormBody(req);
    const requestId = form.get('request_id');
    const decision = form.get('decision');

    if (!requestId) {
      sendHtml(
        res,
        400,
        renderErrorPage('Invalid Authorization Decision', 'Missing request_id parameter.'),
      );
      return;
    }

    const pending = pendingAuthRequests.get(requestId);
    pendingAuthRequests.delete(requestId);

    if (!pending || Date.now() > pending.expiresAt) {
      sendHtml(
        res,
        400,
        renderErrorPage(
          'Authorization Request Expired',
          'The authorization request could not be found or has expired.',
        ),
      );
      return;
    }

    if (decision !== 'approve') {
      sendRedirect(
        res,
        buildRedirectUrl(pending.redirectUri, {
          error: 'access_denied',
          error_description: 'The user denied the authorization request',
          state: pending.state,
        }),
      );
      return;
    }

    const code = mintAuthorizationCode({
      clientId: pending.clientId,
      redirectUri: pending.redirectUri,
      scope: pending.scope,
      nonce: pending.nonce,
      codeChallenge: pending.codeChallenge,
      codeChallengeMethod: pending.codeChallengeMethod,
    });

    sendRedirect(
      res,
      buildRedirectUrl(pending.redirectUri, {
        code,
        state: pending.state,
      }),
    );
  };

  const handleTokenPost = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const form = await readFormBody(req);
    const clientAuth = parseAndAuthenticateClient(req, form, clientsMap);
    if (!clientAuth.ok) {
      const headers: Record<string, string> = {};
      if (clientAuth.wwwAuthenticate) {
        headers['WWW-Authenticate'] = clientAuth.wwwAuthenticate;
      }
      sendTokenError(res, clientAuth.statusCode, clientAuth.error, clientAuth.description, headers);
      return;
    }

    const grantType = form.get('grant_type');
    if (!grantType) {
      sendTokenError(res, 400, 'invalid_request', 'Missing required parameter: grant_type');
      return;
    }

    if (grantType === 'authorization_code') {
      const code = form.get('code');
      if (!code) {
        sendTokenError(res, 400, 'invalid_request', 'Missing required parameter: code');
        return;
      }

      const record = authorizationCodes.get(code);
      if (!record) {
        sendTokenError(res, 400, 'invalid_grant', 'Invalid authorization code');
        return;
      }

      if (record.used) {
        sendTokenError(res, 400, 'invalid_grant', 'Authorization code has already been used');
        return;
      }

      if (Date.now() > record.expiresAt) {
        sendTokenError(res, 400, 'invalid_grant', 'Authorization code has expired');
        return;
      }

      if (record.clientId !== clientAuth.clientId) {
        sendTokenError(
          res,
          400,
          'invalid_grant',
          'Authorization code was issued to a different client',
        );
        return;
      }

      const redirectUri = form.get('redirect_uri');
      if (redirectUri !== record.redirectUri) {
        sendTokenError(res, 400, 'invalid_grant', 'redirect_uri mismatch');
        return;
      }

      if (record.codeChallenge !== undefined) {
        const codeVerifier = form.get('code_verifier');
        if (!codeVerifier) {
          sendTokenError(res, 400, 'invalid_grant', 'Missing PKCE code_verifier');
          return;
        }

        const expectedChallenge = record.codeChallenge;
        const computed =
          record.codeChallengeMethod === 'S256' ? computeS256Challenge(codeVerifier) : codeVerifier;

        if (!constantTimeEqual(computed, expectedChallenge)) {
          sendTokenError(res, 400, 'invalid_grant', 'Invalid PKCE code_verifier');
          return;
        }
      }

      record.used = true;

      const { accessToken, idToken } = await issueTokens({
        clientId: record.clientId,
        scope: record.scope,
        subject: record.subject,
        authTime: record.authTime,
        nonce: record.nonce,
      });

      const refreshToken = generateOpaqueToken(32);
      refreshTokens.set(refreshToken, {
        token: refreshToken,
        familyId: randomUUID(),
        clientId: record.clientId,
        scope: record.scope,
        subject: record.subject,
        authTime: record.authTime,
        used: false,
        revoked: false,
        expiresAt: Date.now() + refreshTokenTtlSeconds * 1000,
      });

      const responseBody: Record<string, unknown> = {
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: accessTokenTtlSeconds,
        refresh_token: refreshToken,
        scope: record.scope,
      };
      if (idToken !== undefined) {
        responseBody.id_token = idToken;
      }

      sendJson(res, 200, responseBody);
      return;
    }

    if (grantType === 'refresh_token') {
      const tokenValue = form.get('refresh_token');
      if (!tokenValue) {
        sendTokenError(res, 400, 'invalid_request', 'Missing required parameter: refresh_token');
        return;
      }

      const record = refreshTokens.get(tokenValue);
      if (!record) {
        sendTokenError(res, 400, 'invalid_grant', 'Invalid refresh token');
        return;
      }

      if (record.used) {
        revokeRefreshTokenFamily(record.familyId);
        sendTokenError(res, 400, 'invalid_grant', 'Refresh token has already been used');
        return;
      }

      if (record.revoked || Date.now() > record.expiresAt) {
        sendTokenError(res, 400, 'invalid_grant', 'Refresh token is expired or revoked');
        return;
      }

      if (record.clientId !== clientAuth.clientId) {
        sendTokenError(res, 400, 'invalid_grant', 'Refresh token was issued to a different client');
        return;
      }

      let grantedScope = record.scope;
      const requestedScope = form.get('scope')?.trim();
      if (requestedScope && requestedScope.length > 0) {
        const originalScopes = new Set(record.scope.split(/\s+/).filter(Boolean));
        const requestedList = requestedScope.split(/\s+/).filter(Boolean);
        const exceedsGrant = requestedList.some((item) => !originalScopes.has(item));
        if (exceedsGrant) {
          sendTokenError(
            res,
            400,
            'invalid_scope',
            'Requested scope exceeds the original grant scope',
          );
          return;
        }
        grantedScope = requestedList.join(' ');
      }

      record.used = true;

      const { accessToken, idToken } = await issueTokens({
        clientId: record.clientId,
        scope: grantedScope,
        subject: record.subject,
        authTime: record.authTime,
      });

      const nextRefreshToken = generateOpaqueToken(32);
      refreshTokens.set(nextRefreshToken, {
        token: nextRefreshToken,
        familyId: record.familyId,
        clientId: record.clientId,
        scope: grantedScope,
        subject: record.subject,
        authTime: record.authTime,
        used: false,
        revoked: false,
        expiresAt: Date.now() + refreshTokenTtlSeconds * 1000,
      });

      const responseBody: Record<string, unknown> = {
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: accessTokenTtlSeconds,
        refresh_token: nextRefreshToken,
        scope: grantedScope,
      };
      if (idToken !== undefined) {
        responseBody.id_token = idToken;
      }

      sendJson(res, 200, responseBody);
      return;
    }

    sendTokenError(res, 400, 'unsupported_grant_type', `Unsupported grant_type "${grantType}"`);
  };

  const handleUserInfo = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    let formParams: URLSearchParams | undefined;
    if (req.method === 'POST' && req.headers.authorization === undefined) {
      const contentType = req.headers['content-type'] ?? '';
      if (contentType.split(';')[0]?.trim().toLowerCase() === 'application/x-www-form-urlencoded') {
        formParams = await readFormBody(req);
      }
    }

    const extracted = extractBearerToken(req, formParams);
    if ('error' in extracted) {
      sendTokenError(res, 401, 'invalid_token', extracted.error, {
        'WWW-Authenticate': `Bearer error="invalid_token", error_description="${extracted.error}"`,
      });
      return;
    }

    try {
      const jwks = createLocalJWKSet({
        keys: publishedKeys.map((key) => key.publicJwk),
      });
      const { payload } = await jwtVerify(extracted.token, jwks, {
        issuer: resolvedIssuerUrl,
      });

      if (payload.token_use !== 'access' || typeof payload.sub !== 'string') {
        sendTokenError(res, 401, 'invalid_token', 'Token is not a valid access token', {
          'WWW-Authenticate':
            'Bearer error="invalid_token", error_description="Token is not a valid access token"',
        });
        return;
      }

      const scope = typeof payload.scope === 'string' ? payload.scope : 'openid';
      const claims = buildUserClaimsForScope(
        {
          ...user,
          sub: payload.sub,
        },
        scope,
      );
      sendJson(res, 200, claims);
    } catch {
      sendTokenError(res, 401, 'invalid_token', 'Access token signature or claims are invalid', {
        'WWW-Authenticate':
          'Bearer error="invalid_token", error_description="Access token signature or claims are invalid"',
      });
    }
  };

  const httpServer = createServer(async (req, res) => {
    try {
      const method = (req.method ?? 'GET').toUpperCase();
      const requestUrl = new URL(
        req.url ?? '/',
        resolvedIssuerUrl || `http://${host}:${requestedPort || 80}`,
      );
      const pathname = requestUrl.pathname;

      if (pathname === '/.well-known/openid-configuration') {
        if (method !== 'GET') {
          sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: 'GET' });
          return;
        }
        handleDiscovery(res);
        return;
      }

      if (pathname === '/jwks') {
        if (method !== 'GET') {
          sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: 'GET' });
          return;
        }
        handleJwks(res);
        return;
      }

      if (pathname === '/authorize') {
        if (method === 'GET') {
          handleAuthorizeGet(requestUrl, res);
          return;
        }
        if (method === 'POST') {
          await handleAuthorizePost(req, res);
          return;
        }
        sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: 'GET, POST' });
        return;
      }

      if (pathname === '/token') {
        if (method !== 'POST') {
          sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: 'POST' });
          return;
        }
        await handleTokenPost(req, res);
        return;
      }

      if (pathname === '/userinfo') {
        if (method !== 'GET' && method !== 'POST') {
          sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: 'GET, POST' });
          return;
        }
        await handleUserInfo(req, res);
        return;
      }

      sendJson(res, 404, {
        error: 'not_found',
        error_description: `Unknown endpoint: ${pathname}`,
      });
    } catch (error) {
      if (error instanceof HttpRequestError) {
        sendTokenError(res, error.statusCode, 'invalid_request', error.message);
        return;
      }
      sendJson(res, 500, {
        error: 'server_error',
        error_description: 'Internal mock OIDC server error',
      });
    }
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (err: Error) => {
      httpServer.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      httpServer.off('error', onError);
      resolve();
    };
    httpServer.once('error', onError);
    httpServer.once('listening', onListening);
    httpServer.listen(requestedPort, host);
  });

  const address = httpServer.address() as AddressInfo | null;
  if (!address) {
    throw new Error('Failed to resolve bound mock OIDC server port');
  }
  const actualPort = address.port;
  if (!resolvedIssuerUrl) {
    resolvedIssuerUrl = `http://${host}:${actualPort}`;
  }

  let closed = false;

  return {
    get issuerUrl() {
      return resolvedIssuerUrl;
    },
    get port() {
      return actualPort;
    },
    async rotateKeys(rotateOptions?: RotateKeysOptions): Promise<RotateKeysResult> {
      const previousKid = activeKey.kid;
      const nextKey = await generateSigningKeyPair();
      activeKey = nextKey;
      publishedKeys = rotateOptions?.keepPrevious ? [nextKey, ...publishedKeys] : [nextKey];
      return {
        kid: nextKey.kid,
        previousKid,
      };
    },
    async close(): Promise<void> {
      if (closed) {
        return;
      }
      closed = true;
      httpServer.closeAllConnections();
      await new Promise<void>((resolve, reject) => {
        httpServer.close((err) => {
          if (err) {
            reject(err);
          } else {
            resolve();
          }
        });
      });
    },
  };
}
