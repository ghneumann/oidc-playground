import {
  type DiscoveryFetchOptions,
  type FetchDiscoveryResult,
  type FetchJwksResult,
  type InspectJwtOptions,
  fetchDiscoveryDocument,
  fetchJwksDocument,
  inspectJwt,
  resolveEffectiveEndpoints,
} from '@oidc-playground/oauth-core';
import {
  IPC_INVOKE_CHANNELS,
  type IpcInvokeChannel,
  type IpcInvokeMap,
  type JwksDocument,
  type JwtInspectionResult,
  type ServerUpdatedEvent,
  clientCreateInputSchema,
  clientDtoSchema,
  clientRevealSecretResultSchema,
  clientUpdateInputSchema,
  experimentCreateInputSchema,
  experimentUpdateInputSchema,
  jwtInspectionInputSchema,
  keychainStatusSchema,
  runAppendStepInputSchema,
  runRemovePendingStepInputSchema,
  runStartInputSchema,
  runUpdatePendingStepInputSchema,
  serverCreateInputSchema,
  serverPreviewDiscoveryInputSchema,
  serverPreviewDiscoveryResultSchema,
  serverUpdateInputSchema,
  uuidSchema,
  workspaceExportSchema,
  workspaceImportOptionsSchema,
} from '@oidc-playground/shared';
import type { WorkspaceStorage } from '@oidc-playground/storage';
import { z } from 'zod';
import type { FlowRunner } from './flow-runner.js';
import type { SecretBridge } from './secret-bridge.js';
import { assertSafeExternalHttpUrl } from './url-guard.js';

export type IpcHandlerErrorCode = 'VALIDATION_ERROR' | 'NOT_FOUND' | 'FORBIDDEN_URL';

export class IpcHandlerError extends Error {
  readonly code: IpcHandlerErrorCode;
  override readonly cause?: unknown;

  constructor(code: IpcHandlerErrorCode, message: string, options?: { cause?: unknown }) {
    super(message);
    this.name = 'IpcHandlerError';
    this.code = code;
    if (options?.cause !== undefined) {
      this.cause = options.cause;
    }
  }
}

export interface SystemAdapter {
  openExternal(url: string): Promise<void> | void;
  copyToClipboard(text: string): Promise<void> | void;
}

export interface IpcHandlerDependencies {
  storage: WorkspaceStorage;
  flowRunner: FlowRunner;
  secretBridge: SecretBridge;
  system: SystemAdapter;
  fetchDiscovery?: (
    issuerUrl: string,
    options?: DiscoveryFetchOptions,
  ) => Promise<FetchDiscoveryResult>;
  fetchJwks?: (jwksUri: string, options?: DiscoveryFetchOptions) => Promise<FetchJwksResult>;
  inspectJwt?: (options: InspectJwtOptions) => Promise<JwtInspectionResult>;
  onServerUpdated?: (event: ServerUpdatedEvent) => void;
}

export type IpcHandlerMap = {
  [K in IpcInvokeChannel]: (rawRequest: unknown) => Promise<IpcInvokeMap[K]['response']>;
};

export interface IpcMainLike {
  handle(
    channel: string,
    listener: (event: unknown, ...args: unknown[]) => Promise<unknown> | unknown,
  ): void;
  removeHandler(channel: string): void;
}

export interface RegisterIpcHandlersOptions {
  validateEvent?: (event: unknown, channel: IpcInvokeChannel) => void;
}

const undefinedPayloadSchema = z.undefined();
const idPayloadSchema = z.object({ id: uuidSchema }).strict();
const runIdPayloadSchema = z.object({ runId: uuidSchema }).strict();

const serverUpdatePayloadSchema = z
  .object({
    id: uuidSchema,
    patch: serverUpdateInputSchema,
  })
  .strict();

const clientListPayloadSchema = z
  .object({
    serverId: uuidSchema.optional(),
  })
  .strict()
  .optional();

const clientUpdatePayloadSchema = z
  .object({
    id: uuidSchema,
    patch: clientUpdateInputSchema,
  })
  .strict();

const experimentListPayloadSchema = z
  .object({
    clientId: uuidSchema.optional(),
  })
  .strict()
  .optional();

const experimentUpdatePayloadSchema = z
  .object({
    id: uuidSchema,
    patch: experimentUpdateInputSchema,
  })
  .strict();

const experimentDuplicatePayloadSchema = z
  .object({
    id: uuidSchema,
    newName: z.string().min(1).optional(),
  })
  .strict();

const runListPayloadSchema = z
  .object({
    experimentId: uuidSchema.optional(),
    clientId: uuidSchema.optional(),
    serverId: uuidSchema.optional(),
  })
  .strict()
  .optional();

