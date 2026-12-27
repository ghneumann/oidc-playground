import type {
  ClientDTO,
  Experiment,
  KeychainStatus,
  Run,
  RunSummary,
  Server,
} from '@oidc-playground/shared';
import { Plus, Server as ServerIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EmptyState } from './components/EmptyState.js';
import { NoticeBanner } from './components/NoticeBanner.js';
import { ClientEditor } from './features/clients/index.js';
import { ExperimentWorkspacePanel } from './features/experiments/index.js';
import { JwtScratchpadView, type RunInspectionTarget } from './features/inspector/index.js';
import {
  getDefaultSelectedTarget,
  getNextRunHydrationState,
  shouldSkipRunFetch,
} from './features/runs/run-utils.js';
import { ServerEditor } from './features/servers/index.js';
import { SettingsView } from './features/settings/index.js';
import {
  type ActiveWorkspaceView,
  ServerSelectorDialog,
  WorkspaceSidebar,
  getNextDefaultExperimentName,
  readSidebarCollapsed,
  writeSidebarCollapsed,
} from './features/workspace/index.js';
import { api, getErrorMessage } from './lib/api.js';

export function App() {
  const [servers, setServers] = useState<Server[]>([]);
  const [clients, setClients] = useState<ClientDTO[]>([]);
  const [experiments, setExperiments] = useState<Experiment[]>([]);
  const [keychainStatus, setKeychainStatus] = useState<KeychainStatus | null>(null);

  const [loadingWorkspace, setLoadingWorkspace] = useState(true);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);

  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => readSidebarCollapsed());
  const [serverSelectorOpen, setServerSelectorOpen] = useState(false);
  const [activeView, setActiveView] = useState<ActiveWorkspaceView>('server');
  const [selectedServerId, setSelectedServerId] = useState<string | null>(null);
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [selectedExperimentId, setSelectedExperimentId] = useState<string | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [selectedStepId, setSelectedStepId] = useState<RunInspectionTarget>(null);

  const [isCreatingServer, setIsCreatingServer] = useState(false);
  const [creatingClientForServerId, setCreatingClientForServerId] = useState<string | null>(null);
  const [creatingExperimentTarget, setCreatingExperimentTarget] = useState<{
    serverId: string;
    clientId: string;
  } | null>(null);

  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [selectedRun, setSelectedRun] = useState<Run | null>(null);
  const hydratedRunIdRef = useRef<string | null>(null);

  const handleSelectRun = useCallback((runId: string | null, liveRun?: Run) => {
    const transition = getNextRunHydrationState(runId, liveRun);
    hydratedRunIdRef.current = transition.nextHydratedRunId;
    if (transition.nextSelectedRun !== undefined) {
      setSelectedRun(transition.nextSelectedRun);
    }
    setSelectedRunId(runId);
  }, []);

  const handleToggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      writeSidebarCollapsed(next);
      return next;
    });
  }, []);

  const loadWorkspace = useCallback(async (preserveSelection = true) => {
    setLoadingWorkspace(true);
    setWorkspaceError(null);
    try {
      const [nextServers, nextClients, nextExperiments, nextKeychain] = await Promise.all([
        api.listServers(),
        api.listClients(),
        api.listExperiments(),
        api.getKeychainStatus(),
      ]);

      setServers(nextServers);
      setClients(nextClients);
      setExperiments(nextExperiments);
      setKeychainStatus(nextKeychain);

      if (!preserveSelection) {
        setIsCreatingServer(false);
        setCreatingClientForServerId(null);
        setCreatingExperimentTarget(null);
        setSelectedServerId(nextServers[0]?.id ?? null);
        setSelectedClientId(null);
        setSelectedExperimentId(null);
        setSelectedRunId(null);
        setSelectedStepId(null);
        setSelectedRun(null);
      } else {
        setSelectedServerId((prev) =>
          prev && nextServers.some((s) => s.id === prev) ? prev : (nextServers[0]?.id ?? null),
        );
      }
    } catch (err) {
      setWorkspaceError(getErrorMessage(err));
    } finally {
      setLoadingWorkspace(false);
    }
  }, []);

  useEffect(() => {
    void loadWorkspace(false);
  }, [loadWorkspace]);

  const loadRunsForExperiment = useCallback(async (experimentId: string) => {
    try {
      const summaries = await api.listRuns({ experimentId });
      setRuns(summaries);
      setSelectedRunId((prev) => {
        if (prev && summaries.some((summary) => summary.id === prev)) {
          return prev;
        }
        return summaries[0]?.id ?? null;
      });
    } catch {
      setRuns([]);
    }
  }, []);

  useEffect(() => {
    if (activeView === 'experiment' && selectedExperimentId) {
      void loadRunsForExperiment(selectedExperimentId);
    } else {
      setRuns([]);
      setSelectedRun(null);
    }
  }, [activeView, selectedExperimentId, loadRunsForExperiment]);

  useEffect(() => {
    if (!selectedRunId) {
      hydratedRunIdRef.current = null;
      setSelectedRun(null);
      return;
    }
    if (shouldSkipRunFetch(selectedRunId, hydratedRunIdRef.current)) {
      hydratedRunIdRef.current = null;
      return;
    }
    hydratedRunIdRef.current = null;
    let cancelled = false;
    void api
      .getRun(selectedRunId)
      .then((run) => {
        if (!cancelled) {
          setSelectedRun(run);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSelectedRun(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedRunId]);

  useEffect(() => {
    let unsubscribe: (() => void) | undefined;
    try {
      unsubscribe = api.onRunUpdated(({ run }) => {
        setSelectedRun((prev) => (prev?.id === run.id || selectedRunId === run.id ? run : prev));
        if (run.experimentId === selectedExperimentId) {
          setRuns((prev) => {
            const nextSummary: RunSummary = {
              id: run.id,
              experimentId: run.experimentId,
              clientId: run.clientId,
              serverId: run.serverId,
              status: run.status,
              executionMode: run.executionMode,
              stepCount: run.steps.length,
              startedAt: run.startedAt,
              completedAt: run.completedAt,
            };
            const exists = prev.some((item) => item.id === run.id);
            if (!exists) {
              return [nextSummary, ...prev];
            }
            return prev.map((item) => (item.id === run.id ? nextSummary : item));
          });
        }
      });
    } catch {
      // Preload bridge unavailable in headless test environments.
    }
    return () => {
      unsubscribe?.();
    };
  }, [selectedExperimentId, selectedRunId]);

  const selectedServer = useMemo(
    () => servers.find((s) => s.id === selectedServerId) ?? null,
    [servers, selectedServerId],
  );
  const selectedClient = useMemo(
    () => clients.find((c) => c.id === selectedClientId) ?? null,
    [clients, selectedClientId],
  );
  const selectedExperiment = useMemo(
    () => experiments.find((e) => e.id === selectedExperimentId) ?? null,
    [experiments, selectedExperimentId],
  );

  const clientCreatingServer = useMemo(
    () => servers.find((s) => s.id === creatingClientForServerId) ?? null,
    [servers, creatingClientForServerId],
  );

  const creatingExperimentDefaultName = useMemo(() => {
    if (!creatingExperimentTarget) {
      return 'New Experiment';
    }
    const clientExperiments = experiments.filter(
      (exp) => exp.clientId === creatingExperimentTarget.clientId,
    );
    return getNextDefaultExperimentName(clientExperiments);
  }, [experiments, creatingExperimentTarget]);

  const handleSelectServer = (serverId: string) => {
    setActiveView('server');
    setIsCreatingServer(false);
    setCreatingClientForServerId(null);
    setCreatingExperimentTarget(null);
    setSelectedServerId(serverId);
    setSelectedClientId(null);
    setSelectedExperimentId(null);
    setSelectedRunId(null);
    setSelectedStepId(null);
  };

  const handleSelectClient = (serverId: string, clientId: string) => {
    setActiveView('client');
    setIsCreatingServer(false);
    setCreatingClientForServerId(null);
    setCreatingExperimentTarget(null);
    setSelectedServerId(serverId);
    setSelectedClientId(clientId);
    setSelectedExperimentId(null);
    setSelectedRunId(null);
    setSelectedStepId(null);
  };

  const handleSelectExperiment = (serverId: string, clientId: string, experimentId: string) => {
    setActiveView('experiment');
    setIsCreatingServer(false);
    setCreatingClientForServerId(null);
    setCreatingExperimentTarget(null);
    setSelectedServerId(serverId);
    setSelectedClientId(clientId);
    setSelectedExperimentId(experimentId);
    setSelectedRunId(null);
    setSelectedStepId(null);
  };

  const handleStartCreateServer = () => {
    setActiveView('server');
    setIsCreatingServer(true);
    setCreatingClientForServerId(null);
    setCreatingExperimentTarget(null);
    setSelectedServerId(null);
    setSelectedClientId(null);
    setSelectedExperimentId(null);
  };

  const handleStartCreateClient = (serverId: string) => {
    setActiveView('client');
    setIsCreatingServer(false);
    setCreatingClientForServerId(serverId);
    setCreatingExperimentTarget(null);
    setSelectedServerId(serverId);
    setSelectedClientId(null);
    setSelectedExperimentId(null);
  };

  const handleStartCreateExperiment = (serverId: string, clientId: string) => {
    setWorkspaceError(null);
    setActiveView('experiment');
    setIsCreatingServer(false);
    setCreatingClientForServerId(null);
    setCreatingExperimentTarget({ serverId, clientId });
    setSelectedServerId(serverId);
    setSelectedClientId(clientId);
    setSelectedExperimentId(null);
    setSelectedRunId(null);
    setSelectedStepId(null);
  };

  const handleExperimentCreated = (created: Experiment, initialRun?: Run) => {
    const parentClient = clients.find((c) => c.id === created.clientId) ?? null;
    const serverId =
      parentClient?.serverId ?? creatingExperimentTarget?.serverId ?? selectedServerId;

    setExperiments((prev) =>
      prev.some((existing) => existing.id === created.id)
        ? prev.map((existing) => (existing.id === created.id ? created : existing))
        : [...prev, created],
    );
    setCreatingExperimentTarget(null);

    if (serverId) {
      setActiveView('experiment');
      setIsCreatingServer(false);
      setCreatingClientForServerId(null);
      setSelectedServerId(serverId);
      setSelectedClientId(created.clientId);
      setSelectedExperimentId(created.id);
      if (initialRun) {
        handleSelectRun(initialRun.id, initialRun);
        setSelectedStepId(getDefaultSelectedTarget(initialRun));
      } else {
        setSelectedRunId(null);
        setSelectedStepId(null);
      }
    }
  };

  const handleServerCreated = (created: Server) => {
    setServers((prev) => [...prev, created]);
    setIsCreatingServer(false);
    setSelectedServerId(created.id);
    setActiveView('server');
  };

  const handleServerUpdated = (updated: Server) => {
    setServers((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
  };

  const handleServerDeleted = (serverId: string) => {
    const removedClientIds = new Set(
      clients.filter((c) => c.serverId === serverId).map((c) => c.id),
    );
    const remainingServers = servers.filter((s) => s.id !== serverId);
    setServers(remainingServers);
    setClients((prev) => prev.filter((c) => c.serverId !== serverId));
    setExperiments((prev) => prev.filter((e) => !removedClientIds.has(e.clientId)));
    setSelectedServerId(remainingServers[0]?.id ?? null);
    setSelectedClientId(null);
    setSelectedExperimentId(null);
    setSelectedRunId(null);
    setSelectedStepId(null);
  };

  const handleClientCreated = (created: ClientDTO) => {
    setClients((prev) => [...prev, created]);
    setCreatingClientForServerId(null);
    setSelectedServerId(created.serverId);
    setSelectedClientId(created.id);
    setActiveView('client');
  };

  const handleClientUpdated = (updated: ClientDTO) => {
    setClients((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
  };

  const handleClientDeleted = (clientId: string) => {
    setClients((prev) => prev.filter((c) => c.id !== clientId));
    setExperiments((prev) => prev.filter((e) => e.clientId !== clientId));
    setSelectedClientId(null);
    setSelectedExperimentId(null);
    setSelectedRunId(null);
    setSelectedStepId(null);
    setActiveView('server');
  };

  const handleExperimentChanged = (updated: Experiment) => {
    setExperiments((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
  };

  const handleExperimentDeleted = (experimentId: string) => {
    setExperiments((prev) => prev.filter((e) => e.id !== experimentId));
    setSelectedExperimentId(null);
    setSelectedRunId(null);
    setSelectedStepId(null);
    setActiveView(selectedClientId ? 'client' : 'server');
  };

  const clientCountsByServerId = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const client of clients) {
      counts[client.serverId] = (counts[client.serverId] ?? 0) + 1;
    }
    return counts;
  }, [clients]);

  const experimentCountsByClientId = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const exp of experiments) {
      counts[exp.clientId] = (counts[exp.clientId] ?? 0) + 1;
    }
    return counts;
  }, [experiments]);

  const isExperimentViewActive =
    !loadingWorkspace &&
    activeView === 'experiment' &&
    selectedServer !== null &&
    selectedClient !== null &&
    (creatingExperimentTarget !== null || selectedExperiment !== null);

  const isServerViewActive =
    !loadingWorkspace && activeView === 'server' && (isCreatingServer || selectedServer !== null);

  const isClientViewActive =
    !loadingWorkspace &&
    activeView === 'client' &&
    ((creatingClientForServerId !== null && clientCreatingServer !== null) ||
      (selectedServer !== null && selectedClient !== null));

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#090d16] text-slate-100">
      <WorkspaceSidebar
        servers={servers}
        clients={clients}
        experiments={experiments}
        keychainStatus={keychainStatus}
        activeView={activeView}
        selectedServerId={selectedServerId}
        selectedClientId={selectedClientId}
        selectedExperimentId={selectedExperimentId}
        isCreatingServer={isCreatingServer}
        creatingClientForServerId={creatingClientForServerId}
        collapsed={sidebarCollapsed}
        onToggleCollapsed={handleToggleSidebarCollapsed}
        onOpenServerSelector={() => setServerSelectorOpen(true)}
        onSelectServer={handleSelectServer}
        onSelectClient={handleSelectClient}
        onSelectExperiment={handleSelectExperiment}
        onStartCreateServer={handleStartCreateServer}
        onStartCreateClient={handleStartCreateClient}
        onStartCreateExperiment={handleStartCreateExperiment}
        onSelectView={(view) => {
          setIsCreatingServer(false);
          setCreatingClientForServerId(null);
          setCreatingExperimentTarget(null);
          setActiveView(view);
        }}
      />

      {isExperimentViewActive && selectedServer && selectedClient ? (
        <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {workspaceError ? (
            <div className="shrink-0 px-5 pt-4">
              <NoticeBanner tone="danger" title="Workspace error">
                {workspaceError}
              </NoticeBanner>
            </div>
          ) : null}

          {creatingExperimentTarget ? (
            <ExperimentWorkspacePanel
              key={`new-experiment-${creatingExperimentTarget.clientId}`}
              server={selectedServer}
              client={selectedClient}
              experiment={null}
              defaultName={creatingExperimentDefaultName}
              runs={[]}
              selectedRun={null}
              selectedStepId={null}
              onSelectServer={() => handleSelectServer(selectedServer.id)}
              onSelectClient={() => handleSelectClient(selectedServer.id, selectedClient.id)}
              onSelectRun={handleSelectRun}
              onSelectStep={setSelectedStepId}
              onRunsChanged={() => undefined}
              onExperimentCreated={handleExperimentCreated}
              onExperimentChanged={handleExperimentChanged}
              onExperimentDeleted={handleExperimentDeleted}
              onCancelCreate={() => {
                setCreatingExperimentTarget(null);
                setActiveView('client');
              }}
            />
          ) : selectedExperiment ? (
            <ExperimentWorkspacePanel
              key={selectedExperiment.id}
              server={selectedServer}
              client={selectedClient}
              experiment={selectedExperiment}
              runs={runs}
              selectedRun={selectedRun}
              selectedStepId={selectedStepId}
              onSelectServer={() => handleSelectServer(selectedServer.id)}
              onSelectClient={() => handleSelectClient(selectedServer.id, selectedClient.id)}
              onSelectRun={handleSelectRun}
              onSelectStep={setSelectedStepId}
              onRunsChanged={() => loadRunsForExperiment(selectedExperiment.id)}
              onExperimentCreated={handleExperimentCreated}
              onExperimentChanged={handleExperimentChanged}
              onExperimentDeleted={handleExperimentDeleted}
            />
          ) : null}
        </main>
      ) : isServerViewActive ? (
        <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {workspaceError ? (
            <div className="shrink-0 px-5 pt-4">
              <NoticeBanner tone="danger" title="Workspace error">
                {workspaceError}
              </NoticeBanner>
            </div>
          ) : null}

          {isCreatingServer ? (
            <ServerEditor
              key="new-server"
              server={null}
              onCreated={handleServerCreated}
              onUpdated={handleServerUpdated}
              onDeleted={handleServerDeleted}
              onCancelCreate={() => {
                setIsCreatingServer(false);
                setSelectedServerId(servers[0]?.id ?? null);
              }}
            />
          ) : selectedServer ? (
            <ServerEditor
              key={selectedServer.id}
              server={selectedServer}
              clients={clients.filter((c) => c.serverId === selectedServer.id)}
              experimentCountsByClientId={experimentCountsByClientId}
              onCreated={handleServerCreated}
              onUpdated={handleServerUpdated}
              onDeleted={handleServerDeleted}
              onSelectClient={(clientId) => handleSelectClient(selectedServer.id, clientId)}
              onStartCreateClient={() => handleStartCreateClient(selectedServer.id)}
            />
          ) : null}
        </main>
      ) : isClientViewActive ? (
        <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {workspaceError ? (
            <div className="shrink-0 px-5 pt-4">
              <NoticeBanner tone="danger" title="Workspace error">
                {workspaceError}
              </NoticeBanner>
            </div>
          ) : null}

          {creatingClientForServerId && clientCreatingServer ? (
            <ClientEditor
              key={`new-client-${clientCreatingServer.id}`}
              server={clientCreatingServer}
              client={null}
              keychainStatus={keychainStatus}
              onCreated={handleClientCreated}
              onUpdated={handleClientUpdated}
              onDeleted={handleClientDeleted}
              onSelectServer={() => handleSelectServer(clientCreatingServer.id)}
              onCancelCreate={() => {
                setCreatingClientForServerId(null);
                setActiveView('server');
              }}
            />
          ) : selectedServer && selectedClient ? (
            <ClientEditor
              key={selectedClient.id}
              server={selectedServer}
              client={selectedClient}
              experiments={experiments.filter((e) => e.clientId === selectedClient.id)}
              keychainStatus={keychainStatus}
              onCreated={handleClientCreated}
              onUpdated={handleClientUpdated}
              onDeleted={handleClientDeleted}
              onSelectServer={() => handleSelectServer(selectedServer.id)}
              onSelectExperiment={(experimentId) =>
                handleSelectExperiment(selectedServer.id, selectedClient.id, experimentId)
              }
              onStartCreateExperiment={() =>
                handleStartCreateExperiment(selectedServer.id, selectedClient.id)
              }
            />
          ) : null}
        </main>
      ) : (
        <main className="min-w-0 flex-1 overflow-y-auto px-6 py-5">
          {workspaceError ? (
            <NoticeBanner tone="danger" title="Workspace error" className="mb-5">
              {workspaceError}
            </NoticeBanner>
          ) : null}

          {loadingWorkspace ? (
            <div className="flex h-full items-center justify-center text-sm text-slate-400">
              Loading workspace…
            </div>
          ) : activeView === 'settings' ? (
            <SettingsView
              keychainStatus={keychainStatus}
              onRefreshKeychainStatus={async () => {
                const next = await api.getKeychainStatus();
                setKeychainStatus(next);
              }}
              onWorkspaceImported={() => loadWorkspace(false)}
            />
          ) : activeView === 'jwt_scratchpad' ? (
            <JwtScratchpadView servers={servers} />
          ) : (
            <div className="mx-auto mt-12 max-w-xl">
              <EmptyState
                icon={<ServerIcon className="h-5 w-5 text-sky-400" aria-hidden="true" />}
                title="Welcome to OIDC Playground"
                description="Create an OIDC Authorization Server to fetch its discovery document, configure OAuth clients, and run interactive protocol experiments."
                actions={
                  <button
                    type="button"
                    onClick={handleStartCreateServer}
                    className="inline-flex items-center gap-1.5 rounded-md border border-sky-500 bg-sky-600 px-4 py-2 text-xs font-medium text-white transition hover:bg-sky-500 focus-visible:outline-2 focus-visible:outline-sky-400"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>New Server</span>
                  </button>
                }
              />
            </div>
          )}
        </main>
      )}

      <ServerSelectorDialog
        open={serverSelectorOpen}
        servers={servers}
        activeServerId={selectedServerId}
        clientCountsByServerId={clientCountsByServerId}
        onSelectServer={(serverId) => {
          setServerSelectorOpen(false);
          handleSelectServer(serverId);
        }}
        onStartCreateServer={() => {
          setServerSelectorOpen(false);
          handleStartCreateServer();
        }}
        onClose={() => setServerSelectorOpen(false)}
      />
    </div>
  );
}
