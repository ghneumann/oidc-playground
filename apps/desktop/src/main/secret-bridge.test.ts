import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { KeychainUnavailableError, createWorkspaceStorage } from '@oidc-playground/storage';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type SafeStorageLike,
  SafeStorageSecretBridge,
  createSafeStorageSecretBridge,
} from './secret-bridge.js';

function createMockSafeStorage(options?: {
  available?: boolean;
  backend?: string;
}): SafeStorageLike {
  const available = options?.available ?? true;
  return {
    isEncryptionAvailable: vi.fn(() => available),
    encryptString: vi.fn((plainText: string) =>
      Buffer.from(`enc:${Buffer.from(plainText, 'utf8').toString('hex')}`, 'utf8'),
    ),
    decryptString: vi.fn((encrypted: Buffer) => {
      const text = encrypted.toString('utf8');
      if (!text.startsWith('enc:')) {
        throw new Error('Corrupt mock ciphertext');
      }
      return Buffer.from(text.slice(4), 'hex').toString('utf8');
    }),
    ...(options?.backend !== undefined
      ? { getSelectedStorageBackend: vi.fn(() => options.backend as string) }
      : {}),
  };
}

describe('SafeStorageSecretBridge', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        await rm(dir, { recursive: true, force: true });
      }
    }
  });

  it('encrypts and decrypts secrets round-trip when keychain is available', () => {
    const safeStorage = createMockSafeStorage({ available: true, backend: 'gnome_libsecret' });
    const bridge = createSafeStorageSecretBridge(safeStorage, { platform: 'linux' });

    expect(bridge.isKeychainAvailable()).toBe(true);

    const secret = 's3cr3t-value-with-unicode-🔐-&=/?';
    const ciphertext = bridge.encrypt(secret);
    expect(ciphertext).not.toContain(secret);
    expect(bridge.decrypt(ciphertext)).toBe(secret);

    const status = bridge.getKeychainStatus();
    expect(status).toEqual({
      available: true,
      backend: 'gnome_libsecret',
      warningMessage: null,
    });
  });

  it('reports warning and rejects encrypt/decrypt when keychain is unavailable', () => {
    const safeStorage = createMockSafeStorage({ available: false, backend: 'basic_text' });
    const bridge = new SafeStorageSecretBridge(safeStorage, { platform: 'linux' });

    expect(bridge.isKeychainAvailable()).toBe(false);
    expect(() => bridge.encrypt('my-secret')).toThrow(/keychain encryption is unavailable/i);
    expect(() => bridge.decrypt('YWJj')).toThrow(/keychain encryption is unavailable/i);

    const status = bridge.getKeychainStatus();
    expect(status.available).toBe(false);
    expect(status.backend).toBe('basic_text');
    expect(status.warningMessage).toMatch(/unavailable/i);
  });

  it('surfaces a warning when available backend is basic_text fallback', () => {
    const safeStorage = createMockSafeStorage({ available: true, backend: 'basic_text' });
    const bridge = createSafeStorageSecretBridge(safeStorage, { platform: 'linux' });

    const status = bridge.getKeychainStatus();
    expect(status.available).toBe(true);
    expect(status.backend).toBe('basic_text');
    expect(status.warningMessage).toMatch(/basic_text/i);
  });

  it('infers platform backend defaults on macOS and Windows when backend getter is absent', () => {
    const macBridge = createSafeStorageSecretBridge(createMockSafeStorage({ available: true }), {
      platform: 'darwin',
    });
    expect(macBridge.getKeychainStatus()).toEqual({
      available: true,
      backend: 'keychain',
      warningMessage: null,
    });

    const winBridge = createSafeStorageSecretBridge(createMockSafeStorage({ available: true }), {
      platform: 'win32',
    });
    expect(winBridge.getKeychainStatus()).toEqual({
      available: true,
      backend: 'dpapi',
      warningMessage: null,
    });
  });

  it('handles safeStorage.isEncryptionAvailable throwing gracefully', () => {
    const brokenSafeStorage: SafeStorageLike = {
      isEncryptionAvailable: () => {
        throw new Error('D-Bus unavailable');
      },
      encryptString: () => Buffer.alloc(0),
      decryptString: () => '',
    };

    const bridge = createSafeStorageSecretBridge(brokenSafeStorage, { platform: 'linux' });
    expect(bridge.isKeychainAvailable()).toBe(false);
    expect(bridge.getKeychainStatus().available).toBe(false);
  });

  it('integrates cleanly with WorkspaceStorage for encrypted and unavailable keychain paths', async () => {
    const workspaceDir = await mkdtemp(path.join(tmpdir(), 'oidc-secret-bridge-'));
    tempDirs.push(workspaceDir);

    const availableBridge = createSafeStorageSecretBridge(
      createMockSafeStorage({ available: true, backend: 'kwallet6' }),
      { platform: 'linux' },
    );
    const storage = createWorkspaceStorage({ workspaceDir, secretStore: availableBridge });

    const server = await storage.servers.create({
      name: 'Local IdP',
      issuerUrl: 'http://127.0.0.1:4900',
    });
    const client = await storage.clients.create({
      serverId: server.id,
      name: 'Confidential Client',
      clientId: 'conf-client',
      tokenAuthMethod: 'client_secret_basic',
      clientSecret: 'top-secret-value',
    });

    expect(client.hasClientSecret).toBe(true);
    expect(client.clientSecretStorage).toBe('keychain');
    expect('clientSecret' in client).toBe(false);
    expect('plainClientSecret' in client).toBe(false);

    const revealed = await storage.clients.revealSecret(client.id);
    expect(revealed).toEqual({ clientSecret: 'top-secret-value', storage: 'keychain' });

    const unavailableStorage = createWorkspaceStorage({
      workspaceDir,
      secretStore: createSafeStorageSecretBridge(createMockSafeStorage({ available: false }), {
        platform: 'linux',
      }),
    });

    await expect(
      unavailableStorage.clients.create({
        serverId: server.id,
        name: 'Blocked Client',
        clientId: 'blocked-client',
        tokenAuthMethod: 'client_secret_post',
        clientSecret: 'should-fail-without-opt-in',
      }),
    ).rejects.toBeInstanceOf(KeychainUnavailableError);
  });
});
