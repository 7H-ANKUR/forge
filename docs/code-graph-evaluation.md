# FORGE Code Graph Engine — Gate G2A Evaluation

**Overall Status**: **INCOMPLETE** — Core indexing, query, redaction, Gate G2A, Electron `44.11.5` S3 (`electron-run-as-node` & `electron-main-process`), and Windows directory junction security checks **PASS** on Windows x64 (`win32 x64`), while real Rust `ForgeSkillsPlugin` coexistence, real OS file-symlink tests (`EPERM`), packaged Desktop runtime verification, full `tsc -b apps/desktop` (missing Typert `/remote` codegen), and Linux testing remain **BLOCKED** or **NOT TESTED**.

> [!NOTE]
> Previous revisions of this document recorded historical numbers from Node `v26.13.0`. Those runs were **not** reproduced in this environment (host Node `v24.15.0`, Electron `44.11.5` / Node `v24.22.3` restored via official `install.js`, workspace installed with `--ignore-scripts`, no Rust/MSVC toolchain). All tables below reflect verified measurements from this session unless explicitly labeled historical.

## 1. Cross-Runtime Compatibility Matrix (Spike S3)

Commands:
```powershell
node packages/context/forge-code-graph/scripts/verify-s3-runtime.mjs
# Electron node mode: ELECTRON_RUN_AS_NODE=1 electron.exe verify-s3-runtime.mjs
# Electron main mode (unset ELECTRON_RUN_AS_NODE, no --no-sandbox, BypassSandbox: true):
#   electron.exe verify-s3-runtime.mjs --out <file>
```

| Runtime Environment | Node Version | Status | SQLite WAL + FK + CTE | TS / TSX / JS / Python + Malformed Recovery | Worker Threads WASM | Missing Grammar Guard | Elapsed |
|---|---|---|---|---|---|---|---|
| `node-standalone` (latest uncontended run) | `v24.15.0` | **PASS** | `wal`, FK `1`, `3` hops | `true` (`tsOk`, `tsxOk`, `jsOk`, `pyOk`, `malformedRecovered`) | `workerThreadOk: true` | `missingRejected: true` | `253.78 ms` |
| `electron-run-as-node` (`Electron 44.11.5`) | `v24.22.3` | **PASS** | `wal`, FK `1`, `3` hops | `true` (`tsOk`, `tsxOk`, `jsOk`, `pyOk`, `malformedRecovered`) | `workerThreadOk: true` | `missingRejected: true` | `184.45 ms` |
| `electron-main-process` (`Electron 44.11.5`, no `--no-sandbox`) | `v24.22.3` | **PASS** | `wal`, FK `1`, `3` hops | `true` (`tsOk`, `tsxOk`, `jsOk`, `pyOk`, `malformedRecovered`) | `workerThreadOk: true` | `missingRejected: true` | `216.43 ms` |
| Packaged `resources/runtime/.../node.exe` | — | **NOT TESTED** | Not run (full `package:win:x64:dir` not approved/run) | Not run | Not run | Not run | — |
| Linux (`ubuntu-latest` / WSL 2 `Ubuntu 24.04.3 LTS`) | — | **NOT TESTED** | Not run (WSL lacks `node`/`pnpm`/`rustc`/`gcc`) | Not run | Not run | Not run | — |

Isolated packaged grammar worker check under **Node `v24.15.0`** (earlier in session; `lib/worker.cjs` remains `43.12 kB`) and **Electron `44.11.5` (`electron-run-as-node`, `Node v24.22.3`)**: **PASS** — spawned `packages/context/forge-code-graph/lib/worker.cjs` with `workerData: { grammarsDir: undefined }` (Electron) and `FORGE_CODE_GRAPH_GRAMMARS_DIR` set to a temporary copy of `grammars/` outside the repo simulating `resources/grammars`, returning `{"ok":true,"symbols":["hello"]}` (Node) and `{"electron":"44.11.5","node":"v24.22.3","resourcesPath":"...\\electron\\dist\\resources","ok":true,"symbols":["checkGrammarResolution"]}` (Electron). Live packaged Electron Desktop app launch remains **NOT TESTED**.

## 2. 50,000-Line Multi-Language Scaling Benchmark (Spike S9)

Command:
```powershell
node packages/context/forge-code-graph/scripts/bench-s9.mjs
```

Measured on Windows x64 (`win32 x64`), Node `v24.15.0`, `4` parse workers, `360` synthetic TS/JS/Python files, `49,920` LOC, `8,520` symbols, `12,120` relationships (**PASS**, exit `0`):

| Metric | Measured Result (Node `v24.15.0`) |
|---|---|
| Cold WASM parse (`360` files, `4` workers) | `880.67 ms` |
| Cold total indexing (parse + resolve + WAL commit) | `1171.33 ms` (`42,618` LOC/sec) |
| Warm no-change hash scan (`360` files) | `240.14 ms` (`360` unchanged) |
| Incremental 5-file update | `45.58 ms` |
| Recursive-CTE + lookup latency | `p50 = 0.048 ms`, `p95 = 0.073 ms` |
| Peak RSS / JS Heap Used | `205.03 MB` / `13.27 MB` |
| Persisted `memory.sqlite` size | `7,155,712` bytes |

