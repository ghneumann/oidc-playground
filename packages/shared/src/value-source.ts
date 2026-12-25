import { z } from 'zod';
import { uuidSchema } from './common.js';

export const fromContextValueSourceSchema = z
  .object({
    mode: z.literal('from_context'),
    fromStepId: uuidSchema.optional(),
  })
  .strict();

export const literalValueSourceSchema = z
  .object({
    mode: z.literal('literal'),
    value: z.string(),
  })
  .strict();

export const omitValueSourceSchema = z
  .object({
    mode: z.literal('omit'),
  })
  .strict();

export const valueSourceSchema = z.discriminatedUnion('mode', [
  fromContextValueSourceSchema,
  literalValueSourceSchema,
  omitValueSourceSchema,
]);

export type FromContextValueSource = z.infer<typeof fromContextValueSourceSchema>;
export type LiteralValueSource = z.infer<typeof literalValueSourceSchema>;
export type OmitValueSource = z.infer<typeof omitValueSourceSchema>;
export type ValueSource = z.infer<typeof valueSourceSchema>;

export const DEFAULT_FROM_CONTEXT_SOURCE: ValueSource = { mode: 'from_context' };

export function rewriteValueSourceStepId(
  source: ValueSource,
  stepIdMap: ReadonlyMap<string, string>,
): ValueSource {
  if (source.mode !== 'from_context') {
    return { ...source };
  }
  if (!source.fromStepId) {
    return { mode: 'from_context' };
  }
  const mappedStepId = stepIdMap.get(source.fromStepId) ?? source.fromStepId;
  return {
    mode: 'from_context',
    fromStepId: mappedStepId,
  };
}
