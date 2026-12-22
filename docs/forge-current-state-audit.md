# FORGE — Repository Current State Audit (Phase 1–8)

**Audit Date**: 2026-12-22
**Scope**: Full read-only repository audit and development synchronization covering Phase 1 through Phase 8 (AUDIT-ONLY; no Phase 5–8 implementation started).
**Branch Checked Out**: `main` (no staged files; 12 prior modified files + 1 untracked script preserved untouched; nothing committed or pushed).
**Phase 4 Verdict**: **INCOMPLETE** — Core code, remediation fixes, Gate G2A, Electron `44.11.5` S3 (`electron-run-as-node` and `electron-main-process`), and Windows directory junction security checks pass locally on Windows x64, but real Rust `ForgeSkillsPlugin` coexistence, OS file-symlink execution, Linux compatibility, full `build:artifacts` / Typert codegen (`tsc -b apps/desktop`), and packaged Desktop runtime launch remain **BLOCKED** or **NOT TESTED** until CI executes on pushed changes.

> [!NOTE]
> Commit SHAs are intentionally omitted from this maintained file in accordance with the repository reference rule noted in [forge-upstream-audit.md](forge-upstream-audit.md); run `git log -n 10 --oneline` to inspect recent commits on `main`.

## 1. Environment Audited

| Component | Observed Value |
|---|---|
| OS / Arch | Windows x64 (`win32 x64`) |
| Host Node.js | `v24.15.0` *(note: root `package.json` declares `engines.node: "^24.22.3 \|\| >=26.13.1"`)* |
| Package Manager | `pnpm@11.28.5` via Corepack (installed with `--config.engine-strict=false --frozen-lockfile --ignore-scripts`) |
| Rust / `cargo` / MSVC | Not installed on Windows (`vswhere -all` returned `[]`; `forge-skills-engine.exe` absent) |
| Electron binary | `44.11.5` (`Node v24.22.3`) installed at `apps/desktop/node_modules/electron/dist/electron.exe` (`246,495,744` bytes) |
| Windows directory junctions | Supported outside sandbox (`scripts/verify-junctions.mjs` exit `0`); denied inside sandbox (`EPERM`) |
| OS file symlinks (`symlinkSync(..., 'file')`) | Denied (`EPERM`) even outside sandbox (unprivileged Windows without Developer Mode) |
| WSL 2 (`Ubuntu 24.04.3 LTS`) | Available (`6.6.87.2-microsoft-standard-WSL2`); has `python3 3.12.3` and `git 2.43.0`; missing `node`, `pnpm`, `corepack`, `rustc`, `cargo`, `rustup`, `gcc`, `g++` |
| Docker Desktop | `docker-desktop` WSL distro stopped; daemon unreachable |
| `forge-plugins/` directory | **Does not exist** (`Test-Path forge-plugins` → `False`) |

## 2. Phase 1–8 Implementation Matrix

Classification rules: a component is never marked complete solely because files exist; **Functional** and **Tested** reflect actual source inspection and executed evidence (clearly marking blocked or un-reproduced items).

