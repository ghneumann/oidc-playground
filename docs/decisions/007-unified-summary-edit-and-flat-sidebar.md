# ADR 007: Unified Summary/Edit Model, Shared `PageHeader`, Full-Page Experiment Creation & 2-Level Sidebar

- **Status**: Accepted
- **Date**: 2026-12-27
- **Amends**: [`005-experiment-and-run-ux.md`](./005-experiment-and-run-ux.md)

## Context

After Wave 4 and initial UI polish shipped, day-to-day testing highlighted three structural UX inconsistencies across the desktop shell:

1. **Inconsistent action placement across entity views**: `Save` appeared inside form sections or while inspecting Runs, `Delete` and `Duplicate` were buried inside the Experiment Builder tab, and read-only Discovery/JWKS viewers on the Server view were wrapped inside a `<form>`.
2. **One-off modal creation for Experiments**: `NewExperimentModal` diverged from the full-page Create/Edit flow used by Servers and Clients and forced a round-trip through an empty Runs view before editing steps.
3. **Deep 3-level sidebar & low-value collapsed rail**: Nesting `Server → Client → Experiment` added indentation pressure as workspaces grew, while collapsing the sidebar left only an expand button and an always-on keyring banner.

## Decision

Standardize navigation, headers, and entity lifecycles around five cohesive UI patterns while preserving ADR 005's 3-column Master-Detail Runs debugger and ADR 006's pause-only run lifecycle:

1. **Unified Summary vs. Edit Model across Server, Client, and Experiment**
   - Every entity lands on a focused read/operational **Summary** view:
     - **Server**: overview, endpoints, clients list, and read-only Discovery/JWKS JSON tabs outside `<form>`.
     - **Client**: configuration overview, secret reveal/clear with keychain status, and experiments list.
     - **Experiment**: the 3-column **Runs** timeline and contextual step inspector.
   - Each Summary view offers a 1-click **Edit** mode. Experiment Edit adds **`Save & Run`** (and **`Create & Run`** in create mode) to keep the tweak-and-test loop fast.

2. **Shared Pinned `PageHeader` & `ActionMenu` Across All Views**
   - Every top-level view (Server, Client, Experiment, JWT Scratchpad, Settings) renders a shared full-bleed `h-14` `PageHeader` aligned with the sidebar top bar.
   - Headers display clickable parent breadcrumbs (`Server › Client`), mode/status badges (`New`, `Editing`, `Unsaved`), primary operational actions, and a keyboard-accessible `•••` `ActionMenu` for entity-wide lifecycle/destructive actions (`Duplicate`, `Delete`).

3. **Full-Page Experiment Creation with Ephemeral Inline Templates**
   - Removed `NewExperimentModal` so creating a Server, Client, or Experiment follows one consistent full-page Create/Edit flow (`New` badge, `Cancel`, `Create Experiment`, `Create & Run`).
   - Starter template cards (`Auth Code + PKCE`, `Auth Code + PKCE + UserInfo + Refresh`) render inline inside `ExperimentBuilderView` only when `steps.length === 0` and disappear automatically once a template or step is added, with a 1-click `Clear all` button to bring them back.

4. **Active-Server Scoping (`ServerSelectorDialog`) & 2-Level Sidebar Tree**
   - Replaced the 3-level `Server → Client → Experiment` tree with a GCP-style searchable `ServerSelectorDialog` (opened from the full-width `h-14` top server switcher) and a flatter 2-level `Clients → Experiments` tree strictly scoped to the active server.
   - Added a pinned `Overview` link and an inline toggleable filter inside the `Clients` section.

5. **Useful Collapsed Sidebar Rail & Cleaner Chrome**
   - Replaced the single collapsed expand button with direct **Switch Server**, **Server Overview**, and a floating **Clients & Experiments** flyout popover (with search and `+ New Client`).
   - Pinned `JWT Scratchpad` and `Settings` to the bottom in both expanded and collapsed states.
   - Moved the collapse/expand toggle to a hover-revealed floating border pill and removed the always-on sidebar keyring banner (leaving keyring status in Settings and Client Secret's plaintext opt-in flow).

## Alternatives Considered

- **Keeping `NewExperimentModal` + `Builder | Runs (N)` segmented toggle (ADR 005 baseline)**: Rejected because it maintained inconsistent create, edit, and destructive-action patterns across Server, Client, and Experiment views.
- **Keeping the 3-level workspace tree**: Rejected due to unnecessary visual depth and horizontal cramping as clients and experiments grow.

## Consequences

- Uniform visual hierarchy, aligned `h-14` headers, and predictable action placement across all 5 top-level views.
- Preserves ADR 005's 3-column Master-Detail Runs debugger and collapsible Step Cards, plus ADR 006's pause-only run lifecycle.
- Known out-of-scope follow-ups deferred to dedicated tasks:
  - **Unsaved-changes navigation guard**: Switching sidebar items while in Edit mode currently discards unsaved draft changes without a confirmation prompt.
  - **Discovery / JWKS UX & template scaling**: Clarifying when Discovery/JWKS fetches are required vs. cached, and introducing a searchable template picker dialog if the starter template catalog grows beyond a few presets.