const workspaceExportPayloadSchema = z
  .object({
    includeRuns: z.boolean().optional(),
  })
  .strict()
  .optional();

const workspaceImportPayloadSchema = z
  .object({
    data: workspaceExportSchema,
    options: workspaceImportOptionsSchema.optional(),
  })
  .strict();

const openExternalPayloadSchema = z
  .object({
    url: z.string().min(1),
  })
  .strict();

const copyToClipboardPayloadSchema = z
  .object({
    text: z.string(),
  })
  .strict();

function parsePayload<TSchema extends z.ZodTypeAny>(
  schema: TSchema,
  rawRequest: unknown,
  channel: IpcInvokeChannel,
): z.output<TSchema> {
  const result = schema.safeParse(rawRequest);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
      .join('; ');
    throw new IpcHandlerError(
      'VALIDATION_ERROR',
      `Invalid payload for IPC channel "${channel}": ${details}`,
      { cause: result.error },
    );
  }
  return result.data;
}

/**
 * Builds the complete, compile-time exhaustive map of IPC channel handlers for `IpcContract`.
 */
export function createIpcHandlers(deps: IpcHandlerDependencies): IpcHandlerMap {
  const { storage, flowRunner, secretBridge, system } = deps;
  const fetchDiscovery = deps.fetchDiscovery ?? fetchDiscoveryDocument;
  const fetchJwks = deps.fetchJwks ?? fetchJwksDocument;
  const inspectJwtFn = deps.inspectJwt ?? inspectJwt;

  return {
    // Servers
    'servers:list': async (rawRequest) => {
      parsePayload(undefinedPayloadSchema, rawRequest, 'servers:list');
      return storage.servers.list();
    },

    'servers:get': async (rawRequest) => {
      const { id } = parsePayload(idPayloadSchema, rawRequest, 'servers:get');
      return storage.servers.getById(id);
    },

    'servers:create': async (rawRequest) => {
      const input = parsePayload(serverCreateInputSchema, rawRequest, 'servers:create');
      return storage.servers.create(input);
    },

    'servers:update': async (rawRequest) => {
      const { id, patch } = parsePayload(serverUpdatePayloadSchema, rawRequest, 'servers:update');
      return storage.servers.update(id, patch);
    },

    'servers:delete': async (rawRequest) => {
      const { id } = parsePayload(idPayloadSchema, rawRequest, 'servers:delete');
      await flowRunner.abortRunsFor({ serverId: id });
      await storage.servers.delete(id);
      return undefined;
    },

    'servers:discover': async (rawRequest) => {
      const { id } = parsePayload(idPayloadSchema, rawRequest, 'servers:discover');
      const server = await storage.servers.getById(id);
      if (!server) {
        throw new IpcHandlerError('NOT_FOUND', `Server "${id}" not found`);
      }
      const discovered = await fetchDiscovery(server.issuerUrl, {
        allowInsecureTls: server.allowInsecureTls,
      });
      return storage.servers.update(id, {
        discoveryJson: discovered.document,
        discoveryFetchedAt: discovered.fetchedAt,
      });
    },

    'servers:previewDiscovery': async (rawRequest) => {
      const input = parsePayload(
        serverPreviewDiscoveryInputSchema,
        rawRequest,
        'servers:previewDiscovery',
      );
      const discovered = await fetchDiscovery(input.issuerUrl, {
        allowInsecureTls: input.allowInsecureTls,
      });
      return serverPreviewDiscoveryResultSchema.parse({
        discoveryUrl: discovered.discoveryUrl,
        document: discovered.document,
        fetchedAt: discovered.fetchedAt,
      });
    },

    'servers:fetchJwks': async (rawRequest) => {
      const { id } = parsePayload(idPayloadSchema, rawRequest, 'servers:fetchJwks');
      const server = await storage.servers.getById(id);
      if (!server) {
        throw new IpcHandlerError('NOT_FOUND', `Server "${id}" not found`);
      }
      const endpoints = resolveEffectiveEndpoints(server);
      const jwksUri = endpoints.jwks_uri.url;
      if (!jwksUri) {
        throw new IpcHandlerError(
          'VALIDATION_ERROR',
          `Server "${server.name}" has no jwks_uri. Fetch OIDC discovery or configure a jwks_uri override first.`,
        );
      }
      const fetched = await fetchJwks(jwksUri, {
        allowInsecureTls: server.allowInsecureTls,
      });
      return storage.servers.update(id, {
        jwksJson: fetched.document,
        jwksFetchedAt: fetched.fetchedAt,
      });
    },

    // Clients (strict DTO enforcement; raw secret ONLY via clients:revealSecret)
    'clients:list': async (rawRequest) => {
      const req = parsePayload(clientListPayloadSchema, rawRequest, 'clients:list');
      const clients = await storage.clients.list(req?.serverId);
      return clients.map((client) => clientDtoSchema.parse(client));
    },

    'clients:get': async (rawRequest) => {
      const { id } = parsePayload(idPayloadSchema, rawRequest, 'clients:get');
      const client = await storage.clients.getById(id);
      return client ? clientDtoSchema.parse(client) : null;
    },

    'clients:create': async (rawRequest) => {
      const input = parsePayload(clientCreateInputSchema, rawRequest, 'clients:create');
      const created = await storage.clients.create(input);
      return clientDtoSchema.parse(created);
    },

    'clients:update': async (rawRequest) => {
      const { id, patch } = parsePayload(clientUpdatePayloadSchema, rawRequest, 'clients:update');
      const updated = await storage.clients.update(id, patch);
      return clientDtoSchema.parse(updated);
    },

    'clients:delete': async (rawRequest) => {
      const { id } = parsePayload(idPayloadSchema, rawRequest, 'clients:delete');
      await flowRunner.abortRunsFor({ clientId: id });
      await storage.clients.delete(id);
      return undefined;
    },

    'clients:revealSecret': async (rawRequest) => {
      const { id } = parsePayload(idPayloadSchema, rawRequest, 'clients:revealSecret');
      const revealed = await storage.clients.revealSecret(id);
      return clientRevealSecretResultSchema.parse(revealed);
    },

    // Experiments
    'experiments:list': async (rawRequest) => {
      const req = parsePayload(experimentListPayloadSchema, rawRequest, 'experiments:list');
      return storage.experiments.list(req?.clientId);
    },

    'experiments:get': async (rawRequest) => {
      const { id } = parsePayload(idPayloadSchema, rawRequest, 'experiments:get');
      return storage.experiments.getById(id);
    },

    'experiments:create': async (rawRequest) => {
      const input = parsePayload(experimentCreateInputSchema, rawRequest, 'experiments:create');
      return storage.experiments.create(input);
    },

    'experiments:update': async (rawRequest) => {
      const { id, patch } = parsePayload(
        experimentUpdatePayloadSchema,
        rawRequest,
        'experiments:update',
      );
      return storage.experiments.update(id, patch);
    },

    'experiments:delete': async (rawRequest) => {
      const { id } = parsePayload(idPayloadSchema, rawRequest, 'experiments:delete');
      await flowRunner.abortRunsFor({ experimentId: id });
      await storage.experiments.delete(id);
      return undefined;
    },

    'experiments:duplicate': async (rawRequest) => {
      const { id, newName } = parsePayload(
        experimentDuplicatePayloadSchema,
        rawRequest,
        'experiments:duplicate',
      );
      return storage.experiments.duplicate(id, newName);
    },

    // Runs
    'runs:list': async (rawRequest) => {
      const filter = parsePayload(runListPayloadSchema, rawRequest, 'runs:list');
      return storage.runs.list(filter);
    },

    'runs:get': async (rawRequest) => {
      const { id } = parsePayload(idPayloadSchema, rawRequest, 'runs:get');
      return storage.runs.getById(id);
    },

    'runs:start': async (rawRequest) => {
      const input = parsePayload(runStartInputSchema, rawRequest, 'runs:start');
      return flowRunner.start(input);
    },

    'runs:stepNext': async (rawRequest) => {
      const { runId } = parsePayload(runIdPayloadSchema, rawRequest, 'runs:stepNext');
      return flowRunner.stepNext(runId);
    },

    'runs:continue': async (rawRequest) => {
      const { runId } = parsePayload(runIdPayloadSchema, rawRequest, 'runs:continue');
      return flowRunner.continue(runId);
    },

    'runs:pause': async (rawRequest) => {
      const { runId } = parsePayload(runIdPayloadSchema, rawRequest, 'runs:pause');
      return flowRunner.pause(runId);
    },

    'runs:delete': async (rawRequest) => {
      const { id } = parsePayload(idPayloadSchema, rawRequest, 'runs:delete');
      await flowRunner.abortRunsFor({ runId: id });
      await storage.runs.delete(id);
      return undefined;
    },

    'runs:appendStep': async (rawRequest) => {
      const input = parsePayload(runAppendStepInputSchema, rawRequest, 'runs:appendStep');
      return flowRunner.appendStep(input);
    },

    'runs:updatePendingStep': async (rawRequest) => {
      const input = parsePayload(
        runUpdatePendingStepInputSchema,
        rawRequest,
        'runs:updatePendingStep',
      );
      return flowRunner.updatePendingStep(input);
    },

    'runs:removePendingStep': async (rawRequest) => {
      const input = parsePayload(
        runRemovePendingStepInputSchema,
        rawRequest,
        'runs:removePendingStep',
      );
      return flowRunner.removePendingStep(input);
    },

    // Inspector
    'inspector:inspectJwt': async (rawRequest) => {
      const input = parsePayload(jwtInspectionInputSchema, rawRequest, 'inspector:inspectJwt');

      let expectedIssuer: string | undefined;
      let expectedClientId: string | undefined;
      let jwks: JwksDocument | null = null;
      let missingJwksReason: string | undefined;
      let refreshJwks: (() => Promise<JwksDocument | null>) | undefined;

      if (input.serverId !== undefined) {
        const server = await storage.servers.getById(input.serverId);
        if (!server) {
          throw new IpcHandlerError('NOT_FOUND', `Server "${input.serverId}" not found`);
        }
        expectedIssuer = server.discoveryJson?.issuer ?? server.issuerUrl;
        jwks = server.jwksJson;
        const initialEndpoints = resolveEffectiveEndpoints(server);
        if (!initialEndpoints.jwks_uri.url) {
          missingJwksReason = `Server "${server.name}" has no jwks_uri configured. Fetch OIDC Discovery or configure a jwks_uri override to verify signatures.`;
        }
        refreshJwks = async () => {
          const latestServer = (await storage.servers.getById(server.id)) ?? server;
          const endpoints = resolveEffectiveEndpoints(latestServer);

          const jwksUri = endpoints.jwks_uri.url;
          if (!jwksUri) {
            return null;
          }

          const fetched = await fetchJwks(jwksUri, {
            allowInsecureTls: latestServer.allowInsecureTls,
          });
          const updatedServer = await storage.servers.update(latestServer.id, {
            jwksJson: fetched.document,
            jwksFetchedAt: fetched.fetchedAt,
          });
          deps.onServerUpdated?.({ server: updatedServer });
          return fetched.document;
        };
      }

      if (input.clientId !== undefined) {
        const client = await storage.clients.getById(input.clientId);
        if (!client) {
          throw new IpcHandlerError('NOT_FOUND', `Client "${input.clientId}" not found`);
        }
        expectedClientId = client.clientId;
      }

      return inspectJwtFn({
        token: input.token,
        tokenKind: input.tokenKind,
        expectedIssuer,
        expectedClientId,
        expectedNonce: input.expectedNonce,
        accessTokenForAtHash: input.accessTokenForAtHash,
        clockSkewSeconds: input.clockSkewSeconds,
        jwks,
        missingJwksReason,
        refreshJwks,
      });
    },

    // Settings & Workspace
    'settings:getKeychainStatus': async (rawRequest) => {
      parsePayload(undefinedPayloadSchema, rawRequest, 'settings:getKeychainStatus');
      return keychainStatusSchema.parse(secretBridge.getKeychainStatus());
    },

    'workspace:export': async (rawRequest) => {
      const options = parsePayload(workspaceExportPayloadSchema, rawRequest, 'workspace:export');
      return storage.exportWorkspace(options);
    },

    'workspace:import': async (rawRequest) => {
      const { data, options } = parsePayload(
        workspaceImportPayloadSchema,
        rawRequest,
        'workspace:import',
      );
      if (options?.mode === 'replace') {
        await flowRunner.shutdown();
      }
      return storage.importWorkspace(data, options);
    },

    // System
    'system:openExternal': async (rawRequest) => {
      const { url } = parsePayload(openExternalPayloadSchema, rawRequest, 'system:openExternal');
      let safeUrl: string;
      try {
        safeUrl = assertSafeExternalHttpUrl(url);
      } catch (error) {
        throw new IpcHandlerError(
          'FORBIDDEN_URL',
          error instanceof Error ? error.message : String(error),
          { cause: error },
        );
      }
      await system.openExternal(safeUrl);
      return undefined;
    },

    'system:copyToClipboard': async (rawRequest) => {
      const { text } = parsePayload(
        copyToClipboardPayloadSchema,
        rawRequest,
        'system:copyToClipboard',
      );
      await system.copyToClipboard(text);
      return undefined;
    },
  };
}

/**
 * Registers all `IPC_INVOKE_CHANNELS` on `ipcMain` and returns an unregister cleanup function.
 */
export function registerIpcHandlers(
  ipcMain: IpcMainLike,
  handlers: IpcHandlerMap,
  options?: RegisterIpcHandlersOptions,
): () => void {
  for (const channel of IPC_INVOKE_CHANNELS) {
    ipcMain.handle(channel, async (event, payload) => {
      options?.validateEvent?.(event, channel);
      return handlers[channel](payload);
    });
  }

  return () => {
    for (const channel of IPC_INVOKE_CHANNELS) {
      ipcMain.removeHandler(channel);
    }
  };
}