| Component | Exists | Functional | Tested | Remaining work |
|---|---|---|---|---|
| **P1: Monorepo baseline & Cordis runtime** (`packages/core/*`, `packages/boot/*`, `packages/bundle/*`) | Yes | Yes (upstream DeepSeek Harness `0.3.0-rc.4`) | Partial locally (`node:sqlite`, constraints, `tsc -b` on Phase 4); full `build:artifacts` / `typecheck` not run in this session | Run full `pnpm run typecheck` and `pnpm run build:artifacts` under compliant Node (`^24.22.3` or `>=26.13.1`) or CI |
| **P2: Multi-provider abstraction & onboarding** (`packages/llm/llm`, `llm-pi-ai`, `llm-retry`, `apps/cli/src/provider.ts`) | Yes | Yes (`openai`, `google`, `anthropic`, `openrouter`, `groq`, `ollama`, `deepseek-official`) | **PASS**: `apps/cli/tests/provider.spec.ts` `5/5` | Run live Spike S6 tool-calling compatibility & quota matrix across providers |
| **P2: OS keyring credential storage** (`packages/credentials/credentials-local/src/os-keyring.ts`) | Yes (Win + Linux) | Partial (Windows Credential Manager via `koffi`, Linux `secret-tool`; macOS returns unavailable stub) | **3/4 PASS, 1 FAIL/BLOCKED in sandbox**: mock keyring/no-plaintext/legacy-scrub PASS; live Win32 `CredWriteW` failed inside sandbox | Verify live Windows Credential Manager outside sandbox, Linux `secret-tool` on Ubuntu/CI, and implement macOS Keychain backend if macOS is targeted |
| **P2: FORGE branding & shared runtime** (`README.md`, `SAFETY.md`, `apps/desktop/scripts/electron-builder-config.mjs`, `packages/bundle/base/cordis.patch.yml`, `packages/bundle/web-app/cordis.patch.yml`) | Yes | Yes (`productName: 'FORGE'`, schemes `['forge', 'dsh']`, `forge-web` / `forge-desktop`, zero mandatory DeepSeek sign-in) | Partial (config & Electron S3 verified; full packaged launch not run) | Verify live packaged Desktop & Web onboarding end-to-end; align `docs/forge-upstream-audit.md` and `packages/util/brand` naming notes |
| **P3: Native Rust Skills Engine** (`native/forge-skills-engine/src/*.rs`, `eval/dataset.json`) | Yes | Source present (SQLite FTS5 Vault, validator, ingestor, router, RPC) | **NOT TESTED locally** (no Rust/MSVC toolchain); historical Gate G1 (`Hit@3 = 93.66%`, `161` cases) un-reproduced in this session | Execute `cargo test`, `cargo build --release`, and Gate G1 eval in CI (`ubuntu-latest`, `windows-latest`) or after local Rust/MSVC install |
| **P3: Built-in gap skills** (`skills/forge-*/SKILL.md`) | Yes (4 skills) | Yes (referenced by `resolveBuiltinGapSkillsDir()` & `electron-builder-config.mjs` `extraResources`) | **NOT TESTED locally** (seeding exercised through Rust binary) | Verify auto-seeding via `forge-skills.spec.ts` and packaged `resources/skills` in CI |
| **P3: Skills Bridge service** (`packages/skill/forge-skills/`, mounted in `dsh-base` line `338`) | Yes | Yes (`ctx.forgeSkills`, `ctx.skills`, `agent/pre-step`, `tools/pre-execute`, `@Remote` in `packages/api/remotes`) | **BLOCKED locally** (spawns `forge-skills-engine.exe` → `ENOENT`) | Run `forge-skills.spec.ts` in CI once Rust binary is built; add real-composition Loader test per `packages/AGENTS.md` |
| **P3: `/skills` slash command** (`packages/skill/command-skills/`, mounted in `dsh-base` line `347`) | Yes | Source present | **0/1 FAIL/BLOCKED locally** (requires `forge-skills-engine.exe`) | Re-run `command-skills.spec.ts` in CI after Rust build |
| **P3: `forge skills` CLI** (`apps/cli/src/skills.ts`, wired in `apps/cli/src/bin.ts:64`) | Yes | Yes (arg parsing + Vault RPC commands) | **1/2 PASS, 1 FAIL/BLOCKED locally** (arg parsing PASS; Vault execution `ENOENT`) | Re-run `skills-cli.spec.ts` in CI after Rust build |
| **P3: Skills Settings UI** (`packages/client/ui-forge-skills/`, mounted in `web-app` line `401`) | Yes | Yes (Settings section + `SessionSkillDock` + 8-locale copy) | **PASS**: `skills-section.client.spec.tsx` `5/5` (`1921 ms`) | Run `test:gui` / Web snapshot check after full `build:artifacts`; review extra value exports against `packages/client/AGENTS.md` |
| **P4: Per-project SQLite store** (`packages/storage/forge-memory-store/`, mounted in `dsh-base` line `341`) | Yes | Yes (WAL, FK, `0x464D454D` `FMEM`, `schema_migrations` v1, `$DSH_HOME/forge-memory/projects/<sha256>/memory.sqlite`, single-writer queue) | **PASS**: `memory-store.spec.ts` `5/5`, `tsc -b` exit `0` | Verify on Linux CI; reconcile draft schema drift in `docs/forge-code-graph-architecture.md` |
| **P4: Tree-sitter WASM parsing & grammars** (`packages/context/forge-code-graph/grammars/*.wasm`, `src/parser/`) | Yes (5 `.wasm` files) | Yes (TS, TSX, JS, Python offline parsing + malformed recovery) | **PASS** (Node `v24.15.0` & Electron `44.11.5` S3 + isolated `FORGE_CODE_GRAPH_GRAMMARS_DIR` worker check); **NOT TESTED** (packaged app) | Verify packaged `resources/grammars` via `release.yml` and live packaged Desktop launch |
| **P4: Secure repository scanning** (`src/scanner/file-walker.ts`, `ignore-rules.ts`, `secrets.ts`) | Yes | Yes (ancestor `.gitignore` + `.git/info/exclude`, nested precedence, nested-sibling `.gitignore` loading along `symlinkTargetRel`, no global `lib/` ignore, secret/binary/oversized filters, in-source redaction, junction escape/cycle checks) | **PASS** (ignore/redaction/renames/Windows junctions `verify-junctions.mjs` exit `0`, `leakedNestedIgnoredTarget: false`); **SKIPPED/BLOCKED** (OS file symlinks `EPERM` on Windows, now explicitly skipped in `scanner.spec.ts`) | Execute real OS file-symlink tests on Linux CI (`ubuntu-latest`) or Developer-Mode Windows |
| **P4: AST extraction, resolver, incremental worker & CTE queries** (`src/extractor/`, `src/resolver/`, `src/worker/`, `src/query/`) | Yes | Yes (`EXTRACTED`/`INFERRED`, `resolveWorkerSpawnSpec`, premature `code === 0` exit rejection, `forceFullReindex` stale cleanup, unresolved-local re-resolution, recursive CTEs) | **PASS**: `ast-extraction` `4/4`, `resolver` `1/1`, `query-engine` `1/1`, `incremental-worker` `5/5`, S9 (`1739.63 ms` cold / `28,696` LOC/s), Gate G2A (exit `0`) | Verify on Linux CI; consider persisting export metadata for unchanged files and narrowing `unresolved-local` re-resolution |
| **P4: Graph agent tools & `agent/pre-step`** (`src/tools.ts`, `src/pre-step.ts`, mounted in `dsh-base` line `344`) | Yes | Yes (`graph_find`, `graph_deps`, `graph_impact`, `<forge_code_context>` `<= 2200` chars, evidence-backed & redacted) | **3/4 PASS, 1 FAIL/BLOCKED**: tools/redaction, simulated Skills→Graph waterfall, and `cordis.patch.yml` order PASS; real `ForgeSkillsPlugin` coexistence `ENOENT` | Execute real `ForgeSkillsPlugin` coexistence in CI (`ubuntu-latest` + `windows-latest`) |
| **P4: Packaged Electron grammar propagation** (`apps/desktop/src/main.ts:582`, `electron-builder-config.mjs:189`) | Yes | Yes (sets `FORGE_CODE_GRAPH_GRAMMARS_DIR` when packaged and unset) | **PASS** (Electron `44.11.5` worker + S3 main/node modes); **FAIL** (`tsc -b apps/desktop` exit `2` from missing Typert `/remote` gen); **NOT TESTED** (packaged app launch) | Run full `build:artifacts` + `tsc -b apps/desktop`; verify packaged `win-unpacked`/`linux-unpacked` resources and live launch |
| **P5: Persistent Project Memory** (`memory_remember`, `memory_search`, `memory_forget`, hybrid FTS5+graph retrieval, staleness, turn episodes, `/memory`, `/index`) | **No** | No | No (`git grep` returned zero non-doc matches) | Full Phase 5 implementation required (schema v2 in `forge-memory-store` + new `packages/context/forge-memory` or equivalent + commands + Gate G2) |
| **P6: Multi-model route infrastructure** (`packages/llm/llm-pi-ai`, `dsh-llm-retry`, `packages/llm/token-meter`) | Yes (upstream) | Yes (multi-provider routes, token estimation, `route-pricing.ts` image/file token projection) | Partial (upstream suites not re-run in this session) | Run Spike S6 across target providers; verify free-tier/tool-calling matrix |
| **P6: Task-class Model Router & INR Usage/Budget Engine** (`usage_log`, INR conversion, 80%/100% spend alerts, capability-preserving fallback) | **No** | No | No (`git grep` returned zero `model-router`, `usage_log`, `inr_budget` code) | Build usage/INR budget and task-class routing packages on top of `ctx.llm` and `dsh-token-meter` |
| **P6: MCP Core & Connectors UI** (`packages/mcp/mcp-manager`, `mcp-client`, `mcp-resources`, `packages/experimental/client-ui-connectors`) | Yes (upstream) | Yes (`mcp-manager` mounted in `web-app` line `171`; `client-ui-connectors` present in `official-bundles.ts:85`, default-disabled) | Not re-run in this session (`client-ui-connectors` has upstream e2e tests) | Enable/integrate Connectors UI for FORGE; build missing MCP templates & per-project `.forge/mcp.json` overlay |
| **P7: Desktop, Web, and CLI Shared Runtime** (`apps/cli`, `apps/web`, `apps/desktop`, `packages/api/remotes`) | Yes (upstream + Skills) | Partial (`forge` CLI has `provider` + `skills`; `packages/api/remotes` wires `forgeSkillsRemote` only; no Code Graph/Memory/Usage/MCP-template `@Remote` APIs or UI panels) | Partial (`provider.spec.ts` `5/5`, `skills-section.client.spec.tsx` `5/5`; `tsc -b apps/desktop` exit `2`) | Add `@Remote` APIs and `dsh.client` UI panels for Code Graph Viewer, Memory Inspector, Usage Dashboard, and MCP Templates; add `forge memory` / `forge index` / `forge status` / `forge usage` CLI parity |
| **P8: Security baseline & Sandbox** (`packages/sandbox/sandbox-local`, `sandbox-windows-acl`, `permission-presets`, `SAFETY.md`) | Yes (upstream + FORGE `SAFETY.md`) | Yes (upstream sandbox + permission presets + `forge-code-graph` redaction/junctions) | Partial (junctions PASS; file symlinks `EPERM`; no full prompt-injection / tampered-vault / Gate G3 suite yet) | Build Gate G3 A/B eval (5 repos) and full security suite; verify `THIRD_PARTY_NOTICES.md` freshness via `gen-third-party-notices` |
| **P8: CI & Release Workflows** (`.github/workflows/ci.yml`, `.github/workflows/release.yml`) | Yes | Yes (both OSes build Rust, run Phase 3 & 4 tests; local uncommitted edits add Node S3, G2A, Win junctions, Electron node-mode S3, 5-grammar release check) | YAML syntax **PASS** (`js-yaml`); **NOT EXECUTED** on GitHub Actions (local edits unpushed) | Push and verify green runs on `ubuntu-latest` and `windows-latest`; add macOS/Keychain coverage if targeting macOS; run `gen-third-party-notices` verification |

