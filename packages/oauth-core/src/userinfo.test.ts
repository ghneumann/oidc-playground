import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { userinfoStepConfigSchema } from '@oidc-playground/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { fetchUserinfo } from './userinfo.js';

describe('userinfo', () => {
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
    return `http://127.0.0.1:${addr.port}/userinfo`;
  }

  it('supports GET and POST with Bearer accessToken from context or literal', async () => {
    const seen: Array<{ method: string | undefined; auth: string | undefined }> = [];
    const url = await startServer((req, res) => {
      seen.push({ method: req.method, auth: req.headers.authorization });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ sub: 'user-1', email: 'alice@example.com' }));
    });

    const getOutcome = await fetchUserinfo({
      userinfoEndpoint: url,
      config: userinfoStepConfigSchema.parse({ method: 'GET' }),
      runContext: { accessToken: 'at-from-ctx', stepOutputs: {} },
    });
    expect(getOutcome.status).toBe('succeeded');
    expect(getOutcome.outputs.userinfo).toEqual({ sub: 'user-1', email: 'alice@example.com' });
    expect(seen[0]).toEqual({ method: 'GET', auth: 'Bearer at-from-ctx' });

    const postOutcome = await fetchUserinfo({
      userinfoEndpoint: url,
      config: userinfoStepConfigSchema.parse({
        method: 'POST',
        accessToken: { mode: 'literal', value: 'at-literal' },
      }),
      runContext: { stepOutputs: {} },
    });
    expect(postOutcome.status).toBe('succeeded');
    expect(seen[1]).toEqual({ method: 'POST', auth: 'Bearer at-literal' });
  });

  it('omits Authorization header when accessToken ValueSource is omit and surfaces 401 WWW-Authenticate error', async () => {
    let receivedAuth: string | undefined = 'unexpected';
    const url = await startServer((req, res) => {
      receivedAuth = req.headers.authorization;
      res.writeHead(401, {
        'Content-Type': 'text/plain',
        'WWW-Authenticate':
          'Bearer error="invalid_token", error_description="Missing bearer token"',
      });
      res.end('Unauthorized');
    });

    const outcome = await fetchUserinfo({
      userinfoEndpoint: url,
      config: userinfoStepConfigSchema.parse({
        method: 'GET',
        accessToken: { mode: 'omit' },
      }),
      runContext: { accessToken: 'should-not-be-sent', stepOutputs: {} },
    });

    expect(receivedAuth).toBeUndefined();
    expect(outcome.status).toBe('failed');
    expect(outcome.outputs.oauthError).toBe('invalid_token');
    expect(outcome.outputs.oauthErrorDescription).toBe('Missing bearer token');
    expect(outcome.trace?.responseStatus).toBe(401);
    expect(outcome.trace?.responseBody).toBe('Unauthorized');
  });

  it('handles signed application/jwt UserInfo responses cleanly', async () => {
    const url = await startServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/jwt' });
      res.end('eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1MSJ9.sig');
    });

    const outcome = await fetchUserinfo({
      userinfoEndpoint: url,
      config: userinfoStepConfigSchema.parse({
        accessToken: { mode: 'literal', value: 'at-1' },
      }),
      runContext: { stepOutputs: {} },
    });

    expect(outcome.status).toBe('succeeded');
    expect(outcome.outputs.rawResponse).toBe('eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1MSJ9.sig');
  });
});
