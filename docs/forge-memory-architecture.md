# FORGE Phase 5.1 — Persistent Project Memory Architecture

## Overview

Phase 5.1 extends the existing isolated per-project SQLite database (`$DSH_HOME/forge-memory/projects/<sha256>/memory.sqlite`) inside `@deepseek-ai/dsh-forge-memory-store` (`packages/storage/forge-memory-store/`) through a forward versioned migration (`schema_migrations` version `2`). It does **not** create a second project database, does **not** touch upstream session persistence (`SESSION_FORMAT_VERSION` / `.segments/sessions.sqlite`), and does **not** expose model-facing agent tools, slash commands, UI panels, or Phase 6 features yet.

## Database Schema (Version 2)

Migration `v2` (`packages/storage/forge-memory-store/src/migrations.ts`) runs inside a `BEGIN IMMEDIATE ... COMMIT / ROLLBACK` transaction and upgrades existing Phase 4 `v1` databases in place while preserving all code-graph tables (`projects`, `files`, `symbols`, `external_modules`, `graph_nodes`, `relationships`, `index_jobs`, `index_versions`).

Database pragmas enforced by `openProjectMemoryDatabase()` (`src/schema.ts`):
- `PRAGMA journal_mode = WAL` (default, concurrent reads alongside serialized single-writer queue)
- `PRAGMA foreign_keys = ON`
- `PRAGMA recursive_triggers = ON` (ensures `ON DELETE CASCADE` from `projects` fires `AFTER DELETE` triggers cleaning `memory_entries_fts`)
- `PRAGMA synchronous = NORMAL`
- `PRAGMA busy_timeout = 5000`
- `PRAGMA application_id = 0x464D454D` (`"FMEM"`)

### Tables Added in v2

| Table / Virtual Table | Purpose | Key Constraints & Columns |
|---|---|---|
| `memory_entries` | Core semantic, decision, and episodic memory records | `category IN ('semantic', 'decision', 'episodic')`, `confidence BETWEEN 0.0 AND 1.0`, `validity_status IN ('active', 'superseded', 'invalidated', 'expired')`, `staleness_state IN ('fresh', 'stale', 'unknown')`, `origin_kind IN ('file', 'commit', 'event', 'user')`, `superseded_by_id REFERENCES memory_entries(id) ON DELETE SET NULL`, `provenance_json`, `fingerprint`, `verified_at`, `stale_reason`, `stale_detected_at`, `invalidated_at`, `invalidated_reason` |
| `memory_evidence` | Verified evidence items backing each memory record | `memory_id REFERENCES memory_entries(id) ON DELETE CASCADE`, `project_id REFERENCES projects(id) ON DELETE CASCADE`, `source_type IN ('file', 'commit', 'event', 'user')`, `source_ref`, `excerpt`, `line_start`, `line_end` (`CHECK line_end >= line_start`), `expected_content_hash`, `expected_commit`, `observed_at`, `metadata_json` |
| `memory_entries_fts` | SQLite FTS5 index (`porter unicode61`) synced by triggers | `memory_id`, `project_id`, `category` (`UNINDEXED`), `title`, `content`, `summary`, `tags_text` |

Indexes:
- `idx_memory_entries_active_fingerprint` (partial `UNIQUE` index on `(project_id, fingerprint) WHERE validity_status = 'active'`)
- `idx_memory_entries_project_cat_valid` on `(project_id, category, validity_status)`
- `idx_memory_entries_project_stale` on `(project_id, staleness_state, validity_status)`
- `idx_memory_entries_project_updated` on `(project_id, updated_at DESC)`
- `idx_memory_evidence_project_memory` on `(project_id, memory_id)`
- `idx_memory_evidence_source` on `(project_id, source_type, source_ref)`

## Evidence Backing & Anti-Hallucination Policy

Unverified model-generated statements are rejected at both TypeScript validation (`validateMemoryInput`, `validateMemoryEvidence`) and SQLite `CHECK` constraint layers:

1. Every memory entry requires at least one validated evidence item.
2. Permitted `source_type` values are strictly `file`, `commit`, `event`, and `user`. Model-only sources (e.g., `model`, `assistant`, `inferred`) throw `UNVERIFIED_MEMORY_SOURCE`.
3. Permitted provenance actors are `user`, `system`, `git`, and `agent-with-evidence`.
4. Per-source checks:
   - `file`: must be repository-relative (rejects absolute paths, null bytes, `..` traversal, and credential files such as `.env*`, `*.pem`, `*.key`, `id_rsa*`); validates positive integer `lineStart` and `lineEnd >= lineStart`.
   - `commit`: requires a valid hexadecimal Git commit SHA (`7`–`64` chars).
   - `event`: requires a non-empty structured event reference.
   - `user`: requires both a non-empty `sourceRef` and a non-empty `excerpt` quoting the explicit user statement.

## Duplicate Detection