## 3. Verified Completed Features

1. **Workspace foundation & branding**: DeepSeek Harness `0.3.0-rc.4` with Cordis plugin runtime, FORGE branding (`README.md`, `SAFETY.md`, `productName: 'FORGE'`, URL schemes `['forge', 'dsh']`, service names `forge-web`/`forge-desktop`), and zero mandatory DeepSeek sign-in walls.
2. **CLI multi-provider onboarding**: `apps/cli/src/provider.ts` wired into `apps/cli/src/bin.ts:59` supporting OpenAI, Google Gemini, Anthropic, OpenRouter, Groq, Ollama, and DeepSeek official presets backed by `llm-pi-ai` and OS keyring storage (`provider.spec.ts` `5/5` PASS).
3. **Settings Skills UI**: `@deepseek-ai/dsh-client-ui-forge-skills` mounted in `packages/bundle/web-app/cordis.patch.yml:401` with `SkillsSection`, `SessionSkillDock`, and 8-locale copy (`skills-section.client.spec.tsx` `5/5` PASS).
4. **Per-project SQLite store (`@deepseek-ai/dsh-forge-memory-store`)**: `memory.sqlite` with `WAL`, `foreign_keys = ON`, `synchronous = NORMAL`, `application_id = 0x464D454D` (`FMEM`), `schema_migrations` v1, canonical `sha256(canonicalRoot + '\n' + normalizedRemote)` isolation under `$DSH_HOME/forge-memory/projects/<sha256>/memory.sqlite`, serialized `BEGIN IMMEDIATE` writer queue, and concurrent read-only WAL reader (`memory-store.spec.ts` `5/5` PASS).
5. **Code Graph core (`@deepseek-ai/dsh-forge-code-graph`)**: Offline 5-grammar Tree-sitter WASM parsing (TS, TSX, JS, Python), ancestor `.gitignore` + `.git/info/exclude` + nested precedence without globally ignoring `lib/`, in-source `redactSourceSecrets()`, strict 1-to-1 unique-hash (`>= 64` bytes) rename preservation, deterministic `resolveWorkerSpawnSpec()` (source `tsx` bootstrap vs built `worker.cjs`), premature `code === 0` worker exit rejection, `forceFullReindex` stale-row deletion + accurate `filesDeleted`, unresolved-local import re-resolution, cycle-safe recursive CTE queries, evidence-backed `graph_find` / `graph_deps` / `graph_impact` tools, and bounded `<forge_code_context>` injection at `agent/pre-step`.
6. **Windows directory junction security**: Verified outside sandbox with `scripts/verify-junctions.mjs` (escape rejection, cycle termination, `.env` exclusion, `.gitignore`d target exclusion, safe cleanup preserving outside target).
7. **Electron `44.11.5` runtime compatibility (S3)**: Verified both `electron-run-as-node` (`261.11 ms`) and `electron-main-process` (`1620.86 ms`, no `--no-sandbox`) plus isolated `FORGE_CODE_GRAPH_GRAMMARS_DIR` `lib/worker.cjs` loading.

