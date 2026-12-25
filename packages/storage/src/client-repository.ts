import { randomUUID } from 'node:crypto';
import {
  type Client,
  type ClientCreateInput,
  type ClientDTO,
  type ClientRepository,
  type ClientRevealSecretResult,
  type ClientSecretStorage,
  type ClientUpdateInput,
  type ExperimentRepository,
  SCHEMA_VERSION,
  clientCreateInputSchema,
  clientRevealSecretResultSchema,
  clientSchema,
  clientUpdateInputSchema,
  toClientDTO,
} from '@oidc-playground/shared';
import {
  deleteFileIfExists,
  listJsonFiles,
  readValidatedJson,
  writeAtomicJson,
} from './atomic-json.js';
import {
  KeychainUnavailableError,
  StorageCorruptFileError,
  StorageNotFoundError,
  StorageValidationError,
} from './errors.js';
import type { WorkspacePaths } from './paths.js';
import type { WorkspaceRunRepository } from './run-repository.js';
import type { SecretsVault } from './secrets-vault.js';

/**
 * File-backed `ClientRepository` enforcing secret isolation in DTOs and storing encrypted secrets in `secrets.vault`.
 */
export class FileClientRepository implements ClientRepository {
  constructor(
    private readonly paths: WorkspacePaths,
    private readonly vault: SecretsVault,
    private readonly experimentRepository: ExperimentRepository,
    private readonly runRepository: WorkspaceRunRepository,
  ) {}

  async list(serverId?: string): Promise<ClientDTO[]> {
    const validServerId =
      serverId !== undefined ? this.paths.validateId(serverId, 'serverId') : undefined;
    const clients = await listJsonFiles(this.paths.clientsDir, clientSchema);
    return clients
      .filter((client) => (validServerId !== undefined ? client.serverId === validServerId : true))
      .sort((a, b) => {
        const timeDiff = a.createdAt.localeCompare(b.createdAt);
        return timeDiff !== 0 ? timeDiff : a.id.localeCompare(b.id);
      })
      .map(toClientDTO);
  }

  async getById(id: string): Promise<ClientDTO | null> {
    const client = await readValidatedJson(this.paths.clientFile(id), clientSchema);
    return client ? toClientDTO(client) : null;
  }

