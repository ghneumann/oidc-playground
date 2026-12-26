import {
  type ClientDTO,
  type EndpointKey,
  type Server,
  httpUrlSchema,
} from '@oidc-playground/shared';
import {
  AppWindow,
  ChevronRight,
  Globe,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Server as ServerIcon,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { type FormEvent, useEffect, useId, useMemo, useState } from 'react';
import { ActionMenu } from '../../components/ActionMenu.js';
import { ConfirmModal } from '../../components/ConfirmModal.js';
import { CopyButton } from '../../components/CopyButton.js';
import { JsonViewer } from '../../components/JsonViewer.js';
import { NoticeBanner } from '../../components/NoticeBanner.js';
import { PageHeader } from '../../components/PageHeader.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import { api, getErrorMessage } from '../../lib/api.js';
import {
  type EndpointOverrideDraft,
  buildEndpointRows,
  createEmptyEndpointOverrideDraft,
  sanitizeEndpointOverrides,
  toEndpointOverrideDraft,
} from './endpoint-utils.js';

export type ServerViewMode = 'summary' | 'edit';

export interface ServerEditorProps {
  server: Server | null;
  clients?: ClientDTO[];
  clientCount?: number;
  experimentCountsByClientId?: Record<string, number>;
  initialMode?: ServerViewMode;
  onCreated: (server: Server) => void;
  onUpdated: (server: Server) => void;
  onDeleted: (serverId: string) => void;
  onSelectClient?: (clientId: string) => void;
  onStartCreateClient?: () => void;
  onCancelCreate?: () => void;
}

type ServerDetailTab = 'endpoints' | 'discovery' | 'jwks';

export function ServerEditor({
  server,
  clients = [],
  clientCount,
  experimentCountsByClientId = {},
  initialMode = 'summary',
  onCreated,
  onUpdated,
  onDeleted,
  onSelectClient,
  onStartCreateClient,
  onCancelCreate,
}: ServerEditorProps) {
  const isCreateMode = server === null;
  const resolvedClientCount = clientCount ?? clients.length;

  const [mode, setMode] = useState<ServerViewMode>(isCreateMode ? 'edit' : initialMode);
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

  const formId = useId();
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
    if (server === null) {
      setMode('edit');
    }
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

  const summaryEndpointRows = useMemo(
    () => buildEndpointRows(server?.discoveryJson ?? null, initialDraft),
    [server?.discoveryJson, initialDraft],
  );

  const editEndpointRows = useMemo(
    () => buildEndpointRows(server?.discoveryJson ?? null, overrideDraft),
    [server?.discoveryJson, overrideDraft],
  );

  const resetDraftFromServer = () => {
    setName(server?.name ?? '');
    setIssuerUrl(server?.issuerUrl ?? '');
    setAllowInsecureTls(server?.allowInsecureTls ?? false);
    setOverrideDraft(
      server
        ? toEndpointOverrideDraft(server.endpointsOverride)
        : createEmptyEndpointOverrideDraft(),
    );
    setOverrideErrors({});
    setError(null);
  };

  const handleEnterEdit = () => {
    resetDraftFromServer();
    setSuccessMessage(null);
    setMode('edit');
  };

  const handleCancelEdit = () => {
    if (isCreateMode) {
      onCancelCreate?.();
      return;
    }
    resetDraftFromServer();
    setMode('summary');
  };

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
      setMode('summary');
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
    setDiscovering(true);
    setError(null);
    setSuccessMessage(null);
    try {
      const updated = await api.discoverServer(server.id);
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
    setFetchingJwks(true);
    setError(null);
    setSuccessMessage(null);
    try {
      const updated = await api.fetchServerJwks(server.id);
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

  const isEditing = isCreateMode || mode === 'edit';

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {isEditing ? (
        <PageHeader
          icon={<ServerIcon className="h-4 w-4 text-sky-400" aria-hidden="true" />}
          title={isCreateMode ? 'New OIDC Server' : server.name}
          badges={
            <>
              <StatusBadge tone="info" label={isCreateMode ? 'New' : 'Editing'} />
              {!isCreateMode && isDirty ? <StatusBadge tone="warning" label="Unsaved" /> : null}
            </>
          }
          actions={
            <>
              {!isCreateMode || onCancelCreate ? (
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleCancelEdit}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:opacity-50"
                >
                  <span>Cancel</span>
                </button>
              ) : null}

              <button
                type="submit"
                form={formId}
                disabled={saving || (!isCreateMode && !isDirty)}
                className="inline-flex items-center gap-1.5 rounded-md border border-sky-500 bg-sky-600 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-sky-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{saving ? 'Saving…' : isCreateMode ? 'Create Server' : 'Save Changes'}</span>
              </button>
            </>
          }
        />
      ) : (
        <PageHeader
          icon={<ServerIcon className="h-4 w-4 text-sky-400" aria-hidden="true" />}
          title={server.name}
          badges={
            server.allowInsecureTls ? (
              <StatusBadge tone="warning" label="Insecure TLS (dev)" />
            ) : null
          }
          actions={
            <>
              <button
                type="button"
                disabled={discovering}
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
                disabled={fetchingJwks}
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
                onClick={handleEnterEdit}
                className="inline-flex items-center gap-1.5 rounded-md border border-sky-500/50 bg-sky-500/15 px-3 py-1.5 text-xs font-medium text-sky-200 transition hover:border-sky-400 hover:bg-sky-500/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Edit</span>
              </button>

              <ActionMenu
                label="Server actions"
                items={[
                  {
                    id: 'delete-server',
                    label: 'Delete Server',
                    icon: <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />,
                    tone: 'danger',
                    onClick: () => setConfirmDeleteOpen(true),
                  },
                ]}
              />
            </>
          }
        />
      )}

      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
        <div className="mx-auto max-w-5xl space-y-6">
          {error ? (
            <NoticeBanner tone="danger" title="Server error">
              {error}
            </NoticeBanner>
          ) : null}

          {successMessage ? <NoticeBanner tone="success">{successMessage}</NoticeBanner> : null}

          {isEditing ? (
            <form id={formId} onSubmit={(e) => void handleSubmit(e)} className="space-y-6">
              <section className="space-y-5 rounded-xl border border-slate-800 bg-slate-900/60 p-5">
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
                        Local development only (e.g. self-signed localhost IdPs). Applied strictly
                        per request for this server; never disables TLS verification globally.
                      </p>
                    </div>
                  </div>
                </div>
              </section>

              {!isCreateMode ? (
                <section
                  aria-labelledby="endpoint-overrides-heading"
                  className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-5"
                >
                  <div>
                    <h2
                      id="endpoint-overrides-heading"
                      className="text-xs font-semibold uppercase tracking-wider text-slate-300"
                    >
                      Endpoint Overrides
                    </h2>
                    <p className="mt-1 text-xs text-slate-400">
                      Leave blank to use values from OIDC discovery. Enter a URL to override a
                      specific endpoint.
                    </p>
                  </div>

                  <div className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-950/70">
                    <table className="w-full border-collapse text-left text-xs">
                      <caption className="visually-hidden">
                        Per-server OIDC endpoint URL overrides
                      </caption>
                      <thead>
                        <tr className="border-b border-slate-800 bg-slate-900/70 text-[11px] uppercase tracking-wider text-slate-400">
                          <th scope="col" className="px-3 py-2.5 font-medium">
                            Endpoint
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
                        {editEndpointRows.map((row) => {
                          const rowError = overrideErrors[row.key];
                          const overrideInputId = `override-${row.key}`;
                          return (
                            <tr key={row.key} className="align-top">
                              <th
                                scope="row"
                                className="px-3 py-2.5 font-mono text-[11px] font-medium whitespace-nowrap text-slate-200"
                              >
                                {row.key}
                              </th>
                              <td className="max-w-xs px-3 py-2.5">
                                {row.discoveredUrl ? (
                                  <span className="block truncate font-mono text-[11px] text-slate-400">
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
                </section>
              ) : null}

              <div className="flex items-center gap-2 font-mono text-xs text-slate-500">
                <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{isCreateMode ? 'Unsaved server draft' : `Server ID: ${server.id}`}</span>
              </div>
            </form>
          ) : (
            <>
              {/* Overview Card */}
              <section
                aria-label="Server overview"
                className="rounded-xl border border-slate-800 bg-slate-900/50 p-5"
              >
                <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="sm:col-span-2">
                    <dt className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                      Issuer URL
                    </dt>
                    <dd className="mt-1.5 flex items-center gap-2">
                      <span className="min-w-0 truncate font-mono text-xs text-slate-100">
                        {server.issuerUrl}
                      </span>
                      <CopyButton
                        text={server.issuerUrl}
                        label="Copy"
                        ariaLabel="Copy issuer URL"
                      />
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
                      ) : (
                        <span className="text-slate-500">Not fetched</span>
                      )}
                    </dd>
                  </div>

                  <div>
                    <dt className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                      JWKS &amp; TLS
                    </dt>
                    <dd className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono text-[11px] text-slate-300">
                        {server.jwksFetchedAt
                          ? `${server.jwksJson?.keys.length ?? 0} ${server.jwksJson?.keys.length === 1 ? 'key' : 'keys'}`
                          : 'JWKS not fetched'}
                      </span>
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

                {activeTab === 'endpoints' ? (
                  <div
                    role="tabpanel"
                    aria-label="OIDC endpoints table"
                    className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-950/70"
                  >
                    <table className="w-full border-collapse text-left text-xs">
                      <caption className="visually-hidden">
                        Effective OIDC endpoints combining discovered values and per-server
                        overrides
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
                        {summaryEndpointRows.map((row) => (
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
              </section>

              {/* Child Clients List */}
              <section aria-labelledby="server-clients-heading" className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h2
                      id="server-clients-heading"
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
                      Add a public or confidential client to run OIDC experiments against this
                      server.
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
                                <AppWindow
                                  className="h-4 w-4 shrink-0 text-sky-400"
                                  aria-hidden="true"
                                />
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
          )}
        </div>
      </div>

      {!isCreateMode ? (
        <ConfirmModal
          open={confirmDeleteOpen}
          title="Delete server?"
          description={
            <>
              Deleting <strong className="text-slate-100">{server.name}</strong> will cascade-delete{' '}
              <strong className="text-slate-100">
                {resolvedClientCount} {resolvedClientCount === 1 ? 'client' : 'clients'}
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
