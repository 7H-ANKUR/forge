# FORGE Phase 5 — Persistent Project Memory Implementation Report

**Status**: **PASS (Windows x64 local verification)** — All Phase 5.1–5.4 implementation requirements and Gate G2 tests pass locally (`21/21` tests across `5` suites, `tsc -b`, `oxlint`, `check-workspace-constraints`, `git diff --check`). Cross-platform Linux CI verification remains pending push.
**Branch**: `main` (no commit or push performed; Phase 6 not started).
**Environment**: Windows x64 (`win32 x64`), Node `v24.15.0`, pnpm `11.28.5`.

## Milestones Completed

- [x] **5.1 Persistent Memory Foundation** (`packages/storage/forge-memory-store/`):
  - Extended the existing per-project `memory.sqlite` database via forward transactional migration `schema_migrations` version `2` (no second project database, upstream session format untouched).
  - Enabled `PRAGMA recursive_triggers = ON;` so `ON DELETE CASCADE` from `projects` cleans `memory_entries_fts`.
  - Implemented `memory_entries` (`semantic`, `decision`, `episodic`), `memory_evidence` (`file`, `commit`, `event`, `user`), partial unique index `idx_memory_entries_active_fingerprint`, and FTS5 table `memory_entries_fts` (`porter unicode61`) with insert/update/delete triggers.
  - Added strict evidence validation (`src/evidence-validator.ts`), unverified/model-only rejection at both TypeScript and SQLite `CHECK` layers, duplicate SHA-256 fingerprinting, secret-pattern + Shannon high-entropy filtering without echoing secrets (`src/secret-filter.ts`), and `ProjectMemoryRepository` (`src/memory-repository.ts`).
- [x] **5.2 Hybrid Memory Retrieval** (`packages/storage/forge-memory-store/src/hybrid-retrieval.ts`):
  - Zero-LLM deterministic retrieval combining SQLite FTS5 BM25 normalization, cycle-safe bidirectional recursive-CTE graph proximity (`maxDepth <= 2`), recency decay (`30`-day half-life), confidence, validity, and staleness weighting.
  - Hard truthfulness gate: excludes `stale`, `superseded`, `invalidated`, and `expired` entries by default; explicit opt-in marks `verifiedAsCurrent: false`, applies `stalePenalty = 0.25`, and renders under a warning section.
  - Duplicate suppression by canonical fingerprint and conservative UTF-8-aware token budgets (`1,200` memory, `600` code graph, `1,800` combined).
- [x] **5.3 Memory Agent Integration** (`packages/context/forge-memory/`):
  - Registered `memory_remember`, `memory_search`, and `memory_forget` through `ctx.tools` (`src/tools.ts`).
  - Added `tools/pre-execute` policy & approval gate (`src/policy.ts`): immediately denies instruction/security-policy overrides (`ignore previous instructions`, `override system prompt`, `disable sandbox/approval`, `<system>` tag spoofing), and asks user approval for low-confidence (`< 0.70`), unbacked `decision` writes, security/permission/credential topics, and permanent `delete`.
  - Integrated bounded `<forge_project_memory>` retrieval at `agent/pre-step` (`src/pre-step.ts`) reading only `source.kind === 'user'` messages and coexisting with Code Graph and Skills.
  - Added incremental `session/event` + `agent/turn-stopping` deterministic episode recorder (`src/episodes.ts`, zero LLM calls, fail-open, zero deprecated `snapshotEvents()`).
  - Registered in `tsconfig.base.json`, `tsconfig.host.json`, `packages/bundle/base/package.json`, and `packages/bundle/base/cordis.patch.yml` (`forge-skills` → `forge-memory-store` → `forge-code-graph` → `forge-memory`).
- [x] **5.4 Memory Lifecycle, Commands, and Gate G2** (`packages/context/forge-memory/`):
  - Implemented `reconcileProjectMemories`, `validateMemoriesForPaths`, `collectGitChangeSnapshot` (`git diff -M`), `computeSafeFileHash`, and `cleanupAndDeduplicateMemories` (`src/staleness.ts`).
  - Wired fail-open `tools/post-execute` hook (`src/post-execute.ts`) for mutating file/shell tools and automatic once-per-open project reconciliation.
  - Registered `/memory` (`status`, `list`, `search`, `show`, `stale`, `forget`, `reconcile`, `cleanup`) and `/index` (`status`, `run`, `full`) slash commands on `ctx.commands` (`src/commands.ts`), rejecting shell metacharacters.

## Verification Commands & Results

| Check | Command | Status | Result |
|---|---|---|---|
| TypeScript build | `tsc -b packages/storage/forge-memory-store packages/context/forge-code-graph packages/context/forge-memory` | **PASS** | Exit `0` |
| Phase 5 Vitest suite (all 5 files) | `vitest run packages/storage/forge-memory-store/tests packages/context/forge-memory/tests` | **PASS** | `5/5` files, `21/21` tests (`memory-store` `5/5`, `memory-foundation` `7/7`, `hybrid-retrieval` `4/4`, `memory-agent-integration` `3/3`, `gate-g2-lifecycle` `2/2` re-run after `res.result` fix) |
| Lint (`forge-memory`) | `oxlint packages/context/forge-memory/src packages/context/forge-memory/tests` | **PASS** | Exit `0` (`0` warnings, `0` errors across `10` files) |
| Lint (`forge-memory-store` Phase 5 files) | `oxlint packages/storage/forge-memory-store/src packages/storage/forge-memory-store/tests/memory-foundation.spec.ts packages/storage/forge-memory-store/tests/hybrid-retrieval.spec.ts` | **PASS** | Exit `0` (`0` warnings, `0` errors; untouched pre-existing `memory-store.spec.ts` retains pre-existing `toThrowError`/redundant `Number()` errors) |
| Workspace constraints | `tsx scripts/check-workspace-constraints.ts` | **PASS** | Exit `0` |
| Patch / whitespace check | `git diff --check` | **PASS** | Exit `0` |
| Linux CI verification | Pending push to `ubuntu-latest` | **NOT TESTED** | Local Windows environment only |

## Architectural Notes & Deferred Work

- Reuses existing DeepSeek Harness `AgentLoop`, `ctx.tools`, `ctx.commands`, `tools/pre-execute`, `tools/post-execute`, `agent/pre-step`, `agent/turn-stopping`, and `memory.sqlite` (no second runtime, no second DB).
- `docs/forge-memory-architecture.md` documents schema v2, evidence validation, secret filtering, hybrid ranking, agent integration, and lifecycle rules.
- Not started in this phase: Phase 6 (model router, INR usage/budgets, MCP templates), Phase 7 (UI panels and `@Remote` APIs), and Phase 8 (Gate G3 & release hardening).
