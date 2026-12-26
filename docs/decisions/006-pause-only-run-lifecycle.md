# ADR 006: Pause-Only Run Lifecycle (Removing `cancelled`)

- **Status**: Accepted
- **Date**: 2026-12-26
- **Amends**: [`002-step-pipeline-and-adhoc-runs.md`](./002-step-pipeline-and-adhoc-runs.md)

## Context

Interrupting an active Run (`running` or `waiting_callback`) previously wrote `'cancelled'` to both the active `RunStep` and the parent `Run`, causing three UX and state-machine issues:

1. **Un-retryable steps**: Stopping a `waiting_callback` `authorize` step (e.g., to tweak scopes/PKCE or after closing the browser tab) or aborting a hanging HTTP step permanently locked that step as `cancelled`, preventing editing or re-running.
2. **Ghost `pending` steps & resurrection**: Downstream steps remained `pending` while `run.status === 'cancelled'` hid execution controls. Appending an ad-hoc step then flipped `cancelled → paused`, resurrecting those leftover `pending` steps while leaving the cancelled step permanently dead.
3. **No clear user value for `cancelled`**: Runs in OIDC Playground are interactive debugging sessions backed by `RunContext`. If a user no longer wants a Run, they can leave it `paused` or delete it from History.

## Decision

Replace the `cancelled` / `Stop` / `Cancel` model with a **pause-only** lifecycle across shared schemas, `FlowRunner`, IPC, and UI:

1. **Remove `'cancelled'` completely**:
   - `RunStatus`: `'pending' | 'running' | 'waiting_callback' | 'paused' | 'completed' | 'failed'`
   - `RunStepStatus`: `'pending' | 'running' | 'waiting_callback' | 'succeeded' | 'failed' | 'skipped'`
2. **Replace `runs:cancel` / `Stop` / `Cancel` with `runs:pause` / `Pause`**:
   - **Pausing during `waiting_callback`**: Tears down the active loopback callback server immediately (releasing the port), reverts the unfinished `authorize` step cleanly back to `'pending'` (`startedAt: null`, `completedAt: null`, `inputsResolved: null`, `outputs: null`, `errorMessage: null`, `traceIds: []`), and transitions the Run to `'paused'` (`completedAt: null`).
   - **Pausing during an HTTP step (`running`)**: Aborts the in-flight HTTP request via `AbortController`, reverts the unfinished step cleanly back to `'pending'` with cleared execution fields, and transitions the Run to `'paused'` (`completedAt: null`).
   - **Downstream steps & recovery**: All downstream `'pending'` steps remain untouched. The user can immediately **Edit**, **Retry** (`Next Step` / `Run All`), **Remove**, append ad-hoc steps, or **Delete** the Run from History.
   - **Internal teardown**: Deleting a Server, Client, Experiment, or Run (or quitting the app) continues to abort active HTTP requests and close callback listeners cleanly without persisting a `'cancelled'` status.

## Migration & Compatibility

**Explicit clean-cut decision (no backward-compatibility shim):**
Because the application is still in pre-release local development, neither `packages/shared` nor `packages/storage` will carry a legacy `'cancelled'` → `'paused'` migration shim. Developers with existing local workspace files will manually delete any legacy `'cancelled'` runs before running the updated build.

## Consequences

- Simpler, strictly reversible state machine with zero ghost-step resurrection bugs.
- Immediate edit-and-retry workflow when interrupting an `authorize` or hanging HTTP step.
- Strict Zod schemas without legacy migration clutter.
