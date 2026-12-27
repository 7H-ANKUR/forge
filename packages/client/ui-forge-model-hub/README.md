---
description: "Browser workspace panel for FORGE Phase 6 Model Hub."
kind: "package"
---

# ui-forge-model-hub

## Summary

`@deepseek-ai/dsh-client-ui-forge-model-hub` registers the **Models** panel (`sidebar.panellist` and `main`, ID `forge-model-hub`) with six views backed directly by `ctx.remote.forgeModelHub`: **Overview**, **Providers**, **Local Models**, **Routing**, **Usage & Budgets**, and **Profiles**.

## Exports

- `.` — empty host registration stub (`apply`).
- `./client` — browser plugin (`inject`, `apply`, `PANEL_ID`), `ModelHubPage`, and `ForgeModelHubController`.

## Model Experience

No prompt text is owned by this package. Routing policy, fallback chains, local-only privacy, and INR budget enforcement are performed by `@deepseek-ai/dsh-forge-model-hub` on `llm/stream`.

## Known Limitations and Deferred Work

- Credential editing stays in `ui-settings-models` (OS keyring); Model Hub never handles raw secret values.
- Only English (`en`) copy is shipped in this phase (`zh` mirrors `en` to satisfy the workspace locale registration contract).
