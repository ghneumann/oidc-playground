import { z } from 'zod';
import { isoTimestampSchema, uuidSchema } from './common.js';

export const claimCheckStatusSchema = z.enum(['pass', 'warn', 'fail', 'skipped']);
export type ClaimCheckStatus = z.infer<typeof claimCheckStatusSchema>;

export const oidcClaimCheckNameSchema = z.enum([
  'signature',
  'iss',
  'aud',
  'azp',
  'exp',
  'nbf',
  'nonce',
  'at_hash',
]);
export type OidcClaimCheckName = z.infer<typeof oidcClaimCheckNameSchema>;

export const jwtClaimCheckSchema = z.object({
  claim: oidcClaimCheckNameSchema,
  status: claimCheckStatusSchema,
  message: z.string(),
  expected: z.string().optional(),
  actual: z.string().optional(),
});
export type JwtClaimCheck = z.infer<typeof jwtClaimCheckSchema>;

export const jwtTokenFormatSchema = z.enum(['jwt', 'opaque']);
export type JwtTokenFormat = z.infer<typeof jwtTokenFormatSchema>;

export const jwtTokenKindSchema = z.enum(['id_token', 'access_token', 'refresh_token', 'unknown']);
export type JwtTokenKind = z.infer<typeof jwtTokenKindSchema>;

export const jwtInspectionInputSchema = z
  .object({
    token: z.string().min(1),
    tokenKind: jwtTokenKindSchema.default('unknown'),
    serverId: uuidSchema.optional(),
    clientId: uuidSchema.optional(),
    expectedNonce: z.string().optional(),
    accessTokenForAtHash: z.string().optional(),
    clockSkewSeconds: z.number().int().nonnegative().default(60),
  })
  .strict();
export type JwtInspectionInput = z.input<typeof jwtInspectionInputSchema>;

export const jwtTimestampsSchema = z.object({
  iat: isoTimestampSchema.nullable(),
  nbf: isoTimestampSchema.nullable(),
  exp: isoTimestampSchema.nullable(),
  authTime: isoTimestampSchema.nullable(),
  isExpired: z.boolean().nullable(),
});
export type JwtTimestamps = z.infer<typeof jwtTimestampsSchema>;

export const jwtInspectionResultSchema = z.object({
  format: jwtTokenFormatSchema,
  raw: z.string(),
  header: z.record(z.string(), z.unknown()).nullable(),
  payload: z.record(z.string(), z.unknown()).nullable(),
  signature: z.string().nullable(),
  signatureVerified: z.boolean().nullable(),
  signingKeyId: z.string().nullable(),
  algorithm: z.string().nullable(),
  timestamps: jwtTimestampsSchema,
  checks: z.array(jwtClaimCheckSchema),
  error: z.string().nullable(),
});
export type JwtInspectionResult = z.infer<typeof jwtInspectionResultSchema>;
