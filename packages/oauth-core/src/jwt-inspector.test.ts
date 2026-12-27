import { type JwksDocument, jwtInspectionResultSchema } from '@oidc-playground/shared';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { describe, expect, it, vi } from 'vitest';
import {
  computeAtHash,
  decodeCompactJws,
  inspectJwt,
  isCompactJws,
  verifyAtHash,
} from './jwt-inspector.js';

async function createRsaSigningKey(kid: string) {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const publicJwk = await exportJWK(publicKey);
  publicJwk.kid = kid;
  publicJwk.use = 'sig';
  publicJwk.alg = 'RS256';
  return {
    privateKey,
    jwk: publicJwk as JwksDocument['keys'][number],
    jwks: { keys: [publicJwk as JwksDocument['keys'][number]] } satisfies JwksDocument,
  };
}

describe('jwt-inspector', () => {
  it('detects compact JWS vs opaque tokens cleanly', () => {
    expect(isCompactJws('opaque-random-token-12345')).toBe(false);
    expect(isCompactJws('only.two')).toBe(false);
    expect(isCompactJws('not-json.not-json.sig')).toBe(false);
    expect(
      isCompactJws(
        `${Buffer.from('[]').toString('base64url')}.${Buffer.from('{}').toString('base64url')}.sig`,
      ),
    ).toBe(false);

    const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'k1' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ sub: 'u1' })).toString('base64url');
    const compact = `${header}.${payload}.c2ln`;
    expect(isCompactJws(compact)).toBe(true);
    expect(decodeCompactJws(compact)?.header).toEqual({ alg: 'RS256', kid: 'k1' });
  });

  it('returns opaque format with empty checks for opaque tokens', async () => {
    const result = await inspectJwt({ token: 'opaque_access_token_xyz' });
    expect(() => jwtInspectionResultSchema.parse(result)).not.toThrow();
    expect(result.format).toBe('opaque');
    expect(result.header).toBeNull();
    expect(result.payload).toBeNull();
    expect(result.signatureVerified).toBeNull();
    expect(result.checks).toEqual([]);
    expect(result.error).toBeNull();
  });

  it('computes and verifies OIDC Core §3.1.3.6 at_hash across SHA-256, SHA-384, and SHA-512', () => {
    // OIDC Core §3.1.3.6 / RFC example access_token
    const accessToken = 'jHkWEdUXMU1BwAsC4vtUsZwnNvTIxEl0z9K3vx5KF0Y';
    // Verified SHA-256 left-most 128 bits base64url of the OIDC Core example token
    const expectedRs256 = '77QmUPtjPfzWtF2AnpK9RQ';
    expect(computeAtHash(accessToken, 'RS256')).toBe(expectedRs256);
    expect(verifyAtHash(accessToken, 'RS256', expectedRs256)).toBe(true);
    expect(verifyAtHash(accessToken, 'RS256', 'wrong-hash')).toBe(false);

    const es384Hash = computeAtHash(accessToken, 'ES384');
    expect(es384Hash).toHaveLength(32); // 192 bits = 24 bytes = 32 base64url chars
    expect(verifyAtHash(accessToken, 'ES384', es384Hash)).toBe(true);

    const rs512Hash = computeAtHash(accessToken, 'RS512');
    expect(rs512Hash).toHaveLength(43); // 256 bits = 32 bytes = 43 base64url chars
    expect(verifyAtHash(accessToken, 'EdDSA', rs512Hash)).toBe(true);

    expect(() => computeAtHash(accessToken, 'none')).toThrow(/Unsupported JWS algorithm/);
  });

  it('verifies a valid RS256 ID token against JWKS and passes all 8 OIDC checks', async () => {
    const key1 = await createRsaSigningKey('kid-1');
    const nowSec = 1_750_000_000;
    const accessToken = 'ey-sample-access-token-abc123';
    const atHash = computeAtHash(accessToken, 'RS256');

    const jwt = await new SignJWT({
      sub: 'user-123',
      nonce: 'nonce-abc',
      azp: 'client-1',
      at_hash: atHash,
      auth_time: nowSec - 120,
    })
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT', kid: 'kid-1' })
      .setIssuer('https://idp.example.com')
      .setAudience(['client-1', 'https://api.example.com'])
      .setIssuedAt(nowSec - 10)
      .setNotBefore(nowSec - 10)
      .setExpirationTime(nowSec + 600)
      .sign(key1.privateKey);

    const result = await inspectJwt({
      token: jwt,
      tokenKind: 'id_token',
      expectedIssuer: 'https://idp.example.com',
      expectedClientId: 'client-1',
      expectedNonce: 'nonce-abc',
      accessTokenForAtHash: accessToken,
      jwks: key1.jwks,
      now: nowSec * 1000,
    });

    expect(() => jwtInspectionResultSchema.parse(result)).not.toThrow();
    expect(result.format).toBe('jwt');
    expect(result.signatureVerified).toBe(true);
    expect(result.signingKeyId).toBe('kid-1');
    expect(result.algorithm).toBe('RS256');
    expect(result.timestamps.isExpired).toBe(false);
    expect(result.timestamps.iat).toBe(new Date((nowSec - 10) * 1000).toISOString());
    expect(result.timestamps.authTime).toBe(new Date((nowSec - 120) * 1000).toISOString());
    expect(result.checks).toHaveLength(8);
    expect(result.checks.every((c) => c.status === 'pass')).toBe(true);
  });

  it('rejects tokens signed with the wrong key', async () => {
    const signer = await createRsaSigningKey('shared-kid');
    const wrongKey = await createRsaSigningKey('shared-kid');
    const nowSec = 1_750_000_000;

    const jwt = await new SignJWT({ sub: 'u1' })
      .setProtectedHeader({ alg: 'RS256', kid: 'shared-kid' })
      .setExpirationTime(nowSec + 300)
      .sign(signer.privateKey);

    const result = await inspectJwt({
      token: jwt,
      jwks: wrongKey.jwks,
      now: nowSec * 1000,
    });

    expect(result.signatureVerified).toBe(false);
    const sigCheck = result.checks.find((c) => c.claim === 'signature');
    expect(sigCheck?.status).toBe('fail');
  });

  it('distinguishes valid signature on expired tokens and honors 60s clock skew for exp and nbf', async () => {
    const key1 = await createRsaSigningKey('kid-exp');
    const nowSec = 1_750_000_000;

    // Expired 120s ago (beyond 60s skew)
    const expiredJwt = await new SignJWT({ sub: 'u1' })
      .setProtectedHeader({ alg: 'RS256', kid: 'kid-exp' })
      .setIssuedAt(nowSec - 300)
      .setExpirationTime(nowSec - 120)
      .sign(key1.privateKey);

    const expiredResult = await inspectJwt({
      token: expiredJwt,
      tokenKind: 'id_token',
      jwks: key1.jwks,
      now: nowSec * 1000,
    });
    expect(expiredResult.signatureVerified).toBe(true);
    expect(expiredResult.checks.find((c) => c.claim === 'signature')?.status).toBe('pass');
    expect(expiredResult.timestamps.isExpired).toBe(true);
    expect(expiredResult.checks.find((c) => c.claim === 'exp')?.status).toBe('fail');

    // Expired 30s ago (within 60s default skew) + nbf 20s in future (within 60s skew)
    const withinSkewJwt = await new SignJWT({ sub: 'u1' })
      .setProtectedHeader({ alg: 'RS256', kid: 'kid-exp' })
      .setNotBefore(nowSec + 20)
      .setExpirationTime(nowSec - 30)
      .sign(key1.privateKey);

    const skewResult = await inspectJwt({
      token: withinSkewJwt,
      tokenKind: 'id_token',
      jwks: key1.jwks,
      now: nowSec * 1000,
    });
    expect(skewResult.signatureVerified).toBe(true);
    expect(skewResult.timestamps.isExpired).toBe(true);
    expect(skewResult.checks.find((c) => c.claim === 'exp')?.status).toBe('pass');
    expect(skewResult.checks.find((c) => c.claim === 'nbf')?.status).toBe('pass');

    // nbf 120s in future (beyond 60s skew)
    const futureNbfJwt = await new SignJWT({ sub: 'u1' })
      .setProtectedHeader({ alg: 'RS256', kid: 'kid-exp' })
      .setNotBefore(nowSec + 120)
      .setExpirationTime(nowSec + 600)
      .sign(key1.privateKey);

    const futureResult = await inspectJwt({
      token: futureNbfJwt,
      jwks: key1.jwks,
      now: nowSec * 1000,
    });
    expect(futureResult.signatureVerified).toBe(true);
    expect(futureResult.checks.find((c) => c.claim === 'nbf')?.status).toBe('fail');
  });

  it('retries JWKS fetch exactly once on unknown kid (key rotation) and avoids infinite retry', async () => {
    const oldKey = await createRsaSigningKey('kid-old');
    const newKey = await createRsaSigningKey('kid-new');
    const nowSec = 1_750_000_000;

    const jwtSignedWithNewKey = await new SignJWT({ sub: 'u1' })
      .setProtectedHeader({ alg: 'RS256', kid: 'kid-new' })
      .setExpirationTime(nowSec + 300)
      .sign(newKey.privateKey);

    const refreshWithRotated = vi.fn(
      async (): Promise<JwksDocument> => ({
        keys: [oldKey.jwk, newKey.jwk],
      }),
    );

    const rotatedResult = await inspectJwt({
      token: jwtSignedWithNewKey,
      jwks: oldKey.jwks,
      refreshJwks: refreshWithRotated,
      now: nowSec * 1000,
    });
    expect(refreshWithRotated).toHaveBeenCalledTimes(1);
    expect(rotatedResult.signatureVerified).toBe(true);
    expect(rotatedResult.checks.find((c) => c.claim === 'signature')?.message).toContain(
      'refreshed JWKS',
    );

    // Still unknown after single refresh -> refresh called ONLY once
    const refreshStillMissing = vi.fn(async (): Promise<JwksDocument> => oldKey.jwks);
    const unknownResult = await inspectJwt({
      token: jwtSignedWithNewKey,
      jwks: oldKey.jwks,
      refreshJwks: refreshStillMissing,
      now: nowSec * 1000,
    });
    expect(refreshStillMissing).toHaveBeenCalledTimes(1);
    expect(unknownResult.signatureVerified).toBe(false);
    expect(unknownResult.checks.find((c) => c.claim === 'signature')?.status).toBe('fail');
  });

  it('reports claim failures for bad nonce, bad iss, bad aud, bad at_hash, and rejects alg=none', async () => {
    const key1 = await createRsaSigningKey('kid-claims');
    const nowSec = 1_750_000_000;

    const jwt = await new SignJWT({
      sub: 'u1',
      nonce: 'actual-nonce',
      at_hash: 'bad-at-hash-value',
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'kid-claims' })
      .setIssuer('https://wrong-issuer.example.com')
      .setAudience('wrong-client')
      .setExpirationTime(nowSec + 300)
      .sign(key1.privateKey);

    const result = await inspectJwt({
      token: jwt,
      tokenKind: 'id_token',
      expectedIssuer: 'https://expected-issuer.example.com',
      expectedClientId: 'expected-client',
      expectedNonce: 'expected-nonce',
      accessTokenForAtHash: 'some-access-token',
      jwks: key1.jwks,
      now: nowSec * 1000,
    });

    expect(result.signatureVerified).toBe(true);
    expect(result.checks.find((c) => c.claim === 'iss')?.status).toBe('fail');
    expect(result.checks.find((c) => c.claim === 'aud')?.status).toBe('fail');
    expect(result.checks.find((c) => c.claim === 'nonce')?.status).toBe('fail');
    expect(result.checks.find((c) => c.claim === 'at_hash')?.status).toBe('fail');

    // Unsecured alg=none JWT must never verify
    const algNoneHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString(
      'base64url',
    );
    const algNonePayload = Buffer.from(JSON.stringify({ sub: 'u1' })).toString('base64url');
    const algNoneJwt = `${algNoneHeader}.${algNonePayload}.`;
    const algNoneResult = await inspectJwt({
      token: algNoneJwt,
      jwks: key1.jwks,
      now: nowSec * 1000,
    });
    expect(algNoneResult.format).toBe('jwt');
    expect(algNoneResult.signatureVerified).toBe(false);
    expect(algNoneResult.checks.find((c) => c.claim === 'signature')?.status).toBe('fail');
  });

  it('skips signature verification when no JWKS or refresh callback is provided', async () => {
    const key1 = await createRsaSigningKey('kid-no-jwks');
    const nowSec = 1_750_000_000;
    const jwt = await new SignJWT({ sub: 'u1' })
      .setProtectedHeader({ alg: 'RS256', kid: 'kid-no-jwks' })
      .setExpirationTime(nowSec + 300)
      .sign(key1.privateKey);

    const result = await inspectJwt({
      token: jwt,
      now: nowSec * 1000,
    });
    expect(result.signatureVerified).toBeNull();
    expect(result.checks.find((c) => c.claim === 'signature')).toEqual({
      claim: 'signature',
      status: 'skipped',
      message: 'No JWKS provided for signature verification',
    });

    const customReasonResult = await inspectJwt({
      token: jwt,
      missingJwksReason: 'Fetch OIDC Discovery or configure a jwks_uri override.',
      now: nowSec * 1000,
    });
    expect(customReasonResult.signatureVerified).toBeNull();
    expect(customReasonResult.checks.find((c) => c.claim === 'signature')).toEqual({
      claim: 'signature',
      status: 'skipped',
      message: 'Fetch OIDC Discovery or configure a jwks_uri override.',
    });

    const emptyReasonResult = await inspectJwt({
      token: jwt,
      missingJwksReason: '',
      now: nowSec * 1000,
    });
    expect(emptyReasonResult.checks.find((c) => c.claim === 'signature')?.message).toBe(
      'No JWKS provided for signature verification',
    );
  });

  it('auto-fetches JWKS when missing, supports ES256, and validates azp & access_token aud warnings', async () => {
    const { publicKey, privateKey } = await generateKeyPair('ES256');
    const esJwk = await exportJWK(publicKey);
    esJwk.kid = 'ec-1';
    esJwk.use = 'sig';
    esJwk.alg = 'ES256';
    const esJwks: JwksDocument = { keys: [esJwk as JwksDocument['keys'][number]] };
    const nowSec = 1_750_000_000;

    // Multi-aud ID token without azp -> azp warn
    const multiAudIdToken = await new SignJWT({ sub: 'u1' })
      .setProtectedHeader({ alg: 'ES256', kid: 'ec-1' })
      .setIssuer('https://idp.example.com')
      .setAudience(['client-1', 'client-2'])
      .setExpirationTime(nowSec + 300)
      .sign(privateKey);

    const refreshFn = vi.fn(async () => esJwks);
    const idRes = await inspectJwt({
      token: multiAudIdToken,
      tokenKind: 'id_token',
      expectedIssuer: 'https://idp.example.com',
      expectedClientId: 'client-1',
      jwks: null,
      refreshJwks: refreshFn,
      now: nowSec * 1000,
    });
    expect(refreshFn).toHaveBeenCalledTimes(1);
    expect(idRes.signatureVerified).toBe(true);
    expect(idRes.checks.find((c) => c.claim === 'aud')?.status).toBe('pass');
    expect(idRes.checks.find((c) => c.claim === 'azp')?.status).toBe('warn');

    // Mismatched azp fails; access_token targeting API aud warns rather than fails
    const apiAccessToken = await new SignJWT({ sub: 'u1', azp: 'other-client' })
      .setProtectedHeader({ alg: 'ES256', kid: 'ec-1' })
      .setAudience('https://api.example.com')
      .setExpirationTime(nowSec + 300)
      .sign(privateKey);

    const atRes = await inspectJwt({
      token: apiAccessToken,
      tokenKind: 'access_token',
      expectedClientId: 'client-1',
      jwks: esJwks,
      now: nowSec * 1000,
    });
    expect(atRes.signatureVerified).toBe(true);
    expect(atRes.checks.find((c) => c.claim === 'aud')?.status).toBe('warn');
    expect(atRes.checks.find((c) => c.claim === 'azp')?.status).toBe('fail');
    expect(atRes.checks.find((c) => c.claim === 'nonce')?.status).toBe('skipped');
    expect(atRes.checks.find((c) => c.claim === 'at_hash')?.status).toBe('skipped');
  });
});
