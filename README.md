# OIDC Playground

A lightweight desktop **OAuth 2.0 / OpenID Connect (OIDC) client playground** built with Electron and TypeScript end-to-end. Test Authorization Code + PKCE, token exchange, UserInfo, refresh tokens, negative/failure cases, and JWT/JWKS verification against any local or remote IdP.

## Core Concepts

- **Servers** — Issuer URLs with one-click OIDC Discovery (`/.well-known/openid-configuration`), manual endpoint overrides, cached JWKS inspection, and per-server TLS settings.
- **Clients** — Client configurations (`client_id`, `tokenAuthMethod`, `redirect_uri`, default scopes) with secrets isolated in the OS keychain via Electron `safeStorage` (or explicit opt-in local storage when no keyring is available).
- **Experiments** — Reusable, composable pipelines of independent typed **Steps** (`authorize`, `token_exchange`, `userinfo`, `token_refresh`), supporting both auto-wired chaining and literal/omitted overrides for negative testing.
- **Runs** — Immutable snapshots of executed Experiment steps with complete `RunContext` and raw HTTP traces, plus the ability to run **automatically** or **step-by-step** and append **ad-hoc steps** to any Run without mutating its Experiment.
- **Token & HTTP Inspector** — Decoded JWT header/payload with live expiry countdowns, JWKS signature verification, OIDC claim validation (`iss`, `aud`/`azp`, `exp`/`nbf`, `nonce`, `at_hash`), raw HTTP trace viewer with Copy as cURL, and a standalone JWT Scratchpad.

## Architecture & Repository Layout

```text
oidc-playground/
├── .github/                  # Issue & PR templates (and CI workflow added in Wave 0)
├── docs/
│   ├── architecture.md       # Authoritative technical specification
│   ├── workflow.md           # Reusable agent-driven development playbook
│   ├── decisions/            # Architecture Decision Records (ADRs)
│   └── agents/               # Reusable agent role definitions
├── packages/                 # Pure, Electron-free & React-free core packages
│   ├── shared/               # Zod schemas, DTOs, interfaces, IPC contract
│   ├── oauth-core/           # Discovery, PKCE, StepRegistry, HTTP tracer, JWT/JWKS
│   ├── callback-server/      # Dual-stack loopback HTTP callback listener
│   └── storage/              # Atomic JSON workspace files & SecretStore vault
├── apps/
│   └── desktop/              # Electron main/preload + React renderer (electron-vite)
└── tests/
    ├── mock-oidc-server/     # Local RS256 OIDC mock IdP (`npm run mock-idp`)
    └── integration/          # End-to-end tests across core packages
```

## Documentation

- [`AGENTS.md`](./AGENTS.md) — Repo-wide guardrails, module boundary rules, and PR conventions for agents and contributors.
- [`docs/architecture.md`](./docs/architecture.md) — Complete system design, domain model, storage layout, IPC contract, and UI spec.
- [`docs/workflow.md`](./docs/workflow.md) — Reusable Issue → Branch → Draft PR → CI → Reviewer Agent → Human Merge workflow.
- [`docs/decisions/`](./docs/decisions/) — Accepted Architecture Decision Records (ADRs).
- [`docs/agents/`](./docs/agents/) — Role prompts for Orchestrator, Implementer, and Reviewer agents.

## Status

This repository is currently at its **specification & agent-harness baseline**. Implementation proceeds wave-by-wave via GitHub Issues `#1`–`#10` and Pull Requests.
