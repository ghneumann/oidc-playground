import type {
  ClientCreateInput,
  ClientDTO,
  ClientRevealSecretResult,
  ClientUpdateInput,
  Experiment,
  ExperimentCreateInput,
  ExperimentUpdateInput,
  IpcContract,
  JwtInspectionInput,
  JwtInspectionResult,
  KeychainStatus,
  Run,
  RunAppendStepInput,
  RunListFilter,
  RunRemovePendingStepInput,
  RunStartInput,
  RunSummary,
  RunUpdatePendingStepInput,
  RunUpdatedEvent,
  Server,
  ServerCreateInput,
  ServerPreviewDiscoveryInput,
  ServerPreviewDiscoveryResult,
  ServerUpdateInput,
  ServerUpdatedEvent,
  WorkspaceExport,
  WorkspaceImportOptions,
  WorkspaceImportResult,
} from '@oidc-playground/shared';

export interface OidcApiBridge extends IpcContract {
  onRunUpdated?: (listener: (payload: RunUpdatedEvent) => void) => () => void;
  onServerUpdated?: (listener: (payload: ServerUpdatedEvent) => void) => () => void;
}

export interface OidcClientApi {
  // Servers
  listServers(): Promise<Server[]>;
  getServer(id: string): Promise<Server | null>;
  createServer(input: ServerCreateInput): Promise<Server>;
  updateServer(id: string, patch: ServerUpdateInput): Promise<Server>;
  deleteServer(id: string): Promise<void>;
  discoverServer(id: string): Promise<Server>;
  previewServerDiscovery(input: ServerPreviewDiscoveryInput): Promise<ServerPreviewDiscoveryResult>;
  fetchServerJwks(id: string): Promise<Server>;

  // Clients
  listClients(serverId?: string): Promise<ClientDTO[]>;
  getClient(id: string): Promise<ClientDTO | null>;
  createClient(input: ClientCreateInput): Promise<ClientDTO>;
  updateClient(id: string, patch: ClientUpdateInput): Promise<ClientDTO>;
  deleteClient(id: string): Promise<void>;
  revealClientSecret(id: string): Promise<ClientRevealSecretResult>;

  // Experiments
  listExperiments(clientId?: string): Promise<Experiment[]>;
  getExperiment(id: string): Promise<Experiment | null>;
  createExperiment(input: ExperimentCreateInput): Promise<Experiment>;
  updateExperiment(id: string, patch: ExperimentUpdateInput): Promise<Experiment>;
  deleteExperiment(id: string): Promise<void>;
  duplicateExperiment(id: string, newName?: string): Promise<Experiment>;

  // Runs
  listRuns(filter?: RunListFilter): Promise<RunSummary[]>;
  getRun(id: string): Promise<Run | null>;
  startRun(input: RunStartInput): Promise<Run>;
  stepNextRun(runId: string): Promise<Run>;
  continueRun(runId: string): Promise<Run>;
  pauseRun(runId: string): Promise<Run>;
  deleteRun(id: string): Promise<void>;
  appendRunStep(input: RunAppendStepInput): Promise<Run>;
  updatePendingRunStep(input: RunUpdatePendingStepInput): Promise<Run>;
  removePendingRunStep(input: RunRemovePendingStepInput): Promise<Run>;

  // Inspector
  inspectJwt(input: JwtInspectionInput): Promise<JwtInspectionResult>;

  // Settings & Workspace
  getKeychainStatus(): Promise<KeychainStatus>;
  exportWorkspace(includeRuns?: boolean): Promise<WorkspaceExport>;
  importWorkspace(
    data: WorkspaceExport,
    options?: WorkspaceImportOptions,
  ): Promise<WorkspaceImportResult>;

  // System
  openExternal(url: string): Promise<void>;
  copyToClipboard(text: string): Promise<void>;

  // Push events
  onRunUpdated(listener: (payload: RunUpdatedEvent) => void): () => void;
  onServerUpdated(listener: (payload: ServerUpdatedEvent) => void): () => void;
}

function defaultResolveBridge(): OidcApiBridge {
  const bridge =
    typeof window !== 'undefined'
      ? (window as unknown as { readonly oidcApi?: OidcApiBridge }).oidcApi
      : undefined;
  if (!bridge) {
    throw new Error(
      'OIDC Playground preload bridge (window.oidcApi) is unavailable in this environment.',
    );
  }
  return bridge;
}

/**
 * Creates a strictly typed renderer IPC client wrapping `window.oidcApi`.
 */
