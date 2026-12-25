import { createHash, randomBytes } from 'node:crypto';

export const PKCE_VERIFIER_MIN_LENGTH = 43;
export const PKCE_VERIFIER_MAX_LENGTH = 128;
export const DEFAULT_PKCE_VERIFIER_LENGTH = 64;
export const DEFAULT_RANDOM_TOKEN_BYTES = 32;

const RFC7636_VERIFIER_REGEX = /^[A-Za-z0-9\-._~]{43,128}$/;

export type PkceChallengeMethod = 'S256' | 'plain';

export interface PkcePair {
  codeVerifier: string;
  codeChallenge: string;
  codeChallengeMethod: PkceChallengeMethod;
}

export function isValidCodeVerifier(verifier: string): boolean {
  return RFC7636_VERIFIER_REGEX.test(verifier);
}

/**
 * Generates a cryptographically random RFC 7636 §4.1 code_verifier
 * of length 43–128 using URL-safe base64url characters ([A-Za-z0-9_-]).
 */
export function generateCodeVerifier(length = DEFAULT_PKCE_VERIFIER_LENGTH): string {
  if (
    !Number.isInteger(length) ||
    length < PKCE_VERIFIER_MIN_LENGTH ||
    length > PKCE_VERIFIER_MAX_LENGTH
  ) {
    throw new RangeError(
      `code_verifier length must be an integer between ${PKCE_VERIFIER_MIN_LENGTH} and ${PKCE_VERIFIER_MAX_LENGTH}, got ${length}`,
    );
  }
  const byteCount = Math.ceil((length * 3) / 4);
  return randomBytes(byteCount).toString('base64url').slice(0, length);
}

/**
 * Computes an RFC 7636 §4.2 code_challenge from a code_verifier.
 */
export function computeCodeChallenge(
  codeVerifier: string,
  method: PkceChallengeMethod = 'S256',
): string {
  if (method === 'plain') {
    return codeVerifier;
  }
  return createHash('sha256').update(codeVerifier, 'utf8').digest('base64url');
}

export function generatePkcePair(
  method: PkceChallengeMethod = 'S256',
  verifierLength = DEFAULT_PKCE_VERIFIER_LENGTH,
): PkcePair {
  const codeVerifier = generateCodeVerifier(verifierLength);
  const codeChallenge = computeCodeChallenge(codeVerifier, method);
  return {
    codeVerifier,
    codeChallenge,
    codeChallengeMethod: method,
  };
}

function generateRandomUrlSafeToken(byteLength: number, label: string): string {
  if (!Number.isInteger(byteLength) || byteLength < 1) {
    throw new RangeError(`${label} byteLength must be a positive integer, got ${byteLength}`);
  }
  return randomBytes(byteLength).toString('base64url');
}

/**
 * Generates a cryptographically random URL-safe OAuth 2.0 `state` parameter.
 */
export function generateState(byteLength = DEFAULT_RANDOM_TOKEN_BYTES): string {
  return generateRandomUrlSafeToken(byteLength, 'state');
}

/**
 * Generates a cryptographically random URL-safe OIDC `nonce` parameter.
 */
export function generateNonce(byteLength = DEFAULT_RANDOM_TOKEN_BYTES): string {
  return generateRandomUrlSafeToken(byteLength, 'nonce');
}
