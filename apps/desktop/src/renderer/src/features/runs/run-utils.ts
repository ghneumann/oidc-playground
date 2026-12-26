import type {
  AdHocStepInput,
  AuthorizeStepConfig,
  Run,
  RunStep,
  RunSummary,
  RunUpdatePendingStepPatch,
  StepConfig,
  StepType,
  TokenExchangeStepConfig,
  TokenRefreshStepConfig,
  UserinfoStepConfig,
} from '@oidc-playground/shared';
import {
  type PriorStepOption,
  STEP_TYPE_META,
  createDefaultStepConfig,
  normalizeStepConfig,
  validateStepConfig,
} from '../experiments/step-utils.js';
import { RUN_CONTEXT_TARGET } from '../inspector/step-inspector-utils.js';

export function formatDurationMs(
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

export function formatRunTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  const hours = String(date.getUTCHours()).padStart(2, '0');
  const minutes = String(date.getUTCMinutes()).padStart(2, '0');
  const seconds = String(date.getUTCSeconds()).padStart(2, '0');
  return `${year}-${month}-${day} ${hours}:${minutes}:${seconds} UTC`;
}

/**
 * Formats a Run start timestamp into a compact relative label for the Run History column.
 */
export function formatRelativeRunTime(iso: string, nowMs: number = Date.now()): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) {
    return iso;
  }
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 45) {
    return 'Just now';
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return `${diffMin}m ago`;
  }
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) {
    return `${diffHours}h ago`;
  }
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) {
    return 'Yesterday';
  }
  if (diffDays < 7) {
    return `${diffDays}d ago`;
  }
  const date = new Date(ts);
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${date.getUTCFullYear()}-${month}-${day}`;
}

/**
 * Returns a compact step progress string (e.g. `3/4` or `2 steps`) for Run History items.
 */
export function formatRunStepProgress(summary: RunSummary, loadedRun?: Run | null): string {
  if (loadedRun && loadedRun.id === summary.id) {
    const completedCount = loadedRun.steps.filter(
      (step) =>
        step.status === 'succeeded' ||
        step.status === 'failed' ||
        step.status === 'skipped' ||
        step.status === 'cancelled',
    ).length;
    return `${completedCount}/${loadedRun.steps.length}`;
  }
  if (summary.status === 'completed') {
    return `${summary.stepCount}/${summary.stepCount}`;
  }
  if (summary.status === 'pending') {
    return `0/${summary.stepCount}`;
  }
  return `${summary.stepCount} ${summary.stepCount === 1 ? 'step' : 'steps'}`;
}

/**
 * Picks the best initial inspector selection for a Run:
 * active step (`waiting_callback` / `running`) -> first step -> Run Context fallback.
 */
export function getDefaultSelectedTarget(run: Run | null): string | null {
  if (!run) {
    return null;
  }
  if (run.steps.length === 0) {
    return RUN_CONTEXT_TARGET;
  }
  const activeStep = run.steps.find(
    (step) => step.status === 'waiting_callback' || step.status === 'running',
  );
  if (activeStep) {
    return activeStep.id;
  }
  return run.steps[0]?.id ?? RUN_CONTEXT_TARGET;
}

export interface RunHydrationTransition {
  nextHydratedRunId: string | null;
  nextSelectedRun: Run | null | undefined;
}

/**
 * Computes the next hydration ref and immediate Run state when selecting a Run.
 * Clears `nextHydratedRunId` whenever a live `Run` snapshot is not provided so
 * switching away and back to a previously live-hydrated Run always reloads from disk.
 */
export function getNextRunHydrationState(
  runId: string | null,
  liveRun?: Run,
): RunHydrationTransition {
  if (liveRun && runId === liveRun.id) {
    return {
      nextHydratedRunId: runId,
      nextSelectedRun: liveRun,
    };
  }
  return {
    nextHydratedRunId: null,
    nextSelectedRun: runId === null ? null : undefined,
  };
}

export function shouldSkipRunFetch(
  selectedRunId: string | null,
  hydratedRunId: string | null,
): boolean {
  return selectedRunId !== null && hydratedRunId === selectedRunId;
}

export function getRunPriorSteps(
  steps: readonly RunStep[],
  beforeIndex?: number,
): PriorStepOption[] {
  const limit = beforeIndex === undefined ? steps.length : Math.max(0, beforeIndex);
  return steps.slice(0, limit).map((step, idx) => ({
    id: step.id,
    position: idx,
    name: step.name,
    type: step.type,
  }));
}

export function resolveWaitingAuthorizeUrl(
  run: Run | null,
  liveAuthorizeUrl?: string | null,
): string | null {
  if (!run || run.status !== 'waiting_callback') {
    return null;
  }
  if (liveAuthorizeUrl && liveAuthorizeUrl.trim().length > 0) {
    return liveAuthorizeUrl;
  }
  const waitingStep = run.steps.find(
    (step) => step.status === 'waiting_callback' && step.type === 'authorize',
  );
  if (waitingStep?.outputs?.authorizeUrl) {
    return waitingStep.outputs.authorizeUrl;
  }
  return null;
}

export function getRunExecutionCapabilities(run: Run | null): {
  isActivelyExecuting: boolean;
  hasPendingSteps: boolean;
  canStepNext: boolean;
  canContinue: boolean;
  canCancel: boolean;
  canAppendStep: boolean;
} {
  if (!run) {
    return {
      isActivelyExecuting: false,
      hasPendingSteps: false,
      canStepNext: false,
      canContinue: false,
      canCancel: false,
      canAppendStep: false,
    };
  }

  const isActivelyExecuting = run.status === 'running' || run.status === 'waiting_callback';
  const isTerminal =
    run.status === 'completed' || run.status === 'failed' || run.status === 'cancelled';
  const hasPendingSteps = run.steps.some((step) => step.status === 'pending');

  return {
    isActivelyExecuting,
    hasPendingSteps,
    canStepNext: !isActivelyExecuting && !isTerminal && hasPendingSteps,
    canContinue: !isActivelyExecuting && !isTerminal && hasPendingSteps,
    canCancel: isActivelyExecuting || run.status === 'paused' || run.status === 'pending',
    canAppendStep: !isActivelyExecuting,
  };
}

export function createDefaultAdHocDraft(
  type: StepType,
  defaultScopes?: string,
): {
  type: StepType;
  name: string;
  enabled: boolean;
  continueOnError: boolean;
  config: StepConfig;
} {
  return {
    type,
    name: `${STEP_TYPE_META[type].defaultName} (Ad-hoc)`,
    enabled: true,
    continueOnError: false,
    config: createDefaultStepConfig(type, { defaultScopes }),
  };
}

export function buildAdHocStepInput(draft: {
  type: StepType;
  name: string;
  enabled: boolean;
  continueOnError: boolean;
  config: StepConfig;
}): AdHocStepInput {
  const trimmedName = draft.name.trim();
  const validationError = validateStepConfig(trimmedName, draft.type, draft.config);
  if (validationError) {
    throw new Error(validationError);
  }
  const normalized = normalizeStepConfig(draft.type, draft.config);

  switch (draft.type) {
    case 'authorize':
      return {
        type: 'authorize',
        name: trimmedName,
        enabled: draft.enabled,
        continueOnError: draft.continueOnError,
        config: normalized as AuthorizeStepConfig,
      };
    case 'token_exchange':
      return {
        type: 'token_exchange',
        name: trimmedName,
        enabled: draft.enabled,
        continueOnError: draft.continueOnError,
        config: normalized as TokenExchangeStepConfig,
      };
    case 'userinfo':
      return {
        type: 'userinfo',
        name: trimmedName,
        enabled: draft.enabled,
        continueOnError: draft.continueOnError,
        config: normalized as UserinfoStepConfig,
      };
    case 'token_refresh':
      return {
        type: 'token_refresh',
        name: trimmedName,
        enabled: draft.enabled,
        continueOnError: draft.continueOnError,
        config: normalized as TokenRefreshStepConfig,
      };
  }
}

export function buildPendingStepPatch(
  stepType: StepType,
  draft: {
    name: string;
    enabled: boolean;
    continueOnError: boolean;
    config: StepConfig;
  },
): RunUpdatePendingStepPatch {
  const trimmedName = draft.name.trim();
  const validationError = validateStepConfig(trimmedName, stepType, draft.config);
  if (validationError) {
    throw new Error(validationError);
  }
  const normalized = normalizeStepConfig(stepType, draft.config);

  switch (stepType) {
    case 'authorize':
      return {
        type: 'authorize',
        name: trimmedName,
        enabled: draft.enabled,
        continueOnError: draft.continueOnError,
        config: normalized as AuthorizeStepConfig,
      };
    case 'token_exchange':
      return {
        type: 'token_exchange',
        name: trimmedName,
        enabled: draft.enabled,
        continueOnError: draft.continueOnError,
        config: normalized as TokenExchangeStepConfig,
      };
    case 'userinfo':
      return {
        type: 'userinfo',
        name: trimmedName,
        enabled: draft.enabled,
        continueOnError: draft.continueOnError,
        config: normalized as UserinfoStepConfig,
      };
    case 'token_refresh':
      return {
        type: 'token_refresh',
        name: trimmedName,
        enabled: draft.enabled,
        continueOnError: draft.continueOnError,
        config: normalized as TokenRefreshStepConfig,
      };
  }
}
