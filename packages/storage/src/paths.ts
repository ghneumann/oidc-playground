import path from 'node:path';
import { uuidSchema } from '@oidc-playground/shared';
import { StorageValidationError } from './errors.js';

/**
 * Resolves and validates file paths within the workspace directory layout.
 */
export class WorkspacePaths {
  readonly workspaceDir: string;
  readonly serversDir: string;
  readonly clientsDir: string;
  readonly experimentsDir: string;
  readonly runsDir: string;
  readonly runsIndexFile: string;
  readonly secretsVaultFile: string;

  constructor(workspaceDir: string) {
    this.workspaceDir = path.resolve(workspaceDir);
    this.serversDir = path.join(this.workspaceDir, 'servers');
    this.clientsDir = path.join(this.workspaceDir, 'clients');
    this.experimentsDir = path.join(this.workspaceDir, 'experiments');
    this.runsDir = path.join(this.workspaceDir, 'runs');
    this.runsIndexFile = path.join(this.runsDir, 'index.json');
    this.secretsVaultFile = path.join(this.workspaceDir, 'secrets.vault');
  }

  validateId(id: string, entityLabel = 'id'): string {
    const parsed = uuidSchema.safeParse(id);
    if (!parsed.success) {
      throw new StorageValidationError(`Invalid ${entityLabel} "${id}": expected a valid UUID`);
    }
    return parsed.data;
  }

  serverFile(serverId: string): string {
    return path.join(this.serversDir, `${this.validateId(serverId, 'serverId')}.json`);
  }

  clientFile(clientId: string): string {
    return path.join(this.clientsDir, `${this.validateId(clientId, 'clientId')}.json`);
  }

  experimentFile(experimentId: string): string {
    return path.join(this.experimentsDir, `${this.validateId(experimentId, 'experimentId')}.json`);
  }

  runFile(runId: string): string {
    return path.join(this.runsDir, `${this.validateId(runId, 'runId')}.json`);
  }
}
