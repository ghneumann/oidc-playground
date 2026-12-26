import {
  type AuthorizeOpenMode,
  type AuthorizeStepConfig,
  DEFAULT_FROM_CONTEXT_SOURCE,
  type ExecutionMode,
  type Experiment,
  type ExperimentStep,
  type StepConfig,
  type StepType,
  type TokenExchangeStepConfig,
  type TokenRefreshStepConfig,
  type UserinfoStepConfig,
  type ValueSource,
  httpUrlSchema,
} from '@oidc-playground/shared';

export type RunLaunchKind = 'browser' | 'copy_url' | 'step_by_step';

export interface RunLaunchOptionMeta {
  kind: RunLaunchKind;
  label: string;
  description: string;
  executionMode: ExecutionMode;
}

export const RUN_LAUNCH_OPTIONS: readonly RunLaunchOptionMeta[] = [
  {
    kind: 'browser',
    label: 'Run All (Browser)',
    description: 'Auto-execute all steps and open the system browser',
    executionMode: 'auto',
  },
  {
    kind: 'copy_url',
    label: 'Run & Copy URL (Incognito)',
    description: 'Copy the authorize URL to open in a private window',
    executionMode: 'auto',
  },
  {
    kind: 'step_by_step',
    label: 'Run Step-by-Step',
    description: 'Pause after each step so you can inspect or add steps',
    executionMode: 'step_by_step',
  },
] as const;

export function getPrimaryRunAction(defaultExecutionMode: ExecutionMode): RunLaunchKind {
  return defaultExecutionMode === 'step_by_step' ? 'step_by_step' : 'browser';
}

export type StarterTemplateId = 'auth_code_pkce' | 'full_oidc_refresh' | 'blank';

export interface StarterTemplateMeta {
  id: StarterTemplateId;
  name: string;
  description: string;
  stepTypes: readonly StepType[];
}

export const STARTER_TEMPLATES: readonly StarterTemplateMeta[] = [
  {
    id: 'auth_code_pkce',
    name: 'Auth Code + PKCE',
    description: 'Standard authorization code flow with S256 PKCE and token exchange.',
    stepTypes: ['authorize', 'token_exchange'],
  },
  {
    id: 'full_oidc_refresh',
    name: 'Auth Code + PKCE + UserInfo + Refresh',
    description: 'Complete OIDC flow including UserInfo request and refresh token grant.',
    stepTypes: ['authorize', 'token_exchange', 'userinfo', 'token_refresh'],
  },
  {
    id: 'blank',
    name: 'Blank Experiment',
    description: 'Start with an empty pipeline and compose custom steps.',
    stepTypes: [],
  },
] as const;

export interface PriorStepOption {
  id: string;
  position: number;
  name: string;
  type: StepType;
}

export const STEP_TYPE_META: Record<
  StepType,
  { label: string; defaultName: string; description: string }
> = {
  authorize: {
    label: 'Authorize',
    defaultName: 'Authorize (PKCE)',
    description: 'Build authorization URL, start loopback listener, and capture callback code.',
  },
  token_exchange: {
    label: 'Token Exchange',
    defaultName: 'Token Exchange',
    description: 'Exchange authorization code for ID, access, and refresh tokens.',
  },
  userinfo: {
    label: 'UserInfo',
    defaultName: 'Fetch UserInfo',
    description: 'Call the OIDC UserInfo endpoint with a Bearer access token.',
  },
  token_refresh: {
    label: 'Token Refresh',
    defaultName: 'Refresh Token',
    description: 'Exchange a refresh token for a fresh set of tokens.',
  },
};