*(Prior runs in this session on Node `v24.15.0`: `1739.63 ms` / `28,696` LOC/sec, warm `458 ms`, inc-5 `93.15 ms`, query `p50 = 0.113 ms` / `p95 = 0.277 ms`, RSS `201.94 MB`, DB `7,192,576` bytes; pre-remediation `1665.31 ms` / `29,976` LOC/sec, warm `297.4 ms`, inc-5 `101.05 ms`, query `p50 = 0.059 ms` / `p95 = 0.136 ms`, RSS `204.02 MB`, DB `7,184,384` bytes. Historical un-reproduced values previously listed in this file for Node `v26.13.0`: cold parse `337.31 ms`, cold total `556.12 ms` / `89,765` LOC/sec, warm scan `145.54 ms`, incremental 5-file `48.50 ms`, query `p50 = 0.039 ms` / `p95 = 0.051 ms`, RSS `187.96 MB` / heap `13.38 MB`, DB `7,168,000` bytes.)*

## 3. Real FORGE Repository Packages Evaluation (`gate-g2a.mjs`)

Command (run **after** `tsc -b`, `tsdown`, and the ancestor `.gitignore` fix, with generated `lib/` directories present on disk):
```powershell
.\node_modules\.bin\tsx.cmd packages/context/forge-code-graph/scripts/gate-g2a.mjs
```

Result: **PASS** (exit `0`). Enclosing repo `.gitignore` (`lib/`) excluded all compiled `lib/` artifacts without adding `lib` to `DEFAULT_IGNORED_DIRS`.

| Package | Files | Symbols | Relationships | External Modules | Cold Time | Warm No-Op Time (Skipped) | Avg `findSymbols` Latency | Detected Import Cycles | Leaked Secrets in Signatures |
|---|---|---|---|---|---|---|---|---|---|
| `packages/skill/forge-skills` | `5` | `104` | `105` | `23` | `536 ms` | `13.85 ms` (`5`) | `0.523 ms` | `0` | `0 / 104` |
| `packages/context/forge-code-graph` | `39` | `286` | `468` | `33` | `1045 ms` | `61.5 ms` (`39`) | `0.788 ms` | `0` | `0 / 286` |
| `packages/storage/forge-memory-store` | `8` | `92` | `122` | `11` | `535 ms` | `15.82 ms` (`8`) | `0.269 ms` | `0` | `0 / 92` |

*(For reference, before the ancestor `.gitignore` fix, running `gate-g2a.mjs` with built `lib/` present indexed `96` files / `724` symbols / `1,055` relationships for `forge-code-graph` and `22` files / `184` symbols / `232` relationships for `forge-memory-store`. Historical un-reproduced Gate G2A totals previously reported in `forge-phase4-implementation-report.md` were `78` files, `1,060` symbols, `919` relationships.)*

## 4. Focused Test Suite Results (Vitest)

Command:
```powershell
.\node_modules\.bin\vitest.cmd run packages/storage/forge-memory-store/tests packages/context/forge-code-graph/tests
```

Exit `1` — `6/7` files passed, `25/26` tests passed, `1` failed (blocked by missing Rust binary):

| Test File | Status | Count | Notes |
|---|---|---|---|
| `packages/storage/forge-memory-store/tests/memory-store.spec.ts` | **PASS** | `5/5` | Identity hashing, WAL/FK/`FMEM` schema, foreign/corrupt DB rejection, surrogate IDs on rename, concurrent writes/reads, Cordis lifecycle |
| `packages/context/forge-code-graph/tests/ast-extraction.spec.ts` | **PASS** | `4/4` | TS, TSX, JS/CJS, Python AST extraction, in-source secret scrubbing, malformed syntax recovery |
| `packages/context/forge-code-graph/tests/resolver.spec.ts` | **PASS** | `1/1` | Relative/tsconfig/re-export/Python resolution, `EXTRACTED` vs `INFERRED`, `TESTS` heuristic |
| `packages/context/forge-code-graph/tests/query-engine.spec.ts` | **PASS** | `1/1` | Multi-hop deps, impact + test detection, connected/disconnected paths, boundaries, mutual cycle safety (spawns live `src/worker/parse-worker.ts`) |
| `packages/context/forge-code-graph/tests/incremental-worker.spec.ts` | **PASS** | `5/5` | Live worker pool, rename ID preservation, deletion cleanup, abort/interrupted-job recovery, unresolved-local re-resolution on add, `forceFullReindex` stale-row cleanup + `filesDeleted === 1` / `filesRemoved === 1`, `resolveWorkerSpawnSpec` source-mode check, premature `code === 0` worker exit rejection + normal completion |
| `packages/context/forge-code-graph/tests/scanner.spec.ts` | **PASS** (2 **SKIPPED**) | `4 passed \| 2 skipped (6)` | Post-fix run (`108 ms`): ignore rules, binary/oversized/sensitive exclusion, in-source secret scrubbing, strict unique-hash rename diff, ancestor `.gitignore`/`.git/info/exclude` + nested precedence + standalone `lib/` verified; **both file-symlink tests explicitly call `testCtx.skip(...)` on Windows `EPERM` and rethrow unexpected errors** |
| `packages/context/forge-code-graph/tests/agent-integration.spec.ts` | **FAIL** (1 **BLOCKED**) | `3/4` | Graph tools + redaction **PASS**; Skills→Code Graph waterfall order **PASS**; `cordis.patch.yml` production order (`forge-skills` before `forge-code-graph`) **PASS**; real `ForgeSkillsPlugin` test **FAIL/BLOCKED** (`spawn forge-skills-engine.exe ENOENT`) |

