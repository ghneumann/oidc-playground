import { timingSafeEqual } from 'node:crypto';
import type { AuthorizeStepConfig, CallbackResult, StepOutput } from '@oidc-playground/shared';
import {
  type PkceChallengeMethod,
  computeCodeChallenge,
  generateCodeVerifier,
  generateNonce,
  generateState,
} from './pkce.js';

export interface BuildAuthorizeRequestInput {
  authorizationEndpoint: string;
  clientId: string;
  redirectUri: string;
  defaultScopes?: string;
  config: AuthorizeStepConfig;
}

export interface AuthorizeRequestResult {
  authorizeUrl: string;
  params: Record<string, string>;
  state: string;
  nonce: string;
  codeVerifier?: string;
  codeChallenge?: string;
  codeChallengeMethod?: PkceChallengeMethod;
}

export interface AuthorizeCallbackEvaluation {
  status: 'succeeded' | 'failed';
  outputs: StepOutput;
  errorMessage: string | null;
}

function safeEqualStrings(expected: string, actual: string | undefined): boolean {
  if (typeof actual !== 'string') {
    return false;
  }
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(actual, 'utf8');
  if (a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(a, b);
}

/**
 * Builds an OAuth 2.0 / OIDC Authorization Request URL with optional PKCE
 * (`S256` / `plain` / `off`), standard OIDC parameters, `extraAuthParams`,
 * and optional literal overrides for `code_verifier`, `state`, and `nonce`.
 */
export function buildAuthorizeRequest(input: BuildAuthorizeRequestInput): AuthorizeRequestResult {
  let url: URL;
  try {
    url = new URL(input.authorizationEndpoint);
  } catch (cause) {
    throw new Error(`Invalid authorization_endpoint URL: "${input.authorizationEndpoint}"`, {
      cause,
    });
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(
      `Unsupported authorization_endpoint protocol "${url.protocol}". Expected http: or https:.`,
    );
  }

  const { config } = input;
  const effectiveScope = (
    config.scopes !== undefined ? config.scopes : (input.defaultScopes ?? '')
  ).trim();
  const state =
    config.stateOverride !== undefined && config.stateOverride.length > 0
      ? config.stateOverride
      : generateState();
  const nonce =
    config.nonceOverride !== undefined && config.nonceOverride.length > 0
      ? config.nonceOverride
      : generateNonce();

  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', input.clientId);
  url.searchParams.set('redirect_uri', input.redirectUri);

  if (effectiveScope.length > 0) {
    url.searchParams.set('scope', effectiveScope);
  }

  url.searchParams.set('state', state);
  url.searchParams.set('nonce', nonce);

  let codeVerifier: string | undefined;
  let codeChallenge: string | undefined;
  let codeChallengeMethod: PkceChallengeMethod | undefined;

  if (config.pkceMode !== 'off') {
    codeChallengeMethod = config.pkceMode;
    codeVerifier =
      config.codeVerifierOverride !== undefined && config.codeVerifierOverride.length > 0
        ? config.codeVerifierOverride
        : generateCodeVerifier();
    codeChallenge = computeCodeChallenge(codeVerifier, codeChallengeMethod);

    url.searchParams.set('code_challenge', codeChallenge);
    url.searchParams.set('code_challenge_method', codeChallengeMethod);
  }

  if (config.prompt && config.prompt.trim().length > 0) {
    url.searchParams.set('prompt', config.prompt.trim());
  }
  if (config.acrValues && config.acrValues.trim().length > 0) {
    url.searchParams.set('acr_values', config.acrValues.trim());
  }
  if (config.loginHint && config.loginHint.trim().length > 0) {
    url.searchParams.set('login_hint', config.loginHint.trim());
  }
  if (config.audience && config.audience.trim().length > 0) {
    url.searchParams.set('audience', config.audience.trim());
  }

  for (const [key, value] of Object.entries(config.extraAuthParams)) {
    url.searchParams.set(key, value);
  }

  const params: Record<string, string> = {};
  for (const [key, value] of url.searchParams.entries()) {
    params[key] = value;
  }

  return {
    authorizeUrl: url.toString(),
    params,
    state,
    nonce,
    ...(codeVerifier !== undefined ? { codeVerifier } : {}),
    ...(codeChallenge !== undefined ? { codeChallenge } : {}),
    ...(codeChallengeMethod !== undefined ? { codeChallengeMethod } : {}),
  };
}

/**
 * Evaluates a received loopback callback against the authorization request.
 * Always preserves full outputs (including `code`, `stateMatched`, `oauthError`,
 * and `callbackParams`) even on error or state mismatch for inspection.
 */
export function evaluateAuthorizeCallback(
  request: AuthorizeRequestResult,
  callback: CallbackResult,
): AuthorizeCallbackEvaluation {
  const returnedState = callback.params.state;
  const stateMatched = safeEqualStrings(request.state, returnedState);
  const code = callback.params.code;
  const oauthError = callback.params.error;
  const oauthErrorDescription = callback.params.error_description;

  const outputs: StepOutput = {
    authorizeUrl: request.authorizeUrl,
    state: request.state,
    stateMatched,
    nonce: request.nonce,
    callbackParams: { ...callback.params },
    ...(request.codeVerifier !== undefined ? { codeVerifier: request.codeVerifier } : {}),
    ...(request.codeChallenge !== undefined ? { codeChallenge: request.codeChallenge } : {}),
    ...(code !== undefined ? { code } : {}),
    ...(oauthError !== undefined ? { oauthError } : {}),
    ...(oauthErrorDescription !== undefined ? { oauthErrorDescription } : {}),
  };

  if (oauthError !== undefined && oauthError.length > 0) {
    const detail = oauthErrorDescription ? `: ${oauthErrorDescription}` : '';
    return {
      status: 'failed',
      outputs,
      errorMessage: `Authorization server returned OAuth error "${oauthError}"${detail}`,
    };
  }

  if (!stateMatched) {
    return {
      status: 'failed',
      outputs,
      errorMessage: `Authorization callback state mismatch: expected "${request.state}", received ${
        returnedState !== undefined ? `"${returnedState}"` : 'none'
      }`,
    };
  }

  if (code === undefined || code.length === 0) {
    return {
      status: 'failed',
      outputs,
      errorMessage: 'Authorization callback did not include an authorization code',
    };
  }

  return {
    status: 'succeeded',
    outputs,
    errorMessage: null,
  };
}
