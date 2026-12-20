# FORGE Phase 4 — Codebase Intelligence Engine Architecture

## System Architecture

FORGE's Codebase Intelligence Engine builds a persistent, incrementally updated, origin-tracked structural code graph per project using `web-tree-sitter` WASM AST parsing, a bounded `node:worker_threads` parser pool, a serialized single-writer `node:sqlite` WAL coordinator, deterministic symbol resolution, recursive-CTE SQLite graph traversal, and native Cordis `ctx.tools` + `agent/pre-step` integration.

```text
  Workspace Files (.ts/.tsx/.js/.jsx/.py)
           |
           v
  Scanner (gitignore + secret file filter + symlink containment + SHA-256 diff + safe rename check)
           |
           v  [changed/new files only]
  Bounded Parser Worker Pool (node:worker_threads + web-tree-sitter WASM, ZERO SQLite writes)
           |
           v  [structured AST payloads with in-source secret redaction]
  Serialized Single-Writer Coordinator (Host transaction queue + Cross-file Symbol Resolver)
           |
           v  [short BEGIN IMMEDIATE batches]
  Per-Project memory.sqlite ($DSH_HOME/projects/<sha256(root+remote)>/memory.sqlite)
           |
           +---> Concurrent Read Queries (Recursive CTEs: deps, impact, path, boundaries, cycles)
           +---> ctx.tools (graph_find, graph_deps, graph_impact)
           +---> agent/pre-step (<forge_code_context> coexisting with FORGE Skills Router)
```

## Database Schema (`memory.sqlite`)

Each project owns an isolated `memory.sqlite` file identified by `sha256(canonicalRootPath + '\n' + normalizedRemoteUrl)` using `node:sqlite` (`DatabaseSync`), `PRAGMA journal_mode = WAL`, `PRAGMA foreign_keys = ON`, `PRAGMA application_id = 0x464F4747` (`FOGG`), and `schema_version` (`SCHEMA_VERSION = 1`). Phase 4 stores structural graph tables only, leaving clean migration space for Phase 5 memory tables.

### Typed Graph Node & Edge Model

To represent **file-to-file** imports (`auth.ts -> database.ts`), **file-to-external-module** imports (`auth.ts -> express`), and **symbol-to-symbol** calls/inheritance (`authenticateUser -> validateCredentials`) uniformly without inserting fake symbols into `symbols`, every addressable entity owns a row in `graph_nodes` backed by its concrete domain table (`files`, `symbols`, or `external_modules`).

| Table | Purpose | Key Columns |
|---|---|---|
| `schema_version` | Monotonic migration tracking | `version`, `applied_at` |
| `projects` | Project identity and indexed commit metadata | `id`, `canonical_root`, `remote_url`, `project_hash`, `indexed_commit`, `created_at`, `updated_at` |
| `files` | Tracked workspace source files with surrogate `id` | `id`, `project_id`, `relative_path`, `language`, `content_hash`, `file_size`, `parse_status`, `parser_version`, `last_indexed_at` |
| `symbols` | Meaningful AST declarations using surrogate `id` + logical key `(project_id, file_id, symbol_type, qualified_name)` | `id`, `project_id`, `file_id`, `name`, `qualified_name`, `symbol_type`, `parent_symbol_id`, `signature`, `start_line`, `end_line`, `start_column`, `end_column`, `visibility` |
| `external_modules` | First-class external dependency nodes (`express`, `react`, `pytest`) without fake symbol rows | `id`, `project_id`, `specifier`, `package_name`, `ecosystem`, `created_at` |
| `graph_nodes` | Unified typed node index (`'file' | 'symbol' | 'external_module'`) with cascading deletes | `id`, `project_id`, `node_kind`, `ref_id`, `label`, `file_id` |
| `relationships` | Directed typed edges between `graph_nodes` with strict origin classification | `id`, `project_id`, `source_node_id`, `target_node_id`, `relationship_type`, `edge_origin`, `resolution_status`, `confidence`, `evidence`, `source_file_id`, `start_line`, `end_line` |
| `index_jobs` | Indexing run state for interruption recovery and metrics | `id`, `project_id`, `status`, `started_at`, `completed_at`, `files_discovered`, `files_processed`, `files_skipped`, `files_failed`, `symbols_extracted`, `relationships_extracted`, `error_summary` |
| `index_versions` | Parser and graph version audit records | `id`, `project_id`, `indexed_commit`, `parser_version`, `graph_version`, `completed_at` |

