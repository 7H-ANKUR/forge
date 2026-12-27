---
description: "FORGE Phase 6 Model Hub: cloud/local provider registry, runtime discovery, intelligent routing, model profiles, INR usage ledger, and budget enforcement."
kind: "package"
---

# forge-model-hub

## Summary

`@deepseek-ai/dsh-forge-model-hub` layers provider-independent orchestration on top of `ctx.llm` without replacing the agent loop, `dsh-llm-pi-ai`, or `ui-model-selection`. It ships a structured cloud and local runtime catalog, live discovery for Ollama, LM Studio, vLLM, llama.cpp, and OpenAI-compatible endpoints, SQLite persistence for model profiles, capabilities, routing rules, pricing tables (USD/INR), usage logs, and budgets, a non-mutating `llm/stream` routing and pre-chunk fallback waterfall, `/models` + `/providers` + `/routing` slash commands, and the `remote.forgeModelHub` Typert API.

## Exports

- `.` — `ForgeModelHubService` (`ctx.forgeModelHub`), `Config`, and client-safe types.
- `./types` — pure DTOs and the `'forge-model-hub/changed'` Cordis event.
- `./typert` and `./remote` — generated Typert host and remote client artifacts.

## Model Experience

No prompt text is injected. When routing mode is not `manual`, the `llm/stream` waterfall selects an eligible provider/model according to capabilities, context window, `localOnly`, `lockedModel`, task class, fallback chain, and configured INR budget policy. Streamed usage chunks are recorded directly from providers (missing usage is marked unavailable rather than fabricated), and local inference is labelled explicitly with zero cloud API charge.

## Known Limitations and Deferred Work

- Cloud credential editing remains owned by `ui-settings-models` and `ctx.credentials` (OS keyring); this package never persists API keys.
- Exchange rates (`usdToInrRate`) and per-model pricing are user-configurable with explicit source labels; live FX fetching is intentionally not hardcoded.
- Pre-chunk fallback switches models only before any streamed output chunk has been emitted, preventing duplicate side effects during active generations or tool calls.
- Real-world cloud API and GPU-local runtime calls depend on the user's keys and running servers; automated tests verify HTTP discovery against local loopback mock servers.
