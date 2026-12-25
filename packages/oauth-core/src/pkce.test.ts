import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PKCE_VERIFIER_LENGTH,
  PKCE_VERIFIER_MAX_LENGTH,
  PKCE_VERIFIER_MIN_LENGTH,
  computeCodeChallenge,
  generateCodeVerifier,
  generateNonce,
  generatePkcePair,
  generateState,
  isValidCodeVerifier,
} from './pkce.js';

describe('pkce', () => {
  it('matches the RFC 7636 Appendix B S256 test vector', () => {
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    const expectedChallenge = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

    expect(isValidCodeVerifier(verifier)).toBe(true);
    expect(computeCodeChallenge(verifier, 'S256')).toBe(expectedChallenge);
    expect(computeCodeChallenge(verifier)).toBe(expectedChallenge);
  });

  it('returns the verifier unchanged for plain code_challenge method', () => {
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    expect(computeCodeChallenge(verifier, 'plain')).toBe(verifier);
  });

  it('generates valid code_verifier values across allowed lengths', () => {
    const defaultVerifier = generateCodeVerifier();
    expect(defaultVerifier).toHaveLength(DEFAULT_PKCE_VERIFIER_LENGTH);
    expect(isValidCodeVerifier(defaultVerifier)).toBe(true);

    const minVerifier = generateCodeVerifier(PKCE_VERIFIER_MIN_LENGTH);
    expect(minVerifier).toHaveLength(PKCE_VERIFIER_MIN_LENGTH);
    expect(isValidCodeVerifier(minVerifier)).toBe(true);

    const maxVerifier = generateCodeVerifier(PKCE_VERIFIER_MAX_LENGTH);
    expect(maxVerifier).toHaveLength(PKCE_VERIFIER_MAX_LENGTH);
    expect(isValidCodeVerifier(maxVerifier)).toBe(true);

    expect(generateCodeVerifier()).not.toBe(generateCodeVerifier());
  });

  it('rejects out-of-range or non-integer code_verifier lengths', () => {
    expect(() => generateCodeVerifier(42)).toThrow(RangeError);
    expect(() => generateCodeVerifier(129)).toThrow(RangeError);
    expect(() => generateCodeVerifier(64.5)).toThrow(RangeError);
    expect(() => generateCodeVerifier(Number.NaN)).toThrow(RangeError);
  });

  it('validates RFC 7636 code_verifier character set and length bounds', () => {
    expect(isValidCodeVerifier('a'.repeat(42))).toBe(false);
    expect(isValidCodeVerifier('a'.repeat(129))).toBe(false);
    expect(isValidCodeVerifier(`${'a'.repeat(42)}!`)).toBe(false);
    expect(isValidCodeVerifier(`${'a'.repeat(42)}=`)).toBe(false);
    expect(isValidCodeVerifier(`${'a'.repeat(40)}-._~`)).toBe(true);
  });

  it('generates consistent PKCE pairs for S256 and plain', () => {
    const s256Pair = generatePkcePair('S256', 50);
    expect(s256Pair.codeChallengeMethod).toBe('S256');
    expect(s256Pair.codeVerifier).toHaveLength(50);
    expect(s256Pair.codeChallenge).toBe(computeCodeChallenge(s256Pair.codeVerifier, 'S256'));

    const plainPair = generatePkcePair('plain', 43);
    expect(plainPair.codeChallengeMethod).toBe('plain');
    expect(plainPair.codeChallenge).toBe(plainPair.codeVerifier);
  });

  it('generates cryptographically random URL-safe state and nonce values', () => {
    const state1 = generateState();
    const state2 = generateState();
    const nonce1 = generateNonce();
    const nonce2 = generateNonce();

    expect(state1).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(nonce1).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(state1.length).toBeGreaterThanOrEqual(43);
    expect(nonce1.length).toBeGreaterThanOrEqual(43);
    expect(state1).not.toBe(state2);
    expect(nonce1).not.toBe(nonce2);

    expect(() => generateState(0)).toThrow(RangeError);
    expect(() => generateNonce(-1)).toThrow(RangeError);
  });
});
