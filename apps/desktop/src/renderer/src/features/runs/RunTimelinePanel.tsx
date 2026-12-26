import type {
  AdHocStepInput,
  ClientDTO,
  Experiment,
  Run,
  RunStatus,
  RunStep,
  RunSummary,
  Server,
} from '@oidc-playground/shared';
import {
  Clock,
  ExternalLink,
  FastForward,
  History,
  Layers,
  Pause,
  Pencil,
  Play,
  Radio,
  StepForward,
  Trash2,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { ConfirmModal } from '../../components/ConfirmModal.js';
import { CopyButton } from '../../components/CopyButton.js';
import { EmptyState } from '../../components/EmptyState.js';
import { NoticeBanner } from '../../components/NoticeBanner.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import { api, getErrorMessage } from '../../lib/api.js';
import { RunInspectorPanel } from '../inspector/RunInspectorPanel.js';
import { RUN_CONTEXT_TARGET, type RunInspectionTarget } from '../inspector/step-inspector-utils.js';
import { AdHocStepComposer } from './AdHocStepComposer.js';
import { RunStepDialog, type RunStepDraftValues } from './RunStepDialog.js';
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
  onEditExperiment?: () => void;
}

interface PendingEditTarget {
  step: RunStep;
  stepIndex: number;
  initialDraft: RunStepDraftValues;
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
  onEditExperiment,
}: RunTimelinePanelProps) {
  const [liveRun, setLiveRun] = useState<Run | null>(selectedRun);
  const [liveAuthorizeUrlsByRunId, setLiveAuthorizeUrlsByRunId] = useState<
    Record<string, string | null>
  >({});
  const [busyAction, setBusyAction] = useState<
    'step_next' | 'continue' | 'pause' | 'delete_run' | 'save_pending' | 'remove_pending' | null
  >(null);
  const [editingTarget, setEditingTarget] = useState<PendingEditTarget | null>(null);
  const [deleteTargetRun, setDeleteTargetRun] = useState<RunSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLiveRun(selectedRun);
    setEditingTarget((prev) => {
      if (!prev || !selectedRun) {
        return null;
      }
      const stillPending = selectedRun.steps.some(
        (step) => step.id === prev.step.id && step.status === 'pending',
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

  const handlePauseRun = async () => {
    if (!effectiveRun) {
      return;
    }
    setBusyAction('pause');
    setError(null);
    try {
      const updated = await api.pauseRun(effectiveRun.id);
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

  const startEditingPendingStep = (step: RunStep, stepIndex: number) => {
    if (step.status !== 'pending') {
      return;
    }
    setError(null);
    setEditingTarget({
      step,
      stepIndex,
      initialDraft: {
        name: step.name,
        enabled: step.enabled,
        continueOnError: step.continueOnError,
        config: structuredClone(step.configSnapshot),
      },
    });
  };

  const handleSavePendingEdit = async (values: RunStepDraftValues) => {
    if (!effectiveRun || !editingTarget) {
      return;
    }
    setBusyAction('save_pending');
    setError(null);
    try {
      const patch = buildPendingStepPatch(editingTarget.step.type, values);
      const updated = await api.updatePendingRunStep({
        runId: effectiveRun.id,
        runStepId: editingTarget.step.id,
        patch,
      });
      setLiveRun(updated);
      setEditingTarget(null);
      await onRunsChanged();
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
      if (editingTarget?.step.id === runStepId) {
        setEditingTarget(null);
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

        {/* Pinned Debugger Toolbar (hidden during waiting_callback & terminal states) */}
        {effectiveRun &&
        effectiveRun.status !== 'waiting_callback' &&
        (capabilities.canStepNext || capabilities.canContinue || capabilities.canPause) ? (
          <div className="shrink-0 border-b border-slate-800 bg-slate-950/40 px-3 py-2">
            {effectiveRun.status === 'running' ? (
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-xs text-sky-300">
                  <span
                    className="h-2 w-2 animate-pulse rounded-full bg-sky-400"
                    aria-hidden="true"
                  />
                  <span>Executing step…</span>
                </span>
                <button
                  type="button"
                  disabled={busyAction === 'pause'}
                  onClick={() => void handlePauseRun()}
                  className="inline-flex items-center gap-1 rounded-md border border-amber-500/45 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-200 transition hover:bg-amber-500/20 focus-visible:outline-2 focus-visible:outline-amber-400 disabled:opacity-45"
                >
                  <Pause className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>{busyAction === 'pause' ? 'Pausing…' : 'Pause'}</span>
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {capabilities.canStepNext ? (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleStepNext()}
                    title="Execute only the next pending step"
                    className="inline-flex items-center justify-center gap-1.5 rounded-md border border-sky-500 bg-sky-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-sky-500 focus-visible:outline-2 focus-visible:outline-sky-400 disabled:opacity-45"
                  >
                    <StepForward className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{busyAction === 'step_next' ? 'Running…' : 'Next Step'}</span>
                  </button>
                ) : null}

                {capabilities.canContinue ? (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleContinue()}
                    title="Run all remaining pending steps"
                    className="inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-700 bg-slate-800/90 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-sky-400 disabled:opacity-45"
                  >
                    <FastForward
                      className="h-3.5 w-3.5 shrink-0 text-emerald-400"
                      aria-hidden="true"
                    />
                    <span>{busyAction === 'continue' ? 'Running…' : 'Run All'}</span>
                  </button>
                ) : null}
              </div>
            )}
          </div>
        ) : null}

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          {error ? (
            <NoticeBanner tone="danger" title="Run execution error">
              {error}
            </NoticeBanner>
          ) : null}

          {!effectiveRun ? (
            <EmptyState
              title="No run selected"
              description={
                experiment.steps.length > 0
                  ? `${experiment.steps.length} ${experiment.steps.length === 1 ? 'step' : 'steps'} configured: ${experiment.steps.map((s) => s.name).join(' → ')}`
                  : 'No steps configured yet. Edit the experiment to add OIDC steps.'
              }
              actions={
                onEditExperiment ? (
                  <button
                    type="button"
                    onClick={onEditExperiment}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-sky-400"
                  >
                    <Pencil className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                    <span>Edit Pipeline</span>
                  </button>
                ) : undefined
              }
              className="px-4 py-10"
            />
          ) : (
            <>
              {/* Prominent waiting_callback Banner */}
              {effectiveRun.status === 'waiting_callback' ? (
                <output className="block space-y-2.5 rounded-lg border border-amber-500/45 bg-amber-500/10 p-3 text-amber-100">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <Radio
                        className="h-3.5 w-3.5 shrink-0 animate-pulse text-amber-400"
                        aria-hidden="true"
                      />
                      <h3 className="truncate text-xs font-semibold text-amber-200">
                        Waiting for Callback
                      </h3>
                    </div>

                    <button
                      type="button"
                      disabled={busyAction === 'pause'}
                      onClick={() => void handlePauseRun()}
                      className="inline-flex shrink-0 items-center gap-1 rounded border border-amber-400/50 bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-100 transition hover:bg-amber-500/25 focus-visible:outline-2 focus-visible:outline-amber-400 disabled:opacity-50"
                    >
                      <Pause className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                      <span>{busyAction === 'pause' ? 'Pausing…' : 'Pause'}</span>
                    </button>
                  </div>

                  <p className="text-[11px] leading-relaxed text-amber-200/80">
                    Finish login to return to{' '}
                    <code className="rounded bg-amber-950/60 px-1 py-0.2 font-mono text-[10px]">
                      {client.redirectUri}
                    </code>
                  </p>

                  {waitingAuthorizeUrl ? (
                    <>
                      <div className="max-h-16 overflow-y-auto rounded border border-amber-500/30 bg-slate-950/90 p-2 font-mono text-[10px] leading-4 break-all text-amber-100/90">
                        {waitingAuthorizeUrl}
                      </div>

                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleOpenWaitingUrl(waitingAuthorizeUrl)}
                          className="inline-flex items-center justify-center gap-1.5 rounded-md border border-amber-400/50 bg-amber-500/20 px-2.5 py-1.5 text-[11px] font-medium text-amber-100 transition hover:bg-amber-500/30 focus-visible:outline-2 focus-visible:outline-amber-400"
                        >
                          <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span>Open Browser</span>
                        </button>
                        <CopyButton
                          text={waitingAuthorizeUrl}
                          label="Copy URL"
                          size="xs"
                          className="w-full justify-center py-1.5 text-[11px]"
                        />
                      </div>
                    </>
                  ) : null}
                </output>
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
                            title={step.errorMessage ?? undefined}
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
                          </button>

                          {canMutatePending ? (
                            <div className="mt-2 flex items-center justify-end gap-1.5 border-t border-slate-800/80 pt-2">
                              <button
                                type="button"
                                disabled={busyAction !== null}
                                aria-label={`Edit pending step ${step.name}`}
                                onClick={() => startEditingPendingStep(step, index)}
                                className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] font-medium text-slate-200 transition hover:border-sky-500/50 hover:text-sky-200 disabled:opacity-50"
                              >
                                <Pencil className="h-3 w-3" aria-hidden="true" />
                                <span>Edit</span>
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
                      </li>
                    );
                  })}
                </ol>
              )}
            </>
          )}
        </div>

        {/* Sticky Footer: Add Ad-Hoc Step dropdown + dialog */}
        {effectiveRun ? (
          <div className="shrink-0 border-t border-slate-800 bg-slate-950/60 p-2.5">
            <AdHocStepComposer
              run={effectiveRun}
              client={client}
              disabled={!capabilities.canAppendStep || busyAction !== null}
              onAppendStep={handleAppendAdHocStep}
            />
          </div>
        ) : null}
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

      <RunStepDialog
        open={effectiveRun !== null && editingTarget !== null}
        mode="edit"
        runId={effectiveRun?.id ?? ''}
        type={editingTarget?.step.type ?? null}
        initialDraft={editingTarget?.initialDraft ?? null}
        client={client}
        priorSteps={
          effectiveRun && editingTarget
            ? getRunPriorSteps(effectiveRun.steps, editingTarget.stepIndex)
            : []
        }
        onSubmit={handleSavePendingEdit}
        onCancel={() => setEditingTarget(null)}
      />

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
