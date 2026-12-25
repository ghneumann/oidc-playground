import type { JwtClaimCheck, JwtInspectionResult, JwtTokenKind } from '@oidc-playground/shared';

function extractAudienceList(aud: unknown): string[] | null {
  if (typeof aud === 'string') {
    return aud.length > 0 ? [aud] : null;
  }
  if (Array.isArray(aud) && aud.length > 0 && aud.every((entry) => typeof entry === 'string')) {
    return aud;
  }
  return null;
}

/**
 * Evaluates `aud` and `azp` claim checks locally when an arbitrary `expectedClientId`
 * string is supplied in the JWT Scratchpad (and does not correspond to a persisted Client UUID).
 */
export function applyExpectedClientIdChecks(
  result: JwtInspectionResult,
  expectedClientId: string | undefined,
  tokenKind: JwtTokenKind,
): JwtInspectionResult {
  const trimmed = expectedClientId?.trim();
  if (!trimmed || result.format !== 'jwt' || !result.payload) {
    return result;
  }

  const audList = extractAudienceList(result.payload.aud);
  const audActual = audList ? audList.join(', ') : undefined;

  let audCheck: JwtClaimCheck;
  if (audList === null) {
    audCheck = {
      claim: 'aud',
      status: 'fail',
      message: 'Missing or invalid "aud" claim',
      expected: trimmed,
    };
  } else if (audList.includes(trimmed)) {
    audCheck = {
      claim: 'aud',
      status: 'pass',
      message: 'Audience contains expected client_id',
      expected: trimmed,
      actual: audActual,
    };
  } else if (tokenKind === 'access_token') {
    audCheck = {
      claim: 'aud',
      status: 'warn',
      message: 'Access token "aud" does not contain client_id (may target an API resource)',
      expected: trimmed,
      actual: audActual,
    };
  } else {
    audCheck = {
      claim: 'aud',
      status: 'fail',
      message: 'Audience does not contain expected client_id',
      expected: trimmed,
      actual: audActual,
    };
  }

  const azp = typeof result.payload.azp === 'string' ? result.payload.azp : undefined;
  const hasMultipleAudiences = audList !== null && audList.length > 1;

  let azpCheck: JwtClaimCheck;
  if (azp !== undefined) {
    if (azp === trimmed) {
      azpCheck = {
        claim: 'azp',
        status: 'pass',
        message: 'Authorized party ("azp") matches expected client_id',
        expected: trimmed,
        actual: azp,
      };
    } else {
      azpCheck = {
        claim: 'azp',
        status: 'fail',
        message: 'Authorized party ("azp") does not match expected client_id',
        expected: trimmed,
        actual: azp,
      };
    }
  } else if (hasMultipleAudiences && tokenKind === 'id_token') {
    azpCheck = {
      claim: 'azp',
      status: 'warn',
      message: 'ID token has multiple audiences ("aud") but no "azp" claim (OIDC Core §3.1.3.7)',
      expected: trimmed,
    };
  } else {
    azpCheck = {
      claim: 'azp',
      status: 'skipped',
      message: '"azp" claim is not present',
    };
  }

  const nextChecks = result.checks.map((check) => {
    if (check.claim === 'aud') {
      return audCheck;
    }
    if (check.claim === 'azp') {
      return azpCheck;
    }
    return check;
  });

  return {
    ...result,
    checks: nextChecks,
  };
}
