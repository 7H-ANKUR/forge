# FORGE Development Roadmap

This roadmap sequences FORGE delivery into small, testable stages aligned with [AI_Harness_Technical_Architecture.md](../../AI_Harness_Technical_Architecture.md), [forge-upstream-audit.md](forge-upstream-audit.md), [implementation-map.md](implementation-map.md), and [MVP Tech Doc.md](../../MVP%20Tech%20Doc.md). Each stage keeps `forge-dev` runnable and verified before moving forward.

## Phase 1 — Clone, Build, and Baseline (Completed)

1. Clone `deepseek-harness` into `forge/`, preserve `upstream` remote, and branch `forge-dev`.
2. Install workspace dependencies (`corepack pnpm install` under Node `v26.13.0` and `pnpm@11.28.5`).
3. Verify baseline typecheck (`pnpm run typecheck`), artifact build (`pnpm run build:artifacts`), CLI profile boot (`dsh --help`, `dsh --profile headless --dump-config`, `dsh --profile web --help`), `node:sqlite` FTS5 support, and skill core unit tests.

## Phase 2 — Upstream Audit and FORGE Foundation (Current)

1. Document upstream architecture, seams, and verified findings in [forge-upstream-audit.md](forge-upstream-audit.md).
2. Produce [implementation-map.md](implementation-map.md) mapping existing packages, extension seams, new packages, and test surfaces.
3. Establish `forge-plugins/` workspace foundation: add `forge-plugins/*` to `pnpm-workspace.yaml`, create `forge-plugins/bundle` (`dsh.bundle`), run Spike S1 (verify `agent/pre-step` / `agent.inject()` + agent-scoped `agent.ctx.skills.register()` vs `modelInvocable: false`), and add a headless `llm-replay` compatibility smoke test.

## Phase 3 — Agent Skills Engine (`SKILL.md`, Discovery, and Auto-Selection)

1. Build `forge-plugins/skill-validator` and `forge-plugins/skill-vault`: validate Agent Skills specification (`SKILL.md` frontmatter `name`/`description`, kebab-case, `scripts/`, `references/`, `assets/`), ingest local/external/vault skill collections into `skill-vault/index.sqlite` (FTS5 + screening flags `excluded`, `review_required`, `has_scripts`), and expose a `SkillProvider` on `ctx.skills` with `modelInvocable: false`.
2. Build `forge-plugins/skill-router`: deterministic project stack detector, rule-based intent classifier, BM25F-lite + stack + intent − negative-cue scorer, Jaccard diversity filter, `off`/`suggest`/`auto` activation adapter (`agent.ctx.skills.register()` + capped `agent.inject()`), and pin/block overrides.
3. Build `forge-plugins/commands` skill commands (`/skills list`, `search`, `why`, `add`, `pin`, `block`, `mode`, `sync`, `review`) plus initial built-in skills (`docker`, `codebase-exploration`, `integration-testing`).
4. **Gate G1:** Evaluate on 150+ labelled prompts (`Hit@3 >= 0.85`, false-activation `<= 0.10`, overhead `<= 2500` tokens, p50 latency `<= 50 ms`).

## Phase 4 — Codebase Knowledge Graph (Graphify-Inspired)

1. Run Spike S3 (`web-tree-sitter` WASM packaging on Windows 11 and Linux) and Spike S9 (50k-line indexing throughput).
2. Build `forge-plugins/memory-store`: per-project `memory.sqlite` (`node:sqlite`, WAL mode, `schema_version` migrations) isolated by `sha256(rootPath + remoteUrl)`.
3. Build `forge-plugins/code-graph`: file walker (respecting `.gitignore`, binary/size limits, secret-file exclusions), Tree-sitter AST extractors (TypeScript/JavaScript and Python first), deterministic symbol resolution separating `EXTRACTED` (`exact`) vs. `INFERRED` (`heuristic`/`unresolved`) edges, incremental content-hash updates in a background worker, and recursive-CTE queries (`deps`, `impact`, `boundaries`, `path`).
4. Expose `graph_find`, `graph_impact`, and `graph_deps` tools on `ctx.tools` and attach bounded graph context at `agent/pre-step`.

## Phase 5 — Persistent Project Memory

1. Build `forge-plugins/memory`: evidence-validated `memory_remember` write path (`file`, `commit`, `event`, `user` sources; reject unverified claims; deduplicate), `memory_search` and `memory_forget` tools, and secret-pattern / high-entropy filtering.
2. Implement hybrid retrieval (FTS5 + depth-2 graph proximity + recency + confidence/validity weighting) under a hard token budget (`1,200` tokens memory + `600` tokens graph) with explicit retrieval trace.
3. Implement git-diff + content-hash stale-memory detection on project open and `tools/post-execute`, deterministic turn episodes at `agent/turn-stopping`, and `/memory` + `/index` slash commands.
4. **Gate G2:** Real-repository end-to-end verification (indexing speed, source-backed Q&A, staleness detection on code edit, fail-open resilience).

## Phase 6 — Multi-Model Routing, INR Budgets, and MCP Management

1. Configure and verify `dsh-llm-pi-ai` routes across OpenRouter, Groq, Gemini, Ollama, xAI, and OpenAI-compatible gateways (Spike S6: tool-calling compatibility and free-tier quotas).
2. Build `forge-plugins/usage` (`usage_log`, user-configurable price table, INR conversion, daily/per-task spend alerts at 80%/100%) and `forge-plugins/model-router` (task-class routing, capability enforcement so fallbacks never drop required tools).
3. Build `forge-plugins/mcp-templates` over `ctx.mcpManager` for connection templates and per-project MCP presets, and enable `dsh-client-ui-connectors`.

## Phase 7 — Desktop, Web UI, and CLI Integration

1. Build `forge-plugins/api` (`@Remote` Typert services) and `forge-plugins/ui-forge` (`dsh.client` panels for Skills Manager, Memory Inspector, Code Graph Viewer, Usage Dashboard, and MCP Templates).
2. Add optional `forge` CLI entry wrapper (`forge`, `forge serve`, `forge status`, `forge skills`, `forge memory`, `forge run`) delegating directly to the shared `dsh --profile forge` runtime so Desktop, Web, and CLI share one session and memory store.

## Phase 8 — Hardening, Security, Evaluation, and Release

1. Implement P1 OS-keychain `ctx.credentials` provider and pre-outbound secret redaction.
2. Run **Gate G3** A/B evaluation across 5 TypeScript/Python repositories, security test suite (path traversal, prompt injection via memory/skills, untrusted script approval blocking, tampered vault checksum), and cross-platform CI on Windows 11 and Ubuntu Linux.
3. Package installers, verify `THIRD_PARTY_NOTICES.md`, and publish FORGE quickstart and user documentation.
