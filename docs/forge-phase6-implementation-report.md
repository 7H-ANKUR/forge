# FORGE Phase 6 — Model Orchestration & MCP Hub Implementation Report

This report documents the Phase 6 implementation on branch `phase-6` (branched from `phase-5` at `179516617f`), preserving Phase 3 Skills, Phase 4 Code Graph, and Phase 5 Persistent Project Memory intact.

## 1. Existing Features Reused

- **`ctx.llm` / `dsh-llm-pi-ai` / `dsh-llm-retry` / `dsh-token-meter`:** provider-neutral streaming, wire protocols, retry policies, and replay estimates.
- **`ctx.credentials` (`dsh-credentials-local`):** OS keyring storage (Windows Credential Manager / Linux Secret Service) with masked previews; Phase 6 packages never store API keys.
- **`ui-settings-models` & `ui-model-selection`:** provider key editor, custom endpoint creation, and composer `/model` switcher.
- **`ctx.mcpManager` / `dsh-mcp-client` / `dsh-mcp-resources` / `dsh-mcp-account`:** `stdio` and `streamable-http` transports, `${credential:REF}` template expansion, OAuth authorization, live `watch`, `probe`, `restart`, and `register`.
- **`ctx.tools.guard()`:** existing tool execution pipeline reused for MCP permission enforcement (no parallel tool executor).

## 2. New Backend Architecture

- **`@deepseek-ai/dsh-forge-model-hub` (`packages/llm/forge-model-hub/`):**
  - Cloud provider catalog (13 entries: OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, Mistral, DeepSeek, xAI, Together AI, Fireworks AI, Cerebras, Cohere, Custom OpenAI-compatible).
  - Local runtime descriptors (5 entries: Ollama, LM Studio, vLLM, llama.cpp Server, Custom Local/LAN).
  - Live local discovery (`local.ts`) with URL validation, timeout/abort handling, and insecure non-loopback HTTP warnings (zero automatic model downloads).
  - SQLite WAL persistence (`store.ts`) for routing policy, 7 seeded editable model profiles, capabilities (`provider_documented | forge_tested | unknown`), pricing table (USD/INR with explicit source and configurable `usdToInrRate`), usage log (provider-reported tokens only, local marked zero cloud charge, missing usage tracked separately), and budgets.
  - Non-mutating `llm/stream` waterfall router (`router.ts`) with re-entry guard (`WeakSet<GenerateOptions>`), `manual | auto | budget | performance | local_first`, task-class routing, capability checks, `lockedModel`, `localOnly` privacy enforcement, INR budget enforcement (`warn | block_cloud | switch_budget | prefer_local`), and bounded pre-chunk fallback failover.
  - Slash commands: `/models`, `/providers`, `/routing` (`/model` remains owned by `ui-model-selection`).
  - Typert `@Remote` API (`remote.forgeModelHub`, 18 endpoints, all `owner-only` in `liveshare`).
- **`@deepseek-ai/dsh-forge-mcp-hub` (`packages/mcp/forge-mcp-hub/`):**
  - 25-entry curated catalogue across 7 categories (`source_control`, `databases`, `browser_web`, `productivity`, `cloud_infra`, `dev_env`, `other`) with honest listing states (`available`, `installed`, `connected`, `needs_auth`, `failed`, `disabled`, `disconnected`).
  - Optional Official MCP Registry metadata refresh (`registry.ts`) treating external entries strictly as untrusted metadata and rejecting invalid/unsafe URLs.
  - SQLite WAL persistence (`store.ts`) for custom servers (rejects plaintext secrets on sensitive env/header keys, enforces `${credential:REF}` templates), tool permissions (`enabled`, `riskLevel: read | write | destructive`, `requireApproval`), project-level server blocks, registry cache, and secret-redacted activity logs.
  - Explicit `approvedLocalCommand: true` requirement before launching any custom `stdio` MCP command.
  - `ctx.tools.guard()` listener (`guard.ts`) enforcing disabled tools, project-blocked servers, and destructive approval gating.
  - Slash command: `/mcp` (`status`, `list`, `tools`, `connect`, `disconnect`).
  - Typert `@Remote` API (`remote.forgeMcpHub`, 14 endpoints, all `owner-only` in `liveshare`).

## 3. UI Screens Implemented

