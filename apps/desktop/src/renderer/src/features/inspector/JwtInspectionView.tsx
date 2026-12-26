import type { ClaimCheckStatus, JwtClaimCheck, JwtInspectionResult } from '@oidc-playground/shared';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
  MinusCircle,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  XCircle,
} from 'lucide-react';
import { useEffect, useId, useMemo, useState } from 'react';
import { CopyButton } from '../../components/CopyButton.js';
import { JsonViewer } from '../../components/JsonViewer.js';
import { NoticeBanner } from '../../components/NoticeBanner.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import { extractFormattedJwtTimestamps } from './time-utils.js';

export interface JwtInspectionViewProps {
  result: JwtInspectionResult;
  compact?: boolean;
  sourceLabel?: string | null;
  tokenKindLabel?: string;
  initialNowMs?: number;
  defaultValidationExpanded?: boolean;
}

const CHECK_STYLES: Record<
  ClaimCheckStatus,
  {
    container: string;
    badge: string;
    label: string;
    icon: typeof CheckCircle2;
  }
> = {
  pass: {
    container: 'border-emerald-500/30 bg-emerald-500/5',
    badge: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
    label: 'PASS',
    icon: CheckCircle2,
  },
  warn: {
    container: 'border-amber-500/35 bg-amber-500/5',
    badge: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
    label: 'WARN',
    icon: AlertTriangle,
  },
  fail: {
    container: 'border-rose-500/40 bg-rose-500/10',
    badge: 'border-rose-500/45 bg-rose-500/15 text-rose-300',
    label: 'FAIL',
    icon: XCircle,
  },
  skipped: {
    container: 'border-slate-800 bg-slate-900/50',
    badge: 'border-slate-700 bg-slate-800/80 text-slate-400',
    label: 'SKIPPED',
    icon: MinusCircle,
  },
};

function ClaimCheckRow({ check }: { check: JwtClaimCheck }) {
  const style = CHECK_STYLES[check.status];
  const Icon = style.icon;

  return (
    <li className={`rounded-lg border px-3 py-2 text-xs ${style.container}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Icon className="h-3.5 w-3.5 shrink-0 opacity-90" aria-hidden="true" />
          <code className="font-mono text-[11px] font-semibold text-slate-100">{check.claim}</code>
        </div>
        <span
          className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wide ${style.badge}`}
        >
          {style.label}
        </span>
      </div>
      <p className="mt-1 leading-relaxed text-slate-300">{check.message}</p>
      {check.expected !== undefined || check.actual !== undefined ? (
        <dl className="mt-1.5 space-y-0.5 border-t border-slate-800/70 pt-1.5 font-mono text-[11px]">
          {check.expected !== undefined ? (
            <div className="flex gap-1.5">
              <dt className="shrink-0 text-slate-500">Expected:</dt>
              <dd className="min-w-0 break-all text-slate-300">{check.expected}</dd>
            </div>
          ) : null}
          {check.actual !== undefined ? (
            <div className="flex gap-1.5">
              <dt className="shrink-0 text-slate-500">Actual:</dt>
              <dd className="min-w-0 break-all text-slate-300">{check.actual}</dd>
            </div>
          ) : null}
        </dl>
      ) : null}
    </li>
  );
}

function renderColoredCompactJws(raw: string) {
  const parts = raw.trim().split('.');
  if (parts.length !== 3) {
    return <span className="text-slate-200">{raw}</span>;
  }
  const [headerPart, payloadPart, signaturePart] = parts;
  return (
    <>
      <span className="text-sky-300">{headerPart}</span>
      <span className="text-slate-500">.</span>
      <span className="text-emerald-300">{payloadPart}</span>
      <span className="text-slate-500">.</span>
      <span className="text-amber-300">{signaturePart}</span>
    </>
  );
}

function renderSignatureBadge(result: JwtInspectionResult) {
  if (result.signatureVerified === true) {
    return (
      <StatusBadge
        tone="success"
        label="Signature Verified"
        icon={<ShieldCheck className="h-3 w-3 shrink-0" aria-hidden="true" />}
      />
    );
  }
  if (result.signatureVerified === false) {
    return (
      <StatusBadge
        tone="danger"
        label="Invalid Signature"
        icon={<ShieldX className="h-3 w-3 shrink-0" aria-hidden="true" />}
      />
    );
  }
  return (
    <StatusBadge
      tone="warning"
      label="Signature Unverified"
      icon={<ShieldAlert className="h-3 w-3 shrink-0" aria-hidden="true" />}
    />
  );
}

