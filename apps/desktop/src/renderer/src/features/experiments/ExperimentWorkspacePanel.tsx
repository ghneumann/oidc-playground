import type {
  AuthorizeOpenMode,
  ClientDTO,
  ExecutionMode,
  Experiment,
  ExperimentStep,
  Run,
  RunSummary,
  Server,
  StepType,
} from '@oidc-playground/shared';
import { type FormEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ConfirmModal } from '../../components/ConfirmModal.js';
import { NoticeBanner } from '../../components/NoticeBanner.js';
import { api, getErrorMessage } from '../../lib/api.js';
import type { RunInspectionTarget } from '../inspector/step-inspector-utils.js';
import { RunTimelinePanel } from '../runs/RunTimelinePanel.js';
import { getDefaultSelectedTarget } from '../runs/run-utils.js';
import { ExperimentBuilderView } from './ExperimentBuilderView.js';
import { ExperimentHeader, type ExperimentViewMode } from './ExperimentHeader.js';
import {
  type RunLaunchKind,
  applyAuthorizeOpenModeToSteps,
  areExperimentDraftsEqual,
  createBrowserUuid,
  createDefaultExperimentStep,
  duplicateExperimentStep,
  getPrimaryRunAction,
  moveExperimentStep,
  normalizeStepConfig,
  removeExperimentStep,
  validateExperimentDraft,
} from './step-utils.js';

export interface ExperimentWorkspacePanelProps {
  server: Server;
  client: ClientDTO;
  experiment: Experiment;
  runs: RunSummary[];
  selectedRun: Run | null;
  selectedStepId: RunInspectionTarget;
  initialMode?: ExperimentViewMode;
  onSelectServer?: () => void;
  onSelectClient?: () => void;
  onSelectRun: (runId: string | null, liveRun?: Run) => void;
  onSelectStep: (stepId: RunInspectionTarget) => void;
  onRunsChanged: () => void | Promise<void>;
  onExperimentCreated: (experiment: Experiment) => void;
  onExperimentChanged: (experiment: Experiment) => void;
  onExperimentDeleted: (experimentId: string) => void;
}

