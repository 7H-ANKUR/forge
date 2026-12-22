# FORGE — Remaining Implementation Plan (Phase 4 Closure through Phase 8)

**Plan Date**: 2026-12-22
**Baseline**: [forge-current-state-audit.md](forge-current-state-audit.md) (branch `main`; AUDIT-ONLY — none of the milestones below have been started except the Phase 4 local fixes already in the working tree).

## Authoritative Governance & Conventions

Per the current checkout (`AGENTS.md`, `packages/AGENTS.md`, `packages/client/AGENTS.md`, and `pnpm-workspace.yaml`), all new FORGE packages MUST follow the **in-tree** workspace layout rather than the outdated `forge-plugins/*` path mentioned in earlier design docs:

- Host/core packages: `packages/<group>/<pkg>/` (`@deepseek-ai/dsh-forge-<pkg>`), mounted in `packages/bundle/base/cordis.patch.yml`.
- Browser UI plugin packages: `packages/client/ui-forge-<name>/` (`@deepseek-ai/dsh-client-ui-forge-<name>`), registered in `tsconfig.client.json`, `packages/bundle/web-app/package.json`, and `packages/bundle/web-app/cordis.patch.yml`, exporting only Cordis loading needs (`apply` / `inject` / `Config` + types) from `./client`.
- Shared persistence: extend `packages/storage/forge-memory-store/` via forward SQLite migrations (`schema_migrations` v2+); never alter upstream `SESSION_FORMAT_VERSION` or `.segments/sessions.sqlite`.
- Runtime reuse: extend Cordis seams (`ctx.tools`, `ctx.commands`, `ctx.skills`, `ctx.llm`, `ctx.mcpManager`, `agent/pre-step`, `agent/turn-stopping`, `tools/post-execute`, Typert `@Remote`); never create a second agent execution loop.
- No plaintext API credentials anywhere; all secrets route through `ctx.credentials` (`credentials-local` / OS keyring) and `${credential:REF}`.
- Commit SHAs are not embedded in maintained documentation files.

## Recommended Milestone Order & Dependencies

```text
M0 (Doc & Governance Alignment)
 |
 v
M1 (Phase 4 Closure via CI + Packaging Smoke)
 |
 +---> M2 (Phase 5: Persistent Project Memory)
 |        |
 |        v
 |     M3 (Phase 5 Gate G2 & /memory + /index Commands)
 |
 +---> M4 (Phase 6: Provider Matrix, Usage/INR Budget & Model Router)
 |        |
 |        v
 |     M5 (Phase 6: MCP Templates & Connectors UI Integration)
 |
 v
M6 (Phase 7: Unified @Remote APIs, UI Panels & CLI Parity)  <-- depends on M1, M3, M4, M5
 |
 v
M7 (Phase 8: Hardening, macOS Keychain, Gate G3 & Release)  <-- depends on M6
```

M2/M3 (Phase 5) and M4/M5 (Phase 6) can proceed in parallel after M1 closes Phase 4, though sequential execution (`M0 -> M1 -> M2 -> M3 -> M4 -> M5 -> M6 -> M7`) minimizes integration churn.

---

## M0 — Documentation & Governance Alignment

**Dependencies**: None (can run immediately upon approval).
**Goal**: Eliminate contradictions across project docs so every subsequent milestone follows one source of truth.

**Tasks**:
1. Update `docs/forge-roadmap.md` and `docs/implementation-map.md` to reflect in-tree `packages/<group>/<pkg>/` (`@deepseek-ai/dsh-forge-*`), branch `main`, and accurate Phase 4 status (`INCOMPLETE` until M1 passes).
2. Update `docs/forge-code-graph-architecture.md` to match actual implementation (`0x464D454D` `FMEM`, `$DSH_HOME/forge-memory/projects/<sha256>/memory.sqlite`, `schema_migrations`, `confidence REAL NOT NULL`).
3. Update `docs/forge-upstream-audit.md` branch reference (`forge-dev` → `main`) and add a brief note pointing to `docs/forge-current-state-audit.md` for current status.
4. Decide whether to align `packages/client/ui-forge-skills/src/client/index.ts` exports with `packages/client/AGENTS.md` (no unnecessary runtime value exports).

