import { randomUUID } from 'node:crypto';
import {
  type CallbackServerHandle,
  type StartCallbackServerOptions,
  startCallbackServer as defaultStartCallbackServer,
} from '@oidc-playground/callback-server';
import {
  type StepRegistry,
  applyStepOutputToContext,
  resolveEffectiveEndpoints,
} from '@oidc-playground/oauth-core';
import {
  type ClientRepository,
  type ExperimentRepository,
  type HttpTrace,
  type Run,
  type RunAppendStepInput,
  type RunRemovePendingStepInput,
  type RunRepository,
  type RunStartInput,
  type RunStep,
  type RunUpdatePendingStepInput,
  type RunUpdatedEvent,
  SCHEMA_VERSION,
  type ServerRepository,
  type StepExecutionContext,
  type StepExecutionResult,
  httpTraceSchema,
  runAppendStepInputSchema,
  runRemovePendingStepInputSchema,
  runSchema,
  runStartInputSchema,
  runStepSchema,
  runUpdatePendingStepInputSchema,
  runUpdatedEventSchema,
  snapshotExperimentStep,
  uuidSchema,
} from '@oidc-playground/shared';
import { assertSafeExternalHttpUrl } from './url-guard.js';

export type FlowRunnerErrorCode =
  | 'NOT_FOUND'
  | 'ALREADY_RUNNING'
  | 'RUN_NOT_RESUMABLE'
  | 'NO_PENDING_STEPS'
  | 'INVALID_STEP_STATE'
  | 'VALIDATION_ERROR';

export class FlowRunnerError extends Error {
  readonly code: FlowRunnerErrorCode;
  override readonly cause?: unknown;

  constructor(code: FlowRunnerErrorCode, message: string, options?: { cause?: unknown }) {
    super(message);
    this.name = 'FlowRunnerError';
    this.code = code;
    if (options?.cause !== undefined) {
      this.cause = options.cause;
    }
  }
}

export interface FlowRunnerOptions {
  servers: ServerRepository;
  clients: ClientRepository;
  experiments: ExperimentRepository;
  runs: RunRepository;
  stepRegistry: StepRegistry;
  startCallbackServer?: (options: StartCallbackServerOptions) => Promise<CallbackServerHandle>;
  openExternal: (url: string) => Promise<void> | void;
  copyToClipboard: (text: string) => Promise<void> | void;
  onRunUpdated?: (event: RunUpdatedEvent) => void;
  callbackTimeoutMs?: number;
  now?: () => string;
  generateId?: () => string;
}

type ActiveStopMode = 'pause' | 'abort';

interface ActiveRunState {
  readonly runId: string;
  readonly experimentId: string;
  readonly clientId: string;
  readonly serverId: string;
  readonly abortController: AbortController;
  activeCallback: CallbackServerHandle | null;
  stopMode: ActiveStopMode | null;
  readonly completionPromise: Promise<Run>;
}

function isActiveStopping(activeState: ActiveRunState): boolean {
  return activeState.stopMode !== null || activeState.abortController.signal.aborted;
}

function revertStepToPending(step: RunStep): RunStep {
  return runStepSchema.parse({
    ...step,
    status: 'pending',
    inputsResolved: null,
    outputs: null,
    errorMessage: null,
    traceIds: [],
    startedAt: null,
    completedAt: null,
  });
}

function revertActiveStepsToPending(run: Run): Run {
  const revertedStepIds = new Set<string>();
  const removedTraceIds = new Set<string>();
  const updatedSteps = run.steps.map((step) => {
    if (step.status === 'running' || step.status === 'waiting_callback') {
      revertedStepIds.add(step.id);
      for (const traceId of step.traceIds) {
        removedTraceIds.add(traceId);
      }
      return revertStepToPending(step);
    }
    return step;
  });

  const remainingTraces =
    revertedStepIds.size > 0 || removedTraceIds.size > 0
      ? run.traces.filter(
          (trace) => !removedTraceIds.has(trace.id) && !revertedStepIds.has(trace.runStepId),
        )
      : run.traces;

  return runSchema.parse({
    ...run,
    status: 'paused',
    completedAt: null,
    steps: updatedSteps,
    traces: remainingTraces,
  });
}

