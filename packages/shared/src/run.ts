import { z } from 'zod';
import {
  httpUrlSchema,
  isoTimestampSchema,
  keyValueRecordSchema,
  schemaVersionSchema,
  uuidSchema,
} from './common.js';
import {
  type ExperimentStep,
  authorizeStepConfigSchema,
  executionModeSchema,
  rewriteStepConfigReferences,
  tokenExchangeStepConfigSchema,
  tokenRefreshStepConfigSchema,
  userinfoStepConfigSchema,
} from './experiment.js';

export const runStatusSchema = z.enum([
  'pending',
  'running',
  'waiting_callback',
  'paused',
  'completed',
  'failed',
  'cancelled',
]);
export type RunStatus = z.infer<typeof runStatusSchema>;

export const runStepStatusSchema = z.enum([
  'pending',
  'running',
  'waiting_callback',
  'succeeded',
  'failed',
  'skipped',
  'cancelled',
]);
export type RunStepStatus = z.infer<typeof runStepStatusSchema>;

export const runStepOriginSchema = z.enum(['template', 'ad_hoc']);
export type RunStepOrigin = z.infer<typeof runStepOriginSchema>;

export const stepOutputSchema = z
  .object({
    code: z.string().optional(),
    codeVerifier: z.string().optional(),
    codeChallenge: z.string().optional(),
    state: z.string().optional(),
    stateMatched: z.boolean().optional(),
    nonce: z.string().optional(),
    authorizeUrl: z.string().optional(),
    callbackParams: keyValueRecordSchema.optional(),
    accessToken: z.string().optional(),
    refreshToken: z.string().optional(),
    idToken: z.string().optional(),
    tokenType: z.string().optional(),
    expiresIn: z.number().optional(),
    scope: z.string().optional(),
    userinfo: z.record(z.string(), z.unknown()).optional(),
    oauthError: z.string().optional(),
    oauthErrorDescription: z.string().optional(),
    rawResponse: z.unknown().optional(),
  })
  .passthrough();
export type StepOutput = z.infer<typeof stepOutputSchema>;

export const runContextSchema = z.object({
  code: z.string().optional(),
  codeVerifier: z.string().optional(),
  state: z.string().optional(),
  nonce: z.string().optional(),
  accessToken: z.string().optional(),
  refreshToken: z.string().optional(),
  idToken: z.string().optional(),
  tokenType: z.string().optional(),
  scope: z.string().optional(),
  stepOutputs: z.record(z.string(), stepOutputSchema).default({}),
});
export type RunContext = z.infer<typeof runContextSchema>;

export const httpTraceSchema = z.object({
  id: uuidSchema,
  runId: uuidSchema,
  runStepId: uuidSchema,
  seq: z.number().int().nonnegative(),
  method: z.string().min(1),
  url: httpUrlSchema,
  requestHeaders: keyValueRecordSchema,
  requestBody: z.string().nullable(),
  responseStatus: z.number().int().nullable(),
  responseHeaders: keyValueRecordSchema,
  responseBody: z.string().nullable(),
  durationMs: z.number().nonnegative(),
  createdAt: isoTimestampSchema,
});
export type HttpTrace = z.infer<typeof httpTraceSchema>;

const runStepBaseFields = {
  id: uuidSchema,
  experimentStepId: uuidSchema.nullable(),
  origin: runStepOriginSchema,
  position: z.number().int().nonnegative(),
  name: z.string().min(1),
  enabled: z.boolean(),
  continueOnError: z.boolean(),
  status: runStepStatusSchema,
  inputsResolved: z.record(z.string(), z.unknown()).nullable(),
  outputs: stepOutputSchema.nullable(),
  errorMessage: z.string().nullable(),
  traceIds: z.array(uuidSchema),
  startedAt: isoTimestampSchema.nullable(),
  completedAt: isoTimestampSchema.nullable(),
};

const runStepDiscriminatedSchema = z.discriminatedUnion('type', [
  z
    .object({
      ...runStepBaseFields,
      type: z.literal('authorize'),
      configSnapshot: authorizeStepConfigSchema,
    })
    .strict(),
  z
    .object({
      ...runStepBaseFields,
      type: z.literal('token_exchange'),
      configSnapshot: tokenExchangeStepConfigSchema,
    })
    .strict(),
  z
    .object({
      ...runStepBaseFields,
      type: z.literal('userinfo'),
      configSnapshot: userinfoStepConfigSchema,
    })
    .strict(),
  z
    .object({
      ...runStepBaseFields,
      type: z.literal('token_refresh'),
      configSnapshot: tokenRefreshStepConfigSchema,
    })
    .strict(),
]);

export const runStepSchema = runStepDiscriminatedSchema.superRefine((step, ctx) => {
  if (step.origin === 'ad_hoc' && step.experimentStepId !== null) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['experimentStepId'],
      message: 'ad_hoc RunStep must have experimentStepId set to null',
    });
  }
  if (step.origin === 'template' && step.experimentStepId === null) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['experimentStepId'],
      message: 'template RunStep must reference a non-null experimentStepId',
    });
  }
});
export type RunStep = z.infer<typeof runStepSchema>;

export const runSchema = z.object({
  schemaVersion: schemaVersionSchema,
  id: uuidSchema,
  experimentId: uuidSchema,
  clientId: uuidSchema,
  serverId: uuidSchema,
  executionMode: executionModeSchema,
  status: runStatusSchema,
  context: runContextSchema,
  steps: z.array(runStepSchema),
  traces: z.array(httpTraceSchema),
  startedAt: isoTimestampSchema,
  completedAt: isoTimestampSchema.nullable(),
});
export type Run = z.infer<typeof runSchema>;