**Acceptance Criteria**:
- Zero contradictions between `forge-roadmap.md`, `implementation-map.md`, `forge-code-graph-architecture.md`, and `forge-current-state-audit.md`.
- `git diff --check` and reference/prose checks pass.

---

## M1 — Phase 4 Closure & CI Verification

**Dependencies**: M0 (recommended), user approval to commit/push existing Phase 4 edits.
**Goal**: Close all remaining Phase 4 blockers with executed CI/runtime evidence.

**Tasks**:
1. Fix or explicitly skip the silent `EPERM` symlink catches in `packages/context/forge-code-graph/tests/scanner.spec.ts` (lines `82`, `112`) so Windows unprivileged runs visibly report skipped symlink tests rather than masking unverified assertions.
2. Push existing Phase 4 remediation + CI updates (`.github/workflows/ci.yml`, `.github/workflows/release.yml`) and verify green execution on both `ubuntu-latest` and `windows-latest`:
   - `cargo test` + `cargo build --release` for `native/forge-skills-engine`.
   - Gate G1 eval (`native/forge-skills-engine/eval/dataset.json`) reproduced on real binary.
   - `pnpm run typecheck`, `pnpm run constraints`, `pnpm run build:artifacts`.
   - All Phase 3 & Phase 4 Vitest suites including unmocked `agent-integration.spec.ts` (`ForgeSkillsPlugin` coexistence), `forge-skills.spec.ts`, `command-skills.spec.ts`, and `skills-cli.spec.ts`.
   - Linux OS file-symlink tests (`scanner.spec.ts`).
   - Node S3 + Gate G2A (both OSes), Windows `verify-junctions.mjs`, and Windows Electron `ELECTRON_RUN_AS_NODE=1` S3.
3. Run `tsc -b apps/desktop` after `build:artifacts` and resolve any real errors (leave unrelated pre-existing `apps/desktop/src/main.ts:1677` lint issue explicitly tracked or fix in its own scoped change).
4. Execute a packaged Desktop smoke build (via `release.yml` workflow dispatch or approved local `package:win:x64:dir`) confirming all 5 `.wasm` files under `resources/grammars`, `resources/bin/forge-skills-engine`, `resources/skills`, and live startup against `resources/runtime/.../node.exe`.
5. Optionally add a real Loader-composition smoke test for `forge-skills` + `forge-memory-store` + `forge-code-graph` per `packages/AGENTS.md`.
6. Update Phase 4 docs (`forge-phase4-implementation-report.md`, `code-graph-evaluation.md`, `forge-current-state-audit.md`, `forge-roadmap.md`) to **COMPLETE** only after every required CI check passes.

**Acceptance Criteria**:
- Green CI runs on `ubuntu-latest` and `windows-latest` with zero skipped/mocked coexistence tests.
- Linux file-symlink escape/ignore/sensitive/oversized tests actually execute and pass.
- `tsc -b apps/desktop` exits `0` after `build:artifacts`.
- Packaged runtime check confirms offline `.wasm` grammar resolution and live startup.

---

## M2 — Phase 5: Persistent Project Memory Core

**Dependencies**: M1 (reuses `forge-memory-store` and `forge-code-graph` query APIs).
**Target Locations**:
- Extend `packages/storage/forge-memory-store/` with `schema_migrations` version `2` (memory entries, evidence links, FTS5 virtual table, episodes, staleness state).
- Add `packages/context/forge-memory/` (`@deepseek-ai/dsh-forge-memory`), mounted in `packages/bundle/base/cordis.patch.yml` after `forge-code-graph`.