function revertStepAttemptToPending(run: Run, stepIndex: number): Run {
  const existingStep = run.steps[stepIndex];
  if (!existingStep) {
    return run;
  }

  const removedTraceIds = new Set<string>(existingStep.traceIds);
  const nextSteps = [...run.steps];
  nextSteps[stepIndex] = revertStepToPending(existingStep);

  const remainingTraces = run.traces.filter(
    (trace) => !removedTraceIds.has(trace.id) && trace.runStepId !== existingStep.id,
  );

  return runSchema.parse({
    ...run,
    steps: nextSteps,
    traces: remainingTraces,
  });
}

function createAbortError(message: string): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

function sanitizeInputsResolved(
  inputs: Record<string, unknown> | null,
): Record<string, unknown> | null {
  if (inputs === null) {
    return null;
  }
  const cloned = structuredClone(inputs);
  return Object.fromEntries(
    Object.entries(cloned).filter(([key]) => key !== 'clientSecret' && key !== 'client_secret'),
  );
}

function formatErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Unified OAuth/OIDC run execution engine supporting `auto` and `step_by_step` modes,
 * `fromStepId` snapshot rewriting, on-demand loopback callback orchestration,
 * disk re-hydration for historical runs, and ad-hoc step mutations.
 */
export class FlowRunner {
  private readonly servers: ServerRepository;
  private readonly clients: ClientRepository;
  private readonly experiments: ExperimentRepository;
  private readonly runs: RunRepository;
  private readonly stepRegistry: StepRegistry;
  private readonly startCallbackServer: (
    options: StartCallbackServerOptions,
  ) => Promise<CallbackServerHandle>;
  private readonly openExternal: (url: string) => Promise<void> | void;
  private readonly copyToClipboard: (text: string) => Promise<void> | void;
  private readonly onRunUpdated?: (event: RunUpdatedEvent) => void;
  private readonly callbackTimeoutMs?: number;
  private readonly now: () => string;
  private readonly generateId: () => string;
  private readonly activeRuns = new Map<string, ActiveRunState>();

  constructor(options: FlowRunnerOptions) {
    this.servers = options.servers;
    this.clients = options.clients;
    this.experiments = options.experiments;
    this.runs = options.runs;
    this.stepRegistry = options.stepRegistry;
    this.startCallbackServer = options.startCallbackServer ?? defaultStartCallbackServer;
    this.openExternal = options.openExternal;
    this.copyToClipboard = options.copyToClipboard;
    this.onRunUpdated = options.onRunUpdated;
    this.callbackTimeoutMs = options.callbackTimeoutMs;
    this.now = options.now ?? (() => new Date().toISOString());
    this.generateId = options.generateId ?? (() => randomUUID());
  }

  isRunActive(runId: string): boolean {
    return this.activeRuns.has(runId);
  }

  async start(input: RunStartInput): Promise<Run> {
    const parsedInput = runStartInputSchema.safeParse(input);
    if (!parsedInput.success) {
      throw new FlowRunnerError(
        'VALIDATION_ERROR',
        `Invalid RunStartInput: ${parsedInput.error.issues.map((i) => i.message).join('; ')}`,
        { cause: parsedInput.error },
      );
    }

    const experiment = await this.experiments.getById(parsedInput.data.experimentId);
    if (!experiment) {
      throw new FlowRunnerError(
        'NOT_FOUND',
        `Experiment "${parsedInput.data.experimentId}" not found`,
      );
    }

    const client = await this.clients.getById(experiment.clientId);
    if (!client) {
      throw new FlowRunnerError('NOT_FOUND', `Client "${experiment.clientId}" not found`);
    }

    const server = await this.servers.getById(client.serverId);
    if (!server) {
      throw new FlowRunnerError('NOT_FOUND', `Server "${client.serverId}" not found`);
    }

    const sortedSteps = [...experiment.steps].sort((a, b) => a.position - b.position);
    const stepIdMap = new Map<string, string>();
    for (const step of sortedSteps) {
      stepIdMap.set(step.id, this.generateId());
    }

    const runSteps: RunStep[] = sortedSteps.map((step, index) => {
      const runStepId = stepIdMap.get(step.id);
      if (!runStepId) {
        throw new Error(`Missing mapped runStepId for experiment step "${step.id}"`);
      }
      const snapshot = snapshotExperimentStep(step, runStepId, stepIdMap);
      return snapshot.position === index
        ? snapshot
        : runStepSchema.parse({
            ...snapshot,
            position: index,
          });
    });

    const executionMode = parsedInput.data.executionMode ?? experiment.defaultExecutionMode;
    const initialRun = runSchema.parse({
      schemaVersion: SCHEMA_VERSION,
      id: this.generateId(),
      experimentId: experiment.id,
      clientId: client.id,
      serverId: server.id,
      executionMode,
      status: 'pending',
      context: { stepOutputs: {} },
      steps: runSteps,
      traces: [],
      startedAt: this.now(),
      completedAt: null,
    });

    const saved = await this.persistAndEmit(initialRun, null);
    if (executionMode === 'step_by_step') {
      return saved;
    }

    return this.runExecution(saved, 'all');
  }

