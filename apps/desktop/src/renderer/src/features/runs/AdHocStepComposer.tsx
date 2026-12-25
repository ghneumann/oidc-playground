import {
  type AdHocStepInput,
  type ClientDTO,
  type Run,
  STEP_TYPES,
  type StepConfig,
  type StepType,
} from '@oidc-playground/shared';
import { Plus, X } from 'lucide-react';
import { type FormEvent, useId, useState } from 'react';
import { NoticeBanner } from '../../components/NoticeBanner.js';
import { STEP_TYPE_META, StepConfigEditor } from '../experiments/index.js';
import { buildAdHocStepInput, createDefaultAdHocDraft, getRunPriorSteps } from './run-utils.js';

export interface AdHocStepComposerProps {
  run: Run;
  client: ClientDTO;
  disabled?: boolean;
  onAppendStep: (step: AdHocStepInput) => Promise<void>;
}

export function AdHocStepComposer({
  run,
  client,
  disabled = false,
  onAppendStep,
}: AdHocStepComposerProps) {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<StepType>('token_refresh');
  const [name, setName] = useState(
    () => createDefaultAdHocDraft('token_refresh', client.defaultScopes).name,
  );
  const [enabled, setEnabled] = useState(true);
  const [continueOnError, setContinueOnError] = useState(false);
  const [config, setConfig] = useState<StepConfig>(
    () => createDefaultAdHocDraft('token_refresh', client.defaultScopes).config,
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const typeSelectId = useId();
  const nameInputId = useId();

  const priorSteps = getRunPriorSteps(run.steps);

  const resetForType = (nextType: StepType) => {
    const draft = createDefaultAdHocDraft(nextType, client.defaultScopes);
    setType(nextType);
    setName(draft.name);
    setEnabled(draft.enabled);
    setContinueOnError(draft.continueOnError);
    setConfig(draft.config);
    setError(null);
  };

  const handleOpen = () => {
    resetForType('token_refresh');
    setOpen(true);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    let stepInput: AdHocStepInput;
    try {
      stepInput = buildAdHocStepInput({
        type,
        name,
        enabled,
        continueOnError,
        config,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return;
    }

    setSubmitting(true);
    try {
      await onAppendStep(stepInput);
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-slate-800 bg-slate-950/50 px-3.5 py-2.5">
        <p className="text-xs text-slate-400">
          Append an ad-hoc step to this Run without changing the Experiment template.
        </p>
        <button
          type="button"
          disabled={disabled}
          onClick={handleOpen}
          className="inline-flex items-center gap-1.5 rounded-md border border-sky-500/50 bg-sky-500/15 px-3 py-1.5 text-xs font-medium text-sky-200 transition hover:bg-sky-500/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>+ Add Step</span>
        </button>
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="rounded-lg border border-sky-500/40 bg-slate-950/80 p-4"
    >
      <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-3">
        <div>
          <h3 className="text-xs font-semibold text-slate-100">Append Ad-Hoc Run Step</h3>
          <p className="text-[11px] text-slate-400">
            Uses <code className="text-slate-300">runStepId</code> references against this
            Run&apos;s steps.
          </p>
        </div>
        <button
          type="button"
          aria-label="Close add ad-hoc step form"
          onClick={() => setOpen(false)}
          className="rounded p-1 text-slate-400 transition hover:bg-slate-800 hover:text-slate-200"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {error ? (
        <NoticeBanner tone="danger" className="mt-3">
          {error}
        </NoticeBanner>
      ) : null}

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={typeSelectId} className="block text-xs font-medium text-slate-300">
            Step Type
          </label>
          <select
            id={typeSelectId}
            disabled={submitting}
            value={type}
            onChange={(e) => resetForType(e.target.value as StepType)}
            className="mt-1 w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
          >
            {STEP_TYPES.map((stepType) => (
              <option key={stepType} value={stepType}>
                {STEP_TYPE_META[stepType].label} ({stepType})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor={nameInputId} className="block text-xs font-medium text-slate-300">
            Step Name
          </label>
          <input
            id={nameInputId}
            type="text"
            required
            disabled={submitting}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="mt-1 w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
          />
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-4">
        <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-slate-300 select-none">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 text-sky-500"
          />
          <span>Enabled</span>
        </label>

        <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-slate-300 select-none">
          <input
            type="checkbox"
            checked={continueOnError}
            onChange={(e) => setContinueOnError(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 text-amber-500"
          />
          <span>continueOnError</span>
        </label>
      </div>

      <div className="mt-3">
        <StepConfigEditor
          type={type}
          config={config}
          client={client}
          priorSteps={priorSteps}
          onChange={setConfig}
          disabled={submitting}
        />
      </div>

      <div className="mt-4 flex items-center justify-end gap-2">
        <button
          type="button"
          disabled={submitting}
          onClick={() => setOpen(false)}
          className="rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={submitting}
          className="inline-flex items-center gap-1.5 rounded-md border border-sky-500 bg-sky-600 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-sky-500 disabled:opacity-50"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{submitting ? 'Appending…' : 'Append Step to Run'}</span>
        </button>
      </div>
    </form>
  );
}
