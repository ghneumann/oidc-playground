import type { HttpTrace } from '@oidc-playground/shared';

export const REDACTED_PLACEHOLDER = '[REDACTED]';

const SENSITIVE_BODY_FIELDS = new Set([
  'client_secret',
  'refresh_token',
  'access_token',
  'id_token',
  'code',
  'code_verifier',
]);

const SENSITIVE_HEADER_NAMES = new Set(['authorization', 'proxy-authorization']);

export interface BuildCurlOptions {
  /**
   * When true (default), redacts `Authorization` header tokens/Basic credentials
   * and sensitive form/JSON body fields (`client_secret`, `refresh_token`,
   * `access_token`, `id_token`, `code`, `code_verifier`).
   */
  redactSecrets?: boolean;
}

/**
 * Escapes an arbitrary string as a single POSIX shell argument using single-quote wrapping.
 * Any embedded single quotes are escaped as `'\''`.
 */
export function escapePosixShellArg(value: string): string {
  const sanitized = value.replace(/\0/g, '');
  return `'${sanitized.replace(/'/g, `'\\''`)}'`;
}

function getHeaderCaseInsensitive(
  headers: Readonly<Record<string, string>>,
  targetName: string,
): string | undefined {
  const lower = targetName.toLowerCase();
  for (const [key, val] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) {
      return val;
    }
  }
  return undefined;
}

function redactAuthorizationValue(value: string): string {
  const trimmed = value.trim();
  const match = /^(Bearer|Basic|DPoP)\s+/i.exec(trimmed);
  if (match?.[1]) {
    return `${match[1]} ${REDACTED_PLACEHOLDER}`;
  }
  return REDACTED_PLACEHOLDER;
}

function redactJsonValue(node: unknown): unknown {
  if (Array.isArray(node)) {
    return node.map((item) => redactJsonValue(item));
  }
  if (typeof node === 'object' && node !== null) {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(node)) {
      if (SENSITIVE_BODY_FIELDS.has(key.toLowerCase()) && val !== undefined && val !== null) {
        out[key] = REDACTED_PLACEHOLDER;
      } else {
        out[key] = redactJsonValue(val);
      }
    }
    return out;
  }
  return node;
}

function decodeFormComponentSafe(raw: string): string {
  try {
    return decodeURIComponent(raw.replace(/\+/g, ' '));
  } catch {
    return raw;
  }
}

function redactFormUrlEncodedBody(body: string): string {
  return body
    .split('&')
    .map((segment) => {
      if (segment.length === 0) {
        return segment;
      }
      const eqIndex = segment.indexOf('=');
      if (eqIndex === -1) {
        return segment;
      }
      const rawKey = segment.slice(0, eqIndex);
      const decodedKey = decodeFormComponentSafe(rawKey).toLowerCase();
      if (SENSITIVE_BODY_FIELDS.has(decodedKey)) {
        return `${rawKey}=${REDACTED_PLACEHOLDER}`;
      }
      return segment;
    })
    .join('&');
}

function redactRequestBody(body: string, headers: Readonly<Record<string, string>>): string {
  const contentType = (getHeaderCaseInsensitive(headers, 'content-type') ?? '').toLowerCase();
  const trimmed = body.trim();

  const looksJson =
    contentType.includes('application/json') ||
    contentType.includes('+json') ||
    (contentType === '' && (trimmed.startsWith('{') || trimmed.startsWith('[')));

  if (looksJson) {
    try {
      const parsed: unknown = JSON.parse(body);
      return JSON.stringify(redactJsonValue(parsed));
    } catch {
      // Fall through to form check if JSON parsing fails.
    }
  }

  const looksForm =
    contentType.includes('application/x-www-form-urlencoded') ||
    (contentType === '' && body.includes('=') && !body.includes('\n'));

  if (looksForm) {
    return redactFormUrlEncodedBody(body);
  }

  return body;
}

function redactUrlQueryParams(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    if (!url.search) {
      return rawUrl;
    }
    let changed = false;
    const keys = Array.from(new Set(url.searchParams.keys()));
    for (const key of keys) {
      if (SENSITIVE_BODY_FIELDS.has(key.toLowerCase())) {
        url.searchParams.set(key, REDACTED_PLACEHOLDER);
        changed = true;
      }
    }
    return changed ? url.toString() : rawUrl;
  } catch {
    return rawUrl;
  }
}

/**
 * Generates a POSIX shell-escaped `curl` command from an `HttpTrace`.
 * Redacts `Authorization` credentials and sensitive OAuth/OIDC parameters by default.
 */
export function buildCurlCommand(
  trace: Pick<HttpTrace, 'method' | 'url' | 'requestHeaders' | 'requestBody'>,
  options: BuildCurlOptions = {},
): string {
  const redactSecrets = options.redactSecrets ?? true;
  const method = trace.method.trim().toUpperCase() || 'GET';
  const targetUrl = redactSecrets ? redactUrlQueryParams(trace.url) : trace.url;

  const lines: string[] = [
    `curl -X ${escapePosixShellArg(method)} ${escapePosixShellArg(targetUrl)}`,
  ];

  for (const [headerName, headerValue] of Object.entries(trace.requestHeaders)) {
    const effectiveValue =
      redactSecrets && SENSITIVE_HEADER_NAMES.has(headerName.toLowerCase())
        ? redactAuthorizationValue(headerValue)
        : headerValue;
    lines.push(`  -H ${escapePosixShellArg(`${headerName}: ${effectiveValue}`)}`);
  }

  if (trace.requestBody !== null && trace.requestBody.length > 0) {
    const effectiveBody = redactSecrets
      ? redactRequestBody(trace.requestBody, trace.requestHeaders)
      : trace.requestBody;
    lines.push(`  --data-raw ${escapePosixShellArg(effectiveBody)}`);
  }

  return lines.join(' \\\n');
}
