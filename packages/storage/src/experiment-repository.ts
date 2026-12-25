import { randomUUID } from 'node:crypto';
import {
  type Experiment,
  type ExperimentCreateInput,
  type ExperimentRepository,
  type ExperimentStep,
  type ExperimentUpdateInput,
  SCHEMA_VERSION,
  experimentCreateInputSchema,
  experimentSchema,
  experimentStepSchema,
  experimentUpdateInputSchema,
  rewriteStepConfigReferences,
} from '@oidc-playground/shared';
import {
  deleteFileIfExists,
  listJsonFiles,
  readValidatedJson,
  writeAtomicJson,
} from './atomic-json.js';
import { StorageNotFoundError, StorageValidationError } from './errors.js';
import type { WorkspacePaths } from './paths.js';
import type { WorkspaceRunRepository } from './run-repository.js';

/**
 * File-backed `ExperimentRepository` storing experiments under `experiments/<experimentId>.json`.
 */
export class FileExperimentRepository implements ExperimentRepository {
  constructor(
    private readonly paths: WorkspacePaths,
    private readonly runRepository: WorkspaceRunRepository,
  ) {}

  async list(clientId?: string): Promise<Experiment[]> {
    const validClientId =
      clientId !== undefined ? this.paths.validateId(clientId, 'clientId') : undefined;
    const experiments = await listJsonFiles(this.paths.experimentsDir, experimentSchema);
    return experiments
      .filter((exp) => (validClientId !== undefined ? exp.clientId === validClientId : true))
      .sort((a, b) => {
        const timeDiff = a.createdAt.localeCompare(b.createdAt);
        return timeDiff !== 0 ? timeDiff : a.id.localeCompare(b.id);
      });
  }

  async getById(id: string): Promise<Experiment | null> {
    return readValidatedJson(this.paths.experimentFile(id), experimentSchema);
  }

  async create(input: ExperimentCreateInput): Promise<Experiment> {
    const parsed = experimentCreateInputSchema.safeParse(input);
    if (!parsed.success) {
      throw new StorageValidationError(
        `Invalid ExperimentCreateInput: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
        undefined,
        { cause: parsed.error },
      );
    }

    const now = new Date().toISOString();
    const steps: ExperimentStep[] = parsed.data.steps.map((draft, index) =>
      experimentStepSchema.parse({
        ...draft,
        id: draft.id ?? randomUUID(),
        position: draft.position ?? index,
      }),
    );

    const experiment: Experiment = {
      schemaVersion: SCHEMA_VERSION,
      id: randomUUID(),
      clientId: parsed.data.clientId,
      name: parsed.data.name,
      description: parsed.data.description,
      defaultExecutionMode: parsed.data.defaultExecutionMode,
      steps,
      createdAt: now,
      updatedAt: now,
    };

    return writeAtomicJson(this.paths.experimentFile(experiment.id), experimentSchema, experiment);
  }

  async update(id: string, input: ExperimentUpdateInput): Promise<Experiment> {
    const validId = this.paths.validateId(id, 'experimentId');
    const parsed = experimentUpdateInputSchema.safeParse(input);
    if (!parsed.success) {
      throw new StorageValidationError(
        `Invalid ExperimentUpdateInput: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
        undefined,
        { cause: parsed.error },
      );
    }

    const filePath = this.paths.experimentFile(validId);
    const existing = await readValidatedJson(filePath, experimentSchema);
    if (existing === null) {
      throw new StorageNotFoundError(`Experiment "${validId}" not found`, filePath);
    }

    const updated: Experiment = {
      ...existing,
      ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
      ...(parsed.data.description !== undefined ? { description: parsed.data.description } : {}),
      ...(parsed.data.defaultExecutionMode !== undefined
        ? { defaultExecutionMode: parsed.data.defaultExecutionMode }
        : {}),
      ...(parsed.data.steps !== undefined ? { steps: structuredClone(parsed.data.steps) } : {}),
      updatedAt: new Date().toISOString(),
    };

    return writeAtomicJson(filePath, experimentSchema, updated);
  }

  async delete(id: string): Promise<void> {
    const validId = this.paths.validateId(id, 'experimentId');
    await this.runRepository.deleteByFilter({ experimentId: validId });
    await deleteFileIfExists(this.paths.experimentFile(validId));
  }

  async duplicate(id: string, newName?: string): Promise<Experiment> {
    const validId = this.paths.validateId(id, 'experimentId');
    const filePath = this.paths.experimentFile(validId);
    const existing = await readValidatedJson(filePath, experimentSchema);
    if (existing === null) {
      throw new StorageNotFoundError(`Experiment "${validId}" not found`, filePath);
    }

    if (newName !== undefined && newName.trim().length === 0) {
      throw new StorageValidationError('Duplicate experiment name must be a non-empty string');
    }

    const stepIdMap = new Map<string, string>();
    for (const step of existing.steps) {
      stepIdMap.set(step.id, randomUUID());
    }

    const duplicatedSteps: ExperimentStep[] = existing.steps.map((step) => {
      const nextStepId = stepIdMap.get(step.id);
      if (!nextStepId) {
        throw new Error(`Missing mapped step ID for "${step.id}"`);
      }

      switch (step.type) {
        case 'authorize':
          return experimentStepSchema.parse({
            ...step,
            id: nextStepId,
            config: rewriteStepConfigReferences('authorize', step.config, stepIdMap),
          });
        case 'token_exchange':
          return experimentStepSchema.parse({
            ...step,
            id: nextStepId,
            config: rewriteStepConfigReferences('token_exchange', step.config, stepIdMap),
          });
        case 'userinfo':
          return experimentStepSchema.parse({
            ...step,
            id: nextStepId,
            config: rewriteStepConfigReferences('userinfo', step.config, stepIdMap),
          });
        case 'token_refresh':
          return experimentStepSchema.parse({
            ...step,
            id: nextStepId,
            config: rewriteStepConfigReferences('token_refresh', step.config, stepIdMap),
          });
      }
    });

    const now = new Date().toISOString();
    const duplicated: Experiment = {
      schemaVersion: SCHEMA_VERSION,
      id: randomUUID(),
      clientId: existing.clientId,
      name: newName ?? `${existing.name} (Copy)`,
      description: existing.description,
      defaultExecutionMode: existing.defaultExecutionMode,
      steps: duplicatedSteps,
      createdAt: now,
      updatedAt: now,
    };

    return writeAtomicJson(this.paths.experimentFile(duplicated.id), experimentSchema, duplicated);
  }
}
