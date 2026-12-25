import {
  type AuthorizeOpenMode,
  type ClientDTO,
  type ExecutionMode,
  type Experiment,
  type ExperimentStep,
  type Run,
  STEP_TYPES,
  type Server,
  type StepType,
} from '@oidc-playground/shared';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Copy,
  CopyPlus,
  FlaskConical,
  Link2,
  Play,
  Plus,
  RotateCcw,
  Save,
  SkipForward,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { type FormEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ConfirmModal } from '../../components/ConfirmModal.js';
import { NoticeBanner } from '../../components/NoticeBanner.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import { api, getErrorMessage } from '../../lib/api.js';
import { StepConfigEditor } from './StepConfigEditor.js';
import {
  STARTER_TEMPLATES,
  STEP_TYPE_META,
  type StarterTemplateId,
  applyAuthorizeOpenModeToSteps,
  applyStarterTemplate,
  areExperimentDraftsEqual,
  createDefaultExperimentStep,
  duplicateExperimentStep,
  getPriorStepOptions,
  moveExperimentStep,
  normalizeStepConfig,
  removeExperimentStep,
  validateExperimentDraft,
} from './step-utils.js';

export interface ExperimentWorkspacePanelProps {
  server: Server;
  client: ClientDTO;
  experiment: Experiment;
  activeRun: Run | null;
  onSelectRun: (runId: string | null) => void;
  onExperimentChanged: (experiment: Experiment) => void;
  onExperimentDeleted: (experimentId: string) => void;
}

