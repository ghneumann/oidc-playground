import {
  type ClientDTO,
  type EndpointKey,
  type Server,
  type ServerCreateInput,
  type ServerUpdateInput,
  httpUrlSchema,
} from '@oidc-playground/shared';
import { Pencil, RefreshCw, Save, Server as ServerIcon, Trash2 } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ActionMenu } from '../../components/ActionMenu.js';
import { ConfirmModal } from '../../components/ConfirmModal.js';
import { NoticeBanner } from '../../components/NoticeBanner.js';
import { PageHeader } from '../../components/PageHeader.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import { api, getErrorMessage } from '../../lib/api.js';
import { ServerFormView } from './ServerFormView.js';
import { ServerSummaryView } from './ServerSummaryView.js';
import {
  type DiscoveryPreviewState,
  type EndpointOverrideDraft,
  type ServerDetailTab,
  type ServerViewMode,
  buildEndpointRows,
  createEmptyEndpointOverrideDraft,
  deriveDiscoveryUrlPreview,
  getDiscoveryStaleState,
  hasAnyManualOverride,
  hasMatchingDiscoveryPreview,
  sanitizeEndpointOverrides,
  shouldResetServerDraft,
  toEndpointOverrideDraft,
} from './endpoint-utils.js';

export type { ServerDetailTab, ServerViewMode } from './endpoint-utils.js';

export interface ServerEditorProps {
  server: Server | null;
  clients?: ClientDTO[];
  clientCount?: number;
  experimentCountsByClientId?: Record<string, number>;
  initialMode?: ServerViewMode;
  initialTab?: ServerDetailTab;
  autoDiscover?: boolean;
  onAutoDiscoverConsumed?: () => void;
  onCreated: (server: Server, options?: { autoDiscover?: boolean }) => void;
  onUpdated: (server: Server) => void;
  onDeleted: (serverId: string) => void;
  onSelectClient?: (clientId: string) => void;
  onStartCreateClient?: () => void;
  onCancelCreate?: () => void;
}