export const runSummarySchema = z.object({
  id: uuidSchema,
  experimentId: uuidSchema,
  clientId: uuidSchema,
  serverId: uuidSchema,
  status: runStatusSchema,
  executionMode: executionModeSchema,
  stepCount: z.number().int().nonnegative(),
  startedAt: isoTimestampSchema,
  completedAt: isoTimestampSchema.nullable(),
});
export type RunSummary = z.infer<typeof runSummarySchema>;

export const runIndexSchema = z.object({
  schemaVersion: schemaVersionSchema,
  runs: z.array(runSummarySchema),
});
export type RunIndex = z.infer<typeof runIndexSchema>;

export function toRunSummary(run: Run): RunSummary {
  return runSummarySchema.parse({
    id: run.id,
    experimentId: run.experimentId,
    clientId: run.clientId,
    serverId: run.serverId,
    status: run.status,
    executionMode: run.executionMode,
    stepCount: run.steps.length,
    startedAt: run.startedAt,
    completedAt: run.completedAt,
  });
}

export function snapshotExperimentStep(
  step: ExperimentStep,
  runStepId: string,
  stepIdMap: ReadonlyMap<string, string>,
): RunStep {
  const base = {
    id: runStepId,
    experimentStepId: step.id,
    origin: 'template' as const,
    position: step.position,
    name: step.name,
    enabled: step.enabled,
    continueOnError: step.continueOnError,
    status: 'pending' as const,
    inputsResolved: null,
    outputs: null,
    errorMessage: null,
    traceIds: [],
    startedAt: null,
    completedAt: null,
  };

  switch (step.type) {
    case 'authorize':
      return runStepSchema.parse({
        ...base,
        type: 'authorize',
        configSnapshot: rewriteStepConfigReferences('authorize', step.config, stepIdMap),
      });
    case 'token_exchange':
      return runStepSchema.parse({
        ...base,
        type: 'token_exchange',
        configSnapshot: rewriteStepConfigReferences('token_exchange', step.config, stepIdMap),
      });
    case 'userinfo':
      return runStepSchema.parse({
        ...base,
        type: 'userinfo',
        configSnapshot: rewriteStepConfigReferences('userinfo', step.config, stepIdMap),
      });
    case 'token_refresh':
      return runStepSchema.parse({
        ...base,
        type: 'token_refresh',
        configSnapshot: rewriteStepConfigReferences('token_refresh', step.config, stepIdMap),
      });
  }
}

export const runStartInputSchema = z
  .object({
    experimentId: uuidSchema,
    executionMode: executionModeSchema.optional(),
  })
  .strict();
export type RunStartInput = z.infer<typeof runStartInputSchema>;

const adHocStepBaseFields = {
  name: z.string().min(1),
  enabled: z.boolean().default(true),
  continueOnError: z.boolean().default(false),
};

export const adHocStepInputSchema = z.discriminatedUnion('type', [
  z
    .object({
      ...adHocStepBaseFields,
      type: z.literal('authorize'),
      config: authorizeStepConfigSchema.default({}),
    })
    .strict(),
  z
    .object({
      ...adHocStepBaseFields,
      type: z.literal('token_exchange'),
      config: tokenExchangeStepConfigSchema.default({}),
    })
    .strict(),
  z
    .object({
      ...adHocStepBaseFields,
      type: z.literal('userinfo'),
      config: userinfoStepConfigSchema.default({}),
    })
    .strict(),
  z
    .object({
      ...adHocStepBaseFields,
      type: z.literal('token_refresh'),
      config: tokenRefreshStepConfigSchema.default({}),
    })
    .strict(),
]);
export type AdHocStepInput = z.input<typeof adHocStepInputSchema>;

export const runAppendStepInputSchema = z
  .object({
    runId: uuidSchema,
    step: adHocStepInputSchema,
  })
  .strict();
export type RunAppendStepInput = z.input<typeof runAppendStepInputSchema>;

const pendingStepPatchBaseFields = {
  name: z.string().min(1).optional(),
  enabled: z.boolean().optional(),
  continueOnError: z.boolean().optional(),
};

export const runUpdatePendingStepPatchSchema = z.discriminatedUnion('type', [
  z
    .object({
      ...pendingStepPatchBaseFields,
      type: z.literal('authorize'),
      config: authorizeStepConfigSchema.optional(),
    })
    .strict(),
  z
    .object({
      ...pendingStepPatchBaseFields,
      type: z.literal('token_exchange'),
      config: tokenExchangeStepConfigSchema.optional(),
    })
    .strict(),
  z
    .object({
      ...pendingStepPatchBaseFields,
      type: z.literal('userinfo'),
      config: userinfoStepConfigSchema.optional(),
    })
    .strict(),
  z
    .object({
      ...pendingStepPatchBaseFields,
      type: z.literal('token_refresh'),
      config: tokenRefreshStepConfigSchema.optional(),
    })
    .strict(),
]);
export type RunUpdatePendingStepPatch = z.infer<typeof runUpdatePendingStepPatchSchema>;

export const runUpdatePendingStepInputSchema = z
  .object({
    runId: uuidSchema,
    runStepId: uuidSchema,
    patch: runUpdatePendingStepPatchSchema,
  })
  .strict();
export type RunUpdatePendingStepInput = z.infer<typeof runUpdatePendingStepInputSchema>;

export const runRemovePendingStepInputSchema = z
  .object({
    runId: uuidSchema,
    runStepId: uuidSchema,
  })
  .strict();
export type RunRemovePendingStepInput = z.infer<typeof runRemovePendingStepInputSchema>;

export const runUpdatedEventSchema = z.object({
  run: runSchema,
  activeAuthorizeUrl: httpUrlSchema.nullable().optional(),
});
export type RunUpdatedEvent = z.infer<typeof runUpdatedEventSchema>;
