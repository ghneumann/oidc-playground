import { randomUUID } from 'node:crypto';
import {
  type HttpTrace,
  type Run,
  type RunAppendStepInput,
  type RunContext,
  type RunIndex,
  type RunListFilter,
  type RunRemovePendingStepInput,
  type RunRepository,
  type RunStartInput,
  type RunStatus,
  type RunStep,
  type RunStepStatus,
  type RunSummary,
  type RunUpdatePendingStepInput,
  SCHEMA_VERSION,
  type StepOutput,
  clientSchema,
  experimentSchema,
  httpTraceSchema,
  runAppendStepInputSchema,
  runContextSchema,
  runIndexSchema,
  runRemovePendingStepInputSchema,
  runSchema,
  runStartInputSchema,
  runStatusSchema,
  runStepSchema,
  runUpdatePendingStepInputSchema,
  snapshotExperimentStep,
  toRunSummary,
} from '@oidc-playground/shared';
import {
  type KeyedLock,
  deleteFileIfExists,
  readValidatedJson,
  writeAtomicJson,
} from './atomic-json.js';
import { StorageConstraintError, StorageNotFoundError, StorageValidationError } from './errors.js';
import type { WorkspacePaths } from './paths.js';

const TERMINAL_STEP_STATUSES = new Set<RunStepStatus>([
  'succeeded',
  'failed',
  'skipped',
  'cancelled',
]);

export interface RunStepExecutionPatch {
  status?: RunStepStatus;
  inputsResolved?: Record<string, unknown> | null;
  outputs?: StepOutput | null;
  errorMessage?: string | null;
  traceIds?: string[];
  startedAt?: string | null;
  completedAt?: string | null;
}

export interface WorkspaceRunRepository extends RunRepository {
  createFromExperiment(input: RunStartInput): Promise<Run>;
  updateStepExecution(runId: string, runStepId: string, patch: RunStepExecutionPatch): Promise<Run>;
  updateContext(runId: string, context: RunContext): Promise<Run>;
  appendTrace(runId: string, trace: HttpTrace, options?: { linkToStep?: boolean }): Promise<Run>;
  updateRunStatus(runId: string, status: RunStatus, completedAt?: string | null): Promise<Run>;
  appendAdHocStep(input: RunAppendStepInput): Promise<Run>;
  updatePendingStep(input: RunUpdatePendingStepInput): Promise<Run>;
  removePendingStep(input: RunRemovePendingStepInput): Promise<Run>;
  deleteByFilter(filter: RunListFilter): Promise<string[]>;
  deleteAll(): Promise<void>;
}

/**
 * File-backed `RunRepository` maintaining `runs/index.json` alongside lazy-loaded `runs/<runId>.json`.
 */
export class FileRunRepository implements WorkspaceRunRepository {
  constructor(
    private readonly paths: WorkspacePaths,
    private readonly lock: KeyedLock,
  ) {}

  async list(filter?: RunListFilter): Promise<RunSummary[]> {
    const index = await readValidatedJson(this.paths.runsIndexFile, runIndexSchema);
    if (index === null) {
      return [];
    }

    const experimentId = filter?.experimentId
      ? this.paths.validateId(filter.experimentId, 'experimentId')
      : undefined;
    const clientId = filter?.clientId
      ? this.paths.validateId(filter.clientId, 'clientId')
      : undefined;
    const serverId = filter?.serverId
      ? this.paths.validateId(filter.serverId, 'serverId')
      : undefined;

    return index.runs
      .filter((summary) => {
        if (experimentId !== undefined && summary.experimentId !== experimentId) {
          return false;
        }
        if (clientId !== undefined && summary.clientId !== clientId) {
          return false;
        }
        if (serverId !== undefined && summary.serverId !== serverId) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const timeDiff = b.startedAt.localeCompare(a.startedAt);
        return timeDiff !== 0 ? timeDiff : a.id.localeCompare(b.id);
      });
  }

  async getById(id: string): Promise<Run | null> {
    const filePath = this.paths.runFile(id);
    return readValidatedJson(filePath, runSchema);
  }

