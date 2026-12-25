import type { ClientDTO, JwtInspectionResult, Run, Server } from '@oidc-playground/shared';
import { Braces, FileSearch, Globe, KeyRound, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EmptyState } from '../../components/EmptyState.js';
import { JsonViewer } from '../../components/JsonViewer.js';
import { NoticeBanner } from '../../components/NoticeBanner.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import { api, getErrorMessage } from '../../lib/api.js';
import { HttpTraceViewer } from './HttpTraceViewer.js';
import { JwtInspectionView } from './JwtInspectionView.js';
import { type InspectableTokenTab, resolveAllRunTokens } from './token-utils.js';

export interface RunInspectorPanelProps {
  server: Server;
  client: ClientDTO;
  run: Run | null;
  selectedStepId: string | null;
}

type InspectorTab = 'tokens' | 'traces' | 'outputs';

const TOKEN_SUBTABS: Array<{ id: InspectableTokenTab; label: string }> = [
  { id: 'id_token', label: 'ID Token' },
  { id: 'access_token', label: 'Access Token' },
  { id: 'refresh_token', label: 'Refresh Token' },
];

export function RunInspectorPanel({ server, client, run, selectedStepId }: RunInspectorPanelProps) {
  const [activeTab, setActiveTab] = useState<InspectorTab>('tokens');
  const [activeTokenTab, setActiveTokenTab] = useState<InspectableTokenTab>('id_token');

  const [inspection, setInspection] = useState<JwtInspectionResult | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const requestSeqRef = useRef(0);
  const prevJwksFetchedAtRef = useRef<string | null>(server.jwksFetchedAt);

  const resolvedTokens = useMemo(
    () => resolveAllRunTokens(run, selectedStepId),
    [run, selectedStepId],
  );

  const activeResolved = resolvedTokens[activeTokenTab];

  const selectedStep = useMemo(() => {
    if (!run || !selectedStepId) {
      return null;
    }
    return run.steps.find((step) => step.id === selectedStepId) ?? null;
  }, [run, selectedStepId]);

  const runInspection = useCallback(() => {
    const requestId = ++requestSeqRef.current;
    const token = activeResolved.token;
    if (!token) {
      setInspection(null);
      setInspectError(null);
      setInspecting(false);
      return;
    }

    setInspecting(true);
    setInspectError(null);

    void api
      .inspectJwt({
        token,
        tokenKind: activeTokenTab,
        serverId: server.id,
        clientId: client.id,
        ...(activeResolved.expectedNonce !== undefined
          ? { expectedNonce: activeResolved.expectedNonce }
          : {}),
        ...(activeResolved.accessTokenForAtHash !== undefined
          ? { accessTokenForAtHash: activeResolved.accessTokenForAtHash }
          : {}),
      })
      .then((result) => {
        if (requestSeqRef.current === requestId) {
          setInspection(result);
          setInspectError(null);
        }
      })
      .catch((err) => {
        if (requestSeqRef.current === requestId) {
          setInspection(null);
          setInspectError(getErrorMessage(err));
        }
      })
      .finally(() => {
        if (requestSeqRef.current === requestId) {
          setInspecting(false);
        }
      });
  }, [
    activeResolved.token,
    activeResolved.expectedNonce,
    activeResolved.accessTokenForAtHash,
    activeTokenTab,
    server.id,
    client.id,
  ]);

  useEffect(() => {
    runInspection();
    return () => {
      requestSeqRef.current += 1;
    };
  }, [runInspection]);

  useEffect(() => {
    if (prevJwksFetchedAtRef.current !== server.jwksFetchedAt) {
      prevJwksFetchedAtRef.current = server.jwksFetchedAt;
      runInspection();
    }
  }, [server.jwksFetchedAt, runInspection]);

  const traceCount = run?.traces.length ?? 0;

  return (
    <div data-issue="Issue #10" className="flex h-full min-w-0 flex-col p-4">
      <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-3">
        <div className="flex min-w-0 items-center gap-2">
          <FileSearch className="h-4 w-4 shrink-0 text-sky-400" aria-hidden="true" />
          <h2 className="truncate text-sm font-semibold text-slate-100">Inspector</h2>
        </div>
        {run ? <StatusBadge variant={run.status} /> : <StatusBadge tone="neutral" label="Idle" />}
      </div>

      {!run ? (
        <div className="mt-4">
          <EmptyState
            icon={<FileSearch className="h-5 w-5 text-sky-400" aria-hidden="true" />}
            title="No run selected"
            description={`Start or select a run for ${client.name} (${server.name}) to inspect ID/Access/Refresh tokens, raw HTTP traces, and step outputs.`}
            className="px-4 py-8"
          />
        </div>
      ) : (
        <div className="mt-3 flex min-h-0 flex-1 flex-col gap-3">
          <div
            role="tablist"
            aria-label="Run inspector sections"
            className="grid grid-cols-3 rounded-lg border border-slate-800 bg-slate-950 p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'tokens'}
              onClick={() => setActiveTab('tokens')}
              className={`inline-flex items-center justify-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium transition focus-visible:outline-2 focus-visible:outline-sky-400 ${
                activeTab === 'tokens'
                  ? 'bg-slate-800 text-slate-100 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <KeyRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Tokens</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'traces'}
              onClick={() => setActiveTab('traces')}
              className={`inline-flex items-center justify-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium transition focus-visible:outline-2 focus-visible:outline-sky-400 ${
                activeTab === 'traces'
                  ? 'bg-slate-800 text-slate-100 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Globe className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>HTTP</span>
              <span className="rounded bg-slate-900 px-1 py-0.2 font-mono text-[10px] text-slate-300 tabular-nums">
                {traceCount}
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'outputs'}
              onClick={() => setActiveTab('outputs')}
              className={`inline-flex items-center justify-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium transition focus-visible:outline-2 focus-visible:outline-sky-400 ${
                activeTab === 'outputs'
                  ? 'bg-slate-800 text-slate-100 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Braces className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Outputs</span>
            </button>
          </div>

          {activeTab === 'tokens' ? (
            <div role="tabpanel" aria-label="Tokens" className="space-y-3">
              <div className="flex items-center gap-1.5">
                <div
                  role="tablist"
                  aria-label="Token type"
                  className="grid flex-1 grid-cols-3 rounded-lg border border-slate-800 bg-slate-950 p-0.5"
                >
                  {TOKEN_SUBTABS.map((subtab) => {
                    const selected = activeTokenTab === subtab.id;
                    const hasToken = resolvedTokens[subtab.id].token !== null;
                    return (
                      <button
                        key={subtab.id}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        onClick={() => setActiveTokenTab(subtab.id)}
                        className={`flex items-center justify-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium transition focus-visible:outline-2 focus-visible:outline-sky-400 ${
                          selected
                            ? 'bg-slate-800 text-slate-100'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                            hasToken ? 'bg-emerald-400' : 'bg-slate-700'
                          }`}
                          aria-hidden="true"
                        />
                        <span className="truncate">{subtab.label}</span>
                      </button>
                    );
                  })}
                </div>

                {activeResolved.token ? (
                  <button
                    type="button"
                    onClick={runInspection}
                    disabled={inspecting}
                    title="Re-verify token against JWKS and current time"
                    aria-label="Re-verify token"
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-slate-800 bg-slate-900 text-slate-300 transition hover:border-slate-600 hover:text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400 disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${inspecting ? 'animate-spin text-sky-400' : ''}`}
                      aria-hidden="true"
                    />
                  </button>
                ) : null}
              </div>

              {!activeResolved.token ? (
                <EmptyState
                  icon={<KeyRound className="h-5 w-5 text-slate-400" aria-hidden="true" />}
                  title={`No ${TOKEN_SUBTABS.find((t) => t.id === activeTokenTab)?.label ?? 'token'} available`}
                  description={
                    selectedStep
                      ? `Neither "${selectedStep.name}" nor the run context contains this token yet.`
                      : 'Run a token exchange or refresh step to capture and inspect tokens.'
                  }
                  className="px-4 py-8"
                />
              ) : inspectError ? (
                <NoticeBanner tone="danger" title="Token inspection failed">
                  {inspectError}
                </NoticeBanner>
              ) : inspecting && !inspection ? (
                <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-4 text-center text-xs text-slate-400">
                  Inspecting token and verifying signature…
                </div>
              ) : inspection ? (
                <JwtInspectionView
                  result={inspection}
                  compact
                  sourceLabel={activeResolved.sourceLabel}
                  tokenKindLabel={TOKEN_SUBTABS.find((t) => t.id === activeTokenTab)?.label}
                />
              ) : null}
            </div>
          ) : null}

          {activeTab === 'traces' ? (
            <div role="tabpanel" aria-label="HTTP Traces">
              <HttpTraceViewer
                traces={run.traces}
                steps={run.steps}
                selectedStepId={selectedStepId}
              />
            </div>
          ) : null}

          {activeTab === 'outputs' ? (
            <div role="tabpanel" aria-label="Raw Outputs" className="space-y-3">
              {selectedStep ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-2">
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-slate-100">
                        #{selectedStep.position + 1} {selectedStep.name}
                      </div>
                      <div className="font-mono text-[11px] text-slate-400">
                        {selectedStep.type}
                      </div>
                    </div>
                    <StatusBadge variant={selectedStep.status} />
                  </div>

                  {selectedStep.errorMessage ? (
                    <NoticeBanner tone="danger" title="Step error">
                      {selectedStep.errorMessage}
                    </NoticeBanner>
                  ) : null}

                  <JsonViewer
                    title="Resolved Inputs (inputsResolved)"
                    value={selectedStep.inputsResolved}
                    emptyMessage="No resolved inputs recorded for this step."
                    maxHeightClassName="max-h-64"
                  />

                  <JsonViewer
                    title="Step Outputs (outputs)"
                    value={selectedStep.outputs}
                    emptyMessage="No outputs recorded for this step yet."
                    maxHeightClassName="max-h-80"
                  />
                </>
              ) : (
                <>
                  <div className="rounded-lg border border-slate-800 bg-slate-900/50 px-3 py-2 text-[11px] text-slate-400">
                    Showing overall <code className="text-slate-200">run.context</code>. Select a
                    step in the timeline to inspect per-step{' '}
                    <code className="text-slate-200">inputsResolved</code> and{' '}
                    <code className="text-slate-200">outputs</code>.
                  </div>

                  <JsonViewer
                    title="Run Context (run.context)"
                    value={run.context}
                    emptyMessage="No run context recorded yet."
                    maxHeightClassName="max-h-[30rem]"
                  />
                </>
              )}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
