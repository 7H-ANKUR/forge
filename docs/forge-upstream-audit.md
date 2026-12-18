# FORGE Upstream Audit (DeepSeek Harness)

## Upstream Baseline

FORGE builds on DeepSeek Harness (`https://github.com/deepseek-ai/deepseek-harness.git`), MIT-licensed, audited at upstream release `0.3.0-rc.4` (PR `#10732`, `2026-12-17 19:31:37 +0800`, on `upstream/master`). Development runs on branch `forge-dev` with `upstream` pointing to the official repository.

Note on documentation gates: upstream `verify-repository-references` forbids literal 7-to-40 character git commit SHAs inside maintained files in this repository; run `git rev-parse master` in the checkout to print the exact pinned SHA.

Note on reference specifications: [AI_Harness_Technical_Architecture.md](../../AI_Harness_Technical_Architecture.md) (v0.1) defines the overall FORGE vision and first deliverable, while the companion v0.2 documents ([PRD.md](../../PRD.md), [Architecture.md](../../Architecture.md), [system Design.md](../../system%20Design.md), and [MVP Tech Doc.md](../../MVP%20Tech%20Doc.md)) refine the out-of-tree plugin strategy and milestone plan. Where `0.3.0-rc.4` adds capabilities beyond the earlier `0.2.3-alpha.4` notes (for example, `dsh-session-persistence-sqlite`, `dsh-mcp-manager`, `dsh-permission-presets`, and `dsh-client-ui-connectors`), this audit records current reality.

## Local Baseline Verification

| Check | Result | Environment Note |
|---|---|---|
| `corepack pnpm install` | Passed (472 workspace projects, 1,865 lockfile entries) | Node `v26.13.0` (`C:\Program Files\nodejs`) with `pnpm@11.28.5`; `package.json` declares `^24.22.3 \|\| >=26.13.1` |
| `pnpm run typecheck` | Passed (5/5 gates: `Host Typert`, `host compiler`, `client compiler`, `host aggregate check`, `client aggregate check`) | `typescript6` `6.0.3` |
| `pnpm run build:artifacts` | Passed (8/8 gates, 463 client artifacts) | `cua-animations` native build skipped (no .NET SDK installed) |
| `pnpm dsh --help` & `--profile headless --dump-config` & `--profile web --help` | Passed | Composes YAML layers and prints CLI flags |
| `vitest run packages/skill/skill/tests/skill.spec.ts packages/skill/tool-skill` | Passed (81/81 tests across 2 files) | Pure skill registry + tool-skill catalog tests |
| `vitest run packages/skill/skill-filesystem` | 6 failures out of 44 tests (`EPERM` on `fs.symlink`) | Windows Developer Mode / elevated symlink privilege disabled on host |
| `node:sqlite` (`DatabaseSync` + `fts5` + `tokenize=porter`) | Passed | SQLite `3.54.0` built into Node `v26.13.0` |
| `pnpm run constraints` | Passed (exit 0) | Workspace package and tsconfig face constraints satisfied |
| Live `dsh --profile headless --patch <llm-mock>` | Passed (`PHASE1_MOCK_OK`, exit 0) | Exercised full Cordis boot, `agent-loop`, and `ctx.llm` stream on built `apps/cli/lib/bin.js` |
| Live `dsh --profile web --patch <llm-mock> --no-open --port 0` | Passed (`303` auth cookie -> `200` SPA HTML, `id="root"`) | Verified `dsh-host-webserver` + `apps/web/dist/index.html` serving |
| `vitest run --config vitest.e2e.config.ts apps/cli/tests/desktop-host.e2e.ts apps/cli/tests/built-bin.e2e.ts` | Passed (`desktop-host`: 7/7; `built-bin`: 39 passed, 1 skipped) | Verified Electron Desktop Host IPC auth/shutdown and built CLI profiles |
| `vitest run apps/desktop packages/boot/app-boot` (matched 220 unit suites) | 8,212 passed, 90 skipped, 32 failed across 17 files | Failures are host environment gaps: Windows symlink `EPERM`, missing `pwsh` (PowerShell 7+), and 1 worker-contention timeout |
| `vitest.snapshot.config.ts` (`snapshots/session`) & `web-best-effort-startup.expected.e2e.ts` | Failed on Windows host (`snapshots/session`: 16 passed, 48 skipped, 201 failed; `web-best-effort-startup`: 5 passed, 3 failed) | Upstream `AGENTS.md` documents snapshot replay targets macOS/Linux (`bash` disabled on Windows; backslash paths); `web-best-effort-startup` failed on `tool-todo` schema mismatch (`allowParallelInProgress`) |

