---
description: "FORGE Usage Tracking and INR Budget Engine (`ctx.forgeUsage`): SQLite usage ledger, configurable multi-unit pricing, INR FX conversion, retry deduplication, and 80%/100% budget alerts."
kind: "package"
---

# @deepseek-ai/dsh-forge-usage

## Summary

`@deepseek-ai/dsh-forge-usage` records per-request prompt and completion tokens across providers, models, tasks, sessions, and projects inside an isolated `$DSH_HOME/forge-usage/usage.sqlite` database. It distinguishes measured provider costs from estimated costs, supports configurable pricing units and INR exchange rates, prevents double-counting across retries via idempotency keys, never assumes consumer subscriptions include free API credits, never stores credentials, and emits deduplicated 80%/100% budget notifications across daily, per-task, and project scopes.

## Exports

- `ForgeUsageService` (`ctx.forgeUsage`) — Cordis service exposing `recordUsage`, `usageLog`, `usageSummary`, budget checks, and alert subscriptions.
- `UsageLedgerStore` — WAL-mode SQLite ledger with forward migrations.
- `calculateUsageCost` / `convertToInr` — deterministic decimal-safe pricing and FX conversion helpers.

## Model Experience

When `ctx.tools` is mounted, models may inspect read-only `usage_log` and `usage_summary` tools. When `ctx.commands` is mounted, users may run `/usage` commands. No credentials are ever returned or stored in usage records.

## Known Limitations and Deferred Work

- Usage Dashboard UI panels and Typert `@Remote` endpoints are deferred to Phase 7.
- Live exchange-rate network fetching is intentionally omitted; exchange rates remain explicitly configurable and offline-safe.
