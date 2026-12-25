import { CallbackServerError } from './errors.js';

export type LoopbackHost = '127.0.0.1' | 'localhost' | '[::1]';

const ALLOWED_LOOPBACK_HOSTS = new Set<string>(['127.0.0.1', 'localhost', '[::1]']);

export interface ParsedLoopbackRedirectUri {
  readonly url: URL;
  readonly host: LoopbackHost;
  readonly port: number;
  readonly pathname: string;
}

function isLoopbackHost(hostname: string): hostname is LoopbackHost {
  return ALLOWED_LOOPBACK_HOSTS.has(hostname);
}

/**
 * Validates that a redirect URI uses `http:` and an explicit loopback host
 * (`127.0.0.1`, `localhost`, or `[::1]`).
 */
export function validateLoopbackRedirectUri(redirectUri: string): ParsedLoopbackRedirectUri {
  if (typeof redirectUri !== 'string' || redirectUri.trim().length === 0) {
    throw new CallbackServerError(
      'INVALID_REDIRECT_URI',
      'Redirect URI must be a non-empty http:// loopback URL.',
    );
  }

  let url: URL;
  try {
    url = new URL(redirectUri);
  } catch (cause) {
    throw new CallbackServerError(
      'INVALID_REDIRECT_URI',
      `Invalid redirect URI "${redirectUri}": must be a valid http:// loopback URL.`,
      { cause },
    );
  }

  if (url.protocol !== 'http:') {
    throw new CallbackServerError(
      'INVALID_REDIRECT_URI',
      `Invalid redirect URI scheme "${url.protocol}": loopback callback listener only supports http://.`,
    );
  }

  if (url.username.length > 0 || url.password.length > 0) {
    throw new CallbackServerError(
      'INVALID_REDIRECT_URI',
      'Redirect URI must not contain username or password credentials.',
    );
  }

  if (!isLoopbackHost(url.hostname)) {
    throw new CallbackServerError(
      'INVALID_REDIRECT_URI',
      `Invalid redirect URI host "${url.hostname}": must be a loopback host (127.0.0.1, localhost, or [::1]).`,
    );
  }

  const port = url.port === '' ? 80 : Number(url.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new CallbackServerError(
      'INVALID_REDIRECT_URI',
      `Invalid redirect URI port "${url.port}": must be an integer between 0 and 65535.`,
    );
  }

  return {
    url,
    host: url.hostname,
    port,
    pathname: url.pathname || '/',
  };
}

/**
 * Returns a normalized redirect URI string updated with the actual bound port.
 */
export function formatRedirectUriWithPort(
  parsed: ParsedLoopbackRedirectUri,
  boundPort: number,
): string {
  const updated = new URL(parsed.url.toString());
  updated.port = boundPort === 80 ? '' : String(boundPort);
  return updated.toString();
}
