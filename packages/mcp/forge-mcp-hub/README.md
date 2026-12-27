---
description: "FORGE Phase 6 MCP Hub: searchable integration catalogue, official registry metadata refresh, custom server management over ctx.mcpManager, tool permissions, and redacted activity logs."
kind: "package"
---

# forge-mcp-hub

## Summary

`@deepseek-ai/dsh-forge-mcp-hub` layers a marketplace-style discovery catalogue, custom server registry, project-level overrides, tool-level permission guards, and secret-redacted activity logging directly over `ctx.mcpManager` and `ctx.tools`. It never builds a parallel MCP client or tool execution pipeline, never auto-installs or auto-executes catalogue scripts, and requires explicit user approval before launching custom `stdio` processes.

## Exports

- `.` — `ForgeMcpHubService` (`ctx.forgeMcpHub`), `Config`, and client-safe types.
- `./types` — pure DTOs and the `'forge-mcp-hub/changed'` Cordis event.
- `./typert` and `./remote` — generated Typert host and remote client artifacts.

## Model Experience

No prompt text is injected. A `ctx.tools.guard()` listener blocks disabled MCP tools (`mcp__<server>__<tool>`), blocks servers disabled for the active project, and gates destructive tools behind explicit approval settings while recording redacted activity.

## Known Limitations and Deferred Work

- Catalogue entries are discovery metadata; being listed never implies a server is installed or connected.
- Official MCP Registry refresh (`https://registry.modelcontextprotocol.io/v0/servers`) treats returned records strictly as untrusted metadata and requires network access.
- MCP prompt templates remain unsupported in upstream `dsh-mcp-client`; capabilities report this honestly.
- End-to-end tests against external SaaS MCP servers require live user credentials; automated tests validate catalogue, registry parsing, permission guards, and `stdio` approval gating.
