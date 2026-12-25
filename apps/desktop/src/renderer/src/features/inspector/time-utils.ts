export type TimestampClaimName = 'exp' | 'iat' | 'nbf' | 'auth_time';

export interface FormattedTimestampClaim {
  claim: TimestampClaimName;
  label: string;
  epochSeconds: number;
  utc: string;
  local: string;
  relative: string;
  isExpired?: boolean;
}

const CLAIM_LABELS: Record<TimestampClaimName, string> = {
  exp: 'Expires (exp)',
  iat: 'Issued At (iat)',
  nbf: 'Not Before (nbf)',
  auth_time: 'Auth Time (auth_time)',
};

function padTwo(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * Formats an absolute whole-second duration cleanly:
 * - `< 60s`: `45s`
 * - `< 1h`: `4m 12s` / `2m 05s`
 * - `< 1d`: `1h 02m 03s`
 * - `>= 1d`: `2d 03h 04m 05s`
 */
export function formatDurationSeconds(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(Math.abs(totalSeconds)));
  const days = Math.floor(safeSeconds / 86_400);
  const hours = Math.floor((safeSeconds % 86_400) / 3_600);
  const minutes = Math.floor((safeSeconds % 3_600) / 60);
  const seconds = safeSeconds % 60;

  if (days > 0) {
    return `${days}d ${padTwo(hours)}h ${padTwo(minutes)}m ${padTwo(seconds)}s`;
  }
  if (hours > 0) {
    return `${hours}h ${padTwo(minutes)}m ${padTwo(seconds)}s`;
  }
  if (minutes > 0) {
    return `${minutes}m ${padTwo(seconds)}s`;
  }
  return `${seconds}s`;
}

/**
 * Formats a JWT `exp` epoch timestamp (in seconds) into a live relative countdown string:
 * - future: `Expires in 4m 12s`
 * - zero (`nowSeconds === expSeconds`): `Expired 0s ago`
 * - past: `Expired 2m 05s ago`
 */
export function formatExpiryCountdown(expEpochSeconds: number, nowMs: number = Date.now()): string {
  const nowSeconds = Math.floor(nowMs / 1000);
  const diffSeconds = Math.floor(expEpochSeconds) - nowSeconds;

  if (diffSeconds > 0) {
    return `Expires in ${formatDurationSeconds(diffSeconds)}`;
  }
  return `Expired ${formatDurationSeconds(Math.abs(diffSeconds))} ago`;
}

/**
 * Formats a generic JWT numeric timestamp (`iat`, `nbf`, `auth_time`) relative to `nowMs`.
 */
export function formatRelativeEpoch(
  claim: TimestampClaimName,
  epochSeconds: number,
  nowMs: number = Date.now(),
): string {
  if (claim === 'exp') {
    return formatExpiryCountdown(epochSeconds, nowMs);
  }

  const nowSeconds = Math.floor(nowMs / 1000);
  const diffSeconds = Math.floor(epochSeconds) - nowSeconds;

  if (claim === 'nbf') {
    if (diffSeconds > 0) {
      return `Valid in ${formatDurationSeconds(diffSeconds)}`;
    }
    if (diffSeconds === 0) {
      return 'Active (0s ago)';
    }
    return `Active (${formatDurationSeconds(Math.abs(diffSeconds))} ago)`;
  }

  if (diffSeconds === 0) {
    return '0s ago';
  }
  if (diffSeconds > 0) {
    return `in ${formatDurationSeconds(diffSeconds)}`;
  }
  return `${formatDurationSeconds(Math.abs(diffSeconds))} ago`;
}

/**
 * Parses a numeric JWT NumericDate claim (seconds since Unix epoch).
 */
export function parseJwtEpochSeconds(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  const date = new Date(value * 1000);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return value;
}

/**
 * Converts an ISO-8601 timestamp string into Unix epoch seconds, or `null` if invalid.
 */
export function isoToEpochSeconds(iso: string | null | undefined): number | null {
  if (!iso) {
    return null;
  }
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) {
    return null;
  }
  return Math.floor(ms / 1000);
}

/**
 * Formats epoch seconds as a deterministic UTC string (`YYYY-MM-DD HH:mm:ss UTC`).
 */
export function formatUtcTimestamp(epochSeconds: number): string {
  return new Date(epochSeconds * 1000)
    .toISOString()
    .replace('T', ' ')
    .replace(/\.\d{3}Z$/, ' UTC');
}

/**
 * Formats epoch seconds in the user's local timezone.
 */
export function formatLocalTimestamp(epochSeconds: number): string {
  const date = new Date(epochSeconds * 1000);
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'medium',
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}

/**
 * Extracts and formats present JWT timestamp claims (`exp`, `iat`, `nbf`, `auth_time`).
 */
export function extractFormattedJwtTimestamps(
  payload: Readonly<Record<string, unknown>> | null,
  fallbackIsoTimestamps?: {
    exp: string | null;
    iat: string | null;
    nbf: string | null;
    authTime: string | null;
  } | null,
  nowMs: number = Date.now(),
): FormattedTimestampClaim[] {
  const claimOrder: TimestampClaimName[] = ['exp', 'iat', 'nbf', 'auth_time'];
  const nowSeconds = Math.floor(nowMs / 1000);
  const rows: FormattedTimestampClaim[] = [];

  for (const claim of claimOrder) {
    const rawNumeric = payload ? parseJwtEpochSeconds(payload[claim]) : null;
    const fallbackIso =
      claim === 'auth_time' ? fallbackIsoTimestamps?.authTime : fallbackIsoTimestamps?.[claim];
    const epochSeconds = rawNumeric ?? isoToEpochSeconds(fallbackIso);

    if (epochSeconds === null) {
      continue;
    }

    rows.push({
      claim,
      label: CLAIM_LABELS[claim],
      epochSeconds,
      utc: formatUtcTimestamp(epochSeconds),
      local: formatLocalTimestamp(epochSeconds),
      relative: formatRelativeEpoch(claim, epochSeconds, nowMs),
      ...(claim === 'exp' ? { isExpired: nowSeconds >= Math.floor(epochSeconds) } : {}),
    });
  }

  return rows;
}

/**
 * Formats HTTP trace elapsed duration in ms or seconds.
 */
export function formatElapsedDuration(durationMs: number): string {
  if (!Number.isFinite(durationMs) || durationMs < 0) {
    return '0 ms';
  }
  if (durationMs < 1) {
    return '< 1 ms';
  }
  if (durationMs < 1000) {
    return `${Math.round(durationMs)} ms`;
  }
  return `${(durationMs / 1000).toFixed(2)} s`;
}
