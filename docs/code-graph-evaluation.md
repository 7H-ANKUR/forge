# FORGE Code Graph Engine — Gate G2A Evaluation

This report records the reproducible empirical verification results for Gate G2A of Phase 4 (`@deepseek-ai/dsh-forge-memory-store` and `@deepseek-ai/dsh-forge-code-graph`) running against the actual FORGE repository and synthetic multi-language benchmarks on Windows 11 (`win32 x64`).

## 1. Cross-Runtime Compatibility Matrix (Spike S3)

Verified via `packages/context/forge-code-graph/scripts/verify-s3-runtime.mjs` with `node:sqlite`, `node:worker_threads`, and `web-tree-sitter@0.25.10` (`tree-sitter.wasm`, `tree-sitter-typescript.wasm`, `tree-sitter-tsx.wasm`, `tree-sitter-javascript.wasm`, `tree-sitter-python.wasm`).

| Runtime Environment | Node Version | SQLite WAL + FK + CTE | TS / TSX / JS / Python + Malformed Recovery | Worker Threads WASM | Missing Grammar Guard | Elapsed |
|---|---|---|---|---|---|---|
| `node-standalone` | `v26.13.0` | Passed (`wal`, FK `1`, 3 hops) | Passed (`true`) | Passed (`workerThreadOk: true`) | Passed (`true`) | `147.98 ms` |
| `electron-run-as-node` (`Electron 44.11.5`) | `v24.22.3` | Passed (`wal`, FK `1`, 3 hops) | Passed (`true`) | Passed (`workerThreadOk: true`) | Passed (`true`) | `337.57 ms` |
| `electron-main-process` (`app.whenReady()`) | `v24.22.3` | Passed (`wal`, FK `1`, 3 hops) | Passed (`true`) | Passed (`workerThreadOk: true`) | Passed (`true`) | `226.12 ms` |
| Packaged `resources/runtime/.../node.exe` | `v24.22.3` | Passed (`wal`, FK `1`, 3 hops) | Passed (`true`) | Passed (`workerThreadOk: true`) | Passed (`true`) | `200.29 ms` |

## 2. 50,000-Line Multi-Language Scaling Benchmark (Spike S9)

Measured via `packages/context/forge-code-graph/scripts/bench-s9.mjs` using 4 parse workers on Node `v26.13.0` across a 360-file TypeScript/JavaScript/Python fixture totaling 49,920 lines of code, 8,520 symbols, and 12,120 relationships.

| Metric | Measured Result |
|---|---|
| Cold WASM parse (`360` files, 4 workers) | `337.31 ms` |
| Cold total indexing (parse + resolve + WAL commit) | `556.12 ms` (`89,765` LOC/sec) |
| Warm no-change hash scan (`360` files) | `145.54 ms` |
| Incremental 5-file update | `48.50 ms` |
| Recursive-CTE + lookup latency | `p50 = 0.039 ms`, `p95 = 0.051 ms` |
| Peak RSS / JS Heap Used | `187.96 MB` / `13.38 MB` |
| Persisted `memory.sqlite` size | `7,168,000` bytes |

## 3. Real FORGE Repository Packages Evaluation (`gate-g2a.mjs`)

Measured by running `corepack pnpm exec tsx packages/context/forge-code-graph/scripts/gate-g2a.mjs` against three real packages inside this repository.

| Package | Files | Symbols | Relationships | External Modules | Cold Time | Warm No-Op Time (Skipped) | Avg `findSymbols` Latency | Detected Import Cycles | Leaked Secrets in Signatures |
|---|---|---|---|---|---|---|---|---|---|
| `packages/skill/forge-skills` | `18` | `612` | `230` | `27` | `649 ms` | `12.57 ms` (`18`) | `0.773 ms` | `0` | `0 / 612` |
| `packages/context/forge-code-graph` | `38` | `264` | `456` | `32` | `449 ms` | `11.07 ms` (`38`) | `0.303 ms` | `0` | `0 / 264` |
| `packages/storage/forge-memory-store` | `22` | `184` | `233` | `14` | `475 ms` | `9.04 ms` (`22`) | `0.270 ms` | `0` | `0 / 184` |

## 4. Behavioral, Security, and Coexistence Verification

1. Typed `graph_nodes` (`file`, `symbol`, `external_module`) represent file-to-file, file-to-external, and symbol-to-symbol relationships without synthetic symbol placeholders (`memory-store.spec.ts`).
2. Surrogate `files.id` and `symbols.id` survive strict 1-to-1 unique-hash (`>= 64` bytes) file renames without losing incoming dependency edges, while duplicate identical files never falsely match as renames (`scanner.spec.ts`, `incremental-worker.spec.ts`).
3. Single-writer serialized SQLite transactions enqueue concurrent batch mutations safely while permitting concurrent read-only WAL handles (`memory-store.spec.ts`).
4. Credential files (`.env*`, `*.pem`, `credentials.json`), symlink escapes outside repository roots, and in-source secret literals (`sk-proj-*`, `AIza*`, `ghp_*`, DB URI credentials, and secret-named assignments) are excluded or redacted across DB storage, CTE query responses, and `graph_find` tool outputs (`scanner.spec.ts`, `ast-extraction.spec.ts`, `agent-integration.spec.ts`).
5. Bounded cycle-safe recursive CTE traversal handles mutual import cycles without runaway recursion and terminates cleanly within `maxDepth` and `maxNodes` caps (`query-engine.spec.ts`).
6. Simultaneous execution of `@deepseek-ai/dsh-forge-skills` and `@deepseek-ai/dsh-forge-code-graph` on `agent/pre-step` preserves `decision.startsRequestSeries`, retains original user prompts, applies both skill instructions and `<forge_code_context>` under strict character limits (`<= 2200` chars), and skips redundant re-injection on repeated steps (`agent-integration.spec.ts`).
