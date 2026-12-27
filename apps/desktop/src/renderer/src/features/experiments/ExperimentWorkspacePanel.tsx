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
  type StarterTemplateId,
  applyAuthorizeOpenModeToSteps,
  applyStarterTemplate,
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
  experiment: Experiment | null;
  defaultName?: string;
  runs: RunSummary[];
  selectedRun: Run | null;
  selectedStepId: RunInspectionTarget;
  initialMode?: ExperimentViewMode;
  onSelectServer?: () => void;
  onSelectClient?: () => void;
  onSelectRun: (runId: string | null, liveRun?: Run) => void;
  onSelectStep: (stepId: RunInspectionTarget) => void;
  onRunsChanged: () => void | Promise<void>;
  onExperimentCreated: (experiment: Experiment, initialRun?: Run) => void;
  onExperimentChanged: (experiment: Experiment) => void;
  onExperimentDeleted: (experimentId: string) => void;
  onCancelCreate?: () => void;
}

export function ExperimentWorkspacePanel({
  server,
  client,
  experiment,
  defaultName = 'New Experiment',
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
  onCancelCreate,
}: ExperimentWorkspacePanelProps) {
  const isCreateMode = experiment === null;

  const [mode, setMode] = useState<ExperimentViewMode>(isCreateMode ? 'edit' : initialMode);
  const [name, setName] = useState(experiment?.name ?? defaultName);
  const [description, setDescription] = useState(experiment?.description ?? '');
  const [defaultExecutionMode, setDefaultExecutionMode] = useState<ExecutionMode>(
    experiment?.defaultExecutionMode ?? 'auto',
  );
  const [steps, setSteps] = useState<ExperimentStep[]>(() =>
    experiment ? structuredClone(experiment.steps) : [],
  );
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
    if (!experiment) {
      setMode('edit');
      setName(defaultName);
      setDescription('');
      setDefaultExecutionMode('auto');
      setSteps([]);
      setExpandedStepIds({});
      return;
    }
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
  }, [experiment, defaultName]);

  useEffect(() => {
    if (!experiment) {
      return;
    }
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
  }, [experiment, onSelectRun, onSelectStep]);

  const isDirty = useMemo(() => {
    if (!experiment) {
      return true;
    }
    return !areExperimentDraftsEqual(experiment, {
      name,
      description,
      defaultExecutionMode,
      steps,
    });
  }, [experiment, name, description, defaultExecutionMode, steps]);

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

    if (!experiment) {
      return api.createExperiment({
        clientId: client.id,
        name: name.trim(),
        description: description.trim(),
        defaultExecutionMode,
        steps: normalizedSteps,
      });
    }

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
    if (!experiment) {
      return;
    }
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
    if (isCreateMode) {
      onCancelCreate?.();
      return;
    }
    resetDraftFromExperiment();
    setMode('summary');
  };

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await persistExperimentDraft();
      if (isCreateMode) {
        onExperimentCreated(saved);
        return;
      }
      setMode('summary');
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDuplicateExperiment = async () => {
    if (!experiment) {
      return;
    }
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
    if (!experiment) {
      return;
    }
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

  const handleApplyTemplate = (templateId: StarterTemplateId) => {
    const generated = applyStarterTemplate(templateId, {
      defaultScopes: client.defaultScopes,
    });
    setSteps(generated);
    setExpandedStepIds({});
    setNotice(null);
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

  const handleClearSteps = () => {
    setSteps([]);
    setExpandedStepIds({});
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

      let activeExperiment: Experiment;
      if (
        experiment === null ||
        isDirty ||
        JSON.stringify(buildNormalizedSteps(targetSteps)) !== JSON.stringify(experiment.steps)
      ) {
        activeExperiment = await persistExperimentDraft(targetSteps);
      } else {
        activeExperiment = experiment;
      }

      const executionMode: ExecutionMode = launchKind === 'step_by_step' ? 'step_by_step' : 'auto';

      startingExperimentIdRef.current = activeExperiment.id;
      preLaunchRunIdRef.current = selectedRun?.id ?? null;
      autoSelectedRunIdRef.current = null;

      if (!isCreateMode) {
        // Transition to Summary (Runs) mode so the user sees the live Run & waiting_callback banner.
        setMode('summary');
      }

      const startedRun = await api.startRun({
        experimentId: activeExperiment.id,
        executionMode,
      });

      if (isCreateMode) {
        onExperimentCreated(activeExperiment, startedRun);
        return;
      }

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
  const isEditing = isCreateMode || mode === 'edit';

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <ExperimentHeader
        server={server}
        client={client}
        experimentName={isEditing ? name.trim() || defaultName : (experiment?.name ?? defaultName)}
        defaultExecutionMode={defaultExecutionMode}
        mode={isEditing ? 'edit' : 'summary'}
        isCreateMode={isCreateMode}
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

      {isEditing ? (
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
          onApplyTemplate={handleApplyTemplate}
          onAddStep={handleAddStep}
          onMoveStep={handleMoveStep}
          onDuplicateStep={handleDuplicateStep}
          onRemoveStep={handleRemoveStep}
          onClearSteps={handleClearSteps}
          onUpdateStep={handleUpdateStep}
          onToggleStepExpanded={handleToggleStepExpanded}
          onSetAllStepsExpanded={handleSetAllStepsExpanded}
        />
      ) : experiment ? (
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
      ) : null}

      {experiment ? (
        <ConfirmModal
          open={confirmDeleteOpen}
          title="Delete experiment?"
          description={
            <>
              Delete experiment <strong className="text-slate-100">{experiment.name}</strong> and
              all of its recorded runs? This action cannot be undone.
            </>
          }
          confirmLabel="Delete Experiment"
          busy={deleting}
          onConfirm={handleDeleteExperiment}
          onCancel={() => setConfirmDeleteOpen(false)}
        />
      ) : null}
    </div>
  );
}
