import http from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import type { CallbackListenerHandle, CallbackResult } from '@oidc-playground/shared';
import { CallbackServerError } from './errors.js';
import { renderCallbackHtml } from './html.js';
import {
  type ParsedLoopbackRedirectUri,
  formatRedirectUriWithPort,
  validateLoopbackRedirectUri,
} from './redirect-uri.js';

/** Default timeout while waiting for the OAuth authorization callback (5 minutes). */
export const DEFAULT_CALLBACK_TIMEOUT_MS = 5 * 60 * 1000;

const IPV6_UNAVAILABLE_CODES = new Set([
  'EAFNOSUPPORT',
  'EADDRNOTAVAIL',
  'ENETUNREACH',
  'EPROTONOSUPPORT',
  'EINVAL',
]);

export interface StartCallbackServerOptions {
  readonly redirectUri: string;
  /** Maximum time in milliseconds to wait for a callback. Defaults to 300,000 ms (5 minutes). */
  readonly timeoutMs?: number;
}

export interface CallbackServerHandle extends CallbackListenerHandle {
  readonly port: number;
  readonly redirectUri: string;
  waitForCallback(): Promise<CallbackResult>;
  cancel(): void;
}

type SettlementState =
  | { readonly status: 'pending' }
  | { readonly status: 'settling' }
  | { readonly status: 'resolved'; readonly result: CallbackResult }
  | { readonly status: 'rejected'; readonly error: Error };

interface Waiter {
  readonly resolve: (result: CallbackResult) => void;
  readonly reject: (error: Error) => void;
}

function getErrnoCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

function formatErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function createEaddrInUseError(
  port: number,
  hostLabel: string,
  cause: unknown,
): CallbackServerError {
  return new CallbackServerError(
    'EADDRINUSE',
    `Port ${port} is already in use for loopback callback listener on ${hostLabel}. Stop the process using port ${port} or configure a different redirect URI port.`,
    { cause, port },
  );
}

function listenServer(server: http.Server, host: string, port: number): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const onError = (error: Error): void => {
      server.off('listening', onListening);
      reject(error);
    };

    const onListening = (): void => {
      server.off('error', onError);
      const address = server.address();
      if (!address || typeof address === 'string') {
        reject(new Error(`Unexpected server address for ${host}:${port}`));
        return;
      }
      resolve((address as AddressInfo).port);
    };

    server.once('error', onError);
    server.once('listening', onListening);
    server.listen({
      port,
      host,
      ...(host === '::1' ? { ipv6Only: true } : {}),
    });
  });
}

function teardownServers(
  servers: readonly http.Server[],
  sockets: Set<Socket>,
  destroySockets: boolean,
): void {
  if (destroySockets) {
    for (const socket of sockets) {
      socket.destroy();
    }
    sockets.clear();
  }

  for (const server of servers) {
    server.closeIdleConnections?.();
    if (destroySockets) {
      server.closeAllConnections?.();
    }
    if (server.listening) {
      server.close();
    }
  }
}

function closeServerAsync(server: http.Server): Promise<void> {
  server.closeAllConnections?.();
  if (!server.listening) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
}

function createTrackedHttpServer(
  requestHandler: http.RequestListener,
  sockets: Set<Socket>,
): http.Server {
  const server = http.createServer(requestHandler);
  server.keepAliveTimeout = 0;
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => {
      sockets.delete(socket);
    });
  });
  // Keep a post-startup error listener so late socket/server errors never become uncaught.
  server.on('error', () => {});
  return server;
}

async function bindSingleStack(
  host: '127.0.0.1' | '::1',
  hostLabel: string,
  port: number,
  requestHandler: http.RequestListener,
  sockets: Set<Socket>,
): Promise<{ servers: http.Server[]; boundPort: number }> {
  const server = createTrackedHttpServer(requestHandler, sockets);
  try {
    const boundPort = await listenServer(server, host, port);
    return { servers: [server], boundPort };
  } catch (error) {
    await closeServerAsync(server);
    if (getErrnoCode(error) === 'EADDRINUSE') {
      throw createEaddrInUseError(port, hostLabel, error);
    }
    throw new CallbackServerError(
      'LISTEN_FAILED',
      `Failed to start loopback callback listener on ${hostLabel}:${port}: ${formatErrorMessage(error)}`,
      { cause: error, port },
    );
  }
}

