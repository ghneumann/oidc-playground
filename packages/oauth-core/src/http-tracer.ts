import { randomUUID } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import type { HttpTrace } from '@oidc-playground/shared';

export const DEFAULT_HTTP_TIMEOUT_MS = 15_000;
export const DEFAULT_MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

export type HttpRequestErrorCode =
  | 'INVALID_URL'
  | 'TIMEOUT'
  | 'ABORTED'
  | 'RESPONSE_TOO_LARGE'
  | 'NETWORK_ERROR';

export interface RawHttpTrace {
  method: string;
  url: string;
  requestHeaders: Record<string, string>;
  requestBody: string | null;
  responseStatus: number | null;
  responseHeaders: Record<string, string>;
  responseBody: string | null;
  durationMs: number;
  createdAt: string;
}

export interface HttpRequestOptions {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: string | null;
  allowInsecureTls?: boolean;
  timeoutMs?: number;
  maxResponseBytes?: number;
  signal?: AbortSignal;
}

export interface HttpRequestResult {
  status: number;
  headers: Record<string, string>;
  body: string;
  trace: RawHttpTrace;
}

export interface HttpTraceMetadata {
  id?: string;
  runId: string;
  runStepId: string;
  seq: number;
}

export class HttpRequestError extends Error {
  readonly code: HttpRequestErrorCode;
  readonly trace: RawHttpTrace;
  override readonly cause?: unknown;

  constructor(
    message: string,
    code: HttpRequestErrorCode,
    trace: RawHttpTrace,
    options?: { cause?: unknown },
  ) {
    super(message);
    this.name = 'HttpRequestError';
    this.code = code;
    this.trace = trace;
    if (options?.cause !== undefined) {
      this.cause = options.cause;
    }
  }
}

export function normalizeResponseHeaders(
  rawHeaders: http.IncomingHttpHeaders,
): Record<string, string> {
  const normalized: Record<string, string> = {};
  for (const [key, value] of Object.entries(rawHeaders)) {
    if (value === undefined) {
      continue;
    }
    normalized[key] = Array.isArray(value) ? value.join(', ') : value;
  }
  return normalized;
}

function hasHeaderCaseInsensitive(headers: Record<string, string>, name: string): boolean {
  const target = name.toLowerCase();
  return Object.keys(headers).some((key) => key.toLowerCase() === target);
}

export function buildTransportRequestOptions(
  parsedUrl: URL,
  method: string,
  headers: Record<string, string>,
  allowInsecureTls: boolean,
): http.RequestOptions | https.RequestOptions {
  const hostname =
    parsedUrl.hostname.startsWith('[') && parsedUrl.hostname.endsWith(']')
      ? parsedUrl.hostname.slice(1, -1)
      : parsedUrl.hostname;

  const baseOptions: http.RequestOptions = {
    protocol: parsedUrl.protocol,
    hostname,
    port: parsedUrl.port || undefined,
    path: `${parsedUrl.pathname}${parsedUrl.search}`,
    method,
    headers,
    agent: false,
  };

  if (parsedUrl.protocol === 'https:') {
    const httpsOptions: https.RequestOptions = {
      ...baseOptions,
      rejectUnauthorized: !allowInsecureTls,
    };
    return httpsOptions;
  }

  return baseOptions;
}

export function toHttpTrace(raw: RawHttpTrace, meta: HttpTraceMetadata): HttpTrace {
  return {
    id: meta.id ?? randomUUID(),
    runId: meta.runId,
    runStepId: meta.runStepId,
    seq: meta.seq,
    method: raw.method,
    url: raw.url,
    requestHeaders: { ...raw.requestHeaders },
    requestBody: raw.requestBody,
    responseStatus: raw.responseStatus,
    responseHeaders: { ...raw.responseHeaders },
    responseBody: raw.responseBody,
    durationMs: raw.durationMs,
    createdAt: raw.createdAt,
  };
}

