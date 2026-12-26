import type {
  ClientDTO,
  ExecutionMode,
  ExperimentStep,
  StepType,
} from '@oidc-playground/shared';
import { ChevronsDownUp, ChevronsUpDown } from 'lucide-react';
import { type FormEvent, useId } from 'react';
import { NoticeBanner } from '../../components/NoticeBanner.js';
import { AddStepDropdown } from './AddStepDropdown.js';
import { CollapsibleStepCard } from './CollapsibleStepCard.js';
import { getPriorStepOptions } from './step-utils.js';

export interface ExperimentBuilderViewProps {
  formId: string;
  client: ClientDTO;
  name: string;
  description: string;
  defaultExecutionMode: ExecutionMode;
  steps: ExperimentStep[];
  expandedStepIds: Record<string, boolean>;
  busy: boolean;
  error: string | null;
  notice: string | null;
  onNameChange: (value: string) => void;
  onDescriptionChange: (value: string) => void;
  onDefaultExecutionModeChange: (value: ExecutionMode) => void;
  onSave: (event: FormEvent) => void;
  onAddStep: (type: StepType) => void;
  onMoveStep: (index: number, direction: 'up' | 'down') => void;
  onDuplicateStep: (index: number) => void;
  onRemoveStep: (index: number) => void;
  onUpdateStep: (index: number, updater: (step: ExperimentStep) => ExperimentStep) => void;
  onToggleStepExpanded: (stepId: string) => void;
  onSetAllStepsExpanded: (expanded: boolean) => void;
}

export function ExperimentBuilderView({
  formId,
  client,
  name,
  description,
  defaultExecutionMode,
  steps,
  expandedStepIds,
  busy,
  error,
  notice,
  onNameChange,
  onDescriptionChange,
  onDefaultExecutionModeChange,
  onSave,
  onAddStep,
  onMoveStep,
  onDuplicateStep,
  onRemoveStep,
  onUpdateStep,
  onToggleStepExpanded,
  onSetAllStepsExpanded,
}: ExperimentBuilderViewProps) {
  const nameInputId = useId();
  const descInputId = useId();
  const modeSelectId = useId();

  const allExpanded = steps.length > 0 && steps.every((step) => Boolean(expandedStepIds[step.id]));

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
      <form id={formId} onSubmit={onSave} className="mx-auto max-w-4xl space-y-6">
        {error ? (
          <NoticeBanner tone="danger" title="Experiment error">
            {error}
          </NoticeBanner>
        ) : null}

        {notice ? <NoticeBanner tone="success">{notice}</NoticeBanner> : null}

        {/* Experiment Details */}
        <section
          aria-label="Experiment details"
          className="rounded-xl border border-slate-800 bg-slate-900/45 p-5"
        >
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
        </section>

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

            <AddStepDropdown disabled={busy} align="right" onAddStep={onAddStep} />
          </div>

          {steps.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/30 px-6 py-10 text-center">
              <p className="text-sm font-medium text-slate-200">No steps in this pipeline yet</p>
              <p className="mt-1 text-xs text-slate-400">
                Add one or more OIDC steps to compose your flow.
              </p>
              <div className="mt-4 flex justify-center">
                <AddStepDropdown
                  disabled={busy}
                  align="center"
                  label="Add First Step"
                  onAddStep={onAddStep}
                />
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
      </form>
    </div>
  );
}
