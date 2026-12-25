import type { HttpTrace, RunStep } from '@oidc-playground/shared';
import { ChevronDown, ChevronRight, Globe, Terminal } from 'lucide-react';
import { useMemo, useState } from 'react';
import { CopyButton } from '../../components/CopyButton.js';
import { EmptyState } from '../../components/EmptyState.js';
import { JsonViewer } from '../../components/JsonViewer.js';
import { type BadgeTone, StatusBadge } from '../../components/StatusBadge.js';
import { buildCurlCommand } from './curl-utils.js';
import { formatElapsedDuration } from './time-utils.js';

export interface HttpTraceViewerProps {
  traces: HttpTrace[];
  steps: RunStep[];
  selectedStepId: string | null;
}

type TraceScope = 'selected_step' | 'all_run';
type BodyFormatMode = 'formatted' | 'raw';

function getStatusTone(status: number | null): BadgeTone {
  if (status === null) {
    return 'danger';
  }
  if (status >= 200 && status < 300) {
    return 'success';
  }
  if (status >= 300 && status < 400) {
    return 'info';
  }
  if (status >= 400 && status < 500) {
    return 'warning';
  }
  return 'danger';
}

function getMethodBadgeClasses(method: string): string {
  switch (method.toUpperCase()) {
    case 'GET':
      return 'border-sky-500/40 bg-sky-500/15 text-sky-300';
    case 'POST':
      return 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300';
    case 'DELETE':
      return 'border-rose-500/40 bg-rose-500/15 text-rose-300';
    default:
      return 'border-violet-500/40 bg-violet-500/15 text-violet-300';
  }
}

function tryParseJson(raw: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch {
    return { ok: false };
  }
}

function isFormUrlEncoded(headers: Readonly<Record<string, string>>, body: string): boolean {
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === 'content-type' && v.toLowerCase().includes('x-www-form-urlencoded')) {
      return true;
    }
  }
  return body.includes('=') && !body.trim().startsWith('{') && !body.trim().startsWith('<');
}

function HeadersSection({
  title,
  headers,
}: {
  title: string;
  headers: Readonly<Record<string, string>>;
}) {
  const [expanded, setExpanded] = useState(false);
  const entries = Object.entries(headers);

  return (
    <div className="rounded-md border border-slate-800 bg-slate-950/70">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between px-2.5 py-1.5 text-left text-xs font-medium text-slate-300 transition hover:bg-slate-900/60 focus-visible:outline-2 focus-visible:outline-sky-400"
      >
        <span className="flex items-center gap-1.5">
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
          )}
          <span>{title}</span>
        </span>
        <span className="font-mono text-[11px] text-slate-500 tabular-nums">{entries.length}</span>
      </button>

      {expanded ? (
        entries.length === 0 ? (
          <p className="border-t border-slate-800/80 px-2.5 py-2 text-[11px] text-slate-500">
            No headers recorded.
          </p>
        ) : (
          <dl className="divide-y divide-slate-800/70 border-t border-slate-800/80 font-mono text-[11px]">
            {entries.map(([key, value]) => (
              <div key={key} className="grid grid-cols-1 gap-0.5 px-2.5 py-1.5">
                <dt className="font-semibold text-sky-300">{key}</dt>
                <dd className="break-all text-slate-300">{value}</dd>
              </div>
            ))}
          </dl>
        )
      ) : null}
    </div>
  );
}

