import { IPC_INVOKE_CHANNELS, type IpcInvokeChannel } from '@oidc-playground/shared';
import { describe, expect, it, vi } from 'vitest';
import { type OidcApiBridge, createApiClient, getErrorMessage } from './api.js';

describe('renderer api client', () => {
  it('routes every helper method to the matching IPC channel', async () => {
    const called: Array<{ channel: string; args: unknown[] }> = [];
    const invoke = vi.fn(async (channel: string, ...args: unknown[]) => {
      called.push({ channel, args });
      return undefined;
    }) as unknown as OidcApiBridge['invoke'];

    const on = vi.fn(() => () => undefined) as unknown as OidcApiBridge['on'];
    const api = createApiClient(() => ({ invoke, on }));

    const id = '11111111-1111-4111-8111-111111111111';
    const stepId = '22222222-2222-4222-8222-222222222222';

    await api.listServers();
    await api.getServer(id);
    await api.createServer({ name: 'IdP', issuerUrl: 'http://127.0.0.1:4900' });
    await api.updateServer(id, { name: 'IdP 2' });
    await api.deleteServer(id);
    await api.discoverServer(id);
    await api.previewServerDiscovery({
      issuerUrl: 'http://127.0.0.1:4900',
      allowInsecureTls: false,
    });
    await api.fetchServerJwks(id);

    await api.listClients(id);
    await api.getClient(id);
    await api.createClient({ serverId: id, name: 'App', clientId: 'app-1' });
    await api.updateClient(id, { name: 'App 2' });
    await api.deleteClient(id);
    await api.revealClientSecret(id);

    await api.listExperiments(id);
    await api.getExperiment(id);
    await api.createExperiment({ clientId: id, name: 'Exp 1' });
    await api.updateExperiment(id, { name: 'Exp 2' });
    await api.deleteExperiment(id);
    await api.duplicateExperiment(id, 'Copy');

    await api.listRuns({ experimentId: id });
    await api.getRun(id);
    await api.startRun({ experimentId: id, executionMode: 'auto' });
    await api.stepNextRun(id);
    await api.continueRun(id);
    await api.pauseRun(id);
    await api.deleteRun(id);
    await api.appendRunStep({
      runId: id,
      step: { type: 'userinfo', name: 'UserInfo', config: { method: 'GET' } },
    });
    await api.updatePendingRunStep({
      runId: id,
      runStepId: stepId,
      patch: { type: 'userinfo', name: 'UserInfo Updated' },
    });
    await api.removePendingRunStep({ runId: id, runStepId: stepId });

    await api.inspectJwt({ token: 'a.b.c' });
    await api.getKeychainStatus();
    await api.exportWorkspace(true);
    await api.importWorkspace(
      {
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        servers: [],
        clients: [],
        experiments: [],
      },
      { mode: 'merge' },
    );
    await api.openExternal('http://127.0.0.1:4900/authorize');
    await api.copyToClipboard('copied');

    const invokedChannels = new Set(called.map((entry) => entry.channel));
    for (const channel of IPC_INVOKE_CHANNELS) {
      expect(invokedChannels.has(channel)).toBe(true);
    }
    expect(invokedChannels.size).toBe(IPC_INVOKE_CHANNELS.length);
  });

  it('subscribes and unsubscribes via onRunUpdated', () => {
    const unsubscribe = vi.fn();
    const onRunUpdated = vi.fn(() => unsubscribe);
    const bridge: OidcApiBridge = {
      invoke: vi.fn() as unknown as OidcApiBridge['invoke'],
      on: vi.fn() as unknown as OidcApiBridge['on'],
      onRunUpdated,
    };

    const api = createApiClient(() => bridge);
    const listener = vi.fn();
    const stop = api.onRunUpdated(listener);

    expect(onRunUpdated).toHaveBeenCalledWith(listener);
    stop();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('falls back to bridge.on("run:updated") when onRunUpdated is absent', () => {
    const unsubscribe = vi.fn();
    const on = vi.fn(() => unsubscribe) as unknown as OidcApiBridge['on'];
    const bridge: OidcApiBridge = {
      invoke: vi.fn() as unknown as OidcApiBridge['invoke'],
      on,
    };

    const api = createApiClient(() => bridge);
    const listener = vi.fn();
    const stop = api.onRunUpdated(listener);

    expect(on).toHaveBeenCalledWith('run:updated', listener);
    stop();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('subscribes and unsubscribes via onServerUpdated', () => {
    const unsubscribe = vi.fn();
    const onServerUpdated = vi.fn(() => unsubscribe);
    const bridge: OidcApiBridge = {
      invoke: vi.fn() as unknown as OidcApiBridge['invoke'],
      on: vi.fn() as unknown as OidcApiBridge['on'],
      onServerUpdated,
    };

    const api = createApiClient(() => bridge);
    const listener = vi.fn();
    const stop = api.onServerUpdated(listener);

    expect(onServerUpdated).toHaveBeenCalledWith(listener);
    stop();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('falls back to bridge.on("server:updated") when onServerUpdated is absent', () => {
    const unsubscribe = vi.fn();
    const on = vi.fn(() => unsubscribe) as unknown as OidcApiBridge['on'];
    const bridge: OidcApiBridge = {
      invoke: vi.fn() as unknown as OidcApiBridge['invoke'],
      on,
    };

    const api = createApiClient(() => bridge);
    const listener = vi.fn();
    const stop = api.onServerUpdated(listener);

    expect(on).toHaveBeenCalledWith('server:updated', listener);
    stop();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('throws a clear error when preload bridge is unavailable', () => {
    const api = createApiClient(() => {
      throw new Error('window.oidcApi unavailable');
    });

    expect(() => api.listServers()).toThrow('window.oidcApi unavailable');
  });

  it('strips Electron IPC prefix in getErrorMessage', () => {
    const err = new Error("Error invoking remote method 'servers:discover': ECONNREFUSED");
    expect(getErrorMessage(err)).toBe('ECONNREFUSED');
    expect(getErrorMessage('Plain failure')).toBe('Plain failure');
  });

  it('keeps channel type safety aligned with IpcInvokeChannel', () => {
    const sample: IpcInvokeChannel = 'servers:list';
    expect(sample).toBe('servers:list');
  });
});
