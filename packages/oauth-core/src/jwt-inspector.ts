import { createHash, timingSafeEqual } from 'node:crypto';
import type {
  JwksDocument,
  JwtClaimCheck,
  JwtInspectionResult,
  JwtTimestamps,
  JwtTokenKind,
} from '@oidc-playground/shared';
import { type JSONWebKeySet, createLocalJWKSet, errors, jwtVerify } from 'jose';

export const DEFAULT_CLOCK_SKEW_SECONDS = 60;

export const ALLOWED_ASYMMETRIC_JWS_ALGORITHMS = [
  'RS256',
  'RS384',
  'RS512',
  'PS256',
  'PS384',
  'PS512',
  'ES256',
  'ES384',
  'ES512',
  'EdDSA',
] as const;

const BASE64URL_SEGMENT_REGEX = /^[A-Za-z0-9_-]+$/;
const BASE64URL_OPTIONAL_SEGMENT_REGEX = /^[A-Za-z0-9_-]*$/;

export interface DecodedCompactJws {
  compact: string;
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
  signature: string;
}

export interface InspectJwtOptions {
  token: string;
  tokenKind?: JwtTokenKind;
  expectedIssuer?: string;
  expectedClientId?: string;
  expectedNonce?: string;
  accessTokenForAtHash?: string;
  clockSkewSeconds?: number;
  now?: Date | number;
  jwks?: JwksDocument | null;
  missingJwksReason?: string;
  refreshJwks?: () => Promise<JwksDocument | null>;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function decodeBase64UrlJsonObject(segment: string): Record<string, unknown> | null {
  if (segment.length === 0 || segment.length % 4 === 1 || !BASE64URL_SEGMENT_REGEX.test(segment)) {
    return null;
  }
  try {
    const json = Buffer.from(segment, 'base64url').toString('utf8');
    const parsed: unknown = JSON.parse(json);
    return isPlainRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Detects and decodes a Compact JWS (`header.payload.signature`).
 * Returns `null` if the string is an opaque token or not a valid 3-segment JWS
 * with JSON object header and payload.
 */
export function decodeCompactJws(token: string): DecodedCompactJws | null {
  const compact = token.trim();
  const parts = compact.split('.');
  if (parts.length !== 3) {
    return null;
  }

  const [headerPart, payloadPart, signaturePart] = parts;
  if (
    headerPart === undefined ||
    payloadPart === undefined ||
    signaturePart === undefined ||
    signaturePart.length % 4 === 1 ||
    !BASE64URL_OPTIONAL_SEGMENT_REGEX.test(signaturePart)
  ) {
    return null;
  }

  const header = decodeBase64UrlJsonObject(headerPart);
  const payload = decodeBase64UrlJsonObject(payloadPart);
  if (!header || !payload) {
    return null;
  }

  return {
    compact,
    header,
    payload,
    signature: signaturePart,
  };
}

export function isCompactJws(token: string): boolean {
  return decodeCompactJws(token) !== null;
}

export function resolveHashAlgorithmForJwsAlg(alg: string): 'sha256' | 'sha384' | 'sha512' | null {
  switch (alg) {
    case 'RS256':
    case 'PS256':
    case 'ES256':
    case 'HS256':
      return 'sha256';
    case 'RS384':
    case 'PS384':
    case 'ES384':
    case 'HS384':
      return 'sha384';
    case 'RS512':
    case 'PS512':
    case 'ES512':
    case 'HS512':
    case 'EdDSA':
      return 'sha512';
    default:
      return null;
  }
}

/**
 * Computes the OIDC Core §3.1.3.6 `at_hash` value:
 * base64url(left-most half of HASH(ASCII(access_token))).
 */
export function computeAtHash(accessToken: string, alg: string): string {
  const hashAlg = resolveHashAlgorithmForJwsAlg(alg);
  if (!hashAlg) {
    throw new Error(`Unsupported JWS algorithm "${alg}" for at_hash computation`);
  }
  const digest = createHash(hashAlg).update(accessToken, 'ascii').digest();
  const leftHalf = digest.subarray(0, digest.length / 2);
  return leftHalf.toString('base64url');
}

function safeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

export function verifyAtHash(accessToken: string, alg: string, actualAtHash: string): boolean {
  const expected = computeAtHash(accessToken, alg);
  return safeEqualStrings(expected, actualAtHash);
}

function numericDateToIso(value: unknown): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  const date = new Date(value * 1000);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return date.toISOString();
}

function extractTimestamps(payload: Record<string, unknown>, nowSeconds: number): JwtTimestamps {
  const exp = typeof payload.exp === 'number' && Number.isFinite(payload.exp) ? payload.exp : null;
  return {
    iat: numericDateToIso(payload.iat),
    nbf: numericDateToIso(payload.nbf),
    exp: numericDateToIso(payload.exp),
    authTime: numericDateToIso(payload.auth_time),
    isExpired: exp !== null ? nowSeconds >= exp : null,
  };
}

interface SignatureVerificationOutcome {
  signatureVerified: boolean | null;
  check: JwtClaimCheck;
  error: string | null;
}

async function verifySignatureAgainstJwks(
  compactToken: string,
  jwks: JwksDocument,
  nowDate: Date,
  clockSkewSeconds: number,
): Promise<
  | { status: 'verified' }
  | { status: 'no_matching_key'; error: Error }
  | { status: 'failed'; error: Error }
> {
  try {
    const jwkSet = createLocalJWKSet(jwks as JSONWebKeySet);
    await jwtVerify(compactToken, jwkSet, {
      algorithms: [...ALLOWED_ASYMMETRIC_JWS_ALGORITHMS],
      currentDate: nowDate,
      clockTolerance: clockSkewSeconds,
    });
    return { status: 'verified' };
  } catch (err) {
    // In jose, jwtVerify runs JWS cryptographic signature verification BEFORE
    // validating JWT claims (exp/nbf). Thus JWTExpired and JWTClaimValidationFailed
    // confirm the cryptographic signature is valid while claim checks report expiry/nbf.
    if (err instanceof errors.JWTExpired || err instanceof errors.JWTClaimValidationFailed) {
      return { status: 'verified' };
    }
    if (err instanceof errors.JWKSNoMatchingKey) {
      return { status: 'no_matching_key', error: err };
    }
    return {
      status: 'failed',
      error: err instanceof Error ? err : new Error(String(err)),
    };
  }
}

async function evaluateSignature(
  decoded: DecodedCompactJws,
  algorithm: string | null,
  signingKeyId: string | null,
  options: InspectJwtOptions,
  nowDate: Date,
  clockSkewSeconds: number,
): Promise<SignatureVerificationOutcome> {
  if (!algorithm || algorithm.toLowerCase() === 'none') {
    return {
      signatureVerified: false,
      check: {
        claim: 'signature',
        status: 'fail',
        message: `Disallowed or missing JWS algorithm "${algorithm ?? 'missing'}"`,
        actual: algorithm ?? 'missing',
      },
      error: null,
    };
  }

  if (decoded.signature.length === 0) {
    return {
      signatureVerified: false,
      check: {
        claim: 'signature',
        status: 'fail',
        message: 'JWT has an empty signature segment',
      },
      error: null,
    };
  }

  if (!(ALLOWED_ASYMMETRIC_JWS_ALGORITHMS as readonly string[]).includes(algorithm)) {
    return {
      signatureVerified: false,
      check: {
        claim: 'signature',
        status: 'fail',
        message: `Algorithm "${algorithm}" is not an allowed asymmetric JWS algorithm for JWKS verification`,
        actual: algorithm,
      },
      error: null,
    };
  }

  let activeJwks = options.jwks ?? null;
  let hasRefreshed = false;

  if ((!activeJwks || activeJwks.keys.length === 0) && options.refreshJwks) {
    hasRefreshed = true;
    try {
      activeJwks = await options.refreshJwks();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        signatureVerified: null,
        check: {
          claim: 'signature',
          status: 'fail',
          message: `Failed to fetch JWKS for signature verification: ${msg}`,
        },
        error: `Failed to fetch JWKS: ${msg}`,
      };
    }
  }

  if (!activeJwks) {
    return {
      signatureVerified: null,
      check: {
        claim: 'signature',
        status: 'skipped',
        message:
          options.missingJwksReason !== undefined && options.missingJwksReason.length > 0
            ? options.missingJwksReason
            : 'No JWKS provided for signature verification',
      },
      error: null,
    };
  }

  if (activeJwks.keys.length === 0) {
    return {
      signatureVerified: false,
      check: {
        claim: 'signature',
        status: 'fail',
        message: 'JWKS contains no signing keys',
      },
      error: null,
    };
  }

  const keyInfo = signingKeyId
    ? ` (kid="${signingKeyId}", alg="${algorithm}")`
    : ` (alg="${algorithm}")`;

  let attempt = await verifySignatureAgainstJwks(
    decoded.compact,
    activeJwks,
    nowDate,
    clockSkewSeconds,
  );

  if (attempt.status === 'no_matching_key' && !hasRefreshed && options.refreshJwks) {
    hasRefreshed = true;
    try {
      const refreshedJwks = await options.refreshJwks();
      if (refreshedJwks && refreshedJwks.keys.length > 0) {
        attempt = await verifySignatureAgainstJwks(
          decoded.compact,
          refreshedJwks,
          nowDate,
          clockSkewSeconds,
        );
        if (attempt.status === 'verified') {
          return {
            signatureVerified: true,
            check: {
              claim: 'signature',
              status: 'pass',
              message: `Signature verified against refreshed JWKS${keyInfo}`,
              actual: algorithm,
            },
            error: null,
          };
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        signatureVerified: false,
        check: {
          claim: 'signature',
          status: 'fail',
          message: `No matching key in cached JWKS${keyInfo} and JWKS refresh failed: ${msg}`,
        },
        error: `JWKS refresh failed: ${msg}`,
      };
    }
  }

  if (attempt.status === 'verified') {
    return {
      signatureVerified: true,
      check: {
        claim: 'signature',
        status: 'pass',
        message: `Signature verified against JWKS${keyInfo}`,
        actual: algorithm,
      },
      error: null,
    };
  }

  if (attempt.status === 'no_matching_key') {
    const suffix = hasRefreshed ? ' (after JWKS refresh)' : '';
    return {
      signatureVerified: false,
      check: {
        claim: 'signature',
        status: 'fail',
        message: `No matching signing key found in JWKS${keyInfo}${suffix}`,
      },
      error: null,
    };
  }

  return {
    signatureVerified: false,
    check: {
      claim: 'signature',
      status: 'fail',
      message: `Signature verification failed${keyInfo}: ${attempt.error.message}`,
    },
    error: null,
  };
}

function evaluateIssuerCheck(
  payload: Record<string, unknown>,
  tokenKind: JwtTokenKind,
  expectedIssuer?: string,
): JwtClaimCheck {
  const actual = typeof payload.iss === 'string' ? payload.iss : undefined;

  if (expectedIssuer === undefined) {
    if (actual !== undefined) {
      return {
        claim: 'iss',
        status: 'skipped',
        message: 'No expected issuer provided for comparison',
        actual,
      };
    }
    return {
      claim: 'iss',
      status: tokenKind === 'id_token' ? 'fail' : 'skipped',
      message:
        tokenKind === 'id_token'
          ? 'Missing required "iss" claim in ID token'
          : 'No "iss" claim and no expected issuer provided',
    };
  }

  if (actual === undefined) {
    return {
      claim: 'iss',
      status: 'fail',
      message: 'Missing "iss" claim',
      expected: expectedIssuer,
    };
  }

  if (actual === expectedIssuer) {
    return {
      claim: 'iss',
      status: 'pass',
      message: 'Issuer matches expected server issuer',
      expected: expectedIssuer,
      actual,
    };
  }

  return {
    claim: 'iss',
    status: 'fail',
    message: 'Issuer does not match expected server issuer',
    expected: expectedIssuer,
    actual,
  };
}

function extractAudienceList(aud: unknown): string[] | null {
  if (typeof aud === 'string') {
    return aud.length > 0 ? [aud] : null;
  }
  if (Array.isArray(aud) && aud.length > 0 && aud.every((entry) => typeof entry === 'string')) {
    return aud;
  }
  return null;
}

function evaluateAudienceAndAzpChecks(
  payload: Record<string, unknown>,
  tokenKind: JwtTokenKind,
  expectedClientId?: string,
): [JwtClaimCheck, JwtClaimCheck] {
  const audList = extractAudienceList(payload.aud);
  const audActual = audList ? audList.join(', ') : undefined;

  let audCheck: JwtClaimCheck;
  if (expectedClientId === undefined) {
    if (audList !== null) {
      audCheck = {
        claim: 'aud',
        status: 'skipped',
        message: 'No expected client_id provided for audience check',
        actual: audActual,
      };
    } else {
      audCheck = {
        claim: 'aud',
        status: tokenKind === 'id_token' ? 'fail' : 'skipped',
        message:
          tokenKind === 'id_token'
            ? 'Missing or invalid required "aud" claim in ID token'
            : 'No "aud" claim and no expected client_id provided',
      };
    }
  } else if (audList === null) {
    audCheck = {
      claim: 'aud',
      status: 'fail',
      message: 'Missing or invalid "aud" claim',
      expected: expectedClientId,
    };
  } else if (audList.includes(expectedClientId)) {
    audCheck = {
      claim: 'aud',
      status: 'pass',
      message: 'Audience contains expected client_id',
      expected: expectedClientId,
      actual: audActual,
    };
  } else if (tokenKind === 'access_token') {
    audCheck = {
      claim: 'aud',
      status: 'warn',
      message: 'Access token "aud" does not contain client_id (may target an API resource)',
      expected: expectedClientId,
      actual: audActual,
    };
  } else {
    audCheck = {
      claim: 'aud',
      status: 'fail',
      message: 'Audience does not contain expected client_id',
      expected: expectedClientId,
      actual: audActual,
    };
  }

  const azp = typeof payload.azp === 'string' ? payload.azp : undefined;
  const hasMultipleAudiences = audList !== null && audList.length > 1;

  let azpCheck: JwtClaimCheck;
  if (azp !== undefined) {
    if (expectedClientId === undefined) {
      azpCheck = {
        claim: 'azp',
        status: 'skipped',
        message: 'No expected client_id provided for "azp" check',
        actual: azp,
      };
    } else if (azp === expectedClientId) {
      azpCheck = {
        claim: 'azp',
        status: 'pass',
        message: 'Authorized party ("azp") matches expected client_id',
        expected: expectedClientId,
        actual: azp,
      };
    } else {
      azpCheck = {
        claim: 'azp',
        status: 'fail',
        message: 'Authorized party ("azp") does not match expected client_id',
        expected: expectedClientId,
        actual: azp,
      };
    }
  } else if (hasMultipleAudiences && tokenKind === 'id_token') {
    azpCheck = {
      claim: 'azp',
      status: 'warn',
      message: 'ID token has multiple audiences ("aud") but no "azp" claim (OIDC Core §3.1.3.7)',
      ...(expectedClientId !== undefined ? { expected: expectedClientId } : {}),
    };
  } else {
    azpCheck = {
      claim: 'azp',
      status: 'skipped',
      message: '"azp" claim is not present',
    };
  }

  return [audCheck, azpCheck];
}

function evaluateExpCheck(
  payload: Record<string, unknown>,
  tokenKind: JwtTokenKind,
  nowSeconds: number,
  clockSkewSeconds: number,
): JwtClaimCheck {
  if (payload.exp === undefined) {
    return {
      claim: 'exp',
      status: tokenKind === 'id_token' ? 'fail' : 'warn',
      message: 'Missing "exp" claim',
    };
  }
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
    return {
      claim: 'exp',
      status: 'fail',
      message: 'Invalid non-numeric "exp" claim',
    };
  }

  const expIso = numericDateToIso(payload.exp) ?? String(payload.exp);
  if (nowSeconds < payload.exp) {
    return {
      claim: 'exp',
      status: 'pass',
      message: 'Token has not expired',
      actual: expIso,
    };
  }

  const expiredBy = Math.round(nowSeconds - payload.exp);
  if (nowSeconds < payload.exp + clockSkewSeconds) {
    return {
      claim: 'exp',
      status: 'pass',
      message: `Token expired ${expiredBy}s ago, within ${clockSkewSeconds}s clock skew tolerance`,
      actual: expIso,
    };
  }

  return {
    claim: 'exp',
    status: 'fail',
    message: `Token is expired (expired ${expiredBy}s ago, exceeding ${clockSkewSeconds}s clock skew tolerance)`,
    actual: expIso,
  };
}

function evaluateNbfCheck(
  payload: Record<string, unknown>,
  nowSeconds: number,
  clockSkewSeconds: number,
): JwtClaimCheck {
  if (payload.nbf === undefined) {
    return {
      claim: 'nbf',
      status: 'skipped',
      message: '"nbf" claim is not present',
    };
  }
  if (typeof payload.nbf !== 'number' || !Number.isFinite(payload.nbf)) {
    return {
      claim: 'nbf',
      status: 'fail',
      message: 'Invalid non-numeric "nbf" claim',
    };
  }

  const nbfIso = numericDateToIso(payload.nbf) ?? String(payload.nbf);
  if (nowSeconds >= payload.nbf) {
    return {
      claim: 'nbf',
      status: 'pass',
      message: 'Token is active ("nbf" has passed)',
      actual: nbfIso,
    };
  }

  const futureBy = Math.round(payload.nbf - nowSeconds);
  if (nowSeconds + clockSkewSeconds >= payload.nbf) {
    return {
      claim: 'nbf',
      status: 'pass',
      message: `Token "nbf" is ${futureBy}s in the future, within ${clockSkewSeconds}s clock skew tolerance`,
      actual: nbfIso,
    };
  }

  return {
    claim: 'nbf',
    status: 'fail',
    message: `Token is not valid yet ("nbf" is ${futureBy}s in the future, exceeding ${clockSkewSeconds}s clock skew tolerance)`,
    actual: nbfIso,
  };
}

function evaluateNonceCheck(
  payload: Record<string, unknown>,
  tokenKind: JwtTokenKind,
  expectedNonce?: string,
): JwtClaimCheck {
  if (tokenKind === 'access_token' || tokenKind === 'refresh_token') {
    return {
      claim: 'nonce',
      status: 'skipped',
      message: '"nonce" check applies to ID tokens',
    };
  }

  const actualNonce = typeof payload.nonce === 'string' ? payload.nonce : undefined;
  if (expectedNonce === undefined) {
    return {
      claim: 'nonce',
      status: 'skipped',
      message:
        actualNonce !== undefined
          ? 'No expected nonce provided for comparison'
          : 'No "nonce" claim and no expected nonce provided',
      ...(actualNonce !== undefined ? { actual: actualNonce } : {}),
    };
  }

  if (actualNonce === undefined) {
    return {
      claim: 'nonce',
      status: 'fail',
      message: 'Missing "nonce" claim',
      expected: expectedNonce,
    };
  }

  if (safeEqualStrings(expectedNonce, actualNonce)) {
    return {
      claim: 'nonce',
      status: 'pass',
      message: 'Nonce matches expected value',
      expected: expectedNonce,
      actual: actualNonce,
    };
  }

  return {
    claim: 'nonce',
    status: 'fail',
    message: 'Nonce does not match expected value',
    expected: expectedNonce,
    actual: actualNonce,
  };
}

function evaluateAtHashCheck(
  payload: Record<string, unknown>,
  tokenKind: JwtTokenKind,
  algorithm: string | null,
  accessTokenForAtHash?: string,
): JwtClaimCheck {
  if (tokenKind === 'access_token' || tokenKind === 'refresh_token') {
    return {
      claim: 'at_hash',
      status: 'skipped',
      message: '"at_hash" check applies to ID tokens',
    };
  }

  const actualAtHash = typeof payload.at_hash === 'string' ? payload.at_hash : undefined;
  if (actualAtHash === undefined) {
    return {
      claim: 'at_hash',
      status: 'skipped',
      message: '"at_hash" claim is not present',
    };
  }

  if (!accessTokenForAtHash) {
    return {
      claim: 'at_hash',
      status: 'skipped',
      message: 'No access_token provided to verify "at_hash"',
      actual: actualAtHash,
    };
  }

  if (!algorithm || resolveHashAlgorithmForJwsAlg(algorithm) === null) {
    return {
      claim: 'at_hash',
      status: 'warn',
      message: `Cannot compute "at_hash" for unsupported JWS algorithm "${algorithm ?? 'missing'}"`,
      actual: actualAtHash,
    };
  }

  const expectedAtHash = computeAtHash(accessTokenForAtHash, algorithm);
  if (safeEqualStrings(expectedAtHash, actualAtHash)) {
    return {
      claim: 'at_hash',
      status: 'pass',
      message: `"at_hash" matches access_token hash (${algorithm})`,
      expected: expectedAtHash,
      actual: actualAtHash,
    };
  }

  return {
    claim: 'at_hash',
    status: 'fail',
    message: `"at_hash" does not match access_token hash (${algorithm})`,
    expected: expectedAtHash,
    actual: actualAtHash,
  };
}

/**
 * Inspects a token string: detects Compact JWS vs opaque, decodes header & payload,
 * annotates timestamp claims, verifies cryptographic signature against JWKS (with
 * single retry on unknown `kid` when `refreshJwks` is provided), and runs the full
 * OIDC claim validation checklist.
 */
export async function inspectJwt(options: InspectJwtOptions): Promise<JwtInspectionResult> {
  const decoded = decodeCompactJws(options.token);
  if (!decoded) {
    return {
      format: 'opaque',
      raw: options.token,
      header: null,
      payload: null,
      signature: null,
      signatureVerified: null,
      signingKeyId: null,
      algorithm: null,
      timestamps: {
        iat: null,
        nbf: null,
        exp: null,
        authTime: null,
        isExpired: null,
      },
      checks: [],
      error: null,
    };
  }

  const tokenKind: JwtTokenKind = options.tokenKind ?? 'unknown';
  const clockSkewSeconds = options.clockSkewSeconds ?? DEFAULT_CLOCK_SKEW_SECONDS;
  const nowMs =
    options.now instanceof Date
      ? options.now.getTime()
      : typeof options.now === 'number'
        ? options.now
        : Date.now();
  const nowDate = new Date(nowMs);
  const nowSeconds = Math.floor(nowMs / 1000);

  const signingKeyId = typeof decoded.header.kid === 'string' ? decoded.header.kid : null;
  const algorithm = typeof decoded.header.alg === 'string' ? decoded.header.alg : null;
  const timestamps = extractTimestamps(decoded.payload, nowSeconds);

  const signatureOutcome = await evaluateSignature(
    decoded,
    algorithm,
    signingKeyId,
    options,
    nowDate,
    clockSkewSeconds,
  );

  const issCheck = evaluateIssuerCheck(decoded.payload, tokenKind, options.expectedIssuer);
  const [audCheck, azpCheck] = evaluateAudienceAndAzpChecks(
    decoded.payload,
    tokenKind,
    options.expectedClientId,
  );
  const expCheck = evaluateExpCheck(decoded.payload, tokenKind, nowSeconds, clockSkewSeconds);
  const nbfCheck = evaluateNbfCheck(decoded.payload, nowSeconds, clockSkewSeconds);
  const nonceCheck = evaluateNonceCheck(decoded.payload, tokenKind, options.expectedNonce);
  const atHashCheck = evaluateAtHashCheck(
    decoded.payload,
    tokenKind,
    algorithm,
    options.accessTokenForAtHash,
  );

  return {
    format: 'jwt',
    raw: options.token,
    header: decoded.header,
    payload: decoded.payload,
    signature: decoded.signature,
    signatureVerified: signatureOutcome.signatureVerified,
    signingKeyId,
    algorithm,
    timestamps,
    checks: [
      signatureOutcome.check,
      issCheck,
      audCheck,
      azpCheck,
      expCheck,
      nbfCheck,
      nonceCheck,
      atHashCheck,
    ],
    error: signatureOutcome.error,
  };
}