function TraceBodyBlock({
  title,
  body,
  headers,
  mode,
}: {
  title: string;
  body: string | null;
  headers: Readonly<Record<string, string>>;
  mode: BodyFormatMode;
}) {
  if (body === null || body.length === 0) {
    return null;
  }

  if (mode === 'formatted') {
    const jsonParsed = tryParseJson(body);
    if (jsonParsed.ok) {
      return <JsonViewer title={title} value={jsonParsed.value} maxHeightClassName="max-h-64" />;
    }

    if (isFormUrlEncoded(headers, body)) {
      const seenKeys = new Map<string, number>();
      const params = Array.from(new URLSearchParams(body).entries()).map(([k, v]) => {
        const count = seenKeys.get(k) ?? 0;
        seenKeys.set(k, count + 1);
        return { id: `${k}#${count}`, key: k, value: v };
      });
      if (params.length > 0) {
        return (
          <div className="overflow-hidden rounded-lg border border-slate-800 bg-slate-950/90">
            <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900/70 px-3 py-2">
              <span className="text-xs font-medium text-slate-300">{title} (Form)</span>
              <CopyButton text={body} label="Copy" />
            </div>
            <dl className="divide-y divide-slate-800/70 font-mono text-[11px]">
              {params.map((entry) => (
                <div key={entry.id} className="grid grid-cols-1 gap-0.5 px-3 py-1.5">
                  <dt className="font-semibold text-sky-300">{entry.key}</dt>
                  <dd className="break-all text-emerald-300">{entry.value}</dd>
                </div>
              ))}
            </dl>
          </div>
        );
      }
    }
  }

  return (
    <div className="overflow-hidden rounded-lg border border-slate-800 bg-slate-950/90">
      <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900/70 px-3 py-2">
        <span className="text-xs font-medium text-slate-300">{title} (Raw)</span>
        <CopyButton text={body} label="Copy" />
      </div>
      <pre className="max-h-64 overflow-auto p-3 font-mono text-[11px] leading-5 break-all whitespace-pre-wrap text-slate-200">
        {body}
      </pre>
    </div>
  );
}

