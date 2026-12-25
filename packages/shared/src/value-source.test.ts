import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FROM_CONTEXT_SOURCE,
  type ValueSource,
  rewriteValueSourceStepId,
  valueSourceSchema,
} from './value-source.js';

const STEP_A_ID = '11111111-1111-4111-8111-111111111111';
const RUN_STEP_A_ID = '22222222-2222-4222-8222-222222222222';
const UNMAPPED_STEP_ID = '33333333-3333-4333-8333-333333333333';

describe('valueSourceSchema', () => {
  it('accepts from_context without fromStepId (latest context pointer)', () => {
    const parsed = valueSourceSchema.parse({ mode: 'from_context' });
    expect(parsed).toEqual(DEFAULT_FROM_CONTEXT_SOURCE);
  });

  it('accepts from_context with a valid UUID fromStepId', () => {
    const parsed = valueSourceSchema.parse({ mode: 'from_context', fromStepId: STEP_A_ID });
    expect(parsed).toEqual({ mode: 'from_context', fromStepId: STEP_A_ID });
  });

  it('accepts literal values including empty string for negative testing', () => {
    expect(valueSourceSchema.parse({ mode: 'literal', value: 'invalid-code-123' })).toEqual({
      mode: 'literal',
      value: 'invalid-code-123',
    });
    expect(valueSourceSchema.parse({ mode: 'literal', value: '' })).toEqual({
      mode: 'literal',
      value: '',
    });
  });

  it('accepts omit mode', () => {
    expect(valueSourceSchema.parse({ mode: 'omit' })).toEqual({ mode: 'omit' });
  });

  it('rejects invalid modes, malformed UUIDs, missing values, and extraneous fields', () => {
    expect(valueSourceSchema.safeParse({ mode: 'unknown' }).success).toBe(false);
    expect(
      valueSourceSchema.safeParse({ mode: 'from_context', fromStepId: 'not-a-uuid' }).success,
    ).toBe(false);
    expect(valueSourceSchema.safeParse({ mode: 'from_context', value: 'unexpected' }).success).toBe(
      false,
    );
    expect(valueSourceSchema.safeParse({ mode: 'literal' }).success).toBe(false);
    expect(valueSourceSchema.safeParse({ mode: 'literal', value: 123 }).success).toBe(false);
    expect(valueSourceSchema.safeParse({ mode: 'omit', value: 'nope' }).success).toBe(false);
  });
});

describe('rewriteValueSourceStepId', () => {
  const idMap = new Map<string, string>([[STEP_A_ID, RUN_STEP_A_ID]]);

  it('rewrites from_context fromStepId when present in the map', () => {
    const original: ValueSource = { mode: 'from_context', fromStepId: STEP_A_ID };
    const rewritten = rewriteValueSourceStepId(original, idMap);
    expect(rewritten).toEqual({ mode: 'from_context', fromStepId: RUN_STEP_A_ID });
    expect(rewritten).not.toBe(original);
  });

  it('preserves from_context without fromStepId and unmapped step IDs', () => {
    expect(rewriteValueSourceStepId({ mode: 'from_context' }, idMap)).toEqual({
      mode: 'from_context',
    });
    expect(
      rewriteValueSourceStepId({ mode: 'from_context', fromStepId: UNMAPPED_STEP_ID }, idMap),
    ).toEqual({
      mode: 'from_context',
      fromStepId: UNMAPPED_STEP_ID,
    });
  });

  it('clones literal and omit sources without modification', () => {
    const literal: ValueSource = { mode: 'literal', value: 'bad-verifier' };
    const omit: ValueSource = { mode: 'omit' };
    expect(rewriteValueSourceStepId(literal, idMap)).toEqual(literal);
    expect(rewriteValueSourceStepId(literal, idMap)).not.toBe(literal);
    expect(rewriteValueSourceStepId(omit, idMap)).toEqual(omit);
    expect(rewriteValueSourceStepId(omit, idMap)).not.toBe(omit);
  });
});
