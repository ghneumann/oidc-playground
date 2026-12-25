import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { SecretStore } from '@oidc-playground/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { KeychainUnavailableError, StorageCorruptFileError } from './errors.js';
import { createWorkspaceStorage } from './workspace-storage.js';

const SERVER_ID = '11111111-1111-4111-8111-111111111111';

function createMockSecretStore(initialAvailable = true): {
  store: SecretStore;
  setAvailable: (available: boolean) => void;
} {
  let available = initialAvailable;
  const prefix = 'vault-enc:';

  return {
    store: {
      isKeychainAvailable: () => available,
      encrypt: (plaintext: string) =>
        `${prefix}${Buffer.from(plaintext, 'utf8').toString('base64')}`,
      decrypt: (ciphertext: string) => {
        if (!ciphertext.startsWith(prefix)) {
          throw new Error('Invalid ciphertext prefix');
        }
        return Buffer.from(ciphertext.slice(prefix.length), 'base64').toString('utf8');
      },
    },
    setAvailable: (next: boolean) => {
      available = next;
    },
  };
}

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'oidc-storage-vault-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('SecretsVault and ClientRepository secret isolation', () => {
  it('stores secrets encrypted in secrets.vault for keychain mode and never exposes them in ClientDTO', async () => {
    const dir = await makeTempDir();
    const { store } = createMockSecretStore(true);
    const storage = createWorkspaceStorage({ workspaceDir: dir, secretStore: store });

    const created = await storage.clients.create({
      serverId: SERVER_ID,
      name: 'Confidential Client',
      clientId: 'conf-client',
      tokenAuthMethod: 'client_secret_basic',
      clientSecret: 'super-secret-value-123',
    });

    expect(created.hasClientSecret).toBe(true);
    expect(created.clientSecretStorage).toBe('keychain');
    expect('clientSecret' in created).toBe(false);
    expect('plainClientSecret' in created).toBe(false);

    const fetched = await storage.clients.getById(created.id);
    expect(fetched).toEqual(created);

    const listed = await storage.clients.list(SERVER_ID);
    expect(listed).toEqual([created]);

    // Raw client JSON file and vault file must not contain plaintext secret
    const rawClientJson = await readFile(storage.paths.clientFile(created.id), 'utf8');
    expect(rawClientJson).not.toContain('super-secret-value-123');
    expect(rawClientJson).not.toContain('plainClientSecret');

    const rawVaultJson = await readFile(storage.paths.secretsVaultFile, 'utf8');
    expect(rawVaultJson).not.toContain('super-secret-value-123');
    expect(JSON.parse(rawVaultJson).schemaVersion).toBe(1);

    const revealed = await storage.clients.revealSecret(created.id);
    expect(revealed).toEqual({
      clientSecret: 'super-secret-value-123',
      storage: 'keychain',
    });
  });

  it('rejects storing a secret when keychain is unavailable unless allowPlaintextSecret is true', async () => {
    const dir = await makeTempDir();
    const { store } = createMockSecretStore(false);
    const storage = createWorkspaceStorage({ workspaceDir: dir, secretStore: store });

    await expect(
      storage.clients.create({
        serverId: SERVER_ID,
        name: 'Blocked Client',
        clientId: 'blocked-client',
        tokenAuthMethod: 'client_secret_post',
        clientSecret: 'top-secret',
      }),
    ).rejects.toBeInstanceOf(KeychainUnavailableError);

    expect(await storage.clients.list()).toEqual([]);

    // Explicit opt-in plain mode succeeds while still stripping secret from DTOs
    const plainDto = await storage.clients.create({
      serverId: SERVER_ID,
      name: 'Plain Opt-In Client',
      clientId: 'plain-client',
      tokenAuthMethod: 'client_secret_post',
      clientSecret: 'explicit-plain-secret',
      allowPlaintextSecret: true,
    });

    expect(plainDto.hasClientSecret).toBe(true);
    expect(plainDto.clientSecretStorage).toBe('plain');
    expect('plainClientSecret' in plainDto).toBe(false);
    expect('clientSecret' in plainDto).toBe(false);

    expect(await storage.clients.revealSecret(plainDto.id)).toEqual({
      clientSecret: 'explicit-plain-secret',
      storage: 'plain',
    });

    // Updating a none-mode client with a secret still requires allowPlaintextSecret: true
    const publicDto = await storage.clients.create({
      serverId: SERVER_ID,
      name: 'Public Client',
      clientId: 'pub-client',
    });
    expect(publicDto.clientSecretStorage).toBe('none');
    expect(await storage.clients.revealSecret(publicDto.id)).toEqual({
      clientSecret: null,
      storage: 'none',
    });

    await expect(
      storage.clients.update(publicDto.id, { clientSecret: 'new-secret' }),
    ).rejects.toBeInstanceOf(KeychainUnavailableError);

    const updatedPlain = await storage.clients.update(publicDto.id, {
      clientSecret: 'new-secret',
      allowPlaintextSecret: true,
    });
    expect(updatedPlain.clientSecretStorage).toBe('plain');
    expect(await storage.clients.revealSecret(publicDto.id)).toEqual({
      clientSecret: 'new-secret',
      storage: 'plain',
    });
  });

  it('supports secret rotation, clearing, and detects missing vault entries', async () => {
    const dir = await makeTempDir();
    const { store } = createMockSecretStore(true);
    const storage = createWorkspaceStorage({ workspaceDir: dir, secretStore: store });

    const dto = await storage.clients.create({
      serverId: SERVER_ID,
      name: 'Rotating Client',
      clientId: 'rot-client',
      tokenAuthMethod: 'client_secret_basic',
      clientSecret: 'secret-v1',
    });

    // Undefined leaves secret unchanged
    await storage.clients.update(dto.id, { name: 'Rotating Client Renamed' });
    expect(await storage.clients.revealSecret(dto.id)).toEqual({
      clientSecret: 'secret-v1',
      storage: 'keychain',
    });

    // Rotate secret
    await storage.clients.update(dto.id, { clientSecret: 'secret-v2' });
    expect(await storage.clients.revealSecret(dto.id)).toEqual({
      clientSecret: 'secret-v2',
      storage: 'keychain',
    });

    // Clear secret removes vault entry
    const cleared = await storage.clients.update(dto.id, { clientSecret: null });
    expect(cleared.hasClientSecret).toBe(false);
    expect(cleared.clientSecretStorage).toBe('none');
    expect(await storage.vault.getSecret(dto.id)).toBeNull();
    expect(await storage.clients.revealSecret(dto.id)).toEqual({
      clientSecret: null,
      storage: 'none',
    });

    // Corrupt state: keychain client missing its vault entry
    await storage.clients.update(dto.id, { clientSecret: 'secret-v3' });
    await writeFile(
      storage.paths.secretsVaultFile,
      JSON.stringify({ schemaVersion: 1, entries: {} }),
      'utf8',
    );
    await expect(storage.clients.revealSecret(dto.id)).rejects.toBeInstanceOf(
      StorageCorruptFileError,
    );
  });
});