  async create(input: ClientCreateInput): Promise<ClientDTO> {
    const parsed = clientCreateInputSchema.safeParse(input);
    if (!parsed.success) {
      throw new StorageValidationError(
        `Invalid ClientCreateInput: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
        undefined,
        { cause: parsed.error },
      );
    }

    const id = randomUUID();
    const now = new Date().toISOString();

    let clientSecretStorage: ClientSecretStorage = 'none';
    let hasClientSecret = false;
    let plainClientSecret: string | undefined;
    let storedInVault = false;

    if (parsed.data.clientSecret !== undefined) {
      if (this.vault.isKeychainAvailable()) {
        await this.vault.setSecret(id, parsed.data.clientSecret);
        storedInVault = true;
        clientSecretStorage = 'keychain';
        hasClientSecret = true;
      } else if (parsed.data.allowPlaintextSecret) {
        clientSecretStorage = 'plain';
        hasClientSecret = true;
        plainClientSecret = parsed.data.clientSecret;
      } else {
        throw new KeychainUnavailableError();
      }
    }

    const client: Client = {
      schemaVersion: SCHEMA_VERSION,
      id,
      serverId: parsed.data.serverId,
      name: parsed.data.name,
      clientId: parsed.data.clientId,
      tokenAuthMethod: parsed.data.tokenAuthMethod,
      redirectUri: parsed.data.redirectUri,
      defaultScopes: parsed.data.defaultScopes,
      clientSecretStorage,
      hasClientSecret,
      ...(plainClientSecret !== undefined ? { plainClientSecret } : {}),
      createdAt: now,
      updatedAt: now,
    };

    try {
      const saved = await writeAtomicJson(this.paths.clientFile(id), clientSchema, client);
      return toClientDTO(saved);
    } catch (error) {
      if (storedInVault) {
        await this.vault.deleteSecret(id).catch(() => undefined);
      }
      throw error;
    }
  }

  async update(id: string, input: ClientUpdateInput): Promise<ClientDTO> {
    const validId = this.paths.validateId(id, 'clientId');
    const parsed = clientUpdateInputSchema.safeParse(input);
    if (!parsed.success) {
      throw new StorageValidationError(
        `Invalid ClientUpdateInput: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
        undefined,
        { cause: parsed.error },
      );
    }

    const filePath = this.paths.clientFile(validId);
    const existing = await readValidatedJson(filePath, clientSchema);
    if (existing === null) {
      throw new StorageNotFoundError(`Client "${validId}" not found`, filePath);
    }

    let nextStorage: ClientSecretStorage = existing.clientSecretStorage;
    let nextHasSecret = existing.hasClientSecret;
    let nextPlainSecret: string | undefined = existing.plainClientSecret;
    let shouldDeleteVaultEntry = false;

    if (parsed.data.clientSecret === null) {
      nextStorage = 'none';
      nextHasSecret = false;
      nextPlainSecret = undefined;
      shouldDeleteVaultEntry = true;
    } else if (parsed.data.clientSecret !== undefined) {
      if (this.vault.isKeychainAvailable()) {
        await this.vault.setSecret(validId, parsed.data.clientSecret);
        nextStorage = 'keychain';
        nextHasSecret = true;
        nextPlainSecret = undefined;
      } else {
        const allowPlain =
          parsed.data.allowPlaintextSecret ?? existing.clientSecretStorage === 'plain';
        if (!allowPlain) {
          throw new KeychainUnavailableError();
        }
        nextStorage = 'plain';
        nextHasSecret = true;
        nextPlainSecret = parsed.data.clientSecret;
        shouldDeleteVaultEntry = existing.clientSecretStorage === 'keychain';
      }
    }

    const { plainClientSecret: _previousPlain, ...existingWithoutPlain } = existing;
    const updated: Client = {
      ...existingWithoutPlain,
      ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
      ...(parsed.data.clientId !== undefined ? { clientId: parsed.data.clientId } : {}),
      ...(parsed.data.tokenAuthMethod !== undefined
        ? { tokenAuthMethod: parsed.data.tokenAuthMethod }
        : {}),
      ...(parsed.data.redirectUri !== undefined ? { redirectUri: parsed.data.redirectUri } : {}),
      ...(parsed.data.defaultScopes !== undefined
        ? { defaultScopes: parsed.data.defaultScopes }
        : {}),
      clientSecretStorage: nextStorage,
      hasClientSecret: nextHasSecret,
      ...(nextPlainSecret !== undefined ? { plainClientSecret: nextPlainSecret } : {}),
      updatedAt: new Date().toISOString(),
    };

    const saved = await writeAtomicJson(filePath, clientSchema, updated);
    if (shouldDeleteVaultEntry) {
      await this.vault.deleteSecret(validId);
    }

    return toClientDTO(saved);
  }

  async delete(id: string): Promise<void> {
    const validId = this.paths.validateId(id, 'clientId');
    const experiments = await this.experimentRepository.list(validId);
    for (const experiment of experiments) {
      await this.experimentRepository.delete(experiment.id);
    }
    await this.runRepository.deleteByFilter({ clientId: validId });
    await deleteFileIfExists(this.paths.clientFile(validId));
    await this.vault.deleteSecret(validId);
  }

  async revealSecret(id: string): Promise<ClientRevealSecretResult> {
    const validId = this.paths.validateId(id, 'clientId');
    const filePath = this.paths.clientFile(validId);
    const client = await readValidatedJson(filePath, clientSchema);
    if (client === null) {
      throw new StorageNotFoundError(`Client "${validId}" not found`, filePath);
    }

    if (client.clientSecretStorage === 'none') {
      return clientRevealSecretResultSchema.parse({
        clientSecret: null,
        storage: 'none',
      });
    }

    if (client.clientSecretStorage === 'plain') {
      return clientRevealSecretResultSchema.parse({
        clientSecret: client.plainClientSecret ?? null,
        storage: 'plain',
      });
    }

    const secret = await this.vault.getSecret(validId);
    if (secret === null) {
      throw new StorageCorruptFileError(
        `Client "${validId}" is configured for "keychain" storage, but no secret was found in secrets.vault`,
        this.paths.secretsVaultFile,
      );
    }

    return clientRevealSecretResultSchema.parse({
      clientSecret: secret,
      storage: 'keychain',
    });
  }
}