export async function tracedHttpRequest(options: HttpRequestOptions): Promise<HttpRequestResult> {
  const method = options.method.toUpperCase();
  const requestBody = options.body ?? null;
  const allowInsecureTls = options.allowInsecureTls ?? false;
  const timeoutMs = options.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS;
  const maxResponseBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  const createdAt = new Date().toISOString();
  const startTime = performance.now();

  const requestHeaders: Record<string, string> = { ...(options.headers ?? {}) };
  if (requestBody !== null && !hasHeaderCaseInsensitive(requestHeaders, 'content-length')) {
    requestHeaders['Content-Length'] = String(Buffer.byteLength(requestBody, 'utf8'));
  }

  const makeTrace = (
    responseStatus: number | null,
    responseHeaders: Record<string, string>,
    responseBody: string | null,
  ): RawHttpTrace => ({
    method,
    url: options.url,
    requestHeaders: { ...requestHeaders },
    requestBody,
    responseStatus,
    responseHeaders,
    responseBody,
    durationMs: Math.max(0, Math.round(performance.now() - startTime)),
    createdAt,
  });

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(options.url);
  } catch (cause) {
    throw new HttpRequestError(
      `Invalid URL: "${options.url}"`,
      'INVALID_URL',
      makeTrace(null, {}, null),
      { cause },
    );
  }

  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new HttpRequestError(
      `Unsupported URL protocol "${parsedUrl.protocol}". Only http: and https: are supported.`,
      'INVALID_URL',
      makeTrace(null, {}, null),
    );
  }

  if (options.signal?.aborted) {
    throw new HttpRequestError('HTTP request was aborted', 'ABORTED', makeTrace(null, {}, null), {
      cause: options.signal.reason,
    });
  }

  return new Promise<HttpRequestResult>((resolve, reject) => {
    let settled = false;
    let responseStatus: number | null = null;
    let responseHeaders: Record<string, string> = {};
    let timeoutHandle: ReturnType<typeof setTimeout> | null = null;

    const cleanup = (): void => {
      if (timeoutHandle !== null) {
        clearTimeout(timeoutHandle);
        timeoutHandle = null;
      }
      if (options.signal) {
        options.signal.removeEventListener('abort', onAbort);
      }
    };

    const fail = (message: string, code: HttpRequestErrorCode, cause?: unknown): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(
        new HttpRequestError(message, code, makeTrace(responseStatus, responseHeaders, null), {
          cause,
        }),
      );
    };

    const succeed = (status: number, headers: Record<string, string>, body: string): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      const trace = makeTrace(status, headers, body);
      resolve({ status, headers, body, trace });
    };

    const transportOptions = buildTransportRequestOptions(
      parsedUrl,
      method,
      requestHeaders,
      allowInsecureTls,
    );

    const req =
      parsedUrl.protocol === 'https:'
        ? https.request(transportOptions as https.RequestOptions)
        : http.request(transportOptions);

    const onAbort = (): void => {
      fail('HTTP request was aborted', 'ABORTED', options.signal?.reason);
      req.destroy();
    };

    if (options.signal) {
      options.signal.addEventListener('abort', onAbort, { once: true });
    }

    if (timeoutMs > 0) {
      timeoutHandle = setTimeout(() => {
        fail(`HTTP request timed out after ${timeoutMs}ms`, 'TIMEOUT');
        req.destroy();
      }, timeoutMs);
    }

    req.on('response', (res) => {
      responseStatus = res.statusCode ?? null;
      responseHeaders = normalizeResponseHeaders(res.headers);

      const contentLengthHeader = res.headers['content-length'];
      if (typeof contentLengthHeader === 'string') {
        const declaredLength = Number.parseInt(contentLengthHeader, 10);
        if (Number.isFinite(declaredLength) && declaredLength > maxResponseBytes) {
          fail(
            `HTTP response Content-Length (${declaredLength} bytes) exceeds limit of ${maxResponseBytes} bytes`,
            'RESPONSE_TOO_LARGE',
          );
          res.destroy();
          req.destroy();
          return;
        }
      }

      const chunks: Buffer[] = [];
      let totalBytes = 0;

      res.on('data', (chunk: Buffer | string) => {
        if (settled) {
          return;
        }
        const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
        totalBytes += buf.length;
        if (totalBytes > maxResponseBytes) {
          fail(
            `HTTP response body exceeded limit of ${maxResponseBytes} bytes`,
            'RESPONSE_TOO_LARGE',
          );
          res.destroy();
          req.destroy();
          return;
        }
        chunks.push(buf);
      });

      res.on('aborted', () => {
        fail('HTTP response stream was aborted by remote peer', 'NETWORK_ERROR');
      });

      res.on('error', (err) => {
        fail(`HTTP response error: ${err.message}`, 'NETWORK_ERROR', err);
      });

      res.on('end', () => {
        if (settled) {
          return;
        }
        const body = Buffer.concat(chunks).toString('utf8');
        succeed(responseStatus ?? 0, responseHeaders, body);
      });
    });

    req.on('error', (err) => {
      fail(`HTTP request failed: ${err.message}`, 'NETWORK_ERROR', err);
    });

    if (requestBody !== null) {
      req.write(requestBody, 'utf8');
    }
    req.end();
  });
}
