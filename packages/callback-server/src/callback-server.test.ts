import http from 'node:http';
import net from 'node:net';
import { callbackResultSchema } from '@oidc-playground/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CallbackServerError,
  type CallbackServerHandle,
  escapeHtml,
  startCallbackServer,
  validateLoopbackRedirectUri,
} from './index.js';

const activeCleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (activeCleanups.length > 0) {
    const cleanup = activeCleanups.pop();
    if (cleanup) {
      await cleanup();
    }
  }
});

function trackHandle(handle: CallbackServerHandle): CallbackServerHandle {
  activeCleanups.push(() => {
    handle.cancel();
  });
  return handle;
}

async function occupyPort(host: string, port = 0): Promise<{ server: net.Server; port: number }> {
  const server = net.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen({ host, port, ...(host === '::1' ? { ipv6Only: true } : {}) }, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to get bound test server port');
  }

  activeCleanups.push(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  );

  return { server, port: address.port };
}

async function isIpv6LoopbackAvailable(): Promise<boolean> {
  const probe = net.createServer();
  try {
    await new Promise<void>((resolve, reject) => {
      probe.once('error', reject);
      probe.listen({ host: '::1', port: 0, ipv6Only: true }, () => {
        probe.off('error', reject);
        resolve();
      });
    });
    return true;
  } catch {
    return false;
  } finally {
    if (probe.listening) {
      await new Promise<void>((resolve) => probe.close(() => resolve()));
    }
  }
}

function httpGetText(url: string): Promise<{
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}> {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        resolve({
          statusCode: res.statusCode ?? 0,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    req.on('error', reject);
  });
}

describe('validateLoopbackRedirectUri', () => {
  it('accepts valid http loopback redirect URIs', () => {
    const ipv4 = validateLoopbackRedirectUri('http://127.0.0.1:4815/callback');
    expect(ipv4.host).toBe('127.0.0.1');
    expect(ipv4.port).toBe(4815);
    expect(ipv4.pathname).toBe('/callback');

    const localhost = validateLoopbackRedirectUri('http://LOCALHOST:8080/oauth/cb');
    expect(localhost.host).toBe('localhost');
    expect(localhost.port).toBe(8080);
    expect(localhost.pathname).toBe('/oauth/cb');

    const ipv6 = validateLoopbackRedirectUri('http://[::1]:9000');
    expect(ipv6.host).toBe('[::1]');
    expect(ipv6.port).toBe(9000);
    expect(ipv6.pathname).toBe('/');

    const defaultPort = validateLoopbackRedirectUri('http://127.0.0.1/callback');
    expect(defaultPort.port).toBe(80);
  });

  it('rejects non-http schemes, non-loopback hosts, userinfo, and invalid URLs', async () => {
    const invalidUris = [
      '',
      'not-a-url',
      'https://127.0.0.1:4815/callback',
      'ftp://localhost:4815/callback',
      'javascript:alert(1)',
      'http://example.com:4815/callback',
      'http://0.0.0.0:4815/callback',
      'http://127.0.0.2:4815/callback',
      'http://192.168.1.10:4815/callback',
      'http://localhost.localdomain:4815/callback',
      'http://user:pass@127.0.0.1:4815/callback',
    ];

    for (const uri of invalidUris) {
      expect(() => validateLoopbackRedirectUri(uri)).toThrowError(CallbackServerError);
      await expect(startCallbackServer({ redirectUri: uri })).rejects.toMatchObject({
        code: 'INVALID_REDIRECT_URI',
      });
    }
  });
});

describe('escapeHtml', () => {
  it('escapes all critical HTML characters', () => {
    expect(escapeHtml(`<script>alert("x")</script>&'test'`)).toBe(
      '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&amp;&#39;test&#39;',
    );
  });
});

