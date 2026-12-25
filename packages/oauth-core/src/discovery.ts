import {
  type EffectiveEndpoints,
  type EndpointKey,
  type EndpointsOverride,
  type JwksDocument,
  type OidcDiscoveryDocument,
  jwksDocumentSchema,
  oidcDiscoveryDocumentSchema,
  resolveEffectiveEndpoints,
} from '@oidc-playground/shared';
import { HttpRequestError, type RawHttpTrace, tracedHttpRequest } from './http-tracer.js';

export const OIDC_DISCOVERY_WELL_KNOWN_PATH = '/.well-known/openid-configuration';

export type DiscoveryErrorCode =
  | 'INVALID_URL'
  | 'NETWORK_ERROR'
  | 'HTTP_ERROR'
  | 'INVALID_JSON'
  | 'INVALID_SCHEMA';

export interface DiscoveryFetchOptions {
  allowInsecureTls?: boolean;
  timeoutMs?: number;
  maxResponseBytes?: number;
  signal?: AbortSignal;
}

export interface FetchDiscoveryResult {
  discoveryUrl: string;
  document: OidcDiscoveryDocument;
  fetchedAt: string;
  trace: RawHttpTrace;
}

export interface FetchJwksResult {
  jwksUri: string;
  document: JwksDocument;
  fetchedAt: string;
  trace: RawHttpTrace;
}

export class DiscoveryError extends Error {
  readonly code: DiscoveryErrorCode;
  readonly url: string;
  readonly status: number | null;
  readonly trace: RawHttpTrace | null;
  override readonly cause?: unknown;

  constructor(
    message: string,
    code: DiscoveryErrorCode,
    url: string,
    options?: {
      status?: number | null;
      trace?: RawHttpTrace | null;
      cause?: unknown;
    },
  ) {
    super(message);
    this.name = 'DiscoveryError';
    this.code = code;
    this.url = url;
    this.status = options?.status ?? null;
    this.trace = options?.trace ?? null;
    if (options?.cause !== undefined) {
      this.cause = options.cause;
    }
  }
}

function validateHttpUrl(rawUrl: string, label: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch (cause) {
    throw new DiscoveryError(`Invalid ${label}: "${rawUrl}"`, 'INVALID_URL', rawUrl, { cause });
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new DiscoveryError(
      `Invalid ${label} protocol "${parsed.protocol}". Expected http: or https:.`,
      'INVALID_URL',
      rawUrl,
    );
  }
  return parsed;
}

/**
 * Builds the OIDC Discovery URL (`<issuer>/.well-known/openid-configuration`)
 * while cleanly handling trailing slashes and issuer path components.
 */
export function buildDiscoveryUrl(issuerUrl: string): string {
  const parsed = validateHttpUrl(issuerUrl, 'issuerUrl');
  const trimmedPath = parsed.pathname.replace(/\/+$/, '');
  const discoveryPath = trimmedPath.endsWith(OIDC_DISCOVERY_WELL_KNOWN_PATH)
    ? trimmedPath
    : `${trimmedPath}${OIDC_DISCOVERY_WELL_KNOWN_PATH}`;
  return `${parsed.origin}${discoveryPath}`;
}

