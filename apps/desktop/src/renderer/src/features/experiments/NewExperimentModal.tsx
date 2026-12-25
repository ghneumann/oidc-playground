import type { ClientDTO, Experiment, Server } from '@oidc-playground/shared';
import { Check, FlaskConical, Sparkles, X } from 'lucide-react';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { NoticeBanner } from '../../components/NoticeBanner.js';
import { api, getErrorMessage } from '../../lib/api.js';
import {
  STARTER_TEMPLATES,
  STEP_TYPE_META,
  type StarterTemplateId,
  applyStarterTemplate,
} from './step-utils.js';

export function shouldDismissBackdropClick(
  startedOnBackdrop: boolean,
  isBackdropTarget: boolean,
  busy: boolean,
): boolean {
  return startedOnBackdrop && isBackdropTarget && !busy;
}

export interface NewExperimentModalProps {
  open: boolean;
  server: Server | null;
  client: ClientDTO | null;
  defaultName: string;
  onCreated: (experiment: Experiment) => void;
  onCancel: () => void;
}

export function NewExperimentModal({
  open,
  server,
  client,
  defaultName,
  onCreated,
  onCancel,
}: NewExperimentModalProps) {
  const [name, setName] = useState(defaultName);
  const [selectedTemplate, setSelectedTemplate] = useState<StarterTemplateId>('auth_code_pkce');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const backdropMouseDownRef = useRef(false);

  const titleId = useId();
  const descId = useId();
  const nameInputId = useId();
  const templateGroupName = useId();

  useEffect(() => {
    if (open && client?.id) {
      setName(defaultName);
      setSelectedTemplate('auth_code_pkce');
      setError(null);
      setSubmitting(false);
      backdropMouseDownRef.current = false;
    }
  }, [open, defaultName, client?.id]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (open) {
      if (!dialog.open && typeof dialog.showModal === 'function') {
        dialog.showModal();
      }
      nameInputRef.current?.focus();
      nameInputRef.current?.select();
    } else if (dialog.open && typeof dialog.close === 'function') {
      dialog.close();
    }
  }, [open]);

  if (!open || !server || !client) {
    return null;
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Experiment name is required.');
      nameInputRef.current?.focus();
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const steps = applyStarterTemplate(selectedTemplate, {
        defaultScopes: client.defaultScopes,
      });
      const created = await api.createExperiment({
        clientId: client.id,
        name: trimmedName,
        description: '',
        defaultExecutionMode: 'auto',
        steps,
      });
      onCreated(created);
    } catch (err) {
      setError(getErrorMessage(err));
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
      className="m-auto w-full max-w-xl rounded-xl border border-slate-700 bg-slate-900 p-0 text-slate-100 shadow-2xl"
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="divide-y divide-slate-800">
        <div className="flex items-start justify-between gap-3 px-5 py-4">
          <div className="flex min-w-0 items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-sky-500/30 bg-sky-500/15 text-sky-400">
              <FlaskConical className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-[11px] text-slate-400">
                {server.name} <span aria-hidden="true">›</span> {client.name}
              </p>
              <h2 id={titleId} className="text-base font-semibold text-slate-100">
                New Experiment
              </h2>
              <p id={descId} className="mt-0.5 text-xs text-slate-400">
                Name your experiment and choose an optional starting pipeline.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={submitting}
            aria-label="Close new experiment dialog"
            onClick={onCancel}
            className="rounded-md p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400 disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-5 px-5 py-5">
          {error ? (
            <NoticeBanner tone="danger" title="Could not create experiment">
              {error}
            </NoticeBanner>
          ) : null}

          <div>
            <label htmlFor={nameInputId} className="block text-xs font-medium text-slate-200">
              Experiment Name
            </label>
            <input
              ref={nameInputRef}
              id={nameInputId}
              type="text"
              required
              disabled={submitting}
              value={name}
              placeholder="e.g. Auth Code + PKCE Happy Path"
              onChange={(e) => {
                setName(e.target.value);
                if (error) {
                  setError(null);
                }
              }}
              className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500 disabled:opacity-50"
            />
          </div>

          <fieldset className="m-0 border-0 p-0">
            <legend className="flex items-center gap-1.5 text-xs font-medium text-slate-200">
              <Sparkles className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
              <span>Starter Template</span>
            </legend>

            <div className="mt-2.5 grid gap-2.5">
              {STARTER_TEMPLATES.map((template) => {
                const isSelected = selectedTemplate === template.id;
                return (
                  <label
                    key={template.id}
                    className={`flex cursor-pointer flex-col rounded-lg border p-3.5 transition focus-within:ring-2 focus-within:ring-sky-400 ${
                      isSelected
                        ? 'border-sky-500 bg-sky-500/10 ring-1 ring-sky-500/35'
                        : 'border-slate-800 bg-slate-950/60 hover:border-slate-700 hover:bg-slate-950'
                    }`}
                  >
                    <input
                      type="radio"
                      name={templateGroupName}
                      value={template.id}
                      checked={isSelected}
                      disabled={submitting}
                      onChange={() => setSelectedTemplate(template.id)}
                      className="sr-only"
                    />
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <span className="block text-sm font-semibold text-slate-100">
                          {template.name}
                        </span>
                        <span className="mt-0.5 block text-xs leading-relaxed text-slate-400">
                          {template.description}
                        </span>
                      </div>
                      <span
                        aria-hidden="true"
                        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition ${
                          isSelected
                            ? 'border-sky-400 bg-sky-500 text-slate-950'
                            : 'border-slate-700 bg-slate-900 text-transparent'
                        }`}
                      >
                        <Check className="h-3 w-3 stroke-[3]" />
                      </span>
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                      {template.stepTypes.length === 0 ? (
                        <span className="rounded-md border border-dashed border-slate-700 bg-slate-900/70 px-2 py-0.5 font-mono text-[11px] text-slate-400">
                          0 steps · Blank pipeline
                        </span>
                      ) : (
                        template.stepTypes.map((stepType, idx) => (
                          <span
                            key={`${template.id}-${stepType}-${idx}`}
                            className="inline-flex items-center gap-1"
                          >
                            {idx > 0 ? (
                              <span className="text-[10px] text-slate-600" aria-hidden="true">
                                →
                              </span>
                            ) : null}
                            <span
                              className={`rounded-md border px-2 py-0.5 font-mono text-[11px] ${
                                isSelected
                                  ? 'border-sky-500/40 bg-sky-500/15 text-sky-200'
                                  : 'border-slate-800 bg-slate-900 text-slate-300'
                              }`}
                            >
                              {STEP_TYPE_META[stepType].label}
                            </span>
                          </span>
                        ))
                      )}
                    </div>
                  </label>
                );
              })}
            </div>
          </fieldset>
        </div>

        <div className="flex items-center justify-end gap-2.5 px-5 py-3.5">
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            className="rounded-md border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="rounded-md border border-sky-500 bg-sky-600 px-4 py-2 text-xs font-medium text-white transition hover:bg-sky-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:opacity-50"
          >
            {submitting ? 'Creating…' : 'Create Experiment'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