- **Model Hub (`@deepseek-ai/dsh-client-ui-forge-model-hub`, panel `forge-model-hub`):** Overview, Providers, Local Models, Routing (with route preview), Usage & Budgets (INR ledger + configurable FX rate & enforcement action), and Profiles.
- **MCP Hub (`@deepseek-ai/dsh-client-ui-forge-mcp-hub`, panel `forge-mcp-hub`):** Discover (search + category filter + registry refresh), Connected (probe, reconnect, disconnect, remove), Custom Server (guided form + advanced JSON toggle + explicit `stdio` approval checkbox), Permissions (per-tool enable/approval switches + risk badges), and Activity (redacted event log).
- Styled strictly with `--dsw-alias-*` tokens and `color-mix()` (verified by `color-tokens.client.spec.ts`).

## 4. Verification Status Matrix

| Capability | Implemented | Unit-Tested | Integration-Tested | Tested vs Real External Service | Packaged |
|---|---|---|---|---|---|
| Cloud provider catalog (13) | Yes | Yes | Yes (`providers` Remote + UI) | Requires user API keys | Bundle built (`build:artifacts`) |
| Local runtimes discovery (5) | Yes | Yes | Yes (loopback HTTP `http.createServer` mocks) | No live Ollama/LM Studio daemon in this env | Bundle built |
| Model routing & pre-chunk fallback | Yes | Yes | Yes (`llm/stream` waterfall + restart persistence) | Mocked provider stream | Bundle built |
| INR usage ledger & budget gates | Yes | Yes | Yes (`block_cloud` + local zero charge) | Simulated usage chunks | Bundle built |
| MCP curated catalogue (25) & registry parser | Yes | Yes | Yes (unsafe URL rejection + honest listing states) | No live registry fetch in automated tests | Bundle built |
| Custom MCP server & `stdio` approval | Yes | Yes | Yes (mock `mcpManager` + secret rejection) | No external SaaS MCP credentials | Bundle built |
| Tool permissions & project blocks | Yes | Yes | Yes (`ctx.tools.guard()` + `/mcp`) | Tested through `ToolRuntime` | Bundle built |
| Model Hub & MCP Hub workspace UI | Yes | Yes | Yes (`@testing-library/react` + `color-tokens`) | Manual browser check deferred | Bundle built (`471` client artifacts) |

## 5. Exact Test, Lint, Typecheck & Build Results

- **Typert codegen:** `59` artifacts generated for `59` packages (`40.5s`).
- **`forge-model-hub.spec.ts`:** `3/3` passed (`501ms`).
- **`forge-mcp-hub.spec.ts`:** `2/2` passed (`29ms`).
- **`model-hub-page.client.spec.tsx`:** `1/1` passed (`390ms`).
- **`mcp-hub-page.client.spec.tsx`:** `1/1` passed (`348ms`).
- **`color-tokens.client.spec.ts`:** `4/4` passed (`5.06s`).
- **Phase 3–5 regression suites:** `memory-store.spec.ts` (`6/6`), `forge-skills.spec.ts` (`6/6`), `forge-code-graph/agent-integration.spec.ts` (`2/2`), `forge-memory.spec.ts` (`2/2`).
- **`check-workspace-constraints.ts`:** passed (`exit 0`).
- **`pnpm run typecheck`:** `5/5` gates passed (`123.50s`).
- **`pnpm run build:artifacts`:** `9/9` gates passed (`67.95s`, `471` client artifacts recorded).

## 6. Known Limitations

- Real cloud API calls (OpenAI/Anthropic/Gemini/etc.) and live external SaaS MCP servers require user-provided credentials and were not hit in automated tests.
- Official MCP Registry refresh treats external records as untrusted metadata and never installs or executes scripts automatically.
- MCP prompt templates remain unsupported in upstream `dsh-mcp-client`; capabilities report `supportsPrompts: false` honestly.
- Only English (`en`) copy is shipped in both new UI packages (`zh` mirrors `en` to satisfy the workspace locale registration contract).
- Automated desktop `.exe` / Linux installer rebuild was not run in this turn; `build:artifacts` compiled and bundled all host, desktop, client, and web artifacts.
- `usdToInrRate` and pricing tables are user-configurable with explicit source labels (no hardcoded claim of live FX rates).
