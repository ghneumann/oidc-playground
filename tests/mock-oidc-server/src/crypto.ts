import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { type JWK, type KeyLike, SignJWT, exportJWK, generateKeyPair } from 'jose';

export interface SigningKeyPair {
  kid: string;
  privateKey: KeyLike;
  publicKey: KeyLike;
  publicJwk: JWK;
}

/**
 * Generates an RS256 keypair with a unique `kid` and exported public JWK.
 */
export async function generateSigningKeyPair(): Promise<SigningKeyPair> {
  const kid = `mock-key-${randomUUID()}`;
  const { publicKey, privateKey } = await generateKeyPair('RS256', {
    modulusLength: 2048,
  });
  const exported = await exportJWK(publicKey);
  const publicJwk: JWK = {
    ...exported,
    kty: exported.kty ?? 'RSA',
    use: 'sig',
    alg: 'RS256',
    kid,
  };
  return { kid, privateKey, publicKey, publicJwk };
}

/**
 * Computes OIDC Core §3.1.3.6 `at_hash` for RS256 (left-most 128 bits of SHA-256).
 */
export function computeAtHash(accessToken: string): string {
  const digest = createHash('sha256').update(accessToken, 'ascii').digest();
  return digest.subarray(0, digest.length / 2).toString('base64url');
}

/**
 * Computes RFC 7636 S256 PKCE `code_challenge` from a `code_verifier`.
 */
export function computeS256Challenge(codeVerifier: string): string {
  return createHash('sha256').update(codeVerifier, 'ascii').digest('base64url');
}

/**
 * Compares two strings in constant time by hashing both inputs with SHA-256 first.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const digestA = createHash('sha256').update(a, 'utf8').digest();
  const digestB = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(digestA, digestB);
}

/**
 * Generates an opaque URL-safe random token.
 */
export function generateOpaqueToken(byteLength = 32): string {
  return randomBytes(byteLength).toString('base64url');
}

/**
 * Signs a JWT payload with RS256 using the active signing key.
 */
export async function signRs256Jwt(
  claims: Record<string, unknown>,
  signingKey: SigningKeyPair,
  options: {
    issuer: string;
    subject: string;
    audience: string;
    expiresInSeconds: number;
    issuedAtSeconds?: number;
  },
): Promise<string> {
  const iat = options.issuedAtSeconds ?? Math.floor(Date.now() / 1000);
  const exp = iat + options.expiresInSeconds;

  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT', kid: signingKey.kid })
    .setIssuer(options.issuer)
    .setSubject(options.subject)
    .setAudience(options.audience)
    .setIssuedAt(iat)
    .setExpirationTime(exp)
    .sign(signingKey.privateKey);
}
