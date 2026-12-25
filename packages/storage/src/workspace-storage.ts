import type {
  ClientRepository,
  ExperimentRepository,
  SecretStore,
  ServerRepository,
  WorkspaceExport,
  WorkspaceImportOptions,
  WorkspaceImportResult,
} from '@oidc-playground/shared';
import { KeyedLock } from './atomic-json.js';
import { FileClientRepository } from './client-repository.js';
import { FileExperimentRepository } from './experiment-repository.js';
import { type ExportWorkspaceOptions, exportWorkspace, importWorkspace } from './export-import.js';
import { WorkspacePaths } from './paths.js';
import { FileRunRepository, type WorkspaceRunRepository } from './run-repository.js';
import { SecretsVault } from './secrets-vault.js';
import { FileServerRepository } from './server-repository.js';

export interface WorkspaceStorageOptions {
  workspaceDir: string;
  secretStore: SecretStore;
}

export interface WorkspaceStorage {
  readonly workspaceDir: string;
  readonly paths: WorkspacePaths;
  readonly vault: SecretsVault;
  readonly servers: ServerRepository;
  readonly clients: ClientRepository;
  readonly experiments: ExperimentRepository;
  readonly runs: WorkspaceRunRepository;
  exportWorkspace(options?: ExportWorkspaceOptions): Promise<WorkspaceExport>;
  importWorkspace(
    data: WorkspaceExport,
    options?: WorkspaceImportOptions,
  ): Promise<WorkspaceImportResult>;
}

/**
 * Creates a fully wired JSON workspace storage instance rooted at `workspaceDir`.
 */
export function createWorkspaceStorage(options: WorkspaceStorageOptions): WorkspaceStorage {
  const paths = new WorkspacePaths(options.workspaceDir);
  const lock = new KeyedLock();
  const vault = new SecretsVault(paths.secretsVaultFile, options.secretStore, lock);
  const runs = new FileRunRepository(paths, lock);
  const experiments = new FileExperimentRepository(paths, runs);
  const clients = new FileClientRepository(paths, vault, experiments, runs);
  const servers = new FileServerRepository(paths, clients, runs);

  const context = {
    paths,
    vault,
    servers,
    clients,
    experiments,
    runs,
  };

  return {
    workspaceDir: paths.workspaceDir,
    paths,
    vault,
    servers,
    clients,
    experiments,
    runs,
    exportWorkspace: (exportOptions) => exportWorkspace(context, exportOptions),
    importWorkspace: (data, importOptions) => importWorkspace(context, data, importOptions),
  };
}
