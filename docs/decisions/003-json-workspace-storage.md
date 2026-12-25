# ADR 003: Structured JSON Workspace Files & SecretStore Vault

- **Status**: Accepted
- **Date**: 2026-12-25

## Context

With composable step configs, dynamic `RunContext`, per-step inputs/outputs, discovery documents, JWKS caches, and raw HTTP traces, the application data is predominantly **document-shaped**. SQLite would store most fields as serialized JSON blobs while introducing either native C++ build friction (`better-sqlite3` / `@electron/rebuild`), experimental runtime flags (`node:sqlite`), or WASM loading overhead (`sql.js`).

## Decision

- Store workspace data as **Zod-validated, atomic-write JSON files** under `<userData>/workspace/`:
  - `servers/<serverId>.json`
  - `clients/<clientId>.json`
  - `experiments/<experimentId>.json`
  - `runs/index.json` (lightweight summaries for fast list rendering)
  - `runs/<runId>.json` (lazy-loaded self-contained Run with `steps[]`, `context`, and `traces[]`)
  - `secrets.vault` (encrypted map via Electron `safeStorage` behind a `SecretStore` interface)
- Include `schemaVersion: 1` in every JSON document and validate on read and write.
- Use atomic writes (`writeFile` to `.tmp-<uuid>` followed by `fs.rename`).
- Implement explicit cascade deletes in repository code (Server → Clients → Experiments → Runs + secret cleanup).
- Keep all storage behind **Repository interfaces** (`ServerRepository`, `ClientRepository`, `ExperimentRepository`, `RunRepository`, `SecretStore`) defined in `packages/shared`.
- On Linux systems where `safeStorage.isEncryptionAvailable()` is `false`, clearly surface status in Settings and require explicit opt-in before storing plaintext `client_secret` locally.
- Redact `client_secret` by default in workspace export/import.

## Alternatives Considered

- **Hybrid SQLite + JSON columns**: Offers ACID transactions and indexed deep queries, but adds driver complexity and produces opaque binary storage for a single-user desktop tool.
- **Single monolithic JSON file (`lowdb` / `conf`)**: Too fragile and slow once HTTP traces accumulate across runs.
- **LevelDB / LMDB**: Requires native C++ addons and Electron ABI rebuilds.
- **IndexedDB / PouchDB**: Lives in Chromium's renderer process, breaking Electron-free testing of `packages/storage` and `FlowRunner`.

## Consequences

- Zero database runtime dependencies and zero native rebuild issues across Node 22 and Electron.
- Human-readable, diffable, easily backed-up config files (enabling future workspace-folder switching / Git-tracked workspaces).
- Cross-run deep text search requires scanning run files if added later, acceptable at desktop scale; Repository interfaces allow swapping in SQLite later if ever needed.