## 4. Partially Completed Features

1. **OS keyring credential storage (`packages/credentials/credentials-local/src/os-keyring.ts`)**: Windows Credential Manager (`advapi32.dll` via `koffi`) and Linux Secret Service (`secret-tool`) implemented; macOS Keychain is not implemented (returns `createUnavailableKeyringBackend`). Live Win32 test failed inside the sandbox; Linux backend not tested locally.
2. **Phase 3 Skills Engine end-to-end**: Full source exists across `native/forge-skills-engine`, `skills/`, `packages/skill/forge-skills`, `packages/skill/command-skills`, `apps/cli/src/skills.ts`, `packages/api/remotes`, and `packages/client/ui-forge-skills`, but runtime tests requiring `forge-skills-engine.exe` cannot run locally without Rust/MSVC.
3. **Phase 4 Code Graph closure**: Implementation and remediation fixes are in place, Gate G2A and S9 pass locally, but closure requires CI execution for real `ForgeSkillsPlugin` coexistence, Linux compatibility, Linux file-symlink tests, full `build:artifacts`, and packaged Desktop runtime verification.
4. **MCP & Connectors**: Upstream `mcp-manager`, `mcp-client`, `mcp-resources`, and `client-ui-connectors` exist (`mcp-manager` mounted in `web-app`), but `client-ui-connectors` remains default-disabled (`official-bundles.ts:85`, `apps/web/tests/plugin-manager.e2e.ts:1206`) and FORGE connection templates / `.forge/mcp.json` overlays are not built.
5. **CI & Release automation**: Local edits to `.github/workflows/ci.yml` and `.github/workflows/release.yml` cover Node S3, Gate G2A, Windows junctions, Electron node-mode S3, and 5-grammar release validation, but remain unpushed/unexecuted.

