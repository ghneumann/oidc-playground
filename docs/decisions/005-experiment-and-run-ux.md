# ADR 005: Sequential Experiment & Run UX (Option A — 3-Column Master-Detail)

- **Status**: Accepted
- **Date**: 2026-12-25
- **Amended by**: [`007-unified-summary-edit-and-flat-sidebar.md`](./007-unified-summary-edit-and-flat-sidebar.md) (replaces `NewExperimentModal` with full-page creation + ephemeral inline templates, replaces the `Builder | Runs (N)` toggle with unified Summary/Edit + shared `PageHeader`/`ActionMenu`, and flattens the sidebar to a 2-level active-server tree with `ServerSelectorDialog`).

## Context

Wave 3 delivered complete, working Experiment authoring, Run execution, and Token/HTTP inspection features. However, stacking **starter templates**, **step pipeline editing**, **execution controls**, **save controls**, **run history**, and a **permanent run-level inspector** onto a single Experiment screen created visual clutter and mixed three distinct user modes:

1. **Creation** — choosing a starter template for a new Experiment
2. **Authoring** — configuring the ordered step pipeline
3. **Execution / Debugging** — stepping through a Run and inspecting individual step outputs, tokens, and HTTP traces

## Decision

Adopt a **sequential, mode-separated desktop UX (Option A: 3-Column Master-Detail for Runs)**:

1. **One-Time Creation Modal (`NewExperimentModal`)**
   - Clicking **`+ New Experiment`** in the sidebar opens an accessible modal (`name` + 3 starter template cards: *Auth Code + PKCE*, *Full OIDC + Refresh*, *Blank*).
   - Once created, starter templates disappear completely from the Experiment page.

2. **Minimal Fixed Experiment Header (`Builder | Runs (N)` + `Run ▾`)**
   - Displays Experiment name, a segmented **`Builder | Runs (N)`** mode switch, and a primary **`Run ▾`** split button (`Run All (Browser)`, `Run & Copy URL (Incognito)`, `Run Step-by-Step`).
   - Triggering a Run auto-saves any dirty Builder edits and transitions straight into **`Runs`** focused on the newly-started live Run.

3. **Calm Full-Width `Builder` Mode**
   - Dedicated exclusively to authoring the step pipeline (no Runs, no Inspector, no starter templates).
   - Steps render as **collapsible Step Cards** displaying a concise 1-line summary when collapsed (e.g., `1. Authorize · PKCE S256 · openid profile`), expanding on click to edit config, `ValueSource`, and negative-testing overrides.
   - Clean Save/Discard dirty-state controls, **Duplicate** (wired via `onExperimentCreated` so the sidebar updates and selects immediately), and **Delete**.

4. **Dedicated `Runs` Mode (3-Column Master-Detail)**
   - **Column 1 — Run History (~210px)**: compact past runs list (status badge, relative timestamp, step count, delete) plus **`+ Run Again`**.
   - **Column 2 — Step Execution Timeline (~300px)**: selected Run status and controls (`Run Next Step`, `Continue Remaining`, `Cancel`, prominent live `waiting_callback` banner), a lightweight `"Run Context / Latest Tokens"` item at the top, ordered step cards (`template` / `ad-hoc` badges, status, duration), and **`+ Add Ad-Hoc Step`** + inline edit/remove for unexecuted `pending` steps.
   - **Column 3 — Selected Step Inspector (flex-1)**: contextual tabs matched strictly to the clicked item:
     - `token_exchange` / `token_refresh` → **Tokens** (`ID` / `Access` / `Refresh` + JWKS/OIDC checklist + live expiry countdown), **HTTP** (raw trace + Copy as cURL with default secret redaction), **Inputs & Outputs**
     - `authorize` → **Callback & Params** (`state` match badge, received `code`/query params, PKCE/state/nonce, Authorize URL), **Inputs & Outputs**
     - `userinfo` → **Claims Response** (formatted JSON), **HTTP**, **Inputs & Outputs**
     - `"Run Context / Latest Tokens"` → latest active token set + full `RunContext` JSON

5. **Collapsible Workspace Sidebar**
   - Explicit collapse/expand toggle (persisted in `localStorage`) reclaiming ~260px on demand while debugging Runs.

## Alternatives Considered

- **Single crowded 3-pane Experiment screen (Wave 3 baseline)**: Rejected due to cognitive overload across Creation, Authoring, and Execution modes.
- **2-column inline expandable step accordions (Option B)**: Very linear and good on narrow viewports (potential future responsive fallback), but tighter for side-by-side JWT payloads and OIDC claim validation tables on desktop monitors.

## Consequences

- Clear sequential workflow: Create (Modal) → Author (`Builder`) → Run & Debug (`Runs` 3-column Master-Detail).
- No permanent Run-level inspector competing for space; inspection follows the selected step (with `"Run Context / Latest Tokens"` always one click away).
- Wave 4 is executed as a **single cohesive UI PR** so spacing, header heights, border rhythm, and cross-panel transitions stay unified across `App.tsx`, `features/workspace`, `features/experiments`, `features/runs`, and `features/inspector`.
