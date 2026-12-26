import {
  type ClientDTO,
  type ExecutionMode,
  type Experiment,
  type ExperimentStep,
  STEP_TYPES,
  type StepType,
} from '@oidc-playground/shared';
import {
  Check,
  ChevronsDownUp,
  ChevronsUpDown,
  CopyPlus,
  Plus,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import { type FormEvent, useId, useState } from 'react';
import { ConfirmModal } from '../../components/ConfirmModal.js';
import { NoticeBanner } from '../../components/NoticeBanner.js';
import { CollapsibleStepCard } from './CollapsibleStepCard.js';
import { STEP_TYPE_META, getPriorStepOptions } from './step-utils.js';

export interface ExperimentBuilderViewProps {
  client: ClientDTO;
  experiment: Experiment;
  name: string;
  description: string;
  defaultExecutionMode: ExecutionMode;
  steps: ExperimentStep[];
  expandedStepIds: Record<string, boolean>;
  isDirty: boolean;
  saving: boolean;
  duplicating: boolean;
  deleting: boolean;
  busy: boolean;
  error: string | null;
  notice: string | null;
  onNameChange: (value: string) => void;
  onDescriptionChange: (value: string) => void;
  onDefaultExecutionModeChange: (value: ExecutionMode) => void;
  onSave: (event: FormEvent) => void;
  onDiscard: () => void;
  onDuplicateExperiment: () => void;
  onDeleteExperiment: () => Promise<void>;
  onAddStep: (type: StepType) => void;
  onMoveStep: (index: number, direction: 'up' | 'down') => void;
  onDuplicateStep: (index: number) => void;
  onRemoveStep: (index: number) => void;
  onUpdateStep: (index: number, updater: (step: ExperimentStep) => ExperimentStep) => void;
  onToggleStepExpanded: (stepId: string) => void;
  onSetAllStepsExpanded: (expanded: boolean) => void;
}

export function ExperimentBuilderView({
  client,
  experiment,
  name,
  description,
  defaultExecutionMode,
  steps,
  expandedStepIds,
  isDirty,
  saving,
  duplicating,
  deleting,
  busy,
  error,
  notice,
  onNameChange,
  onDescriptionChange,
  onDefaultExecutionModeChange,
  onSave,
  onDiscard,
  onDuplicateExperiment,
  onDeleteExperiment,
  onAddStep,
  onMoveStep,
  onDuplicateStep,
  onRemoveStep,
  onUpdateStep,
  onToggleStepExpanded,
  onSetAllStepsExpanded,
}: ExperimentBuilderViewProps) {
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const nameInputId = useId();
  const descInputId = useId();
  const modeSelectId = useId();

  const allExpanded = steps.length > 0 && steps.every((step) => Boolean(expandedStepIds[step.id]));

  const handleConfirmDelete = async () => {
    try {
      await onDeleteExperiment();
    } finally {
      setConfirmDeleteOpen(false);
    }
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
      <div className="mx-auto max-w-4xl space-y-6">
        {error ? (
          <NoticeBanner tone="danger" title="Experiment error">
            {error}
          </NoticeBanner>
        ) : null}

        {notice ? <NoticeBanner tone="success">{notice}</NoticeBanner> : null}

        {/* Experiment Details & Actions */}
        <form onSubmit={onSave} className="rounded-xl border border-slate-800 bg-slate-900/45 p-5">
          <div className="grid gap-4 sm:grid-cols-6">
            <div className="sm:col-span-2">
              <label htmlFor={nameInputId} className="block text-xs font-medium text-slate-300">
                Experiment Name
              </label>
              <input
                id={nameInputId}
                type="text"
                required
                disabled={busy}
                value={name}
                onChange={(e) => onNameChange(e.target.value)}
                className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500 disabled:opacity-50"
              />
            </div>

            <div className="sm:col-span-3">
              <label htmlFor={descInputId} className="block text-xs font-medium text-slate-300">
                Description
              </label>
              <input
                id={descInputId}
                type="text"
                disabled={busy}
                value={description}
                placeholder="Notes on the OIDC scenario or negative test under evaluation"
                onChange={(e) => onDescriptionChange(e.target.value)}
                className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500 disabled:opacity-50"
              />
            </div>

            <div className="sm:col-span-1">
              <label htmlFor={modeSelectId} className="block text-xs font-medium text-slate-300">
                Default Mode
              </label>
              <select
                id={modeSelectId}
                disabled={busy}
                value={defaultExecutionMode}
                onChange={(e) => onDefaultExecutionModeChange(e.target.value as ExecutionMode)}
                className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-2 text-sm text-slate-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500 disabled:opacity-50"
              >
                <option value="auto">Auto</option>
                <option value="step_by_step">Step-by-step</option>
              </select>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/80 pt-4">
            <div className="flex flex-wrap items-center gap-2">
              {isDirty ? (
                <>
                  <button
                    type="submit"
                    disabled={saving || busy}
                    className="inline-flex items-center gap-1.5 rounded-md border border-sky-500 bg-sky-600 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-sky-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{saving ? 'Saving…' : 'Save Changes'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={saving || busy}
                    onClick={onDiscard}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-500 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:opacity-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Discard</span>
                  </button>
                  <span className="text-[11px] text-amber-300/90">
                    Unsaved edits auto-save when you Run.
                  </span>
                </>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
                  <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                  <span>All changes saved</span>
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={duplicating || busy}
                onClick={onDuplicateExperiment}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:opacity-50"
              >
                <CopyPlus className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                <span>{duplicating ? 'Duplicating…' : 'Duplicate'}</span>
              </button>

              <button
                type="button"
                disabled={deleting || busy}
                onClick={() => setConfirmDeleteOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Delete</span>
              </button>
            </div>
          </div>
        </form>

        {/* Step Pipeline Authoring */}
        <section aria-label="Step pipeline" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Step Pipeline
              </h2>
              <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
                {steps.length} {steps.length === 1 ? 'step' : 'steps'}
              </span>
              {steps.length > 0 ? (
                <button
                  type="button"
                  onClick={() => onSetAllStepsExpanded(!allExpanded)}
                  className="ml-1 inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-slate-400 transition hover:bg-slate-900 hover:text-slate-200 focus-visible:outline-2 focus-visible:outline-sky-400"
                >
                  {allExpanded ? (
                    <>
                      <ChevronsDownUp className="h-3 w-3" aria-hidden="true" />
                      <span>Collapse all</span>
                    </>
                  ) : (
                    <>
                      <ChevronsUpDown className="h-3 w-3" aria-hidden="true" />
                      <span>Expand all</span>
                    </>
                  )}
                </button>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {STEP_TYPES.map((type) => (
                <button
                  key={type}
                  type="button"
                  disabled={busy}
                  onClick={() => onAddStep(type)}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-900/90 px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:border-sky-500/50 hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-sky-400 disabled:opacity-50"
                >
                  <Plus className="h-3 w-3 text-sky-400" aria-hidden="true" />
                  <span>{STEP_TYPE_META[type].label}</span>
                </button>
              ))}
            </div>
          </div>

          {steps.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/30 px-6 py-10 text-center">
              <p className="text-sm font-medium text-slate-200">No steps in this pipeline yet</p>
              <p className="mt-1 text-xs text-slate-400">
                Add one or more OIDC steps below to compose your flow.
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                {STEP_TYPES.map((type) => (
                  <button
                    key={type}
                    type="button"
                    disabled={busy}
                    onClick={() => onAddStep(type)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-sky-500/50 hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-sky-400 disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                    <span>{STEP_TYPE_META[type].label}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <ol className="space-y-2">
              {steps.map((step, index) => (
                <CollapsibleStepCard
                  key={step.id}
                  step={step}
                  index={index}
                  totalSteps={steps.length}
                  expanded={Boolean(expandedStepIds[step.id])}
                  client={client}
                  priorSteps={getPriorStepOptions(steps, index)}
                  disabled={busy}
                  onToggleExpand={() => onToggleStepExpanded(step.id)}
                  onUpdate={(updater) => onUpdateStep(index, updater)}
                  onMove={(direction) => onMoveStep(index, direction)}
                  onDuplicate={() => onDuplicateStep(index)}
                  onRemove={() => onRemoveStep(index)}
                />
              ))}
            </ol>
          )}
        </section>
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
        onConfirm={handleConfirmDelete}
        onCancel={() => setConfirmDeleteOpen(false)}
      />
    </div>
  );
}
