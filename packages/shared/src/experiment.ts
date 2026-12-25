import { z } from 'zod';
import {
  httpUrlSchema,
  isoTimestampSchema,
  keyValueRecordSchema,
  schemaVersionSchema,
  uuidSchema,
} from './common.js';
import {
  DEFAULT_FROM_CONTEXT_SOURCE,
  rewriteValueSourceStepId,
  valueSourceSchema,
} from './value-source.js';

export const executionModeSchema = z.enum(['auto', 'step_by_step']);
export type ExecutionMode = z.infer<typeof executionModeSchema>;

export const STEP_TYPES = ['authorize', 'token_exchange', 'userinfo', 'token_refresh'] as const;
export const stepTypeSchema = z.enum(STEP_TYPES);
export type StepType = z.infer<typeof stepTypeSchema>;

export const pkceModeSchema = z.enum(['S256', 'plain', 'off']);
export type PkceMode = z.infer<typeof pkceModeSchema>;

export const authorizeOpenModeSchema = z.enum(['system_browser', 'copy_url']);
export type AuthorizeOpenMode = z.infer<typeof authorizeOpenModeSchema>;

export const authorizeStepConfigSchema = z
  .object({
    scopes: z.string().optional(),
    pkceMode: pkceModeSchema.default('S256'),
    codeVerifierOverride: z.string().optional(),
    stateOverride: z.string().optional(),
    nonceOverride: z.string().optional(),
    prompt: z.string().optional(),
    acrValues: z.string().optional(),
    loginHint: z.string().optional(),
    audience: z.string().optional(),
    extraAuthParams: keyValueRecordSchema.default({}),
    openMode: authorizeOpenModeSchema.default('system_browser'),
  })
  .strict();
export type AuthorizeStepConfig = z.infer<typeof authorizeStepConfigSchema>;

export const tokenExchangeStepConfigSchema = z
  .object({
    code: valueSourceSchema.default(DEFAULT_FROM_CONTEXT_SOURCE),
    codeVerifier: valueSourceSchema.default(DEFAULT_FROM_CONTEXT_SOURCE),
    redirectUriOverride: httpUrlSchema.optional(),
    extraTokenParams: keyValueRecordSchema.default({}),
  })
  .strict();
export type TokenExchangeStepConfig = z.infer<typeof tokenExchangeStepConfigSchema>;

export const userinfoMethodSchema = z.enum(['GET', 'POST']);
export type UserinfoMethod = z.infer<typeof userinfoMethodSchema>;

export const userinfoStepConfigSchema = z
  .object({
    method: userinfoMethodSchema.default('GET'),
    accessToken: valueSourceSchema.default(DEFAULT_FROM_CONTEXT_SOURCE),
  })
  .strict();
export type UserinfoStepConfig = z.infer<typeof userinfoStepConfigSchema>;

export const tokenRefreshStepConfigSchema = z
  .object({
    refreshToken: valueSourceSchema.default(DEFAULT_FROM_CONTEXT_SOURCE),
    scope: z.string().optional(),
    extraTokenParams: keyValueRecordSchema.default({}),
  })
  .strict();
export type TokenRefreshStepConfig = z.infer<typeof tokenRefreshStepConfigSchema>;

export type StepConfigByType = {
  authorize: AuthorizeStepConfig;
  token_exchange: TokenExchangeStepConfig;
  userinfo: UserinfoStepConfig;
  token_refresh: TokenRefreshStepConfig;
};

export type StepConfig = StepConfigByType[StepType];

const experimentStepBaseFields = {
  id: uuidSchema,
  position: z.number().int().nonnegative(),
  name: z.string().min(1),
  enabled: z.boolean().default(true),
  continueOnError: z.boolean().default(false),
};

export const authorizeExperimentStepSchema = z
  .object({
    ...experimentStepBaseFields,
    type: z.literal('authorize'),
    config: authorizeStepConfigSchema,
  })
  .strict();

export const tokenExchangeExperimentStepSchema = z
  .object({
    ...experimentStepBaseFields,
    type: z.literal('token_exchange'),
    config: tokenExchangeStepConfigSchema,
  })
  .strict();

export const userinfoExperimentStepSchema = z
  .object({
    ...experimentStepBaseFields,
    type: z.literal('userinfo'),
    config: userinfoStepConfigSchema,
  })
  .strict();

