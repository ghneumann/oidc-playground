import type {
  RunContext,
  StepOutput,
  TokenAuthMethod,
  TokenExchangeStepConfig,
  TokenRefreshStepConfig,
} from '@oidc-playground/shared';
import { HttpRequestError, type RawHttpTrace, tracedHttpRequest } from './http-tracer.js';
import { describeMissingValueSource, resolveValueSource } from './value-source.js';

export interface TokenEndpointClientInfo {
  clientId: string;
  clientSecret: string | null;
  tokenAuthMethod: TokenAuthMethod;
  redirectUri: string;
}

export interface TokenRequestTransportOptions {
  allowInsecureTls?: boolean;
  timeoutMs?: number;
  maxResponseBytes?: number;
  signal?: AbortSignal;
}

export interface TokenExchangeInput {
  tokenEndpoint: string;
  client: TokenEndpointClientInfo;
  config: TokenExchangeStepConfig;
  runContext: RunContext;
  transport?: TokenRequestTransportOptions;
}

export interface TokenRefreshInput {
  tokenEndpoint: string;
  client: TokenEndpointClientInfo;
  config: TokenRefreshStepConfig;
  runContext: RunContext;
  transport?: TokenRequestTransportOptions;
}

export interface TokenRequestOutcome {
  status: 'succeeded' | 'failed' | 'cancelled';
  inputsResolved: Record<string, unknown>;
  outputs: StepOutput;
  trace: RawHttpTrace | null;
  errorMessage: string | null;
}

/**
 * Encodes a credential component using `application/x-www-form-urlencoded`
 * per RFC 6749 §2.3.1 before concatenating `client_id:client_secret` for HTTP Basic auth.
 */
