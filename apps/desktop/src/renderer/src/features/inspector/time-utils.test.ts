import { describe, expect, it } from 'vitest';
import {
  extractFormattedJwtTimestamps,
  formatDurationSeconds,
  formatElapsedDuration,
  formatExpiryCountdown,
  formatRelativeEpoch,
  formatUtcTimestamp,
} from './time-utils.js';

describe('time-utils', () => {
  it('formats durations across seconds, minutes, hours, and days', () => {
    expect(formatDurationSeconds(0)).toBe('0s');
    expect(formatDurationSeconds(45)).toBe('45s');
    expect(formatDurationSeconds(4 * 60 + 12)).toBe('4m 12s');
    expect(formatDurationSeconds(2 * 60 + 5)).toBe('2m 05s');
    expect(formatDurationSeconds(3600 + 2 * 60 + 3)).toBe('1h 02m 03s');
    expect(formatDurationSeconds(2 * 86_400 + 3 * 3_600 + 4 * 60 + 5)).toBe('2d 03h 04m 05s');
  });

  it('formats expiry countdown for future, zero, and expired timestamps', () => {
    const baseEpoch = 1_700_000_000;
    const baseMs = baseEpoch * 1000;

    expect(formatExpiryCountdown(baseEpoch + 252, baseMs)).toBe('Expires in 4m 12s');
    expect(formatExpiryCountdown(baseEpoch + 9, baseMs)).toBe('Expires in 9s');
    expect(formatExpiryCountdown(baseEpoch, baseMs)).toBe('Expired 0s ago');
    expect(formatExpiryCountdown(baseEpoch - 125, baseMs)).toBe('Expired 2m 05s ago');
  });

  it('formats UTC timestamps and relative timestamps for iat, nbf, and auth_time', () => {
    const baseEpoch = 1_767_225_600; // 2026-01-01T00:00:00.000Z
    const baseMs = baseEpoch * 1000;

    expect(formatUtcTimestamp(baseEpoch)).toBe('2026-01-01 00:00:00 UTC');
    expect(formatRelativeEpoch('iat', baseEpoch - 65, baseMs)).toBe('1m 05s ago');
    expect(formatRelativeEpoch('auth_time', baseEpoch, baseMs)).toBe('0s ago');
    expect(formatRelativeEpoch('nbf', baseEpoch - 30, baseMs)).toBe('Active (30s ago)');
    expect(formatRelativeEpoch('nbf', baseEpoch + 90, baseMs)).toBe('Valid in 1m 30s');
  });

  it('extracts and formats JWT timestamp claims in order', () => {
    const baseEpoch = 1_767_225_600;
    const rows = extractFormattedJwtTimestamps(
      {
        exp: baseEpoch + 300,
        iat: baseEpoch - 10,
        nbf: baseEpoch - 10,
        auth_time: baseEpoch - 120,
      },
      null,
      baseEpoch * 1000,
    );

    expect(rows.map((r) => r.claim)).toEqual(['exp', 'iat', 'nbf', 'auth_time']);
    expect(rows[0]).toMatchObject({
      claim: 'exp',
      relative: 'Expires in 5m 00s',
      isExpired: false,
      utc: '2026-01-01 00:05:00 UTC',
    });
    expect(rows[1]?.relative).toBe('10s ago');
    expect(rows[2]?.relative).toBe('Active (10s ago)');
    expect(rows[3]?.relative).toBe('2m 00s ago');
  });

  it('formats elapsed HTTP trace durations cleanly', () => {
    expect(formatElapsedDuration(0.4)).toBe('< 1 ms');
    expect(formatElapsedDuration(42.3)).toBe('42 ms');
    expect(formatElapsedDuration(1240)).toBe('1.24 s');
    expect(formatElapsedDuration(-5)).toBe('0 ms');
  });
});
