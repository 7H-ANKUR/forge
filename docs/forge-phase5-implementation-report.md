# FORGE Phase 5 — Persistent Project Memory Implementation Report

This report records the completed end-to-end backend and UI implementation for FORGE Phase 5 (Persistent Project Memory), keeping Phase 3 Skills Engine and Phase 4 Code Graph intact.

## 1. Screens & Navigation Implemented

Mounted inside the existing FORGE workspace (`@deepseek-ai/dsh-client-ui-forge-memory`) via `sidebar.panellist` (`id: 'forge-memory'`), `main` (`key: 'forge-memory'`), and `conversation.input.dock` (`id: 'forge-session-memory'`), without duplicating the workspace shell:

1. **Memory Overview** — live project counts (`total`, `semantic`, `decision`, `episode`, `valid`, `stale`, `needs_verification`, `invalidated`), last updated / last verified timestamps, memory status indicator, stale-memory warning banner, quick actions (Search, Add memory manually, Open all memories, Review stale), and recent activity feed (`created`, `updated`, `verified`, `marked_stale`, `needs_verification`, `invalidated`, `forgotten`).
2. **All Memories (Main Inspector)** — natural-language search bar hitting `remote.forgeMemory.search`, transparent retrieval scoring traces (`FTS`, `Graph`, `Recency`, `Confidence`, `Validity`, `matchedViaGraph`), filters (`Type`, `Validity`, `Source`), sort (`recent`, `oldest`, `confidence_desc`, `confidence_asc`, `verified_recent`), and compact memory cards.
3. **Decisions** — filtered view surfacing rationale, alternatives considered, trade-offs, related files, evidence, date, and validity.
4. **Project Knowledge** — semantic memory view sharing the inspector and details drawer.
5. **Episodes** — chronological timeline showing event title/summary, timestamp, session ID, related files, and evidence.
6. **Memory Settings** — per-project settings wired to `remote.forgeMemory.updateSettings` (`autoCapture`, `enableRetrieval`, `reviewBeforeSave`, `tokenBudget` default `1200`, `maxResults` default `8`).
7. **Memory Details Drawer** — full content, ID, type, timestamps, confidence, validity status, staleness reason, rationale/alternatives/trade-offs, related files/symbols, full evidence records (`sourceType`, `reference`, line range, `gitCommit`, `excerpt`, verified/unverified/stale badges), missing-evidence warning, and actions (`Re-check evidence`, `Mark for review`, `Forget memory`).
8. **Add Memory Modal** — validated creation form supporting optional evidence references, client-side required-field validation, submitting state, backend error display, and `rejectedEvidence` warnings.
9. **Forget Confirmation Modal** — displays memory title and ID, explains permanent deletion, cancels cleanly without deleting, and updates UI only after backend confirmation.
10. **SessionMemoryDock** — compact chat composer dock strip displaying retrieved memory count, token budget (`used/limit tok`), and clickable chips navigating directly to the referenced memory detail.

## 2. Packages & Components

- **Storage (`packages/storage/forge-memory-store/`):** upgraded `memory.sqlite` to `schema_version = 2` adding `memories`, `memories_fts` (`porter unicode61` FTS5 + insert/delete/update triggers), `memory_evidence`, `memory_activity`, and `memory_settings`.
- **Host Service (`packages/context/forge-memory/`):** `ForgeMemoryService` (`@deepseek-ai/dsh-forge-memory`), `secrets.ts`, `evidence.ts`, `retrieval.ts`, `tools.ts` (`memory_remember`, `memory_search`, `memory_forget`), `commands.ts` (`/memory`, `/index`), and `pre-step.ts` (coexists on `agent/pre-step` alongside Phase 3 `forge-skills` and Phase 4 `forge-code-graph`).
- **Remote Assembly (`packages/api/remotes/`):** mounted `forgeMemoryRemote`, re-exported DTO types, and added `forge-memory/changed` to `API_REMOTE_FORWARDED_EVENTS`.
- **Endpoint Access Classification (`packages/experimental/liveshare/src/endpoint-classification.ts`):** classified all 10 `forgeMemory/*` endpoints as `owner-only`.
- **Client UI (`packages/client/ui-forge-memory/`):** `MemoryPage.tsx`, `MemoryPage.module.css`, `SessionMemoryDock.tsx`, `SessionMemoryDock.module.css`, `MemoryPanelIcon.tsx`, `store.ts`, `locales.ts`, `index.ts`, and `README.md`.
- **Workspace Wiring:** registered in `packages/bundle/base/`, `packages/bundle/web-app/`, `tsconfig.base.json`, `tsconfig.host.json`, `tsconfig.client.json`, `packages/client/README.md`, `packages/context/README.md`, and `.github/workflows/ci.yml`.

