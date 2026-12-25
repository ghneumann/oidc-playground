import type {
  AdHocStepInput,
  ClientDTO,
  Experiment,
  Run,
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
  Pencil,
  PlayCircle,
  Radio,
  Square,
  StepForward,
  Trash2,
  X,
} from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { ConfirmModal } from '../../components/ConfirmModal.js';
import { CopyButton } from '../../components/CopyButton.js';
import { NoticeBanner } from '../../components/NoticeBanner.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import { api, getErrorMessage } from '../../lib/api.js';
import { StepConfigEditor } from '../experiments/index.js';
import { AdHocStepComposer } from './AdHocStepComposer.js';
import {
  buildPendingStepPatch,
  formatDurationMs,
  formatRunTimestamp,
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
  selectedStepId: string | null;
  onSelectRun: (runId: string | null) => void;
  onSelectStep: (stepId: string | null) => void;
  onRunsChanged: () => void | Promise<void>;
}

interface PendingEditDraft {
  runStepId: string;
  name: string;
  enabled: boolean;
  continueOnError: boolean;
  config: StepConfig;
}

export function RunTimelinePanel({
  client,
  experiment,
  runs,
  selectedRun,
  selectedStepId,
  onSelectRun,
  onSelectStep,
  onRunsChanged,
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

  const handleStepNext = async () => {
    if (!effectiveRun) {
      return;
    }
    setBusyAction('step_next');
    setError(null);
    try {
      const updated = await api.stepNextRun(effectiveRun.id);
      setLiveRun(updated);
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

  return (
    <section
      aria-labelledby="runs-timeline-heading"
      className="rounded-xl border border-slate-800 bg-slate-900/50 p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
        <div className="flex items-center gap-2">
          <PlayCircle className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          <h2 id="runs-timeline-heading" className="text-sm font-semibold text-slate-100">
            Run Execution &amp; Step Timeline
          </h2>
          <span className="text-xs text-slate-400">({experiment.name})</span>
        </div>
        <StatusBadge tone="neutral" label={`${runs.length} recorded runs`} />
      </div>

      {error ? (
        <NoticeBanner tone="danger" title="Run execution error" className="mt-4">
          {error}
        </NoticeBanner>
      ) : null}

      {/* Run History Selector / List */}
      <div className="mt-4">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
          <History className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Run History</span>
        </div>

        {runs.length === 0 ? (
          <p className="mt-2 rounded-lg border border-dashed border-slate-800 bg-slate-950/40 px-4 py-4 text-xs text-slate-400">
            No runs recorded for this experiment yet. Launch a run from the Execution Bar above.
          </p>
        ) : (
          <ul className="mt-2.5 grid gap-2 sm:grid-cols-2">
            {runs.map((summary) => {
              const isSelected = effectiveRun?.id === summary.id;
              return (
                <li
                  key={summary.id}
                  className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 transition ${
                    isSelected
                      ? 'border-sky-500/60 bg-sky-500/10'
                      : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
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
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-slate-200">
                        #{summary.id.slice(0, 8)}
                      </span>
                      <StatusBadge variant={summary.status} />
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                        {summary.executionMode === 'step_by_step' ? 'step-by-step' : 'auto'}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                      <span className="tabular-nums">{summary.stepCount} steps</span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">{formatRunTimestamp(summary.startedAt)}</span>
                    </div>
                  </button>

                  <button
                    type="button"
                    aria-label={`Delete run ${summary.id.slice(0, 8)}`}
                    disabled={busyAction !== null}
                    onClick={() => setDeleteTargetRun(summary)}
                    className="rounded border border-slate-800 bg-slate-900 p-1.5 text-slate-400 transition hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Selected Run Details */}
      {effectiveRun ? (
        <div className="mt-5 space-y-4 border-t border-slate-800 pt-4">
          {/* Prominent waiting_callback Banner */}
          {effectiveRun.status === 'waiting_callback' ? (
            <output className="block rounded-lg border border-amber-500/50 bg-amber-500/10 p-4 text-amber-100">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <Radio className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
                    <h3 className="text-sm font-semibold text-amber-200">
                      Waiting for Loopback Callback
                    </h3>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-amber-200/90">
                    Complete authentication in your browser to redirect back to{' '}
                    <code className="rounded bg-amber-950/60 px-1 py-0.5 font-mono text-[11px]">
                      {client.redirectUri}
                    </code>
                    .
                  </p>
                </div>

                <button
                  type="button"
                  disabled={busyAction === 'cancel'}
                  onClick={() => void handleCancelRun()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/50 bg-rose-500/20 px-3 py-1.5 text-xs font-medium text-rose-200 transition hover:bg-rose-500/30 disabled:opacity-50"
                >
                  <Square className="h-3 w-3" aria-hidden="true" />
                  <span>{busyAction === 'cancel' ? 'Cancelling…' : 'Cancel Run'}</span>
                </button>
              </div>

              {waitingAuthorizeUrl ? (
                <div className="mt-3 space-y-2">
                  <div className="overflow-x-auto rounded border border-amber-500/30 bg-slate-950/90 p-2.5 font-mono text-[11px] break-all text-amber-100">
                    {waitingAuthorizeUrl}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <CopyButton text={waitingAuthorizeUrl} label="Copy URL" size="sm" />
                    <button
                      type="button"
                      onClick={() => void handleOpenWaitingUrl(waitingAuthorizeUrl)}
                      className="inline-flex items-center gap-1.5 rounded border border-amber-400/50 bg-amber-500/20 px-2.5 py-1.5 text-xs font-medium text-amber-100 transition hover:bg-amber-500/30 focus-visible:outline-2 focus-visible:outline-amber-400"
                    >
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Open in Browser</span>
                    </button>
                  </div>
                </div>
              ) : null}
            </output>
          ) : null}

          {/* Live Run Header & Execution Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/60 px-4 py-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="font-mono text-xs font-semibold text-slate-200">
                Run #{effectiveRun.id.slice(0, 8)}
              </span>
              <StatusBadge variant={effectiveRun.status} />
              <StatusBadge
                tone="neutral"
                label={effectiveRun.executionMode === 'step_by_step' ? 'Step-by-step' : 'Auto'}
              />
              {formatDurationMs(effectiveRun.startedAt, effectiveRun.completedAt) ? (
                <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-400 tabular-nums">
                  <Clock className="h-3 w-3" aria-hidden="true" />
                  <span>{formatDurationMs(effectiveRun.startedAt, effectiveRun.completedAt)}</span>
                </span>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!capabilities.canStepNext || busyAction !== null}
                onClick={() => void handleStepNext()}
                className="inline-flex items-center gap-1.5 rounded-md border border-sky-500 bg-sky-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-sky-500 focus-visible:outline-2 focus-visible:outline-sky-400 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <StepForward className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{busyAction === 'step_next' ? 'Running Step…' : 'Run Next Step'}</span>
              </button>

              <button
                type="button"
                disabled={!capabilities.canContinue || busyAction !== null}
                onClick={() => void handleContinue()}
                className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/50 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-200 transition hover:bg-emerald-500/25 focus-visible:outline-2 focus-visible:outline-emerald-400 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <FastForward className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{busyAction === 'continue' ? 'Continuing…' : 'Continue Remaining'}</span>
              </button>

              <button
                type="button"
                disabled={!capabilities.canCancel || busyAction === 'cancel'}
                onClick={() => void handleCancelRun()}
                className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20 focus-visible:outline-2 focus-visible:outline-rose-400 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Square className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{busyAction === 'cancel' ? 'Cancelling…' : 'Cancel'}</span>
              </button>
            </div>
          </div>

          {/* Ordered Step Timeline Cards */}
          {effectiveRun.steps.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-800 bg-slate-950/40 px-4 py-5 text-center text-xs text-slate-400">
              This run has no steps yet. Use <strong>+ Add Step</strong> below to append an ad-hoc
              step.
            </p>
          ) : (
            <ol className="space-y-2.5">
              {effectiveRun.steps.map((step, index) => {
                const isSelected = selectedStepId === step.id;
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
                        : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3 px-3.5 py-3">
                      <button
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => onSelectStep(step.id)}
                        className="min-w-0 flex-1 text-left focus-visible:outline-2 focus-visible:outline-sky-400"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-slate-500 tabular-nums">
                            #{index + 1}
                          </span>
                          <span className="text-xs font-semibold text-slate-100">{step.name}</span>
                          <code className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] text-sky-300">
                            {step.type}
                          </code>
                          <StatusBadge
                            tone={step.origin === 'ad_hoc' ? 'info' : 'neutral'}
                            label={step.origin === 'ad_hoc' ? 'ad-hoc' : 'template'}
                          />
                          <StatusBadge variant={step.status} />
                          {!step.enabled ? <StatusBadge tone="neutral" label="Disabled" /> : null}
                          {step.continueOnError ? (
                            <StatusBadge tone="warning" label="continueOnError" />
                          ) : null}
                        </div>

                        <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                          <span className="font-mono">id: {step.id.slice(0, 8)}</span>
                          {duration ? (
                            <span className="font-mono tabular-nums">Duration: {duration}</span>
                          ) : null}
                          <span className="tabular-nums">
                            {step.traceIds.length} HTTP{' '}
                            {step.traceIds.length === 1 ? 'trace' : 'traces'}
                          </span>
                        </div>

                        {step.errorMessage ? (
                          <p className="mt-1.5 rounded border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-200">
                            {step.errorMessage}
                          </p>
                        ) : null}
                      </button>

                      {canMutatePending ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            aria-label={`Edit pending step ${step.name}`}
                            onClick={() =>
                              isEditing ? setEditingDraft(null) : startEditingPendingStep(step)
                            }
                            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-200 transition hover:border-sky-500/50 hover:text-sky-200 disabled:opacity-50"
                          >
                            <Pencil className="h-3 w-3" aria-hidden="true" />
                            <span>{isEditing ? 'Close' : 'Edit'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            aria-label={`Remove pending step ${step.name}`}
                            onClick={() => void handleRemovePendingStep(step.id)}
                            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-medium text-rose-300 transition hover:border-rose-500/50 hover:bg-rose-500/10 disabled:opacity-50"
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
                        className="space-y-3 border-t border-slate-800 bg-slate-900/70 p-3.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-sky-200">
                            Edit Pending Step
                          </span>
                          <button
                            type="button"
                            onClick={() => setEditingDraft(null)}
                            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                          >
                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>

                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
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
                                className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                              />
                            </label>
                          </div>

                          <div className="flex items-end gap-4 pb-1.5">
                            <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-slate-300 select-none">
                              <input
                                type="checkbox"
                                checked={editingDraft.enabled}
                                onChange={(e) =>
                                  setEditingDraft((prev) =>
                                    prev ? { ...prev, enabled: e.target.checked } : prev,
                                  )
                                }
                                className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 text-sky-500"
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
                                className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 text-amber-500"
                              />
                              <span>continueOnError</span>
                            </label>
                          </div>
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
                        />

                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingDraft(null)}
                            className="rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={busyAction === 'save_pending'}
                            className="inline-flex items-center gap-1.5 rounded-md border border-sky-500 bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
                          >
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{busyAction === 'save_pending' ? 'Saving…' : 'Save Step'}</span>
                          </button>
                        </div>
                      </form>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          )}

          {/* Ad-hoc Step Composer at bottom of ANY Run (including completed/failed) */}
          <AdHocStepComposer
            run={effectiveRun}
            client={client}
            disabled={!capabilities.canAppendStep || busyAction !== null}
            onAppendStep={handleAppendAdHocStep}
          />
        </div>
      ) : runs.length > 0 ? (
        <p className="mt-4 text-xs text-slate-400">
          Select a Run above to inspect its step timeline, execute pending steps, or append ad-hoc
          steps.
        </p>
      ) : null}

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
    </section>
  );
}