  async stepNext(runId: string): Promise<Run> {
    const validRunId = this.parseUuid(runId, 'runId');
    this.assertNotActive(validRunId);

    const run = await this.rehydrateRun(validRunId);
    this.assertResumableWithPendingSteps(run);

    return this.runExecution(run, 'single');
  }

  async continue(runId: string): Promise<Run> {
    const validRunId = this.parseUuid(runId, 'runId');
    this.assertNotActive(validRunId);

    const run = await this.rehydrateRun(validRunId);
    this.assertResumableWithPendingSteps(run);

    return this.runExecution(run, 'all');
  }

  async pause(runId: string): Promise<Run> {
    const validRunId = this.parseUuid(runId, 'runId');
    const active = this.activeRuns.get(validRunId);

    if (active) {
      return this.stopActiveRun(active, 'pause', 'Run paused by user');
    }

    const run = await this.rehydrateRun(validRunId);
    if (run.status === 'completed' || run.status === 'failed') {
      return run;
    }

    const hasActiveSteps = run.steps.some(
      (step) => step.status === 'running' || step.status === 'waiting_callback',
    );
    if (run.status === 'paused' && !hasActiveSteps) {
      return run;
    }

    const pausedRun = revertActiveStepsToPending(run);
    return this.persistAndEmit(pausedRun, null);
  }

  async shutdown(): Promise<void> {
    await this.abortRunsFor({});
  }

  async abortRunsFor(filter: {
    runId?: string;
    experimentId?: string;
    clientId?: string;
    serverId?: string;
  }): Promise<void> {
    const matching: ActiveRunState[] = [];
    for (const active of this.activeRuns.values()) {
      if (filter.runId !== undefined && active.runId !== filter.runId) {
        continue;
      }
      if (filter.experimentId !== undefined && active.experimentId !== filter.experimentId) {
        continue;
      }
      if (filter.clientId !== undefined && active.clientId !== filter.clientId) {
        continue;
      }
      if (filter.serverId !== undefined && active.serverId !== filter.serverId) {
        continue;
      }
      matching.push(active);
    }
    await Promise.allSettled(
      matching.map((active) => this.stopActiveRun(active, 'abort', 'Run aborted during teardown')),
    );
  }

  private stopActiveRun(
    active: ActiveRunState,
    mode: ActiveStopMode,
    reason: string,
  ): Promise<Run> {
    if (active.stopMode !== 'abort') {
      active.stopMode = mode;
    }
    active.abortController.abort(createAbortError(reason));
    if (active.activeCallback !== null) {
      const callbackHandle = active.activeCallback;
      active.activeCallback = null;
      callbackHandle.cancel();
    }
    return active.completionPromise;
  }

  async appendStep(input: RunAppendStepInput): Promise<Run> {
    const parsedInput = runAppendStepInputSchema.safeParse(input);
    if (!parsedInput.success) {
      throw new FlowRunnerError(
        'VALIDATION_ERROR',
        `Invalid RunAppendStepInput: ${parsedInput.error.issues.map((i) => i.message).join('; ')}`,
        { cause: parsedInput.error },
      );
    }

    this.assertNotActive(parsedInput.data.runId);
    const run = await this.rehydrateRun(parsedInput.data.runId);

    const nextPosition =
      run.steps.length === 0 ? 0 : Math.max(...run.steps.map((step) => step.position)) + 1;

    const adHocStep = runStepSchema.parse({
      id: this.generateId(),
      experimentStepId: null,
      origin: 'ad_hoc',
      position: nextPosition,
      type: parsedInput.data.step.type,
      name: parsedInput.data.step.name,
      enabled: parsedInput.data.step.enabled,
      continueOnError: parsedInput.data.step.continueOnError,
      configSnapshot: structuredClone(parsedInput.data.step.config),
      status: 'pending',
      inputsResolved: null,
      outputs: null,
      errorMessage: null,
      traceIds: [],
      startedAt: null,
      completedAt: null,
    });

    const shouldResumeToPaused = run.status === 'completed' || run.status === 'failed';

    const updatedRun = runSchema.parse({
      ...run,
      status: shouldResumeToPaused ? 'paused' : run.status,
      completedAt: shouldResumeToPaused ? null : run.completedAt,
      steps: [...run.steps, adHocStep],
    });

    return this.persistAndEmit(updatedRun, null);
  }

