import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import { httpTraceSchema } from '@oidc-playground/shared';
import { afterEach, describe, expect, it } from 'vitest';
import {
  HttpRequestError,
  buildTransportRequestOptions,
  toHttpTrace,
  tracedHttpRequest,
} from './http-tracer.js';

// Minimal DER ASN.1 helpers to create a self-signed X.509 certificate in pure Node
// without spawning openssl or checking private keys into the repository.
function derLen(len: number): Buffer {
  if (len < 0x80) {
    return Buffer.from([len]);
  }
  const bytes: number[] = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTlv(tag: number, value: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), derLen(value.length), value]);
}

function derSeq(items: Buffer[]): Buffer {
  return derTlv(0x30, Buffer.concat(items));
}

function derSet(items: Buffer[]): Buffer {
  return derTlv(0x31, Buffer.concat(items));
}

function derInt(value: Buffer): Buffer {
  const first = value[0] ?? 0;
  const padded = first >= 0x80 ? Buffer.concat([Buffer.from([0x00]), value]) : value;
  return derTlv(0x02, padded);
}

function derBitString(value: Buffer): Buffer {
  return derTlv(0x03, Buffer.concat([Buffer.from([0x00]), value]));
}

function derOid(bytes: number[]): Buffer {
  return derTlv(0x06, Buffer.from(bytes));
}

function derUtcTime(date: Date): Buffer {
  const pad = (n: number): string => String(n).padStart(2, '0');
  const yy = pad(date.getUTCFullYear() % 100);
  const mm = pad(date.getUTCMonth() + 1);
  const dd = pad(date.getUTCDate());
  const hh = pad(date.getUTCHours());
  const mi = pad(date.getUTCMinutes());
  const ss = pad(date.getUTCSeconds());
  return derTlv(0x17, Buffer.from(`${yy}${mm}${dd}${hh}${mi}${ss}Z`, 'ascii'));
}

function createSelfSignedTlsCredentials(): { key: string; cert: string } {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const spkiDer = publicKey.export({ type: 'spki', format: 'der' }) as Buffer;

  // sha256WithRSAEncryption: 1.2.840.113549.1.1.11
  const sha256RsaAlgId = derSeq([
    derOid([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b]),
    Buffer.from([0x05, 0x00]),
  ]);

  // CN=127.0.0.1 (OID 2.5.4.3)
  const commonName = derSeq([
    derSet([derSeq([derOid([0x55, 0x04, 0x03]), derTlv(0x0c, Buffer.from('127.0.0.1', 'utf8'))])]),
  ]);

  const now = new Date();
  const notBefore = new Date(now.getTime() - 60_000);
  const notAfter = new Date(now.getTime() + 86_400_000);

  // SAN extension (OID 2.5.29.17) with IPAddress 127.0.0.1 (tag 0x87)
  const sanValue = derSeq([derTlv(0x87, Buffer.from([127, 0, 0, 1]))]);
  const sanExt = derSeq([derOid([0x55, 0x1d, 0x11]), derTlv(0x04, sanValue)]);
  const extensions = derTlv(0xa3, derSeq([sanExt]));

  const tbsCertificate = derSeq([
    derTlv(0xa0, derInt(Buffer.from([0x02]))), // v3
    derInt(Buffer.from([0x01])), // serialNumber
    sha256RsaAlgId,
    commonName,
    derSeq([derUtcTime(notBefore), derUtcTime(notAfter)]),
    commonName,
    spkiDer,
    extensions,
  ]);

  const signature = sign('sha256', tbsCertificate, privateKey);
  const certDer = derSeq([tbsCertificate, sha256RsaAlgId, derBitString(signature)]);
  const certBase64 = certDer.toString('base64').replace(/(.{64})/g, '$1\n');
  const cert = `-----BEGIN CERTIFICATE-----\n${certBase64}\n-----END CERTIFICATE-----\n`;
  const key = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;

  return { key, cert };
}