export function createBrowserUuid(): string {
  const randomUuid = globalThis.crypto?.randomUUID?.();
  if (typeof randomUuid === 'string' && randomUuid.length > 0) {
    return randomUuid;
  }
  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const byte6 = bytes[6] ?? 0;
  const byte8 = bytes[8] ?? 0;
  bytes[6] = (byte6 & 0x0f) | 0x40;
  bytes[8] = (byte8 & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function createDefaultStepConfig(
  type: StepType,
  options?: { defaultScopes?: string },
): StepConfig {
  switch (type) {
    case 'authorize':
      return {
        ...(options?.defaultScopes !== undefined ? { scopes: options.defaultScopes } : {}),
        pkceMode: 'S256',
        extraAuthParams: {},
        openMode: 'system_browser',
      } satisfies AuthorizeStepConfig;
    case 'token_exchange':
      return {
        code: { ...DEFAULT_FROM_CONTEXT_SOURCE },
        codeVerifier: { ...DEFAULT_FROM_CONTEXT_SOURCE },
        extraTokenParams: {},
      } satisfies TokenExchangeStepConfig;
    case 'userinfo':
      return {
        method: 'GET',
        accessToken: { ...DEFAULT_FROM_CONTEXT_SOURCE },
      } satisfies UserinfoStepConfig;
    case 'token_refresh':
      return {
        refreshToken: { ...DEFAULT_FROM_CONTEXT_SOURCE },
        extraTokenParams: {},
      } satisfies TokenRefreshStepConfig;
  }
}

export function createDefaultExperimentStep(
  type: StepType,
  position: number,
  options?: { defaultScopes?: string; generateId?: () => string; name?: string },
): ExperimentStep {
  const generateId = options?.generateId ?? createBrowserUuid;
  const base = {
    id: generateId(),
    position,
    name: options?.name ?? STEP_TYPE_META[type].defaultName,
    enabled: true,
    continueOnError: false,
  };

  switch (type) {
    case 'authorize':
      return {
        ...base,
        type: 'authorize',
        config: createDefaultStepConfig('authorize', options) as AuthorizeStepConfig,
      };
    case 'token_exchange':
      return {
        ...base,
        type: 'token_exchange',
        config: createDefaultStepConfig('token_exchange', options) as TokenExchangeStepConfig,
      };
    case 'userinfo':
      return {
        ...base,
        type: 'userinfo',
        config: createDefaultStepConfig('userinfo', options) as UserinfoStepConfig,
      };
    case 'token_refresh':
      return {
        ...base,
        type: 'token_refresh',
        config: createDefaultStepConfig('token_refresh', options) as TokenRefreshStepConfig,
      };
  }
}

export function applyStarterTemplate(
  templateId: StarterTemplateId,
  options?: { defaultScopes?: string; generateId?: () => string },
): ExperimentStep[] {
  const template = STARTER_TEMPLATES.find((item) => item.id === templateId);
  if (!template) {
    return [];
  }
  return template.stepTypes.map((type, index) => createDefaultExperimentStep(type, index, options));
}

export function reindexExperimentSteps(steps: readonly ExperimentStep[]): ExperimentStep[] {
  return steps.map((step, index) =>
    step.position === index
      ? step
      : {
          ...step,
          position: index,
        },
  );
}

function sanitizeValueSourceAgainstPriorIds(
  source: ValueSource,
  validPriorIds: ReadonlySet<string>,
): ValueSource {
  if (source.mode !== 'from_context' || !source.fromStepId) {
    return source;
  }
  if (validPriorIds.has(source.fromStepId)) {
    return source;
  }
  return { mode: 'from_context' };
}

/**
 * Ensures every `fromStepId` in a step pipeline only references steps strictly before it.
 */
export function sanitizeStepReferences(steps: readonly ExperimentStep[]): ExperimentStep[] {
  const seenIds = new Set<string>();
  return steps.map((step, index) => {
    const validPriorIds = new Set(seenIds);
    seenIds.add(step.id);

    const positioned = step.position === index ? step : { ...step, position: index };

    switch (positioned.type) {
      case 'authorize':
        return positioned;
      case 'token_exchange': {
        const nextCode = sanitizeValueSourceAgainstPriorIds(positioned.config.code, validPriorIds);
        const nextVerifier = sanitizeValueSourceAgainstPriorIds(
          positioned.config.codeVerifier,
          validPriorIds,
        );
        if (
          nextCode === positioned.config.code &&
          nextVerifier === positioned.config.codeVerifier
        ) {
          return positioned;
        }
        return {
          ...positioned,
          config: {
            ...positioned.config,
            code: nextCode,
            codeVerifier: nextVerifier,
          },
        };
      }
      case 'userinfo': {
        const nextToken = sanitizeValueSourceAgainstPriorIds(
          positioned.config.accessToken,
          validPriorIds,
        );
        if (nextToken === positioned.config.accessToken) {
          return positioned;
        }
        return {
          ...positioned,
          config: {
            ...positioned.config,
            accessToken: nextToken,
          },
        };
      }
      case 'token_refresh': {
        const nextRefresh = sanitizeValueSourceAgainstPriorIds(
          positioned.config.refreshToken,
          validPriorIds,
        );
        if (nextRefresh === positioned.config.refreshToken) {
          return positioned;
        }
        return {
          ...positioned,
          config: {
            ...positioned.config,
            refreshToken: nextRefresh,
          },
        };
      }
    }
  });
}

export function moveExperimentStep(
  steps: readonly ExperimentStep[],
  index: number,
  direction: 'up' | 'down',
): ExperimentStep[] {
  const targetIndex = direction === 'up' ? index - 1 : index + 1;
  if (index < 0 || index >= steps.length || targetIndex < 0 || targetIndex >= steps.length) {
    return [...steps];
  }
  const current = steps[index];
  const target = steps[targetIndex];
  if (!current || !target) {
    return [...steps];
  }
  const next = [...steps];
  next[index] = target;
  next[targetIndex] = current;
  return sanitizeStepReferences(reindexExperimentSteps(next));
}

export function duplicateExperimentStep(
  steps: readonly ExperimentStep[],
  index: number,
  generateId: () => string = createBrowserUuid,
): ExperimentStep[] {
  const source = steps[index];
  if (!source) {
    return [...steps];
  }
  const clonedConfig = structuredClone(source.config);
  const duplicated: ExperimentStep = {
    ...source,
    id: generateId(),
    name: `${source.name} (copy)`,
    config: clonedConfig,
  } as ExperimentStep;

  const next = [...steps.slice(0, index + 1), duplicated, ...steps.slice(index + 1)];
  return reindexExperimentSteps(next);
}

export function removeExperimentStep(
  steps: readonly ExperimentStep[],
  index: number,
): ExperimentStep[] {
  if (index < 0 || index >= steps.length) {
    return [...steps];
  }
  const remaining = steps.filter((_, idx) => idx !== index);
  return sanitizeStepReferences(reindexExperimentSteps(remaining));
}

export function getPriorStepOptions<
  TStep extends { id: string; position: number; name: string; type: StepType },
>(steps: readonly TStep[], currentIndex: number): PriorStepOption[] {
  if (currentIndex <= 0) {
    return [];
  }
  return steps.slice(0, currentIndex).map((step, idx) => ({
    id: step.id,
    position: idx,
    name: step.name,
    type: step.type,
  }));
}

function cleanOptionalString(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function normalizeStepConfig(type: StepType, config: StepConfig): StepConfig {
  switch (type) {
    case 'authorize': {
      const cfg = config as AuthorizeStepConfig;
      const normalized: AuthorizeStepConfig = {
        pkceMode: cfg.pkceMode,
        extraAuthParams: { ...cfg.extraAuthParams },
        openMode: cfg.openMode,
      };
      if (cfg.scopes !== undefined) {
        normalized.scopes = cfg.scopes;
      }
      const codeVerifierOverride = cleanOptionalString(cfg.codeVerifierOverride);
      if (codeVerifierOverride !== undefined) {
        normalized.codeVerifierOverride = codeVerifierOverride;
      }
      const stateOverride = cleanOptionalString(cfg.stateOverride);
      if (stateOverride !== undefined) {
        normalized.stateOverride = stateOverride;
      }
      const nonceOverride = cleanOptionalString(cfg.nonceOverride);
      if (nonceOverride !== undefined) {
        normalized.nonceOverride = nonceOverride;
      }
      const prompt = cleanOptionalString(cfg.prompt);
      if (prompt !== undefined) {
        normalized.prompt = prompt;
      }
      const acrValues = cleanOptionalString(cfg.acrValues);
      if (acrValues !== undefined) {
        normalized.acrValues = acrValues;
      }
      const loginHint = cleanOptionalString(cfg.loginHint);
      if (loginHint !== undefined) {
        normalized.loginHint = loginHint;
      }
      const audience = cleanOptionalString(cfg.audience);
      if (audience !== undefined) {
        normalized.audience = audience;
      }
      return normalized;
    }
    case 'token_exchange': {
      const cfg = config as TokenExchangeStepConfig;
      const normalized: TokenExchangeStepConfig = {
        code: cfg.code,
        codeVerifier: cfg.codeVerifier,
        extraTokenParams: { ...cfg.extraTokenParams },
      };
      const redirectUriOverride = cleanOptionalString(cfg.redirectUriOverride);
      if (redirectUriOverride !== undefined) {
        normalized.redirectUriOverride = redirectUriOverride;
      }
      return normalized;
    }
    case 'userinfo': {
      const cfg = config as UserinfoStepConfig;
      return {
        method: cfg.method,
        accessToken: cfg.accessToken,
      };
    }
    case 'token_refresh': {
      const cfg = config as TokenRefreshStepConfig;
      const normalized: TokenRefreshStepConfig = {
        refreshToken: cfg.refreshToken,
        extraTokenParams: { ...cfg.extraTokenParams },
      };
      const scope = cleanOptionalString(cfg.scope);
      if (scope !== undefined) {
        normalized.scope = scope;
      }
      return normalized;
    }
  }
}

export function applyAuthorizeOpenModeToSteps(
  steps: readonly ExperimentStep[],
  openMode: AuthorizeOpenMode,
): ExperimentStep[] {
  return steps.map((step) => {
    if (step.type !== 'authorize' || step.config.openMode === openMode) {
      return step;
    }
    return {
      ...step,
      config: {
        ...step.config,
        openMode,
      },
    };
  });
}

export function validateStepConfig(
  stepName: string,
  type: StepType,
  config: StepConfig,
): string | null {
  if (!stepName.trim()) {
    return 'Every step must have a non-empty name.';
  }
  if (type === 'token_exchange') {
    const cfg = config as TokenExchangeStepConfig;
    const redirect = cleanOptionalString(cfg.redirectUriOverride);
    if (redirect !== undefined) {
      const parsed = httpUrlSchema.safeParse(redirect);
      if (!parsed.success) {
        return `Step "${stepName}": redirect URI override must be a valid http:// or https:// URL.`;
      }
    }
  }
  return null;
}

export function validateExperimentDraft(
  name: string,
  steps: readonly ExperimentStep[],
): string | null {
  if (!name.trim()) {
    return 'Experiment name is required.';
  }
  for (const step of steps) {
    const stepErr = validateStepConfig(step.name, step.type, step.config);
    if (stepErr) {
      return stepErr;
    }
  }
  return null;
}

export function areExperimentDraftsEqual(
  experiment: Experiment,
  draft: {
    name: string;
    description: string;
    defaultExecutionMode: Experiment['defaultExecutionMode'];
    steps: readonly ExperimentStep[];
  },
): boolean {
  if (
    draft.name !== experiment.name ||
    draft.description !== experiment.description ||
    draft.defaultExecutionMode !== experiment.defaultExecutionMode
  ) {
    return false;
  }
  return JSON.stringify(draft.steps) === JSON.stringify(experiment.steps);
}

export function formatValueSourceSummary(
  source: ValueSource,
  priorSteps?: readonly PriorStepOption[],
): string {
  switch (source.mode) {
    case 'omit':
      return 'omitted';
    case 'literal': {
      const val = source.value;
      if (val.length === 0) {
        return 'literal ""';
      }
      const display = val.length > 18 ? `${val.slice(0, 15)}…` : val;
      return `literal "${display}"`;
    }
    case 'from_context': {
      if (source.fromStepId) {
        const match = priorSteps?.find((step) => step.id === source.fromStepId);
        return match ? `from #${match.position + 1}` : 'from pinned step';
      }
      return 'from context';
    }
  }
}

/**
 * Produces a concise 1-line summary of an ExperimentStep for collapsed Builder step cards.
 */
export function summarizeStep(
  step: ExperimentStep,
  options?: {
    priorSteps?: readonly PriorStepOption[];
    clientDefaultScopes?: string;
  },
): string {
  switch (step.type) {
    case 'authorize': {
      const parts: string[] = [`PKCE ${step.config.pkceMode}`];
      const rawScopes = step.config.scopes;
      if (rawScopes !== undefined) {
        const trimmed = rawScopes.trim();
        parts.push(trimmed.length > 0 ? trimmed : 'no scope');
      } else if (options?.clientDefaultScopes?.trim()) {
        parts.push(options.clientDefaultScopes.trim());
      } else {
        parts.push('default scopes');
      }
      if (step.config.openMode === 'copy_url') {
        parts.push('Copy URL');
      }
      if (step.config.prompt?.trim()) {
        parts.push(`prompt=${step.config.prompt.trim()}`);
      }
      if (
        step.config.codeVerifierOverride?.trim() ||
        step.config.stateOverride?.trim() ||
        step.config.nonceOverride?.trim()
      ) {
        parts.push('overrides');
      }
      return parts.join(' · ');
    }
    case 'token_exchange': {
      const parts: string[] = [
        `code: ${formatValueSourceSummary(step.config.code, options?.priorSteps)}`,
        `verifier: ${formatValueSourceSummary(step.config.codeVerifier, options?.priorSteps)}`,
      ];
      if (step.config.redirectUriOverride?.trim()) {
        parts.push('redirect override');
      }
      return parts.join(' · ');
    }
    case 'userinfo': {
      return `${step.config.method} · token: ${formatValueSourceSummary(step.config.accessToken, options?.priorSteps)}`;
    }
    case 'token_refresh': {
      const parts: string[] = [
        `refresh_token: ${formatValueSourceSummary(step.config.refreshToken, options?.priorSteps)}`,
      ];
      if (step.config.scope?.trim()) {
        parts.push(`scope: ${step.config.scope.trim()}`);
      }
      return parts.join(' · ');
    }
  }
}
