---
description: "FORGE MCP Templates and Management (`ctx.forgeMcpTemplates`): curated templates, per-project presets, credential scoping/redaction, permission gating, and lifecycle controls layered on `ctx.mcpManager`."
kind: "package"
---

# @deepseek-ai/dsh-forge-mcp-templates

## Summary

`@deepseek-ai/dsh-forge-mcp-templates` extends the existing Cordis MCP manager (`ctx.mcpManager`) without introducing a second MCP client or server runtime. It provides built-in and custom server templates, discovery and installation, per-project presets (`.forge/mcp.json`), scoped `${credential:REF}` validation, secret redaction, untrusted-output sanitization, permission/approval gating via `tools/pre-execute` and `tools/post-execute`, enable/disable controls, health checks via `ctx.mcpManager.probe()`, and graceful connection disposal.

## Exports

- `ForgeMcpTemplatesService` (`ctx.forgeMcpTemplates`) — Cordis service layered on `ctx.mcpManager`.
- `BUILTIN_MCP_TEMPLATES` / `McpTemplateCatalog` — curated discovery registry for common MCP servers.
- `validateServerConfig` / `validateProjectPreset` — strict transport, URL, `cwd`, timeout, and plaintext-secret checks.
- `redactMcpSecrets` / `sanitizeUntrustedMcpOutput` / `assessMcpOperationApproval` — security helpers.

## Known Limitations and Deferred Work

- Management UI panels and Typert `@Remote` endpoints are deferred to Phase 7.
- Credentials remain stored exclusively by `ctx.credentials`; presets store only `${credential:REF}` placeholders.
