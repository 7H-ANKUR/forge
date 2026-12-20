---
description: "FORGE Intelligent Agent Skills Engine integration: Rust SQLite FTS5 Skill Vault, automatic task-aware router, progressive loader, and agent pre-step guard."
kind: "package-reference"
---

# @deepseek-ai/dsh-forge-skills

## Summary

Bridges the native Rust `forge-skills-engine` binary into the Cordis runtime to provide a persistent SQLite FTS5 Skill Vault, Agent Skills specification validation, zero-execution ingestion from repositories such as `rmyndharis/antigravity-skills`, task-aware automatic routing (`OFF`, `SUGGEST`, `AUTO`), progressive 4-stage loading, and `tools/pre-execute` approval enforcement for unreviewed imported scripts.

## Use this package

Mount `@deepseek-ai/dsh-forge-skills` in the Host bundle alongside `agents`, `skills`, `tools`, `homePaths`, and `approval`. It exposes `ctx.forgeSkills`, registers active skills on demand into `agent.ctx.skills`, injects concise selection notices, and publishes Typert `@Remote` endpoints (`forgeSkills.*`) shared by `/skills`, CLI `forge skills`, and the Settings UI.
