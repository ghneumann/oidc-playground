import { describe, expect, it } from 'vitest';
import { type ExperimentStep, experimentStepSchema } from './experiment.js';
import {
  adHocStepInputSchema,
  httpTraceSchema,
  runIndexSchema,
  runSchema,
  runStatusSchema,
  runStepSchema,
  runStepStatusSchema,
  runUpdatePendingStepInputSchema,
  runUpdatedEventSchema,
  snapshotExperimentStep,
  toRunSummary,
} from './run.js';

const SERVER_ID = '11111111-1111-4111-8111-111111111111';
const CLIENT_ID = '22222222-2222-4222-8222-222222222222';
const EXPERIMENT_ID = '33333333-3333-4333-8333-333333333333';
const RUN_ID = '44444444-4444-4444-8444-444444444444';
const EXP_STEP_AUTH_ID = '55555555-5555-4555-8555-555555555555';
const EXP_STEP_TOKEN_ID = '66666666-6666-4666-8666-666666666666';
const EXP_STEP_REFRESH_ID = '77777777-7777-4777-8777-777777777777';
const RUN_STEP_AUTH_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const RUN_STEP_TOKEN_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const RUN_STEP_REFRESH_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const AD_HOC_STEP_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const TRACE_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const NOW = '2026-12-25T12:00:00.000Z';

