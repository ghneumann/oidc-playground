import type { z } from 'zod';
import type { CallbackResult } from './callback.js';
import type { ClientDTO } from './client.js';
import type { StepType } from './experiment.js';
import type { HttpTrace, RunContext, RunStep, StepOutput } from './run.js';
import type { EffectiveEndpoints, Server } from './server.js';

export interface StepExecutionContext<TConfig> {
  runId: string;
  runStep: RunStep;
  config: TConfig;
  server: Server;
  endpoints: EffectiveEndpoints;
  client: ClientDTO;
  clientSecret: string | null;
  runContext: RunContext;
  signal: AbortSignal;
  nextTraceSeq: () => number;
  emitTrace: (trace: HttpTrace) => Promise<void> | void;
  onWaitingCallback?: (authorizeUrl: string) => Promise<void> | void;
  waitForCallback?: (redirectUri: string, authorizeUrl: string) => Promise<CallbackResult>;
}

export interface StepExecutionResult {
  status: 'succeeded' | 'failed' | 'cancelled';
  inputsResolved: Record<string, unknown>;
  outputs: StepOutput;
  traces: HttpTrace[];
  errorMessage?: string | null;
}

export interface StepHandler<TConfig = unknown> {
  readonly type: StepType;
  readonly configSchema: z.ZodType<TConfig, z.ZodTypeDef, unknown>;
  execute(ctx: StepExecutionContext<TConfig>): Promise<StepExecutionResult>;
}
