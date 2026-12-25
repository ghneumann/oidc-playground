import type { Run, RunStep } from '@oidc-playground/shared';

export type InspectableTokenTab = 'id_token' | 'access_token' | 'refresh_token';

export interface ResolvedRunToken {
  kind: InspectableTokenTab;
  token: string | null;
  sourceLabel: string | null;
  sourceStepId: string | null;
  expectedNonce: string | undefined;
  accessTokenForAtHash: string | undefined;
}

const TOKEN_OUTPUT_FIELD: Record<InspectableTokenTab, 'idToken' | 'accessToken' | 'refreshToken'> =
  {
    id_token: 'idToken',
    access_token: 'accessToken',
    refresh_token: 'refreshToken',
  };

function getNonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function resolveExpectedNonceForStep(run: Run, targetStep: RunStep | null): string | undefined {
  if (targetStep) {
    const stepNonce = getNonEmptyString(targetStep.outputs?.nonce);
    if (stepNonce) {
      return stepNonce;
    }

    const targetIndex = run.steps.findIndex((step) => step.id === targetStep.id);
    if (targetIndex > 0) {
      for (let i = targetIndex - 1; i >= 0; i -= 1) {
        const priorNonce = getNonEmptyString(run.steps[i]?.outputs?.nonce);
        if (priorNonce) {
          return priorNonce;
        }
      }
    }
  }

  const contextNonce = getNonEmptyString(run.context.nonce);
  if (contextNonce) {
    return contextNonce;
  }

  for (let i = run.steps.length - 1; i >= 0; i -= 1) {
    const stepNonce = getNonEmptyString(run.steps[i]?.outputs?.nonce);
    if (stepNonce) {
      return stepNonce;
    }
  }

  return undefined;
}

/**
 * Resolves the active `id_token`, `access_token`, or `refresh_token` for a Run:
 * prefers tokens produced by `selectedStepId` when that step emitted the requested token,
 * otherwise falls back to `run.context`.
 * Also tracks `sourceLabel` (`step name` vs `Run context`), `expectedNonce`, and `accessTokenForAtHash`.
 */
export function resolveRunToken(
  run: Run | null,
  selectedStepId: string | null,
  kind: InspectableTokenTab,
): ResolvedRunToken {
  if (!run) {
    return {
      kind,
      token: null,
      sourceLabel: null,
      sourceStepId: null,
      expectedNonce: undefined,
      accessTokenForAtHash: undefined,
    };
  }

  const outputField = TOKEN_OUTPUT_FIELD[kind];
  const selectedStep =
    selectedStepId !== null ? (run.steps.find((step) => step.id === selectedStepId) ?? null) : null;

  const stepToken = selectedStep
    ? getNonEmptyString(selectedStep.outputs?.[outputField])
    : undefined;
  if (selectedStep && stepToken) {
    const accessTokenForAtHash =
      kind === 'id_token'
        ? (getNonEmptyString(selectedStep.outputs?.accessToken) ??
          getNonEmptyString(run.context.accessToken))
        : undefined;

    return {
      kind,
      token: stepToken,
      sourceLabel: selectedStep.name,
      sourceStepId: selectedStep.id,
      expectedNonce:
        kind === 'id_token' ? resolveExpectedNonceForStep(run, selectedStep) : undefined,
      accessTokenForAtHash,
    };
  }

  const contextToken = getNonEmptyString(run.context[outputField]);
  if (contextToken) {
    return {
      kind,
      token: contextToken,
      sourceLabel: 'Run context',
      sourceStepId: null,
      expectedNonce: kind === 'id_token' ? resolveExpectedNonceForStep(run, null) : undefined,
      accessTokenForAtHash:
        kind === 'id_token' ? getNonEmptyString(run.context.accessToken) : undefined,
    };
  }

  return {
    kind,
    token: null,
    sourceLabel: null,
    sourceStepId: null,
    expectedNonce: undefined,
    accessTokenForAtHash: undefined,
  };
}

/**
 * Resolves all three token tabs for quick badge/availability display.
 */
export function resolveAllRunTokens(
  run: Run | null,
  selectedStepId: string | null,
): Record<InspectableTokenTab, ResolvedRunToken> {
  return {
    id_token: resolveRunToken(run, selectedStepId, 'id_token'),
    access_token: resolveRunToken(run, selectedStepId, 'access_token'),
    refresh_token: resolveRunToken(run, selectedStepId, 'refresh_token'),
  };
}
