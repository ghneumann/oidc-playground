# Architecture Specification

This document is the **authoritative technical specification** for **OIDC Playground**. All implementation Issues, PRs, and reviews must conform to this design unless updated through an accepted ADR in [`docs/decisions/`](./decisions/).

---

## 1. Stack & Tooling

- **Runtime**: Node.js 22+ (ESM across all packages)
- **Monorepo**: npm workspaces (`packages/*`, `apps/*`, `tests/mock-oidc-server`)
- **Language**: TypeScript (strict mode, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` where pragmatic)
- **Desktop Shell**: Electron + `electron-vite` + `electron-builder`
- **UI**: React + Vite + Tailwind CSS
- **Validation & Schemas**: `zod`
- **JWT / JWK / Crypto**: `jose` + Node `node:crypto`
- **Linting & Formatting**: Biome (`biome.json`)
- **Testing**: Vitest (unit + end-to-end integration against local `mock-oidc-server`)
- **CI**: GitHub Actions workflow (`.github/workflows/ci.yml`, required check name: `ci`)

---

## 2. Domain Model

Hierarchy: **Server → Client → Experiment (ordered Steps) → Run (snapshot Steps + ad-hoc Steps + Traces)**.

### 2.1 Server
Represents an OAuth 2.0 / OIDC Authorization Server (Issuer / IdP):
- `id`: string (UUID)
- `name`: string
- `issuerUrl`: string
- `discoveryJson`: parsed `.well-known/openid-configuration` document | `null`
- `discoveryFetchedAt`: ISO timestamp | `null`
- `endpointsOverride`: partial map overriding any discovered endpoint:
  - `authorization_endpoint`
  - `token_endpoint`
  - `userinfo_endpoint`
  - `jwks_uri`
  - `introspection_endpoint`
  - `revocation_endpoint`
  - `end_session_endpoint`
- `jwksJson`: cached JWK Set JSON | `null`
- `jwksFetchedAt`: ISO timestamp | `null`
- `allowInsecureTls`: boolean (default `false`; applied per request only)
- `createdAt`, `updatedAt`: ISO timestamps

Effective endpoints are computed by overlaying `endpointsOverride` on top of `discoveryJson`, tracking the source (`discovered` | `overridden` | `missing`) for each endpoint.

Optional pre-fetched `discoveryJson` and `discoveryFetchedAt` can be persisted atomically during `servers:create`. On update, changing `issuerUrl` clears cached `discoveryJson`/`discoveryFetchedAt` unless replacement discovery metadata is provided, and changing the effective `jwks_uri` clears cached `jwksJson`/`jwksFetchedAt` (keeping cached JWKS intact when an explicit `endpointsOverride.jwks_uri` preserves the same effective `jwks_uri`).

### 2.2 Client
Belongs to a `Server`:
- `id`: string (UUID)
- `serverId`: string (FK → Server)
- `name`: string
- `clientId`: string (OAuth `client_id`)
- `tokenAuthMethod`: `'none' | 'client_secret_basic' | 'client_secret_post'`
- `redirectUri`: string (default `http://127.0.0.1:4815/callback`)
- `defaultScopes`: string (e.g. `openid profile email offline_access`)
- `clientSecretStorage`: `'keychain' | 'plain' | 'none'`
- `hasClientSecret`: boolean (exposed on `ClientDTO` instead of raw secret)
- `createdAt`, `updatedAt`: ISO timestamps

Raw `client_secret` is stored separately via `SecretStore` (Electron `safeStorage` vault), or inline only when the user explicitly opts in to plaintext fallback on systems with no OS keyring daemon.

### 2.3 ValueSource (Step Input Wiring & Negative Testing)
Every dynamic step input uses `ValueSource`:

```ts
export type ValueSource =
  | { mode: 'from_context'; fromStepId?: string }
  | { mode: 'literal'; value: string }
  | { mode: 'omit' };
```

- `from_context` (no `fromStepId`): resolves the latest value stored in `RunContext`.
- `from_context` (with `fromStepId`): resolves the output from a specific prior step (e.g. testing reuse of an old `refresh_token` or replaying an earlier `code`).
- `literal`: passes an explicit string (e.g. `"invalid-code-123"` or `"wrong-verifier"`).
- `omit`: intentionally drops the parameter from the HTTP request (e.g. omitting `code_verifier` to verify PKCE enforcement).

### 2.4 Experiment & ExperimentStep
Belongs to a `Client`:
- `id`: string (UUID)
- `clientId`: string (FK → Client)
- `name`: string
- `description`: string
- `defaultExecutionMode`: `'auto' | 'step_by_step'`
- `steps`: ordered `ExperimentStep[]`
- `createdAt`, `updatedAt`: ISO timestamps

Each `ExperimentStep`:
- `id`: string (UUID)
- `position`: number (0-indexed order)
- `name`: string
- `enabled`: boolean
- `continueOnError`: boolean (allows subsequent steps to run after an intentional 4xx/5xx error)
- `type`: `'authorize' | 'token_exchange' | 'userinfo' | 'token_refresh'` (extensible discriminated union)
- `config`: Zod-validated configuration object matching `type`

### 2.5 Run, RunStep, RunContext & HttpTrace
A `Run` is an immutable execution record (and live session) created from an `Experiment`:

- `Run`:
  - `id`: string (UUID)
  - `experimentId`: string
  - `clientId`: string
  - `serverId`: string
  - `executionMode`: `'auto' | 'step_by_step'`
  - `status`: `'pending' | 'running' | 'waiting_callback' | 'paused' | 'completed' | 'failed'`
  - `context`: `RunContext`
  - `steps`: `RunStep[]`
  - `traces`: `HttpTrace[]`
  - `startedAt`: ISO timestamp
  - `completedAt`: ISO timestamp | `null`

- `RunContext`:
  - Latest convenience pointers: `code`, `codeVerifier`, `state`, `nonce`, `accessToken`, `refreshToken`, `idToken`, `tokenType`, `scope` (all optional strings)
  - `stepOutputs`: `Record<string, StepOutput>` keyed by `runStepId`

- `RunStep`:
  - `id`: string (`runStepId`, UUID)
  - `experimentStepId`: string | `null` (`null` for ad-hoc steps)
  - `origin`: `'template' | 'ad_hoc'`
  - `position`: number
  - `type`: `StepType`
  - `name`: string
  - `enabled`: boolean
  - `continueOnError`: boolean
  - `configSnapshot`: deep copy of step config with **all** `fromStepId` references rewritten from `experimentStepId` → `runStepId` at snapshot time
  - `status`: `'pending' | 'running' | 'waiting_callback' | 'succeeded' | 'failed' | 'skipped'`
  - `inputsResolved`: `Record<string, unknown>` | `null`
  - `outputs`: `StepOutput` | `null`
  - `errorMessage`: string | `null`
  - `traceIds`: string[]
  - `startedAt`, `completedAt`: ISO timestamps | `null`

- `HttpTrace`:
  - `id`: string (UUID)
  - `runId`: string
  - `runStepId`: string
  - `seq`: number (monotonic per Run)
  - `method`: string
  - `url`: string
  - `requestHeaders`: `Record<string, string>`
  - `requestBody`: string | `null`
  - `responseStatus`: number | `null`
  - `responseHeaders`: `Record<string, string>`
  - `responseBody`: string | `null`
  - `durationMs`: number
  - `createdAt`: ISO timestamp

---

## 3. v1 Step Types & Pluggable `StepRegistry`

Inside `packages/oauth-core`, every step type is registered as a self-contained `StepHandler<TConfig>`:

```ts
export interface StepHandler<TConfig> {
  type: StepType;
  configSchema: z.ZodType<TConfig>;
  execute(ctx: StepExecutionContext<TConfig>): Promise<StepExecutionResult>;
}
```

### Built-in v1 Step Types

1. **`authorize`** — Authorization Code + PKCE
   - Config: `scopes`, `pkceMode` (`'S256' | 'plain' | 'off'`), `codeVerifierOverride` (optional literal), `stateOverride` (optional literal), `nonceOverride` (optional literal), `prompt`, `acrValues`, `loginHint`, `audience`, `extraAuthParams`, `openMode` (`'system_browser' | 'copy_url'`).
   - Generates cryptographic `code_verifier` (43–128 URL-safe chars), `S256`/`plain` `code_challenge`, `state`, and `nonce` unless overridden.
   - Starts `callback-server` for the client's `redirectUri`, emits `waiting_callback` (with `authorizeUrl` so the UI can show Copy URL / Open Browser / Pause), captures callback query params (`code`, `state`, `error`, `error_description`, `iss`, custom params), and records `stateMatched`.
   - Even when `state` mismatches or `error` is returned, records outputs and details for inspection.

2. **`token_exchange`** — Authorization Code Exchange
   - Config: `code: ValueSource` (default `from_context`), `codeVerifier: ValueSource` (default `from_context`), `redirectUriOverride` (optional), `extraTokenParams`.
   - Sends `POST` (`application/x-www-form-urlencoded`) with `grant_type=authorization_code` to resolved `token_endpoint`.
   - Applies client's `tokenAuthMethod`:
     - `none`: `client_id` in form body
     - `client_secret_basic`: `Authorization: Basic ...` header with RFC 6749 §2.3.1 URL-encoded credentials
     - `client_secret_post`: `client_id` and `client_secret` in form body
   - Parses token JSON when valid and preserves raw response/OAuth error body in `HttpTrace` on failure.

3. **`userinfo`** — UserInfo Endpoint Request
   - Config: `method` (`'GET' | 'POST'`), `accessToken: ValueSource` (default `from_context`).
   - Calls resolved `userinfo_endpoint` with `Authorization: Bearer <accessToken>` (omitting header if `accessToken` resolves to `omit`).

4. **`token_refresh`** — Refresh Token Grant
   - Config: `refreshToken: ValueSource` (default `from_context`), `scope` (optional), `extraTokenParams`.
   - Sends `POST` (`application/x-www-form-urlencoded`) with `grant_type=refresh_token` to resolved `token_endpoint` using the client's `tokenAuthMethod`.

### Future Extensibility
New step types (`introspect`, `revoke`, `end_session`, `client_credentials`, `custom_http`, `assert`) require only:
1. Schema addition in `packages/shared`
2. Handler registration in `packages/oauth-core`'s `StepRegistry`
3. Editor card in `apps/desktop/src/renderer/features/experiments/steps/`

No storage migrations or runner state-machine changes are required.

---

## 4. Execution Modes & Ad-Hoc Run Steps

Both execution modes share a single state machine inside `apps/desktop/src/main/flow-runner.ts`:

- **Auto (`auto`)**: Executes enabled `pending` steps sequentially (pausing naturally on `authorize` while waiting for loopback callback, then resuming automatically). Stops on step failure unless `continueOnError` is `true`.
- **Step-by-Step (`step_by_step`)**: Creates the Run with all steps `pending`. Each `runs:stepNext` call executes only the next enabled `pending` step and returns to `paused`, letting the user inspect tokens and raw HTTP traces before continuing. Users may also click **Continue Remaining** (`runs:continue`) or **Pause** (`runs:pause`).
- **Pause-Only Lifecycle** (see [`docs/decisions/006-pause-only-run-lifecycle.md`](./decisions/006-pause-only-run-lifecycle.md)): Pausing during `waiting_callback` or `running` aborts in-flight HTTP requests / closes the loopback callback listener, reverts the unfinished step cleanly back to `pending` (clearing execution fields), and sets the Run status to `paused` so it can be edited, retried, or deleted.
- **Ad-Hoc Run Steps**:
  - Executed steps (`succeeded`, `failed`, `skipped`) form an immutable audit trail.
  - Users can **append** new `pending` steps (`origin: 'ad_hoc'`, `experimentStepId: null`) to **any** Run — including `completed` or `failed` Runs, transitioning status back to `paused`.
  - Users can **edit** or **remove** any unexecuted `pending` step on a Run without modifying its parent Experiment.
  - Because `RunContext` and `steps` are persisted after every transition, `FlowRunner` re-hydrates any Run from disk on demand — ad-hoc follow-up steps work seamlessly even after restarting the app.

---

## 5. Storage Architecture (Structured JSON Workspace Files)

All persistence lives in `packages/storage` behind repository interfaces (`ServerRepository`, `ClientRepository`, `ExperimentRepository`, `RunRepository`, `SecretStore`) so callers are decoupled from the storage backend.

```text
<userData>/workspace/
├── servers/<serverId>.json          # Server + discovery + overrides + JWKS
├── clients/<clientId>.json          # Client config (no plaintext secret by default)
├── experiments/<experimentId>.json  # Experiment metadata + ordered steps[]
├── runs/
│   ├── index.json                   # Lightweight RunSummary[] for fast list loading
│   └── <runId>.json                 # Self-contained Run: steps[], context, traces[]
└── secrets.vault                    # Encrypted map of clientId -> client_secret
```

Rules:
- Every JSON file includes `schemaVersion: 1` and is validated with Zod on read and write.
- Every write is **atomic**: write to `<file>.tmp-<uuid>`, then `fs.rename` to target path.
- `runs/index.json` stores lightweight summaries (`id`, `experimentId`, `clientId`, `serverId`, `status`, `executionMode`, `stepCount`, `startedAt`, `completedAt`); full `<runId>.json` is lazy-loaded only when opened.
- Cascade deletes are implemented explicitly in repository code: deleting a Server deletes its Clients, Experiments, Runs, and stored secret entries.
- `SecretStore` interface abstracts `isKeychainAvailable()`, `encrypt()`, `decrypt()` so Electron injects `safeStorage` while unit tests use a deterministic mock cipher. On Linux environments where `safeStorage.isEncryptionAvailable()` is `false`, the UI clearly shows keyring status and requires explicit user opt-in for plaintext local storage.
- Workspace export/import writes/reads portable JSON with `client_secret` **omitted by default** (replaced by a redacted marker).

---

## 6. Loopback Callback Server (`packages/callback-server`)

- Validates `redirect_uri` is `http:` with a loopback host (`127.0.0.1`, `localhost`, or `[::1]`).
- For `localhost`, handles dual-stack (`127.0.0.1` + `::1`) cleanly so browsers resolving either family connect reliably.
- Binds on-demand per active `authorize` step and returns `{ waitForCallback(): Promise<CallbackResult>, cancel(): void }` with configurable timeout (default 5 minutes).
- Returns a clean, self-contained HTML completion page on success or OAuth error page instructing the user they can close the browser tab.
- Maps `EADDRINUSE` to a clear, actionable error naming the port.
- Tears down sockets immediately on callback receipt, timeout, or cancellation.

---

## 7. JWT & Response Inspector

- Detects compact JWS (3 dot-separated base64url segments) vs. opaque token strings.
- Decodes Header and Payload; formats numeric timestamp claims (`exp`, `iat`, `nbf`, `auth_time`) with live expiry countdown in UI.
- Verifies cryptographic signature using `jose` (`createLocalJWKSet` + `jwtVerify`) against the Server's cached JWKS (auto-fetching if missing and retrying once on unknown `kid`, only when an effective `jwks_uri` exists). Never implicitly triggers OIDC Discovery; if `jwks_uri` is missing, returns an actionable `skipped` signature check instructing the user to fetch discovery or configure a `jwks_uri` override. Emits `server:updated` whenever JWKS is auto-fetched or refreshed.
- Explicit OIDC Claim Validation Checklist (each returns `pass | warn | fail | skipped` + detail message):
  - `signature` (JWKS match + `kid` + `alg`)
  - `iss` (matches Server `issuerUrl`)
  - `aud` / `azp` (matches Client `clientId`)
  - `exp` / `nbf` (60s default clock skew)
  - `nonce` (matches Run's `nonce` when inspecting `id_token`)
  - `at_hash` (OIDC Core §3.1.3.6 left-most half of `SHA-256`/`384`/`512` over `access_token` when both exist)
- Standalone **JWT Scratchpad** accepts any pasted JWT + optional Server selector for JWKS verification.
- Per-step **Raw HTTP Trace** viewer displays headers, formatted/raw bodies, status, latency, and **Copy as cURL** (with secret redaction toggle).

---

## 8. Typed IPC Contract (`packages/shared`)

All renderer ↔ main communication passes through a strictly typed `IpcContract` exposed as `window.oidcApi`:

- **Servers**: `servers:list`, `servers:get`, `servers:create`, `servers:update`, `servers:delete`, `servers:discover`, `servers:previewDiscovery`, `servers:fetchJwks`
- **Clients**: `clients:list`, `clients:get`, `clients:create`, `clients:update`, `clients:delete`, `clients:revealSecret`
- **Experiments**: `experiments:list`, `experiments:get`, `experiments:create`, `experiments:update`, `experiments:delete`, `experiments:duplicate`
- **Runs**: `runs:list`, `runs:get`, `runs:start`, `runs:stepNext`, `runs:continue`, `runs:pause`, `runs:delete`, `runs:appendStep`, `runs:updatePendingStep`, `runs:removePendingStep`
- **Inspector**: `inspector:inspectJwt`
- **Settings & Workspace**: `settings:getKeychainStatus`, `workspace:export`, `workspace:import`
- **System**: `system:openExternal`, `system:copyToClipboard`
- **Push Events (main → renderer)**: `run:updated`, `server:updated`

---

## 9. Desktop UI Layout (Unified Summary/Edit, 2-Level Sidebar & 3-Column Run Debugger)

See [`docs/decisions/005-experiment-and-run-ux.md`](./decisions/005-experiment-and-run-ux.md), [`docs/decisions/007-unified-summary-edit-and-flat-sidebar.md`](./decisions/007-unified-summary-edit-and-flat-sidebar.md), and [`docs/decisions/008-explicit-discovery-and-auto-managed-jwks.md`](./decisions/008-explicit-discovery-and-auto-managed-jwks.md) for the accepted UX rationale.

1. **Active-Server Scoped Sidebar & `ServerSelectorDialog` (`features/workspace`)**:
   - Full-width `h-14` top server switcher opens a searchable **`ServerSelectorDialog`** (with `+ New Server`).
   - Pinned **`Overview`** link above a 2-level **`Clients → Experiments`** tree strictly scoped to the active server, with `+` quick-add buttons and a toggleable inline filter inside the `Clients` section.
   - Hover-revealed border collapse/expand pill (persisted in `localStorage`); the collapsed rail exposes direct **Switch Server**, **Server Overview**, and a floating **Clients & Experiments** flyout popover (with search and `+ New Client`).
   - Pinned **JWT Scratchpad** and **Settings** links at the bottom in both expanded and collapsed states; keyring status lives in Settings and the Client Secret plaintext opt-in flow (no sidebar keyring banner).
2. **Unified `PageHeader`, `ActionMenu` & Summary / Edit Views (`components/`, `features/servers`, `features/clients`, `features/settings`, `features/inspector`)**:
   - Every top-level view (Server, Client, Experiment, JWT Scratchpad, Settings) shares a full-bleed `h-14` **`PageHeader`** (aligned with the sidebar top bar) with clickable parent breadcrumbs, mode/status badges (`New`, `Editing`, `Unsaved`), primary operational actions, and a keyboard-accessible `•••` **`ActionMenu`** for entity-wide lifecycle/destructive actions (`Duplicate`, `Delete`).
   - **Server view**: lands on **Summary** (`PageHeader` with only `Edit` + `•••`; unconfigured-endpoints setup banner when neither `authorization_endpoint` nor `token_endpoint` is configured; 2-row read-only Overview card with full-width Issuer URL above even `Discovery | JWKS | TLS` columns; flat 7-endpoint table showing struck-through `Discovered:` URLs beneath overrides; symmetric **Discovery JSON** and **JWKS JSON** contextual bars with plain URL, `Last fetched` metadata, and `Fetch`/`Refresh` actions, plus **Cached Keys** summary in JWKS JSON and live `server:updated` sync; and child clients list). Unified **Create / Edit** mode (`ServerFormView`) shows **Server Identity & Connection** (derived `/.well-known/openid-configuration` preview, per-server `allowInsecureTls`) and **Endpoints (Discovery & Overrides)** (flat 7-endpoint table with live source badges, inline `Fetch Discovery` / `Re-fetch Discovery` preview via `servers:previewDiscovery`, stale-cache warnings in Edit mode, and `Create & Discover` alongside `Create Server` when discovery has not been previewed).
   - **Client view**: lands on **Summary** (configuration overview, secret reveal/clear with keychain status, experiments list) with 1-click **Edit** mode (`client_id`, secret input + explicit plaintext opt-in fallback if keyring unavailable, `tokenAuthMethod`, `redirect_uri`, default scopes).
3. **Experiment Summary (`Runs`) & Full-Page Create / Edit (`features/experiments`, `features/runs`, `features/inspector`)**:
   - **Summary (`Runs`) default mode**: `PageHeader` displays clickable `Server › Client` breadcrumbs, **`Edit`** button, primary **`Run ▾`** split button (`Run All (Browser)`, `Run & Copy URL (Incognito)`, `Run Step-by-Step`), and `•••` menu (`Duplicate Experiment`, `Delete Experiment`).
   - **Full-page Create / Edit mode (`ExperimentBuilderView`)**: unified with Server/Client creation (no `NewExperimentModal`); `New`/`Editing`/`Unsaved` badges, **`Cancel`**, **`Create Experiment`** / **`Save`**, and **`Create & Run`** / **`Save & Run`**. Ephemeral starter template cards (`Auth Code + PKCE`, `Auth Code + PKCE + UserInfo + Refresh`) render inline only when `steps.length === 0` (with a 1-click **`Clear all`** button to restore them), alongside ordered **collapsible Step Cards** (1-line summary when collapsed; expandable to edit config, `ValueSource`, and negative-testing overrides) and **`+ Add Step ▾`** (`AddStepDropdown`).
   - **3-Column Master-Detail `Runs` Debugger**:
     - **Col 1 — Run History (~210px)**: compact past runs list (status badge, relative timestamp, step count, delete), with **`Start First Run`** in the empty state.
     - **Col 2 — Step Execution Timeline (~300px)**: pinned debugger toolbar (**`Next Step`** / **`Run All`** when paused; **`Pause`** only while actively executing), compact live `waiting_callback` banner (with `Pause`, `Open Browser`, and `Copy URL`), lightweight `"Run Context / Latest Tokens"` item at top, ordered step cards (`template` / `ad-hoc` badges, status, duration, edit/remove for unexecuted `pending` steps), and a sticky-footer **`+ Add Ad-Hoc Step ▾`** dropdown opening a shared modal **`RunStepDialog`** (also used when editing `pending` steps).
     - **Col 3 — Selected Step Inspector (flex-1)**: step-level error banner positioned above the contextual tab bar (failed HTTP steps with no emitted tokens/claims default to **HTTP**), with tabs matched strictly to the clicked step:
       - `token_exchange` / `token_refresh`: **Tokens** (`ID` / `Access` / `Refresh`; Decoded Header & Payload prioritized above a collapsed-by-default OIDC claim validation checklist, plus live expiry countdown), **HTTP** (raw trace + Copy as cURL with default secret redaction), **Inputs & Outputs**
       - `authorize`: **Callback & Params** (`state` match, received `code`/query params, PKCE/state/nonce, Authorize URL), **Inputs & Outputs**
       - `userinfo`: **Claims Response** (`Table | JSON` toggle, defaulting to Table with standard identity claims sorted first), **HTTP**, **Inputs & Outputs**
       - `"Run Context / Latest Tokens"`: latest active tokens + full `RunContext` JSON

---

## 10. Monorepo Layout & Dependency Graph

```mermaid
flowchart TD
  Renderer["apps/desktop (renderer)"] -->|window.oidcApi| Main["apps/desktop (main + preload)"]
  Main --> Core["packages/oauth-core"]
  Main --> Callback["packages/callback-server"]
  Main --> Storage["packages/storage"]
  Renderer --> Shared["packages/shared"]
  Main --> Shared
  Core --> Shared
  Callback --> Shared
  Storage --> Shared
  Integration["tests/integration"] --> Core
  Integration --> Callback
  Integration --> Storage
  Integration --> MockIdP["tests/mock-oidc-server"]
```

```text
oidc-playground/
├── package.json
├── tsconfig.base.json
├── biome.json
├── vitest.config.ts
├── .github/
│   ├── workflows/ci.yml
│   ├── ISSUE_TEMPLATE/agent-task.yml
│   └── pull_request_template.md
├── docs/
│   ├── architecture.md
│   ├── workflow.md
│   ├── decisions/
│   └── agents/
├── packages/
│   ├── shared/
│   ├── oauth-core/
│   ├── callback-server/
│   └── storage/
├── apps/
│   └── desktop/
│       ├── electron.vite.config.ts
│       ├── electron-builder.yml
│       └── src/{main,preload,renderer}/
└── tests/
    ├── mock-oidc-server/
    └── integration/
```
