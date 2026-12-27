import {
  type ClientDTO,
  DEFAULT_REDIRECT_URI,
  DEFAULT_SCOPES,
  type Experiment,
  type KeychainStatus,
  type Server,
  type TokenAuthMethod,
  httpUrlSchema,
} from '@oidc-playground/shared';
import {
  AppWindow,
  ChevronRight,
  Eye,
  EyeOff,
  FlaskConical,
  KeyRound,
  Pencil,
  Plus,
  Save,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { type FormEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ActionMenu } from '../../components/ActionMenu.js';
import { ConfirmModal } from '../../components/ConfirmModal.js';
import { CopyButton } from '../../components/CopyButton.js';
import { NoticeBanner } from '../../components/NoticeBanner.js';
import { PageHeader } from '../../components/PageHeader.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import { api, getErrorMessage } from '../../lib/api.js';

export type ClientViewMode = 'summary' | 'edit';

export function shouldResetClientDraft(
  mode: ClientViewMode,
  syncedClientId: string | null,
  nextClientId: string | null,
): boolean {
  return nextClientId !== syncedClientId || mode !== 'edit';
}

export interface ClientEditorProps {
  server: Server;
  client: ClientDTO | null;
  experiments?: Experiment[];
  experimentCount?: number;
  keychainStatus: KeychainStatus | null;
  initialMode?: ClientViewMode;
  onCreated: (client: ClientDTO) => void;
  onUpdated: (client: ClientDTO) => void;
  onDeleted: (clientId: string) => void;
  onSelectServer?: () => void;
  onSelectExperiment?: (experimentId: string) => void;
  onStartCreateExperiment?: () => void;
  onCancelCreate?: () => void;
}

const TOKEN_AUTH_METHODS: Array<{
  value: TokenAuthMethod;
  label: string;
  description: string;
}> = [
  {
    value: 'none',
    label: 'none (Public / PKCE)',
    description: 'Sends client_id in request body without a client_secret.',
  },
  {
    value: 'client_secret_basic',
    label: 'client_secret_basic',
    description: 'HTTP Basic Authentication header with URL-encoded credentials.',
  },
  {
    value: 'client_secret_post',
    label: 'client_secret_post',
    description: 'Sends client_id and client_secret in application/x-www-form-urlencoded body.',
  },
];

export function ClientEditor({
  server,
  client,
  experiments = [],
  experimentCount,
  keychainStatus,
  initialMode = 'summary',
  onCreated,
  onUpdated,
  onDeleted,
  onSelectServer,
  onSelectExperiment,
  onStartCreateExperiment,
  onCancelCreate,
}: ClientEditorProps) {
  const isCreateMode = client === null;
  const resolvedExperimentCount = experimentCount ?? experiments.length;
  const keychainAvailable = keychainStatus?.available ?? true;

  const [mode, setMode] = useState<ClientViewMode>(isCreateMode ? 'edit' : initialMode);
  const [name, setName] = useState(client?.name ?? '');
  const [clientId, setClientId] = useState(client?.clientId ?? '');
  const [tokenAuthMethod, setTokenAuthMethod] = useState<TokenAuthMethod>(
    client?.tokenAuthMethod ?? 'none',
  );
  const [redirectUri, setRedirectUri] = useState(client?.redirectUri ?? DEFAULT_REDIRECT_URI);
  const [defaultScopes, setDefaultScopes] = useState(client?.defaultScopes ?? DEFAULT_SCOPES);

  const [newSecret, setNewSecret] = useState('');
  const [showNewSecret, setShowNewSecret] = useState(false);
  const [allowPlaintextOptIn, setAllowPlaintextOptIn] = useState(false);

  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);
  const [revealingSecret, setRevealingSecret] = useState(false);
  const [clearingSecret, setClearingSecret] = useState(false);

  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const formId = useId();
  const nameInputId = useId();
  const clientIdInputId = useId();
  const redirectInputId = useId();
  const scopesInputId = useId();
  const secretInputId = useId();
  const plaintextOptInId = useId();
  const syncedClientIdRef = useRef<string | null>(client?.id ?? null);

  useEffect(() => {
    const nextClientId = client?.id ?? null;
    if (!shouldResetClientDraft(mode, syncedClientIdRef.current, nextClientId)) {
      return;
    }
    syncedClientIdRef.current = nextClientId;
    setName(client?.name ?? '');
    setClientId(client?.clientId ?? '');
    setTokenAuthMethod(client?.tokenAuthMethod ?? 'none');
    setRedirectUri(client?.redirectUri ?? DEFAULT_REDIRECT_URI);
    setDefaultScopes(client?.defaultScopes ?? DEFAULT_SCOPES);
    if (client === null) {
      setMode('edit');
    }
  }, [client, mode]);

  const isDirty = useMemo(() => {
    if (isCreateMode) {
      return (
        name.trim().length > 0 ||
        clientId.trim().length > 0 ||
        tokenAuthMethod !== 'none' ||
        redirectUri !== DEFAULT_REDIRECT_URI ||
        defaultScopes !== DEFAULT_SCOPES ||
        newSecret.length > 0
      );
    }
    return (
      name !== client.name ||
      clientId !== client.clientId ||
      tokenAuthMethod !== client.tokenAuthMethod ||
      redirectUri !== client.redirectUri ||
      defaultScopes !== client.defaultScopes ||
      newSecret.length > 0
    );
  }, [
    isCreateMode,
    name,
    clientId,
    tokenAuthMethod,
    redirectUri,
    defaultScopes,
    newSecret,
    client,
  ]);

  const resetDraftFromClient = () => {
    setName(client?.name ?? '');
    setClientId(client?.clientId ?? '');
    setTokenAuthMethod(client?.tokenAuthMethod ?? 'none');
    setRedirectUri(client?.redirectUri ?? DEFAULT_REDIRECT_URI);
    setDefaultScopes(client?.defaultScopes ?? DEFAULT_SCOPES);
    setNewSecret('');
    setShowNewSecret(false);
    setAllowPlaintextOptIn(false);
    setError(null);
  };

  const handleEnterEdit = () => {
    resetDraftFromClient();
    setSuccessMessage(null);
    setMode('edit');
  };

  const handleCancelEdit = () => {
    if (isCreateMode) {
      onCancelCreate?.();
      return;
    }
    resetDraftFromClient();
    setMode('summary');
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedName = name.trim();
    const trimmedClientId = clientId.trim();
    const trimmedRedirectUri = redirectUri.trim();

    if (!trimmedName) {
      setError('Client name is required.');
      return;
    }
    if (!trimmedClientId) {
      setError('OAuth client_id is required.');
      return;
    }
    const redirectParsed = httpUrlSchema.safeParse(trimmedRedirectUri);
    if (!redirectParsed.success) {
      setError('Redirect URI must be a valid http:// or https:// URL.');
      return;
    }

    const hasPendingSecret = newSecret.length > 0;
    if (hasPendingSecret && !keychainAvailable && !allowPlaintextOptIn) {
      setError(
        'OS keyring is unavailable. You must check the explicit plaintext storage opt-in box before saving a client_secret.',
      );
      return;
    }

    setSaving(true);
    setError(null);
    setSuccessMessage(null);
    try {
      if (isCreateMode) {
        const created = await api.createClient({
          serverId: server.id,
          name: trimmedName,
          clientId: trimmedClientId,
          tokenAuthMethod,
          redirectUri: redirectParsed.data,
          defaultScopes: defaultScopes.trim(),
          ...(hasPendingSecret ? { clientSecret: newSecret } : {}),
          allowPlaintextSecret:
            hasPendingSecret && !keychainAvailable ? allowPlaintextOptIn : false,
        });
        onCreated(created);
        return;
      }

      const updated = await api.updateClient(client.id, {
        name: trimmedName,
        clientId: trimmedClientId,
        tokenAuthMethod,
        redirectUri: redirectParsed.data,
        defaultScopes: defaultScopes.trim(),
        ...(hasPendingSecret
          ? {
              clientSecret: newSecret,
              allowPlaintextSecret: !keychainAvailable ? allowPlaintextOptIn : false,
            }
          : {}),
      });
      setNewSecret('');
      setShowNewSecret(false);
      setAllowPlaintextOptIn(false);
      setRevealedSecret(null);
      onUpdated(updated);
      setMode('summary');
      setSuccessMessage(
        hasPendingSecret ? 'Client configuration and secret saved.' : 'Client configuration saved.',
      );
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleRevealSecret = async () => {
    if (!client) {
      return;
    }
    setRevealingSecret(true);
    setError(null);
    try {
      const result = await api.revealClientSecret(client.id);
      setRevealedSecret(result.clientSecret);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setRevealingSecret(false);
    }
  };

  const handleClearSecret = async () => {
    if (!client) {
      return;
    }
    setClearingSecret(true);
    setError(null);
    setSuccessMessage(null);
    try {
      const updated = await api.updateClient(client.id, { clientSecret: null });
      setRevealedSecret(null);
      setNewSecret('');
      onUpdated(updated);
      setSuccessMessage('Stored client secret cleared.');
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setClearingSecret(false);
    }
  };

  const handleDelete = async () => {
    if (!client) {
      return;
    }
    setDeleting(true);
    setError(null);
    try {
      await api.deleteClient(client.id);
      setConfirmDeleteOpen(false);
      onDeleted(client.id);
    } catch (err) {
      setError(getErrorMessage(err));
      setConfirmDeleteOpen(false);
    } finally {
      setDeleting(false);
    }
  };

  const isEditing = isCreateMode || mode === 'edit';
  const serverBreadcrumb = [{ label: server.name, onClick: onSelectServer }];

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {isEditing ? (
        <PageHeader
          icon={<AppWindow className="h-4 w-4 text-sky-400" aria-hidden="true" />}
          breadcrumbs={serverBreadcrumb}
          title={isCreateMode ? 'New OAuth Client' : client.name}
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
                <span>{saving ? 'Saving…' : isCreateMode ? 'Create Client' : 'Save Changes'}</span>
              </button>
            </>
          }
        />
      ) : (
        <PageHeader
          icon={<AppWindow className="h-4 w-4 text-sky-400" aria-hidden="true" />}
          breadcrumbs={serverBreadcrumb}
          title={client.name}
          badges={<StatusBadge variant={client.clientSecretStorage} />}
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
                label="Client actions"
                items={[
                  {
                    id: 'delete-client',
                    label: 'Delete Client',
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
            <NoticeBanner tone="danger" title="Client error">
              {error}
            </NoticeBanner>
          ) : null}

          {successMessage ? <NoticeBanner tone="success">{successMessage}</NoticeBanner> : null}

          {isEditing ? (
            <form id={formId} onSubmit={(e) => void handleSubmit(e)} className="space-y-6">
              <section className="space-y-5 rounded-xl border border-slate-800 bg-slate-900/60 p-5">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor={nameInputId}
                      className="block text-xs font-medium text-slate-300"
                    >
                      Display name
                    </label>
                    <input
                      id={nameInputId}
                      type="text"
                      required
                      value={name}
                      placeholder="e.g. SPA PKCE Client or Confidential Backend"
                      onChange={(e) => {
                        setName(e.target.value);
                        setSuccessMessage(null);
                      }}
                      className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor={clientIdInputId}
                      className="block text-xs font-medium text-slate-300"
                    >
                      Client ID (<code>client_id</code>)
                    </label>
                    <input
                      id={clientIdInputId}
                      type="text"
                      required
                      value={clientId}
                      placeholder="demo-client"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      onChange={(e) => {
                        setClientId(e.target.value);
                        setSuccessMessage(null);
                      }}
                      className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
                    />
                  </div>
                </div>

                <fieldset className="space-y-2">
                  <legend className="text-xs font-medium text-slate-300">
                    Token Endpoint Auth Method
                  </legend>
                  <div className="grid gap-2.5 sm:grid-cols-3">
                    {TOKEN_AUTH_METHODS.map((option) => {
                      const selected = tokenAuthMethod === option.value;
                      return (
                        <label
                          key={option.value}
                          className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 transition ${
                            selected
                              ? 'border-sky-500/60 bg-sky-500/10 text-slate-100'
                              : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700'
                          }`}
                        >
                          <input
                            type="radio"
                            name="tokenAuthMethod"
                            value={option.value}
                            checked={selected}
                            onChange={() => {
                              setTokenAuthMethod(option.value);
                              setSuccessMessage(null);
                            }}
                            className="mt-0.5 accent-sky-500"
                          />
                          <div className="min-w-0">
                            <div className="font-mono text-xs font-semibold">{option.label}</div>
                            <p className="mt-0.5 text-[11px] leading-snug text-slate-400">
                              {option.description}
                            </p>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor={redirectInputId}
                      className="block text-xs font-medium text-slate-300"
                    >
                      Loopback Redirect URI
                    </label>
                    <input
                      id={redirectInputId}
                      type="url"
                      required
                      value={redirectUri}
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      onChange={(e) => {
                        setRedirectUri(e.target.value);
                        setSuccessMessage(null);
                      }}
                      className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
                    />
                    <p className="mt-1 text-[11px] text-slate-400">
                      Must use <code className="text-slate-300">http://</code> on{' '}
                      <code className="text-slate-300">127.0.0.1</code>,{' '}
                      <code className="text-slate-300">localhost</code>, or{' '}
                      <code className="text-slate-300">[::1]</code> for local callback capture.
                    </p>
                  </div>

                  <div>
                    <label
                      htmlFor={scopesInputId}
                      className="block text-xs font-medium text-slate-300"
                    >
                      Default Scopes
                    </label>
                    <input
                      id={scopesInputId}
                      type="text"
                      value={defaultScopes}
                      placeholder="openid profile email offline_access"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      onChange={(e) => {
                        setDefaultScopes(e.target.value);
                        setSuccessMessage(null);
                      }}
                      className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
                    />
                  </div>
                </div>

                <section
                  aria-labelledby="client-secret-heading"
                  className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/70 p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <KeyRound className="h-4 w-4 text-sky-400" aria-hidden="true" />
                      <h2
                        id="client-secret-heading"
                        className="text-xs font-semibold text-slate-200"
                      >
                        Client Secret Management
                      </h2>
                      {!isCreateMode ? <StatusBadge variant={client.clientSecretStorage} /> : null}
                    </div>

                    {!isCreateMode && client.hasClientSecret ? (
                      <div className="flex items-center gap-2">
                        {revealedSecret === null ? (
                          <button
                            type="button"
                            disabled={revealingSecret}
                            onClick={() => void handleRevealSecret()}
                            className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-sky-400 disabled:opacity-50"
                          >
                            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{revealingSecret ? 'Revealing…' : 'Reveal Secret'}</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setRevealedSecret(null)}
                            className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-sky-400"
                          >
                            <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Hide Secret</span>
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={clearingSecret}
                          onClick={() => void handleClearSecret()}
                          className="inline-flex items-center gap-1.5 rounded border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20 focus-visible:outline-2 focus-visible:outline-sky-400 disabled:opacity-50"
                        >
                          <span>{clearingSecret ? 'Clearing…' : 'Clear Secret'}</span>
                        </button>
                      </div>
                    ) : null}
                  </div>

                  {!isCreateMode && client.hasClientSecret && revealedSecret !== null ? (
                    <div className="flex items-center justify-between gap-2 rounded-md border border-slate-700 bg-slate-900 px-3 py-2">
                      <code className="min-w-0 flex-1 overflow-x-auto font-mono text-xs text-emerald-300">
                        {revealedSecret}
                      </code>
                      <CopyButton text={revealedSecret} label="Copy Secret" />
                    </div>
                  ) : null}

                  <div>
                    <label
                      htmlFor={secretInputId}
                      className="block text-xs font-medium text-slate-300"
                    >
                      {!isCreateMode && client.hasClientSecret
                        ? 'Replace stored client_secret'
                        : 'Set client_secret (optional)'}
                    </label>
                    <div className="mt-1.5 flex items-center gap-2">
                      <input
                        id={secretInputId}
                        type={showNewSecret ? 'text' : 'password'}
                        value={newSecret}
                        autoComplete="new-password"
                        placeholder={
                          !isCreateMode && client.hasClientSecret
                            ? 'Enter a new secret to rotate the stored value'
                            : 'Enter client_secret (stored in OS keychain when available)'
                        }
                        onChange={(e) => {
                          setNewSecret(e.target.value);
                          setSuccessMessage(null);
                        }}
                        className="w-full rounded-md border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
                      />
                      <button
                        type="button"
                        aria-pressed={showNewSecret}
                        aria-label={showNewSecret ? 'Hide entered secret' : 'Show entered secret'}
                        onClick={() => setShowNewSecret((prev) => !prev)}
                        className="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-2 text-slate-300 hover:border-slate-500 hover:text-white focus-visible:outline-2 focus-visible:outline-sky-400"
                      >
                        {showNewSecret ? (
                          <EyeOff className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <Eye className="h-4 w-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>

                  {!keychainAvailable && newSecret.length > 0 ? (
                    <div className="space-y-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3">
                      <div className="flex items-start gap-2 text-xs text-amber-200">
                        <ShieldAlert
                          className="mt-0.5 h-4 w-4 shrink-0 text-amber-400"
                          aria-hidden="true"
                        />
                        <div>
                          <p className="font-semibold">
                            OS Keyring Unavailable — Plaintext Fallback
                          </p>
                          <p className="mt-0.5 text-amber-200/90">
                            {keychainStatus?.warningMessage ??
                              'Electron safeStorage encryption is unavailable on this system. Saving a secret will write it in plaintext inside the local workspace JSON file.'}
                          </p>
                        </div>
                      </div>
                      <label
                        htmlFor={plaintextOptInId}
                        className="flex cursor-pointer items-center gap-2 text-xs text-amber-100"
                      >
                        <input
                          id={plaintextOptInId}
                          type="checkbox"
                          checked={allowPlaintextOptIn}
                          onChange={(e) => setAllowPlaintextOptIn(e.target.checked)}
                          className="h-4 w-4 shrink-0 rounded border-amber-500/50 bg-slate-900 accent-amber-500"
                        />
                        <span>
                          I understand OS keyring encryption is unavailable and explicitly opt in to
                          storing this client_secret in plaintext locally.
                        </span>
                      </label>
                    </div>
                  ) : null}
                </section>
              </section>

              <div className="font-mono text-xs text-slate-500">
                {isCreateMode ? 'Unsaved client draft' : `Client record ID: ${client.id}`}
              </div>
            </form>
          ) : (
            <>
              {/* Client Overview Card */}
              <section
                aria-label="Client overview"
                className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/50 p-5"
              >
                <dl className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <dt className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                      Client ID
                    </dt>
                    <dd className="mt-1.5 flex items-center gap-2">
                      <span className="min-w-0 truncate font-mono text-xs text-slate-100">
                        {client.clientId}
                      </span>
                      <CopyButton text={client.clientId} label="Copy" ariaLabel="Copy client_id" />
                    </dd>
                  </div>

                  <div>
                    <dt className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                      Token Endpoint Auth Method
                    </dt>
                    <dd className="mt-1.5 font-mono text-xs text-slate-200">
                      {client.tokenAuthMethod}
                    </dd>
                  </div>

                  <div>
                    <dt className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                      Loopback Redirect URI
                    </dt>
                    <dd className="mt-1.5 flex items-center gap-2">
                      <span className="min-w-0 truncate font-mono text-xs text-slate-200">
                        {client.redirectUri}
                      </span>
                      <CopyButton
                        text={client.redirectUri}
                        label="Copy"
                        ariaLabel="Copy redirect URI"
                      />
                    </dd>
                  </div>

                  <div>
                    <dt className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                      Default Scopes
                    </dt>
                    <dd className="mt-1.5 font-mono text-xs text-slate-200">
                      {client.defaultScopes || <span className="text-slate-500">None</span>}
                    </dd>
                  </div>
                </dl>

                <div className="space-y-2.5 border-t border-slate-800 pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <KeyRound className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                      <span className="text-xs font-medium text-slate-300">Client Secret</span>
                      <StatusBadge variant={client.clientSecretStorage} />
                    </div>

                    {client.hasClientSecret ? (
                      revealedSecret === null ? (
                        <button
                          type="button"
                          disabled={revealingSecret}
                          onClick={() => void handleRevealSecret()}
                          className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-sky-400 disabled:opacity-50"
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{revealingSecret ? 'Revealing…' : 'Reveal Secret'}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setRevealedSecret(null)}
                          className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-sky-400"
                        >
                          <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Hide Secret</span>
                        </button>
                      )
                    ) : null}
                  </div>

                  {client.hasClientSecret && revealedSecret !== null ? (
                    <div className="flex items-center justify-between gap-2 rounded-md border border-slate-700 bg-slate-950 px-3 py-2">
                      <code className="min-w-0 flex-1 overflow-x-auto font-mono text-xs text-emerald-300">
                        {revealedSecret}
                      </code>
                      <CopyButton text={revealedSecret} label="Copy Secret" />
                    </div>
                  ) : null}
                </div>
              </section>

              {/* Child Experiments List */}
              <section aria-labelledby="client-experiments-heading" className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h2
                      id="client-experiments-heading"
                      className="text-xs font-semibold uppercase tracking-wider text-slate-300"
                    >
                      Experiments
                    </h2>
                    <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
                      {experiments.length}
                    </span>
                  </div>

                  {onStartCreateExperiment ? (
                    <button
                      type="button"
                      onClick={onStartCreateExperiment}
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 transition hover:border-slate-500 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
                    >
                      <Plus className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                      <span>New Experiment</span>
                    </button>
                  ) : null}
                </div>

                {experiments.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/30 px-6 py-8 text-center">
                    <p className="text-sm font-medium text-slate-200">No experiments yet</p>
                    <p className="mt-1 text-xs text-slate-400">
                      Create an experiment to compose and run OIDC flows with this client.
                    </p>
                    {onStartCreateExperiment ? (
                      <button
                        type="button"
                        onClick={onStartCreateExperiment}
                        className="mt-4 inline-flex items-center gap-1.5 rounded-md border border-sky-500 bg-sky-600 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-sky-500 focus-visible:outline-2 focus-visible:outline-sky-400"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>New Experiment</span>
                      </button>
                    ) : null}
                  </div>
                ) : (
                  <ul className="grid gap-2.5 sm:grid-cols-2">
                    {experiments.map((experiment) => (
                      <li key={experiment.id}>
                        <button
                          type="button"
                          onClick={() => onSelectExperiment?.(experiment.id)}
                          className="group flex w-full items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/55 px-4 py-3 text-left transition hover:border-slate-700 hover:bg-slate-900 focus-visible:outline-2 focus-visible:outline-sky-400"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <FlaskConical
                                className="h-4 w-4 shrink-0 text-sky-400"
                                aria-hidden="true"
                              />
                              <span className="truncate text-sm font-medium text-slate-100">
                                {experiment.name}
                              </span>
                            </div>
                            {experiment.description ? (
                              <p className="mt-1 truncate text-xs text-slate-400">
                                {experiment.description}
                              </p>
                            ) : null}
                            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-slate-400">
                              <span>
                                {experiment.steps.length}{' '}
                                {experiment.steps.length === 1 ? 'step' : 'steps'}
                              </span>
                              <span aria-hidden="true" className="text-slate-600">
                                ·
                              </span>
                              <span>
                                {experiment.defaultExecutionMode === 'step_by_step'
                                  ? 'Step-by-step'
                                  : 'Auto'}
                              </span>
                            </div>
                          </div>
                          <ChevronRight
                            className="h-4 w-4 shrink-0 text-slate-500 transition group-hover:translate-x-0.5 group-hover:text-slate-300"
                            aria-hidden="true"
                          />
                        </button>
                      </li>
                    ))}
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
          title="Delete client?"
          description={
            <>
              Deleting <strong className="text-slate-100">{client.name}</strong> will cascade-delete{' '}
              <strong className="text-slate-100">
                {resolvedExperimentCount}{' '}
                {resolvedExperimentCount === 1 ? 'experiment' : 'experiments'}
              </strong>
              , all recorded runs, and any stored secret for this client.
            </>
          }
          confirmLabel="Delete Client"
          busy={deleting}
          onConfirm={handleDelete}
          onCancel={() => setConfirmDeleteOpen(false)}
        />
      ) : null}
    </div>
  );
}
