import { z } from 'zod';
import { httpUrlSchema, isoTimestampSchema, keyValueRecordSchema } from './common.js';

export const callbackResultSchema = z.object({
  url: httpUrlSchema,
  params: keyValueRecordSchema,
  receivedAt: isoTimestampSchema,
});
export type CallbackResult = z.infer<typeof callbackResultSchema>;

export interface CallbackListenerHandle {
  readonly redirectUri: string;
  waitForCallback(): Promise<CallbackResult>;
  cancel(): void;
}