export async function fetchDiscoveryDocument(
  issuerUrl: string,
  options?: DiscoveryFetchOptions,
): Promise<FetchDiscoveryResult> {
  const discoveryUrl = buildDiscoveryUrl(issuerUrl);

  let response: Awaited<ReturnType<typeof tracedHttpRequest>>;
  try {
    response = await tracedHttpRequest({
      method: 'GET',
      url: discoveryUrl,
      headers: { Accept: 'application/json' },
      allowInsecureTls: options?.allowInsecureTls,
      timeoutMs: options?.timeoutMs,
      maxResponseBytes: options?.maxResponseBytes,
      signal: options?.signal,
    });
  } catch (err) {
    if (err instanceof HttpRequestError) {
      throw new DiscoveryError(
        `Failed to fetch OIDC discovery document from ${discoveryUrl}: ${err.message}`,
        'NETWORK_ERROR',
        discoveryUrl,
        { status: err.trace.responseStatus, trace: err.trace, cause: err },
      );
    }
    throw err;
  }

  if (response.status < 200 || response.status >= 300) {
    throw new DiscoveryError(
      `OIDC discovery endpoint ${discoveryUrl} returned HTTP ${response.status}`,
      'HTTP_ERROR',
      discoveryUrl,
      { status: response.status, trace: response.trace },
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(response.body);
  } catch (cause) {
    throw new DiscoveryError(
      `OIDC discovery endpoint ${discoveryUrl} returned invalid JSON`,
      'INVALID_JSON',
      discoveryUrl,
      { status: response.status, trace: response.trace, cause },
    );
  }

  const parsed = oidcDiscoveryDocumentSchema.safeParse(parsedJson);
  if (!parsed.success) {
    throw new DiscoveryError(
      `OIDC discovery document from ${discoveryUrl} failed schema validation: ${parsed.error.message}`,
      'INVALID_SCHEMA',
      discoveryUrl,
      { status: response.status, trace: response.trace, cause: parsed.error },
    );
  }

  return {
    discoveryUrl,
    document: parsed.data,
    fetchedAt: new Date().toISOString(),
    trace: response.trace,
  };
}

export async function fetchJwksDocument(
  jwksUri: string,
  options?: DiscoveryFetchOptions,
): Promise<FetchJwksResult> {
  validateHttpUrl(jwksUri, 'jwks_uri');

  let response: Awaited<ReturnType<typeof tracedHttpRequest>>;
  try {
    response = await tracedHttpRequest({
      method: 'GET',
      url: jwksUri,
      headers: { Accept: 'application/json' },
      allowInsecureTls: options?.allowInsecureTls,
      timeoutMs: options?.timeoutMs,
      maxResponseBytes: options?.maxResponseBytes,
      signal: options?.signal,
    });
  } catch (err) {
    if (err instanceof HttpRequestError) {
      throw new DiscoveryError(
        `Failed to fetch JWKS from ${jwksUri}: ${err.message}`,
        'NETWORK_ERROR',
        jwksUri,
        { status: err.trace.responseStatus, trace: err.trace, cause: err },
      );
    }
    throw err;
  }

  if (response.status < 200 || response.status >= 300) {
    throw new DiscoveryError(
      `JWKS endpoint ${jwksUri} returned HTTP ${response.status}`,
      'HTTP_ERROR',
      jwksUri,
      { status: response.status, trace: response.trace },
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(response.body);
  } catch (cause) {
    throw new DiscoveryError(
      `JWKS endpoint ${jwksUri} returned invalid JSON`,
      'INVALID_JSON',
      jwksUri,
      { status: response.status, trace: response.trace, cause },
    );
  }

  const parsed = jwksDocumentSchema.safeParse(parsedJson);
  if (!parsed.success) {
    throw new DiscoveryError(
      `JWKS document from ${jwksUri} failed schema validation: ${parsed.error.message}`,
      'INVALID_SCHEMA',
      jwksUri,
      { status: response.status, trace: response.trace, cause: parsed.error },
    );
  }

  return {
    jwksUri,
    document: parsed.data,
    fetchedAt: new Date().toISOString(),
    trace: response.trace,
  };
}

export function resolveEndpoints(
  discoveryJson: OidcDiscoveryDocument | null,
  endpointsOverride: EndpointsOverride = {},
): EffectiveEndpoints {
  return resolveEffectiveEndpoints({
    discoveryJson,
    endpointsOverride,
  });
}

export function getRequiredEndpoint(endpoints: EffectiveEndpoints, key: EndpointKey): string {
  const endpoint = endpoints[key];
  if (!endpoint.url) {
    throw new Error(
      `Missing required endpoint "${key}". Fetch OIDC discovery or configure an endpoint override.`,
    );
  }
  return endpoint.url;
}

export { resolveEffectiveEndpoints };
