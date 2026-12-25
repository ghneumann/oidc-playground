import type {
  AdHocStepInput,
  ClientDTO,
  Experiment,
  Run,
  RunStatus,
  RunStep,
  RunSummary,
  Server,
  StepConfig,
} from '@oidc-playground/shared';
import {
  Check,
  Clock,
  ExternalLink,
  FastForward,
  History,
  Layers,
  Pencil,
  Play,
  Plus,
  Radio,
  Square,
  StepForward,
  Trash2,
  X,
} from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { ConfirmModal } from '../../components/ConfirmModal.js';
import { CopyButton } from '../../components/CopyButton.js';
import { EmptyState } from '../../components/EmptyState.js';
import { NoticeBanner } from '../../components/NoticeBanner.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import { api, getErrorMessage } from '../../lib/api.js';
import { StepConfigEditor } from '../experiments/StepConfigEditor.js';
import { RunInspectorPanel } from '../inspector/RunInspectorPanel.js';
import { RUN_CONTEXT_TARGET, type RunInspectionTarget } from '../inspector/step-inspector-utils.js';
import { AdHocStepComposer } from './AdHocStepComposer.js';
import {
  buildPendingStepPatch,
  formatDurationMs,
  formatRelativeRunTime,
  formatRunStepProgress,
  formatRunTimestamp,
  getDefaultSelectedTarget,
  getRunExecutionCapabilities,
  getRunPriorSteps,
  resolveWaitingAuthorizeUrl,
} from './run-utils.js';

export interface RunTimelinePanelProps {
  server: Server;
  client: ClientDTO;
  experiment: Experiment;
  runs: RunSummary[];
  selectedRun: Run | null;
  selectedStepId: RunInspectionTarget;
  launching?: boolean;
  onSelectRun: (runId: string | null) => void;
  onSelectStep: (stepId: RunInspectionTarget) => void;
  onRunsChanged: () => void | Promise<void>;
  onRunAgain?: () => void;
}

interface PendingEditDraft {
  runStepId: string;
  name: string;
  enabled: boolean;
  continueOnError: boolean;
  config: StepConfig;
}

function getRunStatusDotClass(status: RunStatus): string {
  switch (status) {
    case 'completed':
      return 'bg-emerald-400';
    case 'failed':
      return 'bg-rose-400';
    case 'waiting_callback':
      return 'bg-amber-400 animate-pulse';
    case 'running':
      return 'bg-sky-400 animate-pulse';
    case 'paused':
      return 'bg-amber-300';
    case 'pending':
    case 'cancelled':
      return 'bg-slate-500';
  }
}

