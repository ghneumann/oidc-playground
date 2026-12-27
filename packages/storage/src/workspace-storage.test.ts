import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { type SecretStore, httpTraceSchema, runIndexSchema } from '@oidc-playground/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { StorageConstraintError, StorageValidationError } from './errors.js';
import { createWorkspaceStorage } from './workspace-storage.js';

function createMockSecretStore(): SecretStore {
  return {
    isKeychainAvailable: () => true,
    encrypt: (plaintext: string) => `enc:${Buffer.from(plaintext, 'utf8').toString('base64')}`,
    decrypt: (ciphertext: string) =>
      Buffer.from(ciphertext.slice('enc:'.length), 'base64').toString('utf8'),
  };
}

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'oidc-storage-repo-'));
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

describe('WorkspaceStorage repositories, runs/index.json, ad-hoc steps, and cascade deletes', () => {
  it('persists exact workspace directory layout and supports Server/Client/Experiment CRUD + duplicate', async () => {
    const dir = await makeTempDir();
    const storage = createWorkspaceStorage({
      workspaceDir: dir,
      secretStore: createMockSecretStore(),
    });

    const server = await storage.servers.create({
      name: 'Local Mock IdP',
      issuerUrl: 'http://127.0.0.1:4900',
      allowInsecureTls: false,
    });
    expect(existsSync(path.join(dir, 'servers', `${server.id}.json`))).toBe(true);

    const updatedServer = await storage.servers.update(server.id, {
      endpointsOverride: { token_endpoint: 'http://127.0.0.1:4900/oauth/token' },
      discoveryJson: { issuer: 'http://127.0.0.1:4900' },
      discoveryFetchedAt: '2026-12-25T10:00:00.000Z',
    });
    expect(updatedServer.endpointsOverride.token_endpoint).toBe(
      'http://127.0.0.1:4900/oauth/token',
    );

    const client = await storage.clients.create({
      serverId: server.id,
      name: 'Web App',
      clientId: 'web-app-1',
      tokenAuthMethod: 'client_secret_basic',
      clientSecret: 'client-secret-1',
    });
    expect(existsSync(path.join(dir, 'clients', `${client.id}.json`))).toBe(true);
    expect(existsSync(path.join(dir, 'secrets.vault'))).toBe(true);

    const authStepId = 'aaaaaaaa-1111-4111-8111-111111111111';
    const tokenStepId = 'bbbbbbbb-2222-4222-8222-222222222222';
    const experiment = await storage.experiments.create({
      clientId: client.id,
      name: 'Auth Code + PKCE',
      description: 'Baseline flow',
      defaultExecutionMode: 'step_by_step',
      steps: [
        {
          id: authStepId,
          name: 'Authorize',
          type: 'authorize',
          config: { pkceMode: 'S256', openMode: 'system_browser' },
        },
        {
          id: tokenStepId,
          name: 'Token Exchange',
          type: 'token_exchange',
          config: {
            code: { mode: 'from_context', fromStepId: authStepId },
            codeVerifier: { mode: 'from_context', fromStepId: authStepId },
          },
        },
      ],
    });
    expect(existsSync(path.join(dir, 'experiments', `${experiment.id}.json`))).toBe(true);

    // Duplicating must assign new step IDs and rewrite fromStepId references
    const duplicated = await storage.experiments.duplicate(experiment.id, 'Cloned Flow');
    expect(duplicated.id).not.toBe(experiment.id);
    expect(duplicated.name).toBe('Cloned Flow');
    expect(duplicated.steps).toHaveLength(2);
    const dupAuthStep = duplicated.steps[0];
    const dupTokenStep = duplicated.steps[1];
    expect(dupAuthStep?.id).not.toBe(authStepId);
    expect(dupTokenStep?.id).not.toBe(tokenStepId);
    if (dupTokenStep?.type === 'token_exchange') {
      expect(dupTokenStep.config.code).toEqual({
        mode: 'from_context',
        fromStepId: dupAuthStep?.id,
      });
    }
  });

  it('snapshots Runs, maintains runs/index.json without reading full run files on list(), and tracks step/context/trace updates', async () => {
    const dir = await makeTempDir();
    const storage = createWorkspaceStorage({
      workspaceDir: dir,
      secretStore: createMockSecretStore(),
    });

    const server = await storage.servers.create({
      name: 'IdP',
      issuerUrl: 'https://idp.example.test',
    });
    const client = await storage.clients.create({
      serverId: server.id,
      name: 'SPA',
      clientId: 'spa-client',
    });
    const authStepId = '11111111-aaaa-4aaa-8aaa-111111111111';
    const exp = await storage.experiments.create({
      clientId: client.id,
      name: 'PKCE Flow',
      steps: [
        {
          id: authStepId,
          name: 'Authorize',
          type: 'authorize',
          config: { scopes: 'openid profile' },
        },
        {
          name: 'Token Exchange',
          type: 'token_exchange',
          config: {
            code: { mode: 'from_context', fromStepId: authStepId },
            codeVerifier: { mode: 'from_context', fromStepId: authStepId },
          },
        },
      ],
    });

    const run = await storage.runs.createFromExperiment({ experimentId: exp.id });
    expect(existsSync(path.join(dir, 'runs', 'index.json'))).toBe(true);
    expect(existsSync(path.join(dir, 'runs', `${run.id}.json`))).toBe(true);
    expect(run.serverId).toBe(server.id);
    expect(run.clientId).toBe(client.id);
    expect(run.steps).toHaveLength(2);

    const runAuthStep = run.steps[0];
    const runTokenStep = run.steps[1];
    expect(runAuthStep?.origin).toBe('template');
    expect(runAuthStep?.experimentStepId).toBe(authStepId);
    if (runTokenStep?.type === 'token_exchange') {
      expect(runTokenStep.configSnapshot.code).toEqual({
        mode: 'from_context',
        fromStepId: runAuthStep?.id,
      });
    }

    // Mutating the parent experiment later must not mutate the Run snapshot
    await storage.experiments.update(exp.id, {
      steps: [],
      name: 'Edited Experiment',
    });
    const reloadedRun = await storage.runs.getById(run.id);
    expect(reloadedRun?.steps).toHaveLength(2);

    // Update step execution, context, trace, and status
    const trace = httpTraceSchema.parse({
      id: '99999999-9999-4999-8999-999999999999',
      runId: run.id,
      runStepId: runAuthStep?.id,
      seq: 1,
      method: 'GET',
      url: 'https://idp.example.test/authorize',
      requestHeaders: {},
      requestBody: null,
      responseStatus: 302,
      responseHeaders: { location: 'http://127.0.0.1:4815/callback?code=abc' },
      responseBody: null,
      durationMs: 12,
      createdAt: '2026-12-25T12:00:00.000Z',
    });

    await storage.runs.updateStepExecution(run.id, runAuthStep?.id ?? '', {
      status: 'running',
      startedAt: '2026-12-25T12:00:00.000Z',
    });
    await storage.runs.appendTrace(run.id, trace);
    await storage.runs.updateStepExecution(run.id, runAuthStep?.id ?? '', {
      status: 'succeeded',
      outputs: { code: 'abc', state: 'xyz', stateMatched: true },
      completedAt: '2026-12-25T12:00:01.000Z',
    });
    await storage.runs.updateContext(run.id, {
      code: 'abc',
      state: 'xyz',
      stepOutputs: {
        [runAuthStep?.id ?? '']: { code: 'abc', state: 'xyz', stateMatched: true },
      },
    });
    const completedRun = await storage.runs.updateRunStatus(
      run.id,
      'completed',
      '2026-12-25T12:00:05.000Z',
    );

    expect(completedRun.status).toBe('completed');
    expect(completedRun.traces).toHaveLength(1);
    expect(completedRun.steps[0]?.traceIds).toEqual([trace.id]);
    expect(completedRun.context.code).toBe('abc');

    // Verify runs/index.json reflects updated summary
    const rawIndex = JSON.parse(await readFile(path.join(dir, 'runs', 'index.json'), 'utf8'));
    const parsedIndex = runIndexSchema.parse(rawIndex);
    expect(parsedIndex.runs).toEqual([
      {
        id: run.id,
        experimentId: exp.id,
        clientId: client.id,
        serverId: server.id,
        status: 'completed',
        executionMode: 'auto',
        stepCount: 2,
        startedAt: run.startedAt,
        completedAt: '2026-12-25T12:00:05.000Z',
      },
    ]);

    // Verify list() reads ONLY runs/index.json (not individual run files)
    await writeFile(path.join(dir, 'runs', `${run.id}.json`), '{corrupt', 'utf8');
    const summaries = await storage.runs.list({ serverId: server.id });
    expect(summaries).toHaveLength(1);
    expect(summaries[0]?.id).toBe(run.id);
    await expect(storage.runs.getById(run.id)).rejects.toThrow();
  });

  it('supports appending, updating, and removing pending ad-hoc steps and rejects mutations to executed steps', async () => {
    const dir = await makeTempDir();
    const storage = createWorkspaceStorage({
      workspaceDir: dir,
      secretStore: createMockSecretStore(),
    });

    const server = await storage.servers.create({
      name: 'IdP',
      issuerUrl: 'https://idp.example.test',
    });
    const client = await storage.clients.create({
      serverId: server.id,
      name: 'App',
      clientId: 'app-1',
    });
    const exp = await storage.experiments.create({
      clientId: client.id,
      name: 'Single Step',
      steps: [{ name: 'Authorize', type: 'authorize', config: {} }],
    });

    let run = await storage.runs.createFromExperiment({ experimentId: exp.id });
    const templateStepId = run.steps[0]?.id ?? '';

    // Execute template step and mark run completed
    await storage.runs.updateStepExecution(run.id, templateStepId, {
      status: 'succeeded',
      completedAt: '2026-12-25T12:00:02.000Z',
    });
    run = await storage.runs.updateRunStatus(run.id, 'completed', '2026-12-25T12:00:02.000Z');

    // Executed step cannot be modified or removed
    await expect(
      storage.runs.updatePendingStep({
        runId: run.id,
        runStepId: templateStepId,
        patch: { type: 'authorize', name: 'Tampered' },
      }),
    ).rejects.toBeInstanceOf(StorageConstraintError);

    await expect(
      storage.runs.removePendingStep({
        runId: run.id,
        runStepId: templateStepId,
      }),
    ).rejects.toBeInstanceOf(StorageConstraintError);

    await expect(
      storage.runs.updateStepExecution(run.id, templateStepId, {
        status: 'failed',
      }),
    ).rejects.toBeInstanceOf(StorageConstraintError);

    // Append ad-hoc step onto completed run -> transitions run back to paused
    run = await storage.runs.appendAdHocStep({
      runId: run.id,
      step: {
        name: 'Ad-hoc UserInfo',
        type: 'userinfo',
        config: { method: 'GET', accessToken: { mode: 'from_context' } },
      },
    });
    expect(run.status).toBe('paused');
    expect(run.completedAt).toBeNull();
    expect(run.steps).toHaveLength(2);

    const adHocStep = run.steps[1];
    expect(adHocStep?.origin).toBe('ad_hoc');
    expect(adHocStep?.experimentStepId).toBeNull();
    expect(adHocStep?.status).toBe('pending');
    expect(adHocStep?.position).toBe(1);

    // Reject mismatched type patch
    await expect(
      storage.runs.updatePendingStep({
        runId: run.id,
        runStepId: adHocStep?.id ?? '',
        patch: { type: 'token_refresh', name: 'Wrong Type' },
      }),
    ).rejects.toBeInstanceOf(StorageValidationError);

    // Update pending ad-hoc step
    run = await storage.runs.updatePendingStep({
      runId: run.id,
      runStepId: adHocStep?.id ?? '',
      patch: {
        type: 'userinfo',
        name: 'Updated UserInfo',
        continueOnError: true,
        config: { method: 'POST', accessToken: { mode: 'omit' } },
      },
    });
    expect(run.steps[1]?.name).toBe('Updated UserInfo');
    expect(run.steps[1]?.continueOnError).toBe(true);
    if (run.steps[1]?.type === 'userinfo') {
      expect(run.steps[1].configSnapshot.method).toBe('POST');
      expect(run.steps[1].configSnapshot.accessToken).toEqual({ mode: 'omit' });
    }

    // Append another ad-hoc step, remove the first ad-hoc step, and verify position re-indexing & runs/index.json stepCount
    run = await storage.runs.appendAdHocStep({
      runId: run.id,
      step: { name: 'Second Ad-hoc', type: 'token_refresh', config: {} },
    });
    expect(run.steps).toHaveLength(3);

    run = await storage.runs.removePendingStep({
      runId: run.id,
      runStepId: adHocStep?.id ?? '',
    });
    expect(run.steps).toHaveLength(2);
    expect(run.steps[0]?.position).toBe(0);
    expect(run.steps[1]?.position).toBe(1);
    expect(run.steps[1]?.name).toBe('Second Ad-hoc');

    const summaries = await storage.runs.list();
    expect(summaries[0]?.stepCount).toBe(2);
    expect(summaries[0]?.status).toBe('paused');

    // Clean-cut ADR 006: 'cancelled' is rejected and active steps can revert cleanly to 'pending'
    await expect(storage.runs.updateRunStatus(run.id, 'cancelled' as never)).rejects.toBeInstanceOf(
      StorageValidationError,
    );

    const pendingStepId = run.steps[1]?.id ?? '';
    await storage.runs.updateStepExecution(run.id, pendingStepId, {
      status: 'running',
      startedAt: '2026-12-25T12:01:00.000Z',
    });
    const reverted = await storage.runs.updateStepExecution(run.id, pendingStepId, {
      status: 'pending',
      startedAt: null,
      completedAt: null,
      inputsResolved: null,
      outputs: null,
      errorMessage: null,
      traceIds: [],
    });
    expect(reverted.steps[1]?.status).toBe('pending');
    expect(reverted.steps[1]?.startedAt).toBeNull();
  });

  it('executes cascade deletes across Server -> Clients -> Experiments -> Runs + vault secret cleanup without affecting sibling servers', async () => {
    const dir = await makeTempDir();
    const storage = createWorkspaceStorage({
      workspaceDir: dir,
      secretStore: createMockSecretStore(),
    });

    const serverA = await storage.servers.create({
      name: 'Server A',
      issuerUrl: 'https://a.example.test',
    });
    const serverB = await storage.servers.create({
      name: 'Server B',
      issuerUrl: 'https://b.example.test',
    });

    const clientA1 = await storage.clients.create({
      serverId: serverA.id,
      name: 'Client A1',
      clientId: 'a1',
      tokenAuthMethod: 'client_secret_basic',
      clientSecret: 'secret-a1',
    });
    const clientA2 = await storage.clients.create({
      serverId: serverA.id,
      name: 'Client A2',
      clientId: 'a2',
      tokenAuthMethod: 'client_secret_post',
      clientSecret: 'secret-a2',
    });
    const clientB1 = await storage.clients.create({
      serverId: serverB.id,
      name: 'Client B1',
      clientId: 'b1',
      tokenAuthMethod: 'client_secret_basic',
      clientSecret: 'secret-b1',
    });

    const expA1 = await storage.experiments.create({ clientId: clientA1.id, name: 'Exp A1' });
    const expA2 = await storage.experiments.create({ clientId: clientA2.id, name: 'Exp A2' });
    const expB1 = await storage.experiments.create({ clientId: clientB1.id, name: 'Exp B1' });

    const runA1 = await storage.runs.createFromExperiment({ experimentId: expA1.id });
    const runA2 = await storage.runs.createFromExperiment({ experimentId: expA2.id });
    const runB1 = await storage.runs.createFromExperiment({ experimentId: expB1.id });

    // Deleting Client A1 cascades to Exp A1 + Run A1 + Client A1 vault secret, keeping A2 & B1
    await storage.clients.delete(clientA1.id);
    expect(await storage.clients.getById(clientA1.id)).toBeNull();
    expect(await storage.experiments.getById(expA1.id)).toBeNull();
    expect(await storage.runs.getById(runA1.id)).toBeNull();
    expect(await storage.vault.getSecret(clientA1.id)).toBeNull();
    expect(await storage.vault.getSecret(clientA2.id)).toBe('secret-a2');

    // Deleting Server A cascades to Client A2 + Exp A2 + Run A2 + Client A2 vault secret, keeping Server B intact
    await storage.servers.delete(serverA.id);
    expect(await storage.servers.getById(serverA.id)).toBeNull();
    expect(await storage.clients.getById(clientA2.id)).toBeNull();
    expect(await storage.experiments.getById(expA2.id)).toBeNull();
    expect(await storage.runs.getById(runA2.id)).toBeNull();
    expect(await storage.vault.getSecret(clientA2.id)).toBeNull();

    // Server B & its descendants remain intact
    expect(await storage.servers.getById(serverB.id)).not.toBeNull();
    expect(await storage.clients.getById(clientB1.id)).not.toBeNull();
    expect(await storage.experiments.getById(expB1.id)).not.toBeNull();
    expect(await storage.runs.getById(runB1.id)).not.toBeNull();
    expect(await storage.vault.getSecret(clientB1.id)).toBe('secret-b1');

    const remainingRuns = await storage.runs.list();
    expect(remainingRuns.map((r) => r.id)).toEqual([runB1.id]);
  });

  it('persists discovery on create and invalidates stale discovery/jwks caches on update', async () => {
    const dir = await makeTempDir();
    const storage = createWorkspaceStorage({
      workspaceDir: dir,
      secretStore: createMockSecretStore(),
    });

    const discoveryA = {
      issuer: 'https://issuer-a.example.test',
      jwks_uri: 'https://issuer-a.example.test/jwks.json',
    };
    const discoveryB = {
      issuer: 'https://issuer-b.example.test',
      jwks_uri: 'https://issuer-b.example.test/jwks.json',
    };
    const jwksA = { keys: [{ kty: 'RSA', kid: 'kid-a', alg: 'RS256', use: 'sig' }] };
    const jwksTs = '2026-12-26T08:00:00.000Z';
    const discoveryTs = '2026-12-26T07:00:00.000Z';

    // create: discovery omitted -> both null
    const plain = await storage.servers.create({
      name: 'Plain Server',
      issuerUrl: 'https://plain.example.test',
    });
    expect(plain.discoveryJson).toBeNull();
    expect(plain.discoveryFetchedAt).toBeNull();

    // create: discoveryJson null with discoveryFetchedAt provided -> both null
    const nullDisc = await storage.servers.create({
      name: 'Null Disc Server',
      issuerUrl: 'https://null.example.test',
      discoveryJson: null,
      discoveryFetchedAt: discoveryTs,
    });
    expect(nullDisc.discoveryJson).toBeNull();
    expect(nullDisc.discoveryFetchedAt).toBeNull();

    // create: discoveryJson provided without discoveryFetchedAt -> defaults fetchedAt to now
    const withDiscAutoTs = await storage.servers.create({
      name: 'Auto Timestamp Server',
      issuerUrl: discoveryA.issuer,
      discoveryJson: discoveryA,
    });
    expect(withDiscAutoTs.discoveryJson).toEqual(discoveryA);
    expect(withDiscAutoTs.discoveryFetchedAt).not.toBeNull();

    // create: discoveryJson provided with explicit discoveryFetchedAt -> persists exact timestamp
    let server = await storage.servers.create({
      name: 'Explicit Timestamp Server',
      issuerUrl: discoveryA.issuer,
      discoveryJson: discoveryA,
      discoveryFetchedAt: discoveryTs,
    });
    expect(server.discoveryFetchedAt).toBe(discoveryTs);

    server = await storage.servers.update(server.id, {
      jwksJson: jwksA,
      jwksFetchedAt: jwksTs,
    });
    expect(server.jwksJson).toEqual(jwksA);
    expect(server.jwksFetchedAt).toBe(jwksTs);

    // Non-cache updates preserve discovery and JWKS
    server = await storage.servers.update(server.id, {
      name: 'Renamed Server',
      allowInsecureTls: true,
    });
    expect(server.discoveryJson).toEqual(discoveryA);
    expect(server.discoveryFetchedAt).toBe(discoveryTs);
    expect(server.jwksJson).toEqual(jwksA);
    expect(server.jwksFetchedAt).toBe(jwksTs);

    // Re-discovery with same effective jwks_uri and omitted discoveryFetchedAt -> defaults fetchedAt, preserves JWKS
    server = await storage.servers.update(server.id, {
      discoveryJson: { ...discoveryA, authorization_endpoint: `${discoveryA.issuer}/auth` },
    });
    expect(server.discoveryFetchedAt).not.toBe(discoveryTs);
    expect(server.jwksJson).toEqual(jwksA);
    expect(server.jwksFetchedAt).toBe(jwksTs);

    // Setting jwks_uri override to same URL as discovered preserves JWKS
    server = await storage.servers.update(server.id, {
      endpointsOverride: { jwks_uri: discoveryA.jwks_uri },
    });
    expect(server.jwksJson).toEqual(jwksA);
    expect(server.jwksFetchedAt).toBe(jwksTs);

    // Changing issuerUrl with an explicit jwks_uri override clears discovery but PRESERVES JWKS
    server = await storage.servers.update(server.id, {
      issuerUrl: discoveryB.issuer,
    });
    expect(server.discoveryJson).toBeNull();
    expect(server.discoveryFetchedAt).toBeNull();
    expect(server.jwksJson).toEqual(jwksA);
    expect(server.jwksFetchedAt).toBe(jwksTs);

    // Changing endpointsOverride.jwks_uri clears JWKS
    server = await storage.servers.update(server.id, {
      endpointsOverride: { jwks_uri: 'https://override.example.test/jwks.json' },
    });
    expect(server.jwksJson).toBeNull();
    expect(server.jwksFetchedAt).toBeNull();

    // Seed discovery + JWKS again, then change issuerUrl without override -> clears both discovery and JWKS
    server = await storage.servers.update(server.id, {
      issuerUrl: discoveryA.issuer,
      discoveryJson: discoveryA,
      discoveryFetchedAt: discoveryTs,
      endpointsOverride: {},
      jwksJson: jwksA,
      jwksFetchedAt: jwksTs,
    });
    server = await storage.servers.update(server.id, {
      issuerUrl: discoveryB.issuer,
    });
    expect(server.discoveryJson).toBeNull();
    expect(server.discoveryFetchedAt).toBeNull();
    expect(server.jwksJson).toBeNull();
    expect(server.jwksFetchedAt).toBeNull();

    // Re-discovery changing jwks_uri clears JWKS
    server = await storage.servers.update(server.id, {
      discoveryJson: discoveryA,
      discoveryFetchedAt: discoveryTs,
      jwksJson: jwksA,
      jwksFetchedAt: jwksTs,
    });
    server = await storage.servers.update(server.id, {
      discoveryJson: discoveryB,
      discoveryFetchedAt: '2026-12-26T09:00:00.000Z',
    });
    expect(server.discoveryJson).toEqual(discoveryB);
    expect(server.jwksJson).toBeNull();
    expect(server.jwksFetchedAt).toBeNull();

    // Clearing endpointsOverride.jwks_uri back to different discovered jwks_uri clears JWKS
    server = await storage.servers.update(server.id, {
      endpointsOverride: { jwks_uri: 'https://custom-jwks.example.test/jwks.json' },
      jwksJson: jwksA,
      jwksFetchedAt: jwksTs,
    });
    server = await storage.servers.update(server.id, {
      endpointsOverride: {},
    });
    expect(server.jwksJson).toBeNull();
    expect(server.jwksFetchedAt).toBeNull();

    // Explicitly setting discoveryJson: null clears discoveryFetchedAt (and JWKS if effective jwks_uri becomes null)
    server = await storage.servers.update(server.id, {
      discoveryJson: discoveryB,
      discoveryFetchedAt: discoveryTs,
      jwksJson: jwksA,
      jwksFetchedAt: jwksTs,
    });
    server = await storage.servers.update(server.id, {
      discoveryJson: null,
    });
    expect(server.discoveryJson).toBeNull();
    expect(server.discoveryFetchedAt).toBeNull();
    expect(server.jwksJson).toBeNull();
    expect(server.jwksFetchedAt).toBeNull();

    // Explicitly setting jwksJson: null clears jwksFetchedAt
    server = await storage.servers.update(server.id, {
      discoveryJson: discoveryB,
      discoveryFetchedAt: discoveryTs,
      jwksJson: jwksA,
      jwksFetchedAt: jwksTs,
    });
    server = await storage.servers.update(server.id, {
      jwksJson: null,
    });
    expect(server.jwksJson).toBeNull();
    expect(server.jwksFetchedAt).toBeNull();
    expect(server.discoveryJson).toEqual(discoveryB);
  });
});
