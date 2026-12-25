import type { RunStep } from '@oidc-playground/shared';

export const RUN_CONTEXT_TARGET = '__run_context__' as const;

export type RunInspectionTarget = typeof RUN_CONTEXT_TARGET | string | null;

export type ContextualInspectorTabId =
  | 'tokens'
  | 'http'
  | 'inputs_outputs'
  | 'callback_params'
  | 'claims_response'
  | 'latest_tokens'
  | 'full_context';

export interface ContextualInspectorTab {
  id: ContextualInspectorTabId;
  label: string;
  count?: number;
}

export type InspectorTargetDescriptor = { kind: 'run_context' } | { kind: 'step'; step: RunStep };

/**
 * Computes the exact contextual tabs for the selected Run item per ADR 005:
 * - `token_exchange` / `token_refresh` -> Tokens, HTTP, Inputs & Outputs
 * - `authorize` -> Callback & Params, Inputs & Outputs
 * - `userinfo` -> Claims Response, HTTP, Inputs & Outputs
 * - `run_context` ("Run Context / Latest Tokens") -> Latest Tokens, Full Context
 */
export function getContextualInspectorTabs(
  target: InspectorTargetDescriptor,
  stepTraceCount?: number,
): ContextualInspectorTab[] {
  if (target.kind === 'run_context') {
    return [
      { id: 'latest_tokens', label: 'Latest Tokens' },
      { id: 'full_context', label: 'Full Context' },
    ];
  }

  const httpTab: ContextualInspectorTab =
    stepTraceCount !== undefined
      ? { id: 'http', label: 'HTTP', count: stepTraceCount }
      : { id: 'http', label: 'HTTP' };

  switch (target.step.type) {
    case 'token_exchange':
    case 'token_refresh':
      return [
        { id: 'tokens', label: 'Tokens' },
        httpTab,
        { id: 'inputs_outputs', label: 'Inputs & Outputs' },
      ];
    case 'authorize':
      return [
        { id: 'callback_params', label: 'Callback & Params' },
        { id: 'inputs_outputs', label: 'Inputs & Outputs' },
      ];
    case 'userinfo':
      return [
        { id: 'claims_response', label: 'Claims Response' },
        httpTab,
        { id: 'inputs_outputs', label: 'Inputs & Outputs' },
      ];
  }
}

export function formatStepElapsed(
  startedAt: string | null,
  completedAt: string | null,
): string | null {
  if (!startedAt || !completedAt) {
    return null;
  }
  const startMs = Date.parse(startedAt);
  const endMs = Date.parse(completedAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
    return null;
  }
  const diff = endMs - startMs;
  if (diff < 1000) {
    return `${Math.round(diff)}ms`;
  }
  return `${(diff / 1000).toFixed(2)}s`;
}
