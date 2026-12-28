import type { EndpointKey } from '@oidc-playground/shared';
import { Globe, RefreshCw, ShieldAlert, X } from 'lucide-react';
import { type FormEvent, useId } from 'react';
import { NoticeBanner } from '../../components/NoticeBanner.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import type { DiscoveryPreviewState, EndpointTableRow } from './endpoint-utils.js';

export interface ServerFormViewProps {
  formId: string;
  isCreateMode: boolean;
  serverId: string | null;
  name: string;
  issuerUrl: string;
  allowInsecureTls: boolean;
  derivedDiscoveryUrl: string | null;
  endpointRows: EndpointTableRow[];
  overrideErrors: Partial<Record<EndpointKey, string>>;
  hasActiveDiscovery: boolean;
  discoveryPreview: DiscoveryPreviewState | null;
  hasMatchingPreview: boolean;
  staleState: 'none' | 'saved_stale' | 'preview_stale';
  saving: boolean;
  previewingDiscovery: boolean;
  onNameChange: (value: string) => void;
  onIssuerUrlChange: (value: string) => void;
  onAllowInsecureTlsChange: (checked: boolean) => void;
  onOverrideChange: (key: EndpointKey, value: string) => void;
  onClearOverride: (key: EndpointKey) => void;
  onPreviewDiscovery: () => void;
  onSubmit: (event: FormEvent) => void;
}

