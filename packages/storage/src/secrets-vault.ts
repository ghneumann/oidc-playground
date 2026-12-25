import {
  SCHEMA_VERSION,
  type SchemaVersion,
  type SecretStore,
  schemaVersionSchema,
  uuidSchema,
} from '@oidc-playground/shared';
import {
  type KeyedLock,
  type SchemaParseResult,
  type SchemaValidationIssue,
  type ValidatableSchema,
  deleteFileIfExists,
  readValidatedJson,
  writeAtomicJson,
} from './atomic-json.js';
import { KeychainUnavailableError, StorageError, StorageValidationError } from './errors.js';

export interface SecretsVaultDocument {
  schemaVersion: SchemaVersion;
  entries: Record<string, string>;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Schema validator for `secrets.vault` using `@oidc-playground/shared` field schemas.
 */
export const secretsVaultSchema: ValidatableSchema<SecretsVaultDocument> = {
  safeParse(input: unknown): SchemaParseResult<SecretsVaultDocument> {
    if (!isPlainRecord(input)) {
      return {
        success: false,
        error: { issues: [{ path: [], message: 'Expected secrets.vault object' }] },
      };
    }

    const issues: SchemaValidationIssue[] = [];
    for (const key of Object.keys(input)) {
      if (key !== 'schemaVersion' && key !== 'entries') {
        issues.push({ path: [key], message: `Unrecognized key "${key}"` });
      }
    }

    const versionResult = schemaVersionSchema.safeParse(input.schemaVersion);
    if (!versionResult.success) {
      issues.push({ path: ['schemaVersion'], message: 'Expected schemaVersion to equal 1' });
    }

    if (!isPlainRecord(input.entries)) {
      issues.push({ path: ['entries'], message: 'Expected entries object' });
      return { success: false, error: { issues } };
    }

    const validatedEntries: Record<string, string> = {};
    for (const [clientId, ciphertext] of Object.entries(input.entries)) {
      if (!uuidSchema.safeParse(clientId).success) {
        issues.push({ path: ['entries', clientId], message: 'Entry key must be a valid UUID' });
        continue;
      }
      if (typeof ciphertext !== 'string') {
        issues.push({ path: ['entries', clientId], message: 'Entry value must be a string' });
        continue;
      }
      validatedEntries[clientId] = ciphertext;
    }

    if (issues.length > 0 || !versionResult.success) {
      return { success: false, error: { issues } };
    }

    return {
      success: true,
      data: {
        schemaVersion: versionResult.data,
        entries: validatedEntries,
      },
    };
  },
};

/**
 * Persists encrypted client secrets in `secrets.vault` using an injected `SecretStore`.
 */
export class SecretsVault {
  constructor(
    private readonly vaultFilePath: string,
    private readonly secretStore: SecretStore,
    private readonly lock: KeyedLock,
  ) {}

  isKeychainAvailable(): boolean {
    return this.secretStore.isKeychainAvailable();
  }

  async getSecret(clientId: string): Promise<string | null> {
    const validClientId = this.validateClientId(clientId);
    const vault = await readValidatedJson(this.vaultFilePath, secretsVaultSchema);
    if (vault === null) {
      return null;
    }

    const ciphertext = vault.entries[validClientId];
    if (ciphertext === undefined) {
      return null;
    }

    if (!this.secretStore.isKeychainAvailable()) {
      throw new KeychainUnavailableError(
        `OS keychain encryption is unavailable; cannot decrypt stored secret for client "${validClientId}".`,
      );
    }

    try {
      return await this.secretStore.decrypt(ciphertext);
    } catch (error) {
      throw new StorageError(
        `Failed to decrypt secret for client "${validClientId}"`,
        'SECRET_DECRYPT_ERROR',
        this.vaultFilePath,
        { cause: error },
      );
    }
  }

  async setSecret(clientId: string, plaintext: string): Promise<void> {
    const validClientId = this.validateClientId(clientId);
    if (typeof plaintext !== 'string' || plaintext.length === 0) {
      throw new StorageValidationError('clientSecret must be a non-empty string');
    }
    if (!this.secretStore.isKeychainAvailable()) {
      throw new KeychainUnavailableError();
    }

    let ciphertext: string;
    try {
      ciphertext = await this.secretStore.encrypt(plaintext);
    } catch (error) {
      throw new StorageError(
        `Failed to encrypt secret for client "${validClientId}"`,
        'SECRET_ENCRYPT_ERROR',
        this.vaultFilePath,
        { cause: error },
      );
    }

    await this.lock.run(this.vaultFilePath, async () => {
      const current = (await readValidatedJson(this.vaultFilePath, secretsVaultSchema)) ?? {
        schemaVersion: SCHEMA_VERSION,
        entries: {},
      };
      const updated: SecretsVaultDocument = {
        schemaVersion: SCHEMA_VERSION,
        entries: {
          ...current.entries,
          [validClientId]: ciphertext,
        },
      };
      await writeAtomicJson(this.vaultFilePath, secretsVaultSchema, updated);
    });
  }

  async deleteSecret(clientId: string): Promise<void> {
    await this.deleteSecrets([clientId]);
  }

  async deleteSecrets(clientIds: readonly string[]): Promise<void> {
    if (clientIds.length === 0) {
      return;
    }
    const validIds = clientIds.map((id) => this.validateClientId(id));

    await this.lock.run(this.vaultFilePath, async () => {
      const current = await readValidatedJson(this.vaultFilePath, secretsVaultSchema);
      if (current === null) {
        return;
      }

      let changed = false;
      const nextEntries = { ...current.entries };
      for (const id of validIds) {
        if (id in nextEntries) {
          delete nextEntries[id];
          changed = true;
        }
      }

      if (!changed) {
        return;
      }

      await writeAtomicJson(this.vaultFilePath, secretsVaultSchema, {
        schemaVersion: SCHEMA_VERSION,
        entries: nextEntries,
      });
    });
  }

  async clear(): Promise<void> {
    await this.lock.run(this.vaultFilePath, async () => {
      await deleteFileIfExists(this.vaultFilePath);
    });
  }

  private validateClientId(clientId: string): string {
    const parsed = uuidSchema.safeParse(clientId);
    if (!parsed.success) {
      throw new StorageValidationError(`Invalid clientId "${clientId}": expected a valid UUID`);
    }
    return parsed.data;
  }
}
