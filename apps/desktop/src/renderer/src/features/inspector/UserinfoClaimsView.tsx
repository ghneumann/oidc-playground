import type { RunStep } from '@oidc-playground/shared';
import { UserCheck } from 'lucide-react';
import { CopyButton } from '../../components/CopyButton.js';
import { EmptyState } from '../../components/EmptyState.js';
import { JsonViewer } from '../../components/JsonViewer.js';

export interface UserinfoClaimsViewProps {
  step: RunStep;
}

const HIGHLIGHT_CLAIMS = ['sub', 'name', 'preferred_username', 'email', 'email_verified'] as const;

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

export function UserinfoClaimsView({ step }: UserinfoClaimsViewProps) {
  const userinfo = step.outputs?.userinfo;

  if (userinfo && typeof userinfo === 'object' && Object.keys(userinfo).length > 0) {
    const entries = Object.entries(userinfo);
    const highlights = HIGHLIGHT_CLAIMS.filter((claim) => userinfo[claim] !== undefined);

    return (
      <div className="space-y-4">
        {highlights.length > 0 ? (
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {highlights.map((claim) => {
              const formatted = formatClaimCellValue(userinfo[claim]);
              return (
                <div
                  key={claim}
                  className="rounded-lg border border-slate-800 bg-slate-900/55 px-3 py-2"
                >
                  <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    {claim}
                  </div>
                  <div className="mt-1 truncate font-mono text-xs text-slate-100" title={formatted}>
                    {formatted}
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}

        <section aria-label="UserInfo claims table" className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Returned Claims
            </h3>
            <span className="font-mono text-[11px] text-slate-500 tabular-nums">
              {entries.length} {entries.length === 1 ? 'claim' : 'claims'}
            </span>
          </div>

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
                {entries.map(([key, value]) => {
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
        </section>

        <JsonViewer title="UserInfo JSON" value={userinfo} maxHeightClassName="max-h-96" />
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
