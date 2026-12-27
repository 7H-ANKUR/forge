---
description: "Browser workspace panel and conversation composer dock for FORGE Phase 5 Persistent Project Memory."
kind: "package"
---

# ui-forge-memory

## Summary

`@deepseek-ai/dsh-client-ui-forge-memory` registers the **Memory** panel inside the FORGE workspace (`sidebar.panellist` and `main`) plus a compact `conversation.input.dock` strip (`SessionMemoryDock`). It provides Overview, All Memories inspector with hybrid search and retrieval scoring traces, Decisions, Project Knowledge (semantic), Episodes timeline, Memory Settings, a Memory Details drawer with evidence verification badges, an Add Memory modal, and a Forget confirmation modal backed directly by `ctx.remote.forgeMemory`.

## Exports

- `.` — empty host registration stub (`apply`).
- `./client` — browser plugin (`inject`, `apply`, `PANEL_ID`), `MemoryPage`, `SessionMemoryDock`, `ForgeMemoryController`, `classifyMemoryError`, and `ctx.forgeMemoryNavigation`.

## Model Experience

No model-facing prompt text is owned by this package. It surfaces the memories retrieved by `@deepseek-ai/dsh-forge-memory` on `agent/pre-step` via `SessionMemoryDock` and lets developers inspect, verify, add, or forget records in the active project's isolated `memory.sqlite` database.

## Known Limitations and Deferred Work

- Evidence references are displayed as text with line ranges and commit hashes; inline click-to-open directly inside the code preview sidebar is deferred.
- Only the English locale (`en`) copy is shipped in this phase (`zh` currently mirrors `en` to satisfy the locale registration contract).
- Browser-side visual screenshot capture is not automated inside Vitest unit runs; UI behavior is verified through `@testing-library/react` interaction tests and theme token tests.
