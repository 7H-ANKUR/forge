---
name: forge-integration-testing
description: Design reliable integration and contract tests across processes, SQLite/databases, HTTP/IPC boundaries, and filesystem fixtures without flaky timers.
license: MIT
metadata:
  maintainer: FORGE
  category: testing
  tags: integration-testing,testing,contracts,fixtures,database
---

# FORGE Integration Testing

## Use this skill when

- Testing boundaries across CLI/runtime/UI, SQLite persistence, HTTP APIs, or subprocess workers
- Fixing flaky integration suites caused by port collisions, shared temp directories, or timing races
- Verifying persistence migrations, error propagation, or crash/restart recovery

## Do not use this skill when

- Writing pure isolated unit tests for stateless functions

## Workflow

1. Bind ephemeral ports (`port: 0`) and isolated temporary data directories cleaned up deterministically in `afterEach`/`finally`.
2. Exercise real serialization, schema migrations, and permission checks rather than mocking the storage boundary away.
3. Await explicit readiness signals or process exit events instead of arbitrary sleep delays.
4. Cover both happy paths and failure contracts (timeouts, malformed inputs, partial failures, and cleanup after abort).