**Tasks**:
1. Schema v2 migration in `forge-memory-store` keeping strict project isolation (`project_id` FK cascades) and WAL single-writer serialization.
2. Evidence-validated write path (`memory_remember`): accept only `file`, `commit`, `event`, or `user` sources; reject unverified claims; deduplicate semantically identical active entries; enforce secret-pattern + high-entropy redaction/rejection using shared secret utilities.
3. Read/delete tools (`memory_search`, `memory_forget`) registered on `ctx.tools` respecting `permission-presets` (`read-only` denies writes).
4. Hybrid retrieval under hard token budget (`<= 1,200` tokens memory, separate from `<= 600` tokens graph and `<= 2,500` tokens skills): FTS5 + depth-2 graph proximity (`ctx.forgeCodeGraph`) + recency + confidence/validity weighting, returning explicit retrieval trace metadata.
5. Staleness engine: detect stale memories via git diff + content hash on project open and `tools/post-execute` (file edit/rename/delete).
6. Deterministic turn episodes recorded at `agent/turn-stopping` (no extra LLM call required for baseline episode capture).
7. Independent `agent/pre-step` listener preserving Skills and Code Graph messages and `startsRequestSeries`.

**Acceptance Criteria**:
- Unit & integration tests cover: missing/invalid source rejection, secret rejection, deduplication, edit/rename/delete staleness transitions, token budget hard cap (including multibyte UTF-8), `read-only` write denial, fail-open behavior on corrupted/busy store, and 3-way coexistence (`forge-skills` + `forge-code-graph` + `forge-memory`).
- Real Loader-composition test verifies registration and disposal (HMR safety).

---

## M3 — Phase 5: Slash Commands & Gate G2 Verification

**Dependencies**: M2.
**Target Locations**:
- `packages/context/command-memory/` or command registrations under `packages/context/forge-memory/` / `packages/context/forge-code-graph/` on `ctx.commands` (`/memory`, `/index`).

**Tasks**:
1. Implement `/memory` (`status`, `search`, `forget`, `stale`, `episodes`) and `/index` (`status`, `run`, `full`) on `ctx.commands`.
2. Add Gate G2 real-repository end-to-end evaluation covering indexing speed, source-backed Q&A, staleness detection after real code edits, and fail-open resilience.
3. Record results in a new `docs/memory-evaluation.md` and update `docs/forge-current-state-audit.md`.

**Acceptance Criteria**:
- `/memory` and `/index` command tests pass via `ctx.commands.execute()`.
- Gate G2 passes on real repositories on both Windows and Linux CI with no fabricated metrics.

---

## M4 — Phase 6: Multi-Provider Matrix, Usage/INR Budgets & Model Router

**Dependencies**: M1 (independent of M2/M3).
**Target Locations**:
- `packages/llm/forge-usage/` (`@deepseek-ai/dsh-forge-usage`)
- `packages/llm/forge-model-router/` (`@deepseek-ai/dsh-forge-model-router`)
- Reuse `packages/llm/llm`, `packages/llm/llm-pi-ai`, `packages/llm/llm-retry`, and `packages/llm/token-meter`.

**Tasks**:
1. Run Spike S6 verifying tool-calling compatibility, error taxonomy (`RATE_LIMIT`, `QUOTA`, `CONTEXT_WINDOW_EXCEEDED`, `INVALID_CREDENTIAL`), and free-tier quotas across OpenRouter, Groq, Gemini, Ollama, xAI, and custom OpenAI-compatible gateways.
2. Build `forge-usage`: persistent `usage_log` (separate SQLite or `$DSH_HOME` domain store, no modification to session log format), user-configurable per-model price table, INR FX rate config, and 80%/100% daily/per-task spend warnings/gates.
3. Build `forge-model-router`: task-class routing (`simple_edit`, `plan`, `large_context`, `review`, `local_only`) with strict capability enforcement so rate-limit/quota fallbacks never drop required tool-calling, vision, or context-window capabilities.
4. Register `/usage` slash command on `ctx.commands`.

**Acceptance Criteria**:
- Tests prove INR calculation accuracy, 80% warning & 100% hard-stop behavior, non-degrading fallback (refuses to downgrade away from tool calling), and live `llm-replay` compatibility.
- Spike S6 results documented honestly (marking unconfigured providers `NOT TESTED`).

---

## M5 — Phase 6: MCP Templates & Connectors Integration

**Dependencies**: M4 (or parallel after M1).
**Target Locations**:
- `packages/mcp/forge-mcp-templates/` (`@deepseek-ai/dsh-forge-mcp-templates`)
- Reuse `packages/mcp/mcp-manager`, `packages/mcp/mcp-client`, `packages/mcp/mcp-resources`, and `packages/experimental/client-ui-connectors`.

