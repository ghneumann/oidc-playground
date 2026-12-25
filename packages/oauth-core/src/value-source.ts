import type { RunContext, StepOutput, ValueSource } from '@oidc-playground/shared';

export type ContextValueKey =
  | 'code'
  | 'codeVerifier'
  | 'state'
  | 'nonce'
  | 'accessToken'
  | 'refreshToken'
  | 'idToken'
  | 'tokenType'
  | 'scope';

export type ResolvedValueSource =
  | {
      mode: 'omit';
      included: false;
      missing: false;
      value: undefined;
    }
  | {
      mode: 'literal';
      included: true;
      missing: false;
      value: string;
    }
  | {
      mode: 'from_context';
      fromStepId?: string;
      included: true;
      missing: false;
      value: string;
    }
  | {
      mode: 'from_context';
      fromStepId?: string;
      included: false;
      missing: true;
      value: undefined;
    };

/**
 * Resolves a `ValueSource` against a `RunContext` for a given context key.
 * - `omit`: intentionally drops the parameter (`included: false, missing: false`)
 * - `literal`: uses the exact string value (`included: true, missing: false`)
 * - `from_context`: resolves from `context.stepOutputs[fromStepId]` when `fromStepId`
 *   is set, otherwise from the latest top-level convenience field on `context`.
 */
export function resolveValueSource(
  source: ValueSource,
  context: RunContext,
  key: ContextValueKey,
): ResolvedValueSource {
  if (source.mode === 'omit') {
    return {
      mode: 'omit',
      included: false,
      missing: false,
      value: undefined,
    };
  }

  if (source.mode === 'literal') {
    return {
      mode: 'literal',
      included: true,
      missing: false,
      value: source.value,
    };
  }

  if (source.fromStepId !== undefined) {
    const stepOutput = context.stepOutputs[source.fromStepId];
    const value = stepOutput?.[key];
    if (typeof value === 'string' && value.length > 0) {
      return {
        mode: 'from_context',
        fromStepId: source.fromStepId,
        included: true,
        missing: false,
        value,
      };
    }
    return {
      mode: 'from_context',
      fromStepId: source.fromStepId,
      included: false,
      missing: true,
      value: undefined,
    };
  }

  const latestValue = context[key];
  if (typeof latestValue === 'string' && latestValue.length > 0) {
    return {
      mode: 'from_context',
      included: true,
      missing: false,
      value: latestValue,
    };
  }

  return {
    mode: 'from_context',
    included: false,
    missing: true,
    value: undefined,
  };
}

export function describeMissingValueSource(
  fieldName: string,
  resolved: Extract<ResolvedValueSource, { missing: true }>,
): string {
  if (resolved.fromStepId !== undefined) {
    return `Could not resolve "${fieldName}" from step "${resolved.fromStepId}". Ensure that step succeeded and produced "${fieldName}", or switch the input to "literal" or "omit".`;
  }
  return `Could not resolve "${fieldName}" from RunContext. Run a prior step that produces "${fieldName}", or switch the input to "literal" or "omit".`;
}

/**
 * Immutably merges a completed step's outputs into a `RunContext`, recording
 * `stepOutputs[runStepId]` and updating latest convenience pointers for any
 * string fields present on `output`.
 */
export function applyStepOutputToContext(
  context: RunContext,
  runStepId: string,
  output: StepOutput,
): RunContext {
  return {
    ...context,
    ...(output.code !== undefined ? { code: output.code } : {}),
    ...(output.codeVerifier !== undefined ? { codeVerifier: output.codeVerifier } : {}),
    ...(output.state !== undefined ? { state: output.state } : {}),
    ...(output.nonce !== undefined ? { nonce: output.nonce } : {}),
    ...(output.accessToken !== undefined ? { accessToken: output.accessToken } : {}),
    ...(output.refreshToken !== undefined ? { refreshToken: output.refreshToken } : {}),
    ...(output.idToken !== undefined ? { idToken: output.idToken } : {}),
    ...(output.tokenType !== undefined ? { tokenType: output.tokenType } : {}),
    ...(output.scope !== undefined ? { scope: output.scope } : {}),
    stepOutputs: {
      ...context.stepOutputs,
      [runStepId]: output,
    },
  };
}
