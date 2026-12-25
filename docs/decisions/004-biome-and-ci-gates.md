# ADR 004: Biome, Strict CI Gates & Branch Protection

- **Status**: Accepted
- **Date**: 2026-12-25

## Context

This project uses an agent-driven PR workflow with parallel Implementer and Reviewer agents. Tooling must be fast, deterministic, low-config, and strict enough to catch formatting, lint, type, test, and build regressions automatically before human review.

## Decision

- Use **Biome** (`biome.json`) instead of ESLint + Prettier for combined linting and formatting in a single sub-second tool.
- Require a single GitHub Actions check named **`ci`** on every Pull Request, running:
  1. `npm ci`
  2. `npm run check` (Biome)
  3. `npm run typecheck` (`tsc --noEmit` across all workspaces)
  4. `npm test` (Vitest)
  5. `npm run build`
- Host the repository publicly on GitHub to enable full **branch protection on `main`**:
  - Pull Request required (no direct pushes to `main`)
  - Required status check: `ci` (strict up-to-date branch)
  - Linear history (squash merge only) + auto-delete head branches
  - `required_approving_review_count: 0` so solo-repo automated reviews work without GitHub's self-approval deadlock; quality gating is enforced by the Reviewer Agent verdict (`✅ AGENT REVIEW: PASS`) + green `ci` before marking Draft PRs Ready for human merge.

## Consequences

- Faster local agent edit/fix loops and CI runs.
- Simple, single-file lint/format configuration with minimal agent churn.
- Slight tradeoff: fewer specialized third-party lint plugins than ESLint, compensated by strict TypeScript checks and explicit module boundary review in `AGENTS.md` / Reviewer Agent.
