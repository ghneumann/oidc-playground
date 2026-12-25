import { z } from 'zod';
import { clientDtoObjectSchema } from './client.js';
import { isoTimestampSchema, schemaVersionSchema, uuidSchema } from './common.js';
import { experimentSchema } from './experiment.js';
import { runSchema } from './run.js';
import { serverSchema } from './server.js';

export const REDACTED_SECRET_MARKER = '__REDACTED__' as const;

export const exportedClientSchema = clientDtoObjectSchema
  .extend({
    clientSecret: z.literal(REDACTED_SECRET_MARKER).nullable(),
  })
  .strict()
  .superRefine((client, ctx) => {
    if (client.hasClientSecret && client.clientSecret !== REDACTED_SECRET_MARKER) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['clientSecret'],
        message: `Exported client with hasClientSecret=true must use redacted marker "${REDACTED_SECRET_MARKER}"`,
      });
    }
    if (!client.hasClientSecret && client.clientSecret !== null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['clientSecret'],
        message: 'Exported client with hasClientSecret=false must have clientSecret=null',
      });
    }
    if (client.clientSecretStorage === 'none' && client.hasClientSecret) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['hasClientSecret'],
        message: 'hasClientSecret must be false when clientSecretStorage is "none"',
      });
    }
    if (client.clientSecretStorage !== 'none' && !client.hasClientSecret) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['hasClientSecret'],
        message: 'hasClientSecret must be true when clientSecretStorage is "keychain" or "plain"',
      });
    }
  });
export type ExportedClient = z.infer<typeof exportedClientSchema>;

export const workspaceExportSchema = z
  .object({
    schemaVersion: schemaVersionSchema,
    exportedAt: isoTimestampSchema,
    servers: z.array(serverSchema),
    clients: z.array(exportedClientSchema),
    experiments: z.array(experimentSchema),
    runs: z.array(runSchema).optional(),
  })
  .strict();
export type WorkspaceExport = z.infer<typeof workspaceExportSchema>;

export const workspaceImportOptionsSchema = z
  .object({
    mode: z.enum(['merge', 'replace']).default('merge'),
  })
  .strict();
export type WorkspaceImportOptions = z.input<typeof workspaceImportOptionsSchema>;

export const workspaceImportResultSchema = z
  .object({
    serversImported: z.number().int().nonnegative(),
    clientsImported: z.number().int().nonnegative(),
    experimentsImported: z.number().int().nonnegative(),
    runsImported: z.number().int().nonnegative(),
    redactedClientIds: z.array(uuidSchema),
  })
  .strict();
export type WorkspaceImportResult = z.infer<typeof workspaceImportResultSchema>;

export const keychainStatusSchema = z
  .object({
    available: z.boolean(),
    backend: z.string().optional(),
    warningMessage: z.string().nullable(),
  })
  .strict();
export type KeychainStatus = z.infer<typeof keychainStatusSchema>;
