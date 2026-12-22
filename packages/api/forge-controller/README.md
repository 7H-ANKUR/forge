---
description: "FORGE Unified Typert @Remote API (`@deepseek-ai/dsh-api-forge-controller`) coordinating existing Cordis services across Desktop, Web, and CLI without duplicating instances."
kind: "package"
---

# @deepseek-ai/dsh-api-forge-controller

## Summary

`@deepseek-ai/dsh-api-forge-controller` exposes FORGE subsystems through the existing Typert `@Remote` architecture while strictly reusing mounted Cordis service singletons:

- `forge` — runtime status, shared project configuration (`.forge/project.json`), delegating Skills overview/search/mode helpers, long-running indexing jobs with progress streaming & cancellation, and coordinated shutdown.
- `forgeCodeGraph` — symbol search, dependency/impact/path queries, module boundaries, cycle detection, architecture summary, indexing triggers, and file watcher controls.
- `forgeMemory` — evidence-backed remember/search/forget, Git reconciliation, deduplication/cleanup, and stats.
- `forgeModelRouter` — capability registry, `ctx.llm` discovery sync, task classification, routing, non-degrading fallback selection, project overrides, and provider health.
- `forgeUsage` — usage recording, `usage_log`, `usage_summary`, budget checks, pricing/FX/budget configuration, and live 80%/100% alert streaming.
- `forgeMcp` — template discovery/install, per-project presets, enable/disable, restart, redacted health checks, credential readiness, and server listing over `ctx.mcpManager` and `ctx.forgeMcpTemplates`.

The existing `ForgeSkillsService` continues to own its own `forgeSkills` `@Remote` namespace with zero duplication.

## Known Limitations and Deferred Work

- Application UI panels consuming these Remote namespaces are deferred to Phase 7.2+.
- Run Typert host/remote codegen when wiring generated `ctx.remote.*` clients into frontend bundles.