export function ServerFormView({
  formId,
  isCreateMode,
  serverId,
  name,
  issuerUrl,
  allowInsecureTls,
  derivedDiscoveryUrl,
  endpointRows,
  overrideErrors,
  hasActiveDiscovery,
  discoveryPreview,
  hasMatchingPreview,
  staleState,
  saving,
  previewingDiscovery,
  onNameChange,
  onIssuerUrlChange,
  onAllowInsecureTlsChange,
  onOverrideChange,
  onClearOverride,
  onPreviewDiscovery,
  onSubmit,
}: ServerFormViewProps) {
  const identityHeadingId = useId();
  const endpointsHeadingId = useId();
  const nameId = useId();
  const issuerId = useId();
  const discoveryHintId = useId();
  const tlsId = useId();
  const tlsHintId = useId();

  const discoveryButtonDisabled = previewingDiscovery || saving || derivedDiscoveryUrl === null;

  return (
    <form id={formId} onSubmit={onSubmit} className="space-y-6">
      <section
        aria-labelledby={identityHeadingId}
        className="space-y-5 rounded-xl border border-slate-800 bg-slate-900/60 p-5"
      >
        <h2
          id={identityHeadingId}
          className="text-xs font-semibold uppercase tracking-wider text-slate-300"
        >
          Server Identity &amp; Connection
        </h2>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor={nameId} className="block text-xs font-medium text-slate-300">
              Display name
            </label>
            <input
              id={nameId}
              type="text"
              required
              value={name}
              placeholder="e.g. Local Mock IdP or Keycloak Dev"
              onChange={(e) => onNameChange(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
            />
          </div>

          <div>
            <label htmlFor={issuerId} className="block text-xs font-medium text-slate-300">
              Issuer URL
            </label>
            <input
              id={issuerId}
              type="url"
              required
              value={issuerUrl}
              placeholder="http://127.0.0.1:4900"
              aria-describedby={discoveryHintId}
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              onChange={(e) => onIssuerUrlChange(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
            />
            <p id={discoveryHintId} className="mt-1.5 truncate text-[11px] text-slate-400">
              {derivedDiscoveryUrl ? (
                <>
                  Discovery URL:{' '}
                  <span className="font-mono text-slate-300">{derivedDiscoveryUrl}</span>
                </>
              ) : (
                <>
                  Discovery fetches{' '}
                  <span className="font-mono text-slate-300">
                    &lt;issuer&gt;/.well-known/openid-configuration
                  </span>{' '}
                  when requested.
                </>
              )}
            </p>
          </div>
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5">
          <div className="flex items-start gap-2.5">
            <input
              id={tlsId}
              type="checkbox"
              checked={allowInsecureTls}
              aria-describedby={tlsHintId}
              onChange={(e) => onAllowInsecureTlsChange(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-slate-900 accent-amber-500 focus-visible:outline-2 focus-visible:outline-sky-400"
            />
            <div className="min-w-0 flex-1">
              <label
                htmlFor={tlsId}
                className="flex items-center gap-1.5 text-xs font-medium text-slate-200"
              >
                <ShieldAlert className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                <span>Allow insecure / self-signed TLS certificates for this server</span>
              </label>
              <p id={tlsHintId} className="mt-1 text-xs text-slate-400">
                Local development only (e.g. self-signed localhost IdPs). Applied strictly per
                request for this server; never disables TLS verification globally.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section
        aria-labelledby={endpointsHeadingId}
        className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h2
              id={endpointsHeadingId}
              className="text-xs font-semibold uppercase tracking-wider text-slate-300"
            >
              Endpoints (Discovery &amp; Overrides)
            </h2>
            <p className="mt-1 text-xs leading-5 text-slate-400">
              Fetch OIDC Discovery to populate endpoints, or enter manual overrides below. Overrides
              take precedence over discovery and survive re-discovery; leave a field blank to fall
              back to the discovered value.
            </p>
          </div>

          <button
            type="button"
            disabled={discoveryButtonDisabled}
            title={
              derivedDiscoveryUrl === null
                ? 'Enter a valid http:// or https:// Issuer URL first'
                : undefined
            }
            onClick={onPreviewDiscovery}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 transition hover:border-slate-500 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 text-sky-400 ${previewingDiscovery ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>
              {previewingDiscovery
                ? 'Fetching Discovery…'
                : hasActiveDiscovery
                  ? 'Re-fetch Discovery'
                  : 'Fetch Discovery'}
            </span>
          </button>
        </div>

        {staleState === 'saved_stale' ? (
          <NoticeBanner tone="warning" title="Cached discovery no longer matches Issuer URL">
            Click <strong>Re-fetch Discovery</strong> to load endpoints for the new Issuer URL, or{' '}
            <strong>Save Changes</strong> to clear the stale discovery cache.
          </NoticeBanner>
        ) : null}

        {staleState === 'preview_stale' ? (
          <NoticeBanner
            tone="warning"
            title="Previewed discovery was fetched for a different Issuer URL"
          >
            {isCreateMode
              ? 'Click Re-fetch Discovery for the current Issuer URL, or save without the previous preview.'
              : 'Click Re-fetch Discovery for the current Issuer URL, or Save Changes to update without this preview.'}
          </NoticeBanner>
        ) : null}

        {hasMatchingPreview && discoveryPreview ? (
          <output className="block text-xs text-emerald-300">
            Discovery preview loaded ({new Date(discoveryPreview.fetchedAt).toLocaleString()}) —{' '}
            {isCreateMode
              ? 'click Create Server to save with discovered endpoints.'
              : 'click Save Changes to persist.'}
          </output>
        ) : null}

        <div className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-950/70">
          <table className="w-full border-collapse text-left text-xs">
            <caption className="visually-hidden">
              OIDC endpoint discovery values and manual URL overrides
            </caption>
            <thead>
              <tr className="border-b border-slate-800 bg-slate-900/70 text-[11px] uppercase tracking-wider text-slate-400">
                <th scope="col" className="px-3 py-2.5 font-medium">
                  Endpoint
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  Source
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  Discovered URL
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  Override URL
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {endpointRows.map((row) => {
                const rowError = overrideErrors[row.key];
                const overrideInputId = `${formId}-override-${row.key}`;
                return (
                  <tr key={row.key} className="align-top">
                    <th
                      scope="row"
                      className="px-3 py-2.5 font-mono text-[11px] font-medium whitespace-nowrap text-slate-200"
                    >
                      {row.key}
                    </th>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <StatusBadge variant={row.source} />
                    </td>
                    <td className="max-w-xs px-3 py-2.5">
                      {row.discoveredUrl ? (
                        <span
                          title={row.discoveredUrl}
                          className="block truncate font-mono text-[11px] text-slate-400"
                        >
                          {row.discoveredUrl}
                        </span>
                      ) : (
                        <span className="text-slate-600">Not discovered</span>
                      )}
                    </td>
                    <td className="min-w-[18rem] px-3 py-2">
                      <div className="flex items-center gap-1.5">
                        <label htmlFor={overrideInputId} className="visually-hidden">
                          Override URL for {row.key}
                        </label>
                        <input
                          id={overrideInputId}
                          type="url"
                          value={row.overrideUrl}
                          placeholder={row.discoveredUrl ?? 'https://...'}
                          aria-invalid={rowError ? 'true' : undefined}
                          autoCorrect="off"
                          autoCapitalize="none"
                          spellCheck={false}
                          onChange={(e) => onOverrideChange(row.key, e.target.value)}
                          className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
                        />
                        {row.overrideUrl.trim().length > 0 ? (
                          <button
                            type="button"
                            aria-label={`Clear override for ${row.key}`}
                            title="Clear override"
                            onClick={() => onClearOverride(row.key)}
                            className="rounded border border-slate-700 bg-slate-800 p-1 text-slate-300 hover:border-slate-500 hover:text-white focus-visible:outline-2 focus-visible:outline-sky-400"
                          >
                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        ) : null}
                      </div>
                      {rowError ? (
                        <p className="mt-1 text-[11px] text-rose-400">{rowError}</p>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <div className="flex items-center gap-2 font-mono text-xs text-slate-500">
        <Globe className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{isCreateMode ? 'Unsaved server draft' : `Server ID: ${serverId}`}</span>
      </div>
    </form>
  );
}
