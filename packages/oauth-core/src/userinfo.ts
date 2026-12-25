import type { RunContext, StepOutput, UserinfoStepConfig } from '@oidc-playground/shared';
import { HttpRequestError, type RawHttpTrace, tracedHttpRequest } from './http-tracer.js';
import { describeMissingValueSource, resolveValueSource } from './value-source.js';

export interface UserinfoTransportOptions {
  allowInsecureTls?: boolean;
  timeoutMs?: number;
  maxResponseBytes?: number;
  signal?: AbortSignal;
}

export interface UserinfoRequestInput {
  userinfoEndpoint: string;
  config: UserinfoStepConfig;
  runContext: RunContext;
  transport?: UserinfoTransportOptions;
}

export interface UserinfoRequestOutcome {
  status: 'succeeded' | 'failed' | 'cancelled';
  inputsResolved: Record<string, unknown>;
  outputs: StepOutput;
  trace: RawHttpTrace | null;
  errorMessage: string | null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseWwwAuthenticateError(header: string | undefined): {
  error?: string;
  errorDescription?: string;
} {
  if (!header) {
    return {};
  }
  const errorMatch = /(?:^|[,\s])error="([^"]+)"/.exec(header);
  const descMatch = /(?:^|[,\s])error_description="([^"]+)"/.exec(header);
  return {
    ...(errorMatch?.[1] ? { error: errorMatch[1] } : {}),
    ...(descMatch?.[1] ? { errorDescription: descMatch[1] } : {}),
  };
}

/**
 * Calls the OIDC UserInfo endpoint via `GET` or `POST`, honoring `ValueSource`
 * (`from_context` / `literal` / `omit`) for `accessToken`.
 */
export async function fetchUserinfo(input: UserinfoRequestInput): Promise<UserinfoRequestOutcome> {
  const { userinfoEndpoint, config, runContext, transport } = input;
  const resolvedAccessToken = resolveValueSource(config.accessToken, runContext, 'accessToken');

  const inputsResolved: Record<string, unknown> = {
    userinfoEndpoint,
    method: config.method,
    accessToken: {
      mode: resolvedAccessToken.mode,
      included: resolvedAccessToken.included,
      ...(resolvedAccessToken.mode === 'from_context' &&
      resolvedAccessToken.fromStepId !== undefined
        ? { fromStepId: resolvedAccessToken.fromStepId }
        : {}),
      ...(resolvedAccessToken.included ? { value: resolvedAccessToken.value } : {}),
    },
  };

  if (resolvedAccessToken.missing) {
    return {
      status: 'failed',
      inputsResolved,
      outputs: {},
      trace: null,
      errorMessage: describeMissingValueSource('accessToken', resolvedAccessToken),
    };
  }

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (resolvedAccessToken.included) {
    headers.Authorization = `Bearer ${resolvedAccessToken.value}`;
  }

  try {
    const response = await tracedHttpRequest({
      method: config.method,
      url: userinfoEndpoint,
      headers,
      body: null,
      allowInsecureTls: transport?.allowInsecureTls,
      timeoutMs: transport?.timeoutMs,
      maxResponseBytes: transport?.maxResponseBytes,
      signal: transport?.signal,
    });

    const contentType = (response.headers['content-type'] ?? '').toLowerCase();
    let parsedJson: unknown;
    let isJson = false;
    if (response.body.trim().length > 0) {
      try {
        parsedJson = JSON.parse(response.body);
        isJson = true;
      } catch {
        isJson = false;
      }
    }

    const outputs: StepOutput = {};
    if (isJson && isPlainRecord(parsedJson)) {
      outputs.rawResponse = parsedJson;
      if (typeof parsedJson.error === 'string') {
        outputs.oauthError = parsedJson.error;
      }
      if (typeof parsedJson.error_description === 'string') {
        outputs.oauthErrorDescription = parsedJson.error_description;
      }
    } else {
      outputs.rawResponse = response.body;
    }

    const isSuccess = response.status >= 200 && response.status < 300;
    if (!isSuccess) {
      if (!outputs.oauthError) {
        const wwwAuth = parseWwwAuthenticateError(response.headers['www-authenticate']);
        if (wwwAuth.error) {
          outputs.oauthError = wwwAuth.error;
        }
        if (wwwAuth.errorDescription) {
          outputs.oauthErrorDescription = wwwAuth.errorDescription;
        }
      }
      const detail = outputs.oauthError
        ? `: ${outputs.oauthError}${
            outputs.oauthErrorDescription ? ` (${outputs.oauthErrorDescription})` : ''
          }`
        : '';
      return {
        status: 'failed',
        inputsResolved,
        outputs,
        trace: response.trace,
        errorMessage: `UserInfo endpoint returned HTTP ${response.status}${detail}`,
      };
    }

    if (isJson && isPlainRecord(parsedJson)) {
      outputs.userinfo = parsedJson;
      return {
        status: 'succeeded',
        inputsResolved,
        outputs,
        trace: response.trace,
        errorMessage: null,
      };
    }

    if (contentType.includes('application/jwt') && response.body.trim().length > 0) {
      return {
        status: 'succeeded',
        inputsResolved,
        outputs,
        trace: response.trace,
        errorMessage: null,
      };
    }

    return {
      status: 'failed',
      inputsResolved,
      outputs,
      trace: response.trace,
      errorMessage: 'UserInfo endpoint returned HTTP 2xx with a non-JSON object response body',
    };
  } catch (err) {
    if (err instanceof HttpRequestError) {
      return {
        status: err.code === 'ABORTED' ? 'cancelled' : 'failed',
        inputsResolved,
        outputs: {},
        trace: err.trace,
        errorMessage: err.message,
      };
    }
    return {
      status: 'failed',
      inputsResolved,
      outputs: {},
      trace: null,
      errorMessage: err instanceof Error ? err.message : String(err),
    };
  }
}
