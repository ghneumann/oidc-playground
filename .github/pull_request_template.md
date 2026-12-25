## Linked Issue

Closes #

## Summary

<!-- What changed and why (2–4 concise bullets). -->

## Owned Paths / Packages Touched

<!-- Confirm every modified file is within the linked Issue's Owned Paths. -->

-

## Verification

<!-- Paste exact commands run and pass/fail summary. -->

- [ ] `npm run check`
- [ ] `npm run typecheck`
- [ ] `npm test`
- [ ] `npm run build`

## Architecture & Security Checklist

- [ ] Respects module dependency boundaries in `AGENTS.md`
- [ ] Consistent with `docs/architecture.md` and accepted ADRs in `docs/decisions/`
- [ ] No global `NODE_TLS_REJECT_UNAUTHORIZED` mutation
- [ ] No raw `client_secret` exposed in DTOs, logs, or default exports
- [ ] Tests cover happy paths, edge cases, and negative/error paths

## Follow-ups / Risks

<!-- Note any out-of-scope discoveries for the Orchestrator (or "None"). -->
