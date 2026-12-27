import type {
  ClientCreateInput,
  ClientDTO,
  ClientRevealSecretResult,
  ClientUpdateInput,
} from './client.js';
import type { Experiment, ExperimentCreateInput, ExperimentUpdateInput } from './experiment.js';
import type { JwtInspectionInput, JwtInspectionResult } from './jwt.js';
import type { RunListFilter } from './repositories.js';
import type {
  Run,
  RunAppendStepInput,
  RunRemovePendingStepInput,
  RunStartInput,
  RunSummary,
  RunUpdatePendingStepInput,
  RunUpdatedEvent,
} from './run.js';
import type {
  Server,
  ServerCreateInput,
  ServerPreviewDiscoveryInput,
  ServerPreviewDiscoveryResult,
  ServerUpdateInput,
  ServerUpdatedEvent,
} from './server.js';
import type {
  KeychainStatus,
  WorkspaceExport,
  WorkspaceImportOptions,
  WorkspaceImportResult,
} from './workspace.js';

export const IPC_INVOKE_CHANNELS = [
  // Servers
  'servers:list',
  'servers:get',
  'servers:create',
  'servers:update',
  'servers:delete',
  'servers:discover',
  'servers:previewDiscovery',
  'servers:fetchJwks',
  // Clients
  'clients:list',
  'clients:get',
  'clients:create',
  'clients:update',
  'clients:delete',
  'clients:revealSecret',
  // Experiments
  'experiments:list',
  'experiments:get',
  'experiments:create',
  'experiments:update',
  'experiments:delete',
  'experiments:duplicate',
  // Runs
  'runs:list',
  'runs:get',
  'runs:start',
  'runs:stepNext',
  'runs:continue',
  'runs:pause',
  'runs:delete',
  'runs:appendStep',
  'runs:updatePendingStep',
  'runs:removePendingStep',
  // Inspector
  'inspector:inspectJwt',
  // Settings & Workspace
  'settings:getKeychainStatus',
  'workspace:export',
  'workspace:import',
  // System
  'system:openExternal',
  'system:copyToClipboard',
] as const;

export type IpcInvokeChannel = (typeof IPC_INVOKE_CHANNELS)[number];

export const IPC_EVENT_CHANNELS = ['run:updated', 'server:updated'] as const;
export type IpcEventChannel = (typeof IPC_EVENT_CHANNELS)[number];

export interface IpcInvokeMap {
  // Servers
  'servers:list': { request: undefined; response: Server[] };
  'servers:get': { request: { id: string }; response: Server | null };
  'servers:create': { request: ServerCreateInput; response: Server };
  'servers:update': { request: { id: string; patch: ServerUpdateInput }; response: Server };
  'servers:delete': { request: { id: string }; response: undefined };
  'servers:discover': { request: { id: string }; response: Server };
  'servers:previewDiscovery': {
    request: ServerPreviewDiscoveryInput;
    response: ServerPreviewDiscoveryResult;
  };
  'servers:fetchJwks': { request: { id: string }; response: Server };

  // Clients
  'clients:list': { request: { serverId?: string } | undefined; response: ClientDTO[] };
  'clients:get': { request: { id: string }; response: ClientDTO | null };
  'clients:create': { request: ClientCreateInput; response: ClientDTO };
  'clients:update': { request: { id: string; patch: ClientUpdateInput }; response: ClientDTO };
  'clients:delete': { request: { id: string }; response: undefined };
  'clients:revealSecret': { request: { id: string }; response: ClientRevealSecretResult };

  // Experiments
  'experiments:list': { request: { clientId?: string } | undefined; response: Experiment[] };
  'experiments:get': { request: { id: string }; response: Experiment | null };
  'experiments:create': { request: ExperimentCreateInput; response: Experiment };
  'experiments:update': {
    request: { id: string; patch: ExperimentUpdateInput };
    response: Experiment;
  };
  'experiments:delete': { request: { id: string }; response: undefined };
  'experiments:duplicate': { request: { id: string; newName?: string }; response: Experiment };

  // Runs
  'runs:list': { request: RunListFilter | undefined; response: RunSummary[] };
  'runs:get': { request: { id: string }; response: Run | null };
  'runs:start': { request: RunStartInput; response: Run };
  'runs:stepNext': { request: { runId: string }; response: Run };
  'runs:continue': { request: { runId: string }; response: Run };
  'runs:pause': { request: { runId: string }; response: Run };
  'runs:delete': { request: { id: string }; response: undefined };
  'runs:appendStep': { request: RunAppendStepInput; response: Run };
  'runs:updatePendingStep': { request: RunUpdatePendingStepInput; response: Run };
  'runs:removePendingStep': { request: RunRemovePendingStepInput; response: Run };

  // Inspector
  'inspector:inspectJwt': { request: JwtInspectionInput; response: JwtInspectionResult };

  // Settings & Workspace
  'settings:getKeychainStatus': { request: undefined; response: KeychainStatus };
  'workspace:export': { request: { includeRuns?: boolean } | undefined; response: WorkspaceExport };
  'workspace:import': {
    request: { data: WorkspaceExport; options?: WorkspaceImportOptions };
    response: WorkspaceImportResult;
  };

  // System
  'system:openExternal': { request: { url: string }; response: undefined };
  'system:copyToClipboard': { request: { text: string }; response: undefined };
}

export interface IpcEventMap {
  'run:updated': RunUpdatedEvent;
  'server:updated': ServerUpdatedEvent;
}

export type IpcRequestArgs<K extends IpcInvokeChannel> =
  IpcInvokeMap[K]['request'] extends undefined
    ? []
    : undefined extends IpcInvokeMap[K]['request']
      ? [request?: Exclude<IpcInvokeMap[K]['request'], undefined>]
      : [request: IpcInvokeMap[K]['request']];

export interface IpcContract {
  invoke<K extends IpcInvokeChannel>(
    channel: K,
    ...args: IpcRequestArgs<K>
  ): IpcInvokeMap[K]['response'] extends undefined
    ? Promise<void>
    : Promise<IpcInvokeMap[K]['response']>;

  on<K extends IpcEventChannel>(
    channel: K,
    listener: (payload: IpcEventMap[K]) => void,
  ): () => void;
}
