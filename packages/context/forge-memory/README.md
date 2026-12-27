---
description: "FORGE Phase 5 Persistent Project Memory (`ctx.forgeMemory`, `ctx.remote.forgeMemory`): evidence-backed memories, hybrid FTS5 + code graph retrieval, stale detection, turn episodes, `/memory` & `/index` commands, and bounded `agent/pre-step` integration."
kind: "package"
---

# @deepseek-ai/dsh-forge-memory

## Summary

`@deepseek-ai/dsh-forge-memory` persists semantic facts, architectural decisions, and development episodes per repository inside `memory.sqlite` (schema v2 of `@deepseek-ai/dsh-forge-memory-store`). It validates submitted file and Git commit evidence, redacts hardcoded secrets and high-entropy tokens, performs hybrid FTS5 + depth-2 Code Graph retrieval under a configurable token budget (default `1,200` tokens), detects stale evidence on project open and file edits, and exposes `memory_remember`, `memory_search`, `memory_forget`, `/memory`, `/index`, and `remote.forgeMemory.*`.

## Exports

- `ForgeMemoryService` (`ctx.forgeMemory`) — Typert Remote service owning memory CRUD, hybrid search, staleness checks, turn episodes, and per-project settings.

## Model Experience

Models gain three project-scoped tools (`memory_remember`, `memory_search`, `memory_forget`) and bounded `<forge_project_memory>` context injected during `agent/pre-step` alongside Phase 3 Skills and Phase 4 Code Graph without modifying session logs or the agent loop.

## Known Limitations and Deferred Work

- High-entropy secret detection uses deterministic pattern + Shannon entropy heuristics; semantic embedding search is intentionally out of scope for Phase 5.
- Automatic turn episodes capture tool execution summaries without calling an external LLM.