export function RunTimelinePanel({
  server,
  client,
  experiment,
  runs,
  selectedRun,
  selectedStepId,
  launching = false,
  onSelectRun,
  onSelectStep,
  onRunsChanged,
  onRunAgain,
}: RunTimelinePanelProps) {
  const [liveRun, setLiveRun] = useState<Run | null>(selectedRun);
  const [liveAuthorizeUrlsByRunId, setLiveAuthorizeUrlsByRunId] = useState<
    Record<string, string | null>
  >({});
  const [busyAction, setBusyAction] = useState<
    'step_next' | 'continue' | 'cancel' | 'delete_run' | 'save_pending' | 'remove_pending' | null
  >(null);
  const [editingDraft, setEditingDraft] = useState<PendingEditDraft | null>(null);
  const [deleteTargetRun, setDeleteTargetRun] = useState<RunSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLiveRun(selectedRun);
    setEditingDraft((prev) => {
      if (!prev || !selectedRun) {
        return null;
      }
      const stillPending = selectedRun.steps.some(
        (step) => step.id === prev.runStepId && step.status === 'pending',
      );
      return stillPending ? prev : null;
    });
  }, [selectedRun]);

  useEffect(() => {
    let unsubscribe: (() => void) | undefined;
    try {
      unsubscribe = api.onRunUpdated(({ run, activeAuthorizeUrl }) => {
        setLiveAuthorizeUrlsByRunId((prev) => {
          const nextUrl =
            run.status === 'waiting_callback' ? (activeAuthorizeUrl ?? prev[run.id] ?? null) : null;
          if (prev[run.id] === nextUrl) {
            return prev;
          }
          return { ...prev, [run.id]: nextUrl };
        });

        setLiveRun((prev) => {
          if (prev?.id === run.id || selectedRun?.id === run.id) {
            return run;
          }
          return prev;
        });
      });
    } catch {
      // Preload bridge unavailable in headless test environments.
    }
    return () => {
      unsubscribe?.();
    };
  }, [selectedRun?.id]);

  const effectiveRun = liveRun ?? selectedRun;
  const capabilities = getRunExecutionCapabilities(effectiveRun);
  const waitingAuthorizeUrl = resolveWaitingAuthorizeUrl(
    effectiveRun,
    effectiveRun ? liveAuthorizeUrlsByRunId[effectiveRun.id] : null,
  );

  const effectiveTarget: RunInspectionTarget = (() => {
    if (!effectiveRun) {
      return null;
    }
    if (selectedStepId === RUN_CONTEXT_TARGET) {
      return RUN_CONTEXT_TARGET;
    }
    if (selectedStepId && effectiveRun.steps.some((step) => step.id === selectedStepId)) {
      return selectedStepId;
    }
    return getDefaultSelectedTarget(effectiveRun);
  })();

  const handleStepNext = async () => {
    if (!effectiveRun) {
      return;
    }
    setBusyAction('step_next');
    setError(null);
    try {
      const nextPending = effectiveRun.steps.find((step) => step.status === 'pending');
      const updated = await api.stepNextRun(effectiveRun.id);
      setLiveRun(updated);
      if (nextPending) {
        onSelectStep(nextPending.id);
      }
      await onRunsChanged();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleContinue = async () => {
    if (!effectiveRun) {
      return;
    }
    setBusyAction('continue');
    setError(null);
    try {
      const updated = await api.continueRun(effectiveRun.id);
      setLiveRun(updated);
      await onRunsChanged();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleCancelRun = async () => {
    if (!effectiveRun) {
      return;
    }
    setBusyAction('cancel');
    setError(null);
    try {
      const updated = await api.cancelRun(effectiveRun.id);
      setLiveRun(updated);
      await onRunsChanged();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleOpenWaitingUrl = async (url: string) => {
    setError(null);
    try {
      await api.openExternal(url);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const handleDeleteRun = async () => {
    if (!deleteTargetRun) {
      return;
    }
    setBusyAction('delete_run');
    setError(null);
    try {
      const targetId = deleteTargetRun.id;
      await api.deleteRun(targetId);
      setDeleteTargetRun(null);
      if (effectiveRun?.id === targetId) {
        setLiveRun(null);
        onSelectRun(null);
        onSelectStep(null);
      }
      await onRunsChanged();
    } catch (err) {
      setError(getErrorMessage(err));
      setDeleteTargetRun(null);
    } finally {
      setBusyAction(null);
    }
  };

  const handleAppendAdHocStep = async (stepInput: AdHocStepInput) => {
    if (!effectiveRun) {
      return;
    }
    setError(null);
    const updated = await api.appendRunStep({
      runId: effectiveRun.id,
      step: stepInput,
    });
    setLiveRun(updated);
    const appended = updated.steps[updated.steps.length - 1];
    if (appended) {
      onSelectStep(appended.id);
    }
    await onRunsChanged();
  };

  const startEditingPendingStep = (step: RunStep) => {
    if (step.status !== 'pending') {
      return;
    }
    setError(null);
    setEditingDraft({
      runStepId: step.id,
      name: step.name,
      enabled: step.enabled,
      continueOnError: step.continueOnError,
      config: structuredClone(step.configSnapshot),
    });
  };

  const handleSavePendingEdit = async (event: FormEvent, step: RunStep) => {
    event.preventDefault();
    if (!effectiveRun || !editingDraft || editingDraft.runStepId !== step.id) {
      return;
    }
    setBusyAction('save_pending');
    setError(null);
    try {
      const patch = buildPendingStepPatch(step.type, editingDraft);
      const updated = await api.updatePendingRunStep({
        runId: effectiveRun.id,
        runStepId: step.id,
        patch,
      });
      setLiveRun(updated);
      setEditingDraft(null);
      await onRunsChanged();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleRemovePendingStep = async (runStepId: string) => {
    if (!effectiveRun) {
      return;
    }
    setBusyAction('remove_pending');
    setError(null);
    try {
      const updated = await api.removePendingRunStep({
        runId: effectiveRun.id,
        runStepId,
      });
      setLiveRun(updated);
      if (selectedStepId === runStepId) {
        onSelectStep(null);
      }
      if (editingDraft?.runStepId === runStepId) {
        setEditingDraft(null);
      }
      await onRunsChanged();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusyAction(null);
    }
  };

  const runDuration = effectiveRun
    ? formatDurationMs(effectiveRun.startedAt, effectiveRun.completedAt)
    : null;

  const hasIdToken = Boolean(effectiveRun?.context.idToken);
  const hasAccessToken = Boolean(effectiveRun?.context.accessToken);
  const hasRefreshToken = Boolean(effectiveRun?.context.refreshToken);

  return (
    <div
      aria-label={`Runs debugger for ${experiment.name}`}
      className="flex min-h-0 flex-1 overflow-hidden"
    >
      {/* Column 1: Run History (~210px) */}
      <aside
        aria-label="Run history"
        className="flex h-full w-[212px] shrink-0 flex-col border-r border-slate-800 bg-slate-950/60"
      >
        <header className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-slate-800 px-3">
          <div className="flex items-center gap-1.5">
            <History className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              History
            </h2>
          </div>

          {onRunAgain ? (
            <button
              type="button"
              disabled={launching}
              onClick={onRunAgain}
              className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 text-[11px] font-medium text-emerald-200 transition hover:bg-emerald-500/25 focus-visible:outline-2 focus-visible:outline-emerald-400 disabled:opacity-50"
            >
              <Plus className="h-3 w-3" aria-hidden="true" />
              <span>Run Again</span>
            </button>
          ) : null}
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {runs.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-800 bg-slate-900/30 p-3.5 text-center text-xs text-slate-400">
              <p>No runs recorded yet.</p>
              {onRunAgain ? (
                <button
                  type="button"
                  disabled={launching}
                  onClick={onRunAgain}
                  className="mt-2.5 inline-flex items-center gap-1.5 rounded-md border border-emerald-500 bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white transition hover:bg-emerald-500 disabled:opacity-50"
                >
                  <Play className="h-3 w-3" aria-hidden="true" />
                  <span>Start First Run</span>
                </button>
              ) : null}
            </div>
          ) : (
            <ul className="space-y-1">
              {runs.map((summary) => {
                const isSelected = effectiveRun?.id === summary.id;
                const progress = formatRunStepProgress(summary, effectiveRun);
                const relTime = formatRelativeRunTime(summary.startedAt);

                return (
                  <li
                    key={summary.id}
                    className={`group flex items-start gap-1 rounded-lg border px-2 py-2 transition ${
                      isSelected
                        ? 'border-sky-500/60 bg-sky-500/10'
                        : 'border-transparent hover:border-slate-800 hover:bg-slate-900/60'
                    }`}
                  >
                    <button
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => {
                        onSelectRun(summary.id);
                        onSelectStep(null);
                      }}
                      className="min-w-0 flex-1 text-left focus-visible:outline-2 focus-visible:outline-sky-400"
                    >
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`h-2 w-2 shrink-0 rounded-full ${getRunStatusDotClass(summary.status)}`}
                          aria-hidden="true"
                        />
                        <span className="truncate font-mono text-[11px] font-semibold text-slate-200">
                          #{summary.id.slice(0, 7)}
                        </span>
                        <span className="ml-auto shrink-0 rounded bg-slate-900/90 px-1.5 py-0.2 font-mono text-[10px] text-slate-400 tabular-nums">
                          {progress}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center justify-between gap-1.5 text-[11px] text-slate-400">
                        <span className="truncate" title={formatRunTimestamp(summary.startedAt)}>
                          {relTime}
                        </span>
                        {summary.executionMode === 'step_by_step' ? (
                          <span className="shrink-0 rounded bg-slate-800/80 px-1 py-0.2 text-[9px] font-medium text-slate-400">
                            step
                          </span>
                        ) : null}
                      </div>
                    </button>

                    <button
                      type="button"
                      aria-label={`Delete run ${summary.id.slice(0, 8)}`}
                      title="Delete run"
                      disabled={busyAction !== null}
                      onClick={() => setDeleteTargetRun(summary)}
                      className="mt-0.5 shrink-0 rounded p-1 text-slate-500 opacity-70 transition hover:bg-rose-500/15 hover:text-rose-300 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-sky-400 group-hover:opacity-100 disabled:opacity-30"
                    >
                      <Trash2 className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>

      {/* Column 2: Step Execution Timeline (~300px) */}
      <section
        aria-label="Step execution timeline"
        className="flex h-full w-[304px] shrink-0 flex-col border-r border-slate-800 bg-slate-950/30"
      >
        <header className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-slate-800 bg-slate-950/60 px-3">
          {effectiveRun ? (
            <>
              <div className="flex min-w-0 items-center gap-2">
                <span className="font-mono text-xs font-semibold text-slate-200">
                  #{effectiveRun.id.slice(0, 7)}
                </span>
                <StatusBadge variant={effectiveRun.status} />
              </div>
              {runDuration ? (
                <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] text-slate-400 tabular-nums">
                  <Clock className="h-3 w-3" aria-hidden="true" />
                  <span>{runDuration}</span>
                </span>
              ) : null}
            </>
          ) : (
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Step Timeline
            </h2>
          )}
        </header>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          {error ? (
            <NoticeBanner tone="danger" title="Run execution error">
              {error}
            </NoticeBanner>
          ) : null}

          {!effectiveRun ? (
            <EmptyState
              title="No run selected"
              description="Select a run from History or click Run above to start a new execution."
              className="px-4 py-10"
            />
          ) : (
            <>
              {/* Prominent waiting_callback Banner */}
              {effectiveRun.status === 'waiting_callback' ? (
                <output className="block space-y-2.5 rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-amber-100">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <Radio className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
                        <h3 className="text-xs font-semibold text-amber-200">
                          Waiting for Loopback Callback
                        </h3>
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-amber-200/85">
                        Finish login in browser to return to{' '}
                        <code className="rounded bg-amber-950/60 px-1 py-0.2 font-mono text-[10px]">
                          {client.redirectUri}
                        </code>
                      </p>
                    </div>
                  </div>

                  {waitingAuthorizeUrl ? (
                    <div className="max-h-20 overflow-y-auto rounded border border-amber-500/30 bg-slate-950/90 p-2 font-mono text-[10px] leading-4 break-all text-amber-100">
                      {waitingAuthorizeUrl}
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-1.5">
                    {waitingAuthorizeUrl ? (
                      <>
                        <CopyButton text={waitingAuthorizeUrl} label="Copy URL" size="xs" />
                        <button
                          type="button"
                          onClick={() => void handleOpenWaitingUrl(waitingAuthorizeUrl)}
                          className="inline-flex items-center gap-1 rounded border border-amber-400/50 bg-amber-500/20 px-2 py-1 text-[11px] font-medium text-amber-100 transition hover:bg-amber-500/30 focus-visible:outline-2 focus-visible:outline-amber-400"
                        >
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                          <span>Open Browser</span>
                        </button>
                      </>
                    ) : null}

                    <button
                      type="button"
                      disabled={busyAction === 'cancel'}
                      onClick={() => void handleCancelRun()}
                      className="inline-flex items-center gap-1 rounded border border-rose-500/50 bg-rose-500/20 px-2 py-1 text-[11px] font-medium text-rose-200 transition hover:bg-rose-500/30 disabled:opacity-50"
                    >
                      <Square className="h-3 w-3" aria-hidden="true" />
                      <span>{busyAction === 'cancel' ? 'Cancelling…' : 'Cancel'}</span>
                    </button>
                  </div>
                </output>
              ) : null}

              {/* Live Run Controls */}
              {capabilities.canStepNext || capabilities.canContinue || capabilities.canCancel ? (
                <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/60 p-2">
                  {capabilities.canStepNext ? (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void handleStepNext()}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md border border-sky-500 bg-sky-600 px-2.5 py-1.5 text-xs font-medium text-white transition hover:bg-sky-500 focus-visible:outline-2 focus-visible:outline-sky-400 disabled:opacity-45"
                    >
                      <StepForward className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{busyAction === 'step_next' ? 'Running…' : 'Run Next Step'}</span>
                    </button>
                  ) : null}

                  {capabilities.canContinue ? (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void handleContinue()}
                      title="Continue executing all remaining steps"
                      className="inline-flex items-center justify-center gap-1 rounded-md border border-emerald-500/50 bg-emerald-500/15 px-2.5 py-1.5 text-xs font-medium text-emerald-200 transition hover:bg-emerald-500/25 focus-visible:outline-2 focus-visible:outline-emerald-400 disabled:opacity-45"
                    >
                      <FastForward className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        {busyAction === 'continue' ? 'Continuing…' : 'Continue Remaining'}
                      </span>
                    </button>
                  ) : null}

                  {capabilities.canCancel && effectiveRun.status !== 'waiting_callback' ? (
                    <button
                      type="button"
                      disabled={busyAction === 'cancel'}
                      onClick={() => void handleCancelRun()}
                      className="inline-flex items-center justify-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20 focus-visible:outline-2 focus-visible:outline-rose-400 disabled:opacity-45"
                    >
                      <Square className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>{busyAction === 'cancel' ? 'Cancelling…' : 'Cancel'}</span>
                    </button>
                  ) : null}
                </div>
              ) : null}

              {/* Lightweight Top Selectable Item: Run Context / Latest Tokens */}
              <button
                type="button"
                aria-pressed={effectiveTarget === RUN_CONTEXT_TARGET}
                onClick={() => onSelectStep(RUN_CONTEXT_TARGET)}
                className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left transition focus-visible:outline-2 focus-visible:outline-sky-400 ${
                  effectiveTarget === RUN_CONTEXT_TARGET
                    ? 'border-sky-500/70 bg-sky-500/10 ring-1 ring-sky-500/30'
                    : 'border-slate-800 bg-slate-900/45 hover:border-slate-700 hover:bg-slate-900/80'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Layers className="h-3.5 w-3.5 shrink-0 text-sky-400" aria-hidden="true" />
                  <span className="truncate text-xs font-medium text-slate-200">
                    Run Context / Latest Tokens
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1 font-mono text-[9px]">
                  <span
                    className={`rounded px-1 py-0.2 ${
                      hasIdToken
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-slate-800 text-slate-500'
                    }`}
                  >
                    ID
                  </span>
                  <span
                    className={`rounded px-1 py-0.2 ${
                      hasAccessToken
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-slate-800 text-slate-500'
                    }`}
                  >
                    AT
                  </span>
                  <span
                    className={`rounded px-1 py-0.2 ${
                      hasRefreshToken
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-slate-800 text-slate-500'
                    }`}
                  >
                    RT
                  </span>
                </span>
              </button>

              {/* Ordered Step Cards */}
              {effectiveRun.steps.length === 0 ? (
                <p className="rounded-lg border border-dashed border-slate-800 bg-slate-900/30 px-3 py-5 text-center text-xs text-slate-400">
                  No steps in this run yet. Add an ad-hoc step below.
                </p>
              ) : (
                <ol className="space-y-1.5">
                  {effectiveRun.steps.map((step, index) => {
                    const isSelected = effectiveTarget === step.id;
                    const duration = formatDurationMs(step.startedAt, step.completedAt);
                    const isPending = step.status === 'pending';
                    const isEditing = editingDraft?.runStepId === step.id;
                    const canMutatePending = isPending && !capabilities.isActivelyExecuting;

                    return (
                      <li
                        key={step.id}
                        className={`rounded-lg border transition ${
                          isSelected
                            ? 'border-sky-500/70 bg-sky-500/10 ring-1 ring-sky-500/30'
                            : 'border-slate-800 bg-slate-900/50 hover:border-slate-700'
                        }`}
                      >
                        <div className="p-2.5">
                          <button
                            type="button"
                            aria-pressed={isSelected}
                            onClick={() => onSelectStep(step.id)}
                            className="w-full text-left focus-visible:outline-2 focus-visible:outline-sky-400"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-1.5">
                                <span className="font-mono text-[11px] font-semibold text-slate-500 tabular-nums">
                                  #{index + 1}
                                </span>
                                <span className="truncate text-xs font-semibold text-slate-100">
                                  {step.name}
                                </span>
                              </div>
                              <StatusBadge variant={step.status} />
                            </div>

                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px]">
                              <code className="rounded bg-slate-800/90 px-1.5 py-0.5 font-mono text-sky-300">
                                {step.type}
                              </code>
                              <span
                                className={`rounded border px-1.5 py-0.2 font-medium ${
                                  step.origin === 'ad_hoc'
                                    ? 'border-sky-500/35 bg-sky-500/10 text-sky-300'
                                    : 'border-slate-700/80 bg-slate-800/70 text-slate-400'
                                }`}
                              >
                                {step.origin === 'ad_hoc' ? 'ad-hoc' : 'template'}
                              </span>
                              {!step.enabled ? (
                                <span className="rounded bg-slate-800 px-1.5 py-0.2 text-slate-400">
                                  disabled
                                </span>
                              ) : null}
                              {duration ? (
                                <span className="ml-auto font-mono text-slate-400 tabular-nums">
                                  {duration}
                                </span>
                              ) : null}
                            </div>

                            {step.errorMessage ? (
                              <p className="mt-1.5 line-clamp-2 rounded border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-200">
                                {step.errorMessage}
                              </p>
                            ) : null}
                          </button>

                          {canMutatePending ? (
                            <div className="mt-2 flex items-center justify-end gap-1.5 border-t border-slate-800/80 pt-2">
                              <button
                                type="button"
                                disabled={busyAction !== null}
                                aria-label={`Edit pending step ${step.name}`}
                                onClick={() =>
                                  isEditing ? setEditingDraft(null) : startEditingPendingStep(step)
                                }
                                className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] font-medium text-slate-200 transition hover:border-sky-500/50 hover:text-sky-200 disabled:opacity-50"
                              >
                                <Pencil className="h-3 w-3" aria-hidden="true" />
                                <span>{isEditing ? 'Close' : 'Edit'}</span>
                              </button>
                              <button
                                type="button"
                                disabled={busyAction !== null}
                                aria-label={`Remove pending step ${step.name}`}
                                onClick={() => void handleRemovePendingStep(step.id)}
                                className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] font-medium text-rose-300 transition hover:border-rose-500/50 hover:bg-rose-500/10 disabled:opacity-50"
                              >
                                <Trash2 className="h-3 w-3" aria-hidden="true" />
                                <span>Remove</span>
                              </button>
                            </div>
                          ) : null}
                        </div>

                        {isEditing && editingDraft ? (
                          <form
                            onSubmit={(e) => void handleSavePendingEdit(e, step)}
                            className="space-y-3 border-t border-slate-800 bg-slate-950/85 p-3"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-sky-200">
                                Edit Pending Step
                              </span>
                              <button
                                type="button"
                                aria-label="Close pending step editor"
                                onClick={() => setEditingDraft(null)}
                                className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                              >
                                <X className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            </div>

                            <label className="block text-xs font-medium text-slate-300">
                              Step Name
                              <input
                                type="text"
                                required
                                value={editingDraft.name}
                                onChange={(e) =>
                                  setEditingDraft((prev) =>
                                    prev ? { ...prev, name: e.target.value } : prev,
                                  )
                                }
                                className="mt-1 w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                              />
                            </label>

                            <div className="flex flex-wrap items-center gap-3">
                              <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-slate-300 select-none">
                                <input
                                  type="checkbox"
                                  checked={editingDraft.enabled}
                                  onChange={(e) =>
                                    setEditingDraft((prev) =>
                                      prev ? { ...prev, enabled: e.target.checked } : prev,
                                    )
                                  }
                                  className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
                                />
                                <span>Enabled</span>
                              </label>

                              <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-slate-300 select-none">
                                <input
                                  type="checkbox"
                                  checked={editingDraft.continueOnError}
                                  onChange={(e) =>
                                    setEditingDraft((prev) =>
                                      prev ? { ...prev, continueOnError: e.target.checked } : prev,
                                    )
                                  }
                                  className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-amber-500"
                                />
                                <span>continueOnError</span>
                              </label>
                            </div>

                            <StepConfigEditor
                              type={step.type}
                              config={editingDraft.config}
                              client={client}
                              priorSteps={getRunPriorSteps(effectiveRun.steps, index)}
                              onChange={(nextConfig) =>
                                setEditingDraft((prev) =>
                                  prev ? { ...prev, config: nextConfig } : prev,
                                )
                              }
                              disabled={busyAction === 'save_pending'}
                              compact
                            />

                            <div className="flex items-center justify-end gap-1.5 pt-1">
                              <button
                                type="button"
                                onClick={() => setEditingDraft(null)}
                                className="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700"
                              >
                                Cancel
                              </button>
                              <button
                                type="submit"
                                disabled={busyAction === 'save_pending'}
                                className="inline-flex items-center gap-1 rounded-md border border-sky-500 bg-sky-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
                              >
                                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>{busyAction === 'save_pending' ? 'Saving…' : 'Save'}</span>
                              </button>
                            </div>
                          </form>
                        ) : null}
                      </li>
                    );
                  })}
                </ol>
              )}

              {/* Add Ad-Hoc Step composer available on ANY non-active Run */}
              <AdHocStepComposer
                run={effectiveRun}
                client={client}
                disabled={!capabilities.canAppendStep || busyAction !== null}
                onAppendStep={handleAppendAdHocStep}
              />
            </>
          )}
        </div>
      </section>

      {/* Column 3: Contextual Step Inspector (flex-1) */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <RunInspectorPanel
          server={server}
          client={client}
          run={effectiveRun}
          selectedStepId={effectiveTarget}
          liveAuthorizeUrl={waitingAuthorizeUrl}
        />
      </div>

      <ConfirmModal
        open={deleteTargetRun !== null}
        title="Delete run?"
        description={
          deleteTargetRun ? (
            <>
              Delete run{' '}
              <strong className="font-mono text-slate-100">
                #{deleteTargetRun.id.slice(0, 8)}
              </strong>{' '}
              and all of its recorded HTTP traces? This cannot be undone.
            </>
          ) : (
            ''
          )
        }
        confirmLabel="Delete Run"
        busy={busyAction === 'delete_run'}
        onConfirm={handleDeleteRun}
        onCancel={() => setDeleteTargetRun(null)}
      />
    </div>
  );
}
