# Agent-Driven Development Workflow

This document defines the reusable **Issue → Branch → Draft PR → CI → Reviewer Agent → Human Merge** workflow used in this repository. It is intentionally modular so you can copy `.github/`, `AGENTS.md`, `docs/workflow.md`, and `docs/agents/` into future projects.

---

## 1. End-to-End PR Lifecycle

```mermaid
flowchart LR
  Issue["GitHub Issue<br/>(Ticket = Prompt)"] --> Branch["Implementer Agent<br/>feat/<N>-<slug>"]
  Branch --> DraftPR["Draft PR<br/>(Closes #N)"]
  DraftPR --> CI["GitHub Actions<br/>required check: ci"]
  CI -->|Green| Review["Reviewer Agent<br/>(Fresh read-only context)"]
  Review -->|"❌ CHANGES REQUESTED"| Branch
  Review -->|"✅ PASS"| Ready["gh pr ready"]
  Ready --> Merge["Human Review &<br/>Squash Merge to main"]
```

### Solo-Repo GitHub Review Rule
Because `gh` authenticates as the repository owner (`ghneumann`), GitHub forbids submitting `--approve` or `--request-changes` on a PR authored by the same account.
Our workflow works cleanly with this constraint:
- Branch protection on `main` enforces **Pull Request required**, **`ci` status check required**, **linear history**, and **`required_approving_review_count: 0`**.
- The Reviewer Agent submits its review via `gh pr review --comment` with an unambiguous header banner:
  - `✅ AGENT REVIEW: PASS`
  - `❌ AGENT REVIEW: CHANGES REQUESTED`
- Only when **`ci` is green AND the Reviewer verdict is `PASS`** is the PR flipped from Draft to Ready (`gh pr ready`) for human review and squash-merge.

---

## 2. Wave Execution Model

Work is organized into dependency waves so independent agents can work in parallel with zero file collisions:

| Wave | Scope | Parallelism |
| :--- | :--- | :--- |
| **Wave 0** (`wave:0-foundation`) | Monorepo scaffold, Biome, Vitest, CI workflow, `@oidc-playground/shared` contracts | Sequential (human merges first) |
| **Wave 1** (`wave:1-core`) | `oauth-core`, `callback-server`, `storage`, `mock-oidc-server` | Up to 4 agents in parallel |
| **Wave 2** (`wave:2-wiring`) | E2E integration tests, Electron `main` + `preload` (`FlowRunner` + IPC) | Up to 2 agents in parallel |
| **Wave 3** (`wave:3-ui`) | Desktop UI shell, Experiment/Run builder, Token/HTTP Inspector | Staged (`#8`, then `#9` & `#10` in parallel) |
| **Wave 4** (`wave:4-ux-redesign`) | Cohesive Experiment & Run UX redesign (ADR 005) | Single cohesive PR |

### When to Split in Parallel vs. Keep in One Cohesive PR

