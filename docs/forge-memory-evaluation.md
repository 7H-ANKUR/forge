# FORGE Phase 5 — Memory Engine Gate G2 Evaluation

**Gate G2 Verdict**: **PASS (Windows x64 local verification)** — All runnable Gate G2 acceptance criteria passed with executed evidence on `win32 x64` / Node `v24.15.0`. Linux CI execution remains pending push.

## Gate G2 Criteria Matrix

| Criterion | Evidence / Test Suite | Status | Measured Result |
|---|---|---|---|
| **Memory retrieval precision** | `packages/storage/forge-memory-store/tests/hybrid-retrieval.spec.ts` + `eval/memory-retrieval-dataset.json` (`10` labeled queries, `14` entries, `12` files, `8` graph edges) | **PASS** | Ideal-normalized `Precision@5 = 1.0000`, `Hit@5 = 1.0000`, `staleOrInactiveLeaks = 0` |
| **Evidence correctness** | `memory-foundation.spec.ts`, `memory-agent-integration.spec.ts`, `gate-g2-lifecycle.spec.ts` | **PASS** | All 4 sources (`file`, `commit`, `event`, `user`) validated; empty/model-only/traversal/missing-excerpt writes rejected at TS + SQLite `CHECK` layers; tool results and `/memory show` cite exact evidence |
| **Stale-memory detection** | `gate-g2-lifecycle.spec.ts` (real `git init` repository) | **PASS** | File edit hash mismatch → `stale` (excluded from default search); `git diff -M` rename `src/billing.ts` → `src/invoicing.ts` migrated `source_ref` preserving `fresh`; deleted `src/legacy.ts` → `invalidated`; `tools/post-execute` marked edited `src/invoicing.ts` `stale` without altering tool outcome |
| **Secret filtering** | `memory-foundation.spec.ts`, `memory-agent-integration.spec.ts` | **PASS** | OpenAI `sk-*`, URI credentials, sensitive paths (`.env.production`), and Shannon high-entropy tokens (`r9K2mP7xQ4vL8nW3zB6cJ1fH5tY0dG`) rejected with `SECRET_DETECTED` and zero raw secret echoed; commit SHAs and normal file paths allowed |
| **Token budgets** | `hybrid-retrieval.spec.ts`, `memory-agent-integration.spec.ts`, `gate-g2-lifecycle.spec.ts` | **PASS** | Memory capped `<= 1,200` tokens, Code Graph capped `<= 600` tokens, combined context (including multibyte UTF-8 stress test) capped `<= 1,800` tokens |
| **Fail-open behavior** | `gate-g2-lifecycle.spec.ts`, `src/episodes.ts`, `src/post-execute.ts`, `src/pre-step.ts` | **PASS** | Deleted files, absent Git repos, pre-step reconciliation errors, and episode write failures never throw into `agent/turn-stopping`, `agent/pre-step`, or `tools/post-execute` |
| **Project isolation** | `memory-foundation.spec.ts`, `gate-g2-lifecycle.spec.ts` (two separate real Git repos) | **PASS** | Separate `memory.sqlite` stores keyed by `sha256(canonicalRoot + '\n' + normalizedRemote)`; cross-project `projectId` writes throw `CROSS_PROJECT_REFERENCE`; Repo B cannot search, show, or forget Repo A entries; `DELETE FROM projects` cascades `memory_entries`, `memory_evidence`, and `memory_entries_fts` (`0` rows left) |
| **Agent replay compatibility** | `memory-agent-integration.spec.ts` (real `AgentLoop` + scripted adapter) | **PASS** | 3-step live turn (`memory_remember` → `memory_search` → cited response) records intact `user/message`, `tool/call`, `tool/result`, `assistant/message` stream; `agent/turn-stopping` persists deterministic `episodic` entry (`session:<id>/turn:1`) with zero extra LLM calls; second agent retrieves cited `<forge_project_memory>` via `agent/pre-step` |
| **Prompt-injection & approval safety** | `memory-agent-integration.spec.ts` | **PASS** | Instruction-override attempts (`ignore previous instructions`, `disable sandbox`) denied at `tools/pre-execute`; low-confidence (`< 0.70`), unbacked `decision`, security-topic writes, and hard `delete` return `kind: 'ask'`; safe semantic writes allow |
| **Slash commands (`/memory`, `/index`)** | `gate-g2-lifecycle.spec.ts` | **PASS** | `/index run`, `/index status`, `/memory status`, `/memory list`, `/memory search`, `/memory show`, `/memory forget`, `/memory reconcile`, `/memory cleanup` verified via `ctx.commands.execute()`; shell metacharacters rejected |
| **Linux CI** | Pending push | **NOT TESTED** | Local Windows host only; add `packages/context/forge-memory/tests` and `memory-foundation.spec.ts` / `hybrid-retrieval.spec.ts` to CI when ready to push |

## Exact Test Runs

```powershell
# TypeScript project-reference build
.\node_modules\.bin\tsc.cmd -b packages/storage/forge-memory-store packages/context/forge-code-graph packages/context/forge-memory
# Exit 0

# Phase 5 test suites (memory-store, memory-foundation, hybrid-retrieval, memory-agent-integration)
.\node_modules\.bin\vitest.cmd run packages/storage/forge-memory-store/tests packages/context/forge-memory/tests/memory-agent-integration.spec.ts
# Exit 0 — 19/19 passed (including Precision@5 = 1.0000, Hit@5 = 1.0000, staleOrInactiveLeaks = 0)

# Real-repo Gate G2 lifecycle & commands test (re-run after res.result fix)
.\node_modules\.bin\vitest.cmd run packages/context/forge-memory/tests/gate-g2-lifecycle.spec.ts
# Exit 0 — 2/2 passed (7.81s)

# Lint
.\node_modules\.bin\oxlint.cmd packages/context/forge-memory/src packages/context/forge-memory/tests
# Exit 0 — 0 warnings, 0 errors across 10 files
```

## Notes & Known Limitations

- The Phase 5.2 labeled evaluation dataset (`packages/storage/forge-memory-store/eval/memory-retrieval-dataset.json`) is a compact 10-query regression corpus validating hybrid ranking, depth-2 graph expansion, and zero stale/inactive leakage. Larger multi-repository A/B evaluation remains scoped to **Gate G3 (Phase 8)**.
- Real `ForgeSkillsPlugin` + `ForgeMemoryService` + `ForgeCodeGraphService` end-to-end execution with the compiled Rust binary requires Rust/MSVC or GitHub Actions CI (`ubuntu-latest` / `windows-latest`).
- Phase 6 (model router, INR usage/budgets, MCP templates) has not been started.
