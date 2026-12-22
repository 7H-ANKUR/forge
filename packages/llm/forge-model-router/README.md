---
description: "FORGE Capability-Aware Model Router (`ctx.forgeModelRouter`): task classification, dynamic capability registry, health tracking, project overrides, and non-degrading fallback selection."
kind: "package"
---

# @deepseek-ai/dsh-forge-model-router

## Summary

`@deepseek-ai/dsh-forge-model-router` layers deterministic, capability-aware model selection and fallback orchestration directly over the existing `ctx.llm` / `@deepseek-ai/dsh-llm-pi-ai` provider abstraction. It supports configured OpenAI, Gemini, Anthropic, OpenRouter, Groq, Ollama, xAI, and custom OpenAI-compatible endpoints without hardcoding outdated model names or pricing.

## Exports

- `ForgeModelRouterService` (`ctx.forgeModelRouter`) — Cordis service managing capability discovery, task classification, provider health cooldowns, project overrides, and non-degrading fallbacks.
- `ForgeModelRouterError` — typed error (`NO_CAPABLE_MODEL`, `CAPABILITY_MISMATCH`, `PROVIDER_UNAVAILABLE`, `INVALID_ROUTER_CONFIG`).

## Model Experience

No tools or prompt sections are added directly. Instead, routing ensures every task receives a model that satisfies its required capabilities (`toolCalling`, `structuredOutput`, `vision`, `reasoning`, `contextWindow`, `localOnly`) and never silently falls back to an incapable model.

## Known Limitations and Deferred Work

- Usage logging, configurable pricing tables, and INR spend budgets are deferred to Phase 6B.
- Automated live HTTP probing of unconfigured external providers is not performed at startup.