  async save(run: Run): Promise<Run> {
    const parsed = runSchema.safeParse(run);
    if (!parsed.success) {
      throw new StorageValidationError(
        `Invalid Run payload: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
        undefined,
        { cause: parsed.error },
      );
    }

    const runFilePath = this.paths.runFile(parsed.data.id);
    return this.lock.run(runFilePath, () => this.writeRunAndIndex(parsed.data));
  }

  async delete(id: string): Promise<void> {
    const runId = this.paths.validateId(id, 'runId');
    const runFilePath = this.paths.runFile(runId);
    await this.lock.run(runFilePath, async () => {
      await deleteFileIfExists(runFilePath);
      await this.removeIdsFromIndex(new Set([runId]));
    });
  }

  async deleteByFilter(filter: RunListFilter): Promise<string[]> {
    const matching = await this.list(filter);
    if (matching.length === 0) {
      return [];
    }

    const idsToDelete = new Set(matching.map((entry) => entry.id));
    for (const runId of idsToDelete) {
      await deleteFileIfExists(this.paths.runFile(runId));
    }
    await this.removeIdsFromIndex(idsToDelete);
    return [...idsToDelete];
  }

  async deleteAll(): Promise<void> {
    const all = await this.list();
    for (const summary of all) {
      await deleteFileIfExists(this.paths.runFile(summary.id));
    }
    await this.lock.run(this.paths.runsIndexFile, async () => {
      await deleteFileIfExists(this.paths.runsIndexFile);
    });
  }

  async createFromExperiment(input: RunStartInput): Promise<Run> {
    const parsedInput = runStartInputSchema.safeParse(input);
    if (!parsedInput.success) {
      throw new StorageValidationError(
        `Invalid RunStartInput: ${parsedInput.error.issues.map((i) => i.message).join('; ')}`,
        undefined,
        { cause: parsedInput.error },
      );
    }

    const experimentFile = this.paths.experimentFile(parsedInput.data.experimentId);
    const experiment = await readValidatedJson(experimentFile, experimentSchema);
    if (experiment === null) {
      throw new StorageNotFoundError(
        `Experiment "${parsedInput.data.experimentId}" not found`,
        experimentFile,
      );
    }

    const clientFile = this.paths.clientFile(experiment.clientId);
    const client = await readValidatedJson(clientFile, clientSchema);
    if (client === null) {
      throw new StorageNotFoundError(`Client "${experiment.clientId}" not found`, clientFile);
    }

    const sortedSteps = [...experiment.steps].sort((a, b) => a.position - b.position);
    const stepIdMap = new Map<string, string>();
    for (const step of sortedSteps) {
      stepIdMap.set(step.id, randomUUID());
    }

    const runSteps: RunStep[] = sortedSteps.map((step) => {
      const runStepId = stepIdMap.get(step.id);
      if (!runStepId) {
        throw new Error(`Missing mapped runStepId for experiment step "${step.id}"`);
      }
      return snapshotExperimentStep(step, runStepId, stepIdMap);
    });

    const run: Run = runSchema.parse({
      schemaVersion: SCHEMA_VERSION,
      id: randomUUID(),
      experimentId: experiment.id,
      clientId: client.id,
      serverId: client.serverId,
      executionMode: parsedInput.data.executionMode ?? experiment.defaultExecutionMode,
      status: 'pending',
      context: { stepOutputs: {} },
      steps: runSteps,
      traces: [],
      startedAt: new Date().toISOString(),
      completedAt: null,
    });

    return this.save(run);
  }

  async updateStepExecution(
    runId: string,
    runStepId: string,
    patch: RunStepExecutionPatch,
  ): Promise<Run> {
    const validRunId = this.paths.validateId(runId, 'runId');
    const validStepId = this.paths.validateId(runStepId, 'runStepId');
    const runFilePath = this.paths.runFile(validRunId);

    return this.lock.run(runFilePath, async () => {
      const run = await this.requireRun(validRunId);
      const stepIndex = run.steps.findIndex((s) => s.id === validStepId);
      if (stepIndex === -1) {
        throw new StorageNotFoundError(`RunStep "${validStepId}" not found in Run "${validRunId}"`);
      }

      const existingStep = run.steps[stepIndex];
      if (!existingStep) {
        throw new StorageNotFoundError(`RunStep "${validStepId}" not found in Run "${validRunId}"`);
      }

      if (TERMINAL_STEP_STATUSES.has(existingStep.status)) {
        throw new StorageConstraintError(
          `Cannot mutate already-executed RunStep "${validStepId}" with status "${existingStep.status}"`,
          runFilePath,
        );
      }

      const updatedStep = runStepSchema.parse({
        ...existingStep,
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.inputsResolved !== undefined
          ? { inputsResolved: structuredClone(patch.inputsResolved) }
          : {}),
        ...(patch.outputs !== undefined ? { outputs: structuredClone(patch.outputs) } : {}),
        ...(patch.errorMessage !== undefined ? { errorMessage: patch.errorMessage } : {}),
        ...(patch.traceIds !== undefined ? { traceIds: [...patch.traceIds] } : {}),
        ...(patch.startedAt !== undefined ? { startedAt: patch.startedAt } : {}),
        ...(patch.completedAt !== undefined ? { completedAt: patch.completedAt } : {}),
      });

      const nextSteps = [...run.steps];
      nextSteps[stepIndex] = updatedStep;

      return this.writeRunAndIndex(
        runSchema.parse({
          ...run,
          steps: nextSteps,
        }),
      );
    });
  }

  async updateContext(runId: string, context: RunContext): Promise<Run> {
    const validRunId = this.paths.validateId(runId, 'runId');
    const parsedContext = runContextSchema.safeParse(context);
    if (!parsedContext.success) {
      throw new StorageValidationError(
        `Invalid RunContext: ${parsedContext.error.issues.map((i) => i.message).join('; ')}`,
        undefined,
        { cause: parsedContext.error },
      );
    }

    const runFilePath = this.paths.runFile(validRunId);
    return this.lock.run(runFilePath, async () => {
      const run = await this.requireRun(validRunId);
      return this.writeRunAndIndex(
        runSchema.parse({
          ...run,
          context: structuredClone(parsedContext.data),
        }),
      );
    });
  }

  async appendTrace(
    runId: string,
    trace: HttpTrace,
    options?: { linkToStep?: boolean },
  ): Promise<Run> {
    const validRunId = this.paths.validateId(runId, 'runId');
    const parsedTrace = httpTraceSchema.safeParse(trace);
    if (!parsedTrace.success) {
      throw new StorageValidationError(
        `Invalid HttpTrace: ${parsedTrace.error.issues.map((i) => i.message).join('; ')}`,
        undefined,
        { cause: parsedTrace.error },
      );
    }
    if (parsedTrace.data.runId !== validRunId) {
      throw new StorageValidationError(
        `HttpTrace runId "${parsedTrace.data.runId}" does not match target Run "${validRunId}"`,
      );
    }

    const runFilePath = this.paths.runFile(validRunId);
    return this.lock.run(runFilePath, async () => {
      const run = await this.requireRun(validRunId);
      const linkToStep = options?.linkToStep ?? true;
      const nextSteps = [...run.steps];

      if (linkToStep) {
        const stepIndex = nextSteps.findIndex((s) => s.id === parsedTrace.data.runStepId);
        if (stepIndex === -1) {
          throw new StorageNotFoundError(
            `RunStep "${parsedTrace.data.runStepId}" not found in Run "${validRunId}"`,
          );
        }
        const targetStep = nextSteps[stepIndex];
        if (!targetStep) {
          throw new StorageNotFoundError(
            `RunStep "${parsedTrace.data.runStepId}" not found in Run "${validRunId}"`,
          );
        }
        if (TERMINAL_STEP_STATUSES.has(targetStep.status)) {
          throw new StorageConstraintError(
            `Cannot attach trace to already-executed RunStep "${targetStep.id}" with status "${targetStep.status}"`,
            runFilePath,
          );
        }
        if (!targetStep.traceIds.includes(parsedTrace.data.id)) {
          nextSteps[stepIndex] = runStepSchema.parse({
            ...targetStep,
            traceIds: [...targetStep.traceIds, parsedTrace.data.id],
          });
        }
      }

      return this.writeRunAndIndex(
        runSchema.parse({
          ...run,
          steps: nextSteps,
          traces: [...run.traces, structuredClone(parsedTrace.data)],
        }),
      );
    });
  }

  async updateRunStatus(
    runId: string,
    status: RunStatus,
    completedAt?: string | null,
  ): Promise<Run> {
    const validRunId = this.paths.validateId(runId, 'runId');
    const parsedStatus = runStatusSchema.safeParse(status);
    if (!parsedStatus.success) {
      throw new StorageValidationError(`Invalid RunStatus "${String(status)}"`);
    }

    const runFilePath = this.paths.runFile(validRunId);
    return this.lock.run(runFilePath, async () => {
      const run = await this.requireRun(validRunId);
      return this.writeRunAndIndex(
        runSchema.parse({
          ...run,
          status: parsedStatus.data,
          ...(completedAt !== undefined ? { completedAt } : {}),
        }),
      );
    });
  }

  async appendAdHocStep(input: RunAppendStepInput): Promise<Run> {
    const parsedInput = runAppendStepInputSchema.safeParse(input);
    if (!parsedInput.success) {
      throw new StorageValidationError(
        `Invalid RunAppendStepInput: ${parsedInput.error.issues.map((i) => i.message).join('; ')}`,
        undefined,
        { cause: parsedInput.error },
      );
    }

    const runFilePath = this.paths.runFile(parsedInput.data.runId);
    return this.lock.run(runFilePath, async () => {
      const run = await this.requireRun(parsedInput.data.runId);
      const nextPosition =
        run.steps.length === 0 ? 0 : Math.max(...run.steps.map((step) => step.position)) + 1;

      const adHocStep = runStepSchema.parse({
        id: randomUUID(),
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

      const shouldResumeToPaused =
        run.status === 'completed' || run.status === 'failed' || run.status === 'cancelled';

      return this.writeRunAndIndex(
        runSchema.parse({
          ...run,
          status: shouldResumeToPaused ? 'paused' : run.status,
          completedAt: shouldResumeToPaused ? null : run.completedAt,
          steps: [...run.steps, adHocStep],
        }),
      );
    });
  }

  async updatePendingStep(input: RunUpdatePendingStepInput): Promise<Run> {
    const parsedInput = runUpdatePendingStepInputSchema.safeParse(input);
    if (!parsedInput.success) {
      throw new StorageValidationError(
        `Invalid RunUpdatePendingStepInput: ${parsedInput.error.issues.map((i) => i.message).join('; ')}`,
        undefined,
        { cause: parsedInput.error },
      );
    }

    const runFilePath = this.paths.runFile(parsedInput.data.runId);
    return this.lock.run(runFilePath, async () => {
      const run = await this.requireRun(parsedInput.data.runId);
      const stepIndex = run.steps.findIndex((s) => s.id === parsedInput.data.runStepId);
      if (stepIndex === -1) {
        throw new StorageNotFoundError(
          `RunStep "${parsedInput.data.runStepId}" not found in Run "${parsedInput.data.runId}"`,
        );
      }

      const existingStep = run.steps[stepIndex];
      if (!existingStep) {
        throw new StorageNotFoundError(
          `RunStep "${parsedInput.data.runStepId}" not found in Run "${parsedInput.data.runId}"`,
        );
      }

      if (existingStep.status !== 'pending') {
        throw new StorageConstraintError(
          `Cannot update RunStep "${existingStep.id}" with status "${existingStep.status}"; only "pending" steps may be modified`,
          runFilePath,
        );
      }

      if (existingStep.type !== parsedInput.data.patch.type) {
        throw new StorageValidationError(
          `Step type mismatch: cannot apply "${parsedInput.data.patch.type}" patch to "${existingStep.type}" step "${existingStep.id}"`,
          runFilePath,
        );
      }

      const { patch } = parsedInput.data;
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

      return this.writeRunAndIndex(
        runSchema.parse({
          ...run,
          steps: nextSteps,
        }),
      );
    });
  }

  async removePendingStep(input: RunRemovePendingStepInput): Promise<Run> {
    const parsedInput = runRemovePendingStepInputSchema.safeParse(input);
    if (!parsedInput.success) {
      throw new StorageValidationError(
        `Invalid RunRemovePendingStepInput: ${parsedInput.error.issues.map((i) => i.message).join('; ')}`,
        undefined,
        { cause: parsedInput.error },
      );
    }

    const runFilePath = this.paths.runFile(parsedInput.data.runId);
    return this.lock.run(runFilePath, async () => {
      const run = await this.requireRun(parsedInput.data.runId);
      const stepIndex = run.steps.findIndex((s) => s.id === parsedInput.data.runStepId);
      if (stepIndex === -1) {
        throw new StorageNotFoundError(
          `RunStep "${parsedInput.data.runStepId}" not found in Run "${parsedInput.data.runId}"`,
        );
      }

      const existingStep = run.steps[stepIndex];
      if (!existingStep) {
        throw new StorageNotFoundError(
          `RunStep "${parsedInput.data.runStepId}" not found in Run "${parsedInput.data.runId}"`,
        );
      }

      if (existingStep.status !== 'pending') {
        throw new StorageConstraintError(
          `Cannot remove RunStep "${existingStep.id}" with status "${existingStep.status}"; only "pending" steps may be removed`,
          runFilePath,
        );
      }

      const remainingSteps = run.steps
        .filter((s) => s.id !== parsedInput.data.runStepId)
        .map((step, index) =>
          step.position === index
            ? step
            : runStepSchema.parse({
                ...step,
                position: index,
              }),
        );

      return this.writeRunAndIndex(
        runSchema.parse({
          ...run,
          steps: remainingSteps,
        }),
      );
    });
  }

  private async requireRun(runId: string): Promise<Run> {
    const filePath = this.paths.runFile(runId);
    const run = await readValidatedJson(filePath, runSchema);
    if (run === null) {
      throw new StorageNotFoundError(`Run "${runId}" not found`, filePath);
    }
    return run;
  }

  private async writeRunAndIndex(run: Run): Promise<Run> {
    const runFilePath = this.paths.runFile(run.id);
    const saved = await writeAtomicJson(runFilePath, runSchema, run);
    const summary = toRunSummary(saved);

    await this.lock.run(this.paths.runsIndexFile, async () => {
      const currentIndex: RunIndex = (await readValidatedJson(
        this.paths.runsIndexFile,
        runIndexSchema,
      )) ?? {
        schemaVersion: SCHEMA_VERSION,
        runs: [],
      };

      const existingIdx = currentIndex.runs.findIndex((entry) => entry.id === saved.id);
      const nextRuns = [...currentIndex.runs];
      if (existingIdx === -1) {
        nextRuns.push(summary);
      } else {
        nextRuns[existingIdx] = summary;
      }

      await writeAtomicJson(this.paths.runsIndexFile, runIndexSchema, {
        schemaVersion: SCHEMA_VERSION,
        runs: nextRuns,
      });
    });

    return saved;
  }

  private async removeIdsFromIndex(idsToRemove: ReadonlySet<string>): Promise<void> {
    if (idsToRemove.size === 0) {
      return;
    }

    await this.lock.run(this.paths.runsIndexFile, async () => {
      const currentIndex = await readValidatedJson(this.paths.runsIndexFile, runIndexSchema);
      if (currentIndex === null) {
        return;
      }

      const nextRuns = currentIndex.runs.filter((entry) => !idsToRemove.has(entry.id));
      if (nextRuns.length === currentIndex.runs.length) {
        return;
      }

      await writeAtomicJson(this.paths.runsIndexFile, runIndexSchema, {
        schemaVersion: SCHEMA_VERSION,
        runs: nextRuns,
      });
    });
  }
}
