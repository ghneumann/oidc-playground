import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { SCHEMA_VERSION, runIndexSchema } from '@oidc-playground/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { listJsonFiles, readValidatedJson, writeAtomicJson } from './atomic-json.js';
import { StorageCorruptFileError, StorageError, StorageValidationError } from './errors.js';
import { WorkspacePaths } from './paths.js';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'oidc-storage-atomic-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('atomic JSON helpers and WorkspacePaths', () => {
  it('writes schema-validated JSON atomically and leaves no temporary files behind', async () => {
    const dir = await makeTempDir();
    const targetPath = path.join(dir, 'nested', 'index.json');

    const written = await writeAtomicJson(targetPath, runIndexSchema, {
      schemaVersion: SCHEMA_VERSION,
      runs: [],
    });

    expect(written).toEqual({ schemaVersion: 1, runs: [] });
    const files = await readdir(path.dirname(targetPath));
    expect(files).toEqual(['index.json']);

    const readBack = await readValidatedJson(targetPath, runIndexSchema);
    expect(readBack).toEqual(written);
  });

  it('rejects invalid data on write without touching an existing valid file', async () => {
    const dir = await makeTempDir();
    const targetPath = path.join(dir, 'index.json');

    await writeAtomicJson(targetPath, runIndexSchema, {
      schemaVersion: SCHEMA_VERSION,
      runs: [],
    });

    await expect(
      writeAtomicJson(targetPath, runIndexSchema, {
        schemaVersion: 2,
        runs: [],
      }),
    ).rejects.toBeInstanceOf(StorageValidationError);

    const content = await readValidatedJson(targetPath, runIndexSchema);
    expect(content).toEqual({ schemaVersion: 1, runs: [] });
  });

  it('cleans up .tmp-* staging file when rename fails', async () => {
    const dir = await makeTempDir();
    const collisionDir = path.join(dir, 'index.json');
    await mkdir(collisionDir, { recursive: true });

    await expect(
      writeAtomicJson(collisionDir, runIndexSchema, {
        schemaVersion: SCHEMA_VERSION,
        runs: [],
      }),
    ).rejects.toBeInstanceOf(StorageError);

    const entries = await readdir(dir);
    expect(entries).toEqual(['index.json']);
  });

  it('returns null on missing file and throws StorageCorruptFileError on corrupt JSON or schema mismatch', async () => {
    const dir = await makeTempDir();
    const missingPath = path.join(dir, 'missing.json');
    expect(await readValidatedJson(missingPath, runIndexSchema)).toBeNull();

    const badJsonPath = path.join(dir, 'bad-json.json');
    await writeFile(badJsonPath, '{ not valid json', 'utf8');
    await expect(readValidatedJson(badJsonPath, runIndexSchema)).rejects.toBeInstanceOf(
      StorageCorruptFileError,
    );

    const badSchemaPath = path.join(dir, 'bad-schema.json');
    await writeFile(badSchemaPath, JSON.stringify({ schemaVersion: 99, runs: [] }), 'utf8');
    await expect(readValidatedJson(badSchemaPath, runIndexSchema)).rejects.toBeInstanceOf(
      StorageCorruptFileError,
    );
  });

  it('ignores leftover .tmp-* files when listing JSON directory entries', async () => {
    const dir = await makeTempDir();
    await writeAtomicJson(path.join(dir, 'a.json'), runIndexSchema, {
      schemaVersion: SCHEMA_VERSION,
      runs: [],
    });
    await writeFile(path.join(dir, 'a.json.tmp-1234'), '{ partial', 'utf8');

    const docs = await listJsonFiles(dir, runIndexSchema);
    expect(docs).toHaveLength(1);
    expect(docs[0]).toEqual({ schemaVersion: 1, runs: [] });

    const raw = await readFile(path.join(dir, 'a.json'), 'utf8');
    expect(JSON.parse(raw)).toEqual({ schemaVersion: 1, runs: [] });
  });

  it('rejects non-UUID / path-traversal IDs in WorkspacePaths', () => {
    const paths = new WorkspacePaths('/tmp/example-workspace');
    expect(() => paths.serverFile('../etc/passwd')).toThrow(StorageValidationError);
    expect(() => paths.clientFile('not-a-uuid')).toThrow(StorageValidationError);
    expect(() => paths.experimentFile('12345')).toThrow(StorageValidationError);
    expect(() => paths.runFile('../../secret')).toThrow(StorageValidationError);
  });
});
