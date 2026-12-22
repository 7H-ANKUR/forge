# FORGE Phase 6B — Usage Tracking and INR Budget Configuration

`@deepseek-ai/dsh-forge-usage` (`packages/llm/forge-usage/`) stores token usage and cost records in an isolated SQLite WAL ledger (`$DSH_HOME/forge-usage/usage.sqlite`) separate from upstream session logs. No pricing rates, exchange rates, or subscription assumptions are hardcoded.

## Configuration Format

Configure `forge-usage` via Cordis plugin options (`cordis.patch.yml` or programmatic `ctx.plugin(ForgeUsageService, config)`):

```yaml
- id: forge-usage
  name: '@deepseek-ai/dsh-forge-usage'
  config:
    # Optional override (defaults to $DSH_HOME/forge-usage/usage.sqlite)
    dbPath: ~/.dsh/forge-usage/usage.sqlite
    # Automatically listen to session/event assistant/message usage metrics
    autoRecordSessionUsage: true
    # Explicit user-configured pricing rules (no outdated defaults hardcoded)
    pricingRules:
      - provider: openai
        model: your-model-id
        unit: per_1m_tokens       # per_1m_tokens | per_1k_tokens | per_token | per_request
        inputRate: 2.50
        outputRate: 10.00
        cacheReadRate: 1.25       # optional (defaults to inputRate)
        cacheWriteRate: 2.50      # optional (defaults to inputRate)
        reasoningRate: 10.00      # optional (defaults to outputRate)
        currency: USD
        billingKind: api_metered  # api_metered | local_free | consumer_subscription_unverified
      - provider: ollama
        model: '*'
        unit: per_1m_tokens
        inputRate: 0
        outputRate: 0
        currency: INR
        billingKind: local_free
    # Explicit INR exchange rates (offline-safe, no silent network fetch)
    exchangeRates:
      source: manual-config
      ratesToInr:
        USD: 84.50
        EUR: 91.20
        INR: 1
    # INR budget limits and alert thresholds
    budgets:
      dailyLimitInr: 500
      perTaskLimitInr: 100
      defaultProjectLimitInr: 1500
      projectLimitsInr:
        my-project-id: 2000
      warningThresholdRatio: 0.80
      hardLimitRatio: 1.00
      enforceHardLimit: false     # set true for assertWithinBudget() hard stop
```

## Key Guarantees

1. **Measured vs. Estimated Costs**: Every row records `costOrigin` (`measured`, `estimated`, `missing_pricing`, or `local_zero`). Provider-reported `measuredCost` always takes precedence over local estimates.
2. **Retry Deduplication**: `usage_events.request_key` is `UNIQUE`. Retries for the same logical invocation (e.g., `sessionId:turn:step`) update the existing row in place when a newer attempt succeeds or supplies token usage, preventing double-counting.
3. **Provider-Specific Units**: Supports `per_1m_tokens`, `per_1k_tokens`, `per_token`, and `per_request` (with optional `flatFeePerRequest`).
4. **Consumer Subscriptions**: Setting `billingKind: 'consumer_subscription_unverified'` never assumes free API credits. Without explicit pricing, it records `missing_pricing` with a warning.
5. **Missing Usage**: Missing prompt/completion token counts are stored as `null` (`usageMissing: true`) rather than fabricated zeros.
6. **Zero Credentials**: Credential field names (`apiKey`, `secret`, `token`, `authorization`, `password`, etc.) and secret patterns are rejected with `SECRET_DETECTED` without echoing values.
7. **Budget Alerts**: Emits deduplicated `warning_80` (80%) and `limit_100` (100%) alerts per `(scope, scopeKey, threshold)` across `daily`, `task`, and `project` scopes via both `forge-usage/budget-alert` Cordis events and `onBudgetAlert()`.

## Exposed Operations

- **Service (`ctx.forgeUsage`)**: `recordUsage`, `usageLog`, `usageSummary`, `setPricingRules`, `setExchangeRates`, `setBudgets`, `checkBudget`, `assertWithinBudget`, `onBudgetAlert`.
- **Agent Tools (`ctx.tools`)**: `usage_log`, `usage_summary` (read-only).
- **Slash Command (`ctx.commands`)**: `/usage`.

*Dashboard UI panels and `@Remote` APIs remain deferred to Phase 7.*