## 5. Security, Coexistence, and Known Limitations

1. **Verified**:
   - Credential-file exclusions (`.env*`, `*.pem`, `*.key`, `credentials.json`, etc.) and `redactSourceSecrets()` across DB storage, query outputs, `graph_find` tool outputs, and `<forge_code_context>`.
   - **Windows directory junction security** (`node packages/context/forge-code-graph/scripts/verify-junctions.mjs`, `BypassSandbox: true`, exit `0`, `<1s`): outside-root escape junction rejected (`skippedSymlinkEscape: 1`, `leakedOutsideFile: false`), self-referential loop junction terminated (`cycleTerminated: true`), in-repo junction to a directory containing `.env` excluded `.env` (`skippedSensitive: 1`, `leakedEnvFile: false`), in-repo junction to a root-`.gitignore`d directory (`ignored-target/`) excluded (`leakedIgnoredTarget: false`), in-repo junction from `aaa/` to a nested-`.gitignore`d sibling directory (`zzz/nested-ignored/`) excluded (`leakedNestedIgnoredTarget: false`), safe cleanup preserved `outside/leak.ts`. Earlier `EPERM` on `'junction'` was confirmed sandbox-only.
   - Electron `44.11.5` (`Node v24.22.3`) S3 passed in both `electron-run-as-node` (`261.11 ms`) and `electron-main-process` (`1620.86 ms`, no `--no-sandbox`) plus isolated `FORGE_CODE_GRAPH_GRAMMARS_DIR` `lib/worker.cjs` check.
   - Strict 1-to-1 unique-hash (`>= 64` bytes, matching language) rename preservation without false duplicate-hash pairing.
   - Bounded cycle-safe recursive CTE traversal and token-budgeted `<forge_code_context>` (`<= 2200` chars).
   - Waterfall coexistence verified in both orders using simulated sibling listeners (`forge-skills` → `forge-code-graph` matching `cordis.patch.yml`, and `forge-code-graph` → `forge-skills` proving Code Graph preserves pre-existing `skill-invocation`/`forge-skills-notice` and ignores Skills body text for query terms).
2. **Failed / Blocked / Not Verified**:
   - **Desktop TypeScript build (`tsc -b apps/desktop`)**: **FAIL** (exit `2`) — `0` errors inside `apps/desktop/`, upstream errors in referenced `packages/api/*` and `packages/client/*` missing generated Typert `/remote` declarations (full `build:artifacts` not run).
   - **Real OS file symlinks on Windows**: **BLOCKED** — `symlinkSync(..., 'file')` returned `EPERM` even outside the sandbox (unprivileged Windows host without Developer Mode).
   - **Real Phase 3 `ForgeSkillsPlugin` coexistence**: **BLOCKED** — missing `native/forge-skills-engine/target/release/forge-skills-engine.exe`; no Rust or MSVC Build Tools installed locally (`vswhere -all` → `[]`). Existing `.github/workflows/ci.yml` already builds Rust and runs `agent-integration.spec.ts` on `ubuntu-latest` and `windows-latest`.
   - **Packaged Desktop runtime (`resources/runtime/.../node.exe`, `package:win:x64:dir`)**: **NOT TESTED**.
   - **Linux**: **NOT TESTED** — WSL 2 `Ubuntu 24.04.3 LTS` is installed and starts cleanly (`python3 3.12.3`, `git 2.43.0`), but lacks `node`, `pnpm`, `corepack`, `rustc`, `cargo`, `rustup`, `gcc`, `g++`; Docker daemon is stopped.
3. **Architectural Limitations Observed**:
   - Adding or renaming any file re-parses and re-resolves all files that currently have `unresolved-local` `IMPORTS` edges (safe and deterministic, but broader than specifier-matched targeting in large repos with broken/optional imports).
   - `scanWorkspaceFiles()` (`src/scanner/file-walker.ts`) checks both `isSensitiveFilePath(symlinkTargetRel)` and `ignore.isIgnored(symlinkTargetRel, basename(symlinkTargetRel), isDir)` for in-repo symlinks/junctions (verified for directory junctions via `scripts/verify-junctions.mjs`; OS file symlinks remain blocked by Windows `EPERM`).
   - Unchanged files loaded from SQLite during incremental resolution do not carry stored `exports` / re-export tables (only parsed ASTs do).
   - Final `oxlint` exit `0` covered all 7 modified Phase 4 files (`apps/desktop/src/main.ts:1677` has a pre-existing unrelated `no-unnecessary-condition` error).
