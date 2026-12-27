import { randomUUID } from 'node:crypto';
import {
  type ClientRepository,
  SCHEMA_VERSION,
  type Server,
  type ServerCreateInput,
  type ServerRepository,
  type ServerUpdateInput,
  resolveEffectiveEndpoints,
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
    const discoveryJson = parsed.data.discoveryJson ?? null;
    const discoveryFetchedAt =
      discoveryJson === null ? null : (parsed.data.discoveryFetchedAt ?? now);

    const server: Server = {
      schemaVersion: SCHEMA_VERSION,
      id: randomUUID(),
      name: parsed.data.name,
      issuerUrl: parsed.data.issuerUrl,
      discoveryJson,
      discoveryFetchedAt,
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

    const now = new Date().toISOString();
    const patch = parsed.data;
    const nextIssuerUrl = patch.issuerUrl ?? existing.issuerUrl;
    const issuerChanged = nextIssuerUrl !== existing.issuerUrl;

    let nextDiscoveryJson = existing.discoveryJson;
    let nextDiscoveryFetchedAt = existing.discoveryFetchedAt;

    if (patch.discoveryJson !== undefined) {
      nextDiscoveryJson = patch.discoveryJson;
      if (patch.discoveryFetchedAt !== undefined) {
        nextDiscoveryFetchedAt = patch.discoveryFetchedAt;
      } else if (patch.discoveryJson === null) {
        nextDiscoveryFetchedAt = null;
      } else {
        nextDiscoveryFetchedAt = now;
      }
    } else if (issuerChanged) {
      nextDiscoveryJson = null;
      nextDiscoveryFetchedAt = null;
    } else if (patch.discoveryFetchedAt !== undefined) {
      nextDiscoveryFetchedAt = patch.discoveryFetchedAt;
    }

    const nextEndpointsOverride = patch.endpointsOverride ?? existing.endpointsOverride;

    const prevEffectiveJwksUri = resolveEffectiveEndpoints(existing).jwks_uri.url;
    const nextEffectiveJwksUri = resolveEffectiveEndpoints({
      discoveryJson: nextDiscoveryJson,
      endpointsOverride: nextEndpointsOverride,
    }).jwks_uri.url;
    const jwksUriChanged = nextEffectiveJwksUri !== prevEffectiveJwksUri;

    let nextJwksJson = existing.jwksJson;
    let nextJwksFetchedAt = existing.jwksFetchedAt;

    if (patch.jwksJson !== undefined) {
      nextJwksJson = patch.jwksJson;
      if (patch.jwksFetchedAt !== undefined) {
        nextJwksFetchedAt = patch.jwksFetchedAt;
      } else if (patch.jwksJson === null) {
        nextJwksFetchedAt = null;
      } else {
        nextJwksFetchedAt = now;
      }
    } else if (jwksUriChanged) {
      nextJwksJson = null;
      nextJwksFetchedAt = null;
    } else if (patch.jwksFetchedAt !== undefined) {
      nextJwksFetchedAt = patch.jwksFetchedAt;
    }

    const updated: Server = {
      ...existing,
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      issuerUrl: nextIssuerUrl,
      discoveryJson: nextDiscoveryJson,
      discoveryFetchedAt: nextDiscoveryFetchedAt,
      endpointsOverride: nextEndpointsOverride,
      jwksJson: nextJwksJson,
      jwksFetchedAt: nextJwksFetchedAt,
      ...(patch.allowInsecureTls !== undefined ? { allowInsecureTls: patch.allowInsecureTls } : {}),
      updatedAt: now,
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