## 5. Missing Features

1. **Phase 5 — Persistent Project Memory**: No `memory_remember`, `memory_search`, or `memory_forget` tools; no evidence-validated memory tables/migrations beyond Phase 4 v1; no hybrid FTS5 + graph retrieval; no git-diff/edit staleness detector; no turn episode writer; no `/memory` or `/index` slash commands; no Gate G2 suite.
2. **Phase 6 — Task-class Model Router & INR Budget/Usage Engine**: No `usage_log`, no configurable price table, no INR FX conversion, no daily/per-task 80%/100% spend alerts, no capability-preserving task-class fallback router, and no `mcp-templates` / `.forge/mcp.json` overlay.
3. **Phase 7 — Unified FORGE Desktop/Web/CLI surfaces**: No `@Remote` services or UI panels for Code Graph Viewer, Project Memory Inspector, Usage/INR Dashboard, or MCP Templates; no `forge memory`, `forge index`, `forge usage`, or `forge status` CLI commands.
4. **Phase 8 — Release hardening & Gate G3**: No macOS Keychain backend; no Gate G3 5-repository A/B evaluation suite; no FORGE-specific prompt-injection / tampered-vault automated security suite; `THIRD_PARTY_NOTICES.md` header and body still describe DeepSeek Harness directly (regeneration check not run after Phase 3–4 deps).

