import { z } from 'zod';
import { httpUrlSchema, isoTimestampSchema, schemaVersionSchema, uuidSchema } from './common.js';

export const DEFAULT_REDIRECT_URI = 'http://127.0.0.1:4815/callback';
export const DEFAULT_SCOPES = 'openid profile email';

export const tokenAuthMethodSchema = z.enum(['none', 'client_secret_basic', 'client_secret_post']);
export type TokenAuthMethod = z.infer<typeof tokenAuthMethodSchema>;

export const clientSecretStorageSchema = z.enum(['keychain', 'plain', 'none']);
export type ClientSecretStorage = z.infer<typeof clientSecretStorageSchema>;

const clientBaseFields = {
  schemaVersion: schemaVersionSchema,
  id: uuidSchema,
  serverId: uuidSchema,
  name: z.string().min(1),
  clientId: z.string().min(1),
  tokenAuthMethod: tokenAuthMethodSchema,
  redirectUri: httpUrlSchema,
  defaultScopes: z.string(),
  clientSecretStorage: clientSecretStorageSchema,
  hasClientSecret: z.boolean(),
  createdAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema,
};

function validateClientSecretConsistency(
  value: {
    clientSecretStorage: ClientSecretStorage;
    hasClientSecret: boolean;
    plainClientSecret?: string;
  },
  ctx: z.RefinementCtx,
): void {
  if (value.clientSecretStorage === 'none') {
    if (value.hasClientSecret) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['hasClientSecret'],
        message: 'hasClientSecret must be false when clientSecretStorage is "none"',
      });
    }
    if (value.plainClientSecret !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['plainClientSecret'],
        message: 'plainClientSecret must not be set when clientSecretStorage is "none"',
      });
    }
  } else if (value.clientSecretStorage === 'keychain') {
    if (!value.hasClientSecret) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['hasClientSecret'],
        message: 'hasClientSecret must be true when clientSecretStorage is "keychain"',
      });
    }
    if (value.plainClientSecret !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['plainClientSecret'],
        message:
          'plainClientSecret must not be stored inline when clientSecretStorage is "keychain"',
      });
    }
  } else if (value.clientSecretStorage === 'plain') {
    if (!value.hasClientSecret) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['hasClientSecret'],
        message: 'hasClientSecret must be true when clientSecretStorage is "plain"',
      });
    }
    if (!value.plainClientSecret || value.plainClientSecret.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['plainClientSecret'],
        message: 'plainClientSecret is required when clientSecretStorage is "plain"',
      });
    }
  }
}

/**
 * Persisted Client record schema (used by storage layer).
 * `plainClientSecret` is only allowed when the user explicitly opts in to
 * plaintext fallback (`clientSecretStorage: 'plain'`).
 */
export const clientSchema = z
  .object({
    ...clientBaseFields,
    plainClientSecret: z.string().min(1).optional(),
  })
  .strict()
  .superRefine(validateClientSecretConsistency);
export type Client = z.infer<typeof clientSchema>;

/**
 * Public Client DTO returned by `clients:list` and `clients:get`.
 * Strictly forbids raw secret properties (`clientSecret`, `plainClientSecret`).
 */
export const clientDtoObjectSchema = z.object(clientBaseFields).strict();

export const clientDtoSchema = clientDtoObjectSchema.superRefine((value, ctx) => {
  if (value.clientSecretStorage === 'none' && value.hasClientSecret) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['hasClientSecret'],
      message: 'hasClientSecret must be false when clientSecretStorage is "none"',
    });
  }
  if (value.clientSecretStorage !== 'none' && !value.hasClientSecret) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['hasClientSecret'],
      message: 'hasClientSecret must be true when clientSecretStorage is "keychain" or "plain"',
    });
  }
});
export type ClientDTO = z.infer<typeof clientDtoSchema>;

export function toClientDTO(client: Client): ClientDTO {
  const { plainClientSecret: _redacted, ...dto } = client;
  return clientDtoSchema.parse(dto);
}

export const clientCreateInputSchema = z
  .object({
    serverId: uuidSchema,
    name: z.string().min(1),
    clientId: z.string().min(1),
    tokenAuthMethod: tokenAuthMethodSchema.default('none'),
    redirectUri: httpUrlSchema.default(DEFAULT_REDIRECT_URI),
    defaultScopes: z.string().default(DEFAULT_SCOPES),
    clientSecret: z.string().min(1).optional(),
    allowPlaintextSecret: z.boolean().default(false),
  })
  .strict();
export type ClientCreateInput = z.input<typeof clientCreateInputSchema>;

export const clientUpdateInputSchema = z
  .object({
    name: z.string().min(1).optional(),
    clientId: z.string().min(1).optional(),
    tokenAuthMethod: tokenAuthMethodSchema.optional(),
    redirectUri: httpUrlSchema.optional(),
    defaultScopes: z.string().optional(),
    /**
     * `undefined` leaves the existing secret unchanged, `null` clears it,
     * and a non-empty string sets or rotates it.
     */
    clientSecret: z.string().min(1).nullable().optional(),
    allowPlaintextSecret: z.boolean().optional(),
  })
  .strict();
export type ClientUpdateInput = z.infer<typeof clientUpdateInputSchema>;

export const clientRevealSecretResultSchema = z
  .object({
    clientSecret: z.string().nullable(),
    storage: clientSecretStorageSchema,
  })
  .strict();
export type ClientRevealSecretResult = z.infer<typeof clientRevealSecretResultSchema>;
