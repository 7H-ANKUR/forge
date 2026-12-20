---
name: forge-typescript-monorepo
description: Build and maintain strict TypeScript ESM monorepos with pnpm workspaces, project references, cross-platform Windows/Linux paths, and typed error boundaries.
license: MIT
metadata:
  maintainer: FORGE
  category: architecture
  tags: typescript,monorepo,pnpm,esm,tsconfig
---

# FORGE TypeScript Monorepo Engineering

## Use this skill when

- Adding or wiring packages in a pnpm TypeScript monorepo with project references
- Debugging `tsconfig` resolution errors, ESM import extensions, or cross-platform Windows/Linux build issues
- Refactoring public package exports without breaking downstream workspace consumers

## Do not use this skill when

- Working solely in a standalone single-package script or non-TypeScript language

## Workflow

1. Verify `package.json` `exports`, `main`, `types`, `files`, and workspace protocol dependencies before moving exports.
2. Keep `tsconfig` project references aligned between Host and Browser/Client compiler faces.
3. Normalize path separators cleanly (`path.join` / `pathToFileURL`) and avoid POSIX-only shell assumptions in cross-platform scripts.
4. Re-run workspace typecheck, bundle build, and invariant constraint checks after structural package changes.
