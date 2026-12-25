import type { ClientDTO, Experiment, KeychainStatus, Server } from '@oidc-playground/shared';
import {
  AlertTriangle,
  AppWindow,
  ChevronDown,
  ChevronRight,
  FlaskConical,
  FolderTree,
  KeyRound,
  KeySquare,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Server as ServerIcon,
  Settings,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { buildWorkspaceTree } from './tree-utils.js';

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
  onSelectServer,
  onSelectClient,
  onSelectExperiment,
  onStartCreateServer,
  onStartCreateClient,
  onStartCreateExperiment,
  onSelectView,
}: WorkspaceSidebarProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [collapsedServers, setCollapsedServers] = useState<Record<string, boolean>>({});
  const [collapsedClients, setCollapsedClients] = useState<Record<string, boolean>>({});
  const searchId = useId();

  const isSearching = searchQuery.trim().length > 0;
  const tree = useMemo(
    () => buildWorkspaceTree(servers, clients, experiments, searchQuery),
    [servers, clients, experiments, searchQuery],
  );

  const toggleServerExpanded = (serverId: string) => {
    setCollapsedServers((prev) => ({ ...prev, [serverId]: !prev[serverId] }));
  };

  const toggleClientExpanded = (clientId: string) => {
    setCollapsedClients((prev) => ({ ...prev, [clientId]: !prev[clientId] }));
  };

  const isWorkspaceTreeActive =
    activeView === 'server' || activeView === 'client' || activeView === 'experiment';

  if (collapsed) {
    return (
      <aside
        aria-label="Workspace explorer"
        data-collapsed="true"
        className="flex h-full w-12 shrink-0 flex-col items-center border-r border-slate-800 bg-slate-950 text-slate-200"
      >
        <div className="flex h-14 w-full shrink-0 items-center justify-center border-b border-slate-800">
          <button
            type="button"
            aria-label="Expand sidebar"
            aria-expanded={false}
            title="Expand sidebar"
            onClick={onToggleCollapsed}
            className="flex h-8 w-8 items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-800 hover:text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400"
          >
            <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <nav
          aria-label="Collapsed workspace navigation"
          className="flex flex-1 flex-col items-center gap-1.5 py-3"
        >
          <button
            type="button"
            aria-label="Workspace tree"
            title="Expand workspace tree"
            onClick={onToggleCollapsed}
            className={`flex h-8 w-8 items-center justify-center rounded-md transition focus-visible:outline-2 focus-visible:outline-sky-400 ${
              isWorkspaceTreeActive
                ? 'bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/40'
                : 'text-slate-400 hover:bg-slate-900 hover:text-slate-100'
            }`}
          >
            <FolderTree className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            aria-label="New Server"
            title="New Server"
            onClick={onStartCreateServer}
            className={`flex h-8 w-8 items-center justify-center rounded-md transition focus-visible:outline-2 focus-visible:outline-sky-400 ${
              isCreatingServer
                ? 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-500/40'
                : 'text-slate-400 hover:bg-slate-900 hover:text-slate-100'
            }`}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
          </button>

          <div className="my-1.5 h-px w-6 bg-slate-800" aria-hidden="true" />

          <button
            type="button"
            aria-label="JWT Scratchpad"
            title="JWT Scratchpad"
            aria-current={activeView === 'jwt_scratchpad' ? 'page' : undefined}
            onClick={() => onSelectView('jwt_scratchpad')}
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
            onClick={() => onSelectView('settings')}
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
            onClick={() => onSelectView('settings')}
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
      className="flex h-full w-72 shrink-0 flex-col border-r border-slate-800 bg-slate-950 text-slate-200"
    >
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-slate-800 px-3.5">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-sky-500/30 bg-sky-500/15 text-sky-400">
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold tracking-tight text-slate-100">
              OIDC Playground
            </p>
            <p className="truncate text-[11px] text-slate-400">Protocol Workbench</p>
          </div>
        </div>

        <button
          type="button"
          aria-label="Collapse sidebar"
          aria-expanded={true}
          title="Collapse sidebar"
          onClick={onToggleCollapsed}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-800 hover:text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400"
        >
          <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="border-b border-slate-800/80 px-3 py-2.5">
        <search>
          <label htmlFor={searchId} className="visually-hidden">
            Filter servers, clients, and experiments
          </label>
          <div className="relative flex items-center">
            <Search
              className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-500"
              aria-hidden="true"
            />
            <input
              id={searchId}
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter workspace…"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              className="w-full rounded-md border border-slate-800 bg-slate-900 py-1.5 pr-7 pl-8 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
            />
            {searchQuery.length > 0 ? (
              <button
                type="button"
                aria-label="Clear workspace filter"
                onClick={() => setSearchQuery('')}
                className="absolute right-1.5 rounded p-0.5 text-slate-400 hover:text-slate-200 focus-visible:outline-2 focus-visible:outline-sky-400"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </search>
      </div>

      <div className="flex-1 overflow-y-auto px-2 py-2.5">
        <div className="mb-2 flex items-center justify-between gap-2 px-2">
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Workspace
            </span>
            <span className="font-mono text-[10px] text-slate-600 tabular-nums">
              {servers.length}S · {clients.length}C · {experiments.length}E
            </span>
          </div>

          <button
            type="button"
            onClick={onStartCreateServer}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 ${
              isCreatingServer
                ? 'border-sky-500 bg-sky-500/20 text-sky-200'
                : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-slate-500 hover:bg-slate-800'
            }`}
          >
            <Plus className="h-3 w-3" aria-hidden="true" />
            <span>New Server</span>
          </button>
        </div>

        {tree.length === 0 ? (
          <div className="mx-1 mt-2 rounded-lg border border-dashed border-slate-800 bg-slate-900/40 p-3 text-center text-xs text-slate-400">
            {servers.length === 0
              ? 'No OIDC servers configured yet.'
              : 'No workspace items match your filter.'}
          </div>
        ) : (
          <ul className="space-y-1">
            {tree.map(({ server, clients: clientNodes }) => {
              const serverExpanded = isSearching || !collapsedServers[server.id];
              const isServerSelected =
                activeView === 'server' && !isCreatingServer && selectedServerId === server.id;

              return (
                <li key={server.id}>
                  <div
                    className={`group flex items-center gap-1 rounded-md px-1 py-1 text-xs transition ${
                      isServerSelected
                        ? 'bg-sky-500/15 text-sky-200 ring-1 ring-sky-500/40'
                        : 'text-slate-300 hover:bg-slate-900'
                    }`}
                  >
                    <button
                      type="button"
                      aria-expanded={serverExpanded}
                      aria-label={`${serverExpanded ? 'Collapse' : 'Expand'} server ${server.name}`}
                      onClick={() => toggleServerExpanded(server.id)}
                      className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-slate-500 hover:bg-slate-800 hover:text-slate-200 focus-visible:outline-2 focus-visible:outline-sky-400"
                    >
                      {serverExpanded ? (
                        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => onSelectServer(server.id)}
                      className="flex min-w-0 flex-1 items-center gap-1.5 rounded px-1 py-0.5 text-left focus-visible:outline-2 focus-visible:outline-sky-400"
                    >
                      <ServerIcon
                        className={`h-3.5 w-3.5 shrink-0 ${
                          isServerSelected ? 'text-sky-400' : 'text-slate-400'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="truncate font-medium">{server.name}</span>
                    </button>

                    <button
                      type="button"
                      aria-label={`Add client to ${server.name}`}
                      title={`Add client to ${server.name}`}
                      onClick={() => {
                        setCollapsedServers((prev) => ({ ...prev, [server.id]: false }));
                        onStartCreateClient(server.id);
                      }}
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded transition focus-visible:outline-2 focus-visible:outline-sky-400 ${
                        creatingClientForServerId === server.id
                          ? 'bg-sky-500/20 text-sky-300'
                          : 'text-slate-500 hover:bg-slate-800 hover:text-slate-100'
                      }`}
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>

                  {serverExpanded ? (
                    <ul className="mt-0.5 ml-3.5 space-y-0.5 border-l border-slate-800/80 pl-2">
                      {clientNodes.length === 0 ? (
                        <li className="px-2 py-1 text-[11px] text-slate-500">No clients yet</li>
                      ) : (
                        clientNodes.map(({ client, experiments: clientExperiments }) => {
                          const clientExpanded = isSearching || !collapsedClients[client.id];
                          const isClientSelected =
                            activeView === 'client' &&
                            creatingClientForServerId === null &&
                            selectedClientId === client.id;

                          return (
                            <li key={client.id}>
                              <div
                                className={`group flex items-center gap-1 rounded-md px-1 py-1 text-xs transition ${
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
                                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-slate-500 hover:bg-slate-800 hover:text-slate-200 focus-visible:outline-2 focus-visible:outline-sky-400"
                                >
                                  {clientExpanded ? (
                                    <ChevronDown className="h-3 w-3" aria-hidden="true" />
                                  ) : (
                                    <ChevronRight className="h-3 w-3" aria-hidden="true" />
                                  )}
                                </button>

                                <button
                                  type="button"
                                  onClick={() => onSelectClient(server.id, client.id)}
                                  className="flex min-w-0 flex-1 items-center gap-1.5 rounded px-1 py-0.5 text-left focus-visible:outline-2 focus-visible:outline-sky-400"
                                >
                                  <AppWindow
                                    className={`h-3.5 w-3.5 shrink-0 ${
                                      isClientSelected ? 'text-sky-400' : 'text-slate-400'
                                    }`}
                                    aria-hidden="true"
                                  />
                                  <span className="truncate">{client.name}</span>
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
                                    onStartCreateExperiment(server.id, client.id);
                                  }}
                                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-slate-500 transition hover:bg-slate-800 hover:text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400"
                                >
                                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              </div>

                              {clientExpanded ? (
                                <ul className="mt-0.5 ml-3.5 space-y-0.5 border-l border-slate-800/80 pl-2">
                                  {clientExperiments.length === 0 ? (
                                    <li>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onStartCreateExperiment(server.id, client.id)
                                        }
                                        className="flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-[11px] text-slate-500 transition hover:bg-slate-900 hover:text-sky-300 focus-visible:outline-2 focus-visible:outline-sky-400"
                                      >
                                        <Plus className="h-3 w-3 shrink-0" aria-hidden="true" />
                                        <span>New Experiment</span>
                                      </button>
                                    </li>
                                  ) : (
                                    clientExperiments.map((experiment) => {
                                      const isExpSelected =
                                        activeView === 'experiment' &&
                                        selectedExperimentId === experiment.id;

                                      return (
                                        <li key={experiment.id}>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              onSelectExperiment(
                                                server.id,
                                                client.id,
                                                experiment.id,
                                              )
                                            }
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
                        })
                      )}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>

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