  async updatePendingStep(input: RunUpdatePendingStepInput): Promise<Run> {
    const parsedInput = runUpdatePendingStepInputSchema.safeParse(input);
    if (!parsedInput.success) {
      throw new FlowRunnerError(
        'VALIDATION_ERROR',
        `Invalid RunUpdatePendingStepInput: ${parsedInput.error.issues.map((i) => i.message).join('; ')}`,
        { cause: parsedInput.error },
      );
    }

    this.assertNotActive(parsedInput.data.runId);
    const run = await this.rehydrateRun(parsedInput.data.runId);

    const stepIndex = run.steps.findIndex((step) => step.id === parsedInput.data.runStepId);
    if (stepIndex === -1) {
      throw new FlowRunnerError(
        'NOT_FOUND',
        `RunStep "${parsedInput.data.runStepId}" not found in Run "${parsedInput.data.runId}"`,
      );
    }

    const existingStep = run.steps[stepIndex];
    if (!existingStep) {
      throw new FlowRunnerError(
        'NOT_FOUND',
        `RunStep "${parsedInput.data.runStepId}" not found in Run "${parsedInput.data.runId}"`,
      );
    }

    if (existingStep.status !== 'pending') {
      throw new FlowRunnerError(
        'INVALID_STEP_STATE',
        `Cannot update RunStep "${existingStep.id}" with status "${existingStep.status}"; only "pending" steps may be modified`,
      );
    }

    const { patch } = parsedInput.data;
    if (existingStep.type !== patch.type) {
      throw new FlowRunnerError(
        'VALIDATION_ERROR',
        `Step type mismatch: cannot apply "${patch.type}" patch to "${existingStep.type}" step "${existingStep.id}"`,
      );
    }

    const updatedStep = runStepSchema.parse({
      ...existingStep,
      name: patch.name ?? existingStep.name,
      enabled: patch.enabled ?? existingStep.enabled,
      continueOnError: patch.continueOnError ?? existingStep.continueOnError,
      configSnapshot:
        patch.config !== undefined ? structuredClone(patch.config) : existingStep.configSnapshot,
    });

    const nextSteps = [...run.steps];
    nextSteps[stepIndex] = updatedStep;

    const updatedRun = runSchema.parse({
      ...run,
      steps: nextSteps,
    });

    return this.persistAndEmit(updatedRun, null);
  }

  async removePendingStep(input: RunRemovePendingStepInput): Promise<Run> {
    const parsedInput = runRemovePendingStepInputSchema.safeParse(input);
    if (!parsedInput.success) {
      throw new FlowRunnerError(
        'VALIDATION_ERROR',
        `Invalid RunRemovePendingStepInput: ${parsedInput.error.issues.map((i) => i.message).join('; ')}`,
        { cause: parsedInput.error },
      );
    }

    this.assertNotActive(parsedInput.data.runId);
    const run = await this.rehydrateRun(parsedInput.data.runId);

    const stepIndex = run.steps.findIndex((step) => step.id === parsedInput.data.runStepId);
    if (stepIndex === -1) {
      throw new FlowRunnerError(
        'NOT_FOUND',
        `RunStep "${parsedInput.data.runStepId}" not found in Run "${parsedInput.data.runId}"`,
      );
    }

    const existingStep = run.steps[stepIndex];
    if (!existingStep) {
      throw new FlowRunnerError(
        'NOT_FOUND',
        `RunStep "${parsedInput.data.runStepId}" not found in Run "${parsedInput.data.runId}"`,
      );
    }

    if (existingStep.status !== 'pending') {
      throw new FlowRunnerError(
        'INVALID_STEP_STATE',
        `Cannot remove RunStep "${existingStep.id}" with status "${existingStep.status}"; only "pending" steps may be removed`,
      );
    }

    const remainingSteps = run.steps
      .filter((step) => step.id !== parsedInput.data.runStepId)
      .map((step, index) =>
        step.position === index
          ? step
          : runStepSchema.parse({
              ...step,
              position: index,
            }),
      );

    const updatedRun = runSchema.parse({
      ...run,
      steps: remainingSteps,
    });

    return this.persistAndEmit(updatedRun, null);
  }