Conway's Law applies to AI agents just as much as human teams:
- **Split in parallel** along **hard data, API, or package boundaries** (e.g., Wave 1 core packages, Wave 2 wiring vs. E2E tests, independent screens with frozen contracts). Agents work blind to each other and still compose cleanly.
- **Keep in one cohesive PR** when the task is a **tightly-coupled visual or interaction redesign across shared state** (e.g., Wave 4's modal → header → collapsible Builder → 3-column Runs + Step Inspector flow). Giving one Implementer the full UX flow keeps visual rhythm, header alignment, transitions, and cross-panel callbacks unified instead of producing redundant chrome or artificial prop workarounds.

---

## 3. Two Working Gears & Mid-Task Context Capture

Agent-driven development works best with **two complementary gears** rather than one rigid process:

| Gear | Best For | Loop |
| :--- | :--- | :--- |
| **Gear 1: Delegated Ticket / PR Factory** | Well-specified backend modules, parallel packages, test suites, cross-layer domain changes | `Issue → Isolated Subagent → Draft PR → CI → Fresh Reviewer → Merge` |
| **Gear 2: Interactive Local Pairing** | UI/UX polish, visual feel, and taste-driven tweaks guided by live HMR feedback | `Local branch + dev server → Fast direct edits → Test live → Checks + PR → CI → Fresh Reviewer → Merge` |

### Stopping Triggers for Interactive Pairing
Interactive pairing has no ticket boundary unless you set one. Stop and cut a PR as soon as either holds:
- You finish your opening **3–6 item mini-list** (or reach ~5–10 cohesive commits with tests green).
- You uncover a **cross-layer or domain change** (e.g., changing shared schemas, state machines, or storage formats).

Multiple small polish PRs (`feat/ui-polish`, `feat/ui-polish-2`) are far healthier than one sprawling branch.

### Mid-Task Discoveries: Capture → Park → Promote

When a larger or cross-layer idea emerges mid-pairing, keep the pairing branch focused:

```mermaid
flowchart LR
  Pair["Gear 2: Interactive Pairing<br/>(feat/ui-polish)"] -->|"Checkpoint"| PR["Ship Clean PR<br/>(CI + Fresh Reviewer)"]
  Pair -->|"Cross-layer discovery"| Issue["Same Agent Captures Context<br/>→ GitHub Issue (no code)"]
  Issue --> Gear1["Gear 1: Orchestrator + Implementer<br/>(Spec/Edge cases → Branch → CI → Reviewer)"]
```

1. **Capture**: While context is fresh, ask the pairing agent to file a structured GitHub Issue (motivation, desired UX, affected layers/files, edge cases, acceptance criteria) — **without editing code** on the current branch.
2. **Park**: Finish and ship the current polish PR cleanly so nothing is lost when you close the session.
3. **Promote**: Route the new Issue through **Gear 1** so cross-layer edge cases, tests, and review are handled rigorously.

### Fresh-Context Review & Requesting PR Adjustments
- **Independent Reviewer**: Even for Gear 2 pairing PRs, run the Reviewer from a **fresh read-only context** separate from the session that wrote the code to avoid self-review bias.
- **Two ways to request adjustments on an open PR**:
  1. **Comment directly on GitHub** (inline review threads or PR comments) — best for line-specific code feedback.
  2. **Describe tweaks in chat** — the Orchestrator logs them as a PR comment first (`gh pr comment <PR>`) so GitHub keeps a complete audit trail, then dispatches a follow-up commit, waits for `ci`, and runs a fresh re-review.

---

## 4. GitHub Labels

- **Waves**: `wave:0-foundation`, `wave:1-core`, `wave:2-wiring`, `wave:3-ui`, `wave:4-ux-redesign`
- **Status**: `status:ready`, `status:in-progress`, `status:in-review`, `status:blocked`
- **Areas**: `area:infra`, `area:shared`, `area:oauth-core`, `area:callback-server`, `area:storage`, `area:desktop`, `area:ui`, `area:tests`

When a PR merges and unblocks downstream Issues, the Orchestrator updates their labels from `status:blocked` to `status:ready`.

---

## 5. Roles

Detailed role specifications live in [`docs/agents/`](./agents/):
- [`orchestrator.md`](./agents/orchestrator.md) — Maintains specs/ADRs, creates/unblocks Issues, dispatches subagents with strict scopes, enforces the CI + Reviewer gate before handing PRs to the human.
- [`implementer.md`](./agents/implementer.md) — Implements one Issue on an isolated branch, runs local checks, opens a Draft PR, and iterates on CI/review feedback.
- [`reviewer.md`](./agents/reviewer.md) — Fresh-context read-only audit of `gh pr diff` and CI results against `AGENTS.md`, `docs/architecture.md`, ADRs, security invariants, and tests.

---

## 6. Reusing This Harness in Future Projects

Copy these files into a new repo and customize the project-specific sections:
1. `AGENTS.md` (replace module table & invariants)
2. `docs/workflow.md` (adjust wave labels if desired)
3. `docs/agents/*.md`
4. `.github/ISSUE_TEMPLATE/agent-task.yml`
5. `.github/pull_request_template.md`
6. `.github/workflows/ci.yml` (added in Wave 0)
