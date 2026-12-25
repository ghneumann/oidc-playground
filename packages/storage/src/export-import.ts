import {
  type Client,
  type ExportedClient,
  REDACTED_SECRET_MARKER,
  type Run,
  SCHEMA_VERSION,
  type WorkspaceExport,
  type WorkspaceImportOptions,
  type WorkspaceImportResult,
  clientSchema,
  experimentSchema,
  serverSchema,
  workspaceExportSchema,
  workspaceImportOptionsSchema,
  workspaceImportResultSchema,
} from '@oidc-playground/shared';
import type {
  ClientRepository,
  ExperimentRepository,
  ServerRepository,
} from '@oidc-playground/shared';
import { deleteFileIfExists, readValidatedJson, writeAtomicJson } from './atomic-json.js';
import { StorageValidationError } from './errors.js';
import type { WorkspacePaths } from './paths.js';
import type { WorkspaceRunRepository } from './run-repository.js';
import type { SecretsVault } from './secrets-vault.js';

export interface WorkspaceExportImportContext {
  paths: WorkspacePaths;
  vault: SecretsVault;
  servers: ServerRepository;
  clients: ClientRepository;
  experiments: ExperimentRepository;
  runs: WorkspaceRunRepository;
}

export interface ExportWorkspaceOptions {
  includeRuns?: boolean;
}

/**
 * Exports workspace entities to a portable `WorkspaceExport` payload with all client secrets redacted.
 */
export async function exportWorkspace(
  ctx: WorkspaceExportImportContext,
  options?: ExportWorkspaceOptions,
): Promise<WorkspaceExport> {
  const [servers, clientDtos, experiments] = await Promise.all([
    ctx.servers.list(),
    ctx.clients.list(),
    ctx.experiments.list(),
  ]);

  const exportedClients: ExportedClient[] = clientDtos.map((dto) => ({
    ...dto,
    clientSecret: dto.hasClientSecret ? REDACTED_SECRET_MARKER : null,
  }));

  let runs: Run[] | undefined;
  if (options?.includeRuns === true) {
    const summaries = await ctx.runs.list();
    const loaded = await Promise.all(summaries.map((summary) => ctx.runs.getById(summary.id)));
    runs = loaded.filter((run): run is Run => run !== null);
  }

  return workspaceExportSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    servers,
    clients: exportedClients,
    experiments,
    ...(runs !== undefined ? { runs } : {}),
  });
}

/**
 * Imports a `WorkspaceExport` payload in `merge` (default) or `replace` mode.
 */
export async function importWorkspace(
  ctx: WorkspaceExportImportContext,
  data: WorkspaceExport,
  options?: WorkspaceImportOptions,
): Promise<WorkspaceImportResult> {
  const parsedData = workspaceExportSchema.safeParse(data);
  if (!parsedData.success) {
    throw new StorageValidationError(
      `Invalid WorkspaceExport payload: ${parsedData.error.issues.map((i) => i.message).join('; ')}`,
      undefined,
      { cause: parsedData.error },
    );
  }

  const parsedOptions = workspaceImportOptionsSchema.safeParse(options ?? {});
  if (!parsedOptions.success) {
    throw new StorageValidationError(
      `Invalid WorkspaceImportOptions: ${parsedOptions.error.issues.map((i) => i.message).join('; ')}`,
      undefined,
      { cause: parsedOptions.error },
    );
  }

  const { mode } = parsedOptions.data;

  if (mode === 'replace') {
    await ctx.runs.deleteAll();
    const existingExperiments = await ctx.experiments.list();
    for (const experiment of existingExperiments) {
      await deleteFileIfExists(ctx.paths.experimentFile(experiment.id));
    }
    const existingClients = await ctx.clients.list();
    for (const client of existingClients) {
      await deleteFileIfExists(ctx.paths.clientFile(client.id));
    }
    const existingServers = await ctx.servers.list();
    for (const server of existingServers) {
      await deleteFileIfExists(ctx.paths.serverFile(server.id));
    }
    await ctx.vault.clear();
  }

  for (const server of parsedData.data.servers) {
    await writeAtomicJson(ctx.paths.serverFile(server.id), serverSchema, server);
  }

  const redactedClientIds: string[] = [];
  for (const exportedClient of parsedData.data.clients) {
    const clientFilePath = ctx.paths.clientFile(exportedClient.id);
    const existingClient =
      mode === 'merge' ? await readValidatedJson(clientFilePath, clientSchema) : null;

    const { clientSecret, ...baseFields } = exportedClient;
    let clientToPersist: Client;

    if (clientSecret === REDACTED_SECRET_MARKER) {
      if (mode === 'merge' && existingClient !== null && existingClient.hasClientSecret) {
        clientToPersist = {
          ...baseFields,
          clientSecretStorage: existingClient.clientSecretStorage,
          hasClientSecret: existingClient.hasClientSecret,
          ...(existingClient.plainClientSecret !== undefined
            ? { plainClientSecret: existingClient.plainClientSecret }
            : {}),
        };
      } else {
        clientToPersist = {
          ...baseFields,
          clientSecretStorage: 'none',
          hasClientSecret: false,
        };
        redactedClientIds.push(exportedClient.id);
      }
    } else {
      clientToPersist = {
        ...baseFields,
        clientSecretStorage: 'none',
        hasClientSecret: false,
      };
      if (existingClient?.clientSecretStorage === 'keychain') {
        await ctx.vault.deleteSecret(exportedClient.id);
      }
    }

    await writeAtomicJson(clientFilePath, clientSchema, clientToPersist);
  }

  for (const experiment of parsedData.data.experiments) {
    await writeAtomicJson(ctx.paths.experimentFile(experiment.id), experimentSchema, experiment);
  }

  const importedRuns = parsedData.data.runs ?? [];
  for (const run of importedRuns) {
    await ctx.runs.save(run);
  }

  return workspaceImportResultSchema.parse({
    serversImported: parsedData.data.servers.length,
    clientsImported: parsedData.data.clients.length,
    experimentsImported: parsedData.data.experiments.length,
    runsImported: importedRuns.length,
    redactedClientIds,
  });
}
