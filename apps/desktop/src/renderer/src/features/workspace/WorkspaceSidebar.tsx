import type { ClientDTO, Experiment, KeychainStatus, Server } from '@oidc-playground/shared';
import {
  AlertTriangle,
  AppWindow,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  FlaskConical,
  FolderTree,
  Globe,
  KeyRound,
  KeySquare,
  Plus,
  Search,
  Server as ServerIcon,
  Settings,
  X,
} from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { buildServerClientTree } from './tree-utils.js';

export type ActiveWorkspaceView =
  | 'server'
  | 'client'
  | 'experiment'
  | 'jwt_scratchpad'
  | 'settings';

export interface WorkspaceSidebarProps {
  servers: Server[];
  clients: ClientDTO[];
  experiments: Experiment[];
  keychainStatus: KeychainStatus | null;
  activeView: ActiveWorkspaceView;
  selectedServerId: string | null;
  selectedClientId: string | null;
  selectedExperimentId: string | null;
  isCreatingServer: boolean;
  creatingClientForServerId: string | null;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  onOpenServerSelector: () => void;
  onSelectServer: (serverId: string) => void;
  onSelectClient: (serverId: string, clientId: string) => void;
  onSelectExperiment: (serverId: string, clientId: string, experimentId: string) => void;
  onStartCreateServer: () => void;
  onStartCreateClient: (serverId: string) => void;
  onStartCreateExperiment: (serverId: string, clientId: string) => void;
  onSelectView: (view: 'jwt_scratchpad' | 'settings') => void;
}

