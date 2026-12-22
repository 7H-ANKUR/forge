# FORGE Phase 8 — Security Audit

**Audit Status**: **CONDITIONAL / INCOMPLETE** — All implemented code-level security controls and local Windows x64 security tests **PASS** with zero hardcoded secrets detected; live dependency vulnerability scanning (`pnpm audit`), OS file-symlink tests (`EPERM`), real Rust Skills Engine execution, and Ubuntu Linux verification remain **BLOCKED** or **NOT TESTED**.

**Environment**: Windows x64 (`win32 x64`), Node `v24.15.0`, no `rustc`/`cargo`, `pnpm` unavailable on sandbox `PATH`.

---

## 1. Security Control Matrix (12/12 Audited)

| # | Control | Implementation | Evidence | Status |
|---|---|---|---|---|
| 1 | **OS-backed credential storage** | `@deepseek-ai/dsh-credentials` / `dsh-credentials-local`; `${credential:REF}` placeholders in MCP presets and configs | `forge-mcp-templates.spec.ts` verifies presets store only `${credential:REF}` and never plaintext values; live Win32 keyring test blocked by sandbox | **PASS (code/mock)** / **BLOCKED (live OS keyring)** |
| 2 | **Pre-outbound secret redaction** | `redactSourceSecrets()` (Code Graph), `redactMcpSecrets()` (MCP & `forge-controller` `mapForgeError`) | `ast-extraction.spec.ts`, `agent-integration.spec.ts`, `forge-mcp-templates.spec.ts`, `forge-controller.spec.ts` confirm `sk-*`, `ghp_*`, `Bearer`, URI userinfo, and tracked secrets become `[REDACTED]` | **PASS** |
| 3 | **Secret scanning** | `scanMemoryTextForSecrets()` (patterns + Shannon entropy + sensitive paths), `detectPlaintextSecret()`, plus repository regex scan across all FORGE Phase 4–7.3 packages | Regex scan (`sk-`, `ghp_`, `AIza`, `BEGIN ... PRIVATE KEY`) returned **`0` findings (`SECRET_SCAN=CLEAN`)**; `memory-foundation.spec.ts` & `forge-mcp-templates.spec.ts` pass | **PASS** |
| 4 | **Prompt-injection protection** | `assertNoPolicyOverride()` & `sanitizeMemoryTextForPrompt()` (`forge-memory`); `sanitizeUntrustedMcpOutput()` & `<mcp_untrusted_output>` boundary wrapping (`forge-mcp-templates`) | `memory-agent-integration.spec.ts` denies `ignore previous instructions` / `disable sandbox` before approval; `forge-mcp-templates.spec.ts` neutralizes `<system>` / `<developer>` tags | **PASS** |
| 5 | **Untrusted skill restrictions** | `ForgeSkillsService` `tools/pre-execute` script safety gates & trust levels (`rejected` / untrusted) | Code verified; live Rust engine test **BLOCKED** (`forge-skills-engine.exe ENOENT`) | **BLOCKED (runtime)** |
| 6 | **Memory poisoning protection** | Mandatory evidence (`file`/`commit`/`event`/`user`), rejection of model-only facts, TS + SQLite `CHECK` constraints, staleness/invalidation tracking, approval gates for low-confidence/security-topic writes | `memory-foundation.spec.ts`, `memory-agent-integration.spec.ts`, `gate-g2-lifecycle.spec.ts` **PASS** | **PASS** |
| 7 | **MCP permission enforcement** | `read-only` / `workspace-write` / `privileged` tiers, `allowedTools`/`deniedTools`, cross-project denial, `tools/pre-execute` approval prompts, `trustedOutput: false` invariant | `forge-mcp-templates.spec.ts` & `forge-controller.spec.ts` **PASS** | **PASS** |
| 8 | **Filesystem isolation** | Per-project SQLite (`sha256(canonicalRoot + '\n' + normalizedRemote)`), `resolveAuthorizedProjectRoot()` allowlist, Windows junction escape rejection | `memory-store.spec.ts`, `gate-g2-lifecycle.spec.ts`, `forge-controller.spec.ts`, `verify-junctions.mjs` (outside sandbox) **PASS** | **PASS** |
| 9 | **Path traversal protection** | `validateCwd()` rejects `..` and NUL bytes; `resolveAuthorizedProjectRoot()` canonicalizes with `realpathSync`; nested sibling `.gitignore` fix in `file-walker.ts` | `forge-mcp-templates.spec.ts`, `scanner.spec.ts` (`4 passed | 2 skipped` on Windows file-symlink `EPERM`), `verify-junctions.mjs` **PASS** | **PASS (junctions)** / **BLOCKED (OS file symlinks)** |
| 10 | **Safe script execution** | `execFile` without shell interpolation; `browser-workflow.ts` enforces `http:`/`https:`-only URLs; `command` rejects shell metacharacters | `browser.spec.ts`, `gate-g2-lifecycle.spec.ts`, `forge-mcp-templates.spec.ts` **PASS** | **PASS** |
| 11 | **User approval for dangerous operations** | Fail-closed `failClosedApprovalHandler` (`forge-workflows`), `ask`/`deny` on `tools/pre-execute` (`forge-memory`, `forge-mcp-templates`), privileged `/schedule` & `/automation` & `/browser` gates | `goal.spec.ts`, `browser.spec.ts`, `schedule.spec.ts`, `extra-commands.spec.ts`, `memory-agent-integration.spec.ts`, `forge-mcp-templates.spec.ts` **PASS** | **PASS** |
| 12 | **Dependency vulnerability checks** | `pnpm audit --prod --audit-level=high` | Command unavailable in sandbox (`pnpm` not on `PATH` and no outbound network access) | **NOT TESTED** |

---

## 2. Hardcoded Secret Scan Evidence

Command executed:
```powershell
Select-String -Path "packages/storage/forge-memory-store/src/*.ts","packages/context/forge-code-graph/src/**/*.ts","packages/context/forge-memory/src/*.ts","packages/llm/forge-model-router/src/*.ts","packages/llm/forge-usage/src/*.ts","packages/mcp/forge-mcp-templates/src/**/*.ts","packages/api/forge-controller/src/**/*.ts","packages/client/ui-forge-panels/src/**/*.ts","packages/client/ui-forge-panels/src/**/*.tsx","packages/interaction/forge-workflows/src/*.ts","apps/cli/src/forge.ts" -Pattern "sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{25,}|AIza[0-9A-Za-z_-]{32,}|BEGIN [A-Z ]*PRIVATE KEY"
```
Result: **`SECRET_SCAN=CLEAN (0 findings)`**.

---

## 3. Open Security Blockers Before Public Release

1. **Run `pnpm audit --prod --audit-level=high`** in a networked CI environment and resolve any high/critical advisories.
2. **Execute OS file-symlink escape tests** on Windows Developer Mode / `windows-latest` CI and `ubuntu-latest` CI (currently explicitly skipped on local `EPERM` in `scanner.spec.ts`).
3. **Build and test real Rust `forge-skills-engine`** to verify untrusted skill script safety gates end-to-end.
4. **Verify live OS keyring integration** (`os-keyring.spec.ts`) outside sandbox.
5. **Run `pnpm install` + `pnpm run gen-third-party-notices`** after linking `packages/client/ui-forge-panels` dependencies so license disclosures remain exact.