export function JwtInspectionView({
  result,
  compact = false,
  sourceLabel,
  tokenKindLabel,
  initialNowMs,
  defaultValidationExpanded = false,
}: JwtInspectionViewProps) {
  const [showRawToken, setShowRawToken] = useState(false);
  const [validationExpanded, setValidationExpanded] = useState(defaultValidationExpanded);
  const [nowMs, setNowMs] = useState<number>(() => initialNowMs ?? Date.now());
  const validationPanelId = useId();

  const hasExpClaim = useMemo(() => {
    if (result.format !== 'jwt') {
      return false;
    }
    const rawExp = result.payload?.exp;
    return (
      (typeof rawExp === 'number' && Number.isFinite(rawExp)) || result.timestamps.exp !== null
    );
  }, [result]);

  useEffect(() => {
    setNowMs(result.raw ? (initialNowMs ?? Date.now()) : Date.now());
  }, [result.raw, initialNowMs]);

  useEffect(() => {
    void result.raw;
    setValidationExpanded(defaultValidationExpanded);
  }, [result.raw, defaultValidationExpanded]);

  useEffect(() => {
    if (result.format !== 'jwt' || !hasExpClaim) {
      return;
    }
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, [result.format, hasExpClaim]);

  const timestampRows = useMemo(
    () =>
      result.format === 'jwt'
        ? extractFormattedJwtTimestamps(result.payload, result.timestamps, nowMs)
        : [],
    [result.format, result.payload, result.timestamps, nowMs],
  );

  const validationSummary = useMemo(() => {
    let passCount = 0;
    let warnCount = 0;
    let failCount = 0;
    let skippedCount = 0;
    const issueChecks: JwtClaimCheck[] = [];

    for (const check of result.checks) {
      if (check.status === 'pass') {
        passCount += 1;
      } else if (check.status === 'warn') {
        warnCount += 1;
        issueChecks.push(check);
      } else if (check.status === 'fail') {
        failCount += 1;
        issueChecks.push(check);
      } else {
        skippedCount += 1;
      }
    }

    const overallTone: 'danger' | 'warning' | 'success' | 'neutral' =
      failCount > 0 ? 'danger' : warnCount > 0 ? 'warning' : passCount > 0 ? 'success' : 'neutral';

    const overallLabel =
      failCount > 0
        ? `${failCount} failed`
        : warnCount > 0
          ? `${warnCount} ${warnCount === 1 ? 'warning' : 'warnings'}`
          : passCount > 0
            ? 'All passed'
            : 'Skipped';

    const containerClass =
      failCount > 0
        ? 'border-rose-500/35 bg-rose-500/5'
        : warnCount > 0
          ? 'border-amber-500/35 bg-amber-500/5'
          : passCount > 0
            ? 'border-emerald-500/30 bg-emerald-500/5'
            : 'border-slate-800 bg-slate-900/50';

    return {
      passCount,
      warnCount,
      failCount,
      skippedCount,
      total: result.checks.length,
      overallTone,
      overallLabel,
      containerClass,
      issueChecks,
    };
  }, [result.checks]);

  const expRow = timestampRows.find((row) => row.claim === 'exp') ?? null;

  if (result.format === 'opaque') {
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge tone="neutral" label="Opaque Token" />
            {tokenKindLabel ? <StatusBadge tone="info" label={tokenKindLabel} /> : null}
            {sourceLabel ? (
              <span className="text-[11px] text-slate-400">
                Source: <strong className="font-medium text-slate-200">{sourceLabel}</strong>
              </span>
            ) : null}
          </div>
          <CopyButton text={result.raw} label="Copy Token" />
        </div>

        <NoticeBanner tone="info" title="Opaque token detected">
          This token is not a 3-segment Compact JWS, so header/payload decoding and JWKS signature
          verification do not apply.
        </NoticeBanner>

        <div className="overflow-hidden rounded-lg border border-slate-800 bg-slate-950/90">
          <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900/70 px-3 py-2">
            <span className="text-xs font-medium text-slate-300">Raw Opaque Value</span>
            <span className="font-mono text-[11px] text-slate-500 tabular-nums">
              {result.raw.length} chars
            </span>
          </div>
          <pre className="max-h-48 overflow-auto p-3 font-mono text-xs leading-5 break-all whitespace-pre-wrap text-slate-200">
            {result.raw}
          </pre>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge tone="info" label="Compact JWS" />
          {renderSignatureBadge(result)}
          {expRow ? (
            <StatusBadge
              tone={expRow.isExpired ? 'danger' : 'success'}
              label={expRow.relative}
              icon={<Clock className="h-3 w-3 shrink-0" aria-hidden="true" />}
              className="tabular-nums"
            />
          ) : null}
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-400">
          <span>
            alg:{' '}
            <code className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-slate-200">
              {result.algorithm ?? 'none'}
            </code>
          </span>
          <span>
            kid:{' '}
            <code className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-slate-200">
              {result.signingKeyId ?? 'none'}
            </code>
          </span>
          {sourceLabel ? (
            <span>
              Source: <strong className="font-medium text-slate-200">{sourceLabel}</strong>
            </span>
          ) : null}
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-2.5">
          <button
            type="button"
            onClick={() => setShowRawToken((prev) => !prev)}
            aria-expanded={showRawToken}
            className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-700/80 focus-visible:outline-2 focus-visible:outline-sky-400"
          >
            {showRawToken ? (
              <EyeOff className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            ) : (
              <Eye className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            )}
            <span>{showRawToken ? 'Hide raw token' : 'Show raw token'}</span>
          </button>

          <CopyButton text={result.raw} label="Copy JWT" />
        </div>

        {showRawToken ? (
          <pre className="mt-2.5 max-h-40 overflow-auto rounded-md border border-slate-800 bg-slate-950 p-2.5 font-mono text-[11px] leading-5 break-all whitespace-pre-wrap">
            {renderColoredCompactJws(result.raw)}
          </pre>
        ) : null}
      </div>

      {result.error ? (
        <NoticeBanner tone="warning" title="Verification error">
          {result.error}
        </NoticeBanner>
      ) : null}

      <div className={compact ? 'space-y-3' : 'grid gap-4 lg:grid-cols-2'}>
        <JsonViewer
          title="Decoded Header"
          value={result.header}
          maxHeightClassName={compact ? 'max-h-56' : 'max-h-80'}
        />
        <JsonViewer
          title="Decoded Payload"
          value={result.payload}
          maxHeightClassName={compact ? 'max-h-80' : 'max-h-80'}
        />
      </div>

      <section
        aria-label="OIDC claim validation checklist"
        className={`overflow-hidden rounded-lg border transition ${validationSummary.containerClass}`}
      >
        <button
          type="button"
          onClick={() => setValidationExpanded((prev) => !prev)}
          aria-expanded={validationExpanded}
          aria-controls={validationPanelId}
          className="flex w-full flex-col gap-1.5 px-3 py-2.5 text-left transition hover:bg-slate-900/40 focus-visible:outline-2 focus-visible:outline-sky-400"
        >
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="text-slate-400">
                {validationExpanded ? (
                  <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
              </span>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                OIDC Claim Validation Checklist
              </h3>
              <StatusBadge
                tone={validationSummary.overallTone}
                label={validationSummary.overallLabel}
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums">
              <span className="text-emerald-300/90">{validationSummary.passCount} pass</span>
              {validationSummary.warnCount > 0 ? (
                <span className="text-amber-300/90">{validationSummary.warnCount} warn</span>
              ) : null}
              {validationSummary.failCount > 0 ? (
                <span className="text-rose-300/90">{validationSummary.failCount} fail</span>
              ) : null}
              {validationSummary.skippedCount > 0 ? (
                <span className="text-slate-400">{validationSummary.skippedCount} skipped</span>
              ) : null}
            </div>
          </div>

          {!validationExpanded && validationSummary.issueChecks.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 pl-6 text-[11px] text-slate-300">
              <span className="text-slate-400">Attention:</span>
              {validationSummary.issueChecks.map((check) => (
                <code
                  key={check.claim}
                  className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${CHECK_STYLES[check.status].badge}`}
                >
                  {check.claim} ({check.status})
                </code>
              ))}
            </div>
          ) : null}
        </button>

        {validationExpanded ? (
          <div id={validationPanelId} className="border-t border-slate-800/80 p-3">
            <ul className="space-y-1.5">
              {result.checks.map((check) => (
                <ClaimCheckRow key={check.claim} check={check} />
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      {timestampRows.length > 0 ? (
        <section aria-label="JWT timestamp claims" className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            Timestamp Claims
          </h3>
          <div className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-950/80">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 bg-slate-900/70 text-[11px] font-medium text-slate-400">
                  <th scope="col" className="px-3 py-2">
                    Claim
                  </th>
                  <th scope="col" className="px-3 py-2">
                    Relative
                  </th>
                  {!compact ? (
                    <th scope="col" className="px-3 py-2">
                      Local
                    </th>
                  ) : null}
                  <th scope="col" className="px-3 py-2">
                    UTC
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {timestampRows.map((row) => (
                  <tr key={row.claim} className="align-top">
                    <td className="px-3 py-2">
                      <div className="font-mono font-medium text-slate-200">{row.claim}</div>
                      <div className="font-mono text-[10px] text-slate-500 tabular-nums">
                        {row.epochSeconds}
                      </div>
                    </td>
                    <td className="px-3 py-2 tabular-nums">
                      <span
                        className={
                          row.claim === 'exp'
                            ? row.isExpired
                              ? 'font-medium text-rose-300'
                              : 'font-medium text-emerald-300'
                            : 'text-slate-300'
                        }
                      >
                        {row.relative}
                      </span>
                      {compact ? (
                        <div className="mt-0.5 text-[11px] text-slate-400">{row.local}</div>
                      ) : null}
                    </td>
                    {!compact ? (
                      <td className="px-3 py-2 text-slate-300 tabular-nums">{row.local}</td>
                    ) : null}
                    <td className="px-3 py-2 font-mono text-[11px] text-slate-300 tabular-nums">
                      {row.utc}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}
