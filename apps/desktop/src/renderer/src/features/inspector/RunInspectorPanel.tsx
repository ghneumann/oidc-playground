import type { ClientDTO, JwtInspectionResult, Run, Server } from '@oidc-playground/shared';
import {
  AlertCircle,
  Braces,
  Clock,
  FileSearch,
  Globe,
  KeyRound,
  Layers,
  Link2,
  RefreshCw,
  UserCheck,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EmptyState } from '../../components/EmptyState.js';
import { JsonViewer } from '../../components/JsonViewer.js';
import { NoticeBanner } from '../../components/NoticeBanner.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import { api, getErrorMessage } from '../../lib/api.js';
import { AuthorizeCallbackView } from './AuthorizeCallbackView.js';
import { HttpTraceViewer } from './HttpTraceViewer.js';
import { JwtInspectionView } from './JwtInspectionView.js';
import { UserinfoClaimsView } from './UserinfoClaimsView.js';
import {
  type ContextualInspectorTabId,
  type InspectorTargetDescriptor,
  RUN_CONTEXT_TARGET,
  type RunInspectionTarget,
  formatStepElapsed,
  getContextualInspectorTabs,
} from './step-inspector-utils.js';
import {
  type InspectableTokenTab,
  resolveAllRunTokens,
  resolveStepOwnTokens,
} from './token-utils.js';

export interface RunInspectorPanelProps {
  server: Server;
  client: ClientDTO;
  run: Run | null;
  selectedStepId: RunInspectionTarget;
  liveAuthorizeUrl?: string | null;
  initialTab?: ContextualInspectorTabId;
}

const TOKEN_SUBTABS: Array<{ id: InspectableTokenTab; label: string }> = [
  { id: 'id_token', label: 'ID Token' },
  { id: 'access_token', label: 'Access Token' },
  { id: 'refresh_token', label: 'Refresh Token' },
];

function renderTabIcon(tabId: ContextualInspectorTabId) {
  switch (tabId) {
    case 'tokens':
    case 'latest_tokens':
      return <KeyRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
    case 'http':
      return <Globe className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
    case 'callback_params':
      return <Link2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
    case 'claims_response':
      return <UserCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
    case 'inputs_outputs':
    case 'full_context':
      return <Braces className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
  }
}

