import { randomUUID } from 'node:crypto';
import {
  type ClientRepository,
  SCHEMA_VERSION,
  type Server,
  type ServerCreateInput,
  type ServerRepository,
  type ServerUpdateInput,
  serverCreateInputSchema,
  serverSchema,
  serverUpdateInputSchema,
} from '@oidc-playground/shared';
import {
  deleteFileIfExists,
  listJsonFiles,
  readValidatedJson,
  writeAtomicJson,
} from './atomic-json.js';
import { StorageNotFoundError, StorageValidationError } from './errors.js';
import type { WorkspacePaths } from './paths.js';
import type { WorkspaceRunRepository } from './run-repository.js';

/**
 * File-backed `ServerRepository` storing server configs under `servers/<serverId>.json`.
 */
export class FileServerRepository implements ServerRepository {
  constructor(
    private readonly paths: WorkspacePaths,
    private readonly clientRepository: ClientRepository,
    private readonly runRepository: WorkspaceRunRepository,
  ) {}

  async list(): Promise<Server[]> {
    const servers = await listJsonFiles(this.paths.serversDir, serverSchema);
    return servers.sort((a, b) => {
      const timeDiff = a.createdAt.localeCompare(b.createdAt);
      return timeDiff !== 0 ? timeDiff : a.id.localeCompare(b.id);
    });
  }

  async getById(id: string): Promise<Server | null> {
    return readValidatedJson(this.paths.serverFile(id), serverSchema);
  }

  async create(input: ServerCreateInput): Promise<Server> {
    const parsed = serverCreateInputSchema.safeParse(input);
    if (!parsed.success) {
      throw new StorageValidationError(
        `Invalid ServerCreateInput: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
        undefined,
        { cause: parsed.error },
      );
    }

    const now = new Date().toISOString();
    const server: Server = {
      schemaVersion: SCHEMA_VERSION,
      id: randomUUID(),
      name: parsed.data.name,
      issuerUrl: parsed.data.issuerUrl,
      discoveryJson: null,
      discoveryFetchedAt: null,
      endpointsOverride: parsed.data.endpointsOverride,
      jwksJson: null,
      jwksFetchedAt: null,
      allowInsecureTls: parsed.data.allowInsecureTls,
      createdAt: now,
      updatedAt: now,
    };

    return writeAtomicJson(this.paths.serverFile(server.id), serverSchema, server);
  }

  async update(id: string, input: ServerUpdateInput): Promise<Server> {
    const validId = this.paths.validateId(id, 'serverId');
    const parsed = serverUpdateInputSchema.safeParse(input);
    if (!parsed.success) {
      throw new StorageValidationError(
        `Invalid ServerUpdateInput: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
        undefined,
        { cause: parsed.error },
      );
    }

    const filePath = this.paths.serverFile(validId);
    const existing = await readValidatedJson(filePath, serverSchema);
    if (existing === null) {
      throw new StorageNotFoundError(`Server "${validId}" not found`, filePath);
    }

    const updated: Server = {
      ...existing,
      ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
      ...(parsed.data.issuerUrl !== undefined ? { issuerUrl: parsed.data.issuerUrl } : {}),
      ...(parsed.data.discoveryJson !== undefined
        ? { discoveryJson: parsed.data.discoveryJson }
        : {}),
      ...(parsed.data.discoveryFetchedAt !== undefined
        ? { discoveryFetchedAt: parsed.data.discoveryFetchedAt }
        : {}),
      ...(parsed.data.endpointsOverride !== undefined
        ? { endpointsOverride: parsed.data.endpointsOverride }
        : {}),
      ...(parsed.data.jwksJson !== undefined ? { jwksJson: parsed.data.jwksJson } : {}),
      ...(parsed.data.jwksFetchedAt !== undefined
        ? { jwksFetchedAt: parsed.data.jwksFetchedAt }
        : {}),
      ...(parsed.data.allowInsecureTls !== undefined
        ? { allowInsecureTls: parsed.data.allowInsecureTls }
        : {}),
      updatedAt: new Date().toISOString(),
    };

    return writeAtomicJson(filePath, serverSchema, updated);
  }

  async delete(id: string): Promise<void> {
    const validId = this.paths.validateId(id, 'serverId');
    const clients = await this.clientRepository.list(validId);
    for (const client of clients) {
      await this.clientRepository.delete(client.id);
    }
    await this.runRepository.deleteByFilter({ serverId: validId });
    await deleteFileIfExists(this.paths.serverFile(validId));
  }
}
