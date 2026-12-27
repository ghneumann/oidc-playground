import type { ClientDTO, Experiment, Server } from '@oidc-playground/shared';

export interface ClientTreeNode {
  client: ClientDTO;
  experiments: Experiment[];
}

export interface ServerTreeNode {
  server: Server;
  clients: ClientTreeNode[];
}

function matchesQuery(text: string | undefined, normalizedQuery: string): boolean {
  if (!text) {
    return false;
  }
  return text.toLowerCase().includes(normalizedQuery);
}

/**
 * Builds a filtered Servers -> Clients -> Experiments hierarchy.
 * When `searchQuery` matches a parent node, its subtree remains visible;
 * when it matches a descendant node, ancestor nodes remain visible.
 */
export function buildWorkspaceTree(
  servers: readonly Server[],
  clients: readonly ClientDTO[],
  experiments: readonly Experiment[],
  searchQuery: string,
): ServerTreeNode[] {
  const q = searchQuery.trim().toLowerCase();

  const experimentsByClient = new Map<string, Experiment[]>();
  for (const experiment of experiments) {
    const list = experimentsByClient.get(experiment.clientId) ?? [];
    list.push(experiment);
    experimentsByClient.set(experiment.clientId, list);
  }

  const clientsByServer = new Map<string, ClientDTO[]>();
  for (const client of clients) {
    const list = clientsByServer.get(client.serverId) ?? [];
    list.push(client);
    clientsByServer.set(client.serverId, list);
  }

  const tree: ServerTreeNode[] = [];

  for (const server of servers) {
    const serverClients = clientsByServer.get(server.id) ?? [];
    const serverSelfMatches =
      q.length === 0 || matchesQuery(server.name, q) || matchesQuery(server.issuerUrl, q);

    const clientNodes: ClientTreeNode[] = [];
    for (const client of serverClients) {
      const clientExperiments = experimentsByClient.get(client.id) ?? [];
      const clientSelfMatches =
        serverSelfMatches || matchesQuery(client.name, q) || matchesQuery(client.clientId, q);

      const visibleExperiments = clientSelfMatches
        ? clientExperiments
        : clientExperiments.filter(
            (exp) => matchesQuery(exp.name, q) || matchesQuery(exp.description, q),
          );

      if (clientSelfMatches || visibleExperiments.length > 0) {
        clientNodes.push({
          client,
          experiments: visibleExperiments,
        });
      }
    }

    if (serverSelfMatches || clientNodes.length > 0) {
      tree.push({
        server,
        clients: clientNodes,
      });
    }
  }

  return tree;
}

/**
 * Builds a filtered Clients -> Experiments 2-level hierarchy scoped to a single server.
 */
export function buildServerClientTree(
  serverId: string,
  clients: readonly ClientDTO[],
  experiments: readonly Experiment[],
  searchQuery: string,
): ClientTreeNode[] {
  const q = searchQuery.trim().toLowerCase();

  const experimentsByClient = new Map<string, Experiment[]>();
  for (const experiment of experiments) {
    const list = experimentsByClient.get(experiment.clientId) ?? [];
    list.push(experiment);
    experimentsByClient.set(experiment.clientId, list);
  }

  const clientNodes: ClientTreeNode[] = [];
  for (const client of clients) {
    if (client.serverId !== serverId) {
      continue;
    }
    const clientExperiments = experimentsByClient.get(client.id) ?? [];
    const clientSelfMatches =
      q.length === 0 || matchesQuery(client.name, q) || matchesQuery(client.clientId, q);

    const visibleExperiments = clientSelfMatches
      ? clientExperiments
      : clientExperiments.filter(
          (exp) => matchesQuery(exp.name, q) || matchesQuery(exp.description, q),
        );

    if (clientSelfMatches || visibleExperiments.length > 0) {
      clientNodes.push({
        client,
        experiments: visibleExperiments,
      });
    }
  }

  return clientNodes;
}

export function getNextDefaultExperimentName(existingExperiments: readonly Experiment[]): string {
  const base = 'New Experiment';
  const existingNames = new Set(existingExperiments.map((exp) => exp.name.trim()));
  if (!existingNames.has(base)) {
    return base;
  }
  let counter = 2;
  while (existingNames.has(`${base} ${counter}`)) {
    counter += 1;
  }
  return `${base} ${counter}`;
}

export const SIDEBAR_COLLAPSED_STORAGE_KEY = 'oidc-playground.sidebarCollapsed';

function resolveBrowserStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore storage access errors in restricted/headless contexts.
  }
  return null;
}

/**
 * Safely reads the persisted sidebar collapsed preference from `localStorage`.
 * Falls back to `false` in SSR/Node tests or if storage throws.
 */
export function readSidebarCollapsed(storage?: Pick<Storage, 'getItem'> | null): boolean {
  try {
    const target = storage === undefined ? resolveBrowserStorage() : storage;
    if (!target) {
      return false;
    }
    return target.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

/**
 * Safely persists the sidebar collapsed preference to `localStorage`.
 */
export function writeSidebarCollapsed(
  collapsed: boolean,
  storage?: Pick<Storage, 'setItem'> | null,
): void {
  try {
    const target = storage === undefined ? resolveBrowserStorage() : storage;
    if (!target) {
      return;
    }
    target.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, collapsed ? 'true' : 'false');
  } catch {
    // Ignore storage write failures (quota exceeded / restricted environment).
  }
}
