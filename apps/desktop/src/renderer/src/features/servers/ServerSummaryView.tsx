import { type ClientDTO, type Server, resolveEffectiveEndpoints } from '@oidc-playground/shared';
import {
  AppWindow,
  ChevronRight,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useId } from 'react';
import { CopyButton } from '../../components/CopyButton.js';
import { JsonViewer } from '../../components/JsonViewer.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import {
  type EndpointTableRow,
  type ServerDetailTab,
  deriveDiscoveryUrlPreview,
  hasAnyManualOverride,
  isServerEndpointsUnconfigured,
  summarizeJwksKeys,
} from './endpoint-utils.js';

export interface ServerSummaryViewProps {
  server: Server;
  clients: ClientDTO[];
  experimentCountsByClientId: Record<string, number>;
  endpointRows: EndpointTableRow[];
  activeTab: ServerDetailTab;
  discovering: boolean;
  fetchingJwks: boolean;
  onSelectTab: (tab: ServerDetailTab) => void;
  onDiscover: () => void;
  onFetchJwks: () => void;
  onEnterEdit: () => void;
  onSelectClient?: (clientId: string) => void;
  onStartCreateClient?: () => void;
}

export function ServerSummaryView({
  server,
  clients,
  experimentCountsByClientId,
  endpointRows,
  activeTab,
  discovering,
  fetchingJwks,
  onSelectTab,
  onDiscover,
  onFetchJwks,
  onEnterEdit,
  onSelectClient,
  onStartCreateClient,
}: ServerSummaryViewProps) {
  const missingJwksHintId = useId();
  const clientsHeadingId = useId();

  const endpointsUnconfigured = isServerEndpointsUnconfigured(
    server.discoveryJson,
    server.endpointsOverride,
  );
  const manualOverridesOnly =
    !server.discoveryFetchedAt && hasAnyManualOverride(server.endpointsOverride);

  const derivedDiscoveryUrl = deriveDiscoveryUrlPreview(server.issuerUrl);
  const effectiveJwksUri = resolveEffectiveEndpoints(server).jwks_uri.url;
  const jwksKeys = summarizeJwksKeys(server.jwksJson);

  return (
    <>
      {endpointsUnconfigured ? (
        <section
          aria-label="Server endpoint setup"
          className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-sky-500/35 bg-sky-500/10 px-5 py-4"
        >
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-sky-100">Endpoints not configured yet</p>
            <p className="mt-1 text-xs leading-5 text-sky-200/90">
              Fetch this server&apos;s OIDC discovery document to populate endpoints automatically,
              or enter endpoint URLs manually.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={discovering}
              onClick={onDiscover}
              className="inline-flex items-center gap-1.5 rounded-md border border-sky-500 bg-sky-600 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-sky-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${discovering ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{discovering ? 'Discovering…' : 'Fetch Discovery'}</span>
            </button>
            <button
              type="button"
              onClick={onEnterEdit}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 transition hover:border-slate-500 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Configure Manually</span>
            </button>
          </div>
        </section>
      ) : null}

      {/* Overview Card */}
      <section
        aria-label="Server overview"
        className="rounded-xl border border-slate-800 bg-slate-900/50 p-5"
      >
        <dl className="grid gap-4 sm:grid-cols-3">
          <div className="min-w-0 border-b border-slate-800/80 pb-4 sm:col-span-3">
            <dt className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
              Issuer URL
            </dt>
            <dd className="mt-1.5 flex items-center gap-2">
              <span className="min-w-0 truncate font-mono text-xs text-slate-100">
                {server.issuerUrl}
              </span>
              <CopyButton text={server.issuerUrl} label="Copy" ariaLabel="Copy issuer URL" />
            </dd>
          </div>

          <div>
            <dt className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
              Discovery
            </dt>
            <dd className="mt-1.5 text-xs text-slate-200">
              {server.discoveryFetchedAt ? (
                <span className="font-mono text-[11px] text-slate-300">
                  {new Date(server.discoveryFetchedAt).toLocaleString()}
                </span>
              ) : manualOverridesOnly ? (
                <StatusBadge tone="info" label="Manual overrides" />
              ) : (
                <span className="text-slate-500">Not fetched</span>
              )}
            </dd>
          </div>

          <div>
            <dt className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
              JWKS
            </dt>
            <dd className="mt-1.5 text-xs">
              <span className="font-mono text-[11px] text-slate-300">
                {server.jwksFetchedAt
                  ? `${jwksKeys.length} ${jwksKeys.length === 1 ? 'key' : 'keys'} cached · auto-managed`
                  : effectiveJwksUri
                    ? 'Auto-fetched on JWT inspection'
                    : 'No jwks_uri configured'}
              </span>
            </dd>
          </div>

          <div>
            <dt className="text-[11px] font-medium uppercase tracking-wider text-slate-400">TLS</dt>
            <dd className="mt-1.5 text-xs">
              {server.allowInsecureTls ? (
                <StatusBadge tone="warning" label="Insecure TLS" />
              ) : (
                <span className="inline-flex items-center gap-1 text-[11px] text-emerald-300">
                  <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                  <span>Strict TLS</span>
                </span>
              )}
            </dd>
          </div>
        </dl>
      </section>

      {/* Endpoints & Discovery / JWKS Inspection */}
      <section
        aria-label="Endpoints and discovery metadata"
        className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/50 p-5"
      >
        <div
          role="tablist"
          aria-label="Server inspection tabs"
          className="inline-flex rounded-lg border border-slate-800 bg-slate-950 p-1"
        >
          {(
            [
              { id: 'endpoints', label: 'Endpoints' },
              { id: 'discovery', label: 'Discovery JSON' },
              { id: 'jwks', label: 'JWKS JSON' },
            ] as const
          ).map((tab) => {
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => onSelectTab(tab.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition focus-visible:outline-2 focus-visible:outline-sky-400 ${
                  selected
                    ? 'bg-slate-800 text-slate-100 shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {activeTab === 'endpoints' ? (
          <div
            role="tabpanel"
            aria-label="OIDC endpoints table"
            className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-950/70"
          >
            <table className="w-full border-collapse text-left text-xs">
              <caption className="visually-hidden">
                Effective OIDC endpoints combining discovered values and per-server overrides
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
                    Effective URL
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {endpointRows.map((row) => (
                  <tr key={row.key} className="align-middle">
                    <th
                      scope="row"
                      className="px-3 py-2.5 font-mono text-[11px] font-medium whitespace-nowrap text-slate-200"
                    >
                      {row.key}
                    </th>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <StatusBadge variant={row.source} />
                    </td>
                    <td className="px-3 py-2.5">
                      {row.effectiveUrl ? (
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="min-w-0 truncate font-mono text-[11px] text-slate-300">
                              {row.effectiveUrl}
                            </span>
                            <CopyButton
                              text={row.effectiveUrl}
                              label="Copy"
                              ariaLabel={`Copy effective URL for ${row.key}`}
                            />
                          </div>
                          {row.source === 'overridden' && row.discoveredUrl !== null ? (
                            <div className="mt-0.5 truncate font-mono text-[10px] text-slate-500">
                              Discovered:{' '}
                              <span className="line-through decoration-slate-600">
                                {row.discoveredUrl}
                              </span>
                            </div>
                          ) : null}
                        </div>
                      ) : (
                        <span className="text-slate-500">Not configured</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {activeTab === 'discovery' ? (
          <div role="tabpanel" aria-label="Raw Discovery JSON" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/60 px-3.5 py-2.5">
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="truncate font-mono text-[11px] text-slate-300">
                  {derivedDiscoveryUrl ?? `${server.issuerUrl}/.well-known/openid-configuration`}
                </p>
                <p className="text-[11px] text-slate-400">
                  {server.discoveryFetchedAt
                    ? `Last fetched ${new Date(server.discoveryFetchedAt).toLocaleString()}`
                    : 'Not fetched yet'}
                </p>
              </div>
              <button
                type="button"
                disabled={discovering}
                onClick={onDiscover}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 transition hover:border-slate-500 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 text-sky-400 ${discovering ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>
                  {discovering
                    ? 'Discovering…'
                    : server.discoveryFetchedAt
                      ? 'Refresh Discovery'
                      : 'Fetch Discovery'}
                </span>
              </button>
            </div>

            <JsonViewer
              value={server.discoveryJson}
              title="OIDC Discovery (.well-known/openid-configuration)"
              emptyMessage="No discovery document cached yet. Click Fetch Discovery above to retrieve it."
            />
          </div>
        ) : null}

        {activeTab === 'jwks' ? (
          <div role="tabpanel" aria-label="Raw JWKS JSON" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/60 px-3.5 py-2.5">
              <div className="min-w-0 flex-1 space-y-0.5">
                {effectiveJwksUri ? (
                  <>
                    <p className="truncate font-mono text-[11px] text-slate-300">
                      {effectiveJwksUri}
                    </p>
                    <p className="text-[11px] text-slate-400">
                      {server.jwksFetchedAt
                        ? `Last fetched ${new Date(server.jwksFetchedAt).toLocaleString()}`
                        : 'Not fetched yet'}{' '}
                      · Auto-managed on JWT check &amp; key rotation
                    </p>
                  </>
                ) : (
                  <>
                    <p className="text-[11px] text-slate-500">No jwks_uri configured</p>
                    <p id={missingJwksHintId} className="text-[11px] text-amber-300">
                      Fetch OIDC Discovery or add a <code className="font-mono">jwks_uri</code>{' '}
                      override to enable JWKS fetching.
                    </p>
                  </>
                )}
              </div>

              <button
                type="button"
                disabled={fetchingJwks || !effectiveJwksUri}
                aria-describedby={!effectiveJwksUri ? missingJwksHintId : undefined}
                onClick={onFetchJwks}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 transition hover:border-slate-500 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <KeyRound
                  className={`h-3.5 w-3.5 text-emerald-400 ${fetchingJwks ? 'animate-pulse' : ''}`}
                  aria-hidden="true"
                />
                <span>
                  {fetchingJwks
                    ? 'Fetching JWKS…'
                    : server.jwksFetchedAt
                      ? 'Refresh JWKS'
                      : 'Fetch JWKS'}
                </span>
              </button>
            </div>

            {jwksKeys.length > 0 ? (
              <div className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-950/70">
                <div className="border-b border-slate-800 bg-slate-900/70 px-3 py-2 text-[11px] font-medium uppercase tracking-wider text-slate-400">
                  Cached Keys ({jwksKeys.length})
                </div>
                <table className="w-full border-collapse text-left text-xs">
                  <caption className="visually-hidden">Summary of cached JWK entries</caption>
                  <thead>
                    <tr className="border-b border-slate-800/80 text-[11px] uppercase tracking-wider text-slate-500">
                      <th scope="col" className="px-3 py-2 font-medium">
                        kid
                      </th>
                      <th scope="col" className="px-3 py-2 font-medium">
                        kty
                      </th>
                      <th scope="col" className="px-3 py-2 font-medium">
                        alg
                      </th>
                      <th scope="col" className="px-3 py-2 font-medium">
                        use
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70 font-mono text-[11px]">
                    {jwksKeys.map((keyRow) => (
                      <tr key={`${keyRow.index}-${keyRow.kid ?? 'anon'}`}>
                        <td className="px-3 py-2 text-slate-200">{keyRow.kid ?? '(none)'}</td>
                        <td className="px-3 py-2 text-slate-300">{keyRow.kty}</td>
                        <td className="px-3 py-2 text-slate-300">{keyRow.alg ?? '—'}</td>
                        <td className="px-3 py-2 text-slate-300">{keyRow.use ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}

            <JsonViewer
              value={server.jwksJson}
              title="JSON Web Key Set (JWKS)"
              emptyMessage={
                effectiveJwksUri
                  ? 'No JWKS cached yet. Keys will be fetched automatically during JWT inspection, or click Fetch JWKS above.'
                  : 'No jwks_uri configured. Fetch OIDC Discovery or configure a jwks_uri override first.'
              }
            />
          </div>
        ) : null}
      </section>

      {/* Child Clients List */}
      <section aria-labelledby={clientsHeadingId} className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2
              id={clientsHeadingId}
              className="text-xs font-semibold uppercase tracking-wider text-slate-300"
            >
              OAuth Clients
            </h2>
            <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
              {clients.length}
            </span>
          </div>

          {onStartCreateClient ? (
            <button
              type="button"
              onClick={onStartCreateClient}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 transition hover:border-slate-500 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
            >
              <Plus className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
              <span>New Client</span>
            </button>
          ) : null}
        </div>

        {clients.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/30 px-6 py-8 text-center">
            <p className="text-sm font-medium text-slate-200">No OAuth clients yet</p>
            <p className="mt-1 text-xs text-slate-400">
              Add a public or confidential client to run OIDC experiments against this server.
            </p>
            {onStartCreateClient ? (
              <button
                type="button"
                onClick={onStartCreateClient}
                className="mt-4 inline-flex items-center gap-1.5 rounded-md border border-sky-500 bg-sky-600 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-sky-500 focus-visible:outline-2 focus-visible:outline-sky-400"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>New Client</span>
              </button>
            ) : null}
          </div>
        ) : (
          <ul className="grid gap-2.5 sm:grid-cols-2">
            {clients.map((client) => {
              const expCount = experimentCountsByClientId[client.id] ?? 0;
              return (
                <li key={client.id}>
                  <button
                    type="button"
                    onClick={() => onSelectClient?.(client.id)}
                    className="group flex w-full items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/55 px-4 py-3 text-left transition hover:border-slate-700 hover:bg-slate-900 focus-visible:outline-2 focus-visible:outline-sky-400"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <AppWindow className="h-4 w-4 shrink-0 text-sky-400" aria-hidden="true" />
                        <span className="truncate text-sm font-medium text-slate-100">
                          {client.name}
                        </span>
                        <StatusBadge variant={client.clientSecretStorage} />
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-slate-400">
                        <span className="truncate">{client.clientId}</span>
                        <span aria-hidden="true" className="text-slate-600">
                          ·
                        </span>
                        <span>{client.tokenAuthMethod}</span>
                        <span aria-hidden="true" className="text-slate-600">
                          ·
                        </span>
                        <span>
                          {expCount} {expCount === 1 ? 'experiment' : 'experiments'}
                        </span>
                      </div>
                    </div>
                    <ChevronRight
                      className="h-4 w-4 shrink-0 text-slate-500 transition group-hover:translate-x-0.5 group-hover:text-slate-300"
                      aria-hidden="true"
                    />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}