## 3. Remote APIs (`ctx.remote.forgeMemory`)

- `overview(projectRoot)` — live counts, timestamps, recent activity, and settings.
- `list(projectRoot, filter?)` — filtered and sorted memory list.
- `get(projectRoot, memoryId)` — full memory detail with all evidence records.
- `search(projectRoot, query, limit?)` — hybrid FTS5 + depth-2 Code Graph proximity search with token budget and scoring trace.
- `remember(projectRoot, input)` — secret-scrubbed, evidence-validated, deduplicated memory write returning `rejectedEvidence`.
- `forget(projectRoot, memoryId)` — permanent deletion from the active project store.
- `recheckStale(projectRoot, memoryId?)` — file SHA-256 and local git commit freshness checks.
- `markForReview(projectRoot, memoryId, reason?)` — explicit `needs_verification` transition.
- `updateSettings(projectRoot, patch)` — persists per-project memory configuration.
- `sessionMemoryState(sessionId)` — retrieved memories and token budget used in the active session.

## 4. Security & Evidence Guarantees

- **Secret Protection:** `redactMemorySecrets` scrubs token patterns, PEM blocks, URI credentials, secret assignments, and high-entropy literals (while preserving hex SHAs/UUIDs) on write and read.
- **No Fabricated Evidence:** file paths are canonicalized against the workspace root and hashed via SHA-256; git commits are checked via `git rev-parse --verify`; fake or missing references are never marked verified and are surfaced in `rejectedEvidence`; user notes default to unverified (`needs_verification`).
- **Owner-Only Access:** all 10 `forgeMemory/*` Remote endpoints are classified `owner-only`.
- **Strict Design Tokens:** CSS modules use `--dsw-alias-*` / `--dsw-specific-*` tokens and `color-mix()` only (verified by `color-tokens.client.spec.ts`).

## 5. Verification Results

- **Typert Codegen:** `generate-typert.ts` passed (`57` artifacts for `57` packages in `15.7s`).
- **Storage Tests (`memory-store.spec.ts`):** `6/6` passed (`340ms`).
- **Backend & 3-Way Coexistence Tests (`forge-memory.spec.ts`):** `2/2` passed (`5.80s`), confirming simultaneous coexistence of Phase 3 `forge-skills`, Phase 4 `forge-code-graph`, and Phase 5 `forge-memory` on `agent/pre-step`.
- **Client UI Tests (`memory-page.client.spec.tsx`):** `9/9` passed (`545ms`).
- **Theme Token Tests (`color-tokens.client.spec.ts`):** `4/4` passed (`1.73s`).
- **Regression Suites:** `forge-skills` (`6/6` passed) and `forge-code-graph/agent-integration` (`2/2` passed).
- **Lint (`oxlint`):** `0` warnings, `0` errors across `28` files.
- **Workspace Constraints (`check-workspace-constraints.ts`):** passed (`exit 0`).
- **Typecheck (`pnpm run typecheck`):** `5/5` gates passed (`0` failed, `0` skipped in `96.53s`).
- **Production Artifacts (`pnpm run build:artifacts`):** `9/9` gates passed (`0` failed, `0` skipped in `69.98s`; `467` client artifacts recorded).

## 6. Known Limitations

- **Evidence Navigation:** file paths, line ranges, and commit hashes render clearly in the Details drawer, but inline click-to-open directly inside the code preview sidebar is deferred.
- **Localization:** only English (`en`) copy is shipped in this phase; `zh` mirrors `en` to satisfy the workspace locale registration contract.
- **Visual Screenshots:** automated browser screenshot capture is not executed inside Vitest; UI flows were verified via `@testing-library/react` interaction tests and theme token checks.
- **Pre-existing Repo Issue:** `verify-cli-help` timing out with `SIGKILL` on Windows (`headless --help`) predates Phase 5 and was not altered.