## Stable Symbol Identity & Safe Rename Handling

1. **Surrogate IDs + Natural Keys**: Files use surrogate IDs (`file:<uuid>`) with `UNIQUE(project_id, relative_path)`. Symbols use surrogate IDs (`sym:<uuid>`) keyed logically by `UNIQUE(project_id, file_id, symbol_type, qualified_name)` when unambiguous inside a file. Re-indexing an edited file reconciles existing symbols in place so unchanged symbols keep their surrogate IDs and incoming references remain valid.
2. **Strict Unique-Hash Rename Detection**: A deleted path `oldPath` and added path `newPath` pair as a rename **only** when the SHA-256 `content_hash` appears in **exactly one** deleted file and **exactly one** added file and `file_size >= 64` bytes (preventing identical small boilerplate/empty files from ever being misclassified as renames).
3. **In-Place Path Migration**: On a confirmed rename, `files.relative_path` updates atomically inside the writer transaction, preserving `files.id`, every child `symbols.id`, and every incoming relationship edge before re-resolving dependent module import targets.

## Concurrency & Single-Writer Coordination

- **Parser Workers Never Write to SQLite**: Worker threads in `node:worker_threads` handle CPU-bound `web-tree-sitter` WASM parsing, AST extraction, and secret redaction only, returning structured extraction payloads to the host coordinator.
- **Serialized Host Writer**: A single async write queue on the host commits extraction batches via short `BEGIN IMMEDIATE ... COMMIT` transactions and cross-file symbol resolution passes.
- **Non-Blocking Reads & Recovery**: SQLite WAL mode lets `graph_find`, `graph_deps`, and `graph_impact` read committed snapshots concurrently. Any `index_jobs` row left in `running` state after crash triggers safe reconciliation against file hashes without duplicating graph nodes.

## Security & In-Source Secret Redaction

1. **Filesystem Scanning**: Enforces canonical project root containment, rejects symlink escapes outside project root, skips binary and oversized files, respects `.gitignore` + `.git/info/exclude`, and excludes `.env*`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa*`, `*credentials*`, and `*secret*` configuration files.
2. **In-Source Secret Scrubbing**: Even valid `.ts`/`.js`/`.py` source files can contain accidental literals such as `const API_KEY = "sk-..."`. Every extracted signature, type hint, evidence excerpt, tool result, and debug log runs through `redactSourceSecrets()`, replacing credential patterns (`sk-*`, `AIza*`, `ghp_*`, PEM blocks, URI userinfo credentials, and literals assigned to secret-named identifiers) with `[REDACTED_SECRET]` while keeping structural symbol names intact.

## Graph Data Model & Edge Origin

- **`EXTRACTED`** (`resolution_status = 'exact'`, `confidence = null`): Directly established by AST syntax and deterministic resolution (`DEFINES`, `IMPORTS`, `EXPORTS`, `EXTENDS`, `IMPLEMENTS`, statically resolved `CALLS`).
- **`INFERRED`** (`resolution_status = 'heuristic' | 'unresolved' | 'ambiguous'`, `confidence = 0..1`): Dynamic calls, multi-target ambiguous call names, or evidence-backed test associations (`TESTS_SUGGESTED`). Inferred edges are never silently upgraded to exact facts.

## Coexistence with Phase 3 Skills Engine & Agent Loop

Both `@deepseek-ai/dsh-forge-skills` and `@deepseek-ai/dsh-forge-code-graph` subscribe independently to the Cordis `agent/pre-step` waterfall (`await next()`). Each plugin preserves existing `decision.messages` and `startsRequestSeries` flags and appends its own durably source-tagged `UserMessage` (`forge-skills-notice` / `skill-invocation` alongside `forge-code-graph-context`). Token budgets remain isolated (`2,500` skills + `600` graph context), neither overwrites the other, and all injected model context is persisted in session history for deterministic `llm-replay` tests.
