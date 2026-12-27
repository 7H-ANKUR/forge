---
description: "Browser workspace panel for FORGE Phase 6 MCP Hub."
kind: "package"
---

# ui-forge-mcp-hub

## Summary

`@deepseek-ai/dsh-client-ui-forge-mcp-hub` registers the **MCP Hub** panel (`sidebar.panellist` and `main`, ID `forge-mcp-hub`) with five views backed directly by `ctx.remote.forgeMcpHub`: **Discover**, **Connected**, **Custom Server** (beginner-friendly form + advanced JSON view + explicit `stdio` approval checkbox), **Permissions**, and **Activity**.

## Exports

- `.` — empty host registration stub (`apply`).
- `./client` — browser plugin (`inject`, `apply`, `PANEL_ID`), `McpHubPage`, and `ForgeMcpHubController`.

## Model Experience

No prompt text is owned by this package. Tool permissions, project-level blocks, secret redaction, and `stdio` approval enforcement run in `@deepseek-ai/dsh-forge-mcp-hub` over `ctx.mcpManager` and `ctx.tools.guard()`.

## Known Limitations and Deferred Work

- Only English (`en`) copy is shipped in this phase (`zh` mirrors `en` to satisfy the workspace locale registration contract).
- Connecting a catalog item pre-fills the **Custom Server** form so users explicitly review commands, URLs, and `${credential:REF}` tokens before launch.