export function formUrlEncodeComponent(value: string): string {
  return encodeURIComponent(value)
    .replace(/[!'()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/%20/g, '+');
}

/**
 * Builds an RFC 6749 §2.3.1 `Authorization: Basic ...` header value.
 */
export function encodeBasicAuthHeader(clientId: string, clientSecret: string): string {
  const encodedId = formUrlEncodeComponent(clientId);
  const encodedSecret = formUrlEncodeComponent(clientSecret);
  const credentials = Buffer.from(`${encodedId}:${encodedSecret}`, 'utf8').toString('base64');
  return `Basic ${credentials}`;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseTokenResponse(
  status: number,
  body: string,
): {
  status: 'succeeded' | 'failed';
  outputs: StepOutput;
  errorMessage: string | null;
} {
  let parsedJson: unknown;
  let isJson = false;

  if (body.trim().length > 0) {
    try {
      parsedJson = JSON.parse(body);
      isJson = true;
    } catch {
      isJson = false;
    }
  }

  const outputs: StepOutput = {};

  if (isJson && isPlainRecord(parsedJson)) {
    outputs.rawResponse = parsedJson;
    if (typeof parsedJson.access_token === 'string') {
      outputs.accessToken = parsedJson.access_token;
    }
    if (typeof parsedJson.refresh_token === 'string') {
      outputs.refreshToken = parsedJson.refresh_token;
    }
    if (typeof parsedJson.id_token === 'string') {
      outputs.idToken = parsedJson.id_token;
    }
    if (typeof parsedJson.token_type === 'string') {
      outputs.tokenType = parsedJson.token_type;
    }
    if (typeof parsedJson.expires_in === 'number' && Number.isFinite(parsedJson.expires_in)) {
      outputs.expiresIn = parsedJson.expires_in;
    }
    if (typeof parsedJson.scope === 'string') {
      outputs.scope = parsedJson.scope;
    }
    if (typeof parsedJson.error === 'string') {
      outputs.oauthError = parsedJson.error;
    }
    if (typeof parsedJson.error_description === 'string') {
      outputs.oauthErrorDescription = parsedJson.error_description;
    }
  } else {
    outputs.rawResponse = body;
  }

  const isSuccessStatus = status >= 200 && status < 300;
  if (!isSuccessStatus) {
    const errorSuffix = outputs.oauthError
      ? `: ${outputs.oauthError}${
          outputs.oauthErrorDescription ? ` (${outputs.oauthErrorDescription})` : ''
        }`
      : '';
    return {
      status: 'failed',
      outputs,
      errorMessage: `Token endpoint returned HTTP ${status}${errorSuffix}`,
    };
  }

  if (!isJson || !isPlainRecord(parsedJson)) {
    return {
      status: 'failed',
      outputs,
      errorMessage: 'Token endpoint returned HTTP 2xx with a non-JSON object response body',
    };
  }

  if (outputs.oauthError) {
    const detail = outputs.oauthErrorDescription ? ` (${outputs.oauthErrorDescription})` : '';
    return {
      status: 'failed',
      outputs,
      errorMessage: `Token endpoint returned OAuth error "${outputs.oauthError}"${detail}`,
    };
  }

  return {
    status: 'succeeded',
    outputs,
    errorMessage: null,
  };
}

function applyClientAuth(
  client: TokenEndpointClientInfo,
  headers: Record<string, string>,
  formParams: URLSearchParams,
): string | null {
  switch (client.tokenAuthMethod) {
    case 'none':
      formParams.set('client_id', client.clientId);
      return null;
    case 'client_secret_basic':
      if (client.clientSecret === null) {
        return 'Client is configured with tokenAuthMethod "client_secret_basic" but no client_secret is set';
      }
      headers.Authorization = encodeBasicAuthHeader(client.clientId, client.clientSecret);
      return null;
    case 'client_secret_post':
      if (client.clientSecret === null) {
        return 'Client is configured with tokenAuthMethod "client_secret_post" but no client_secret is set';
      }
      formParams.set('client_id', client.clientId);
      formParams.set('client_secret', client.clientSecret);
      return null;
  }
}

async function sendTokenRequest(
  tokenEndpoint: string,
  headers: Record<string, string>,
  formParams: URLSearchParams,
  inputsResolved: Record<string, unknown>,
  transport?: TokenRequestTransportOptions,
): Promise<TokenRequestOutcome> {
  try {
    const response = await tracedHttpRequest({
      method: 'POST',
      url: tokenEndpoint,
      headers,
      body: formParams.toString(),
      allowInsecureTls: transport?.allowInsecureTls,
      timeoutMs: transport?.timeoutMs,
      maxResponseBytes: transport?.maxResponseBytes,
      signal: transport?.signal,
    });

    const parsed = parseTokenResponse(response.status, response.body);
    return {
      status: parsed.status,
      inputsResolved,
      outputs: parsed.outputs,
      trace: response.trace,
      errorMessage: parsed.errorMessage,
    };
  } catch (err) {
    if (err instanceof HttpRequestError) {
      return {
        status: err.code === 'ABORTED' ? 'cancelled' : 'failed',
        inputsResolved,
        outputs: {},
        trace: err.trace,
        errorMessage: err.message,
      };
    }
    return {
      status: 'failed',
      inputsResolved,
      outputs: {},
      trace: null,
      errorMessage: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Executes an OAuth 2.0 Authorization Code Token Exchange (`grant_type=authorization_code`),
 * honoring `ValueSource` (`from_context` / `literal` / `omit`) for `code` and `code_verifier`,
 * applying `tokenAuthMethod` (`none` / `client_secret_basic` / `client_secret_post`), and
 * preserving raw non-JSON or OAuth error responses in `trace`.
 */
export async function exchangeAuthorizationCode(
  input: TokenExchangeInput,
): Promise<TokenRequestOutcome> {
  const { tokenEndpoint, client, config, runContext, transport } = input;
  const redirectUri = config.redirectUriOverride ?? client.redirectUri;

  const resolvedCode = resolveValueSource(config.code, runContext, 'code');
  const resolvedCodeVerifier = resolveValueSource(config.codeVerifier, runContext, 'codeVerifier');

  const inputsResolved: Record<string, unknown> = {
    tokenEndpoint,
    grantType: 'authorization_code',
    clientId: client.clientId,
    tokenAuthMethod: client.tokenAuthMethod,
    hasClientSecret: client.clientSecret !== null,
    redirectUri,
    code: {
      mode: resolvedCode.mode,
      included: resolvedCode.included,
      ...(resolvedCode.mode === 'from_context' && resolvedCode.fromStepId !== undefined
        ? { fromStepId: resolvedCode.fromStepId }
        : {}),
      ...(resolvedCode.included ? { value: resolvedCode.value } : {}),
    },
    codeVerifier: {
      mode: resolvedCodeVerifier.mode,
      included: resolvedCodeVerifier.included,
      ...(resolvedCodeVerifier.mode === 'from_context' &&
      resolvedCodeVerifier.fromStepId !== undefined
        ? { fromStepId: resolvedCodeVerifier.fromStepId }
        : {}),
      ...(resolvedCodeVerifier.included ? { value: resolvedCodeVerifier.value } : {}),
    },
    extraTokenParams: { ...config.extraTokenParams },
  };

  if (resolvedCode.missing) {
    return {
      status: 'failed',
      inputsResolved,
      outputs: {},
      trace: null,
      errorMessage: describeMissingValueSource('code', resolvedCode),
    };
  }

  // When codeVerifier uses an explicit fromStepId that did not produce a verifier,
  // fail loudly; when default from_context has no verifier (e.g. pkceMode: 'off'),
  // gracefully omit code_verifier from the form body.
  if (resolvedCodeVerifier.missing && resolvedCodeVerifier.fromStepId !== undefined) {
    return {
      status: 'failed',
      inputsResolved,
      outputs: {},
      trace: null,
      errorMessage: describeMissingValueSource('codeVerifier', resolvedCodeVerifier),
    };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/x-www-form-urlencoded',
    Accept: 'application/json',
  };
  const formParams = new URLSearchParams();
  formParams.set('grant_type', 'authorization_code');
  if (resolvedCode.included) {
    formParams.set('code', resolvedCode.value);
  }
  formParams.set('redirect_uri', redirectUri);
  if (resolvedCodeVerifier.included) {
    formParams.set('code_verifier', resolvedCodeVerifier.value);
  }

  const authError = applyClientAuth(client, headers, formParams);
  if (authError !== null) {
    return {
      status: 'failed',
      inputsResolved,
      outputs: {},
      trace: null,
      errorMessage: authError,
    };
  }

  for (const [key, value] of Object.entries(config.extraTokenParams)) {
    formParams.set(key, value);
  }

  return sendTokenRequest(tokenEndpoint, headers, formParams, inputsResolved, transport);
}

/**
 * Executes an OAuth 2.0 Refresh Token Grant (`grant_type=refresh_token`),
 * honoring `ValueSource` (`from_context` / `literal` / `omit`) for `refresh_token`,
 * applying `tokenAuthMethod`, and preserving raw responses in `trace`.
 */
export async function refreshAccessToken(input: TokenRefreshInput): Promise<TokenRequestOutcome> {
  const { tokenEndpoint, client, config, runContext, transport } = input;

  const resolvedRefreshToken = resolveValueSource(config.refreshToken, runContext, 'refreshToken');
  const scope = config.scope?.trim();

  const inputsResolved: Record<string, unknown> = {
    tokenEndpoint,
    grantType: 'refresh_token',
    clientId: client.clientId,
    tokenAuthMethod: client.tokenAuthMethod,
    hasClientSecret: client.clientSecret !== null,
    refreshToken: {
      mode: resolvedRefreshToken.mode,
      included: resolvedRefreshToken.included,
      ...(resolvedRefreshToken.mode === 'from_context' &&
      resolvedRefreshToken.fromStepId !== undefined
        ? { fromStepId: resolvedRefreshToken.fromStepId }
        : {}),
      ...(resolvedRefreshToken.included ? { value: resolvedRefreshToken.value } : {}),
    },
    ...(scope ? { scope } : {}),
    extraTokenParams: { ...config.extraTokenParams },
  };

  if (resolvedRefreshToken.missing) {
    return {
      status: 'failed',
      inputsResolved,
      outputs: {},
      trace: null,
      errorMessage: describeMissingValueSource('refreshToken', resolvedRefreshToken),
    };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/x-www-form-urlencoded',
    Accept: 'application/json',
  };
  const formParams = new URLSearchParams();
  formParams.set('grant_type', 'refresh_token');
  if (resolvedRefreshToken.included) {
    formParams.set('refresh_token', resolvedRefreshToken.value);
  }
  if (scope) {
    formParams.set('scope', scope);
  }

  const authError = applyClientAuth(client, headers, formParams);
  if (authError !== null) {
    return {
      status: 'failed',
      inputsResolved,
      outputs: {},
      trace: null,
      errorMessage: authError,
    };
  }

  for (const [key, value] of Object.entries(config.extraTokenParams)) {
    formParams.set(key, value);
  }

  return sendTokenRequest(tokenEndpoint, headers, formParams, inputsResolved, transport);
}
