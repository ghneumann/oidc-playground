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
