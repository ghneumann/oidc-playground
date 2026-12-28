# ADR 008: Explicit OIDC Discovery, Unified Endpoint Overrides & Auto-Managed JWKS

- **Status**: Accepted
- **Date**: 2026-12-27
- **Amends**: [`007-unified-summary-edit-and-flat-sidebar.md`](./007-unified-summary-edit-and-flat-sidebar.md)

## Context

After ADR 007 unified the Summary/Edit model and pinned `PageHeader`, live usage surfaced three gaps in the Server configuration experience (tracked across Issues `#31` and `#32`):

1. **Unclear Discovery vs. Overrides setup on New Server**: Creating a Server hid the Endpoint Overrides table until after saving, and offered no way to preview OIDC Discovery against the draft `issuerUrl` and `allowInsecureTls` before persisting.
2. **Equal-prominence header buttons obscured how JWKS works**: Putting `Fetch Discovery` and `Fetch JWKS` side by side in the Summary `PageHeader` (and later duplicating a refresh button inside the Overview card) made JWKS look like a mandatory manual setup step rather than an auto-managed cache refreshed during JWT inspection.
3. **Implicit auto-discovery, stale caches & missing live sync**: `inspector:inspectJwt` fell back to an implicit `fetchDiscovery` call when `jwks_uri` was missing, changing `issuerUrl` or effective `jwks_uri` could leave stale cached metadata in storage, and auto-fetched JWKS never pushed live updates back to the renderer's `Server` state.

## Decision

Keep OIDC Discovery **100% explicit**, treat JWKS as **auto-managed whenever an effective `jwks_uri` exists**, and simplify the Server Create/Edit/Summary views accordingly:

1. **Explicit-Only OIDC Discovery & Stateless Preview (`servers:previewDiscovery`)**
   - Removed the implicit `fetchDiscovery(...)` fallback from `inspector:inspectJwt`. When `jwks_uri` is missing, signature verification returns an actionable `skipped` check explaining to fetch OIDC Discovery or configure a `jwks_uri` override.
   - Added stateless `servers:previewDiscovery` (`{ issuerUrl, allowInsecureTls }`) returning `{ discoveryUrl, document, fetchedAt }` without mutating storage, applying `allowInsecureTls` strictly per request.
   - Extended `servers:create` with optional `discoveryJson` and `discoveryFetchedAt` so a previewed discovery document can be saved atomically when creating a Server.

2. **Automatic Stale-Cache Invalidation (`FileServerRepository.update`)**
   - Changing `issuerUrl` clears cached `discoveryJson` and `discoveryFetchedAt` unless replacement discovery metadata is supplied in the same patch.
   - Comparing previous vs. next effective `jwks_uri` (via `resolveEffectiveEndpoints`): whenever the effective `jwks_uri` changes and `jwksJson` is omitted from the patch, cached `jwksJson` and `jwksFetchedAt` are cleared automatically. Changing `issuerUrl` while an explicit `endpointsOverride.jwks_uri` preserves the same effective `jwks_uri` keeps the cached JWKS intact.

3. **Auto-Managed JWKS & Live `server:updated` Sync**
   - JWT inspection continues to auto-fetch JWKS when missing and retry once on unknown `kid` (key rotation) whenever an effective `jwks_uri` is configured.
   - Added the `server:updated` IPC push event (`{ server }`) broadcast whenever `inspector:inspectJwt` persists newly fetched or refreshed JWKS.
   - `App.tsx` updates matching Server state immediately via `applyServerUpdatedEvent`, while `shouldResetServerDraft` protects unsaved Edit drafts from resetting on background same-server updates.

4. **Unified Create & Edit Server Form (`ServerFormView`)**
   - Both Create and Edit render **Server Identity & Connection** (Display Name, Issuer URL with derived `/.well-known/openid-configuration` preview, per-server `allowInsecureTls`) and **Endpoints (Discovery & Overrides)**.
   - Uses a single flat table of all 7 endpoints with live source badges (`Discovered` / `Overridden` / `Missing`), inline `Fetch Discovery` / `Re-fetch Discovery` preview, clear `×` override buttons, and concise override-precedence guidance (overrides take precedence over discovery and survive re-discovery; blank falls back to discovered).
   - In Create mode, displays **`Create & Discover`** alongside **`Create Server`** when discovery has not been previewed in the draft (creating the server and running `api.discoverServer`; if post-create discovery fails, the created server is kept and the error is shown on Summary). When discovery has already been previewed, **`Create Server`** saves the previewed document atomically.
   - In Edit mode, diverging `issuerUrl` from cached discovery (or from a previewed discovery URL) displays an inline stale-cache warning prompting to re-fetch discovery or save to clear the stale cache.

5. **Cleaner, Contextual Server Summary (`ServerSummaryView`)**
   - Summary `PageHeader` contains only **`Edit`** and the **`•••` `ActionMenu`** (no top-header `Fetch Discovery` or `Fetch JWKS` buttons).
   - An **Endpoints not configured yet** setup banner appears when neither `authorization_endpoint` nor `token_endpoint` is configured, offering direct **`Fetch Discovery`** and **`Configure Manually`** actions.
   - The **Overview** card uses a 2-row read-only layout — full-width **Issuer URL** on top and an even 3-column **Discovery | JWKS | TLS** strip below — with no inline refresh buttons.
   - The **Endpoints** tab renders the same flat 7-endpoint table and subtly displays the struck-through `Discovered:` URL beneath overridden effective values when a discovered value exists underneath.
   - The **Discovery JSON** and **JWKS JSON** tabs share a symmetric compact header bar (plain mono URL on line 1, `Last fetched` metadata on line 2, contextual `Fetch` / `Refresh` button on the right). **JWKS JSON** notes auto-management on JWT check & key rotation, renders a compact **Cached Keys** summary table (`kid`, `kty`, `alg`, `use`), and disables `Fetch JWKS` with an amber hint when `jwks_uri` is missing.

## Alternatives Considered

- **Implicit auto-discovery inside JWT inspection**: Rejected because hidden network calls contradict explicit server setup, obscure why endpoints exist, and risk hitting unexpected URLs when `issuerUrl` is edited.
- **Splitting endpoints into Core vs. Additional tables with per-endpoint role labels**: Rejected in favor of a single flat 7-endpoint table for calmer scanning and parity across Create, Edit, and Summary.
- **Keeping `Fetch Discovery` / `Fetch JWKS` in the Summary `PageHeader` or Overview card**: Rejected because duplicated controls cluttered Summary and misrepresented JWKS as a required manual step.
- **Boxing `Effective jwks_uri` with a separate label, badge, copy button, and `Last fetched` column inside the JWKS tab**: Rejected because it duplicated information already in the Endpoints tab and created visual mismatch with the Discovery JSON tab bar.

## Consequences

- Explicit, predictable network behavior: OIDC Discovery only runs on user action, while JWKS stays fresh automatically and reflects live in the UI via `server:updated`.
- Consistent Create/Edit/Summary mental model with symmetric Discovery/JWKS tabs and cleaner visual hierarchy.
- Stale discovery/JWKS caches can no longer silently linger after changing `issuerUrl` or effective `jwks_uri`.
