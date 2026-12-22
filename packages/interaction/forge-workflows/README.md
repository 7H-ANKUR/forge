---
description: "FORGE Phase 7.3 Native Agent Workflow System (`ctx.forgeWorkflows`): reusable bounded execution primitives, approval gates, SQLite persistent scheduler, and native commands."
kind: "package"
---

# @deepseek-ai/dsh-forge-workflows

## Summary

`@deepseek-ai/dsh-forge-workflows` implements native FORGE agent workflows on top of the existing Cordis runtime:

- **Primitives**: `BoundedWorkflowRunner` with step limits, retry policies, `AbortSignal` cancellation, approval checkpoints, progress snapshots, and event emission.
- **`/goal`**: outcome-driven execution with generated plan, explicit acceptance criteria, bounded retries, approval checkpoints, cancellation, and verified completion gating (never claims completion with unverified criteria).
- **`/grill-me`**: interactive requirement discovery asking strictly one question at a time, flagging ambiguity and contradictory assumptions, and finalizing a structured specification.
- **`/browser`**: controlled browser automation workflow with isolated sessions, URL scheme safety, console/network error capture, screenshot hooks, and mandatory approval for sensitive actions (Playwright-compatible adapter interface).
- **`/schedule`**: WAL-mode SQLite persistent scheduler (`$DSH_HOME/forge-workflows/schedules.sqlite`) with restart recovery, status tracking, cancellation, notifications, execution permissions, and retry policies.
- **`/plan`**, **`/swarm`**, **`/btw`**, **`/automation`**: built directly on the shared workflow primitives.