async function bindDualStackLocalhost(
  requestedPort: number,
  requestHandler: http.RequestListener,
  sockets: Set<Socket>,
): Promise<{ servers: http.Server[]; boundPort: number }> {
  const maxAttempts = requestedPort === 0 ? 3 : 1;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const ipv4Server = createTrackedHttpServer(requestHandler, sockets);
    let boundPort: number;
    try {
      boundPort = await listenServer(ipv4Server, '127.0.0.1', requestedPort);
    } catch (error) {
      await closeServerAsync(ipv4Server);
      if (getErrnoCode(error) === 'EADDRINUSE') {
        throw createEaddrInUseError(requestedPort, 'localhost (127.0.0.1)', error);
      }
      throw new CallbackServerError(
        'LISTEN_FAILED',
        `Failed to start loopback callback listener on localhost (127.0.0.1:${requestedPort}): ${formatErrorMessage(error)}`,
        { cause: error, port: requestedPort },
      );
    }

    const ipv6Server = createTrackedHttpServer(requestHandler, sockets);
    try {
      await listenServer(ipv6Server, '::1', boundPort);
      return { servers: [ipv4Server, ipv6Server], boundPort };
    } catch (error) {
      await closeServerAsync(ipv6Server);
      const code = getErrnoCode(error);
      if (code !== undefined && IPV6_UNAVAILABLE_CODES.has(code)) {
        // Environment lacks IPv6 ::1 loopback; continue reliably on IPv4 127.0.0.1.
        return { servers: [ipv4Server], boundPort };
      }

      await closeServerAsync(ipv4Server);
      if (code === 'EADDRINUSE') {
        if (requestedPort === 0 && attempt < maxAttempts) {
          continue;
        }
        throw createEaddrInUseError(boundPort, 'localhost (::1)', error);
      }

      throw new CallbackServerError(
        'LISTEN_FAILED',
        `Failed to start loopback callback listener on localhost ([::1]:${boundPort}): ${formatErrorMessage(error)}`,
        { cause: error, port: boundPort },
      );
    }
  }

  throw new CallbackServerError(
    'EADDRINUSE',
    'Unable to allocate a free dual-stack loopback port for localhost.',
  );
}

async function bindLoopbackServers(
  parsed: ParsedLoopbackRedirectUri,
  requestHandler: http.RequestListener,
  sockets: Set<Socket>,
): Promise<{ servers: http.Server[]; boundPort: number }> {
  if (parsed.host === '127.0.0.1') {
    return bindSingleStack('127.0.0.1', '127.0.0.1', parsed.port, requestHandler, sockets);
  }
  if (parsed.host === '[::1]') {
    return bindSingleStack('::1', '[::1]', parsed.port, requestHandler, sockets);
  }
  return bindDualStackLocalhost(parsed.port, requestHandler, sockets);
}

/**
 * Starts an on-demand loopback HTTP server to capture a single OAuth 2.0 / OIDC
 * authorization redirect callback, tearing down immediately upon receipt, timeout,
 * or cancellation.
 */