export function ExperimentWorkspacePanel({
  server,
  client,
  experiment,
  activeRun,
  onSelectRun,
  onExperimentChanged,
  onExperimentDeleted,
}: ExperimentWorkspacePanelProps) {
  const [name, setName] = useState(experiment.name);
  const [description, setDescription] = useState(experiment.description);
  const [defaultExecutionMode, setDefaultExecutionMode] = useState<ExecutionMode>(
    experiment.defaultExecutionMode,
  );
  const [steps, setSteps] = useState<ExperimentStep[]>(() => structuredClone(experiment.steps));
  const [expandedStepIds, setExpandedStepIds] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(experiment.steps.map((step) => [step.id, true])),
  );

  const [saving, setSaving] = useState(false);
  const [duplicating, setDuplicating] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [launchingMode, setLaunchingMode] = useState<
    'browser' | 'copy_url' | 'step_by_step' | null
  >(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [pendingTemplateId, setPendingTemplateId] = useState<StarterTemplateId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const startingExperimentIdRef = useRef<string | null>(null);
  const preLaunchRunIdRef = useRef<string | null>(null);

  const nameInputId = useId();
  const descInputId = useId();
  const modeSelectId = useId();

  useEffect(() => {
    setName(experiment.name);
    setDescription(experiment.description);
    setDefaultExecutionMode(experiment.defaultExecutionMode);
    setSteps(structuredClone(experiment.steps));
    setExpandedStepIds((prev) => {
      const next: Record<string, boolean> = {};
      for (const step of experiment.steps) {
        next[step.id] = prev[step.id] ?? true;
      }
      return next;
    });
  }, [experiment]);

  useEffect(() => {
    let unsubscribe: (() => void) | undefined;
    try {
      unsubscribe = api.onRunUpdated(({ run }) => {
        if (
          startingExperimentIdRef.current === experiment.id &&
          run.experimentId === experiment.id &&
          run.id !== preLaunchRunIdRef.current
        ) {
          onSelectRun(run.id);
        }
      });
    } catch {
      // Preload bridge unavailable in headless test environments.
    }
    return () => {
      unsubscribe?.();
    };
  }, [experiment.id, onSelectRun]);

  const isDirty = useMemo(
    () =>
      !areExperimentDraftsEqual(experiment, {
        name,
        description,
        defaultExecutionMode,
        steps,
      }),
    [experiment, name, description, defaultExecutionMode, steps],
  );

  const buildNormalizedSteps = (sourceSteps: readonly ExperimentStep[]): ExperimentStep[] =>
    sourceSteps.map((step, index) => ({
      ...step,
      position: index,
      name: step.name.trim(),
      config: normalizeStepConfig(step.type, step.config),
    })) as ExperimentStep[];

  const persistExperimentDraft = async (overrideSteps?: ExperimentStep[]): Promise<Experiment> => {
    const rawSteps = overrideSteps ?? steps;
    const validationError = validateExperimentDraft(name, rawSteps);
    if (validationError) {
      throw new Error(validationError);
    }

    const normalizedSteps = buildNormalizedSteps(rawSteps);
    const updated = await api.updateExperiment(experiment.id, {
      name: name.trim(),
      description: description.trim(),
      defaultExecutionMode,
      steps: normalizedSteps,
    });
    setName(updated.name);
    setDescription(updated.description);
    setDefaultExecutionMode(updated.defaultExecutionMode);
    setSteps(structuredClone(updated.steps));
    onExperimentChanged(updated);
    return updated;
  };

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await persistExperimentDraft();
      setNotice('Experiment configuration saved.');
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDiscardChanges = () => {
    setName(experiment.name);
    setDescription(experiment.description);
    setDefaultExecutionMode(experiment.defaultExecutionMode);
    setSteps(structuredClone(experiment.steps));
    setError(null);
    setNotice(null);
  };

  const handleDuplicateExperiment = async () => {
    setDuplicating(true);
    setError(null);
    setNotice(null);
    try {
      const duplicated = await api.duplicateExperiment(experiment.id);
      setNotice(
        `Duplicated experiment as "${duplicated.name}". It is saved in the workspace under ${client.name}.`,
      );
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setDuplicating(false);
    }
  };

  const handleDeleteExperiment = async () => {
    setDeleting(true);
    setError(null);
    try {
      await api.deleteExperiment(experiment.id);
      setConfirmDeleteOpen(false);
      onExperimentDeleted(experiment.id);
    } catch (err) {
      setError(getErrorMessage(err));
      setConfirmDeleteOpen(false);
    } finally {
      setDeleting(false);
    }
  };

  const applyTemplateNow = (templateId: StarterTemplateId) => {
    const nextSteps = applyStarterTemplate(templateId, {
      defaultScopes: client.defaultScopes,
    });
    setSteps(nextSteps);
    setExpandedStepIds(Object.fromEntries(nextSteps.map((step) => [step.id, true])));
    setPendingTemplateId(null);
    setError(null);
    const meta = STARTER_TEMPLATES.find((t) => t.id === templateId);
    setNotice(
      meta
        ? `Loaded starter template "${meta.name}". Save or run to persist.`
        : 'Starter template applied.',
    );
  };

  const handleSelectTemplate = (templateId: StarterTemplateId) => {
    if (steps.length > 0) {
      setPendingTemplateId(templateId);
      return;
    }
    applyTemplateNow(templateId);
  };

  const handleAddStep = (type: StepType) => {
    const created = createDefaultExperimentStep(type, steps.length, {
      defaultScopes: client.defaultScopes,
    });
    setSteps((prev) => [...prev, created]);
    setExpandedStepIds((prev) => ({ ...prev, [created.id]: true }));
    setNotice(null);
  };

  const handleMoveStep = (index: number, direction: 'up' | 'down') => {
    setSteps((prev) => moveExperimentStep(prev, index, direction));
    setNotice(null);
  };

  const handleDuplicateStep = (index: number) => {
    setSteps((prev) => {
      const next = duplicateExperimentStep(prev, index);
      const inserted = next[index + 1];
      if (inserted) {
        setExpandedStepIds((expPrev) => ({ ...expPrev, [inserted.id]: true }));
      }
      return next;
    });
    setNotice(null);
  };

  const handleRemoveStep = (index: number) => {
    setSteps((prev) => removeExperimentStep(prev, index));
    setNotice(null);
  };

  const handleUpdateStep = (index: number, updater: (step: ExperimentStep) => ExperimentStep) => {
    setSteps((prev) => prev.map((step, idx) => (idx === index ? updater(step) : step)));
    setNotice(null);
  };

  const handleLaunchRun = async (launchKind: 'browser' | 'copy_url' | 'step_by_step') => {
    setLaunchingMode(launchKind);
    setError(null);
    setNotice(null);

    try {
      let targetSteps = steps;
      let forcedOpenMode: AuthorizeOpenMode | null = null;
      if (launchKind === 'browser') {
        forcedOpenMode = 'system_browser';
      } else if (launchKind === 'copy_url') {
        forcedOpenMode = 'copy_url';
      }

      if (forcedOpenMode !== null) {
        targetSteps = applyAuthorizeOpenModeToSteps(steps, forcedOpenMode);
      }

      const needsSave =
        isDirty ||
        JSON.stringify(buildNormalizedSteps(targetSteps)) !== JSON.stringify(experiment.steps);

      if (needsSave) {
        await persistExperimentDraft(targetSteps);
      }

      const executionMode: ExecutionMode = launchKind === 'step_by_step' ? 'step_by_step' : 'auto';

      startingExperimentIdRef.current = experiment.id;
      preLaunchRunIdRef.current = activeRun?.id ?? null;

      const startedRun = await api.startRun({
        experimentId: experiment.id,
        executionMode,
      });

      onSelectRun(startedRun.id);
      if (launchKind === 'step_by_step') {
        setNotice('Step-by-step run initialized. Use Run Next Step below to execute each step.');
      }
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      startingExperimentIdRef.current = null;
      preLaunchRunIdRef.current = null;
      setLaunchingMode(null);
    }
  };

  const toggleExpanded = (stepId: string) => {
    setExpandedStepIds((prev) => ({ ...prev, [stepId]: !(prev[stepId] ?? true) }));
  };

  const isLaunching = launchingMode !== null;

  return (
    <section
      aria-labelledby="experiment-heading"
      data-slot="Issue #9"
      className="rounded-xl border border-slate-800 bg-slate-900/60 p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span className="truncate">{server.name}</span>
            <span aria-hidden="true">/</span>
            <span className="truncate">{client.name}</span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2.5">
            <FlaskConical className="h-5 w-5 shrink-0 text-sky-400" aria-hidden="true" />
            <h1 id="experiment-heading" className="text-lg font-semibold text-slate-100">
              {experiment.name}
            </h1>
            <StatusBadge
              tone="info"
              label={
                defaultExecutionMode === 'step_by_step' ? 'Default: Step-by-step' : 'Default: Auto'
              }
            />
            <StatusBadge tone="neutral" label={`${steps.length} steps`} />
            {isDirty ? <StatusBadge tone="warning" label="Unsaved changes" /> : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeRun ? (
            <button
              type="button"
              onClick={() => onSelectRun(activeRun.id)}
              className="rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
            >
              Active Run: {activeRun.status}
            </button>
          ) : null}

          <button
            type="button"
            disabled={duplicating || isLaunching}
            onClick={() => void handleDuplicateExperiment()}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:opacity-50"
          >
            <CopyPlus className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
            <span>{duplicating ? 'Duplicating…' : 'Duplicate Experiment'}</span>
          </button>

          <button
            type="button"
            disabled={deleting || isLaunching}
            onClick={() => setConfirmDeleteOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:opacity-50"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Delete</span>
          </button>
        </div>
      </div>

      {/* Execution Bar */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/75 px-4 py-3">
        <div>
          <p className="text-xs font-semibold text-slate-200">Execution Bar</p>
          <p className="text-[11px] text-slate-400">
            {isDirty
              ? 'Unsaved edits are auto-saved before launching a Run.'
              : 'Snapshots current steps into an immutable Run record.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isLaunching || saving}
            onClick={() => void handleLaunchRun('browser')}
            className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500 bg-emerald-600 px-3.5 py-2 text-xs font-medium text-white transition hover:bg-emerald-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{launchingMode === 'browser' ? 'Running…' : 'Run All (Browser)'}</span>
          </button>

          <button
            type="button"
            disabled={isLaunching || saving}
            onClick={() => void handleLaunchRun('copy_url')}
            className="inline-flex items-center gap-1.5 rounded-md border border-sky-500/50 bg-sky-500/15 px-3.5 py-2 text-xs font-medium text-sky-200 transition hover:bg-sky-500/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {launchingMode === 'copy_url' ? 'Waiting Callback…' : 'Run & Copy URL (Incognito)'}
            </span>
          </button>

          <button
            type="button"
            disabled={isLaunching || saving}
            onClick={() => void handleLaunchRun('step_by_step')}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-100 transition hover:border-slate-500 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <SkipForward className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
            <span>{launchingMode === 'step_by_step' ? 'Starting…' : 'Run Step-by-Step'}</span>
          </button>
        </div>
      </div>

      {error ? (
        <NoticeBanner tone="danger" title="Experiment error" className="mt-4">
          {error}
        </NoticeBanner>
      ) : null}

      {notice ? (
        <NoticeBanner tone="success" className="mt-4">
          {notice}
        </NoticeBanner>
      ) : null}

      {/* Metadata Form */}
      <form onSubmit={(e) => void handleSave(e)} className="mt-4 grid gap-4 sm:grid-cols-6">
        <div className="sm:col-span-2">
          <label htmlFor={nameInputId} className="block text-xs font-medium text-slate-300">
            Experiment name
          </label>
          <input
            id={nameInputId}
            type="text"
            required
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setNotice(null);
            }}
            className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
          />
        </div>

        <div className="sm:col-span-3">
          <label htmlFor={descInputId} className="block text-xs font-medium text-slate-300">
            Description
          </label>
          <input
            id={descInputId}
            type="text"
            value={description}
            placeholder="Optional notes on the OIDC flow or negative scenario under test"
            onChange={(e) => {
              setDescription(e.target.value);
              setNotice(null);
            }}
            className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
          />
        </div>

        <div className="sm:col-span-1">
          <label htmlFor={modeSelectId} className="block text-xs font-medium text-slate-300">
            Default mode
          </label>
          <select
            id={modeSelectId}
            value={defaultExecutionMode}
            onChange={(e) => {
              setDefaultExecutionMode(e.target.value as ExecutionMode);
              setNotice(null);
            }}
            className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
          >
            <option value="auto">Auto</option>
            <option value="step_by_step">Step-by-step</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 sm:col-span-6">
          <span className="font-mono text-xs text-slate-500">ID: {experiment.id}</span>
          <div className="flex items-center gap-2">
            {isDirty ? (
              <button
                type="button"
                disabled={saving}
                onClick={handleDiscardChanges}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-500 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Discard</span>
              </button>
            ) : null}
            <button
              type="submit"
              disabled={saving || !isDirty}
              className="inline-flex items-center gap-1.5 rounded-md border border-sky-500 bg-sky-600 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-sky-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{saving ? 'Saving…' : 'Save Experiment'}</span>
            </button>
          </div>
        </div>
      </form>

      {/* Starter Templates Picker */}
      <div className="mt-5 rounded-lg border border-slate-800 bg-slate-950/60 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Starter Templates
            </h2>
          </div>
          <span className="text-[11px] text-slate-500">
            Quickly scaffold a step pipeline for this experiment
          </span>
        </div>

        <div className="mt-3 grid gap-2.5 md:grid-cols-3">
          {STARTER_TEMPLATES.map((template) => (
            <button
              key={template.id}
              type="button"
              disabled={isLaunching}
              onClick={() => handleSelectTemplate(template.id)}
              className="flex flex-col items-start rounded-lg border border-slate-800 bg-slate-900/70 p-3 text-left transition hover:border-sky-500/50 hover:bg-slate-900 focus-visible:outline-2 focus-visible:outline-sky-400 disabled:opacity-50"
            >
              <span className="text-xs font-semibold text-slate-100">{template.name}</span>
              <span className="mt-1 text-[11px] leading-relaxed text-slate-400">
                {template.description}
              </span>
              <span className="mt-2 font-mono text-[10px] text-sky-300">
                {template.stepTypes.length === 0 ? '0 steps' : template.stepTypes.join(' → ')}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Step Builder */}
      <div className="mt-5 rounded-lg border border-slate-800 bg-slate-950/60 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            Step Pipeline ({steps.length})
          </h2>
          <div className="flex flex-wrap items-center gap-1.5">
            {STEP_TYPES.map((type) => (
              <button
                key={type}
                type="button"
                disabled={isLaunching}
                onClick={() => handleAddStep(type)}
                className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:border-sky-500/50 hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-sky-400 disabled:opacity-50"
              >
                <Plus className="h-3 w-3 text-sky-400" aria-hidden="true" />
                <span>{STEP_TYPE_META[type].label}</span>
              </button>
            ))}
          </div>
        </div>

        {steps.length === 0 ? (
          <div className="mt-3 rounded-lg border border-dashed border-slate-800 bg-slate-900/40 px-4 py-6 text-center">
            <p className="text-xs text-slate-400">
              This experiment has no steps yet. Choose a Starter Template above or add a step below.
            </p>
          </div>
        ) : (
          <ol className="mt-3 space-y-3">
            {steps.map((step, index) => {
              const isExpanded = expandedStepIds[step.id] ?? true;
              const priorSteps = getPriorStepOptions(steps, index);
              const hasExplicitStepRef =
                (step.type === 'token_exchange' &&
                  ((step.config.code.mode === 'from_context' && step.config.code.fromStepId) ||
                    (step.config.codeVerifier.mode === 'from_context' &&
                      step.config.codeVerifier.fromStepId))) ||
                (step.type === 'userinfo' &&
                  step.config.accessToken.mode === 'from_context' &&
                  step.config.accessToken.fromStepId) ||
                (step.type === 'token_refresh' &&
                  step.config.refreshToken.mode === 'from_context' &&
                  step.config.refreshToken.fromStepId);

              return (
                <li
                  key={step.id}
                  className={`rounded-lg border transition ${
                    step.enabled
                      ? 'border-slate-800 bg-slate-900/75'
                      : 'border-slate-800/70 bg-slate-900/35 opacity-80'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        aria-label={`${isExpanded ? 'Collapse' : 'Expand'} step ${step.name}`}
                        onClick={() => toggleExpanded(step.id)}
                        className="rounded p-1 text-slate-400 transition hover:bg-slate-800 hover:text-slate-200 focus-visible:outline-2 focus-visible:outline-sky-400"
                      >
                        {isExpanded ? (
                          <ChevronDown className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <ChevronRight className="h-4 w-4" aria-hidden="true" />
                        )}
                      </button>

                      <span className="font-mono text-xs font-semibold text-slate-500 tabular-nums">
                        #{index + 1}
                      </span>

                      <input
                        type="text"
                        aria-label={`Step ${index + 1} name`}
                        value={step.name}
                        onChange={(e) =>
                          handleUpdateStep(index, (prev) => ({ ...prev, name: e.target.value }))
                        }
                        className="min-w-[140px] flex-1 rounded border border-transparent bg-transparent px-1.5 py-0.5 text-xs font-semibold text-slate-100 hover:border-slate-700 focus:border-sky-500 focus:bg-slate-950 focus:outline-none"
                      />

                      <code className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] text-sky-300">
                        {step.type}
                      </code>

                      {hasExplicitStepRef ? (
                        <span
                          title="References a specific prior step"
                          className="inline-flex items-center gap-1 rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-300"
                        >
                          <Link2 className="h-2.5 w-2.5" aria-hidden="true" />
                          <span>Pinned ref</span>
                        </span>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-300 select-none">
                        <input
                          type="checkbox"
                          checked={step.enabled}
                          onChange={(e) =>
                            handleUpdateStep(index, (prev) => ({
                              ...prev,
                              enabled: e.target.checked,
                            }))
                          }
                          className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 text-sky-500 focus:ring-sky-500"
                        />
                        <span>Enabled</span>
                      </label>

                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-300 select-none">
                        <input
                          type="checkbox"
                          checked={step.continueOnError}
                          onChange={(e) =>
                            handleUpdateStep(index, (prev) => ({
                              ...prev,
                              continueOnError: e.target.checked,
                            }))
                          }
                          className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 text-amber-500 focus:ring-amber-500"
                        />
                        <span>continueOnError</span>
                      </label>

                      <div className="flex items-center gap-1 border-l border-slate-800 pl-2">
                        <button
                          type="button"
                          disabled={index === 0}
                          aria-label={`Move step ${step.name} up`}
                          onClick={() => handleMoveStep(index, 'up')}
                          className="rounded border border-slate-800 bg-slate-950 p-1 text-slate-400 transition hover:border-slate-600 hover:text-slate-200 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          disabled={index === steps.length - 1}
                          aria-label={`Move step ${step.name} down`}
                          onClick={() => handleMoveStep(index, 'down')}
                          className="rounded border border-slate-800 bg-slate-950 p-1 text-slate-400 transition hover:border-slate-600 hover:text-slate-200 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Duplicate step ${step.name}`}
                          onClick={() => handleDuplicateStep(index)}
                          className="rounded border border-slate-800 bg-slate-950 p-1 text-slate-400 transition hover:border-slate-600 hover:text-sky-300"
                        >
                          <CopyPlus className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Remove step ${step.name}`}
                          onClick={() => handleRemoveStep(index)}
                          className="rounded border border-slate-800 bg-slate-950 p-1 text-slate-400 transition hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </div>

                  {isExpanded ? (
                    <div className="border-t border-slate-800/80 p-3">
                      <StepConfigEditor
                        type={step.type}
                        config={step.config}
                        client={client}
                        priorSteps={priorSteps}
                        onChange={(nextConfig) =>
                          handleUpdateStep(
                            index,
                            (prev) => ({ ...prev, config: nextConfig }) as ExperimentStep,
                          )
                        }
                      />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ol>
        )}
      </div>

      <ConfirmModal
        open={confirmDeleteOpen}
        title="Delete experiment?"
        description={
          <>
            Delete experiment <strong className="text-slate-100">{experiment.name}</strong> and all
            of its recorded runs? This action cannot be undone.
          </>
        }
        confirmLabel="Delete Experiment"
        busy={deleting}
        onConfirm={handleDeleteExperiment}
        onCancel={() => setConfirmDeleteOpen(false)}
      />

      <ConfirmModal
        open={pendingTemplateId !== null}
        variant="primary"
        title="Replace existing steps?"
        description="Applying a starter template will replace the current steps in this draft. Save the experiment afterwards to persist."
        confirmLabel="Replace Steps"
        onConfirm={() => {
          if (pendingTemplateId) {
            applyTemplateNow(pendingTemplateId);
          }
        }}
        onCancel={() => setPendingTemplateId(null)}
      />
    </section>
  );
}
