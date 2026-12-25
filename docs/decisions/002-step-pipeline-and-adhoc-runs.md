# ADR 002: Composable Step-Pipeline Experiments & Ad-Hoc Run Steps

- **Status**: Accepted
- **Date**: 2026-12-25

## Context

Hardcoding monolithic OAuth flows (e.g., a single "Auth Code + PKCE" record) makes it awkward to:
1. Mix and match steps (e.g., `authorize` → `token_exchange` → `userinfo` → `token_refresh`).
2. Test failure and negative scenarios (e.g., invalid `code`, replayed `code`, omitted/wrong `code_verifier`, reused rotated `refresh_token`).
3. Step through a flow manually, inspect tokens/traces mid-flight, or append follow-up actions (like another refresh or future `introspect`/`revoke`/`end_session`) to an already-executed Run without mutating the saved Experiment template.

## Decision

- Model every **Experiment** as an ordered list of independent, typed **`ExperimentStep`** items (`authorize`, `token_exchange`, `userinfo`, `token_refresh` in v1).
- Use **`ValueSource`** (`from_context` with optional `fromStepId` | `literal` | `omit`) for dynamic step inputs so both automatic chaining and negative testing use the exact same mechanism.
- Implement step execution via a pluggable **`StepRegistry`** of `StepHandler<TConfig>` handlers in `packages/oauth-core`.
- Snapshot `ExperimentStep[]` into immutable `RunStep[]` when a `Run` starts, rewriting all `fromStepId` references from `experimentStepId` → `runStepId` at snapshot time.
- Support both **`auto`** and **`step_by_step`** execution modes on the same runner state machine, persisting `RunContext` after every step so historical Runs can be re-hydrated after app restart.
- Include `experimentStepId: string | null` and `origin: 'template' | 'ad_hoc'` on `RunStep` so users can append, edit, and remove unexecuted `pending` ad-hoc steps on any Run (including `completed` or `failed` Runs) without affecting the parent Experiment.

## Consequences

- Adding future step types (`introspect`, `revoke`, `end_session`, `client_credentials`, `custom_http`, `assert`) requires only a schema, a `StepHandler`, and a UI step card — no storage migration or runner rewrite.
- Happy-path runs remain effortless via starter templates and default `from_context` wiring.
- Slightly richer UI surface for the Step Builder and `ValueSource` mode toggles, mitigated by clean defaults and progressive disclosure for overrides.