## 6. Broken, Failing, or Blocked Functionality

1. **`agent-integration.spec.ts` (real `ForgeSkillsPlugin` coexistence)**: **FAIL/BLOCKED** locally — `spawn forge-skills-engine.exe ENOENT` (no Rust/MSVC toolchain on Windows).
2. **`apps/cli/tests/skills-cli.spec.ts` (Vault execution test)**: **FAIL/BLOCKED** locally — `spawn forge-skills-engine.exe ENOENT`.
3. **`packages/skill/command-skills/tests/command-skills.spec.ts`**: **FAIL/BLOCKED** locally — returns `'error'` instead of `'success'` due to missing `forge-skills-engine.exe`.
4. **`packages/credentials/credentials-local/tests/os-keyring.spec.ts` (live Win32 test)**: **FAIL/BLOCKED** inside sandbox — `Windows Credential Manager failed to store credential` (OS credential API denied inside sandbox; not retried unsandboxed during audit to avoid mutating user keyring).
5. **`tsc -b apps/desktop`**: **FAIL** (exit `2`) — `0` errors inside `apps/desktop/`; errors come from upstream referenced `packages/api/*` and `packages/client/*` missing generated Typert `/remote` declaration modules because full `build:artifacts` has not been run.
6. **OS file symlinks in `scanner.spec.ts` (lines `82`, `112`)**: **SKIPPED/BLOCKED** — `symlinkSync(..., 'file')` throws `EPERM` even outside sandbox on unprivileged Windows; tests now explicitly check `code === 'EPERM'`, rethrow other errors, and call `testCtx.skip(...)` (`4 passed | 2 skipped (6)`).
7. **Pre-existing `oxlint` error**: `apps/desktop/src/main.ts:1677` (`no-unnecessary-condition` on `welcomeBackend?.markOnboardingCompleted?.()`, untouched).

## 7. Actual Test Results

### A. Freshly Executed in This Audit-Only Pass (2026-12-22)

Command:
```powershell
c:\Users\HP\Desktop\Forge\forge\node_modules\.bin\vitest.cmd --root c:\Users\HP\Desktop\Forge\forge run packages/credentials/credentials-local/tests/os-keyring.spec.ts apps/cli/tests/provider.spec.ts apps/cli/tests/skills-cli.spec.ts packages/skill/command-skills/tests/command-skills.spec.ts packages/client/ui-forge-skills/tests/skills-section.client.spec.tsx
```
Exit `1` — `2/5` files passed, `14/17` tests passed, `3` failed (all environment/toolchain-blocked):

| Suite | Status | Result | Detail |
|---|---|---|---|
| `apps/cli/tests/provider.spec.ts` | **PASS** | `5/5` (`185 ms`) | Shared provider CLI presets and keyring integration |
| `packages/client/ui-forge-skills/tests/skills-section.client.spec.tsx` | **PASS** | `5/5` (`1921 ms`) | Settings UI controls, FTS5 search mocks, project scope, SUGGEST approval, error classification |
| `packages/credentials/credentials-local/tests/os-keyring.spec.ts` | **FAIL/BLOCKED** | `3/4` (`226 ms`) | Mock/fallback/legacy-scrub PASS; live Win32 Credential Manager test failed inside sandbox |
| `apps/cli/tests/skills-cli.spec.ts` | **FAIL/BLOCKED** | `1/2` (`66 ms`) | Arg parsing PASS; Vault execution failed (`spawn forge-skills-engine.exe ENOENT`) |
| `packages/skill/command-skills/tests/command-skills.spec.ts` | **FAIL/BLOCKED** | `0/1` (`57 ms`) | Returned `'error'` (`forge-skills-engine.exe` absent) |