function HttpTraceCard({
  trace,
  stepName,
  redactSecrets,
}: {
  trace: HttpTrace;
  stepName: string | null;
  redactSecrets: boolean;
}) {
  const [bodyMode, setBodyMode] = useState<BodyFormatMode>('formatted');
  const curlCommand = useMemo(
    () => buildCurlCommand(trace, { redactSecrets }),
    [trace, redactSecrets],
  );

  const hasBody =
    (trace.requestBody !== null && trace.requestBody.length > 0) ||
    (trace.responseBody !== null && trace.responseBody.length > 0);

  return (
    <article className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/55 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-[11px] text-slate-500 tabular-nums">#{trace.seq}</span>
          <span
            className={`rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold ${getMethodBadgeClasses(trace.method)}`}
          >
            {trace.method.toUpperCase()}
          </span>
          <StatusBadge
            tone={getStatusTone(trace.responseStatus)}
            label={trace.responseStatus !== null ? String(trace.responseStatus) : 'Network Error'}
            className="tabular-nums"
          />
          <span className="font-mono text-[11px] text-slate-400 tabular-nums">
            {formatElapsedDuration(trace.durationMs)}
          </span>
        </div>

        <CopyButton
          text={curlCommand}
          label="Copy as cURL"
          copiedLabel="cURL Copied"
          ariaLabel={`Copy trace #${trace.seq} as cURL`}
        />
      </div>

      <div className="space-y-1">
        <p className="font-mono text-[11px] leading-relaxed break-all text-slate-200">
          {trace.url}
        </p>
        {stepName ? (
          <p className="text-[11px] text-slate-400">
            Step: <span className="font-medium text-slate-300">{stepName}</span>
          </p>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <HeadersSection title="Request Headers" headers={trace.requestHeaders} />
        <HeadersSection title="Response Headers" headers={trace.responseHeaders} />
      </div>

      {hasBody ? (
        <div className="space-y-2 pt-0.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-slate-400">Bodies</span>
            <fieldset className="m-0 border-0 p-0">
              <legend className="visually-hidden">Body format for trace #{trace.seq}</legend>
              <div className="inline-flex rounded-md border border-slate-800 bg-slate-950 p-0.5">
                <button
                  type="button"
                  aria-pressed={bodyMode === 'formatted'}
                  onClick={() => setBodyMode('formatted')}
                  className={`rounded px-2 py-0.5 text-[11px] font-medium transition ${
                    bodyMode === 'formatted'
                      ? 'bg-slate-800 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Formatted JSON
                </button>
                <button
                  type="button"
                  aria-pressed={bodyMode === 'raw'}
                  onClick={() => setBodyMode('raw')}
                  className={`rounded px-2 py-0.5 text-[11px] font-medium transition ${
                    bodyMode === 'raw'
                      ? 'bg-slate-800 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Raw
                </button>
              </div>
            </fieldset>
          </div>

          <TraceBodyBlock
            title="Request Body"
            body={trace.requestBody}
            headers={trace.requestHeaders}
            mode={bodyMode}
          />
          <TraceBodyBlock
            title="Response Body"
            body={trace.responseBody}
            headers={trace.responseHeaders}
            mode={bodyMode}
          />
        </div>
      ) : null}
    </article>
  );
}

export function HttpTraceViewer({ traces, steps, selectedStepId }: HttpTraceViewerProps) {
  const [scope, setScope] = useState<TraceScope>('selected_step');
  const [redactSecrets, setRedactSecrets] = useState(true);

  const stepNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const step of steps) {
      map.set(step.id, step.name);
    }
    return map;
  }, [steps]);

  const orderedTraces = useMemo(() => [...traces].sort((a, b) => a.seq - b.seq), [traces]);

  const effectiveScope: TraceScope = selectedStepId ? scope : 'all_run';
  const visibleTraces = useMemo(() => {
    if (effectiveScope === 'selected_step' && selectedStepId) {
      return orderedTraces.filter((trace) => trace.runStepId === selectedStepId);
    }
    return orderedTraces;
  }, [effectiveScope, orderedTraces, selectedStepId]);

  return (
    <div className="space-y-3">
      <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-900/50 p-2.5">
        {selectedStepId ? (
          <fieldset className="m-0 border-0 p-0">
            <legend className="visually-hidden">HTTP trace scope</legend>
            <div className="grid grid-cols-2 rounded-md border border-slate-800 bg-slate-950 p-0.5">
              <button
                type="button"
                aria-pressed={effectiveScope === 'selected_step'}
                onClick={() => setScope('selected_step')}
                className={`rounded px-2 py-1 text-xs font-medium transition ${
                  effectiveScope === 'selected_step'
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Selected step
              </button>
              <button
                type="button"
                aria-pressed={effectiveScope === 'all_run'}
                onClick={() => setScope('all_run')}
                className={`rounded px-2 py-1 text-xs font-medium transition ${
                  effectiveScope === 'all_run'
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                All run traces ({orderedTraces.length})
              </button>
            </div>
          </fieldset>
        ) : (
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>Showing all run traces</span>
            <span className="font-mono tabular-nums">{orderedTraces.length} total</span>
          </div>
        )}

        <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
          <input
            type="checkbox"
            checked={redactSecrets}
            onChange={(e) => setRedactSecrets(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-900 accent-sky-500 focus-visible:outline-2 focus-visible:outline-sky-400"
          />
          <Terminal className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
          <span>Redact secrets/tokens in cURL</span>
        </label>
      </div>

      {visibleTraces.length === 0 ? (
        <EmptyState
          icon={<Globe className="h-5 w-5 text-slate-400" aria-hidden="true" />}
          title={
            effectiveScope === 'selected_step'
              ? 'No HTTP traces for this step'
              : 'No HTTP traces recorded yet'
          }
          description={
            effectiveScope === 'selected_step'
              ? 'Browser-based authorize steps do not emit outbound HTTP traces. Select a token or userinfo step, or switch to All run traces.'
              : 'Execute a token exchange, userinfo, or token refresh step to inspect raw HTTP requests and responses.'
          }
          className="px-4 py-8"
        />
      ) : (
        <div className="space-y-3">
          {visibleTraces.map((trace) => (
            <HttpTraceCard
              key={trace.id}
              trace={trace}
              stepName={stepNameById.get(trace.runStepId) ?? null}
              redactSecrets={redactSecrets}
            />
          ))}
        </div>
      )}
    </div>
  );
}
