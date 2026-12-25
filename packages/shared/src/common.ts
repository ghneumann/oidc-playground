import { z } from 'zod';

export const SCHEMA_VERSION = 1 as const;

export const schemaVersionSchema = z.literal(SCHEMA_VERSION);
export type SchemaVersion = z.infer<typeof schemaVersionSchema>;

export const uuidSchema = z.string().uuid();
export type Uuid = z.infer<typeof uuidSchema>;

export const isoTimestampSchema = z.string().datetime({ offset: true });
export type IsoTimestamp = z.infer<typeof isoTimestampSchema>;

export const httpUrlSchema = z
  .string()
  .url()
  .refine(
    (value) => value.startsWith('http://') || value.startsWith('https://'),
    'URL must use http:// or https:// scheme',
  );

export const keyValueRecordSchema = z.record(z.string(), z.string());
export type KeyValueRecord = z.infer<typeof keyValueRecordSchema>;