describe('http-tracer', () => {
  const servers: Array<http.Server | https.Server> = [];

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

  async function startHttpServer(handler: http.RequestListener): Promise<string> {
    const server = http.createServer(handler);
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    return `http://127.0.0.1:${addr.port}`;
  }

  async function startHttpsServer(handler: http.RequestListener): Promise<string> {
    const creds = createSelfSignedTlsCredentials();
    const server = https.createServer(creds, handler);
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    return `https://127.0.0.1:${addr.port}`;
  }

  it('builds per-request transport options without global TLS state and strips IPv6 brackets', () => {
    const secureOpts = buildTransportRequestOptions(
      new URL('https://idp.example.com/token'),
      'POST',
      { Accept: 'application/json' },
      false,
    ) as https.RequestOptions;
    expect(secureOpts.rejectUnauthorized).toBe(true);
    expect(secureOpts.agent).toBe(false);

    const insecureOpts = buildTransportRequestOptions(
      new URL('https://[::1]:8443/token?foo=bar'),
      'GET',
      {},
      true,
    ) as https.RequestOptions;
    expect(insecureOpts.hostname).toBe('::1');
    expect(insecureOpts.path).toBe('/token?foo=bar');
    expect(insecureOpts.rejectUnauthorized).toBe(false);
    expect(insecureOpts.agent).toBe(false);
  });

  it('captures full HttpTrace for HTTP POST and validates against httpTraceSchema', async () => {
    const baseUrl = await startHttpServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        res.writeHead(201, {
          'Content-Type': 'application/json',
          'X-Echo-Method': req.method ?? '',
        });
        res.end(JSON.stringify({ received: body }));
      });
    });

    const result = await tracedHttpRequest({
      method: 'post',
      url: `${baseUrl}/echo?a=1`,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=authorization_code&code=abc',
    });

    expect(result.status).toBe(201);
    expect(result.headers['x-echo-method']).toBe('POST');
    expect(result.trace.method).toBe('POST');
    expect(result.trace.url).toBe(`${baseUrl}/echo?a=1`);
    expect(result.trace.requestHeaders['Content-Length']).toBe(
      String(Buffer.byteLength('grant_type=authorization_code&code=abc', 'utf8')),
    );
    expect(result.trace.requestBody).toBe('grant_type=authorization_code&code=abc');
    expect(result.trace.responseStatus).toBe(201);
    expect(result.trace.responseBody).toBe(
      JSON.stringify({ received: 'grant_type=authorization_code&code=abc' }),
    );
    expect(result.trace.durationMs).toBeGreaterThanOrEqual(0);

    const schemaTrace = toHttpTrace(result.trace, {
      runId: randomUUID(),
      runStepId: randomUUID(),
      seq: 0,
    });
    expect(() => httpTraceSchema.parse(schemaTrace)).not.toThrow();
  });

  it('applies allowInsecureTls per-request only without mutating NODE_TLS_REJECT_UNAUTHORIZED', async () => {
    const baseUrl = await startHttpsServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });

    const originalEnv = process.env.NODE_TLS_REJECT_UNAUTHORIZED;

    // 1. Default strict TLS must reject self-signed cert
    await expect(tracedHttpRequest({ method: 'GET', url: `${baseUrl}/health` })).rejects.toSatisfy(
      (err: unknown) => {
        return (
          err instanceof HttpRequestError &&
          err.code === 'NETWORK_ERROR' &&
          err.trace.responseStatus === null
        );
      },
    );
    expect(process.env.NODE_TLS_REJECT_UNAUTHORIZED).toBe(originalEnv);

    // 2. Per-request allowInsecureTls: true must succeed
    const insecureResult = await tracedHttpRequest({
      method: 'GET',
      url: `${baseUrl}/health`,
      allowInsecureTls: true,
    });
    expect(insecureResult.status).toBe(200);
    expect(JSON.parse(insecureResult.body)).toEqual({ ok: true });
    expect(process.env.NODE_TLS_REJECT_UNAUTHORIZED).toBe(originalEnv);

    // 3. Subsequent strict request must still reject (no socket pooling leak)
    await expect(
      tracedHttpRequest({
        method: 'GET',
        url: `${baseUrl}/health`,
        allowInsecureTls: false,
      }),
    ).rejects.toBeInstanceOf(HttpRequestError);
    expect(process.env.NODE_TLS_REJECT_UNAUTHORIZED).toBe(originalEnv);
  });

  it('enforces timeoutMs and captures trace metadata on timeout', async () => {
    const baseUrl = await startHttpServer((_req, res) => {
      const timer = setTimeout(() => {
        res.writeHead(200);
        res.end('too late');
      }, 500);
      res.on('close', () => clearTimeout(timer));
    });

    await expect(
      tracedHttpRequest({
        method: 'GET',
        url: `${baseUrl}/slow`,
        timeoutMs: 50,
      }),
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof HttpRequestError &&
        err.code === 'TIMEOUT' &&
        err.trace.url === `${baseUrl}/slow` &&
        err.trace.responseStatus === null
      );
    });
  });

  it('supports AbortSignal both before start and while in flight', async () => {
    const preAborted = new AbortController();
    preAborted.abort();

    await expect(
      tracedHttpRequest({
        method: 'GET',
        url: 'http://127.0.0.1:1/never',
        signal: preAborted.signal,
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof HttpRequestError && err.code === 'ABORTED',
    );

    const baseUrl = await startHttpServer((_req, res) => {
      const timer = setTimeout(() => {
        res.writeHead(200);
        res.end('late');
      }, 500);
      res.on('close', () => clearTimeout(timer));
    });

    const controller = new AbortController();
    setTimeout(() => controller.abort(), 30);

    await expect(
      tracedHttpRequest({
        method: 'GET',
        url: `${baseUrl}/abortable`,
        signal: controller.signal,
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof HttpRequestError && err.code === 'ABORTED',
    );
  });

  it('enforces maxResponseBytes for both Content-Length and chunked streams', async () => {
    const baseUrl = await startHttpServer((req, res) => {
      if (req.url === '/sized') {
        const payload = 'x'.repeat(200);
        res.writeHead(200, { 'Content-Length': String(payload.length) });
        res.end(payload);
        return;
      }
      res.writeHead(200, { 'Transfer-Encoding': 'chunked' });
      res.write('a'.repeat(80));
      res.write('b'.repeat(80));
      res.end();
    });

    await expect(
      tracedHttpRequest({
        method: 'GET',
        url: `${baseUrl}/sized`,
        maxResponseBytes: 100,
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof HttpRequestError &&
        err.code === 'RESPONSE_TOO_LARGE' &&
        err.trace.responseStatus === 200,
    );

    await expect(
      tracedHttpRequest({
        method: 'GET',
        url: `${baseUrl}/chunked`,
        maxResponseBytes: 100,
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof HttpRequestError &&
        err.code === 'RESPONSE_TOO_LARGE' &&
        err.trace.responseStatus === 200,
    );
  });

  it('rejects invalid URLs and non-http(s) protocols with INVALID_URL', async () => {
    await expect(tracedHttpRequest({ method: 'GET', url: 'not a valid url' })).rejects.toSatisfy(
      (err: unknown) => err instanceof HttpRequestError && err.code === 'INVALID_URL',
    );

    await expect(tracedHttpRequest({ method: 'GET', url: 'file:///etc/passwd' })).rejects.toSatisfy(
      (err: unknown) => err instanceof HttpRequestError && err.code === 'INVALID_URL',
    );
  });

  it('captures trace metadata on network connection errors', async () => {
    // Bind and immediately close an ephemeral server to obtain an unused loopback port
    const server = http.createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    await new Promise<void>((resolve) => server.close(() => resolve()));

    await expect(
      tracedHttpRequest({
        method: 'POST',
        url: `http://127.0.0.1:${port}/token`,
        body: 'grant_type=refresh_token',
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof HttpRequestError &&
        err.code === 'NETWORK_ERROR' &&
        err.trace.method === 'POST' &&
        err.trace.requestBody === 'grant_type=refresh_token' &&
        err.trace.responseStatus === null,
    );
  });
});
