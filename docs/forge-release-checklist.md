# FORGE Phase 8 — Release Checklist, Quickstart & Troubleshooting

**Release Readiness**: **NOT READY FOR TAGGED RELEASE** (all Phase 4–7.3 packages implemented and unit/integration verified locally; workspace install, Rust binary build, Typert `/remote` codegen, packaged installer build, vulnerability audit, and Linux CI execution remain required before cutting a release).

---

## 1. Release Verification Checklist

| Gate | Status | Evidence / Action Needed |
|---|---|---|
| FORGE Host/CLI TypeScript build (`tsc -b`) | **PASS** | `9` packages compiled cleanly (`FORGE_TSC_EXIT=0`) |
| FORGE unit & integration test suite | **PASS** | `18/18` files, `127/127` tests (`FORGE_VITEST_EXIT=0`) |
| Code Graph focused tests | **PASS** (2 skipped) | `ast-extraction` `4/4`, `resolver` `1/1`, `query-engine` `1/1`, `incremental-worker` `5/5`, `scanner` `4 passed \| 2 skipped` (`EPERM`) |
| Code Graph `agent-integration.spec.ts` | **FAIL / BLOCKED** | `3/4` passed; real `ForgeSkillsPlugin` test fails with `spawn forge-skills-engine.exe ENOENT` |
| Oxlint on new/modified FORGE packages | **PASS** | `0 warnings, 0 errors` across `forge-mcp-templates`, `forge-controller`, `ui-forge-panels`, `apps/cli` Phase 7.2 files, `forge-workflows` |
| Workspace constraints (`check-workspace-constraints.ts`) | **PASS** | `CONSTRAINTS_EXIT=0` |
| Git diff hygiene (`git diff --check`) | **PASS** | `DIFF_CHECK_EXIT=0` |
| `THIRD_PARTY_NOTICES.md` sync | **FAIL / BLOCKED** | Added missing `packages/client/ui-forge-panels/tsdown.config.ts`; check now fails because `react` is unlinked until `pnpm install` runs |
| Dependency vulnerability audit (`pnpm audit`) | **NOT TESTED** | `pnpm` not on sandbox `PATH` and no network |
| Electron S3 compatibility (`Electron 44.11.5`) | **PASS** (Phase 4) | `electron-run-as-node` & `electron-main-process` passed (no `--no-sandbox`) |
| Packaged Electron installer & Desktop `tsc -b` | **NOT TESTED / BLOCKED** | Requires Typert `/remote` codegen + `package:win:x64:dir` |
| Windows 11 full run | **PARTIAL** | Core tests, junctions, S3, S9 pass; file symlinks `EPERM`, Rust binary absent |
| Ubuntu Linux CI run | **NOT TESTED** | Pending push to GitHub Actions |

---

## 2. Installation (Developer / Source Build)

1. **Prerequisites**: Node.js `>= 22` (tested on `v24.15.0`), `pnpm`, Git. For Skills Engine native binary: Rust stable + platform C linker (MSVC Build Tools on Windows; `build-essential` on Ubuntu).
2. **Install dependencies**:
   ```bash
   pnpm install
   ```
3. **Generate Typert remotes & build workspaces**:
   ```bash
   pnpm run build
   ```
4. **Verify third-party notices**:
   ```bash
   pnpm run gen-third-party-notices
   pnpm run verify-third-party-notices
   ```

---

## 3. User Quickstart

### CLI
```bash
# Unified project & runtime status
forge status --project .

# Index repository into shared per-project memory.sqlite
forge index . --summary

# Inspect, search, reconcile, and clean up project memory
forge memory stats --project .
forge memory search "SQLite WAL" --project .
forge memory reconcile --project .
forge memory cleanup --project .

# Check token usage & INR spend
forge usage summary --project .
forge usage log --project . --limit 20

# Inspect MCP templates & project preset (.forge/mcp.json)
forge mcp templates --query github
forge mcp list --project .

# Manage Skills Engine
forge skills status
forge skills list

# Run one task through the shared headless runtime
forge run "summarize repository architecture"
```

### Desktop & Web UI
Open **Settings** to access all FORGE panels (preserving the existing app shell and chat composer):
- **Skills** (`forge-skills`, order `25`) — automatic/manual routing & session dock.
- **Code Graph** (`forge-code-graph`, order `26`) — symbol search, dependencies, impact, indexing jobs.
- **Project Memory** (`forge-memory`, order `27`) — search, evidence, categories, staleness, forget.
- **Usage & Budgets** (`forge-usage`, order `28`) — tokens, INR spend, daily/project limits.
- **MCP Manager** (`forge-mcp`, order `29`) — templates, configured servers, health probes, permissions.

---

## 4. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `spawn forge-skills-engine.exe ENOENT` | Native Rust Skills binary not built | Install Rust toolchain and build `native/forge-skills-engine` (or run CI workflow) |
| `cannot resolve react` in `ui-forge-panels` | New workspace package not linked yet | Run `pnpm install` |
| `forge/unavailable` from Remote API | Profile does not mount that Cordis singleton | Mount the service in the profile patch (e.g., `dsh-web-app` / `dsh-base`) |
| `BROWSER_UNAVAILABLE` on `/browser` | No Playwright adapter registered | Attach a `BrowserAutomationAdapter` via `ctx.forgeWorkflows.setBrowserAdapter(...)` |
| `SECRET_DETECTED` saving config/memory/MCP preset | Plaintext key, token, or high-entropy secret detected | Replace with `${credential:REF}` stored in OS credentials |
| `EPERM` on Windows file-symlink tests | Developer Mode / symlink privilege not enabled | Enable Developer Mode or run on `windows-latest` / `ubuntu-latest` CI |

---

## 5. Known Limitations

- `ui-forge-panels` ships `src/` and `tsdown.config.ts`; live frontend bundling requires `pnpm install` and Typert `/remote` codegen.
- `/browser` exposes a Playwright-compatible adapter seam and fails explicitly when no adapter is attached.
- Live exchange-rate fetching is intentionally omitted; INR FX rates remain explicitly configured and offline-safe.
- Do **not** cut a tagged release until all **FAIL / BLOCKED / NOT TESTED** gates above pass in CI.
