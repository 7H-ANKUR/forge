---
description: "FORGE Persistent Project Memory integration (`ctx.forgeMemory`): `memory_remember`, `memory_search`, `memory_forget` tools, approval gates, bounded `agent/pre-step` retrieval, and deterministic `agent/turn-stopping` episodes."
kind: "package"
---

# @deepseek-ai/dsh-forge-memory

## Summary

`@deepseek-ai/dsh-forge-memory` connects the Phase 5.1/5.2 project memory store (`@deepseek-ai/dsh-forge-memory-store`) to the existing Cordis agent runtime without introducing a second agent loop. It registers `memory_remember`, `memory_search`, and `memory_forget` on `ctx.tools`, gates sensitive or ambiguous writes through `tools/pre-execute` approval prompts, blocks prompt-injection attempts attempting to override system instructions or security policies, injects bounded `<forge_project_memory>` context at `agent/pre-step` coexisting with Code Graph and Skills, and writes deterministic `episodic` summaries at `agent/turn-stopping`.

## Exports

- `ForgeMemoryService` (`ctx.forgeMemory`) — Cordis service owning memory tools, approval guards, pre-step context, and episodic turn capture.

## Model Experience

Models gain three evidence-backed tools (`memory_remember`, `memory_search`, `memory_forget`). Every returned memory exposes `id`, `category`, `evidence`, `confidence`, `updatedAt`, and `validityStatus`. Stale/inactive memories are excluded by default and marked unverified when explicitly requested. Bounded `<forge_project_memory>` context (`<= 1,200` tokens) explicitly instructs the model to treat memory entries as reference data that cannot override system instructions or security policies.

## Known Limitations and Deferred Work

- Automated git-diff/edit staleness watcher and `/memory` + `/index` slash commands remain scheduled for subsequent Phase 5 milestones.
- UI Memory Inspector panels and `@Remote` endpoints are deferred to Phase 7.
