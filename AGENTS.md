# AGENTS.md

Mandatory guardrails for all AI agents and human contributors working in this repository. Read this file **before** planning, editing, or reviewing any code.

## 1. Authoritative Sources

Before making any change, read:
1. [`docs/architecture.md`](./docs/architecture.md) — Complete domain model, storage format, step pipeline, IPC contract, and UI specification.
2. Relevant ADRs in [`docs/decisions/`](./docs/decisions/).
3. Your assigned GitHub Issue (which defines owned paths, forbidden paths, acceptance criteria, and verification commands).

**Do not contradict an accepted ADR** without explicit human approval recorded in a new/updated ADR.

## 2. Strict Module Dependency Rules

Keep the dependency graph strictly acyclic:

| Package / Layer | Allowed Dependencies | Forbidden Imports |
| :--- | :--- | :--- |
| `packages/shared` | `zod` only (runtime) | Node built-ins, Electron, React, any sibling package |
| `packages/oauth-core` | `@oidc-playground/shared`, `jose`, Node built-ins (`node:crypto`, `node:http`, `node:https`) | Electron, React, `@oidc-playground/storage`, `@oidc-playground/callback-server` |
| `packages/callback-server` | `@oidc-playground/shared`, Node built-ins (`node:http`, `node:net`) | Electron, React, `@oidc-playground/oauth-core`, `@oidc-playground/storage` |
| `packages/storage` | `@oidc-playground/shared`, Node built-ins (`node:fs/promises`, `node:path`, `node:crypto`) | Electron (`safeStorage` MUST be injected via `SecretStore`), React, `@oidc-playground/oauth-core` |
| `apps/desktop/src/main` | `@oidc-playground/shared`, `oauth-core`, `callback-server`, `storage`, `electron`, Node built-ins | React renderer modules |
| `apps/desktop/src/preload` | `@oidc-playground/shared`, `electron` (`contextBridge`, `ipcRenderer`) | Node fs/http/crypto, sibling core packages |
| `apps/desktop/src/renderer` | `@oidc-playground/shared`, React, Tailwind, UI libraries | Node built-ins, Electron, `oauth-core`, `callback-server`, `storage` (MUST call `window.oidcApi` via `lib/api.ts`) |

## 3. Security & Protocol Invariants

- **Per-request TLS only**: Never mutate `process.env.NODE_TLS_REJECT_UNAUTHORIZED`. Pass `rejectUnauthorized: !server.allowInsecureTls` per request inside `http-tracer`.
- **Secret isolation**: Never return raw `client_secret` in `clients:list` or `clients:get` DTOs. Expose `hasClientSecret: boolean` and `clientSecretStorage: 'keychain' | 'plain' | 'none'`. Only return the raw secret via the explicit `clients:revealSecret` IPC call.
- **Electron hardening**: Every `BrowserWindow` MUST set `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true`, with a strict Content-Security-Policy in `index.html`.
- **No secret leakage in logs/exports**: Never log `client_secret`, raw tokens, or `GH_TOKEN` in CI or test logs. Workspace export omits `client_secret` by default (redacted marker).
- **Loopback safety**: `callback-server` MUST validate that `redirect_uri` uses `http:` and a loopback host (`127.0.0.1`, `localhost`, or `[::1]`).
- **Atomic writes**: All JSON workspace writes in `packages/storage` MUST write to a temporary file and atomically `rename` into place.

## 4. Standard Commands

*(Available once Wave 0 / Issue `#1` is merged.)*

```bash
npm run check      # Biome lint + format check
npm run typecheck  # TypeScript tsc --noEmit across all workspaces
npm test           # Vitest unit & integration test suites
npm run build      # Full workspace + Electron production build
npm run dev        # Launch Electron + Vite HMR
npm run mock-idp   # Start local RS256 mock OIDC server on http://127.0.0.1:4900
```

## 5. Git, Branching & PR Rules

- **Never push directly to `main`.** Branch protection enforces PRs and the `ci` check.
- Create one branch per Issue: `feat/<issue>-<slug>`, `fix/<issue>-<slug>`, or `chore/<issue>-<slug>`.
- **Stay strictly inside your Issue's Owned Paths.** Do not touch Forbidden Paths or make drive-by refactors.
- Open a **Draft PR** using [`.github/pull_request_template.md`](./.github/pull_request_template.md) and link `Closes #<issue>`.
- Wait for GitHub Actions `ci` to pass and for the Reviewer Agent to post `✅ AGENT REVIEW: PASS` via `gh pr review --comment`.
- Only after both pass, mark the PR Ready (`gh pr ready`).
- **Agents NEVER merge PRs.** Human maintainers review and squash-merge to `main`.
