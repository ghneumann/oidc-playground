import type { ClientDTO, Experiment, Server } from '@oidc-playground/shared';
import { describe, expect, it } from 'vitest';
import {
  SIDEBAR_COLLAPSED_STORAGE_KEY,
  buildServerClientTree,
  buildWorkspaceTree,
  getNextDefaultExperimentName,
  readSidebarCollapsed,
  writeSidebarCollapsed,
} from './tree-utils.js';

const NOW = '2026-01-01T00:00:00.000Z';

const SERVER_1: Server = {
  schemaVersion: 1,
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Local Mock IdP',
  issuerUrl: 'http://127.0.0.1:4900',
  discoveryJson: null,
  discoveryFetchedAt: null,
  endpointsOverride: {},
  jwksJson: null,
  jwksFetchedAt: null,
  allowInsecureTls: false,
  createdAt: NOW,
  updatedAt: NOW,
};

const SERVER_2: Server = {
  schemaVersion: 1,
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Keycloak Staging',
  issuerUrl: 'https://sso.example.com/realms/dev',
  discoveryJson: null,
  discoveryFetchedAt: null,
  endpointsOverride: {},
  jwksJson: null,
  jwksFetchedAt: null,
  allowInsecureTls: false,
  createdAt: NOW,
  updatedAt: NOW,
};

const CLIENT_1: ClientDTO = {
  schemaVersion: 1,
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  serverId: SERVER_1.id,
  name: 'SPA Public',
  clientId: 'spa-pkce',
  tokenAuthMethod: 'none',
  redirectUri: 'http://127.0.0.1:4815/callback',
  defaultScopes: 'openid profile',
  clientSecretStorage: 'none',
  hasClientSecret: false,
  createdAt: NOW,
  updatedAt: NOW,
};

const CLIENT_2: ClientDTO = {
  schemaVersion: 1,
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  serverId: SERVER_2.id,
  name: 'Backend API',
  clientId: 'backend-confidential',
  tokenAuthMethod: 'client_secret_basic',
  redirectUri: 'http://127.0.0.1:4815/callback',
  defaultScopes: 'openid',
  clientSecretStorage: 'keychain',
  hasClientSecret: true,
  createdAt: NOW,
  updatedAt: NOW,
};

const EXP_1: Experiment = {
  schemaVersion: 1,
  id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  clientId: CLIENT_1.id,
  name: 'PKCE Happy Path',
  description: 'Standard authorization code flow',
  defaultExecutionMode: 'auto',
  steps: [],
  createdAt: NOW,
  updatedAt: NOW,
};

const EXP_2: Experiment = {
  schemaVersion: 1,
  id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  clientId: CLIENT_1.id,
  name: 'Invalid Verifier Negative Test',
  description: 'Tests PKCE enforcement',
  defaultExecutionMode: 'step_by_step',
  steps: [],
  createdAt: NOW,
  updatedAt: NOW,
};

const SERVERS: Server[] = [SERVER_1, SERVER_2];
const CLIENTS: ClientDTO[] = [CLIENT_1, CLIENT_2];
const EXPERIMENTS: Experiment[] = [EXP_1, EXP_2];

describe('workspace tree utils', () => {
  it('builds complete hierarchy when search query is empty', () => {
    const tree = buildWorkspaceTree(SERVERS, CLIENTS, EXPERIMENTS, '');
    expect(tree).toHaveLength(2);
    expect(tree[0]?.clients[0]?.experiments).toHaveLength(2);
    expect(tree[1]?.clients[0]?.experiments).toHaveLength(0);
  });

  it('filters down to matching experiment while keeping ancestor server and client', () => {
    const tree = buildWorkspaceTree(SERVERS, CLIENTS, EXPERIMENTS, 'negative');
    expect(tree).toHaveLength(1);
    expect(tree[0]?.server.id).toBe(SERVER_1.id);
    expect(tree[0]?.clients).toHaveLength(1);
    expect(tree[0]?.clients[0]?.experiments.map((e) => e.id)).toEqual([EXP_2.id]);
  });

  it('matches server issuerUrl or clientId and preserves subtree', () => {
    const byIssuer = buildWorkspaceTree(SERVERS, CLIENTS, EXPERIMENTS, 'sso.example.com');
    expect(byIssuer).toHaveLength(1);
    expect(byIssuer[0]?.server.id).toBe(SERVER_2.id);
    expect(byIssuer[0]?.clients).toHaveLength(1);

    const byClientId = buildWorkspaceTree(SERVERS, CLIENTS, EXPERIMENTS, 'spa-pkce');
    expect(byClientId).toHaveLength(1);
    expect(byClientId[0]?.clients[0]?.experiments).toHaveLength(2);
  });

  it('builds a 2-level Clients -> Experiments tree scoped strictly to one server', () => {
    const full = buildServerClientTree(SERVER_1.id, CLIENTS, EXPERIMENTS, '');
    expect(full).toHaveLength(1);
    expect(full[0]?.client.id).toBe(CLIENT_1.id);
    expect(full[0]?.experiments).toHaveLength(2);

    const filtered = buildServerClientTree(SERVER_1.id, CLIENTS, EXPERIMENTS, 'negative');
    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.experiments.map((e) => e.id)).toEqual([EXP_2.id]);

    const otherServer = buildServerClientTree(SERVER_2.id, CLIENTS, EXPERIMENTS, 'spa-pkce');
    expect(otherServer).toHaveLength(0);
  });

  it('generates sequential default experiment names without collisions', () => {
    expect(getNextDefaultExperimentName([])).toBe('New Experiment');
    expect(getNextDefaultExperimentName([{ ...EXP_1, name: 'New Experiment' }])).toBe(
      'New Experiment 2',
    );
    expect(
      getNextDefaultExperimentName([
        { ...EXP_1, name: 'New Experiment' },
        { ...EXP_2, name: 'New Experiment 2' },
      ]),
    ).toBe('New Experiment 3');
  });

  it('persists and safely reads sidebar collapsed state with SSR/error fallbacks', () => {
    const store = new Map<string, string>();
    const memoryStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
    };

    expect(readSidebarCollapsed(null)).toBe(false);
    expect(readSidebarCollapsed(memoryStorage)).toBe(false);

    writeSidebarCollapsed(true, memoryStorage);
    expect(store.get(SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe('true');
    expect(readSidebarCollapsed(memoryStorage)).toBe(true);

    writeSidebarCollapsed(false, memoryStorage);
    expect(store.get(SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe('false');
    expect(readSidebarCollapsed(memoryStorage)).toBe(false);

    const throwingStorage = {
      getItem: () => {
        throw new Error('storage blocked');
      },
      setItem: () => {
        throw new Error('quota exceeded');
      },
    };
    expect(readSidebarCollapsed(throwingStorage)).toBe(false);
    expect(() => writeSidebarCollapsed(true, throwingStorage)).not.toThrow();
  });
});
