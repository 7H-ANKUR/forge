# FORGE Development Roadmap

This roadmap sequences FORGE delivery into small, testable stages aligned with [AI_Harness_Technical_Architecture.md](../../AI_Harness_Technical_Architecture.md), [forge-upstream-audit.md](forge-upstream-audit.md), [implementation-map.md](implementation-map.md), and [MVP Tech Doc.md](../../MVP%20Tech%20Doc.md). Each stage keeps `forge-dev` runnable and verified before moving forward.

## Phase 1 — Clone, Build, and Baseline (Completed)

1. Clone `deepseek-harness` into `forge/`, preserve `upstream` remote, and branch `forge-dev`.
2. Install workspace dependencies (`corepack pnpm install` under Node `v26.13.0` and `pnpm@11.28.5`).
3. Verify baseline typecheck (`pnpm run typecheck`), artifact build (`pnpm run build:artifacts`), CLI profile boot (`dsh --help`, `dsh --profile headless --dump-config`, `dsh --profile web --help`), `node:sqlite` FTS5 support, and skill core unit tests.

## Phase 2 — Upstream Audit and FORGE Foundation (Completed)

1. Document upstream architecture, seams, and verified findings in [forge-upstream-audit.md](forge-upstream-audit.md).
2. Produce [implementation-map.md](implementation-map.md) mapping existing packages, extension seams, new packages, and test surfaces.
3. Establish workspace foundation, remove mandatory DeepSeek login/signup walls in favor of OS keyring multi-provider onboarding, and verify headless `llm-replay` compatibility.

## Phase 3 — Agent Skills Engine (`SKILL.md`, Discovery, and Auto-Selection) (Completed)

1. Implemented the native Rust core engine (`native/forge-skills-engine`) with SQLite + FTS5 (`porter unicode61`) Skill Vault, Agent Skills `SKILL.md` validator, path-traversal containment, zero-execution Git/directory ingestion (`rmyndharis/antigravity-skills` catalog + built-in gap skills under `skills/`), and deterministic multi-stage skill router (`OFF`, `SUGGEST`, `AUTO`).
2. Bridged the Rust engine via `@deepseek-ai/dsh-forge-skills` (`ctx.skills` catalog registration, `agent/pre-step` routing + `agent.ctx.skills.register()`, `tools/pre-execute` unreviewed script approval guard, and `forgeSkills.*` `@Remote` endpoints).
3. Implemented `/skills` slash commands (`@deepseek-ai/dsh-command-skills`), CLI `forge skills` parity (`apps/cli/src/skills.ts`), and the Settings **Skills** section (`@deepseek-ai/dsh-client-ui-forge-skills`).
4. **Gate G1 Passed:** Evaluated on 161 labeled cases across 309 Vault skills (`Hit@3 = 93.66%`, `false_activation = 5.26%`, `0%` duplicate activation, `p50 = 4.54 ms`, max `2499` tokens). See [forge-skills-engine.md](forge-skills-engine.md) and [skills-engine-evaluation.md](skills-engine-evaluation.md).

## Phase 4 — Codebase Knowledge Graph (Graphify-Inspired) (Completed)

1. Verified Spike S3 (`web-tree-sitter@0.25.10` WASM + `node:sqlite` WAL/FK/CTE + `worker_threads` across Node `v26.13.0`, Electron `44.11.5` main/node modes, and packaged `node.exe`) and Spike S9 (`49,920` LOC across `360` files indexed in `556.12 ms`, `0.039 ms` median query).
2. Built `@deepseek-ai/dsh-forge-memory-store` (`packages/storage/forge-memory-store/`): per-project `memory.sqlite` (`node:sqlite`, WAL mode, `schema_version = 1` migrations, typed `graph_nodes`, surrogate IDs, serialized write queue) isolated by `sha256(canonicalRoot + normalizedRemote)`.
3. Built `@deepseek-ai/dsh-forge-code-graph` (`packages/context/forge-code-graph/`): symlink-safe scanner (`.gitignore`, binary/size caps, sensitive file exclusion, in-source `redactSourceSecrets`), offline TS/TSX/JS/Python WASM AST extractors, deterministic cross-file symbol resolver (`EXTRACTED` vs `INFERRED`), background `node:worker_threads` parser pool, strict unique-hash rename preservation, debounced watcher, crash recovery, and cycle-safe recursive-CTE queries (`find`, `deps`, `impact`, `path`, `boundaries`, `cycles`).
4. Registered read-only `graph_find`, `graph_deps`, and `graph_impact` tools on `ctx.tools`, wired bounded `<forge_code_context>` injection at `agent/pre-step` coexisting with Phase 3 `forge-skills`, mounted both packages in `@deepseek-ai/dsh-base`, packaged offline `.wasm` grammars into `apps/desktop`, and verified **Gate G2A** ([code-graph-evaluation.md](code-graph-evaluation.md), [forge-phase4-implementation-report.md](forge-phase4-implementation-report.md)).

## Phase 5 — Persistent Project Memory (Completed)

