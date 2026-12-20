# FORGE Phase 4 — Codebase Intelligence Engine Implementation Report

**Status**: Implemented and verified (`4.1`–`4.9` complete on `main`)
**Target Branch**: `main`

## Milestone Checklist

- [x] **4.1** Architecture, S3 (WASM + Electron `node:sqlite`), and S9 (50k-line benchmark)
- [x] **4.2** Project SQLite storage (`packages/storage/forge-memory-store`)
- [x] **4.3** Secure file scanner & safe rename diff
- [x] **4.4** Tree-sitter WASM extraction (TypeScript, TSX, JavaScript, Python)
- [x] **4.5** Deterministic symbol resolver (`EXTRACTED` vs `INFERRED`)
- [x] **4.6** Incremental worker indexer & serialized SQLite writer
- [x] **4.7** Recursive-CTE graph query engine (`find`, `deps`, `impact`, `path`, `boundaries`, `cycles`)
- [x] **4.8** Agent integration (`graph_find`, `graph_deps`, `graph_impact`, `agent/pre-step` coexisting with Skills Engine, bundled in `@deepseek-ai/dsh-base`, WASM grammars packaged into desktop resources)
- [x] **4.9** Gate G2A verification & evaluation report ([code-graph-evaluation.md](code-graph-evaluation.md))

## Architecture Decisions & Resolved Design Points

1. **Typed Graph Nodes (`graph_nodes` + `external_modules`)**: `files`, `symbols`, and `external_modules` register canonical rows in `graph_nodes(node_kind CHECK ('file'|'symbol'|'external_module'), ref_id, label, file_id)` so file imports and third-party packages (`express`, `zod`, `fastapi`, etc.) never pollute the `symbols` table.
2. **Stable Surrogate IDs & Strict Rename Matching**: `files.id` (`file:<uuid>`) and `symbols.id` (`sym:<uuid>`) preserve identity across 1-to-1 unique-hash (`>= 64` byte, matching language) renames while updating `files.relative_path` in place and rejecting duplicate-hash rename ambiguities.
3. **Electron & Node `node:sqlite` + Offline WASM Verification**: Verified across Node `v26.13.0`, Electron `44.11.5` (`ELECTRON_RUN_AS_NODE=1` and GUI `app.whenReady()`), and packaged `resources/runtime/.../node.exe` (`v24.22.3`). Offline grammars (`tree-sitter.wasm`, `tree-sitter-typescript.wasm`, `tree-sitter-tsx.wasm`, `tree-sitter-javascript.wasm`, `tree-sitter-python.wasm`) ship under `packages/context/forge-code-graph/grammars/` and `resources/grammars/` in desktop builds.
4. **Worker Pool + Serialized SQLite Writer**: `ParseWorkerPool` executes file reads and `web-tree-sitter` extraction in background `node:worker_threads` (`lib/worker.cjs` in production builds), while `ProjectMemoryStore.enqueueWrite()` serializes every SQLite write transaction (`BEGIN IMMEDIATE ... COMMIT`) and allows concurrent WAL reads.
5. **In-Source Secret Protection**: Alongside path-level exclusion (`.env*`, `*.pem`, `*.key`, `credentials.json`) and `realpath` symlink escape prevention, `redactSourceSecrets()` scrubs secret literals (`sk-*`, `AIza*`, `ghp_*`, PEM blocks, DB URI userinfo, secret assignments) prior to DB persistence, CTE queries, `graph_find` tool output, and `<forge_code_context>` injection.
6. **Phase 3 Skills Engine Coexistence**: `@deepseek-ai/dsh-forge-code-graph` subscribes independently to `agent/pre-step`, chains via `await next()`, preserves `decision.startsRequestSeries`, attaches a distinct `forge-code-graph-context` user message capped at `2200` chars (~600 tokens), and deduplicates identical step context.

## Verification & Quality Gates

- **TypeScript (`tsc --noEmit`)**: Zero errors on `packages/storage/forge-memory-store/tsconfig.json` and `packages/context/forge-code-graph/tsconfig.json`.
- **Linter (`oxlint`)**: Zero warnings and zero errors across all 35 source files in `forge-memory-store` and `forge-code-graph`.
- **Workspace Constraints (`check-workspace-constraints.ts`)**: Passed (package exports, bundle registration, `README.md` group listings, `tsconfig.base.json` paths, `packageFileExtras`).
- **Vitest Phase 4 Suite**: 7 test files / 19 tests passing (`memory-store.spec.ts`, `scanner.spec.ts`, `ast-extraction.spec.ts`, `resolver.spec.ts`, `incremental-worker.spec.ts`, `query-engine.spec.ts`, `agent-integration.spec.ts`).
- **Gate G2A Real-Repo Run (`gate-g2a.mjs`)**: Indexed `forge-skills`, `forge-code-graph`, and `forge-memory-store` (`78` files, `1,060` symbols, `919` relationships, `0` leaked secrets); detailed numbers recorded in [code-graph-evaluation.md](code-graph-evaluation.md).