export const tokenRefreshExperimentStepSchema = z
  .object({
    ...experimentStepBaseFields,
    type: z.literal('token_refresh'),
    config: tokenRefreshStepConfigSchema,
  })
  .strict();

export const experimentStepSchema = z.discriminatedUnion('type', [
  authorizeExperimentStepSchema,
  tokenExchangeExperimentStepSchema,
  userinfoExperimentStepSchema,
  tokenRefreshExperimentStepSchema,
]);
export type ExperimentStep = z.infer<typeof experimentStepSchema>;

const stepDraftBaseFields = {
  id: uuidSchema.optional(),
  position: z.number().int().nonnegative().optional(),
  name: z.string().min(1),
  enabled: z.boolean().default(true),
  continueOnError: z.boolean().default(false),
};

export const experimentStepDraftSchema = z.discriminatedUnion('type', [
  z
    .object({
      ...stepDraftBaseFields,
      type: z.literal('authorize'),
      config: authorizeStepConfigSchema.default({}),
    })
    .strict(),
  z
    .object({
      ...stepDraftBaseFields,
      type: z.literal('token_exchange'),
      config: tokenExchangeStepConfigSchema.default({}),
    })
    .strict(),
  z
    .object({
      ...stepDraftBaseFields,
      type: z.literal('userinfo'),
      config: userinfoStepConfigSchema.default({}),
    })
    .strict(),
  z
    .object({
      ...stepDraftBaseFields,
      type: z.literal('token_refresh'),
      config: tokenRefreshStepConfigSchema.default({}),
    })
    .strict(),
]);
export type ExperimentStepDraft = z.input<typeof experimentStepDraftSchema>;

export const experimentSchema = z.object({
  schemaVersion: schemaVersionSchema,
  id: uuidSchema,
  clientId: uuidSchema,
  name: z.string().min(1),
  description: z.string().default(''),
  defaultExecutionMode: executionModeSchema.default('auto'),
  steps: z.array(experimentStepSchema),
  createdAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema,
});
export type Experiment = z.infer<typeof experimentSchema>;

export const experimentCreateInputSchema = z
  .object({
    clientId: uuidSchema,
    name: z.string().min(1),
    description: z.string().default(''),
    defaultExecutionMode: executionModeSchema.default('auto'),
    steps: z.array(experimentStepDraftSchema).default([]),
  })
  .strict();
export type ExperimentCreateInput = z.input<typeof experimentCreateInputSchema>;

export const experimentUpdateInputSchema = z
  .object({
    name: z.string().min(1).optional(),
    description: z.string().optional(),
    defaultExecutionMode: executionModeSchema.optional(),
    steps: z.array(experimentStepSchema).optional(),
  })
  .strict();
export type ExperimentUpdateInput = z.infer<typeof experimentUpdateInputSchema>;

export function rewriteStepConfigReferences<T extends StepType>(
  type: T,
  config: StepConfigByType[T],
  stepIdMap: ReadonlyMap<string, string>,
): StepConfigByType[T] {
  switch (type) {
    case 'authorize': {
      const cfg = config as AuthorizeStepConfig;
      return {
        ...cfg,
        extraAuthParams: { ...cfg.extraAuthParams },
      } as StepConfigByType[T];
    }
    case 'token_exchange': {
      const cfg = config as TokenExchangeStepConfig;
      return {
        ...cfg,
        code: rewriteValueSourceStepId(cfg.code, stepIdMap),
        codeVerifier: rewriteValueSourceStepId(cfg.codeVerifier, stepIdMap),
        extraTokenParams: { ...cfg.extraTokenParams },
      } as StepConfigByType[T];
    }
    case 'userinfo': {
      const cfg = config as UserinfoStepConfig;
      return {
        ...cfg,
        accessToken: rewriteValueSourceStepId(cfg.accessToken, stepIdMap),
      } as StepConfigByType[T];
    }
    case 'token_refresh': {
      const cfg = config as TokenRefreshStepConfig;
      return {
        ...cfg,
        refreshToken: rewriteValueSourceStepId(cfg.refreshToken, stepIdMap),
        extraTokenParams: { ...cfg.extraTokenParams },
      } as StepConfigByType[T];
    }
  }
}