1. Extended `@deepseek-ai/dsh-forge-memory-store` to `schema_version = 2` (`memories`, `memories_fts` porter FTS5 + sync triggers, `memory_evidence`, `memory_activity`, `memory_settings`).
2. Built `@deepseek-ai/dsh-forge-memory` (`packages/context/forge-memory/`): secret filtering, evidence validation (`file` SHA-256 + bounded excerpt, local `git rev-parse`, `event`, `user`), deduplicated `memory_remember`, `memory_search`, `memory_forget` tools, hybrid retrieval (FTS5 + depth-2 Code Graph proximity + recency + confidence + validity multiplier) under configurable token budget (`1200` default) with transparent scoring traces, `tools/post-execute` + project-open staleness detection, deterministic turn episodes at `agent/turn-stopping`, `/memory` + `/index` slash commands, and Typert `@Remote` API (`remote.forgeMemory`).
3. Built `@deepseek-ai/dsh-client-ui-forge-memory` (`packages/client/ui-forge-memory/`): workspace **Memory** panel (`Overview`, `All Memories`, `Decisions`, `Project Knowledge`, `Episodes`, `Settings`), Details drawer with verified/unverified/stale evidence records, Add Memory modal, Forget confirmation dialog, and compact `SessionMemoryDock` in `conversation.input.dock`.
4. See [forge-phase5-implementation-report.md](forge-phase5-implementation-report.md) for verified APIs, tests, and remaining limitations.

## Phase 6 — Model Orchestration, MCP Hub & Universal Integrations (Completed)

1. Built `@deepseek-ai/dsh-forge-model-hub` (`packages/llm/forge-model-hub/`): structured catalog for 13 cloud providers and 5 local runtimes (Ollama, LM Studio, vLLM, llama.cpp, custom LAN), live local model discovery (`http.createServer` loopback tested), SQLite persistence (`model_hub_routing`, `model_hub_profiles`, `model_hub_capabilities`, `model_hub_pricing`, `model_hub_usage_log`, `model_hub_budgets`), non-mutating `llm/stream` waterfall router (`manual`, `auto`, `budget`, `performance`, `local_first`, `lockedModel`, `localOnly`, pre-chunk failover), INR cost tracking & budget enforcement (`warn | block_cloud | switch_budget | prefer_local`), `/models` + `/providers` + `/routing` commands, and `remote.forgeModelHub` API.
2. Built `@deepseek-ai/dsh-forge-mcp-hub` (`packages/mcp/forge-mcp-hub/`): 25-entry curated multi-category catalogue with honest listing states, optional untrusted Official MCP Registry metadata refresh, custom server lifecycle over `ctx.mcpManager` requiring `${credential:REF}` templates and explicit `approvedLocalCommand` for `stdio`, `ctx.tools.guard()` enforcement (disabled tools, project-level server blocks, destructive approval gating), secret-redacted activity logging, `/mcp` slash command, and `remote.forgeMcpHub` API.
3. Built `@deepseek-ai/dsh-client-ui-forge-model-hub` (**Model Hub**, 6 views) and `@deepseek-ai/dsh-client-ui-forge-mcp-hub` (**MCP Hub**, 5 views) inside the existing FORGE workspace using strict `--dsw-alias-*` tokens.
4. See [forge-phase6-implementation-report.md](forge-phase6-implementation-report.md) for status distinctions, verification results, and known limitations.

## Phase 7 — Desktop Experience, Interactive Code Graph, Workspace Integration & CLI (Completed)

1. Aligned FORGE Desktop/Web surfaces to the Stitch visual language (`FORGE` obsidian & warm-copper glow tokens, removed trailing dot in `Brand.tsx`, branded HTML Startup Recovery dialog in `apps/desktop/renderer/recovery.{html,css,js}` + `apps/desktop/src/recovery-dialog.ts`, dark Stitch installer/progress backdrop in `apps/desktop/installer/window-frame.cpp`), and resolved all `ui-theme` stylesheet guard checks (`24/24` files, `186/186` tests).
2. Added pure client-safe DTO module `packages/context/forge-code-graph/src/types.ts` (`./types`), read-only Git diffs helper `src/diffs.ts`, and 10 `@Remote` endpoints on `ForgeCodeGraphService` (`overview`, `indexWorkspace`, `findSymbols`, `deps`, `impact`, `path`, `boundaries`, `cycles`, `gitChanges`, `gitFileDiff`), all classified `owner-only` in LiveShare.
3. Built `@deepseek-ai/dsh-client-ui-forge-code-graph` (`packages/client/ui-forge-code-graph/`) hosting the interactive SVG **Code Graph** viewer (`Overview`, `Dependencies`, `Impact`, `Symbols`, `Architecture & Cycles`, pan/zoom/fit/reset, `EXTRACTED` vs `INFERRED` provenance filtering) and read-only **Diffs** viewer, wired into `@deepseek-ai/dsh-web-app`.
4. Added the top-center `Workspace | Code Graph | Diffs` switcher in `packages/client/ui-layout/src/client/AppFrame.tsx` (preserving active session, agent, and right sidebar state).
5. Completed missing FORGE CLI commands (`apps/cli/src/{serve,status,memory,run}.ts`): `forge serve` (loopback default, port conflict probe), `forge status --json` (real TCP/DB/Rust checks), `forge memory` (`status`, `list`, `search`, `show`, `add`, `forget` with secret rejection and `--yes` guard), and `forge run` (headless runtime delegation preserving approval gates).
6. Verified `oxlint` (`0/0`), `typecheck` (`5/5` gates), `build:artifacts` (`9/9` gates, `473` client artifacts), CLI smoke tests, and Phase 7 + regression unit/UI tests. Windows `.exe` installer was intentionally **not** rebuilt per user instruction. See [forge-phase7-implementation-report.md](forge-phase7-implementation-report.md).

## Phase 8 — Hardening, Security, Evaluation, and Release

1. Implement P1 OS-keychain `ctx.credentials` provider and pre-outbound secret redaction.
2. Run **Gate G3** A/B evaluation across 5 TypeScript/Python repositories, security test suite (path traversal, prompt injection via memory/skills, untrusted script approval blocking, tampered vault checksum), and cross-platform CI on Windows 11 and Ubuntu Linux.
3. Package installers, verify `THIRD_PARTY_NOTICES.md`, and publish FORGE quickstart and user documentation.