  private parseUuid(value: string, fieldName: string): string {
    const parsed = uuidSchema.safeParse(value);
    if (!parsed.success) {
      throw new FlowRunnerError(
        'VALIDATION_ERROR',
        `Invalid ${fieldName} "${String(value)}": expected a valid UUID`,
        { cause: parsed.error },
      );
    }
    return parsed.data;
  }

  private assertNotActive(runId: string): void {
    if (this.activeRuns.has(runId)) {
      throw new FlowRunnerError('ALREADY_RUNNING', `Run "${runId}" is already actively executing`);
    }
  }

  private async rehydrateRun(runId: string): Promise<Run> {
    const run = await this.runs.getById(runId);
    if (!run) {
      throw new FlowRunnerError('NOT_FOUND', `Run "${runId}" not found`);
    }
    return run;
  }

  private assertResumableWithPendingSteps(run: Run): void {
    if (run.status === 'completed' || run.status === 'failed') {
      throw new FlowRunnerError(
        'RUN_NOT_RESUMABLE',
        `Run "${run.id}" has status "${run.status}". Append an ad-hoc step to resume execution.`,
      );
    }
    if (!run.steps.some((step) => step.status === 'pending')) {
      throw new FlowRunnerError(
        'NO_PENDING_STEPS',
        `Run "${run.id}" has no pending steps remaining to execute`,
      );
    }
  }

  private runExecution(initialRun: Run, mode: 'single' | 'all'): Promise<Run> {
    this.assertNotActive(initialRun.id);

    const abortController = new AbortController();
    let resolveCompletion!: (run: Run) => void;
    let rejectCompletion!: (error: unknown) => void;
    const completionPromise = new Promise<Run>((resolve, reject) => {
      resolveCompletion = resolve;
      rejectCompletion = reject;
    });

    const activeState: ActiveRunState = {
      runId: initialRun.id,
      experimentId: initialRun.experimentId,
      clientId: initialRun.clientId,
      serverId: initialRun.serverId,
      abortController,
      activeCallback: null,
      stopMode: null,
      completionPromise,
    };

    this.activeRuns.set(initialRun.id, activeState);

    this.executeLoop(initialRun, mode, activeState).then(
      (finalRun) => {
        this.activeRuns.delete(initialRun.id);
        resolveCompletion(finalRun);
      },
      (error) => {
        this.activeRuns.delete(initialRun.id);
        rejectCompletion(error);
      },
    );

    return completionPromise;
  }

  private async finalizeStoppedRun(currentRun: Run, activeState: ActiveRunState): Promise<Run> {
    const pausedRun = revertActiveStepsToPending(currentRun);
    if (activeState.stopMode === 'abort') {
      return pausedRun;
    }
    return this.persistAndEmit(pausedRun, null);
  }

