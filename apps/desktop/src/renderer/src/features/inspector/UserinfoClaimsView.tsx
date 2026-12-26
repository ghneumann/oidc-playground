import type { RunStep } from '@oidc-playground/shared';
import { Braces, Table2, UserCheck } from 'lucide-react';
import { useMemo, useState } from 'react';
import { CopyButton } from '../../components/CopyButton.js';
import { EmptyState } from '../../components/EmptyState.js';
import { JsonViewer } from '../../components/JsonViewer.js';

export type UserinfoViewMode = 'json' | 'table';

export interface UserinfoClaimsViewProps {
  step: RunStep;
  defaultView?: UserinfoViewMode;
}

const PRIORITY_CLAIMS: readonly string[] = [
  'sub',
  'name',
  'preferred_username',
  'email',
  'email_verified',
];

function formatClaimCellValue(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (value === null) {
    return 'null';
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function UserinfoClaimsView({ step, defaultView = 'table' }: UserinfoClaimsViewProps) {
  const [viewMode, setViewMode] = useState<UserinfoViewMode>(defaultView);
  const userinfo = step.outputs?.userinfo;

  const sortedEntries = useMemo(() => {
    if (!userinfo || typeof userinfo !== 'object') {
      return [];
    }
    return Object.entries(userinfo).sort(([keyA], [keyB]) => {
      const rankA = PRIORITY_CLAIMS.indexOf(keyA);
      const rankB = PRIORITY_CLAIMS.indexOf(keyB);
      if (rankA !== -1 && rankB !== -1) {
        return rankA - rankB;
      }
      if (rankA !== -1) {
        return -1;
      }
      if (rankB !== -1) {
        return 1;
      }
      return 0;
    });
  }, [userinfo]);

  if (userinfo && typeof userinfo === 'object' && sortedEntries.length > 0) {
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div
              role="tablist"
              aria-label="UserInfo view mode"
              className="inline-flex rounded-lg border border-slate-800 bg-slate-950 p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'table'}
                onClick={() => setViewMode('table')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition focus-visible:outline-2 focus-visible:outline-sky-400 ${
                  viewMode === 'table'
                    ? 'bg-slate-800 text-slate-100 shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Table2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Table</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'json'}
                onClick={() => setViewMode('json')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition focus-visible:outline-2 focus-visible:outline-sky-400 ${
                  viewMode === 'json'
                    ? 'bg-slate-800 text-slate-100 shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Braces className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>JSON</span>
              </button>
            </div>
          </div>

          <span className="font-mono text-[11px] text-slate-500 tabular-nums">
            {sortedEntries.length} {sortedEntries.length === 1 ? 'claim' : 'claims'}
          </span>
        </div>

        {viewMode === 'json' ? (
          <div role="tabpanel" aria-label="UserInfo JSON">
            <JsonViewer title="UserInfo JSON" value={userinfo} maxHeightClassName="max-h-[32rem]" />
          </div>
        ) : (
          <div role="tabpanel" aria-label="UserInfo claims table">
            <div className="overflow-hidden rounded-lg border border-slate-800 bg-slate-950/80">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 bg-slate-900/70 text-[11px] font-medium text-slate-400">
                    <th scope="col" className="w-44 px-3 py-2">
                      Claim
                    </th>
                    <th scope="col" className="px-3 py-2">
                      Value
                    </th>
                    <th scope="col" className="w-20 px-3 py-2 text-right">
                      Action
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {sortedEntries.map(([key, value]) => {
                    const formatted = formatClaimCellValue(value);
                    return (
                      <tr key={key} className="align-top">
                        <td className="px-3 py-2 font-mono text-[11px] font-semibold text-sky-300">
                          {key}
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px] break-all text-slate-200">
                          {formatted}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <CopyButton text={formatted} label="Copy" ariaLabel={`Copy ${key}`} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (step.outputs?.rawResponse !== undefined) {
    return (
      <JsonViewer
        title="UserInfo Response"
        value={step.outputs.rawResponse}
        maxHeightClassName="max-h-96"
      />
    );
  }

  return (
    <EmptyState
      icon={<UserCheck className="h-5 w-5 text-slate-400" aria-hidden="true" />}
      title="No UserInfo claims yet"
      description="Execute this UserInfo step to fetch and inspect the OIDC claims returned by the Authorization Server."
      className="px-4 py-10"
    />
  );
}
