import type { ClientDTO, Run, Server } from '@oidc-playground/shared';
import { FileSearch } from 'lucide-react';
import { StatusBadge } from '../../components/StatusBadge.js';

export interface RunInspectorPanelProps {
  server: Server;
  client: ClientDTO;
  run: Run | null;
  selectedStepId: string | null;
}

export function RunInspectorPanel({ server, client, run, selectedStepId }: RunInspectorPanelProps) {
  return (
    <div className="flex h-full flex-col p-4">
      <div className="flex items-center justify-between border-b border-slate-800 pb-3">
        <div className="flex items-center gap-2">
          <FileSearch className="h-4 w-4 text-sky-400" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-slate-100">Inspector</h2>
        </div>
        {run ? <StatusBadge variant={run.status} /> : <StatusBadge tone="neutral" label="Idle" />}
      </div>

      <div className="mt-4 rounded-lg border border-dashed border-slate-800 bg-slate-950/60 p-4 text-xs text-slate-400">
        <p className="font-medium text-slate-200">Tokens, HTTP Traces &amp; Outputs (Issue #10)</p>
        <p className="mt-1.5 leading-relaxed">
          Decoded ID/Access/Refresh token inspection, live expiry countdowns, OIDC claim validation
          checklist, raw HTTP traces, and Copy as cURL will render in this right inspector pane.
        </p>
        <dl className="mt-3 space-y-1 border-t border-slate-800/80 pt-3 font-mono text-[11px] text-slate-400">
          <div className="flex justify-between gap-2">
            <dt className="text-slate-500">Server:</dt>
            <dd className="truncate text-slate-300">{server.name}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-slate-500">Client:</dt>
            <dd className="truncate text-slate-300">{client.clientId}</dd>
          </div>
          {run ? (
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500">Run:</dt>
              <dd className="truncate text-slate-300">{run.id.slice(0, 8)}</dd>
            </div>
          ) : null}
          {selectedStepId ? (
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500">Step:</dt>
              <dd className="truncate text-slate-300">{selectedStepId.slice(0, 8)}</dd>
            </div>
          ) : null}
        </dl>
      </div>
    </div>
  );
}
