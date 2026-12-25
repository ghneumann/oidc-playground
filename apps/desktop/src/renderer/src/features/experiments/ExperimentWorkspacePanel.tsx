import type { ClientDTO, Experiment, Run, Server } from '@oidc-playground/shared';
import { FlaskConical, Pencil, Trash2 } from 'lucide-react';
import { type FormEvent, useEffect, useId, useState } from 'react';
import { ConfirmModal } from '../../components/ConfirmModal.js';
import { NoticeBanner } from '../../components/NoticeBanner.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import { api, getErrorMessage } from '../../lib/api.js';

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
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const nameInputId = useId();
  const descInputId = useId();

  useEffect(() => {
    setName(experiment.name);
    setDescription(experiment.description);
  }, [experiment.name, experiment.description]);

  const isDirty = name !== experiment.name || description !== experiment.description;

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Experiment name is required.');
      return;
    }

    setSaving(true);
    setError(null);
    setSavedNotice(null);
    try {
      const updated = await api.updateExperiment(experiment.id, {
        name: trimmedName,
        description: description.trim(),
      });
      onExperimentChanged(updated);
      setSavedNotice('Experiment metadata saved.');
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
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

  return (
    <section
      aria-labelledby="experiment-heading"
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
                experiment.defaultExecutionMode === 'step_by_step' ? 'Step-by-step' : 'Auto mode'
              }
            />
            <StatusBadge tone="neutral" label={`${experiment.steps.length} steps`} />
          </div>
        </div>

        <div className="flex items-center gap-2">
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
            onClick={() => setConfirmDeleteOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Delete</span>
          </button>
        </div>
      </div>

      {error ? (
        <NoticeBanner tone="danger" title="Experiment error" className="mt-4">
          {error}
        </NoticeBanner>
      ) : null}

      {savedNotice ? (
        <NoticeBanner tone="success" className="mt-4">
          {savedNotice}
        </NoticeBanner>
      ) : null}

      <form onSubmit={(e) => void handleSave(e)} className="mt-4 grid gap-4 sm:grid-cols-2">
        <div>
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
              setSavedNotice(null);
            }}
            className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
          />
        </div>

        <div>
          <label htmlFor={descInputId} className="block text-xs font-medium text-slate-300">
            Description
          </label>
          <input
            id={descInputId}
            type="text"
            value={description}
            placeholder="Optional notes on the OIDC flow under test"
            onChange={(e) => {
              setDescription(e.target.value);
              setSavedNotice(null);
            }}
            className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
          />
        </div>

        <div className="flex items-center justify-between gap-3 sm:col-span-2">
          <span className="font-mono text-xs text-slate-500">ID: {experiment.id}</span>
          <button
            type="submit"
            disabled={saving || !isDirty}
            className="inline-flex items-center gap-1.5 rounded-md border border-sky-500 bg-sky-600 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-sky-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{saving ? 'Saving…' : 'Save Metadata'}</span>
          </button>
        </div>
      </form>

      <div className="mt-5 rounded-lg border border-slate-800 bg-slate-950/60 p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            Configured Steps ({experiment.steps.length})
          </h2>
          <span className="text-xs text-slate-400">Step Builder slot (Issue #9)</span>
        </div>

        {experiment.steps.length === 0 ? (
          <p className="mt-2 text-xs text-slate-400">
            No steps configured yet. Starter templates (Auth Code + PKCE, Full OIDC + Refresh,
            Blank) and interactive Step Builder controls will mount in this panel in Issue #9.
          </p>
        ) : (
          <ol className="mt-3 space-y-2">
            {experiment.steps.map((step, index) => (
              <li
                key={step.id}
                className="flex items-center justify-between rounded-md border border-slate-800 bg-slate-900/70 px-3 py-2 text-xs"
              >
                <div className="flex items-center gap-2.5">
                  <span className="font-mono text-slate-500 tabular-nums">#{index + 1}</span>
                  <span className="font-medium text-slate-200">{step.name}</span>
                  <code className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] text-sky-300">
                    {step.type}
                  </code>
                </div>
                <StatusBadge
                  tone={step.enabled ? 'success' : 'neutral'}
                  label={step.enabled ? 'Enabled' : 'Disabled'}
                />
              </li>
            ))}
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
        onConfirm={handleDelete}
        onCancel={() => setConfirmDeleteOpen(false)}
      />
    </section>
  );
}
