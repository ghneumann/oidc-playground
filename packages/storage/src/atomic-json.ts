import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { StorageCorruptFileError, StorageError, StorageValidationError } from './errors.js';

export interface SchemaValidationIssue {
  readonly path: ReadonlyArray<string | number>;
  readonly message: string;
}

export type SchemaParseResult<Output> =
  | { readonly success: true; readonly data: Output }
  | {
      readonly success: false;
      readonly error: { readonly issues: ReadonlyArray<SchemaValidationIssue> };
    };

export interface ValidatableSchema<Output> {
  safeParse(input: unknown): SchemaParseResult<Output>;
}

function isNodeErrno(error: unknown, code: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === code
  );
}

function formatSchemaIssues(issues: ReadonlyArray<SchemaValidationIssue>): string {
  return issues
    .map((issue) => {
      const issuePath = issue.path.length > 0 ? issue.path.join('.') : '<root>';
      return `${issuePath}: ${issue.message}`;
    })
    .join('; ');
}

/**
 * Serializes asynchronous read-modify-write operations keyed by file path.
 */
export class KeyedLock {
  private readonly queues = new Map<string, Promise<void>>();

  async run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => current);
    this.queues.set(key, tail);

    await previous;
    try {
      return await fn();
    } finally {
      release();
      if (this.queues.get(key) === tail) {
        this.queues.delete(key);
      }
    }
  }
}

/**
 * Reads and schema-validates a JSON file. Returns `null` when the file does not exist.
 */
export async function readValidatedJson<Output>(
  filePath: string,
  schema: ValidatableSchema<Output>,
): Promise<Output | null> {
  let raw: string;
  try {
    raw = await readFile(filePath, 'utf8');
  } catch (error) {
    if (isNodeErrno(error, 'ENOENT')) {
      return null;
    }
    throw new StorageError(
      `Failed to read workspace file "${filePath}"`,
      'STORAGE_READ_ERROR',
      filePath,
      { cause: error },
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch (error) {
    throw new StorageCorruptFileError(
      `Corrupt JSON in workspace file "${filePath}": ${(error as Error).message}`,
      filePath,
      { cause: error },
    );
  }

  const result = schema.safeParse(parsedJson);
  if (!result.success) {
    throw new StorageCorruptFileError(
      `Schema validation failed for workspace file "${filePath}": ${formatSchemaIssues(result.error.issues)}`,
      filePath,
      { cause: result.error },
    );
  }

  return result.data;
}

/**
 * Validates data with schema, writes to `<filePath>.tmp-<uuid>`, and atomically renames into place.
 * Cleans up any temporary file on write or rename failure.
 */
export async function writeAtomicJson<Output>(
  filePath: string,
  schema: ValidatableSchema<Output>,
  data: unknown,
): Promise<Output> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new StorageValidationError(
      `Refusing to write invalid data to "${filePath}": ${formatSchemaIssues(result.error.issues)}`,
      filePath,
      { cause: result.error },
    );
  }

  const dirPath = path.dirname(filePath);
  await mkdir(dirPath, { recursive: true });

  const tmpPath = `${filePath}.tmp-${randomUUID()}`;
  const serialized = `${JSON.stringify(result.data, null, 2)}\n`;

  try {
    await writeFile(tmpPath, serialized, { encoding: 'utf8', mode: 0o600 });
    await rename(tmpPath, filePath);
    return result.data;
  } catch (error) {
    await rm(tmpPath, { force: true }).catch(() => undefined);
    throw new StorageError(
      `Failed to atomically write workspace file "${filePath}"`,
      'STORAGE_WRITE_ERROR',
      filePath,
      { cause: error },
    );
  }
}

/**
 * Removes a file if present without failing when missing.
 */
export async function deleteFileIfExists(filePath: string): Promise<void> {
  await rm(filePath, { force: true });
}

/**
 * Reads and schema-validates all `.json` files in a directory (ignoring `.tmp-*` staging files).
 */
export async function listJsonFiles<Output>(
  dirPath: string,
  schema: ValidatableSchema<Output>,
): Promise<Output[]> {
  let entries: string[];
  try {
    entries = await readdir(dirPath);
  } catch (error) {
    if (isNodeErrno(error, 'ENOENT')) {
      return [];
    }
    throw new StorageError(
      `Failed to list workspace directory "${dirPath}"`,
      'STORAGE_READ_ERROR',
      dirPath,
      { cause: error },
    );
  }

  const jsonFiles = entries.filter((name) => name.endsWith('.json')).sort();
  const items: Output[] = [];

  for (const fileName of jsonFiles) {
    const filePath = path.join(dirPath, fileName);
    const parsed = await readValidatedJson(filePath, schema);
    if (parsed !== null) {
      items.push(parsed);
    }
  }

  return items;
}