describe('runStepSchema invariants and snapshotExperimentStep', () => {
  it('rewrites fromStepId references from experimentStepId to runStepId and deep-clones config', () => {
    const authStep: ExperimentStep = experimentStepSchema.parse({
      id: EXP_STEP_AUTH_ID,
      position: 0,
      name: 'Authorize',
      enabled: true,
      continueOnError: false,
      type: 'authorize',
      config: {
        pkceMode: 'S256',
        extraAuthParams: { prompt: 'consent' },
        openMode: 'system_browser',
      },
    });

    const tokenStep: ExperimentStep = experimentStepSchema.parse({
      id: EXP_STEP_TOKEN_ID,
      position: 1,
      name: 'Token Exchange',
      enabled: true,
      continueOnError: false,
      type: 'token_exchange',
      config: {
        code: { mode: 'from_context', fromStepId: EXP_STEP_AUTH_ID },
        codeVerifier: { mode: 'from_context', fromStepId: EXP_STEP_AUTH_ID },
        extraTokenParams: { resource: 'https://api.example.test' },
      },
    });

    const refreshStep: ExperimentStep = experimentStepSchema.parse({
      id: EXP_STEP_REFRESH_ID,
      position: 2,
      name: 'Refresh Token',
      enabled: true,
      continueOnError: true,
      type: 'token_refresh',
      config: {
        refreshToken: { mode: 'from_context', fromStepId: EXP_STEP_TOKEN_ID },
        extraTokenParams: {},
      },
    });

    const stepIdMap = new Map<string, string>([
      [EXP_STEP_AUTH_ID, RUN_STEP_AUTH_ID],
      [EXP_STEP_TOKEN_ID, RUN_STEP_TOKEN_ID],
      [EXP_STEP_REFRESH_ID, RUN_STEP_REFRESH_ID],
    ]);

    const authSnapshot = snapshotExperimentStep(authStep, RUN_STEP_AUTH_ID, stepIdMap);
    const tokenSnapshot = snapshotExperimentStep(tokenStep, RUN_STEP_TOKEN_ID, stepIdMap);
    const refreshSnapshot = snapshotExperimentStep(refreshStep, RUN_STEP_REFRESH_ID, stepIdMap);

    expect(authSnapshot.origin).toBe('template');
    expect(authSnapshot.experimentStepId).toBe(EXP_STEP_AUTH_ID);
    expect(authSnapshot.id).toBe(RUN_STEP_AUTH_ID);

    expect(tokenSnapshot.type).toBe('token_exchange');
    if (tokenSnapshot.type === 'token_exchange') {
      expect(tokenSnapshot.configSnapshot.code).toEqual({
        mode: 'from_context',
        fromStepId: RUN_STEP_AUTH_ID,
      });
      expect(tokenSnapshot.configSnapshot.codeVerifier).toEqual({
        mode: 'from_context',
        fromStepId: RUN_STEP_AUTH_ID,
      });

      // Mutating the original ExperimentStep must not mutate configSnapshot
      if (tokenStep.type === 'token_exchange') {
        tokenStep.config.extraTokenParams.resource = 'https://mutated.example.test';
      }
      expect(tokenSnapshot.configSnapshot.extraTokenParams.resource).toBe(
        'https://api.example.test',
      );
    }

    expect(refreshSnapshot.type).toBe('token_refresh');
    if (refreshSnapshot.type === 'token_refresh') {
      expect(refreshSnapshot.configSnapshot.refreshToken).toEqual({
        mode: 'from_context',
        fromStepId: RUN_STEP_TOKEN_ID,
      });
    }
  });

  it('accepts a valid ad_hoc RunStep with experimentStepId === null', () => {
    const adHocStep = runStepSchema.parse({
      id: AD_HOC_STEP_ID,
      experimentStepId: null,
      origin: 'ad_hoc',
      position: 3,
      type: 'userinfo',
      name: 'Ad-hoc UserInfo',
      enabled: true,
      continueOnError: false,
      configSnapshot: {
        method: 'GET',
        accessToken: { mode: 'from_context' },
      },
      status: 'pending',
      inputsResolved: null,
      outputs: null,
      errorMessage: null,
      traceIds: [],
      startedAt: null,
      completedAt: null,
    });

    expect(adHocStep.origin).toBe('ad_hoc');
    expect(adHocStep.experimentStepId).toBeNull();
  });

  it('rejects ad_hoc RunStep with non-null experimentStepId', () => {
    const result = runStepSchema.safeParse({
      id: AD_HOC_STEP_ID,
      experimentStepId: EXP_STEP_AUTH_ID,
      origin: 'ad_hoc',
      position: 0,
      type: 'userinfo',
      name: 'Invalid Ad-hoc Step',
      enabled: true,
      continueOnError: false,
      configSnapshot: {
        method: 'GET',
        accessToken: { mode: 'from_context' },
      },
      status: 'pending',
      inputsResolved: null,
      outputs: null,
      errorMessage: null,
      traceIds: [],
      startedAt: null,
      completedAt: null,
    });
    expect(result.success).toBe(false);
  });

  it('rejects template RunStep with null experimentStepId', () => {
    const result = runStepSchema.safeParse({
      id: RUN_STEP_AUTH_ID,
      experimentStepId: null,
      origin: 'template',
      position: 0,
      type: 'authorize',
      name: 'Invalid Template Step',
      enabled: true,
      continueOnError: false,
      configSnapshot: {
        pkceMode: 'S256',
        extraAuthParams: {},
        openMode: 'system_browser',
      },
      status: 'pending',
      inputsResolved: null,
      outputs: null,
      errorMessage: null,
      traceIds: [],
      startedAt: null,
      completedAt: null,
    });
    expect(result.success).toBe(false);
  });

  it('rejects mismatched step type and configSnapshot shape', () => {
    const result = runStepSchema.safeParse({
      id: AD_HOC_STEP_ID,
      experimentStepId: null,
      origin: 'ad_hoc',
      position: 0,
      type: 'userinfo',
      name: 'Mismatched Config',
      enabled: true,
      continueOnError: false,
      configSnapshot: {
        code: { mode: 'from_context' },
        codeVerifier: { mode: 'omit' },
        extraTokenParams: {},
      },
      status: 'pending',
      inputsResolved: null,
      outputs: null,
      errorMessage: null,
      traceIds: [],
      startedAt: null,
      completedAt: null,
    });
    expect(result.success).toBe(false);
  });
});

