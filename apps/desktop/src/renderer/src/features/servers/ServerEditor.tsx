import { type EndpointKey, type Server, httpUrlSchema } from '@oidc-playground/shared';
import {
  Globe,
  KeyRound,
  RefreshCw,
  Save,
  Server as ServerIcon,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { type FormEvent, useEffect, useId, useMemo, useState } from 'react';
import { ConfirmModal } from '../../components/ConfirmModal.js';
import { CopyButton } from '../../components/CopyButton.js';
import { JsonViewer } from '../../components/JsonViewer.js';
import { NoticeBanner } from '../../components/NoticeBanner.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import { api, getErrorMessage } from '../../lib/api.js';
import {
  type EndpointOverrideDraft,
  buildEndpointRows,
  createEmptyEndpointOverrideDraft,
  sanitizeEndpointOverrides,
  toEndpointOverrideDraft,
} from './endpoint-utils.js';

export interface ServerEditorProps {
  server: Server | null;
  clientCount?: number;
  onCreated: (server: Server) => void;
  onUpdated: (server: Server) => void;
  onDeleted: (serverId: string) => void;
  onCancelCreate?: () => void;
}

type ServerDetailTab = 'endpoints' | 'discovery' | 'jwks';

export function ServerEditor({
  server,
  clientCount = 0,
  onCreated,
  onUpdated,
  onDeleted,
  onCancelCreate,
}: ServerEditorProps) {
  const isCreateMode = server === null;

  const [name, setName] = useState(server?.name ?? '');
  const [issuerUrl, setIssuerUrl] = useState(server?.issuerUrl ?? '');
  const [allowInsecureTls, setAllowInsecureTls] = useState(server?.allowInsecureTls ?? false);
  const [overrideDraft, setOverrideDraft] = useState<EndpointOverrideDraft>(() =>
    server ? toEndpointOverrideDraft(server.endpointsOverride) : createEmptyEndpointOverrideDraft(),
  );
  const [overrideErrors, setOverrideErrors] = useState<Partial<Record<EndpointKey, string>>>({});
  const [activeTab, setActiveTab] = useState<ServerDetailTab>('endpoints');

  const [saving, setSaving] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [fetchingJwks, setFetchingJwks] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const nameId = useId();
  const issuerId = useId();
  const tlsId = useId();
  const tlsHintId = useId();

  useEffect(() => {
    setName(server?.name ?? '');
    setIssuerUrl(server?.issuerUrl ?? '');
    setAllowInsecureTls(server?.allowInsecureTls ?? false);
    setOverrideDraft(
      server
        ? toEndpointOverrideDraft(server.endpointsOverride)
        : createEmptyEndpointOverrideDraft(),
    );
    setOverrideErrors({});
  }, [server]);

  const initialDraft = useMemo(
    () =>
      server
        ? toEndpointOverrideDraft(server.endpointsOverride)
        : createEmptyEndpointOverrideDraft(),
    [server],
  );

  const isDirty = useMemo(() => {
    if (isCreateMode) {
      return name.trim().length > 0 || issuerUrl.trim().length > 0 || allowInsecureTls;
    }
    const overridesChanged = (Object.keys(overrideDraft) as EndpointKey[]).some(
      (key) => overrideDraft[key].trim() !== initialDraft[key].trim(),
    );
    return (
      name !== server.name ||
      issuerUrl !== server.issuerUrl ||
      allowInsecureTls !== server.allowInsecureTls ||
      overridesChanged
    );
  }, [isCreateMode, name, issuerUrl, allowInsecureTls, overrideDraft, initialDraft, server]);

  const endpointRows = useMemo(
    () => buildEndpointRows(server?.discoveryJson ?? null, overrideDraft),
    [server?.discoveryJson, overrideDraft],
  );

  const saveChanges = async (): Promise<Server | null> => {
    const trimmedName = name.trim();
    const trimmedIssuer = issuerUrl.trim();
    if (!trimmedName) {
      setError('Server name is required.');
      return null;
    }
    const issuerParsed = httpUrlSchema.safeParse(trimmedIssuer);
    if (!issuerParsed.success) {
      setError('Issuer URL must be a valid http:// or https:// URL.');
      return null;
    }

    const { overrides, errors } = sanitizeEndpointOverrides(overrideDraft);
    setOverrideErrors(errors);
    if (Object.keys(errors).length > 0) {
      setError('One or more endpoint overrides have invalid URLs.');
      return null;
    }

    setSaving(true);
    setError(null);
    setSuccessMessage(null);
    try {
      if (isCreateMode) {
        const created = await api.createServer({
          name: trimmedName,
          issuerUrl: issuerParsed.data,
          endpointsOverride: overrides,
          allowInsecureTls,
        });
        onCreated(created);
        return created;
      }

      const updated = await api.updateServer(server.id, {
        name: trimmedName,
        issuerUrl: issuerParsed.data,
        endpointsOverride: overrides,
        allowInsecureTls,
      });
      onUpdated(updated);
      setSuccessMessage('Server configuration saved.');
      return updated;
    } catch (err) {
      setError(getErrorMessage(err));
      return null;
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    await saveChanges();
  };

  const handleDiscover = async () => {
    if (!server) {
      return;
    }
    let targetId = server.id;
    if (isDirty) {
      const saved = await saveChanges();
      if (!saved) {
        return;
      }
      targetId = saved.id;
    }

    setDiscovering(true);
    setError(null);
    setSuccessMessage(null);
    try {
      const updated = await api.discoverServer(targetId);
      onUpdated(updated);
      setSuccessMessage('OIDC discovery document fetched and cached.');
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setDiscovering(false);
    }
  };

  const handleFetchJwks = async () => {
    if (!server) {
      return;
    }
    let targetId = server.id;
    if (isDirty) {
      const saved = await saveChanges();
      if (!saved) {
        return;
      }
      targetId = saved.id;
    }

    setFetchingJwks(true);
    setError(null);
    setSuccessMessage(null);
    try {
      const updated = await api.fetchServerJwks(targetId);
      onUpdated(updated);
      setSuccessMessage(
        `JWKS fetched (${updated.jwksJson?.keys.length ?? 0} ${updated.jwksJson?.keys.length === 1 ? 'key' : 'keys'}).`,
      );
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setFetchingJwks(false);
    }
  };

  const handleDelete = async () => {
    if (!server) {
      return;
    }
    setDeleting(true);
    setError(null);
    try {
      await api.deleteServer(server.id);
      setConfirmDeleteOpen(false);
      onDeleted(server.id);
    } catch (err) {
      setError(getErrorMessage(err));
      setConfirmDeleteOpen(false);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <ServerIcon className="h-5 w-5 shrink-0 text-sky-400" aria-hidden="true" />
            <h1 className="truncate text-lg font-semibold text-slate-100">
              {isCreateMode ? 'New OIDC Server' : server.name}
            </h1>
            {!isCreateMode && server.allowInsecureTls ? (
              <StatusBadge tone="warning" label="Insecure TLS (dev)" />
            ) : null}
          </div>
          <p className="mt-1 font-mono text-xs text-slate-400">
            {isCreateMode
              ? 'Configure an OAuth 2.0 / OIDC Issuer URL to discover endpoints and JWKS.'
              : server.issuerUrl}
          </p>
        </div>

        {!isCreateMode ? (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={discovering || saving}
              onClick={() => void handleDiscover()}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 transition hover:border-slate-500 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 text-sky-400 ${discovering ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{discovering ? 'Discovering…' : 'Fetch Discovery'}</span>
            </button>

            <button
              type="button"
              disabled={fetchingJwks || saving}
              onClick={() => void handleFetchJwks()}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 transition hover:border-slate-500 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:opacity-50"
            >
              <KeyRound
                className={`h-3.5 w-3.5 text-emerald-400 ${fetchingJwks ? 'animate-pulse' : ''}`}
                aria-hidden="true"
              />
              <span>{fetchingJwks ? 'Fetching JWKS…' : 'Fetch JWKS'}</span>
            </button>

            <button
              type="button"
              onClick={() => setConfirmDeleteOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Delete</span>
            </button>
          </div>
        ) : null}
      </div>

      {error ? (
        <NoticeBanner tone="danger" title="Server error">
          {error}
        </NoticeBanner>
      ) : null}

      {successMessage ? <NoticeBanner tone="success">{successMessage}</NoticeBanner> : null}

      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-5 rounded-xl border border-slate-800 bg-slate-900/60 p-5"
      >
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
              onChange={(e) => {
                setName(e.target.value);
                setSuccessMessage(null);
              }}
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
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              onChange={(e) => {
                setIssuerUrl(e.target.value);
                setSuccessMessage(null);
              }}
              className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
            />
          </div>
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5">
          <div className="flex items-start gap-2.5">
            <input
              id={tlsId}
              type="checkbox"
              checked={allowInsecureTls}
              aria-describedby={tlsHintId}
              onChange={(e) => {
                setAllowInsecureTls(e.target.checked);
                setSuccessMessage(null);
              }}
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

        {!isCreateMode ? (
          <div className="space-y-3 border-t border-slate-800 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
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
                      onClick={() => setActiveTab(tab.id)}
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

              <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-slate-400">
                <span>
                  Discovery:{' '}
                  {server.discoveryFetchedAt
                    ? new Date(server.discoveryFetchedAt).toLocaleString()
                    : 'Not fetched'}
                </span>
                <span>
                  JWKS:{' '}
                  {server.jwksFetchedAt
                    ? `${server.jwksJson?.keys.length ?? 0} keys`
                    : 'Not fetched'}
                </span>
              </div>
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
                      <th scope="col" className="px-3 py-2.5 font-medium">
                        Override URL
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {endpointRows.map((row) => {
                      const rowError = overrideErrors[row.key];
                      const overrideInputId = `override-${row.key}`;
                      return (
                        <tr key={row.key} className="align-top">
                          <th
                            scope="row"
                            className="px-3 py-2.5 font-mono text-[11px] font-medium text-slate-200 whitespace-nowrap"
                          >
                            {row.key}
                          </th>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <StatusBadge variant={row.source} />
                          </td>
                          <td className="max-w-xs px-3 py-2.5">
                            {row.effectiveUrl ? (
                              <div className="flex items-center gap-1.5">
                                <span className="truncate font-mono text-[11px] text-slate-300">
                                  {row.effectiveUrl}
                                </span>
                                <CopyButton
                                  text={row.effectiveUrl}
                                  label="Copy"
                                  ariaLabel={`Copy effective URL for ${row.key}`}
                                />
                              </div>
                            ) : (
                              <span className="text-slate-500">Not configured</span>
                            )}
                          </td>
                          <td className="min-w-[16rem] px-3 py-2">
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
                                onChange={(e) => {
                                  const nextVal = e.target.value;
                                  setOverrideDraft((prev) => ({
                                    ...prev,
                                    [row.key]: nextVal,
                                  }));
                                  setOverrideErrors((prev) => {
                                    const copy = { ...prev };
                                    delete copy[row.key];
                                    return copy;
                                  });
                                  setSuccessMessage(null);
                                }}
                                className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
                              />
                              {row.overrideUrl.trim().length > 0 ? (
                                <button
                                  type="button"
                                  aria-label={`Clear override for ${row.key}`}
                                  title="Clear override"
                                  onClick={() => {
                                    setOverrideDraft((prev) => ({ ...prev, [row.key]: '' }));
                                    setOverrideErrors((prev) => {
                                      const copy = { ...prev };
                                      delete copy[row.key];
                                      return copy;
                                    });
                                    setSuccessMessage(null);
                                  }}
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
            ) : null}

            {activeTab === 'discovery' ? (
              <div role="tabpanel" aria-label="Raw Discovery JSON">
                <JsonViewer
                  value={server.discoveryJson}
                  title="OIDC Discovery (.well-known/openid-configuration)"
                  emptyMessage="No discovery document cached yet. Click Fetch Discovery above."
                />
              </div>
            ) : null}

            {activeTab === 'jwks' ? (
              <div role="tabpanel" aria-label="Raw JWKS JSON">
                <JsonViewer
                  value={server.jwksJson}
                  title="JSON Web Key Set (JWKS)"
                  emptyMessage="No JWKS cached yet. Click Fetch JWKS above."
                />
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 pt-4">
          <div className="flex items-center gap-2 font-mono text-xs text-slate-500">
            <Globe className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{isCreateMode ? 'Unsaved server draft' : `Server ID: ${server.id}`}</span>
          </div>

          <div className="flex items-center gap-2">
            {isCreateMode && onCancelCreate ? (
              <button
                type="button"
                onClick={onCancelCreate}
                className="rounded-md border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-sky-400"
              >
                Cancel
              </button>
            ) : null}

            <button
              type="submit"
              disabled={saving || (!isCreateMode && !isDirty)}
              className="inline-flex items-center gap-1.5 rounded-md border border-sky-500 bg-sky-600 px-4 py-2 text-xs font-medium text-white transition hover:bg-sky-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{saving ? 'Saving…' : isCreateMode ? 'Create Server' : 'Save Changes'}</span>
            </button>
          </div>
        </div>
      </form>

      {!isCreateMode ? (
        <ConfirmModal
          open={confirmDeleteOpen}
          title="Delete server?"
          description={
            <>
              Deleting <strong className="text-slate-100">{server.name}</strong> will cascade-delete{' '}
              <strong className="text-slate-100">
                {clientCount} {clientCount === 1 ? 'client' : 'clients'}
              </strong>{' '}
              along with all associated experiments, runs, HTTP traces, and stored client secrets.
            </>
          }
          confirmLabel="Delete Server"
          busy={deleting}
          onConfirm={handleDelete}
          onCancel={() => setConfirmDeleteOpen(false)}
        />
      ) : null}
    </div>
  );
}