export function ServerEditor({
  server,
  clients = [],
  clientCount,
  experimentCountsByClientId = {},
  initialMode = 'summary',
  initialTab = 'endpoints',
  autoDiscover = false,
  onAutoDiscoverConsumed,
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
  const [activeTab, setActiveTab] = useState<ServerDetailTab>(initialTab);
  const [discoveryPreview, setDiscoveryPreview] = useState<DiscoveryPreviewState | null>(null);

  const [saving, setSaving] = useState(false);
  const [previewingDiscovery, setPreviewingDiscovery] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [fetchingJwks, setFetchingJwks] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const formId = useId();
  const syncedServerIdRef = useRef<string | null>(server?.id ?? null);
  const autoDiscoverTriggeredRef = useRef(false);

  useEffect(() => {
    const nextServerId = server?.id ?? null;
    if (!shouldResetServerDraft(mode, syncedServerIdRef.current, nextServerId)) {
      return;
    }
    syncedServerIdRef.current = nextServerId;
    setName(server?.name ?? '');
    setIssuerUrl(server?.issuerUrl ?? '');
    setAllowInsecureTls(server?.allowInsecureTls ?? false);
    setOverrideDraft(
      server
        ? toEndpointOverrideDraft(server.endpointsOverride)
        : createEmptyEndpointOverrideDraft(),
    );
    setOverrideErrors({});
    setDiscoveryPreview(null);
    if (server === null) {
      setMode('edit');
    }
  }, [server, mode]);

  const initialDraft = useMemo(
    () =>
      server
        ? toEndpointOverrideDraft(server.endpointsOverride)
        : createEmptyEndpointOverrideDraft(),
    [server],
  );

  const matchingPreview = hasMatchingDiscoveryPreview(discoveryPreview, issuerUrl);
  const derivedDiscoveryUrl = useMemo(() => deriveDiscoveryUrlPreview(issuerUrl), [issuerUrl]);

  const staleState = useMemo(
    () =>
      getDiscoveryStaleState({
        isCreateMode,
        savedIssuerUrl: server?.issuerUrl ?? null,
        hasSavedDiscovery: server !== null && server.discoveryJson !== null,
        draftIssuerUrl: issuerUrl,
        preview: discoveryPreview,
      }),
    [isCreateMode, server, issuerUrl, discoveryPreview],
  );

  const activeEditDiscovery = useMemo(
    () =>
      matchingPreview && discoveryPreview
        ? discoveryPreview.document
        : isCreateMode
          ? null
          : (server?.discoveryJson ?? null),
    [matchingPreview, discoveryPreview, isCreateMode, server?.discoveryJson],
  );

  const isDirty = useMemo(() => {
    if (isCreateMode) {
      return (
        name.trim().length > 0 ||
        issuerUrl.trim().length > 0 ||
        allowInsecureTls ||
        hasAnyManualOverride(
          Object.fromEntries(
            Object.entries(overrideDraft).map(([key, value]) => [key, value.trim() || undefined]),
          ),
        ) ||
        matchingPreview
      );
    }
    const overridesChanged = (Object.keys(overrideDraft) as EndpointKey[]).some(
      (key) => overrideDraft[key].trim() !== initialDraft[key].trim(),
    );
    return (
      name !== server.name ||
      issuerUrl !== server.issuerUrl ||
      allowInsecureTls !== server.allowInsecureTls ||
      overridesChanged ||
      matchingPreview
    );
  }, [
    isCreateMode,
    name,
    issuerUrl,
    allowInsecureTls,
    overrideDraft,
    initialDraft,
    matchingPreview,
    server,
  ]);

  const summaryEndpointRows = useMemo(
    () => buildEndpointRows(server?.discoveryJson ?? null, initialDraft),
    [server?.discoveryJson, initialDraft],
  );

  const editEndpointRows = useMemo(
    () => buildEndpointRows(activeEditDiscovery, overrideDraft),
    [activeEditDiscovery, overrideDraft],
  );

  const resetDraftFromServer = () => {
    syncedServerIdRef.current = server?.id ?? null;
    setName(server?.name ?? '');
    setIssuerUrl(server?.issuerUrl ?? '');
    setAllowInsecureTls(server?.allowInsecureTls ?? false);
    setOverrideDraft(
      server
        ? toEndpointOverrideDraft(server.endpointsOverride)
        : createEmptyEndpointOverrideDraft(),
    );
    setOverrideErrors({});
    setDiscoveryPreview(null);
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

  const handlePreviewDiscovery = async () => {
    const trimmedIssuer = issuerUrl.trim();
    const issuerParsed = httpUrlSchema.safeParse(trimmedIssuer);
    if (!issuerParsed.success) {
      setError('Issuer URL must be a valid http:// or https:// URL.');
      return;
    }

    setPreviewingDiscovery(true);
    setError(null);
    setSuccessMessage(null);
    try {
      const result = await api.previewServerDiscovery({
        issuerUrl: issuerParsed.data,
        allowInsecureTls,
      });
      setDiscoveryPreview({
        document: result.document,
        fetchedAt: result.fetchedAt,
        discoveryUrl: result.discoveryUrl,
        issuerUrl: issuerParsed.data,
      });
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setPreviewingDiscovery(false);
    }
  };

  const saveServer = async (options?: { autoDiscover?: boolean }): Promise<Server | null> => {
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
        const payload: ServerCreateInput = {
          name: trimmedName,
          issuerUrl: issuerParsed.data,
          endpointsOverride: overrides,
          allowInsecureTls,
          ...(matchingPreview && discoveryPreview && !options?.autoDiscover
            ? {
                discoveryJson: discoveryPreview.document,
                discoveryFetchedAt: discoveryPreview.fetchedAt,
              }
            : {}),
        };
        const created = await api.createServer(payload);
        onCreated(created, options?.autoDiscover ? { autoDiscover: true } : undefined);
        return created;
      }

      const patch: ServerUpdateInput = {
        name: trimmedName,
        issuerUrl: issuerParsed.data,
        endpointsOverride: overrides,
        allowInsecureTls,
        ...(matchingPreview && discoveryPreview
          ? {
              discoveryJson: discoveryPreview.document,
              discoveryFetchedAt: discoveryPreview.fetchedAt,
            }
          : {}),
      };
      const updated = await api.updateServer(server.id, patch);
      setDiscoveryPreview(null);
      syncedServerIdRef.current = updated.id;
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
    await saveServer();
  };

  const runDiscover = useCallback(
    async (targetServerId: string, options?: { fromCreate?: boolean }) => {
      setDiscovering(true);
      setError(null);
      setSuccessMessage(null);
      try {
        const updated = await api.discoverServer(targetServerId);
        onUpdated(updated);
        setSuccessMessage(
          options?.fromCreate
            ? 'Server created and OIDC discovery document fetched.'
            : 'OIDC discovery document fetched and cached.',
        );
      } catch (err) {
        setError(
          options?.fromCreate
            ? `Server created, but OIDC discovery failed: ${getErrorMessage(err)}`
            : getErrorMessage(err),
        );
      } finally {
        setDiscovering(false);
      }
    },
    [onUpdated],
  );

  useEffect(() => {
    if (!autoDiscover || !server || autoDiscoverTriggeredRef.current) {
      return;
    }
    autoDiscoverTriggeredRef.current = true;
    onAutoDiscoverConsumed?.();
    void runDiscover(server.id, { fromCreate: true });
  }, [autoDiscover, server, onAutoDiscoverConsumed, runDiscover]);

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
  const isBusy = saving || previewingDiscovery;
  const showCreateAndDiscover = isCreateMode && !matchingPreview;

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
                  disabled={isBusy}
                  onClick={handleCancelEdit}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:opacity-50"
                >
                  <span>Cancel</span>
                </button>
              ) : null}

              {showCreateAndDiscover ? (
                <>
                  <button
                    type="submit"
                    form={formId}
                    disabled={isBusy}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3.5 py-1.5 text-xs font-medium text-slate-100 transition hover:border-slate-500 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{saving ? 'Creating…' : 'Create Server'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void saveServer({ autoDiscover: true })}
                    className="inline-flex items-center gap-1.5 rounded-md border border-sky-500 bg-sky-600 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-sky-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${saving ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>{saving ? 'Creating…' : 'Create & Discover'}</span>
                  </button>
                </>
              ) : (
                <button
                  type="submit"
                  form={formId}
                  disabled={isBusy || (!isCreateMode && !isDirty)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-sky-500 bg-sky-600 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-sky-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {saving ? 'Saving…' : isCreateMode ? 'Create Server' : 'Save Changes'}
                  </span>
                </button>
              )}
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
            <ServerFormView
              formId={formId}
              isCreateMode={isCreateMode}
              serverId={server?.id ?? null}
              name={name}
              issuerUrl={issuerUrl}
              allowInsecureTls={allowInsecureTls}
              derivedDiscoveryUrl={derivedDiscoveryUrl}
              endpointRows={editEndpointRows}
              overrideErrors={overrideErrors}
              hasActiveDiscovery={activeEditDiscovery !== null}
              discoveryPreview={discoveryPreview}
              hasMatchingPreview={matchingPreview}
              staleState={staleState}
              saving={saving}
              previewingDiscovery={previewingDiscovery}
              onNameChange={(nextName) => {
                setName(nextName);
                setSuccessMessage(null);
              }}
              onIssuerUrlChange={(nextIssuerUrl) => {
                setIssuerUrl(nextIssuerUrl);
                setSuccessMessage(null);
              }}
              onAllowInsecureTlsChange={(checked) => {
                setAllowInsecureTls(checked);
                setSuccessMessage(null);
              }}
              onOverrideChange={(key, nextValue) => {
                setOverrideDraft((prev) => ({
                  ...prev,
                  [key]: nextValue,
                }));
                setOverrideErrors((prev) => {
                  const copy = { ...prev };
                  delete copy[key];
                  return copy;
                });
                setSuccessMessage(null);
              }}
              onClearOverride={(key) => {
                setOverrideDraft((prev) => ({ ...prev, [key]: '' }));
                setOverrideErrors((prev) => {
                  const copy = { ...prev };
                  delete copy[key];
                  return copy;
                });
                setSuccessMessage(null);
              }}
              onPreviewDiscovery={() => void handlePreviewDiscovery()}
              onSubmit={(event) => void handleSubmit(event)}
            />
          ) : (
            <ServerSummaryView
              server={server}
              clients={clients}
              experimentCountsByClientId={experimentCountsByClientId}
              endpointRows={summaryEndpointRows}
              activeTab={activeTab}
              discovering={discovering}
              fetchingJwks={fetchingJwks}
              onSelectTab={setActiveTab}
              onDiscover={() => void runDiscover(server.id)}
              onFetchJwks={() => void handleFetchJwks()}
              onEnterEdit={handleEnterEdit}
              onSelectClient={onSelectClient}
              onStartCreateClient={onStartCreateClient}
            />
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
