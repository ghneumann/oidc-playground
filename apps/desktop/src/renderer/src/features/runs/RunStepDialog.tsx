import type { ClientDTO, StepConfig, StepType } from '@oidc-playground/shared';
import { Check, Plus, X } from 'lucide-react';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { NoticeBanner } from '../../components/NoticeBanner.js';
import { STEP_ICON_STYLES } from '../experiments/AddStepDropdown.js';
import { shouldDismissBackdropClick } from '../experiments/NewExperimentModal.js';
import { StepConfigEditor } from '../experiments/StepConfigEditor.js';
import { type PriorStepOption, STEP_TYPE_META } from '../experiments/step-utils.js';

export interface RunStepDraftValues {
  name: string;
  enabled: boolean;
  continueOnError: boolean;
  config: StepConfig;
}

export interface RunStepDialogProps {
  open: boolean;
  mode: 'create' | 'edit';
  runId: string;
  type: StepType | null;
  initialDraft: RunStepDraftValues | null;
  client: ClientDTO;
  priorSteps: readonly PriorStepOption[];
  onSubmit: (values: RunStepDraftValues) => Promise<void>;
  onCancel: () => void;
}

interface RunStepDialogInnerProps {
  mode: 'create' | 'edit';
  runId: string;
  type: StepType;
  initialDraft: RunStepDraftValues;
  client: ClientDTO;
  priorSteps: readonly PriorStepOption[];
  onSubmit: (values: RunStepDraftValues) => Promise<void>;
  onCancel: () => void;
}

function RunStepDialogInner({
  mode,
  runId,
  type,
  initialDraft,
  client,
  priorSteps,
  onSubmit,
  onCancel,
}: RunStepDialogInnerProps) {
  const [name, setName] = useState(() => initialDraft.name);
  const [enabled, setEnabled] = useState(() => initialDraft.enabled);
  const [continueOnError, setContinueOnError] = useState(() => initialDraft.continueOnError);
  const [config, setConfig] = useState<StepConfig>(() => structuredClone(initialDraft.config));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const backdropMouseDownRef = useRef(false);

  const titleId = useId();
  const descId = useId();
  const nameInputId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (!dialog.open && typeof dialog.showModal === 'function') {
      dialog.showModal();
    }
    nameInputRef.current?.focus();
    nameInputRef.current?.select();

    return () => {
      if (dialog.open && typeof dialog.close === 'function') {
        dialog.close();
      }
    };
  }, []);

  const meta = STEP_TYPE_META[type];
  const { tile, Icon } = STEP_ICON_STYLES[type];
  const shortRunId = runId.slice(0, 7);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await onSubmit({
        name,
        enabled,
        continueOnError,
        config,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={descId}
      onCancel={(event) => {
        event.preventDefault();
        if (!submitting) {
          onCancel();
        }
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !submitting) {
          event.preventDefault();
          onCancel();
        }
      }}
      onMouseDown={(event) => {
        backdropMouseDownRef.current = event.target === dialogRef.current;
      }}
      onClick={(event) => {
        const startedOnBackdrop = backdropMouseDownRef.current;
        backdropMouseDownRef.current = false;
        if (
          shouldDismissBackdropClick(
            startedOnBackdrop,
            event.target === dialogRef.current,
            submitting,
          )
        ) {
          onCancel();
        }
      }}
      className="m-auto w-full max-w-2xl overflow-hidden rounded-xl border border-slate-700 bg-slate-900 p-0 text-slate-100 shadow-2xl"
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="flex max-h-[85vh] flex-col divide-y divide-slate-800"
      >
        {/* Pinned Header */}
        <div className="flex shrink-0 items-start justify-between gap-3 px-5 py-4">
          <div className="flex min-w-0 items-start gap-3">
            <div
              className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${tile}`}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 id={titleId} className="text-base font-semibold text-slate-100">
                  {mode === 'create'
                    ? `Add Ad-Hoc Step · ${meta.label}`
                    : `Edit Step · ${meta.label}`}
                </h2>
                <code className="rounded bg-slate-800/90 px-1.5 py-0.5 font-mono text-[11px] text-sky-300">
                  {type}
                </code>
              </div>
              <p id={descId} className="mt-0.5 text-xs text-slate-400">
                {mode === 'create'
                  ? `Appends to run #${shortRunId} without modifying the Experiment template.`
                  : `Updates this pending step for run #${shortRunId} only.`}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            aria-label="Close step configuration dialog"
            className="rounded-md p-1 text-slate-400 transition hover:bg-slate-800 hover:text-slate-200 focus-visible:outline-2 focus-visible:outline-sky-400 disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {error ? <NoticeBanner tone="danger">{error}</NoticeBanner> : null}

          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div className="min-w-0 flex-1">
              <label htmlFor={nameInputId} className="block text-xs font-medium text-slate-300">
                Step Name
              </label>
              <input
                ref={nameInputRef}
                id={nameInputId}
                type="text"
                required
                disabled={submitting}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500 disabled:opacity-50"
              />
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-4 pb-2">
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-slate-300 select-none">
                <input
                  type="checkbox"
                  checked={enabled}
                  disabled={submitting}
                  onChange={(e) => setEnabled(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-sky-500"
                />
                <span>Enabled</span>
              </label>

              <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-slate-300 select-none">
                <input
                  type="checkbox"
                  checked={continueOnError}
                  disabled={submitting}
                  onChange={(e) => setContinueOnError(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-amber-500"
                />
                <span>Continue on error</span>
              </label>
            </div>
          </div>

          <div className="border-t border-slate-800/80 pt-4">
            <StepConfigEditor
              type={type}
              config={config}
              client={client}
              priorSteps={priorSteps}
              onChange={setConfig}
              disabled={submitting}
            />
          </div>
        </div>

        {/* Pinned Footer */}
        <div className="flex shrink-0 items-center justify-end gap-2 bg-slate-950/60 px-5 py-3.5">
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            className="rounded-md border border-slate-700 bg-slate-800 px-3.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-sky-400 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-1.5 rounded-md border border-sky-500 bg-sky-600 px-4 py-1.5 text-xs font-medium text-white transition hover:bg-sky-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:opacity-50"
          >
            {mode === 'create' ? (
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>
              {submitting
                ? mode === 'create'
                  ? 'Appending…'
                  : 'Saving…'
                : mode === 'create'
                  ? 'Append Step'
                  : 'Save Changes'}
            </span>
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function RunStepDialog({
  open,
  mode,
  runId,
  type,
  initialDraft,
  client,
  priorSteps,
  onSubmit,
  onCancel,
}: RunStepDialogProps) {
  if (!open || !type || !initialDraft) {
    return null;
  }

  return (
    <RunStepDialogInner
      key={`${mode}:${runId}:${type}:${initialDraft.name}`}
      mode={mode}
      runId={runId}
      type={type}
      initialDraft={initialDraft}
      client={client}
      priorSteps={priorSteps}
      onSubmit={onSubmit}
      onCancel={onCancel}
    />
  );
}
