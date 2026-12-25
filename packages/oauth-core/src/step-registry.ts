import {
  type AuthorizeStepConfig,
  type HttpTrace,
  type StepConfigByType,
  type StepExecutionContext,
  type StepExecutionResult,
  type StepHandler,
  type StepOutput,
  type StepType,
  type TokenExchangeStepConfig,
  type TokenRefreshStepConfig,
  type UserinfoStepConfig,
  authorizeStepConfigSchema,
  tokenExchangeStepConfigSchema,
  tokenRefreshStepConfigSchema,
  userinfoStepConfigSchema,
} from '@oidc-playground/shared';
import { buildAuthorizeRequest, evaluateAuthorizeCallback } from './authorize.js';
import { type RawHttpTrace, toHttpTrace } from './http-tracer.js';
import { exchangeAuthorizationCode, refreshAccessToken } from './token.js';
import { fetchUserinfo } from './userinfo.js';

async function recordTraceIfPresent<TConfig>(
  ctx: StepExecutionContext<TConfig>,
  rawTrace: RawHttpTrace | null,
): Promise<HttpTrace[]> {
  if (rawTrace === null) {
    return [];
  }
  const trace = toHttpTrace(rawTrace, {
    runId: ctx.runId,
    runStepId: ctx.runStep.id,
    seq: ctx.nextTraceSeq(),
  });
  await ctx.emitTrace(trace);
  return [trace];
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

export const authorizeStepHandler: StepHandler<AuthorizeStepConfig> = {
  type: 'authorize',
  configSchema: authorizeStepConfigSchema,
  async execute(ctx) {
    const authorizationEndpoint = ctx.endpoints.authorization_endpoint.url;
    if (!authorizationEndpoint) {
      return {
        status: 'failed',
        inputsResolved: {
          authorizationEndpoint: null,
          clientId: ctx.client.clientId,
          redirectUri: ctx.client.redirectUri,
          pkceMode: ctx.config.pkceMode,
          openMode: ctx.config.openMode,
        },
        outputs: {},
        traces: [],
        errorMessage:
          'Missing authorization_endpoint. Fetch OIDC discovery or configure an endpoint override.',
      };
    }

    let authorizeRequest: ReturnType<typeof buildAuthorizeRequest>;
    try {
      authorizeRequest = buildAuthorizeRequest({
        authorizationEndpoint,
        clientId: ctx.client.clientId,
        redirectUri: ctx.client.redirectUri,
        defaultScopes: ctx.client.defaultScopes,
        config: ctx.config,
      });
    } catch (err) {
      return {
        status: 'failed',
        inputsResolved: {
          authorizationEndpoint,
          clientId: ctx.client.clientId,
          redirectUri: ctx.client.redirectUri,
          pkceMode: ctx.config.pkceMode,
          openMode: ctx.config.openMode,
        },
        outputs: {},
        traces: [],
        errorMessage: err instanceof Error ? err.message : String(err),
      };
    }

    const inputsResolved: Record<string, unknown> = {
      authorizationEndpoint,
      clientId: ctx.client.clientId,
      redirectUri: ctx.client.redirectUri,
      pkceMode: ctx.config.pkceMode,
      openMode: ctx.config.openMode,
      params: { ...authorizeRequest.params },
    };

    const preCallbackOutputs: StepOutput = {
      authorizeUrl: authorizeRequest.authorizeUrl,
      state: authorizeRequest.state,
      nonce: authorizeRequest.nonce,
      ...(authorizeRequest.codeVerifier !== undefined
        ? { codeVerifier: authorizeRequest.codeVerifier }
        : {}),
      ...(authorizeRequest.codeChallenge !== undefined
        ? { codeChallenge: authorizeRequest.codeChallenge }
        : {}),
    };

    if (ctx.signal.aborted) {
      return {
        status: 'cancelled',
        inputsResolved,
        outputs: preCallbackOutputs,
        traces: [],
        errorMessage: 'Authorization step was cancelled before waiting for callback',
      };
    }

    await ctx.onWaitingCallback?.(authorizeRequest.authorizeUrl);

    if (!ctx.waitForCallback) {
      return {
        status: 'failed',
        inputsResolved,
        outputs: preCallbackOutputs,
        traces: [],
        errorMessage: 'No callback listener configured for authorize step',
      };
    }

    try {
      const callbackResult = await ctx.waitForCallback(
        ctx.client.redirectUri,
        authorizeRequest.authorizeUrl,
      );
      const evaluation = evaluateAuthorizeCallback(authorizeRequest, callbackResult);
      return {
        status: evaluation.status,
        inputsResolved,
        outputs: evaluation.outputs,
        traces: [],
        errorMessage: evaluation.errorMessage,
      };
    } catch (err) {
      if (ctx.signal.aborted || isAbortError(err)) {
        return {
          status: 'cancelled',
          inputsResolved,
          outputs: preCallbackOutputs,
          traces: [],
          errorMessage: 'Authorization step cancelled',
        };
      }
      return {
        status: 'failed',
        inputsResolved,
        outputs: preCallbackOutputs,
        traces: [],
        errorMessage: err instanceof Error ? err.message : String(err),
      };
    }
  },
};

export const tokenExchangeStepHandler: StepHandler<TokenExchangeStepConfig> = {
  type: 'token_exchange',
  configSchema: tokenExchangeStepConfigSchema,
  async execute(ctx) {
    const tokenEndpoint = ctx.endpoints.token_endpoint.url;
    if (!tokenEndpoint) {
      return {
        status: 'failed',
        inputsResolved: {
          tokenEndpoint: null,
          grantType: 'authorization_code',
          clientId: ctx.client.clientId,
          tokenAuthMethod: ctx.client.tokenAuthMethod,
        },
        outputs: {},
        traces: [],
        errorMessage:
          'Missing token_endpoint. Fetch OIDC discovery or configure an endpoint override.',
      };
    }

    const outcome = await exchangeAuthorizationCode({
      tokenEndpoint,
      client: {
        clientId: ctx.client.clientId,
        clientSecret: ctx.clientSecret,
        tokenAuthMethod: ctx.client.tokenAuthMethod,
        redirectUri: ctx.client.redirectUri,
      },
      config: ctx.config,
      runContext: ctx.runContext,
      transport: {
        allowInsecureTls: ctx.server.allowInsecureTls,
        signal: ctx.signal,
      },
    });

    const traces = await recordTraceIfPresent(ctx, outcome.trace);
    return {
      status: outcome.status,
      inputsResolved: outcome.inputsResolved,
      outputs: outcome.outputs,
      traces,
      errorMessage: outcome.errorMessage,
    };
  },
};

export const userinfoStepHandler: StepHandler<UserinfoStepConfig> = {
  type: 'userinfo',
  configSchema: userinfoStepConfigSchema,
  async execute(ctx) {
    const userinfoEndpoint = ctx.endpoints.userinfo_endpoint.url;
    if (!userinfoEndpoint) {
      return {
        status: 'failed',
        inputsResolved: {
          userinfoEndpoint: null,
          method: ctx.config.method,
        },
        outputs: {},
        traces: [],
        errorMessage:
          'Missing userinfo_endpoint. Fetch OIDC discovery or configure an endpoint override.',
      };
    }

    const outcome = await fetchUserinfo({
      userinfoEndpoint,
      config: ctx.config,
      runContext: ctx.runContext,
      transport: {
        allowInsecureTls: ctx.server.allowInsecureTls,
        signal: ctx.signal,
      },
    });

    const traces = await recordTraceIfPresent(ctx, outcome.trace);
    return {
      status: outcome.status,
      inputsResolved: outcome.inputsResolved,
      outputs: outcome.outputs,
      traces,
      errorMessage: outcome.errorMessage,
    };
  },
};

export const tokenRefreshStepHandler: StepHandler<TokenRefreshStepConfig> = {
  type: 'token_refresh',
  configSchema: tokenRefreshStepConfigSchema,
  async execute(ctx) {
    const tokenEndpoint = ctx.endpoints.token_endpoint.url;
    if (!tokenEndpoint) {
      return {
        status: 'failed',
        inputsResolved: {
          tokenEndpoint: null,
          grantType: 'refresh_token',
          clientId: ctx.client.clientId,
          tokenAuthMethod: ctx.client.tokenAuthMethod,
        },
        outputs: {},
        traces: [],
        errorMessage:
          'Missing token_endpoint. Fetch OIDC discovery or configure an endpoint override.',
      };
    }

    const outcome = await refreshAccessToken({
      tokenEndpoint,
      client: {
        clientId: ctx.client.clientId,
        clientSecret: ctx.clientSecret,
        tokenAuthMethod: ctx.client.tokenAuthMethod,
        redirectUri: ctx.client.redirectUri,
      },
      config: ctx.config,
      runContext: ctx.runContext,
      transport: {
        allowInsecureTls: ctx.server.allowInsecureTls,
        signal: ctx.signal,
      },
    });

    const traces = await recordTraceIfPresent(ctx, outcome.trace);
    return {
      status: outcome.status,
      inputsResolved: outcome.inputsResolved,
      outputs: outcome.outputs,
      traces,
      errorMessage: outcome.errorMessage,
    };
  },
};

export class StepRegistry {
  private readonly handlers = new Map<StepType, StepHandler<unknown>>();

  register<TConfig>(handler: StepHandler<TConfig>, options?: { overwrite?: boolean }): this {
    if (this.handlers.has(handler.type) && !options?.overwrite) {
      throw new Error(`StepHandler for type "${handler.type}" is already registered`);
    }
    this.handlers.set(handler.type, handler as StepHandler<unknown>);
    return this;
  }

  unregister(type: StepType): boolean {
    return this.handlers.delete(type);
  }

  has(type: StepType): boolean {
    return this.handlers.has(type);
  }

  get<T extends StepType>(type: T): StepHandler<StepConfigByType[T]> | undefined {
    return this.handlers.get(type) as StepHandler<StepConfigByType[T]> | undefined;
  }

  getOrThrow<T extends StepType>(type: T): StepHandler<StepConfigByType[T]> {
    const handler = this.get(type);
    if (!handler) {
      throw new Error(`No StepHandler registered for step type "${type}"`);
    }
    return handler;
  }

  listTypes(): StepType[] {
    return [...this.handlers.keys()];
  }

  async execute<T extends StepType>(
    type: T,
    ctx: StepExecutionContext<StepConfigByType[T]>,
  ): Promise<StepExecutionResult> {
    const handler = this.getOrThrow(type);
    const parsedConfig = handler.configSchema.parse(ctx.config);
    return handler.execute({
      ...ctx,
      config: parsedConfig,
    });
  }
}

export function createDefaultStepRegistry(): StepRegistry {
  return new StepRegistry()
    .register(authorizeStepHandler)
    .register(tokenExchangeStepHandler)
    .register(userinfoStepHandler)
    .register(tokenRefreshStepHandler);
}
