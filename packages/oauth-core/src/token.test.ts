import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  type RunContext,
  tokenExchangeStepConfigSchema,
  tokenRefreshStepConfigSchema,
} from '@oidc-playground/shared';
import { afterEach, describe, expect, it } from 'vitest';
import {
  encodeBasicAuthHeader,
  exchangeAuthorizationCode,
  formUrlEncodeComponent,
  refreshAccessToken,
} from './token.js';

interface CapturedRequest {
  method: string;
  headers: http.IncomingHttpHeaders;
  body: string;
  params: Record<string, string>;
}

describe('token', () => {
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

  async function startTokenServer(
    responder: (req: CapturedRequest, res: http.ServerResponse) => void,
  ): Promise<{ url: string; captured: CapturedRequest[] }> {
    const captured: CapturedRequest[] = [];
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        const params = Object.fromEntries(new URLSearchParams(body).entries());
        const record: CapturedRequest = {
          method: req.method ?? '',
          headers: req.headers,
          body,
          params,
        };
        captured.push(record);
        responder(record, res);
      });
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    return { url: `http://127.0.0.1:${addr.port}/token`, captured };
  }

  it('encodes client_secret_basic per RFC 6749 §2.3.1 using form-urlencoded components', () => {
    expect(formUrlEncodeComponent("client id+1/a:b!'()*")).toBe(
      'client+id%2B1%2Fa%3Ab%21%27%28%29%2A',
    );
    const header = encodeBasicAuthHeader('my client:1', 's3cr3t+!:/');
    expect(header.startsWith('Basic ')).toBe(true);
    const decoded = Buffer.from(header.slice('Basic '.length), 'base64').toString('utf8');
    expect(decoded).toBe('my+client%3A1:s3cr3t%2B%21%3A%2F');
  });

  it('supports all three tokenAuthMethod variants (none, client_secret_basic, client_secret_post)', async () => {
    const { url, captured } = await startTokenServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          access_token: 'at-123',
          refresh_token: 'rt-456',
          id_token: 'id-789',
          token_type: 'Bearer',
          expires_in: 3600,
          scope: 'openid profile',
        }),
      );
    });

    const context: RunContext = {
      code: 'code-xyz',
      codeVerifier: 'verifier-xyz',
      stepOutputs: {},
    };
    const config = tokenExchangeStepConfigSchema.parse({});

    // 1. none
    const resNone = await exchangeAuthorizationCode({
      tokenEndpoint: url,
      client: {
        clientId: 'pub-client',
        clientSecret: null,
        tokenAuthMethod: 'none',
        redirectUri: 'http://127.0.0.1:4815/callback',
      },
      config,
      runContext: context,
    });
    expect(resNone.status).toBe('succeeded');
    expect(resNone.outputs.accessToken).toBe('at-123');
    expect(resNone.outputs.refreshToken).toBe('rt-456');
    expect(resNone.outputs.idToken).toBe('id-789');
    expect(resNone.outputs.expiresIn).toBe(3600);
    expect(captured[0]?.headers.authorization).toBeUndefined();
    expect(captured[0]?.params).toEqual({
      grant_type: 'authorization_code',
      code: 'code-xyz',
      redirect_uri: 'http://127.0.0.1:4815/callback',
      code_verifier: 'verifier-xyz',
      client_id: 'pub-client',
    });

    // 2. client_secret_basic
    const resBasic = await exchangeAuthorizationCode({
      tokenEndpoint: url,
      client: {
        clientId: 'conf:client',
        clientSecret: 'sec+ret/1',
        tokenAuthMethod: 'client_secret_basic',
        redirectUri: 'http://127.0.0.1:4815/callback',
      },
      config,
      runContext: context,
    });
    expect(resBasic.status).toBe('succeeded');
    expect(captured[1]?.headers.authorization).toBe(
      encodeBasicAuthHeader('conf:client', 'sec+ret/1'),
    );
    expect(captured[1]?.params.client_id).toBeUndefined();
    expect(captured[1]?.params.client_secret).toBeUndefined();
    expect(JSON.stringify(resBasic.inputsResolved)).not.toContain('sec+ret/1');

    // 3. client_secret_post
    const resPost = await exchangeAuthorizationCode({
      tokenEndpoint: url,
      client: {
        clientId: 'post-client',
        clientSecret: 'post-secret',
        tokenAuthMethod: 'client_secret_post',
        redirectUri: 'http://127.0.0.1:4815/callback',
      },
      config,
      runContext: context,
    });
    expect(resPost.status).toBe('succeeded');
    expect(captured[2]?.headers.authorization).toBeUndefined();
    expect(captured[2]?.params.client_id).toBe('post-client');
    expect(captured[2]?.params.client_secret).toBe('post-secret');
    expect(JSON.stringify(resPost.inputsResolved)).not.toContain('post-secret');
  });

  it('honors ValueSource literal, omit, and from_context(fromStepId) for negative testing', async () => {
    const { url, captured } = await startTokenServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ access_token: 'ok' }));
    });

    const step1Id = randomUUID();
    const step2Id = randomUUID();
    const context: RunContext = {
      code: 'latest-code',
      codeVerifier: 'latest-verifier',
      refreshToken: 'latest-rt',
      stepOutputs: {
        [step1Id]: { code: 'old-code-from-step-1', refreshToken: 'old-rt-from-step-1' },
        [step2Id]: { code: 'newer-code', refreshToken: 'newer-rt' },
      },
    };

    // Replay old code from step1, omit code_verifier, override redirect_uri + extra params
    const exchangeOutcome = await exchangeAuthorizationCode({
      tokenEndpoint: url,
      client: {
        clientId: 'cli',
        clientSecret: null,
        tokenAuthMethod: 'none',
        redirectUri: 'http://127.0.0.1:4815/callback',
      },
      config: tokenExchangeStepConfigSchema.parse({
        code: { mode: 'from_context', fromStepId: step1Id },
        codeVerifier: { mode: 'omit' },
        redirectUriOverride: 'http://127.0.0.1:9999/alt',
        extraTokenParams: { resource: 'https://api.example.com' },
      }),
      runContext: context,
    });
    expect(exchangeOutcome.status).toBe('succeeded');
    expect(captured[0]?.params).toEqual({
      grant_type: 'authorization_code',
      code: 'old-code-from-step-1',
      redirect_uri: 'http://127.0.0.1:9999/alt',
      client_id: 'cli',
      resource: 'https://api.example.com',
    });

    // Literal code + literal code_verifier
    await exchangeAuthorizationCode({
      tokenEndpoint: url,
      client: {
        clientId: 'cli',
        clientSecret: null,
        tokenAuthMethod: 'none',
        redirectUri: 'http://127.0.0.1:4815/callback',
      },
      config: tokenExchangeStepConfigSchema.parse({
        code: { mode: 'literal', value: 'bad-code-123' },
        codeVerifier: { mode: 'literal', value: 'wrong-verifier' },
      }),
      runContext: { stepOutputs: {} },
    });
    expect(captured[1]?.params.code).toBe('bad-code-123');
    expect(captured[1]?.params.code_verifier).toBe('wrong-verifier');

    // Refresh reusing old refresh_token from step1 with custom scope & basic auth
    const refreshOutcome = await refreshAccessToken({
      tokenEndpoint: url,
      client: {
        clientId: 'cli',
        clientSecret: 'sec',
        tokenAuthMethod: 'client_secret_basic',
        redirectUri: 'http://127.0.0.1:4815/callback',
      },
      config: tokenRefreshStepConfigSchema.parse({
        refreshToken: { mode: 'from_context', fromStepId: step1Id },
        scope: 'openid email',
        extraTokenParams: { audience: 'https://api.example.com' },
      }),
      runContext: context,
    });
    expect(refreshOutcome.status).toBe('succeeded');
    expect(captured[2]?.params).toEqual({
      grant_type: 'refresh_token',
      refresh_token: 'old-rt-from-step-1',
      scope: 'openid email',
      audience: 'https://api.example.com',
    });

    // Refresh with omitted refresh_token still sends request
    await refreshAccessToken({
      tokenEndpoint: url,
      client: {
        clientId: 'cli',
        clientSecret: null,
        tokenAuthMethod: 'none',
        redirectUri: 'http://127.0.0.1:4815/callback',
      },
      config: tokenRefreshStepConfigSchema.parse({
        refreshToken: { mode: 'omit' },
      }),
      runContext: context,
    });
    expect(captured[3]?.params.refresh_token).toBeUndefined();
    expect(captured[3]?.params.grant_type).toBe('refresh_token');
  });

  it('gracefully omits code_verifier when default from_context has no verifier (pkceMode off)', async () => {
    const { url, captured } = await startTokenServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ access_token: 'at-no-pkce' }));
    });

    const outcome = await exchangeAuthorizationCode({
      tokenEndpoint: url,
      client: {
        clientId: 'cli',
        clientSecret: null,
        tokenAuthMethod: 'none',
        redirectUri: 'http://127.0.0.1:4815/callback',
      },
      config: tokenExchangeStepConfigSchema.parse({}),
      runContext: { code: 'code-no-pkce', stepOutputs: {} },
    });

    expect(outcome.status).toBe('succeeded');
    expect(captured[0]?.params.code_verifier).toBeUndefined();
  });

  it('preserves raw non-JSON and OAuth error responses in trace and outputs', async () => {
    const { url } = await startTokenServer((req, res) => {
      if (req.params.code === 'oauth-err') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            error: 'invalid_grant',
            error_description: 'Authorization code already used',
          }),
        );
        return;
      }
      res.writeHead(502, { 'Content-Type': 'text/html' });
      res.end('<html><body>502 Bad Gateway</body></html>');
    });

    const oauthErrOutcome = await exchangeAuthorizationCode({
      tokenEndpoint: url,
      client: {
        clientId: 'cli',
        clientSecret: null,
        tokenAuthMethod: 'none',
        redirectUri: 'http://127.0.0.1:4815/callback',
      },
      config: tokenExchangeStepConfigSchema.parse({
        code: { mode: 'literal', value: 'oauth-err' },
        codeVerifier: { mode: 'omit' },
      }),
      runContext: { stepOutputs: {} },
    });
    expect(oauthErrOutcome.status).toBe('failed');
    expect(oauthErrOutcome.outputs.oauthError).toBe('invalid_grant');
    expect(oauthErrOutcome.outputs.oauthErrorDescription).toBe('Authorization code already used');
    expect(oauthErrOutcome.trace?.responseStatus).toBe(400);
    expect(oauthErrOutcome.trace?.responseBody).toContain('invalid_grant');

    const htmlErrOutcome = await exchangeAuthorizationCode({
      tokenEndpoint: url,
      client: {
        clientId: 'cli',
        clientSecret: null,
        tokenAuthMethod: 'none',
        redirectUri: 'http://127.0.0.1:4815/callback',
      },
      config: tokenExchangeStepConfigSchema.parse({
        code: { mode: 'literal', value: 'gateway-err' },
        codeVerifier: { mode: 'omit' },
      }),
      runContext: { stepOutputs: {} },
    });
    expect(htmlErrOutcome.status).toBe('failed');
    expect(htmlErrOutcome.outputs.rawResponse).toBe('<html><body>502 Bad Gateway</body></html>');
    expect(htmlErrOutcome.trace?.responseStatus).toBe(502);
    expect(htmlErrOutcome.trace?.responseBody).toBe('<html><body>502 Bad Gateway</body></html>');
  });

  it('fails cleanly when required context values or client_secret are missing', async () => {
    const missingCode = await exchangeAuthorizationCode({
      tokenEndpoint: 'http://127.0.0.1:1/token',
      client: {
        clientId: 'cli',
        clientSecret: null,
        tokenAuthMethod: 'none',
        redirectUri: 'http://127.0.0.1:4815/callback',
      },
      config: tokenExchangeStepConfigSchema.parse({}),
      runContext: { stepOutputs: {} },
    });
    expect(missingCode.status).toBe('failed');
    expect(missingCode.trace).toBeNull();
    expect(missingCode.errorMessage).toContain('Could not resolve "code"');

    const missingSecret = await refreshAccessToken({
      tokenEndpoint: 'http://127.0.0.1:1/token',
      client: {
        clientId: 'cli',
        clientSecret: null,
        tokenAuthMethod: 'client_secret_basic',
        redirectUri: 'http://127.0.0.1:4815/callback',
      },
      config: tokenRefreshStepConfigSchema.parse({
        refreshToken: { mode: 'literal', value: 'rt-1' },
      }),
      runContext: { stepOutputs: {} },
    });
    expect(missingSecret.status).toBe('failed');
    expect(missingSecret.trace).toBeNull();
    expect(missingSecret.errorMessage).toContain('no client_secret is set');
  });
});