### B. Phase 4 Verification & Remediation Run (2026-12-22)

Exact details and commands are recorded in [forge-phase4-implementation-report.md](forge-phase4-implementation-report.md) and [code-graph-evaluation.md](code-graph-evaluation.md):

| Check | Status | Result |
|---|---|---|
| `tsc -b packages/storage/forge-memory-store packages/context/forge-code-graph` | **PASS** | Exit `0` |
| `tsdown --config-loader native --config packages/context/forge-code-graph/tsdown.config.ts` | **PASS** | Exit `0` (`lib/worker.cjs` `43.12 kB`, `lib/index.js` `142.40 kB`) |
| `oxlint` (modified Phase 4 TS files) | **PASS** | Exit `0` (`0` warnings, `0` errors across `7` linted files) |
| `git diff --check` | **PASS** | Exit `0` |
| `scripts/check-workspace-constraints.ts` | **PASS** | Exit `0` |
| `js-yaml` validation of `ci.yml` & `release.yml` | **PASS** | Exit `0` |
| Phase 4 Vitest solo run (`forge-memory-store/tests`, `forge-code-graph/tests`) | **FAIL** (1 **BLOCKED**) | Exit `1`: `6/7` files, `25/26` tests prior to `EPERM` skip fix (`agent-integration.spec.ts` real `ForgeSkillsPlugin` → `ENOENT`) |
| Post-fix `scanner.spec.ts` | **PASS** (2 **SKIPPED**) | Exit `0`: `4 passed \| 2 skipped (6)` (`108 ms`; `EPERM` skips explicit) |
| `scripts/verify-junctions.mjs` (`BypassSandbox: true`, post-fix) | **PASS** | Exit `0` (`skippedSymlinkEscape: 1`, `skippedSensitive: 1`, `leakedOutsideFile: false`, `leakedEnvFile: false`, `leakedIgnoredTarget: false`, `leakedNestedIgnoredTarget: false`, `cycleTerminated: true`) |
| S3 `verify-s3-runtime.mjs` (`node-standalone`, Node `v24.15.0`) | **PASS** | Exit `0` (`253.78 ms`) |
| S3 `electron-run-as-node` (`Electron 44.11.5`, Node `v24.22.3`) | **PASS** | Exit `0` (`184.45 ms`) |
| S3 `electron-main-process` (`Electron 44.11.5`, no `--no-sandbox`, `BypassSandbox: true`) | **PASS** | Exit `0` (`216.43 ms`) |
| Isolated `FORGE_CODE_GRAPH_GRAMMARS_DIR` `lib/worker.cjs` (Node & Electron `workerData: { grammarsDir: undefined }`) | **PASS** | Exit `0` (`checkGrammarResolution`) |
| S9 `bench-s9.mjs` (`49,920` LOC, `360` files, `4` workers, Node `v24.15.0`) | **PASS** | Cold `1171.33 ms` (`42,618` LOC/s), warm `240.14 ms`, inc-5 `45.58 ms`, query `p50=0.048 ms`/`p95=0.073 ms`, RSS `205.03 MB`, DB `7,155,712` bytes |
| Gate G2A `gate-g2a.mjs` (post-fix, built `lib/` excluded via ancestor `.gitignore`) | **PASS** | `forge-skills`: `5` files / `104` syms / `105` rels; `forge-code-graph`: `39` files / `286` syms / `468` rels; `forge-memory-store`: `8` files / `92` syms / `122` rels; `0` cycles; `0` leaked secrets |
| `tsc -b apps/desktop` | **FAIL** | Exit `2` (`0` errors in `apps/desktop/`; missing upstream Typert `/remote` declarations) |
| Linux compatibility (WSL 2 / Docker / CI) | **NOT TESTED** | WSL lacks `node`/`pnpm`/`rustc`/`gcc`; Docker stopped; CI unpushed |
| Packaged `resources/runtime/.../node.exe` & live packaged Desktop launch | **NOT TESTED** | Full packaging not run |