Each memory entry computes a deterministic SHA-256 fingerprint (`computeMemoryFingerprint(category, content, scopeKey)`) over normalized `category`, lowercased slash-normalized `scopeKey`, and whitespace/punctuation-normalized `content`.

- The partial unique index prevents duplicate `active` entries per `(project_id, fingerprint)` while permitting historical `superseded`, `invalidated`, or `expired` records.
- `recordMemory()` returns `{ status: 'duplicate', entry, matchedBy: 'fingerprint', evidenceAdded }` when an active match exists, optionally merging distinct new evidence items when `mergeEvidenceOnDuplicate: true`.
- `supersedeMemory()` atomically marks the existing entry `superseded`, inserts the replacement, and sets `superseded_by_id` inside one `BEGIN IMMEDIATE` transaction.

## Secret-Pattern & High-Entropy Filtering

`src/secret-filter.ts` inspects every text field (`title`, `content`, `summary`, `scopeKey`, `tags`, `provenance.note`, `provenance.sessionId`, `evidence.sourceRef`, `evidence.excerpt`, `evidence.metadata`, `staleReason`, `invalidatedReason`) before persistence:

- **Known patterns**: PEM private key blocks, URI userinfo credentials, secret-named assignments (`API_KEY`, `SECRET`, `ACCESS_TOKEN`, `PASSWORD`, etc.), OpenAI-style `sk-*`, Google `AIza*`, GitHub `gh*`/`github_pat_*`, Slack `xox*`, AWS `AKIA`/`ASIA`, Bearer tokens, and JWTs.
- **Sensitive paths**: `.env*`, `.npmrc`, `.pypirc`, `credentials.json`, `service-account.json`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa*`, `*secret*.*`, `*credential*.*`.
- **Shannon high-entropy detector**: flags opaque mixed-character-class tokens (`length >= 20` with `>= 3` classes and entropy `>= 3.9`, or `length >= 32` with `>= 2` classes and entropy `>= 3.6`), while avoiding false positives on UUIDs, file paths, and pure hexadecimal Git commit SHAs.
- On match, writes fail with `ForgeMemoryStoreError('SECRET_DETECTED', ...)` reporting only rule identifiers — **never echoing the matched secret value**.

## Staleness Metadata & Project Isolation

- Staleness transitions are persisted via `markStale()`, `markFresh()`, and source-indexed `markStalenessBySource(sourceType, sourceRef, reason)` while preserving `verified_at`, `stale_reason`, and `stale_detected_at`.
- Validity transitions (`superseded`, `invalidated`) keep historical rows auditable and automatically exclude them from default `searchMemories()` queries (`activeOnly: true`).
- Every table carries `project_id REFERENCES projects(id) ON DELETE CASCADE`, every query/mutation/FTS join filters strictly by `this.store.identity.projectId`, and cross-project `projectId` guards or supersede attempts fail with `CROSS_PROJECT_REFERENCE`.

## Phase 5.2 — Deterministic Hybrid Memory Retrieval

Implemented in `packages/storage/forge-memory-store/src/hybrid-retrieval.ts` using zero LLM calls:

1. **SQLite FTS5 Search**: Queries `memory_entries_fts` (`porter unicode61`) strictly scoped by `project_id`, normalizing SQLite BM25 scores (`strength / (strength + 1)` in `[0, 1]`).
2. **Graph Proximity (hard-capped depth `<= 2`)**: Resolves seed files/symbols in `graph_nodes` and traverses `relationships` bidirectionally via a cycle-safe recursive CTE capped at `MAX_HYBRID_GRAPH_DEPTH = 2` (`hop 0 = 1.0`, `hop 1 = 0.65`, `hop 2 = 0.35`).
3. **Configurable Deterministic Ranking** (`DEFAULT_HYBRID_RANKING_WEIGHTS`):
   - `ftsWeight = 0.45`, `graphWeight = 0.25`, `recencyWeight = 0.10` (`30`-day half-life), `confidenceWeight = 0.10`, `freshnessWeight = 0.10`, `stalePenalty = 0.25`.
   - Deterministic tie-breaking: `finalScore` desc → `verifiedAsCurrent` (`true` first) → `updatedAt` desc → `id` asc.
4. **Truthfulness & Staleness Guard**:
   - Default queries exclude `stale`, `superseded`, `invalidated`, and `expired` entries.
   - Explicit opt-in (`includeStale: true` / `includeInactive: true`) marks entries `verifiedAsCurrent: false`, applies `stalePenalty`, and places them under a separate `Unverified / Stale Memory (do not treat as current truth without re-checking)` section in `formatBoundedMemoryContext()`.
5. **Duplicate Suppression & Hard Token Budgets**:
   - Deduplicates by canonical `fingerprint` keeping the highest-ranked entry and tracks `duplicatesSuppressed` in `trace`.
   - Enforces conservative UTF-8-aware ceilings via `estimateContextTokens()`: `DEFAULT_MEMORY_TOKEN_BUDGET = 1200`, `DEFAULT_CODE_GRAPH_TOKEN_BUDGET = 600`, and `DEFAULT_COMBINED_TOKEN_BUDGET = 1800` (`assembleCombinedContext()`).
   - Every returned item exposes `id`, `category`, `evidence`, `confidence`, `updatedAt`, `validityStatus`, `stalenessState`, `verifiedAsCurrent`, `matchedBy`, and full `score` breakdown.

### Labeled Retrieval Evaluation (`eval/memory-retrieval-dataset.json`)

Measured deterministically via `packages/storage/forge-memory-store/tests/hybrid-retrieval.spec.ts` (`10` queries across `14` entries including stale and invalidated traps, `12` files, `8` graph edges):

| Metric | Measured Value |
|---|---|
| Queries evaluated | `10` |
| Ideal-normalized `Precision@5` (`relevantReturned / min(5, \|relevant\|)`) | `1.0000` (`100%`) |
| `Hit@5` | `1.0000` (`100%`) |
| Stale or invalidated leaks (default retrieval) | `0` |

*Note: This small synthetic regression dataset verifies ranking, depth-2 expansion, and zero stale/inactive leakage. Real-repository evaluation remains scheduled under Gate G2 / Gate G3.*

## Phase 5.3 — Memory Agent Integration (`@deepseek-ai/dsh-forge-memory`)

Implemented in `packages/context/forge-memory/` and registered in `packages/bundle/base/cordis.patch.yml` (`forge-skills` → `forge-memory-store` → `forge-code-graph` → `forge-memory`), `tsconfig.base.json`, `tsconfig.host.json`, and `packages/bundle/base/package.json`. Reuses the existing Cordis runtime and `AgentLoop` with zero second agent runtime.

- **Tools (`src/tools.ts`, registered on `ctx.tools`)**:
  - `memory_remember`: validates non-empty evidence (`file`, `commit`, `event`, `user`), rejects unverified/model-only claims, blocks secrets/high-entropy tokens and instruction overrides, detects duplicates, and cites stored evidence back to the model.
  - `memory_search`: deterministic hybrid FTS5 + depth-2 graph search exposing `id`, `category`, `confidence`, `updatedAt`, `validityStatus`, `stalenessState`, `verifiedAsCurrent`, `matchedBy`, `graphHops`, `score`, and `evidence`.
  - `memory_forget`: reversible `invalidate` (default, auditable) or permanent `delete` (approval-gated).
- **Policy & Approval Gates (`src/policy.ts`, `tools/pre-execute`)**:
  - Immediately **denies** (`kind: 'deny'`) instruction/system-override attempts (`ignore previous instructions`, `override system prompt`, `disable sandbox/approval`, `danger-full-access`, `<system>` / `<system-reminder>` / `<developer>` tag spoofing).
  - Requests user **approval** (`kind: 'ask'`) for low-confidence writes (`< 0.70`), `decision` entries lacking explicit `user`/`commit` evidence, sensitive security/permission/credential topics, and permanent `memory_forget(mode: 'delete')`.
- **Bounded `agent/pre-step` Retrieval (`src/pre-step.ts`)**:
  - Reads only `source.kind === 'user'` messages (never polling injected Skills or Code Graph text), enforces `maxMemoryTokens = 1200` and `maxCombinedTokens = 1800` alongside `forge-code-graph-context`, preserves `startsRequestSeries`, sanitizes XML-like tags, and wraps output with a non-override reference-data preamble.
- **Deterministic `agent/turn-stopping` Episodes (`src/episodes.ts`)**:
  - Accumulates committed `session/event` entries incrementally (zero deprecated full-session snapshots, zero LLM calls) and persists one `episodic` entry per completed turn backed by `event` evidence `session:<agentId>/turn:<turn>`, scrubbing secret-bearing text and failing open so turn closure is never disrupted.

## Internal Services & Repository Interface

- `ProjectMemoryRepository` (`src/memory-repository.ts`) implements `ProjectMemoryRepositoryContract` over `ProjectMemoryStore` and is exposed via `ctx.forgeMemoryStore.openMemoryRepository(rootPath, remoteUrlOverride?)` and direct package export.
- `retrieveHybridMemories`, `formatBoundedMemoryContext`, `assembleCombinedContext`, and `estimateContextTokens` are exported directly from `@deepseek-ai/dsh-forge-memory-store`.
- `ForgeMemoryService` (`ctx.forgeMemory`) in `@deepseek-ai/dsh-forge-memory` owns agent tool registration, approval gates, pre-step context, and episodic turn capture.
- Deferred to subsequent milestones: automated git-diff/edit staleness watcher, `/memory` + `/index` slash commands, Gate G2 real-repository evaluation, UI panels, and Phase 6 features.