  private async executeLoop(
    initialRun: Run,
    mode: 'single' | 'all',
    activeState: ActiveRunState,
  ): Promise<Run> {
    let currentRun = initialRun;

    while (true) {
      if (isActiveStopping(activeState)) {
        return this.finalizeStoppedRun(currentRun, activeState);
      }

      const nextIndex = currentRun.steps.findIndex((step) => step.status === 'pending');
      if (nextIndex === -1) {
        currentRun = await this.persistAndEmit(
          runSchema.parse({
            ...currentRun,
            status: 'completed',
            completedAt: this.now(),
          }),
          null,
        );
        return currentRun;
      }

      const targetStep = currentRun.steps[nextIndex];
      if (!targetStep) {
        break;
      }

      if (!targetStep.enabled) {
        const skippedAt = this.now();
        const nextSteps = [...currentRun.steps];
        nextSteps[nextIndex] = runStepSchema.parse({
          ...targetStep,
          status: 'skipped',
          startedAt: skippedAt,
          completedAt: skippedAt,
        });
        if (isActiveStopping(activeState)) {
          return this.finalizeStoppedRun(currentRun, activeState);
        }
        currentRun = await this.persistAndEmit(
          runSchema.parse({
            ...currentRun,
            status: 'running',
            completedAt: null,
            steps: nextSteps,
          }),
          null,
        );
        continue;
      }

      const stepOutcome = await this.executeSingleStep(currentRun, nextIndex, activeState);
      currentRun = stepOutcome.run;

      if (stepOutcome.status === 'aborted' || isActiveStopping(activeState)) {
        return this.finalizeStoppedRun(currentRun, activeState);
      }

      if (stepOutcome.status === 'failed' && !targetStep.continueOnError) {
        currentRun = await this.persistAndEmit(
          runSchema.parse({
            ...currentRun,
            status: 'failed',
            completedAt: this.now(),
          }),
          null,
        );
        return currentRun;
      }

      const hasMorePending = currentRun.steps.some((step) => step.status === 'pending');
      if (mode === 'single') {
        currentRun = await this.persistAndEmit(
          runSchema.parse({
            ...currentRun,
            status: hasMorePending ? 'paused' : 'completed',
            completedAt: hasMorePending ? null : this.now(),
          }),
          null,
        );
        return currentRun;
      }

      if (!hasMorePending) {
        currentRun = await this.persistAndEmit(
          runSchema.parse({
            ...currentRun,
            status: 'completed',
            completedAt: this.now(),
          }),
          null,
        );
        return currentRun;
      }

      currentRun = await this.persistAndEmit(
        runSchema.parse({
          ...currentRun,
          status: 'running',
          completedAt: null,
        }),
        null,
      );
    }

    if (isActiveStopping(activeState)) {
      return this.finalizeStoppedRun(currentRun, activeState);
    }

    currentRun = await this.persistAndEmit(
      runSchema.parse({
        ...currentRun,
        status: 'completed',
        completedAt: this.now(),
      }),
      null,
    );
    return currentRun;
  }