describe('runSchema, HttpTrace, RunSummary, and Run events', () => {
  it('validates a full Run with traces, converts to RunSummary, and validates RunIndex', () => {
    const trace = httpTraceSchema.parse({
      id: TRACE_ID,
      runId: RUN_ID,
      runStepId: RUN_STEP_TOKEN_ID,
      seq: 0,
      method: 'POST',
      url: 'http://127.0.0.1:4900/token',
      requestHeaders: { 'content-type': 'application/x-www-form-urlencoded' },
      requestBody: 'grant_type=authorization_code&code=abc',
      responseStatus: 200,
      responseHeaders: { 'content-type': 'application/json' },
      responseBody: '{"access_token":"tok"}',
      durationMs: 18,
      createdAt: NOW,
    });

    const run = runSchema.parse({
      schemaVersion: 1,
      id: RUN_ID,
      experimentId: EXPERIMENT_ID,
      clientId: CLIENT_ID,
      serverId: SERVER_ID,
      executionMode: 'step_by_step',
      status: 'paused',
      context: {
        accessToken: 'tok',
        stepOutputs: {
          [RUN_STEP_TOKEN_ID]: {
            accessToken: 'tok',
            tokenType: 'Bearer',
          },
        },
      },
      steps: [
        {
          id: RUN_STEP_TOKEN_ID,
          experimentStepId: EXP_STEP_TOKEN_ID,
          origin: 'template',
          position: 0,
          type: 'token_exchange',
          name: 'Exchange Code',
          enabled: true,
          continueOnError: false,
          configSnapshot: {
            code: { mode: 'literal', value: 'abc' },
            codeVerifier: { mode: 'omit' },
            extraTokenParams: {},
          },
          status: 'succeeded',
          inputsResolved: { code: 'abc' },
          outputs: { accessToken: 'tok', tokenType: 'Bearer' },
          errorMessage: null,
          traceIds: [TRACE_ID],
          startedAt: NOW,
          completedAt: NOW,
        },
      ],
      traces: [trace],
      startedAt: NOW,
      completedAt: null,
    });

    const summary = toRunSummary(run);
    expect(summary.stepCount).toBe(1);
    expect(summary.status).toBe('paused');

    const index = runIndexSchema.parse({
      schemaVersion: 1,
      runs: [summary],
    });
    expect(index.runs).toHaveLength(1);

    const event = runUpdatedEventSchema.parse({
      run,
      activeAuthorizeUrl: null,
    });
    expect(event.run.id).toBe(RUN_ID);
  });

  it('validates adHocStepInputSchema and runUpdatePendingStepInputSchema', () => {
    const adHoc = adHocStepInputSchema.parse({
      type: 'token_refresh',
      name: 'Replay Old Refresh Token',
      config: {
        refreshToken: { mode: 'from_context', fromStepId: RUN_STEP_TOKEN_ID },
      },
    });
    expect(adHoc.enabled).toBe(true);
    expect(adHoc.continueOnError).toBe(false);

    const update = runUpdatePendingStepInputSchema.parse({
      runId: RUN_ID,
      runStepId: AD_HOC_STEP_ID,
      patch: {
        type: 'userinfo',
        name: 'Updated UserInfo',
        config: {
          method: 'POST',
          accessToken: { mode: 'omit' },
        },
      },
    });
    expect(update.patch.type).toBe('userinfo');
  });

  it('enforces pause-only RunStatus and RunStepStatus enums by rejecting cancelled', () => {
    for (const status of [
      'pending',
      'running',
      'waiting_callback',
      'paused',
      'completed',
      'failed',
    ]) {
      expect(runStatusSchema.safeParse(status).success).toBe(true);
    }
    expect(runStatusSchema.safeParse('cancelled').success).toBe(false);

    for (const status of [
      'pending',
      'running',
      'waiting_callback',
      'succeeded',
      'failed',
      'skipped',
    ]) {
      expect(runStepStatusSchema.safeParse(status).success).toBe(true);
    }
    expect(runStepStatusSchema.safeParse('cancelled').success).toBe(false);
  });
});
