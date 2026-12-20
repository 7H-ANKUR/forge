---
name: forge-codebase-exploration
description: Systematically map unfamiliar repositories, entrypoints, module boundaries, and call paths using bounded searches before editing code.
license: MIT
metadata:
  maintainer: FORGE
  category: workflow
  tags: exploration,architecture,codebase,search,orientation
---

# FORGE Codebase Exploration

## Use this skill when

- Exploring a new or unfamiliar repository or subsystem
- Tracing where a feature, route, command, or bug originates before editing
- Checking build scripts, package boundaries, or configuration precedence

## Do not use this skill when

- You already know the exact file and line range to edit

## Workflow

1. Inspect top-level workspace manifests (`package.json`, `Cargo.toml`, `pyproject.toml`, `docs/`) before scanning source directories.
2. Locate target symbols, event names, or routes with bounded pattern search instead of reading entire files sequentially.
3. Read only relevant function blocks and module interfaces, tracking cross-package boundaries and runtime side effects.
4. Summarize entrypoints, data flow, and test commands before proposing or applying modifications.