  private async executeSingleStep(
    initialRun: Run,
    stepIndex: number,
    activeState: ActiveRunState,
  ): Promise<{ run: Run; status: 'succeeded' | 'failed' | 'aborted' }> {
    const step = initialRun.steps[stepIndex];
    if (!step) {
      throw new FlowRunnerError(
        'NOT_FOUND',
        `RunStep at index ${stepIndex} not found in Run "${initialRun.id}"`,
      );
    }

    if (isActiveStopping(activeState)) {
      return { run: initialRun, status: 'aborted' };
    }

    const startedAt = this.now();
    const startingSteps = [...initialRun.steps];
    startingSteps[stepIndex] = runStepSchema.parse({
      ...step,
      status: 'running',
      errorMessage: null,
      startedAt,
    });

    let currentRun = await this.persistAndEmit(
      runSchema.parse({
        ...initialRun,
        status: 'running',
        completedAt: null,
        steps: startingSteps,
      }),
      null,
    );

    if (isActiveStopping(activeState)) {
      return {
        run: revertStepAttemptToPending(currentRun, stepIndex),
        status: 'aborted',
      };
    }

    const server = await this.servers.getById(currentRun.serverId);
    const client = await this.clients.getById(currentRun.clientId);
    if (isActiveStopping(activeState)) {
      return {
        run: revertStepAttemptToPending(currentRun, stepIndex),
        status: 'aborted',
      };
    }
    if (!server || !client) {
      const missingLabel = !server
        ? `Server "${currentRun.serverId}"`
        : `Client "${currentRun.clientId}"`;
      return this.finalizeStepResult(currentRun, stepIndex, {
        status: 'failed',
        inputsResolved: null,
        outputs: {},
        traces: [],
        errorMessage: `${missingLabel} not found`,
      });
    }

    let clientSecret: string | null = null;
    try {
      const secretResult = await this.clients.revealSecret(client.id);
      clientSecret = secretResult.clientSecret;
    } catch (error) {
      if (isActiveStopping(activeState)) {
        return {
          run: revertStepAttemptToPending(currentRun, stepIndex),
          status: 'aborted',
        };
      }
      return this.finalizeStepResult(currentRun, stepIndex, {
        status: 'failed',
        inputsResolved: null,
        outputs: {},
        traces: [],
        errorMessage: `Failed to resolve client secret: ${formatErrorMessage(error)}`,
      });
    }

    if (isActiveStopping(activeState)) {
      return {
        run: revertStepAttemptToPending(currentRun, stepIndex),
        status: 'aborted',
      };
    }

    const endpoints = resolveEffectiveEndpoints(server);
    let nextSeq =
      currentRun.traces.length === 0
        ? 0
        : Math.max(...currentRun.traces.map((trace) => trace.seq)) + 1;

    const appendTraceToCurrentRun = async (rawTrace: HttpTrace): Promise<void> => {
      if (isActiveStopping(activeState)) {
        return;
      }
      const trace = httpTraceSchema.parse(rawTrace);
      const alreadyRecorded = currentRun.traces.some((existing) => existing.id === trace.id);
      const existingStep = currentRun.steps[stepIndex];
      if (!existingStep) {
        return;
      }

      const nextTraces = alreadyRecorded ? currentRun.traces : [...currentRun.traces, trace];
      const nextTraceIds = existingStep.traceIds.includes(trace.id)
        ? existingStep.traceIds
        : [...existingStep.traceIds, trace.id];

      if (alreadyRecorded && nextTraceIds === existingStep.traceIds) {
        return;
      }

      const nextSteps = [...currentRun.steps];
      nextSteps[stepIndex] = runStepSchema.parse({
        ...existingStep,
        traceIds: nextTraceIds,
      });

      currentRun = await this.persistAndEmit(
        runSchema.parse({
          ...currentRun,
          steps: nextSteps,
          traces: nextTraces,
        }),
        null,
      );
    };

    let callbackStartError: unknown = null;
    let waitingEmitted = false;

    const prepareWaitingCallback = async (
      redirectUri: string,
      authorizeUrl: string,
    ): Promise<void> => {
      if (isActiveStopping(activeState)) {
        return;
      }

      const safeAuthorizeUrl = assertSafeExternalHttpUrl(authorizeUrl);

      if (activeState.activeCallback === null) {
        const handle = await this.startCallbackServer({
          redirectUri,
          ...(this.callbackTimeoutMs !== undefined ? { timeoutMs: this.callbackTimeoutMs } : {}),
        });
        if (isActiveStopping(activeState)) {
          handle.cancel();
          return;
        }
        activeState.activeCallback = handle;
      }

      if (!waitingEmitted) {
        if (isActiveStopping(activeState)) {
          return;
        }
        waitingEmitted = true;
        const activeStep = currentRun.steps[stepIndex];
        if (activeStep) {
          const nextSteps = [...currentRun.steps];
          nextSteps[stepIndex] = runStepSchema.parse({
            ...activeStep,
            status: 'waiting_callback',
          });
          currentRun = await this.runs.save(
            runSchema.parse({
              ...currentRun,
              status: 'waiting_callback',
              steps: nextSteps,
            }),
          );
        }

        if (isActiveStopping(activeState)) {
          return;
        }

        if (step.type === 'authorize') {
          if (step.configSnapshot.openMode === 'system_browser') {
            await this.openExternal(safeAuthorizeUrl);
          } else if (step.configSnapshot.openMode === 'copy_url') {
            await this.copyToClipboard(safeAuthorizeUrl);
          }
        }

        if (!isActiveStopping(activeState)) {
          this.emitUpdate(currentRun, safeAuthorizeUrl);
        }
      }
    };

    const baseCtx: Omit<StepExecutionContext<unknown>, 'config'> = {
      runId: currentRun.id,
      runStep: currentRun.steps[stepIndex] ?? step,
      server,
      endpoints,
      client,
      clientSecret,
      runContext: structuredClone(currentRun.context),
      signal: activeState.abortController.signal,
      nextTraceSeq: () => {
        const seq = nextSeq;
        nextSeq += 1;
        return seq;
      },
      emitTrace: appendTraceToCurrentRun,
      onWaitingCallback: async (authorizeUrl: string) => {
        try {
          await prepareWaitingCallback(client.redirectUri, authorizeUrl);
        } catch (error) {
          callbackStartError = error;
          if (activeState.activeCallback !== null) {
            const handle = activeState.activeCallback;
            activeState.activeCallback = null;
            handle.cancel();
          }
        }
      },
      waitForCallback: async (redirectUri: string, authorizeUrl: string) => {
        if (isActiveStopping(activeState)) {
          throw createAbortError('Run paused by user');
        }

        if (callbackStartError !== null) {
          const errorToThrow = callbackStartError;
          callbackStartError = null;
          throw errorToThrow;
        }

        if (activeState.activeCallback === null) {
          await prepareWaitingCallback(redirectUri, authorizeUrl);
        }

        if (isActiveStopping(activeState)) {
          throw createAbortError('Run paused by user');
        }

        const handle = activeState.activeCallback;
        if (!handle) {
          throw new Error('Failed to start loopback callback listener');
        }

        try {
          return await handle.waitForCallback();
        } finally {
          if (activeState.activeCallback === handle) {
            activeState.activeCallback = null;
          }
        }
      },
    };

    let result: StepExecutionResult;
    try {
      result = await this.executeRegisteredStep(step, baseCtx);
    } catch (error) {
      const wasAborted = isActiveStopping(activeState) || isAbortError(error);
      result = {
        status: wasAborted ? 'aborted' : 'failed',
        inputsResolved: {},
        outputs: {},
        traces: [],
        errorMessage: wasAborted ? null : formatErrorMessage(error),
      };
    } finally {
      if (activeState.activeCallback !== null) {
        const handle = activeState.activeCallback;
        activeState.activeCallback = null;
        handle.cancel();
      }
    }

    if (result.status === 'aborted' || isActiveStopping(activeState)) {
      return {
        run: revertStepAttemptToPending(currentRun, stepIndex),
        status: 'aborted',
      };
    }

    for (const trace of result.traces) {
      await appendTraceToCurrentRun(trace);
    }

    if (isActiveStopping(activeState)) {
      return {
        run: revertStepAttemptToPending(currentRun, stepIndex),
        status: 'aborted',
      };
    }

    return this.finalizeStepResult(currentRun, stepIndex, {
      status: result.status,
      inputsResolved: sanitizeInputsResolved(result.inputsResolved),
      outputs: result.outputs,
      traces: result.traces,
      errorMessage: result.errorMessage ?? null,
    });
  }

