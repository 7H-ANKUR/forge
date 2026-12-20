---
description: "Per-project isolated SQLite storage (`memory.sqlite`) for FORGE structural code graphs, symbol identity tracking, and future project memory."
kind: "package"
---

# @deepseek-ai/dsh-forge-memory-store

## Summary

`@deepseek-ai/dsh-forge-memory-store` provides an isolated, local-first SQLite store (`memory.sqlite`) keyed by the deterministic SHA-256 of each repository's canonical root path and normalized Git remote URL. It uses Node's built-in `node:sqlite` in WAL mode with foreign keys enabled, forward schema migrations, surrogate IDs (`files.id`, `symbols.id`), typed `graph_nodes` (`file`, `symbol`, `external_module`), and a single-writer serialized transaction queue that preserves concurrent WAL reads.

## Exports

- `ForgeMemoryStoreService` (`ctx.forgeMemoryStore`) — opens, caches, and disposes per-project `memory.sqlite` stores.
- `ProjectMemoryStore` — serialized transaction writer, incremental file/rename/symbol/relationship batch committer, and WAL query helper (`@deepseek-ai/dsh-forge-memory-store/src/store.ts`).
- `ForgeMemoryStoreError` — typed `HarnessError` subclass for project path, foreign database, corruption, and write failures.

## Model Experience

`forge-memory-store` does not directly inject prompts or tools into the model context window. It serves host-side persistence for `@deepseek-ai/dsh-forge-code-graph`, which exposes bounded query tools and pre-step codebase context to the agent.

## Known Limitations and Deferred Work

- Only schema v1 (Phase 4 structural code graph tables) is implemented; Phase 5 semantic memory, episodic notes, and vector/FTS memory tables are deferred until Phase 5.
- Network filesystems lacking shared-memory WAL support require configuring `journalMode: 'delete'`.
