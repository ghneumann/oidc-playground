import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  REDACTED_SECRET_MARKER,
  type SecretStore,
  type WorkspaceExport,
} from '@oidc-playground/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { StorageValidationError } from './errors.js';
import { createWorkspaceStorage } from './workspace-storage.js';

function createMockSecretStore(available = true): SecretStore {
  return {
    isKeychainAvailable: () => available,
    encrypt: (plaintext: string) => `enc:${Buffer.from(plaintext, 'utf8').toString('base64')}`,
    decrypt: (ciphertext: string) =>
      Buffer.from(ciphertext.slice('enc:'.length), 'base64').toString('utf8'),
  };
}

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'oidc-storage-portability-'));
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

describe('Workspace export and import', () => {
  it('redacts client secrets on export and restores entities cleanly into a fresh workspace', async () => {
    const sourceDir = await makeTempDir();
    const targetDir = await makeTempDir();

    const source = createWorkspaceStorage({
      workspaceDir: sourceDir,
      secretStore: createMockSecretStore(true),
    });

    const server = await source.servers.create({
      name: 'Auth0 Sandbox',
      issuerUrl: 'https://sandbox.example.test',
    });
    const keychainClient = await source.clients.create({
      serverId: server.id,
      name: 'Confidential Keychain',
      clientId: 'conf-keychain',
      tokenAuthMethod: 'client_secret_basic',
      clientSecret: 'super-secret-keychain',
    });
    const publicClient = await source.clients.create({
      serverId: server.id,
      name: 'Public SPA',
      clientId: 'public-spa',
      tokenAuthMethod: 'none',
    });
    const experiment = await source.experiments.create({
      clientId: keychainClient.id,
      name: 'Code Flow',
      steps: [{ name: 'Authorize', type: 'authorize', config: {} }],
    });
    const run = await source.runs.createFromExperiment({ experimentId: experiment.id });

    // Default export omits runs and redacts secrets
    const exportedNoRuns = await source.exportWorkspace();
    expect(exportedNoRuns.runs).toBeUndefined();
    expect(JSON.stringify(exportedNoRuns)).not.toContain('super-secret-keychain');

    const exportedKeychainClient = exportedNoRuns.clients.find((c) => c.id === keychainClient.id);
    const exportedPublicClient = exportedNoRuns.clients.find((c) => c.id === publicClient.id);
    expect(exportedKeychainClient?.clientSecret).toBe(REDACTED_SECRET_MARKER);
    expect(exportedPublicClient?.clientSecret).toBeNull();

    // Export with runs
    const exportedWithRuns = await source.exportWorkspace({ includeRuns: true });
    expect(exportedWithRuns.runs).toHaveLength(1);

    // Import into target workspace
    const target = createWorkspaceStorage({
      workspaceDir: targetDir,
      secretStore: createMockSecretStore(true),
    });

    const result = await target.importWorkspace(exportedWithRuns, { mode: 'replace' });
    expect(result).toEqual({
      serversImported: 1,
      clientsImported: 2,
      experimentsImported: 1,
      runsImported: 1,
      redactedClientIds: [keychainClient.id],
    });

    const importedClient = await target.clients.getById(keychainClient.id);
    expect(importedClient?.hasClientSecret).toBe(false);
    expect(importedClient?.clientSecretStorage).toBe('none');
    expect(await target.clients.revealSecret(keychainClient.id)).toEqual({
      clientSecret: null,
      storage: 'none',
    });

    const importedRun = await target.runs.getById(run.id);
    expect(importedRun?.id).toBe(run.id);
    expect(await target.runs.list()).toHaveLength(1);
  });

  it('preserves existing local secrets in merge mode and replaces everything in replace mode', async () => {
    const dir = await makeTempDir();
    const storage = createWorkspaceStorage({
      workspaceDir: dir,
      secretStore: createMockSecretStore(true),
    });

    const server = await storage.servers.create({
      name: 'Existing Server',
      issuerUrl: 'https://existing.example.test',
    });
    const client = await storage.clients.create({
      serverId: server.id,
      name: 'Original Name',
      clientId: 'client-1',
      tokenAuthMethod: 'client_secret_post',
      clientSecret: 'keep-this-local-secret',
    });

    const exported = await storage.exportWorkspace();
    const updatedExport: WorkspaceExport = {
      ...exported,
      clients: exported.clients.map((c) =>
        c.id === client.id ? { ...c, name: 'Merged Name' } : c,
      ),
    };

    // Merge preserves existing secret in vault while updating client metadata
    const mergeResult = await storage.importWorkspace(updatedExport, { mode: 'merge' });
    expect(mergeResult.redactedClientIds).toEqual([]);
    const mergedClient = await storage.clients.getById(client.id);
    expect(mergedClient?.name).toBe('Merged Name');
    expect(mergedClient?.hasClientSecret).toBe(true);
    expect(await storage.clients.revealSecret(client.id)).toEqual({
      clientSecret: 'keep-this-local-secret',
      storage: 'keychain',
    });

    // Invalid import payload in replace mode must fail BEFORE deleting existing workspace
    await expect(
      storage.importWorkspace({ invalid: true } as unknown as WorkspaceExport, {
        mode: 'replace',
      }),
    ).rejects.toBeInstanceOf(StorageValidationError);
    expect(await storage.servers.getById(server.id)).not.toBeNull();

    // Valid replace wipes previous workspace entities and secrets
    const otherServerId = '99999999-9999-4999-8999-999999999999';
    const replaceExport: WorkspaceExport = {
      schemaVersion: 1,
      exportedAt: '2026-12-25T14:00:00.000Z',
      servers: [
        {
          schemaVersion: 1,
          id: otherServerId,
          name: 'Replacement Server',
          issuerUrl: 'https://replacement.example.test',
          discoveryJson: null,
          discoveryFetchedAt: null,
          endpointsOverride: {},
          jwksJson: null,
          jwksFetchedAt: null,
          allowInsecureTls: false,
          createdAt: '2026-12-25T14:00:00.000Z',
          updatedAt: '2026-12-25T14:00:00.000Z',
        },
      ],
      clients: [],
      experiments: [],
    };
    await storage.importWorkspace(replaceExport, { mode: 'replace' });
    expect(await storage.servers.getById(server.id)).toBeNull();
    expect(await storage.clients.getById(client.id)).toBeNull();
    expect(await storage.vault.getSecret(client.id)).toBeNull();
    expect(await storage.servers.getById(otherServerId)).not.toBeNull();
  });
});