export function ExperimentWorkspacePanel({
  server,
  client,
  experiment,
  runs,
  selectedRun,
  selectedStepId,
  initialMode = 'summary',
  onSelectServer,
  onSelectClient,
  onSelectRun,
  onSelectStep,
  onRunsChanged,
  onExperimentCreated,
  onExperimentChanged,
  onExperimentDeleted,
}: ExperimentWorkspacePanelProps) {
  const [mode, setMode] = useState<ExperimentViewMode>(initialMode);
  const [name, setName] = useState(experiment.name);
  const [description, setDescription] = useState(experiment.description);
  const [defaultExecutionMode, setDefaultExecutionMode] = useState<ExecutionMode>(
    experiment.defaultExecutionMode,
  );
  const [steps, setSteps] = useState<ExperimentStep[]>(() => structuredClone(experiment.steps));
  const [expandedStepIds, setExpandedStepIds] = useState<Record<string, boolean>>({});

  const [saving, setSaving] = useState(false);
  const [duplicating, setDuplicating] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [launchingMode, setLaunchingMode] = useState<RunLaunchKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const formId = useId();
  const startingExperimentIdRef = useRef<string | null>(null);
  const preLaunchRunIdRef = useRef<string | null>(null);
  const autoSelectedRunIdRef = useRef<string | null>(null);

  useEffect(() => {
    setName(experiment.name);
    setDescription(experiment.description);
    setDefaultExecutionMode(experiment.defaultExecutionMode);
    setSteps(structuredClone(experiment.steps));
    setExpandedStepIds((prev) => {
      const next: Record<string, boolean> = {};
      for (const step of experiment.steps) {
        if (prev[step.id]) {
          next[step.id] = true;
        }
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
          onSelectRun(run.id, run);
          if (autoSelectedRunIdRef.current !== run.id) {
            autoSelectedRunIdRef.current = run.id;
            onSelectStep(getDefaultSelectedTarget(run));
          }
        }
      });
    } catch {
      // Preload bridge unavailable in headless test environments.
    }
    return () => {
      unsubscribe?.();
    };
  }, [experiment.id, onSelectRun, onSelectStep]);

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

  const resetDraftFromExperiment = () => {
    setName(experiment.name);
    setDescription(experiment.description);
    setDefaultExecutionMode(experiment.defaultExecutionMode);
    setSteps(structuredClone(experiment.steps));
    setError(null);
    setNotice(null);
  };

  const handleEnterEdit = () => {
    resetDraftFromExperiment();
    setMode('edit');
  };

  const handleCancelEdit = () => {
    resetDraftFromExperiment();
    setMode('summary');
  };

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await persistExperimentDraft();
      setMode('summary');
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDuplicateExperiment = async () => {
    setDuplicating(true);
    setError(null);
    setNotice(null);
    try {
      const duplicated = await api.duplicateExperiment(experiment.id);
      onExperimentCreated(duplicated);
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
    if (steps[index] === undefined) {
      return;
    }
    const newStepId = createBrowserUuid();
    setSteps((prev) => duplicateExperimentStep(prev, index, () => newStepId));
    setExpandedStepIds((prev) => ({ ...prev, [newStepId]: true }));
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

  const handleToggleStepExpanded = (stepId: string) => {
    setExpandedStepIds((prev) => ({ ...prev, [stepId]: !prev[stepId] }));
  };

  const handleSetAllStepsExpanded = (expanded: boolean) => {
    if (!expanded) {
      setExpandedStepIds({});
      return;
    }
    setExpandedStepIds(Object.fromEntries(steps.map((step) => [step.id, true])));
  };

  const handleLaunchRun = async (launchKind: RunLaunchKind) => {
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
      preLaunchRunIdRef.current = selectedRun?.id ?? null;
      autoSelectedRunIdRef.current = null;

      // Transition to Summary (Runs) mode so the user sees the live Run & waiting_callback banner.
      setMode('summary');

      const startedRun = await api.startRun({
        experimentId: experiment.id,
        executionMode,
      });

      onSelectRun(startedRun.id, startedRun);
      if (autoSelectedRunIdRef.current !== startedRun.id) {
        autoSelectedRunIdRef.current = startedRun.id;
        onSelectStep(getDefaultSelectedTarget(startedRun));
      }
      await onRunsChanged();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      startingExperimentIdRef.current = null;
      preLaunchRunIdRef.current = null;
      setLaunchingMode(null);
    }
  };

  const isLaunching = launchingMode !== null;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <ExperimentHeader
        server={server}
        client={client}
        experimentName={mode === 'edit' ? name.trim() || experiment.name : experiment.name}
        defaultExecutionMode={defaultExecutionMode}
        mode={mode}
        formId={formId}
        isDirty={isDirty}
        saving={saving}
        duplicating={duplicating}
        deleting={deleting}
        launchingMode={launchingMode}
        onSelectServer={onSelectServer}
        onSelectClient={onSelectClient}
        onEnterEdit={handleEnterEdit}
        onCancelEdit={handleCancelEdit}
        onSaveAndRun={() => void handleLaunchRun(getPrimaryRunAction(defaultExecutionMode))}
        onLaunchRun={(kind) => void handleLaunchRun(kind)}
        onDuplicateExperiment={() => void handleDuplicateExperiment()}
        onRequestDeleteExperiment={() => setConfirmDeleteOpen(true)}
      />

      {mode === 'edit' ? (
        <ExperimentBuilderView
          formId={formId}
          client={client}
          name={name}
          description={description}
          defaultExecutionMode={defaultExecutionMode}
          steps={steps}
          expandedStepIds={expandedStepIds}
          busy={isLaunching || saving}
          error={error}
          notice={notice}
          onNameChange={(value) => {
            setName(value);
            setNotice(null);
          }}
          onDescriptionChange={(value) => {
            setDescription(value);
            setNotice(null);
          }}
          onDefaultExecutionModeChange={(value) => {
            setDefaultExecutionMode(value);
            setNotice(null);
          }}
          onSave={(event) => void handleSave(event)}
          onAddStep={handleAddStep}
          onMoveStep={handleMoveStep}
          onDuplicateStep={handleDuplicateStep}
          onRemoveStep={handleRemoveStep}
          onUpdateStep={handleUpdateStep}
          onToggleStepExpanded={handleToggleStepExpanded}
          onSetAllStepsExpanded={handleSetAllStepsExpanded}
        />
      ) : (
        <>
          {error ? (
            <div className="shrink-0 border-b border-slate-800 bg-slate-950/70 px-5 py-3">
              <NoticeBanner tone="danger" title="Experiment error">
                {error}
              </NoticeBanner>
            </div>
          ) : null}
          <RunTimelinePanel
            server={server}
            client={client}
            experiment={experiment}
            runs={runs}
            selectedRun={selectedRun}
            selectedStepId={selectedStepId}
            launching={isLaunching}
            onSelectRun={onSelectRun}
            onSelectStep={onSelectStep}
            onRunsChanged={onRunsChanged}
            onRunAgain={() => void handleLaunchRun(getPrimaryRunAction(defaultExecutionMode))}
            onEditExperiment={handleEnterEdit}
          />
        </>
      )}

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
    </div>
  );
}
