import type { ClientDTO, Experiment, Run, RunSummary, Server } from '@oidc-playground/shared';
import { PlayCircle } from 'lucide-react';
import { StatusBadge } from '../../components/StatusBadge.js';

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

export function RunTimelinePanel({
  experiment,
  runs,
  selectedRun,
  onSelectRun,
}: RunTimelinePanelProps) {
  return (
    <section
      aria-labelledby="runs-timeline-heading"
      className="rounded-xl border border-slate-800 bg-slate-900/50 p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <PlayCircle className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          <h2 id="runs-timeline-heading" className="text-sm font-semibold text-slate-100">
            Run Execution &amp; Step Timeline
          </h2>
        </div>
        <StatusBadge tone="neutral" label={`${runs.length} recorded runs`} />
      </div>

      <p className="mt-2 text-xs leading-relaxed text-slate-400">
        Interactive Run execution (Auto &amp; Step-by-Step), live loopback callback banner, and
        ad-hoc step injection for <strong className="text-slate-200">{experiment.name}</strong> will
        mount here in Issue #9.
      </p>

      {runs.length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {runs.slice(0, 5).map((summary) => {
            const isSelected = selectedRun?.id === summary.id;
            return (
              <button
                key={summary.id}
                type="button"
                onClick={() => onSelectRun(summary.id)}
                className={`inline-flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs transition ${
                  isSelected
                    ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                    : 'border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-700'
                }`}
              >
                <span className="font-mono text-[11px]">{summary.id.slice(0, 8)}</span>
                <StatusBadge variant={summary.status} />
              </button>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