## Audit of the Five Required Areas

### 1. How the Current Runtime Boots and Loads Plugins

Every capability in DeepSeek Harness is a [Cordis](cordis-primer.md) plugin, including model adapters, tool registries, session persistence, and the agent loop (`@deepseek-ai/dsh-agent-loop`). There is no privileged core; services declare dependencies via `inject`, register capabilities on `ctx`, and unwind via `ctx.effect()` / `ctx.on()` disposers.

Applications boot exclusively through `dsh` profiles (`apps/cli/src/bin.ts` and `packages/boot/app-boot`). A profile under `$DSH_HOME/profiles/<name>` holds a `package.json` (`dsh.profile.bundles`) and a `cordis.patch.yml`. Shipped profiles (`web`, `headless`, `acp`, `sdk`, `sdk-preset`, `sdk-minimal`, `cua-mcp`) are defined in [Official Bundles](../packages/util/official-bundles/src/bundles.ts). Most stack an app-mode bundle over [dsh-base](../packages/bundle/base/cordis.patch.yml).

Out-of-tree plugins and bundles install with `dsh plugin --profile <name> add <path|npm|git>` or attach via `--patch <file.yml>`. A bundle declares `dsh.bundle.patch` in `package.json` to insert or override rows in the Cordis tree.

Key finding for FORGE naming: upstream `packages/experimental/` already contains `forge`, `forge-github`, `forge-gitlab`, `forge-session`, `client-ui-forge`, and `forge-bundle` for Git code-host PR integration (`ctx.forge`). FORGE's AI developer harness plugins must therefore live outside `packages/experimental/forge*` (for example under `forge-plugins/` with `@forge-harness/*` package names and `forge*` Cordis service keys) to avoid package and `ctx` key collisions.

### 2. How to Add a Model Provider Without Modifying the Agent Loop

[dsh-llm](../packages/llm/llm/README.md) (`ctx.llm`) defines a provider-neutral streaming contract (`StreamChunk`, `Message`, `BlockAssembler`, `prepareCall`) completely decoupled from `dsh-agent-loop`. Provider adapters register routes on `ctx.llm` and translate wire formats without touching the agent loop.

[dsh-llm-pi-ai](../packages/llm/llm-pi-ai/README.md) already routes requests across installed `pi-ai` catalogs and hand-declared OpenAI-compatible, Responses, Anthropic Messages, or Google Generative AI endpoints (`api`, `baseURL`, `apiKeyEnv`, `models`, `modelOverrides`, `compat`, `reasoningEfforts`). Settings edits take effect on the next request without restart, and `dsh-llm-retry` handles retries via `agent/request-error`.

What exists vs. what FORGE must build: multi-provider transport, model discovery (`GET /models`), and failure taxonomy (`RATE_LIMIT`, `QUOTA`, `CONTEXT_WINDOW_EXCEEDED`, `INVALID_CREDENTIAL`) are already upstream. FORGE adds capability-aware task routing (`simple_edit`, `plan`, `large_context`, `review`, `local_only`), INR currency conversion, daily/per-task spend limits, and budget-aware fallback policies.

### 3. How Existing Skill and MCP Systems Work

**Skills:** [dsh-skill](../packages/skill/skill/README.md) (`ctx.skills`) merges `SkillProvider` catalogs across global and agent-scoped layers (`ScopeKey`). Duplicate names resolve by nearest scope, then rank (`project-dsh` 100, `project-agents` 200, `custom` 300, `user-dsh` 400, `user-agents` 500, `bundled` 600). Every `SkillCandidate` carries `invocation: { modelInvocable, userInvocable }`. [dsh-skill-filesystem](../packages/skill/skill-filesystem/README.md) watches `<project>/.dsh/skills`, `<project>/.agents/skills`, and home directories using Chokidar and parses YAML frontmatter (`disable-model-invocation`, `user-invocable`). [dsh-tool-skill](../packages/skill/tool-skill/README.md) injects a durable `<available_skills>` `<system-reminder>` catalog for `modelInvocable: true` entries, exposes the `skill({ name })` tool, and intercepts `/name` gestures for `userInvocable: true` entries.