### C. Historical Results Not Re-Reproduced in This Session

- **Gate G1 (`docs/skills-engine-evaluation.md`)**: `161` cases, `309` Vault skills, `Hit@3 = 93.66%`, `false_activation = 5.26%`, `p50 = 4.54 ms`, max `2499` tokens. Requires Rust build to re-verify.
- **Prior Node `v26.13.0` S9 & upstream baseline (`docs/forge-upstream-audit.md`)**: Not reproduced under host Node `v24.15.0`.

## 8. Architectural Conflicts & Documentation Drift

1. **Out-of-tree `forge-plugins/*` vs. in-tree `packages/*` governance**: [implementation-map.md](implementation-map.md) and [forge-upstream-audit.md](forge-upstream-audit.md) prescribe out-of-tree `forge-plugins/*` (`@forge-harness/*`) packages, **whereas** actual Phase 3 & 4 packages live **in-tree** under `packages/` (`packages/skill/forge-skills`, `packages/skill/command-skills`, `packages/client/ui-forge-skills`, `packages/storage/forge-memory-store`, `packages/context/forge-code-graph`, mounted in `packages/bundle/base/cordis.patch.yml`) under `@deepseek-ai/dsh-forge-*`, matching root `AGENTS.md` and `pnpm-workspace.yaml` (`packages/*/*`). `forge-plugins/` does not exist.
2. **Branch name drift**: `docs/forge-upstream-audit.md`, `docs/implementation-map.md`, and `docs/forge-roadmap.md` cite branch `forge-dev`, while the active branch is `main` (and `.github/workflows/ci.yml` triggers on `main`).
3. **Stale "Completed" roadmap claims**: [forge-roadmap.md](forge-roadmap.md) line `24` and [implementation-map.md](implementation-map.md) line `16` list Phase 4 as Completed, whereas Phase 4 remains **INCOMPLETE** pending CI execution of blocked checks.
4. **Code Graph schema/path draft drift**: [forge-code-graph-architecture.md](forge-code-graph-architecture.md) states `PRAGMA application_id = 0x464F4747` (`FOGG`), `$DSH_HOME/projects/<sha256>/memory.sqlite`, table `schema_version`, and `confidence = null` for `EXTRACTED`. Implemented code uses `0x464D454D` (`FMEM`), `$DSH_HOME/forge-memory/projects/<sha256>/memory.sqlite`, table `schema_migrations`, and `confidence REAL NOT NULL` (`1.0` for exact `EXTRACTED`).
5. **Upstream `packages/experimental/forge*` naming coexistence**: Upstream Git PR/MR integration (`packages/experimental/forge*`, `ctx.forge`) sits alongside FORGE's harness packages (`@deepseek-ai/dsh-forge-*`, `ctx.forgeSkills`, `ctx.forgeMemoryStore`, `ctx.forgeCodeGraph`). Namespaces do not collide, though contributors must distinguish them carefully.
6. **Node engine floor mismatch**: Root `package.json` declares `engines.node: "^24.22.3 || >=26.13.1"`, while the local host runs `v24.15.0` (Electron `44.11.5` bundles `v24.22.3`).
7. **Client export & Loader-composition rules**: `packages/client/ui-forge-skills/src/client/index.ts` exports extra runtime values (`SessionSkillDock`, `SkillsSettingsStore`, `classifyVaultError`, `formatSkillDisplayName`, `formatSkillCategory`) beyond the narrow Cordis contract in `packages/client/AGENTS.md`. Additionally, `packages/AGENTS.md` requires real Loader-composition tests for product-visible plugins rather than only hand-built `ctx.plugin(...)` harnesses.
8. **Known Phase 4 code limitations**: (a) adding/renaming a file re-resolves all files with `unresolved-local` imports; (b) unchanged files loaded from SQLite omit persisted `exports`/re-export metadata. *(Previous silent `EPERM` catches in `scanner.spec.ts` lines `82` and `112` were fixed to explicitly skip on `EPERM` and rethrow other errors.)*