describe('startCallbackServer', () => {
  it('rejects invalid timeoutMs options', async () => {
    for (const timeoutMs of [0, -100, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(
        startCallbackServer({
          redirectUri: 'http://127.0.0.1:0/callback',
          timeoutMs,
        }),
      ).rejects.toMatchObject({ code: 'INVALID_OPTIONS' });
    }
  });

  it('captures a successful OAuth callback with all query params and tears down cleanly', async () => {
    const handle = trackHandle(
      await startCallbackServer({
        redirectUri: 'http://127.0.0.1:0/callback',
      }),
    );

    expect(handle.port).toBeGreaterThan(0);
    expect(handle.redirectUri).toBe(`http://127.0.0.1:${handle.port}/callback`);

    const waitPromise = handle.waitForCallback();
    const callbackUrl = `${handle.redirectUri}?code=auth-code-123&state=state-xyz&iss=https%3A%2F%2Fidp.example&custom=val1`;

    const response = await httpGetText(callbackUrl);
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/html');
    expect(response.body).toContain('Authorization Callback Received');
    expect(response.body.toLowerCase()).toContain('close this browser tab');

    const result = await waitPromise;
    expect(callbackResultSchema.parse(result)).toEqual(result);
    expect(result.params).toEqual({
      code: 'auth-code-123',
      state: 'state-xyz',
      iss: 'https://idp.example',
      custom: 'val1',
    });
    expect(result.url).toBe(callbackUrl);
    expect(Date.parse(result.receivedAt)).not.toBeNaN();

    // Port should be immediately reusable after callback receipt.
    const rebound = trackHandle(
      await startCallbackServer({
        redirectUri: `http://127.0.0.1:${handle.port}/callback`,
      }),
    );
    expect(rebound.port).toBe(handle.port);
  });

  it('captures OAuth error callbacks and HTML-escapes reflected error text to prevent XSS', async () => {
    const handle = trackHandle(
      await startCallbackServer({
        redirectUri: 'http://127.0.0.1:0/callback',
      }),
    );

    const xssPayload = `<script>alert("xss")</script>&'<img>`;
    const waitPromise = handle.waitForCallback();

    const params = new URLSearchParams({
      error: 'access_denied',
      error_description: xssPayload,
      error_uri: 'javascript:alert(1)',
      state: 'state-err',
    });

    const response = await httpGetText(`${handle.redirectUri}?${params.toString()}`);
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('Authorization Failed');
    expect(response.body.toLowerCase()).toContain('close this browser tab');
    expect(response.body).not.toContain('<script>');
    expect(response.body).not.toContain('<img>');
    expect(response.body).not.toContain('<a href=');
    expect(response.body).toContain(
      '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;&amp;&#39;&lt;img&gt;',
    );

    const result = await waitPromise;
    expect(result.params).toEqual({
      error: 'access_denied',
      error_description: xssPayload,
      error_uri: 'javascript:alert(1)',
      state: 'state-err',
    });
  });

  it('ignores /favicon.ico, unrelated paths, and non-GET methods until the real callback arrives', async () => {
    const handle = trackHandle(
      await startCallbackServer({
        redirectUri: 'http://127.0.0.1:0/oidc/callback',
      }),
    );

    const waitPromise = handle.waitForCallback();
    const base = `http://127.0.0.1:${handle.port}`;

    const faviconRes = await httpGetText(`${base}/favicon.ico`);
    expect(faviconRes.statusCode).toBe(204);

    const notFoundRes = await httpGetText(`${base}/unrelated?code=wrong`);
    expect(notFoundRes.statusCode).toBe(404);

    const postStatus = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        `${base}/oidc/callback?code=post-ignored`,
        { method: 'POST' },
        (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode ?? 0));
        },
      );
      req.on('error', reject);
      req.end();
    });
    expect(postStatus).toBe(405);

    const realRes = await httpGetText(`${handle.redirectUri}?code=expected-code&state=s1`);
    expect(realRes.statusCode).toBe(200);

    const result = await waitPromise;
    expect(result.params).toEqual({
      code: 'expected-code',
      state: 's1',
    });
  });

  it('supports cancellation before and during waitForCallback and releases the port', async () => {
    const handle = trackHandle(
      await startCallbackServer({
        redirectUri: 'http://127.0.0.1:0/callback',
      }),
    );
    const boundPort = handle.port;

    const waitPromise = handle.waitForCallback();
    handle.cancel();
    // Idempotent second cancel call should not throw.
    handle.cancel();

    await expect(waitPromise).rejects.toMatchObject({
      name: 'CallbackServerError',
      code: 'CANCELLED',
    });

    // Port should be freed immediately.
    const rebound = trackHandle(
      await startCallbackServer({
        redirectUri: `http://127.0.0.1:${boundPort}/callback`,
      }),
    );
    expect(rebound.port).toBe(boundPort);

    // Calling cancel() before waitForCallback() must not emit an unhandled rejection.
    const preCancelled = trackHandle(
      await startCallbackServer({
        redirectUri: 'http://127.0.0.1:0/callback',
      }),
    );
    preCancelled.cancel();
    await expect(preCancelled.waitForCallback()).rejects.toMatchObject({ code: 'CANCELLED' });
  });

  it('rejects on timeout and tears down the server cleanly', async () => {
    const handle = trackHandle(
      await startCallbackServer({
        redirectUri: 'http://127.0.0.1:0/callback',
        timeoutMs: 50,
      }),
    );
    const boundPort = handle.port;

    await expect(handle.waitForCallback()).rejects.toMatchObject({
      name: 'CallbackServerError',
      code: 'TIMEOUT',
    });

    const rebound = trackHandle(
      await startCallbackServer({
        redirectUri: `http://127.0.0.1:${boundPort}/callback`,
      }),
    );
    expect(rebound.port).toBe(boundPort);
  });

  it('handles localhost dual-stack connections on 127.0.0.1 and ::1 when IPv6 is available', async () => {
    const v4Handle = trackHandle(
      await startCallbackServer({
        redirectUri: 'http://localhost:0/callback',
      }),
    );
    const v4Wait = v4Handle.waitForCallback();
    const v4Res = await httpGetText(`http://127.0.0.1:${v4Handle.port}/callback?code=ipv4-code`);
    expect(v4Res.statusCode).toBe(200);
    const v4Result = await v4Wait;
    expect(v4Result.params.code).toBe('ipv4-code');
    expect(v4Result.url).toBe(`http://localhost:${v4Handle.port}/callback?code=ipv4-code`);

    if (await isIpv6LoopbackAvailable()) {
      const v6Handle = trackHandle(
        await startCallbackServer({
          redirectUri: 'http://localhost:0/callback',
        }),
      );
      const v6Wait = v6Handle.waitForCallback();
      const v6Res = await httpGetText(`http://[::1]:${v6Handle.port}/callback?code=ipv6-code`);
      expect(v6Res.statusCode).toBe(200);
      const v6Result = await v6Wait;
      expect(v6Result.params.code).toBe('ipv6-code');

      const explicitV6Handle = trackHandle(
        await startCallbackServer({
          redirectUri: 'http://[::1]:0/callback',
        }),
      );
      const explicitWait = explicitV6Handle.waitForCallback();
      const explicitRes = await httpGetText(
        `http://[::1]:${explicitV6Handle.port}/callback?code=explicit-v6`,
      );
      expect(explicitRes.statusCode).toBe(200);
      expect((await explicitWait).params.code).toBe('explicit-v6');
    }
  });

  it('gracefully tolerates environments without IPv6 ::1 support when binding localhost', async () => {
    const originalListen = net.Server.prototype.listen;
    const listenSpy = vi.spyOn(net.Server.prototype, 'listen').mockImplementation(function (
      this: net.Server,
      ...args: unknown[]
    ) {
      const firstArg = args[0];
      if (
        typeof firstArg === 'object' &&
        firstArg !== null &&
        'host' in firstArg &&
        (firstArg as { host?: unknown }).host === '::1'
      ) {
        queueMicrotask(() => {
          const err = Object.assign(new Error('Address family not supported'), {
            code: 'EAFNOSUPPORT',
          });
          this.emit('error', err);
        });
        return this;
      }
      return originalListen.apply(this, args as Parameters<typeof originalListen>);
    });

    try {
      const handle = trackHandle(
        await startCallbackServer({
          redirectUri: 'http://localhost:0/callback',
        }),
      );
      const waitPromise = handle.waitForCallback();
      const response = await httpGetText(`http://127.0.0.1:${handle.port}/callback?code=v4-only`);
      expect(response.statusCode).toBe(200);
      const result = await waitPromise;
      expect(result.params.code).toBe('v4-only');
    } finally {
      listenSpy.mockRestore();
    }
  });

  it('maps EADDRINUSE to an actionable error naming the occupied port', async () => {
    const occupied = await occupyPort('127.0.0.1');

    await expect(
      startCallbackServer({
        redirectUri: `http://127.0.0.1:${occupied.port}/callback`,
      }),
    ).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(CallbackServerError);
      const cbErr = error as CallbackServerError;
      expect(cbErr.code).toBe('EADDRINUSE');
      expect(cbErr.port).toBe(occupied.port);
      expect(cbErr.message).toContain(String(occupied.port));
      return true;
    });

    await expect(
      startCallbackServer({
        redirectUri: `http://localhost:${occupied.port}/callback`,
      }),
    ).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(CallbackServerError);
      const cbErr = error as CallbackServerError;
      expect(cbErr.code).toBe('EADDRINUSE');
      expect(cbErr.message).toContain(String(occupied.port));
      return true;
    });

    if (await isIpv6LoopbackAvailable()) {
      const occupiedV6 = await occupyPort('::1');

      await expect(
        startCallbackServer({
          redirectUri: `http://localhost:${occupiedV6.port}/callback`,
        }),
      ).rejects.toSatisfy((error: unknown) => {
        expect(error).toBeInstanceOf(CallbackServerError);
        const cbErr = error as CallbackServerError;
        expect(cbErr.code).toBe('EADDRINUSE');
        expect(cbErr.message).toContain(String(occupiedV6.port));
        return true;
      });

      // Ensure 127.0.0.1 was also cleanly rolled back when ::1 failed with EADDRINUSE.
      const probeV4 = await occupyPort('127.0.0.1', occupiedV6.port);
      expect(probeV4.port).toBe(occupiedV6.port);
    }
  });
});
