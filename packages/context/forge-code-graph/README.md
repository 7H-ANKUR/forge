---
description: "FORGE Codebase Intelligence Engine (`ctx.forgeCodeGraph`): Tree-sitter WASM structural code graph, incremental indexing, recursive-CTE queries, read-only graph tools, and bounded `agent/pre-step` context."
kind: "package"
---

# @deepseek-ai/dsh-forge-code-graph

## Summary

`@deepseek-ai/dsh-forge-code-graph` indexes TypeScript, TSX, JavaScript, and Python repositories into isolated per-project `memory.sqlite` stores using offline Tree-sitter WASM parsers in bounded `node:worker_threads` workers and a serialized host writer. It tracks `EXTRACTED` vs `INFERRED` edge origin and resolution certainty, redacts in-source secrets, registers `graph_find`, `graph_deps`, and `graph_impact` tools, and injects bounded structural context during `agent/pre-step` alongside FORGE Skills.

## Exports

- `ForgeCodeGraphService` (`ctx.forgeCodeGraph`) — manages per-workspace incremental indexing, graph queries, file watching, tools, and `agent/pre-step` context.
- `ForgeCodeGraphError` — typed error for missing grammars, worker failures, cancellation, and workspace boundary enforcement.

## Model Experience

Models receive three read-only graph inspection tools (`graph_find`, `graph_deps`, `graph_impact`) whose outputs distinguish `EXTRACTED` vs `INFERRED` edges and scrub detected credential literals, plus a bounded `<forge_code_context>` summary on `agent/pre-step` capped under ~600 tokens.

## Known Limitations and Deferred Work

- Phase 4 supports TypeScript, TSX, JavaScript, and Python; additional languages (Rust, Go) and semantic/episodic project memory (Phase 5) are deferred.
- Dynamic metaprogramming, reflection, and unresolvable third-party dynamic imports are recorded as `unresolved` or omitted rather than guessed as `exact`.