export function WorkspaceSidebar({
  servers,
  clients,
  experiments,
  keychainStatus,
  activeView,
  selectedServerId,
  selectedClientId,
  selectedExperimentId,
  isCreatingServer,
  creatingClientForServerId,
  collapsed = false,
  onToggleCollapsed,
  onOpenServerSelector,
  onSelectServer,
  onSelectClient,
  onSelectExperiment,
  onStartCreateServer,
  onStartCreateClient,
  onStartCreateExperiment,
  onSelectView,
}: WorkspaceSidebarProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);
  const [flyoutOpen, setFlyoutOpen] = useState(false);
  const [collapsedClients, setCollapsedClients] = useState<Record<string, boolean>>({});

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const flyoutSearchRef = useRef<HTMLInputElement | null>(null);
  const flyoutContainerRef = useRef<HTMLDivElement | null>(null);

  const searchId = useId();
  const flyoutSearchId = useId();

  const activeServer = useMemo(
    () => servers.find((server) => server.id === selectedServerId) ?? null,
    [servers, selectedServerId],
  );

  const activeServerClients = useMemo(
    () => (activeServer ? clients.filter((c) => c.serverId === activeServer.id) : []),
    [activeServer, clients],
  );

  const isSearching = searchQuery.trim().length > 0;
  const clientTree = useMemo(
    () =>
      activeServer ? buildServerClientTree(activeServer.id, clients, experiments, searchQuery) : [],
    [activeServer, clients, experiments, searchQuery],
  );

  useEffect(() => {
    if (!collapsed) {
      setFlyoutOpen(false);
    }
  }, [collapsed]);

  useEffect(() => {
    if (filterOpen) {
      searchInputRef.current?.focus();
    }
  }, [filterOpen]);

  useEffect(() => {
    if (!flyoutOpen) {
      return;
    }
    flyoutSearchRef.current?.focus();

    const handlePointerDown = (event: MouseEvent) => {
      if (
        flyoutContainerRef.current &&
        event.target instanceof Node &&
        !flyoutContainerRef.current.contains(event.target)
      ) {
        setFlyoutOpen(false);
      }
    };

    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setFlyoutOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [flyoutOpen]);

  const toggleClientExpanded = (clientId: string) => {
    setCollapsedClients((prev) => ({ ...prev, [clientId]: !prev[clientId] }));
  };

  const handleToggleFilter = () => {
    setFilterOpen((prev) => {
      if (prev) {
        setSearchQuery('');
      }
      return !prev;
    });
  };

  const isServerOverviewSelected =
    activeView === 'server' && !isCreatingServer && activeServer !== null;
  const isClientsOrExperimentsActive = activeView === 'client' || activeView === 'experiment';

  const renderClientTreeList = (onItemChosen?: () => void) => {
    if (!activeServer) {
      return null;
    }

    if (clientTree.length === 0) {
      return (
        <div className="mx-1 mt-1 rounded-lg border border-dashed border-slate-800 bg-slate-900/40 p-3 text-center text-xs text-slate-400">
          {activeServerClients.length === 0
            ? 'No OAuth clients yet.'
            : 'No clients or experiments match your filter.'}
        </div>
      );
    }

    return (
      <ul className="space-y-1">
        {clientTree.map(({ client, experiments: clientExperiments }) => {
          const clientExpanded = isSearching || !collapsedClients[client.id];
          const isClientSelected =
            activeView === 'client' &&
            creatingClientForServerId === null &&
            selectedClientId === client.id;

          return (
            <li key={client.id}>
              <div
                className={`group flex items-center gap-0.5 rounded-md px-1 py-1 text-xs transition ${
                  isClientSelected
                    ? 'bg-sky-500/15 text-sky-200 ring-1 ring-sky-500/40'
                    : 'text-slate-300 hover:bg-slate-900'
                }`}
              >
                <button
                  type="button"
                  aria-expanded={clientExpanded}
                  aria-label={`${clientExpanded ? 'Collapse' : 'Expand'} client ${client.name}`}
                  onClick={() => toggleClientExpanded(client.id)}
                  className="flex h-5 w-4 shrink-0 items-center justify-center rounded text-slate-500 hover:bg-slate-800 hover:text-slate-200 focus-visible:outline-2 focus-visible:outline-sky-400"
                >
                  {clientExpanded ? (
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onSelectClient(activeServer.id, client.id);
                    onItemChosen?.();
                  }}
                  className="flex min-w-0 flex-1 items-center gap-1.5 rounded px-0.5 py-0.5 text-left focus-visible:outline-2 focus-visible:outline-sky-400"
                >
                  <AppWindow
                    className={`h-3.5 w-3.5 shrink-0 ${
                      isClientSelected ? 'text-sky-400' : 'text-slate-400'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="truncate font-medium">{client.name}</span>
                </button>

                <button
                  type="button"
                  aria-label={`New experiment for ${client.name}`}
                  title={`New experiment for ${client.name}`}
                  onClick={() => {
                    setCollapsedClients((prev) => ({
                      ...prev,
                      [client.id]: false,
                    }));
                    onStartCreateExperiment(activeServer.id, client.id);
                    onItemChosen?.();
                  }}
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-slate-400 transition hover:bg-slate-800 hover:text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              {clientExpanded ? (
                <ul className="mt-0.5 ml-3 space-y-0.5 border-l border-slate-800/80 pl-4">
                  {clientExperiments.length === 0 ? (
                    <li>
                      <button
                        type="button"
                        onClick={() => {
                          onStartCreateExperiment(activeServer.id, client.id);
                          onItemChosen?.();
                        }}
                        className="flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-[11px] text-slate-500 transition hover:bg-slate-900 hover:text-sky-300 focus-visible:outline-2 focus-visible:outline-sky-400"
                      >
                        <Plus className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>New Experiment</span>
                      </button>
                    </li>
                  ) : (
                    clientExperiments.map((experiment) => {
                      const isExpSelected =
                        activeView === 'experiment' && selectedExperimentId === experiment.id;

                      return (
                        <li key={experiment.id}>
                          <button
                            type="button"
                            onClick={() => {
                              onSelectExperiment(activeServer.id, client.id, experiment.id);
                              onItemChosen?.();
                            }}
                            className={`flex w-full min-w-0 items-center gap-1.5 rounded-md px-2 py-1 text-left text-xs transition focus-visible:outline-2 focus-visible:outline-sky-400 ${
                              isExpSelected
                                ? 'bg-sky-500/15 font-medium text-sky-200 ring-1 ring-sky-500/40'
                                : 'text-slate-400 hover:bg-slate-900 hover:text-slate-200'
                            }`}
                          >
                            <FlaskConical
                              className={`h-3.5 w-3.5 shrink-0 ${
                                isExpSelected ? 'text-sky-400' : 'text-slate-500'
                              }`}
                              aria-hidden="true"
                            />
                            <span className="truncate">{experiment.name}</span>
                          </button>
                        </li>
                      );
                    })
                  )}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ul>
    );
  };

  const renderBorderCollapseToggle = (isCollapsedState: boolean) => (
    <button
      type="button"
      aria-label={isCollapsedState ? 'Expand sidebar' : 'Collapse sidebar'}
      aria-expanded={!isCollapsedState}
      title={isCollapsedState ? 'Expand sidebar' : 'Collapse sidebar'}
      onClick={onToggleCollapsed}
      className="absolute top-1/2 -right-3 z-30 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full border border-slate-700 bg-slate-900 text-slate-300 opacity-0 shadow-lg transition hover:border-sky-500/60 hover:bg-slate-800 hover:text-sky-300 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-sky-400 group-hover/sidebar:opacity-100"
    >
      {isCollapsedState ? (
        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
      ) : (
        <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
      )}
    </button>
  );

  if (collapsed) {
    return (
      <aside
        aria-label="Workspace explorer"
        data-collapsed="true"
        className="group/sidebar relative flex h-full w-12 shrink-0 flex-col items-center border-r border-slate-800 bg-slate-950 text-slate-200"
      >
        {renderBorderCollapseToggle(true)}

        <div className="flex h-14 w-full shrink-0 items-center justify-center border-b border-slate-800">
          <button
            type="button"
            aria-label={activeServer ? `Switch server (${activeServer.name})` : 'Select server'}
            title={activeServer ? `Switch server: ${activeServer.name}` : 'Select server'}
            onClick={() => {
              setFlyoutOpen(false);
              onOpenServerSelector();
            }}
            className="flex h-8 w-8 items-center justify-center rounded-md border border-sky-500/30 bg-sky-500/15 text-sky-400 transition hover:bg-sky-500/25 focus-visible:outline-2 focus-visible:outline-sky-400"
          >
            <ServerIcon className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <nav
          aria-label="Collapsed workspace navigation"
          className="flex flex-1 flex-col items-center gap-1.5 py-3"
        >
          <button
            type="button"
            disabled={!activeServer}
            aria-label="Server Overview"
            title={activeServer ? `Server Overview (${activeServer.name})` : 'No server selected'}
            onClick={() => {
              if (activeServer) {
                setFlyoutOpen(false);
                onSelectServer(activeServer.id);
              }
            }}
            className={`flex h-8 w-8 items-center justify-center rounded-md transition focus-visible:outline-2 focus-visible:outline-sky-400 disabled:cursor-not-allowed disabled:opacity-40 ${
              isServerOverviewSelected
                ? 'bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/40'
                : 'text-slate-400 hover:bg-slate-900 hover:text-slate-100'
            }`}
          >
            <Globe className="h-4 w-4" aria-hidden="true" />
          </button>

          <div ref={flyoutContainerRef} className="relative">
            <button
              type="button"
              disabled={!activeServer}
              aria-label="Browse clients and experiments"
              aria-expanded={flyoutOpen}
              title={activeServer ? 'Clients & Experiments' : 'No server selected'}
              onClick={() => setFlyoutOpen((prev) => !prev)}
              className={`flex h-8 w-8 items-center justify-center rounded-md transition focus-visible:outline-2 focus-visible:outline-sky-400 disabled:cursor-not-allowed disabled:opacity-40 ${
                flyoutOpen || isClientsOrExperimentsActive
                  ? 'bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/40'
                  : 'text-slate-400 hover:bg-slate-900 hover:text-slate-100'
              }`}
            >
              <FolderTree className="h-4 w-4" aria-hidden="true" />
            </button>

            {flyoutOpen && activeServer ? (
              <section
                aria-label={`Clients and experiments for ${activeServer.name}`}
                className="absolute top-0 left-full z-40 ml-2 flex max-h-[calc(100vh-8rem)] w-72 flex-col rounded-xl border border-slate-700 bg-slate-950 shadow-2xl"
              >
                <div className="flex items-center justify-between gap-2 border-b border-slate-800 px-3 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-slate-100">
                      {activeServer.name}
                    </p>
                    <p className="font-mono text-[10px] text-slate-400">
                      {activeServerClients.length}{' '}
                      {activeServerClients.length === 1 ? 'client' : 'clients'}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      aria-label="New Client"
                      title="New Client"
                      onClick={() => {
                        setFlyoutOpen(false);
                        onStartCreateClient(activeServer.id);
                      }}
                      className="flex h-6 w-6 items-center justify-center rounded text-slate-400 transition hover:bg-slate-800 hover:text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400"
                    >
                      <Plus className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label="Close clients flyout"
                      onClick={() => setFlyoutOpen(false)}
                      className="flex h-6 w-6 items-center justify-center rounded text-slate-400 transition hover:bg-slate-800 hover:text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <div className="border-b border-slate-800/80 px-2.5 py-2">
                  <label htmlFor={flyoutSearchId} className="visually-hidden">
                    Filter clients and experiments
                  </label>
                  <div className="relative flex items-center">
                    <Search
                      className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-500"
                      aria-hidden="true"
                    />
                    <input
                      ref={flyoutSearchRef}
                      id={flyoutSearchId}
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Filter clients & experiments…"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      className="w-full rounded-md border border-slate-800 bg-slate-900 py-1.5 pr-7 pl-8 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
                    />
                    {searchQuery.length > 0 ? (
                      <button
                        type="button"
                        aria-label="Clear filter"
                        onClick={() => setSearchQuery('')}
                        className="absolute right-1.5 rounded p-0.5 text-slate-400 hover:text-slate-200 focus-visible:outline-2 focus-visible:outline-sky-400"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto p-2">
                  {renderClientTreeList(() => setFlyoutOpen(false))}
                </div>
              </section>
            ) : null}
          </div>

          <div className="my-1 h-px w-6 bg-slate-800" aria-hidden="true" />

          <button
            type="button"
            aria-label="JWT Scratchpad"
            title="JWT Scratchpad"
            aria-current={activeView === 'jwt_scratchpad' ? 'page' : undefined}
            onClick={() => {
              setFlyoutOpen(false);
              onSelectView('jwt_scratchpad');
            }}
            className={`flex h-8 w-8 items-center justify-center rounded-md transition focus-visible:outline-2 focus-visible:outline-sky-400 ${
              activeView === 'jwt_scratchpad'
                ? 'bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/40'
                : 'text-slate-400 hover:bg-slate-900 hover:text-slate-100'
            }`}
          >
            <KeySquare className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            aria-label="Settings / Export-Import"
            title="Settings / Export-Import"
            aria-current={activeView === 'settings' ? 'page' : undefined}
            onClick={() => {
              setFlyoutOpen(false);
              onSelectView('settings');
            }}
            className={`flex h-8 w-8 items-center justify-center rounded-md transition focus-visible:outline-2 focus-visible:outline-sky-400 ${
              activeView === 'settings'
                ? 'bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/40'
                : 'text-slate-400 hover:bg-slate-900 hover:text-slate-100'
            }`}
          >
            <Settings className="h-4 w-4" aria-hidden="true" />
          </button>
        </nav>

        <div className="flex w-full shrink-0 justify-center border-t border-slate-800 py-2.5">
          <button
            type="button"
            onClick={() => {
              setFlyoutOpen(false);
              onSelectView('settings');
            }}
            aria-label={
              keychainStatus === null
                ? 'Checking OS keyring status'
                : keychainStatus.available
                  ? 'OS Keyring Active'
                  : 'Keyring Unavailable'
            }
            title={
              keychainStatus === null
                ? 'Checking keyring…'
                : keychainStatus.available
                  ? `OS Keyring Active${keychainStatus.backend ? ` (${keychainStatus.backend})` : ''}`
                  : 'Keyring Unavailable'
            }
            className={`flex h-8 w-8 items-center justify-center rounded-md border transition focus-visible:outline-2 focus-visible:outline-sky-400 ${
              keychainStatus === null
                ? 'border-slate-800 bg-slate-900 text-slate-400'
                : keychainStatus.available
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/15'
                  : 'border-amber-500/35 bg-amber-500/10 text-amber-300 hover:bg-amber-500/15'
            }`}
          >
            {keychainStatus?.available ? (
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
      </aside>
    );
  }

  return (
    <aside
      aria-label="Workspace explorer"
      data-collapsed="false"
      className="group/sidebar relative flex h-full w-72 shrink-0 flex-col border-r border-slate-800 bg-slate-950 text-slate-200"
    >
      {renderBorderCollapseToggle(false)}

      {/* Top Bar: Full-width Active Server Switcher */}
      <div className="flex h-14 shrink-0 items-center border-b border-slate-800 px-2.5">
        <button
          type="button"
          aria-label="Switch active server"
          onClick={onOpenServerSelector}
          className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition hover:bg-slate-900 focus-visible:outline-2 focus-visible:outline-sky-400"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-sky-500/30 bg-sky-500/15 text-sky-400">
              <ServerIcon className="h-3.5 w-3.5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-slate-100">
                {activeServer ? activeServer.name : 'No server selected'}
              </p>
              <p className="truncate font-mono text-[10px] text-slate-400">
                {activeServer
                  ? activeServer.issuerUrl
                  : servers.length === 0
                    ? 'Add a server'
                    : 'Select a server'}
              </p>
            </div>
          </div>
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
        </button>
      </div>

      {/* Unified Active Server Navigation */}
      {activeServer ? (
        <div className="flex-1 overflow-y-auto px-2 py-2.5">
          <button
            type="button"
            onClick={() => onSelectServer(activeServer.id)}
            className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium transition focus-visible:outline-2 focus-visible:outline-sky-400 ${
              isServerOverviewSelected
                ? 'bg-sky-500/15 text-sky-200 ring-1 ring-sky-500/40'
                : 'text-slate-300 hover:bg-slate-900 hover:text-slate-100'
            }`}
          >
            <Globe
              className={`h-3.5 w-3.5 shrink-0 ${
                isServerOverviewSelected ? 'text-sky-400' : 'text-slate-400'
              }`}
              aria-hidden="true"
            />
            <span>Overview</span>
          </button>

          <div className="mt-4">
            <div className="mb-1.5 flex items-center justify-between gap-1 px-2">
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Clients
                </span>
                <span className="font-mono text-[10px] text-slate-600 tabular-nums">
                  {activeServerClients.length}
                </span>
              </div>

              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  aria-label="Filter clients and experiments"
                  aria-pressed={filterOpen || isSearching}
                  title="Filter clients & experiments"
                  onClick={handleToggleFilter}
                  className={`flex h-6 w-6 items-center justify-center rounded transition focus-visible:outline-2 focus-visible:outline-sky-400 ${
                    filterOpen || isSearching
                      ? 'bg-sky-500/15 text-sky-300'
                      : 'text-slate-400 hover:bg-slate-800 hover:text-slate-100'
                  }`}
                >
                  <Search className="h-3.5 w-3.5" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  aria-label="New Client"
                  title="New Client"
                  onClick={() => onStartCreateClient(activeServer.id)}
                  className={`flex h-6 w-6 items-center justify-center rounded transition focus-visible:outline-2 focus-visible:outline-sky-400 ${
                    creatingClientForServerId === activeServer.id
                      ? 'bg-sky-500/20 text-sky-200'
                      : 'text-slate-400 hover:bg-slate-800 hover:text-slate-100'
                  }`}
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            {filterOpen || isSearching ? (
              <div className="mb-2 px-1">
                <search>
                  <label htmlFor={searchId} className="visually-hidden">
                    Filter clients and experiments
                  </label>
                  <div className="relative flex items-center">
                    <Search
                      className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-500"
                      aria-hidden="true"
                    />
                    <input
                      ref={searchInputRef}
                      id={searchId}
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          setSearchQuery('');
                          setFilterOpen(false);
                        }
                      }}
                      placeholder="Filter clients & experiments…"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      className="w-full rounded-md border border-slate-800 bg-slate-900 py-1 pr-7 pl-8 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
                    />
                    <button
                      type="button"
                      aria-label="Close workspace filter"
                      onClick={() => {
                        setSearchQuery('');
                        setFilterOpen(false);
                      }}
                      className="absolute right-1.5 rounded p-0.5 text-slate-400 hover:text-slate-200 focus-visible:outline-2 focus-visible:outline-sky-400"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </search>
              </div>
            ) : null}

            {renderClientTreeList()}
          </div>
        </div>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center px-4 text-center">
          <p className="text-xs text-slate-400">
            {servers.length === 0
              ? 'No OIDC servers configured yet.'
              : 'Select a server to browse its clients and experiments.'}
          </p>
          <button
            type="button"
            onClick={servers.length === 0 ? onStartCreateServer : onOpenServerSelector}
            className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-sky-500 bg-sky-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-sky-500 focus-visible:outline-2 focus-visible:outline-sky-400"
          >
            {servers.length === 0 ? (
              <>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>New Server</span>
              </>
            ) : (
              <>
                <ServerIcon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Select Server</span>
              </>
            )}
          </button>
        </div>
      )}

      <nav
        aria-label="Workspace tools"
        className="space-y-1 border-t border-slate-800 bg-slate-950/90 p-2.5"
      >
        <button
          type="button"
          aria-current={activeView === 'jwt_scratchpad' ? 'page' : undefined}
          onClick={() => onSelectView('jwt_scratchpad')}
          className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium transition focus-visible:outline-2 focus-visible:outline-sky-400 ${
            activeView === 'jwt_scratchpad'
              ? 'bg-sky-500/15 text-sky-200 ring-1 ring-sky-500/40'
              : 'text-slate-300 hover:bg-slate-900 hover:text-slate-100'
          }`}
        >
          <KeySquare className="h-3.5 w-3.5 shrink-0 text-sky-400" aria-hidden="true" />
          <span>JWT Scratchpad</span>
        </button>

        <button
          type="button"
          aria-current={activeView === 'settings' ? 'page' : undefined}
          onClick={() => onSelectView('settings')}
          className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium transition focus-visible:outline-2 focus-visible:outline-sky-400 ${
            activeView === 'settings'
              ? 'bg-sky-500/15 text-sky-200 ring-1 ring-sky-500/40'
              : 'text-slate-300 hover:bg-slate-900 hover:text-slate-100'
          }`}
        >
          <Settings className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
          <span>Settings / Export-Import</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectView('settings')}
          className={`mt-1.5 flex w-full items-center justify-between rounded-md border px-2.5 py-1.5 text-[11px] font-medium transition focus-visible:outline-2 focus-visible:outline-sky-400 ${
            keychainStatus === null
              ? 'border-slate-800 bg-slate-900 text-slate-400'
              : keychainStatus.available
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/15'
                : 'border-amber-500/35 bg-amber-500/10 text-amber-300 hover:bg-amber-500/15'
          }`}
        >
          <span className="flex items-center gap-1.5">
            {keychainStatus?.available ? (
              <KeyRound className="h-3 w-3 shrink-0" aria-hidden="true" />
            ) : (
              <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
            )}
            <span>
              {keychainStatus === null
                ? 'Checking keyring…'
                : keychainStatus.available
                  ? 'OS Keyring Active'
                  : 'Keyring Unavailable'}
            </span>
          </span>
          {keychainStatus?.backend ? (
            <span className="truncate font-mono text-[10px] opacity-80">
              {keychainStatus.backend}
            </span>
          ) : null}
        </button>
      </nav>
    </aside>
  );
}