export function createApiClient(
  resolveBridge: () => OidcApiBridge = defaultResolveBridge,
): OidcClientApi {
  return {
    // Servers
    listServers: () => resolveBridge().invoke('servers:list'),
    getServer: (id) => resolveBridge().invoke('servers:get', { id }),
    createServer: (input) => resolveBridge().invoke('servers:create', input),
    updateServer: (id, patch) => resolveBridge().invoke('servers:update', { id, patch }),
    deleteServer: (id) => resolveBridge().invoke('servers:delete', { id }),
    discoverServer: (id) => resolveBridge().invoke('servers:discover', { id }),
    previewServerDiscovery: (input) => resolveBridge().invoke('servers:previewDiscovery', input),
    fetchServerJwks: (id) => resolveBridge().invoke('servers:fetchJwks', { id }),

    // Clients
    listClients: (serverId) =>
      resolveBridge().invoke('clients:list', serverId !== undefined ? { serverId } : undefined),
    getClient: (id) => resolveBridge().invoke('clients:get', { id }),
    createClient: (input) => resolveBridge().invoke('clients:create', input),
    updateClient: (id, patch) => resolveBridge().invoke('clients:update', { id, patch }),
    deleteClient: (id) => resolveBridge().invoke('clients:delete', { id }),
    revealClientSecret: (id) => resolveBridge().invoke('clients:revealSecret', { id }),

    // Experiments
    listExperiments: (clientId) =>
      resolveBridge().invoke('experiments:list', clientId !== undefined ? { clientId } : undefined),
    getExperiment: (id) => resolveBridge().invoke('experiments:get', { id }),
    createExperiment: (input) => resolveBridge().invoke('experiments:create', input),
    updateExperiment: (id, patch) => resolveBridge().invoke('experiments:update', { id, patch }),
    deleteExperiment: (id) => resolveBridge().invoke('experiments:delete', { id }),
    duplicateExperiment: (id, newName) =>
      resolveBridge().invoke(
        'experiments:duplicate',
        newName !== undefined ? { id, newName } : { id },
      ),

    // Runs
    listRuns: (filter) => resolveBridge().invoke('runs:list', filter),
    getRun: (id) => resolveBridge().invoke('runs:get', { id }),
    startRun: (input) => resolveBridge().invoke('runs:start', input),
    stepNextRun: (runId) => resolveBridge().invoke('runs:stepNext', { runId }),
    continueRun: (runId) => resolveBridge().invoke('runs:continue', { runId }),
    pauseRun: (runId) => resolveBridge().invoke('runs:pause', { runId }),
    deleteRun: (id) => resolveBridge().invoke('runs:delete', { id }),
    appendRunStep: (input) => resolveBridge().invoke('runs:appendStep', input),
    updatePendingRunStep: (input) => resolveBridge().invoke('runs:updatePendingStep', input),
    removePendingRunStep: (input) => resolveBridge().invoke('runs:removePendingStep', input),

    // Inspector
    inspectJwt: (input) => resolveBridge().invoke('inspector:inspectJwt', input),

    // Settings & Workspace
    getKeychainStatus: () => resolveBridge().invoke('settings:getKeychainStatus'),
    exportWorkspace: (includeRuns) =>
      resolveBridge().invoke(
        'workspace:export',
        includeRuns !== undefined ? { includeRuns } : undefined,
      ),
    importWorkspace: (data, options) =>
      resolveBridge().invoke(
        'workspace:import',
        options !== undefined ? { data, options } : { data },
      ),

    // System
    openExternal: (url) => resolveBridge().invoke('system:openExternal', { url }),
    copyToClipboard: (text) => resolveBridge().invoke('system:copyToClipboard', { text }),

    // Push events
    onRunUpdated: (listener) => {
      const bridge = resolveBridge();
      if (typeof bridge.onRunUpdated === 'function') {
        return bridge.onRunUpdated(listener);
      }
      return bridge.on('run:updated', listener);
    },
    onServerUpdated: (listener) => {
      const bridge = resolveBridge();
      if (typeof bridge.onServerUpdated === 'function') {
        return bridge.onServerUpdated(listener);
      }
      return bridge.on('server:updated', listener);
    },
  };
}

export const api: OidcClientApi = createApiClient();

/**
 * Extracts a clean, user-facing error message from IPC or validation errors.
 */
export function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message.replace(/^Error invoking remote method '[^']+':\s*/, '');
  }
  if (typeof error === 'string') {
    return error;
  }
  return 'An unexpected error occurred.';
}