export async function startCallbackServer(
  options: StartCallbackServerOptions,
): Promise<CallbackServerHandle> {
  const parsed = validateLoopbackRedirectUri(options.redirectUri);
  const timeoutMs = options.timeoutMs ?? DEFAULT_CALLBACK_TIMEOUT_MS;

  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new CallbackServerError(
      'INVALID_OPTIONS',
      `Invalid timeoutMs "${timeoutMs}": must be a positive finite number.`,
    );
  }

  const sockets = new Set<Socket>();
  const waiters: Waiter[] = [];
  let state: SettlementState = { status: 'pending' };
  let servers: http.Server[] = [];
  let boundOrigin = '';
  let timeoutTimer: ReturnType<typeof setTimeout> | undefined;

  const rejectPending = (error: CallbackServerError): void => {
    if (state.status !== 'pending' && state.status !== 'settling') {
      return;
    }
    if (timeoutTimer !== undefined) {
      clearTimeout(timeoutTimer);
      timeoutTimer = undefined;
    }
    state = { status: 'rejected', error };
    teardownServers(servers, sockets, true);
    for (const waiter of waiters.splice(0)) {
      waiter.reject(error);
    }
  };

  const requestHandler: http.RequestListener = (req, res) => {
    let requestUrl: URL;
    try {
      requestUrl = new URL(req.url ?? '/', boundOrigin);
    } catch {
      res.writeHead(400, {
        'Content-Type': 'text/plain; charset=utf-8',
        Connection: 'close',
      });
      res.end('Bad Request');
      return;
    }

    if (requestUrl.pathname === '/favicon.ico' && parsed.pathname !== '/favicon.ico') {
      res.writeHead(204, { Connection: 'close' });
      res.end();
      return;
    }

    if (requestUrl.pathname !== parsed.pathname) {
      res.writeHead(404, {
        'Content-Type': 'text/plain; charset=utf-8',
        Connection: 'close',
      });
      res.end('Not Found');
      return;
    }

    if (req.method !== 'GET') {
      res.writeHead(405, {
        Allow: 'GET',
        'Content-Type': 'text/plain; charset=utf-8',
        Connection: 'close',
      });
      res.end('Method Not Allowed');
      return;
    }

    if (state.status !== 'pending') {
      res.writeHead(409, {
        'Content-Type': 'text/plain; charset=utf-8',
        Connection: 'close',
      });
      res.end('Callback already processed');
      return;
    }

    state = { status: 'settling' };

    const params = Object.fromEntries(requestUrl.searchParams.entries());
    const result: CallbackResult = {
      url: requestUrl.toString(),
      params,
      receivedAt: new Date().toISOString(),
    };
    const html = renderCallbackHtml(params);

    let settled = false;
    const finishSuccess = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      if (state.status !== 'settling') {
        return;
      }
      if (timeoutTimer !== undefined) {
        clearTimeout(timeoutTimer);
        timeoutTimer = undefined;
      }
      state = { status: 'resolved', result };
      teardownServers(servers, sockets, false);
      for (const waiter of waiters.splice(0)) {
        waiter.resolve(result);
      }
    };

    res.once('finish', finishSuccess);
    res.once('close', finishSuccess);
    res.once('error', finishSuccess);

    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      Pragma: 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
      Connection: 'close',
    });
    res.end(html, 'utf8');
  };

  const bound = await bindLoopbackServers(parsed, requestHandler, sockets);
  servers = bound.servers;
  const effectiveRedirectUri = formatRedirectUriWithPort(parsed, bound.boundPort);
  boundOrigin = new URL(effectiveRedirectUri).origin;

  timeoutTimer = setTimeout(() => {
    rejectPending(
      new CallbackServerError(
        'TIMEOUT',
        `Timed out waiting for OAuth callback after ${timeoutMs}ms.`,
        { port: bound.boundPort },
      ),
    );
  }, timeoutMs);

  return {
    port: bound.boundPort,
    redirectUri: effectiveRedirectUri,
    waitForCallback(): Promise<CallbackResult> {
      if (state.status === 'resolved') {
        return Promise.resolve(state.result);
      }
      if (state.status === 'rejected') {
        return Promise.reject(state.error);
      }
      return new Promise<CallbackResult>((resolve, reject) => {
        waiters.push({ resolve, reject });
      });
    },
    cancel(): void {
      rejectPending(new CallbackServerError('CANCELLED', 'Callback listener was cancelled.'));
    },
  };
}