  private finalizeStepResult(
    currentRun: Run,
    stepIndex: number,
    outcome: {
      status: 'succeeded' | 'failed';
      inputsResolved: Record<string, unknown> | null;
      outputs: StepExecutionResult['outputs'];
      traces: HttpTrace[];
      errorMessage: string | null;
    },
  ): { run: Run; status: 'succeeded' | 'failed' } {
    const existingStep = currentRun.steps[stepIndex];
    if (!existingStep) {
      throw new FlowRunnerError(
        'NOT_FOUND',
        `RunStep at index ${stepIndex} not found in Run "${currentRun.id}"`,
      );
    }

    const completedAt = this.now();
    const updatedStep = runStepSchema.parse({
      ...existingStep,
      status: outcome.status,
      inputsResolved: sanitizeInputsResolved(outcome.inputsResolved),
      outputs: structuredClone(outcome.outputs),
      errorMessage: outcome.errorMessage,
      completedAt,
    });

    const nextSteps = [...currentRun.steps];
    nextSteps[stepIndex] = updatedStep;

    const nextContext = applyStepOutputToContext(
      currentRun.context,
      existingStep.id,
      outcome.outputs,
    );

    const updatedRun = runSchema.parse({
      ...currentRun,
      context: nextContext,
      steps: nextSteps,
    });

    return {
      run: updatedRun,
      status: outcome.status,
    };
  }

  private async executeRegisteredStep(
    step: RunStep,
    baseCtx: Omit<StepExecutionContext<unknown>, 'config'>,
  ): Promise<StepExecutionResult> {
    switch (step.type) {
      case 'authorize':
        return this.stepRegistry.execute('authorize', {
          ...baseCtx,
          config: step.configSnapshot,
        });
      case 'token_exchange':
        return this.stepRegistry.execute('token_exchange', {
          ...baseCtx,
          config: step.configSnapshot,
        });
      case 'userinfo':
        return this.stepRegistry.execute('userinfo', {
          ...baseCtx,
          config: step.configSnapshot,
        });
      case 'token_refresh':
        return this.stepRegistry.execute('token_refresh', {
          ...baseCtx,
          config: step.configSnapshot,
        });
    }
  }

  private async persistAndEmit(run: Run, activeAuthorizeUrl: string | null): Promise<Run> {
    const saved = await this.runs.save(run);
    this.emitUpdate(saved, activeAuthorizeUrl);
    return saved;
  }

  private emitUpdate(run: Run, activeAuthorizeUrl: string | null): void {
    if (!this.onRunUpdated) {
      return;
    }
    const event = runUpdatedEventSchema.parse({
      run: structuredClone(run),
      activeAuthorizeUrl,
    });
    try {
      this.onRunUpdated(event);
    } catch {
      // Never allow UI event listener errors to corrupt runner state transitions.
    }
  }
}