**Tasks**:
1. Implement curated MCP connection templates and per-project `.forge/mcp.json` overlay sync into `ctx.mcpManager.register()` with `${credential:REF}` substitution and strict secret redaction.
2. Enable/wire `@deepseek-ai/dsh-client-ui-connectors` (or graduate required UI surface) in FORGE's Web/Desktop bundle configuration so users can manage custom MCP servers alongside templates.

**Acceptance Criteria**:
- Lifecycle tests verify registration, update, disposal, and credential substitution/redaction without writing plaintext secrets.
- Existing `apps/cli/tests/profile-mcp.spec.ts` and Connectors tests remain green.

---

## M6 — Phase 7: Unified Desktop, Web UI, and CLI Parity

**Dependencies**: M1, M3, M4, M5.
**Target Locations**:
- Extend `packages/api/remotes/` (or add `@Remote` endpoints directly on owning services, matching the `forgeSkillsRemote` pattern).
- Add browser panels under `packages/client/`: `ui-forge-memory/`, `ui-forge-code-graph/`, `ui-forge-usage/`, and MCP template picker integration (registered in `tsconfig.client.json`, `packages/bundle/web-app/package.json`, and `packages/bundle/web-app/cordis.patch.yml`).
- Extend `apps/cli/src/` with `forge memory`, `forge index`, `forge usage`, and `forge status` delegating to the shared runtime.

**Tasks**:
1. Expose read/write Typert `@Remote` contracts for Code Graph queries/reindex, Project Memory inspect/forget/search, Usage/INR dashboard + budget settings, and MCP templates.
2. Build focused `dsh.client` UI panels following `packages/client/AGENTS.md` (CSS Modules + `--dsw-*` tokens, narrow `./client` exports, locale-owned copy).
3. Add CLI parity commands sharing `$DSH_HOME` and per-project `memory.sqlite` with Web and Desktop.
4. Keep Desktop, Web, and CLI operating on one session store and one project DB with concurrent WAL read/write safety.

**Acceptance Criteria**:
- Remote contract tests, jsdom client slot specs, CLI parity tests, `pnpm run test:gui`, and multi-client concurrent DB test all pass.
- `pnpm run build:artifacts` and `tsc -b apps/desktop` exit `0`.

---

## M7 — Phase 8: Security Hardening, Gate G3 & Release Readiness

**Dependencies**: M6.
**Target Locations**: `packages/credentials/credentials-local/`, `tests/` / `benchmarks/`, `.github/workflows/`, `THIRD_PARTY_NOTICES.md`, `docs/user/`.

**Tasks**:
1. Implement macOS Keychain backend in `packages/credentials/credentials-local/src/os-keyring.ts` if macOS is a supported release target; verify live Windows Credential Manager (outside sandbox) and Linux `secret-tool` in CI.
2. Add pre-outbound secret redaction audit across LLM adapters, MCP calls, tools, and UI telemetry.
3. Build and execute automated security test suite: path traversal, symlink/junction escapes (Windows + Linux), prompt injection via memory/skills, untrusted skill script approval blocking, `read-only` mode write denial, and tampered skill vault checksum rejection.
4. Run **Gate G3** A/B evaluation across 5 TypeScript/Python repositories measuring real task quality, grounding, latency, and token overhead.
5. Regenerate and verify `THIRD_PARTY_NOTICES.md` (`pnpm run gen-third-party-notices` / `verify-third-party-notices`), including all Phase 3–7 npm and Rust dependencies.
6. Finalize cross-platform release workflow (`.github/workflows/release.yml`) for Windows/Linux installers (and macOS if targeted) and publish FORGE quickstart/user docs.

**Acceptance Criteria**:
- All Gate G3, security, unit, e2e, and cross-platform CI checks pass on real runners (`ubuntu-latest`, `windows-latest`, plus macOS if targeted).
- `verify-third-party-notices` passes.
- Zero critical/high security findings open; installers build, bundle all native/WASM assets, and pass smoke launch tests.