Gap for FORGE skills: loading hundreds of community skills directly into `.agents/skills` inflates every session's prompt catalog. By registering a vault `SkillProvider` with `modelInvocable: false` and having a router call `agent.ctx.skills.register()` (or `agent.inject()`) per turn for only the top `K` matched skills, FORGE achieves progressive loading and automatic skill selection without modifying `dsh-skill` or `dsh-tool-skill`.

**MCP:** [dsh-mcp-client](../packages/mcp/mcp-client/README.md) and [dsh-mcp-manager](../packages/mcp/mcp-manager/README.md) (`ctx.mcpManager`) already manage a live fleet of `stdio` and `streamable-http` MCP servers, `probe()`, `restart()`, `${credential:REF}` secret expansion, OAuth (`dsh-mcp-account`), `on-demand` tool loading, and `watch()` streams to Remote clients. All MCP tools pass through the same `ctx.tools` pipeline (`tools/pre-execute`, `ctx.approval`, `ctx.sandbox`). [dsh-client-ui-connectors](../packages/experimental/client-ui-connectors/README.md) provides a default-disabled Connectors tab for custom MCP servers.

Gap for FORGE MCP: reuse `ctx.mcpManager` and `dsh-mcp-client` completely; extend only with connection templates, per-project configuration overlays, and enabling/enhancing the Connectors UI.

### 4. How Desktop and CLI Share Sessions and Runtime State

Both `dsh web` (`apps/cli` + `packages/bundle/web-app`) and the Electron Desktop app (`apps/desktop`) boot the same `dsh` profile runner (`@deepseek-ai/dsh/profile-boot`), Web Host HTTP/WebSocket server (`dsh-host-webserver`), and Typert RPC Gateway (`dsh-api-gateway`). CLI and Web share `$DSH_HOME` product data, session logs, and settings. Desktop isolates its own `$DSH_HOME/profiles/desktop` dependency graph and authenticates its local Host (`127.0.0.1`) with a per-launch `dsh-desktop-session` credential over Node IPC.

Shared runtime state flows through [dsh-session-store](../packages/core/session-store/README.md) (`ctx.sessions`), [dsh-session-projection](../packages/session/session-projection/README.md) (`ctx.sessionProjections`), and [dsh-api-remotes](../packages/api/remotes/README.md). Any new FORGE Web/Desktop capability must expose `@Remote` methods on its own Typert service and read state through projections or dedicated stores rather than polling or reading raw session logs in the browser.

### 5. How to Extend Persistence Without Breaking Session Migrations

Upstream session logs use an append-only versioned format (`v4`, with adjacent `v0 -> v1 -> v2 -> v3 -> v4` migration packages under `packages/session/session-format-*`) stored either as immutable JSONL generations (`dsh-session-persistence-jsonl`) or in `<root>/.segments/sessions.sqlite` (`dsh-session-persistence-sqlite`). General KV application data uses `ctx.storageDomain` (`dsh-storage-json` or `dsh-storage-sqlite`). Both `dsh-session-persistence-sqlite` and `dsh-session-query-sqlite` use Node's built-in `node:sqlite` (`DatabaseSync` with SQLite `3.54.0` and FTS5).

Rule for FORGE persistence: never modify the upstream `SESSION_FORMAT_VERSION` or inject custom schema tables into `.segments/sessions.sqlite`. Keep FORGE's Code Graph, Semantic/Decision/Episodic Memory, and Skill Router decisions in a separate per-project `memory.sqlite` database (and a shared `skill-vault/index.sqlite`), isolated by project root + remote hash and managed by FORGE's own `schema_version` migrations. Session events emitted by FORGE (`skill.*`, `memory.*`) use standard `agent.inject()` user-role context messages or `ignorable: true` session events only when replay fidelity requires them.

### 6. Security and Credential Baseline

[dsh-sandbox-local](../packages/sandbox/sandbox-local/README.md) and [dsh-sandbox-windows-acl](../packages/sandbox/sandbox-windows-acl/README.md) provide `read-only`, `workspace-write`, and `danger-full-access` process confinement. [dsh-permission-presets](../packages/interaction/permission-presets/README.md) pairs sandbox modes with `ctx.approval` (`ask` / `never`). [dsh-credentials-local](../packages/credentials/credentials-local/README.md) resolves secrets from `$DSH_HOME/.credentials.yaml`, launch env, project `.env`, and home `.env`, explicitly documenting that OS-keychain storage is not yet implemented and that agent subprocesses run under the same OS user. FORGE must preserve this boundary for skill scripts and MCP tools, and add an OS-keychain `ctx.credentials` provider in a dedicated hardening phase.