export function RunInspectorPanel({
  server,
  client,
  run,
  selectedStepId,
  liveAuthorizeUrl,
  initialTab,
}: RunInspectorPanelProps) {
  const selectedStep = useMemo(() => {
    if (!run || !selectedStepId || selectedStepId === RUN_CONTEXT_TARGET) {
      return null;
    }
    return run.steps.find((step) => step.id === selectedStepId) ?? null;
  }, [run, selectedStepId]);

  const target: InspectorTargetDescriptor | null = useMemo(() => {
    if (!run) {
      return null;
    }
    if (selectedStep) {
      return { kind: 'step', step: selectedStep };
    }
    return { kind: 'run_context' };
  }, [run, selectedStep]);

  const stepTraceCount = useMemo(() => {
    if (!run || !selectedStep) {
      return 0;
    }
    return run.traces.filter((trace) => trace.runStepId === selectedStep.id).length;
  }, [run, selectedStep]);

  const tabs = useMemo(
    () => (target ? getContextualInspectorTabs(target, stepTraceCount) : []),
    [target, stepTraceCount],
  );

  const targetKey = target
    ? target.kind === 'run_context'
      ? `${run?.id ?? ''}:context`
      : `${run?.id ?? ''}:step:${target.step.id}`
    : 'empty';

  const resolvedTokens = useMemo(() => {
    if (!run || !target) {
      return resolveAllRunTokens(null, null);
    }
    if (target.kind === 'run_context') {
      return resolveAllRunTokens(run, null);
    }
    return resolveStepOwnTokens(run, target.step.id);
  }, [run, target]);

  const defaultTab: ContextualInspectorTabId = useMemo(() => {
    if (
      target?.kind === 'step' &&
      target.step.status === 'failed' &&
      stepTraceCount > 0 &&
      tabs.some((tab) => tab.id === 'http')
    ) {
      if (target.step.type === 'token_exchange' || target.step.type === 'token_refresh') {
        const hasAnyToken = Boolean(
          resolvedTokens.id_token.token ||
            resolvedTokens.access_token.token ||
            resolvedTokens.refresh_token.token,
        );
        if (!hasAnyToken) {
          return 'http';
        }
      } else if (target.step.type === 'userinfo' && !target.step.outputs?.userinfo) {
        return 'http';
      }
    }
    return tabs[0]?.id ?? 'tokens';
  }, [
    target,
    stepTraceCount,
    tabs,
    resolvedTokens.id_token.token,
    resolvedTokens.access_token.token,
    resolvedTokens.refresh_token.token,
  ]);

  const [activeTab, setActiveTab] = useState<ContextualInspectorTabId>(
    () => initialTab ?? defaultTab,
  );
  const [activeTokenTab, setActiveTokenTab] = useState<InspectableTokenTab>('id_token');

  const [inspection, setInspection] = useState<JwtInspectionResult | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const requestSeqRef = useRef(0);
  const prevTargetKeyRef = useRef(targetKey);
  const prevJwksFetchedAtRef = useRef<string | null>(server.jwksFetchedAt);

  useEffect(() => {
    if (prevTargetKeyRef.current !== targetKey) {
      prevTargetKeyRef.current = targetKey;
      setActiveTab(defaultTab);
      if (resolvedTokens.id_token.token) {
        setActiveTokenTab('id_token');
      } else if (resolvedTokens.access_token.token) {
        setActiveTokenTab('access_token');
      } else if (resolvedTokens.refresh_token.token) {
        setActiveTokenTab('refresh_token');
      } else {
        setActiveTokenTab('id_token');
      }
    }
  }, [
    targetKey,
    defaultTab,
    resolvedTokens.id_token.token,
    resolvedTokens.access_token.token,
    resolvedTokens.refresh_token.token,
  ]);

  const effectiveTab: ContextualInspectorTabId | null = useMemo(() => {
    if (tabs.length === 0) {
      return null;
    }
    if (tabs.some((tab) => tab.id === activeTab)) {
      return activeTab;
    }
    return tabs[0]?.id ?? null;
  }, [tabs, activeTab]);

  const activeResolved = resolvedTokens[activeTokenTab];
  const isTokenTabActive = effectiveTab === 'tokens' || effectiveTab === 'latest_tokens';

  const runInspection = useCallback(() => {
    const requestId = ++requestSeqRef.current;
    const token = isTokenTabActive ? activeResolved.token : null;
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
    isTokenTabActive,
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

  if (!run || !target) {
    return (
      <section aria-label="Step inspector" className="flex h-full min-w-0 flex-col bg-[#0b101b]">
        <header className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-slate-800 bg-slate-950/75 px-4">
          <div className="flex items-center gap-2">
            <FileSearch className="h-4 w-4 shrink-0 text-sky-400" aria-hidden="true" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Step Inspector
            </h2>
          </div>
          <StatusBadge tone="neutral" label="Idle" />
        </header>
        <div className="flex flex-1 items-center justify-center p-6">
          <EmptyState
            icon={<FileSearch className="h-5 w-5 text-sky-400" aria-hidden="true" />}
            title="No run selected"
            description={`Launch or select a run for ${client.name} (${server.name}) to inspect step outputs, tokens, callbacks, claims, and HTTP traces.`}
            className="max-w-md px-6 py-10"
          />
        </div>
      </section>
    );
  }

  const stepDuration = selectedStep
    ? formatStepElapsed(selectedStep.startedAt, selectedStep.completedAt)
    : null;

  return (
    <section aria-label="Step inspector" className="flex h-full min-w-0 flex-col bg-[#0b101b]">
      {/* Aligned Column 3 Header */}
      <header className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-slate-800 bg-slate-950/75 px-4">
        {target.kind === 'step' ? (
          <>
            <div className="flex min-w-0 items-center gap-2">
              <span className="font-mono text-xs font-semibold text-slate-500 tabular-nums">
                #{target.step.position + 1}
              </span>
              <h2 className="truncate text-sm font-semibold text-slate-100">{target.step.name}</h2>
              <code className="shrink-0 rounded bg-slate-800/90 px-1.5 py-0.5 font-mono text-[11px] text-sky-300">
                {target.step.type}
              </code>
              <StatusBadge
                tone={target.step.origin === 'ad_hoc' ? 'info' : 'neutral'}
                label={target.step.origin === 'ad_hoc' ? 'ad-hoc' : 'template'}
              />
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {stepDuration ? (
                <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-400 tabular-nums">
                  <Clock className="h-3 w-3" aria-hidden="true" />
                  <span>{stepDuration}</span>
                </span>
              ) : null}
              <StatusBadge variant={target.step.status} />
            </div>
          </>
        ) : (
          <>
            <div className="flex min-w-0 items-center gap-2">
              <Layers className="h-4 w-4 shrink-0 text-sky-400" aria-hidden="true" />
              <h2 className="truncate text-sm font-semibold text-slate-100">
                Run Context / Latest Tokens
              </h2>
            </div>
            <StatusBadge variant={run.status} />
          </>
        )}
      </header>

      {/* Step-level Error Banner (above tabs) */}
      {selectedStep?.errorMessage ? (
        <div className="shrink-0 bg-slate-950/40 px-4 pt-3 pb-1">
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
          >
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" aria-hidden="true" />
            <p className="min-w-0 flex-1 leading-relaxed break-words">
              <span className="font-semibold text-rose-100">Step error:</span>{' '}
              {selectedStep.errorMessage}
            </p>
          </div>
        </div>
      ) : null}

      {/* Contextual Tabs */}
      <div className="shrink-0 border-b border-slate-800 bg-slate-950/40 px-4">
        <div role="tablist" aria-label="Step inspector tabs" className="-mb-px flex gap-1">
          {tabs.map((tab) => {
            const isActive = effectiveTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-medium transition focus-visible:outline-2 focus-visible:outline-sky-400 ${
                  isActive
                    ? 'border-sky-400 text-sky-200'
                    : 'border-transparent text-slate-400 hover:border-slate-700 hover:text-slate-200'
                }`}
              >
                {renderTabIcon(tab.id)}
                <span>{tab.label}</span>
                {tab.count !== undefined ? (
                  <span className="rounded bg-slate-800/90 px-1.5 py-0.2 font-mono text-[10px] text-slate-300 tabular-nums">
                    {tab.count}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      {/* Scrollable Contextual Body */}
      <div className="min-h-0 flex-1 overflow-y-auto p-5">
        {isTokenTabActive ? (
          <div
            role="tabpanel"
            aria-label={effectiveTab === 'latest_tokens' ? 'Latest Tokens' : 'Tokens'}
            className="space-y-4"
          >
            <div className="flex flex-wrap items-center gap-2">
              <div
                role="tablist"
                aria-label="Token type"
                className="inline-flex rounded-lg border border-slate-800 bg-slate-950 p-0.5"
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
                      className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition focus-visible:outline-2 focus-visible:outline-sky-400 ${
                        selected
                          ? 'bg-slate-800 text-slate-100 shadow-sm'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                          hasToken ? 'bg-emerald-400' : 'bg-slate-700'
                        }`}
                        aria-hidden="true"
                      />
                      <span>{subtab.label}</span>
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
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-600 hover:text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${inspecting ? 'animate-spin text-sky-400' : ''}`}
                    aria-hidden="true"
                  />
                  <span>Re-verify</span>
                </button>
              ) : null}
            </div>

            {!activeResolved.token ? (
              <EmptyState
                icon={<KeyRound className="h-5 w-5 text-slate-400" aria-hidden="true" />}
                title={`No ${TOKEN_SUBTABS.find((t) => t.id === activeTokenTab)?.label ?? 'token'} available`}
                description={
                  selectedStep
                    ? `"${selectedStep.name}" did not emit this token.`
                    : 'Run a token exchange or refresh step to populate latest tokens in run context.'
                }
                className="px-4 py-10"
              />
            ) : inspectError ? (
              <NoticeBanner tone="danger" title="Token inspection failed">
                {inspectError}
              </NoticeBanner>
            ) : inspecting && !inspection ? (
              <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-6 text-center text-xs text-slate-400">
                Inspecting token and verifying signature…
              </div>
            ) : inspection ? (
              <JwtInspectionView
                result={inspection}
                compact={false}
                sourceLabel={activeResolved.sourceLabel}
                tokenKindLabel={TOKEN_SUBTABS.find((t) => t.id === activeTokenTab)?.label}
              />
            ) : null}
          </div>
        ) : null}

        {effectiveTab === 'http' && selectedStep ? (
          <div role="tabpanel" aria-label="HTTP">
            <HttpTraceViewer traces={run.traces} selectedStepId={selectedStep.id} />
          </div>
        ) : null}

        {effectiveTab === 'callback_params' && selectedStep ? (
          <div role="tabpanel" aria-label="Callback & Params">
            <AuthorizeCallbackView step={selectedStep} liveAuthorizeUrl={liveAuthorizeUrl} />
          </div>
        ) : null}

        {effectiveTab === 'claims_response' && selectedStep ? (
          <div role="tabpanel" aria-label="Claims Response">
            <UserinfoClaimsView step={selectedStep} />
          </div>
        ) : null}

        {effectiveTab === 'inputs_outputs' && selectedStep ? (
          <div role="tabpanel" aria-label="Inputs & Outputs" className="space-y-4">
            <JsonViewer
              title="Resolved Inputs (inputsResolved)"
              value={selectedStep.inputsResolved}
              emptyMessage="No resolved inputs recorded for this step."
              maxHeightClassName="max-h-72"
            />
            <JsonViewer
              title="Step Outputs (outputs)"
              value={selectedStep.outputs}
              emptyMessage="No outputs recorded for this step yet."
              maxHeightClassName="max-h-96"
            />
          </div>
        ) : null}

        {effectiveTab === 'full_context' ? (
          <div role="tabpanel" aria-label="Full Context">
            <JsonViewer
              title="Run Context (run.context)"
              value={run.context}
              emptyMessage="No run context recorded yet."
              maxHeightClassName="max-h-[38rem]"
            />
          </div>
        ) : null}
      </div>
    </section>
  );
}
