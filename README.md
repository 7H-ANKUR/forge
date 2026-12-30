<p align="center">
  <img src="assets/brand/forge-logo-full.svg" alt="FORGE — Your AI coder that remembers." width="640" />
</p>

# FORGE

> **Your AI. Your Models. Your Workspace.**

**FORGE** is an open-source, local-first, model-independent AI developer environment combining a shared local runtime, standalone CLI (`forge` / `dsh`), Web UI, and Windows/Linux desktop application.

Built on the MIT-licensed [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) and [Cordis](https://github.com/cordiverse/cordis) plugin runtime, FORGE lets you connect OpenAI, Google Gemini, Anthropic, OpenRouter, Groq, Ollama, or any custom OpenAI-compatible endpoint with OS-backed credential storage and zero mandatory cloud sign-in.

## Features 

- **Bring Your Own Models (No Account Required):** Connect OpenAI, Google Gemini, Anthropic, OpenRouter, Groq, local Ollama, LM Studio, vLLM, llama.cpp, or any custom OpenAI-compatible endpoint with live endpoint verification and model discovery.
- **Intelligent Agent Skills Engine:** Native Rust SQLite FTS5 Skill Vault, Agent Skills-compatible `SKILL.md` validator, Antigravity catalog ingestion, `OFF | SUGGEST | AUTO` routing, and a unified Skills Library UI.
- **Codebase Intelligence Engine & Diffs:** Incremental `web-tree-sitter` WASM AST extraction, typed SQLite graph store, secret redaction, `graph_find` / `graph_deps` / `graph_impact`, `<forge_code_context>` injection, interactive SVG **Code Graph** viewer, and read-only **Git Diffs** viewer (`/graph`).
- **Persistent Project Memory:** Evidence-backed Semantic, Decision, and Episodic memories with hybrid FTS5 + graph retrieval, staleness tracking, Memory UI, and `/memory` slash commands.
- **Model Hub & MCP Hub:** Multi-provider routing, fallback chains, INR cost/budget tracking, and a universal MCP server catalogue with per-tool permission guards.
- **Stitch Desktop & Web Experience:** Obsidian graphite and warm-copper visual system with top-center **`Workspace | Code Graph | Diffs`** switcher, native GDI+ Windows installer, and branded HTML Startup Recovery dialog.
- **Shared Local Runtime (`Desktop`, `Web`, `CLI`):** Configure providers, OS keyring credentials, workspaces, skills, MCP servers, memory, and sessions once—every client shares the same `$DSH_HOME` state.

Review the [safety notice](SAFETY.md) before running untrusted code or skills.

---

## Install FORGE

### Desktop App

Download the latest release from [GitHub Releases](https://github.com/7H-ANKUR/forge/releases):

| Platform | Artifact | Notes |
|---|---|---|
| Windows 10/11 (x64) | `forge-<version>-win-x64-unsigned.exe` | Per-user installer (unsigned; verify SHA-256) |
| Linux (x86_64) | `forge-<version>-linux-x64.AppImage` | Built via GitHub Actions Release workflow |

> **Note:** Close any running `FORGE.exe` instance before installing an upgrade. Windows builds are currently unsigned, so SmartScreen may show an "Unknown publisher" prompt—always verify downloads against `SHA256SUMS.txt`.

### Standalone CLI — Windows (PowerShell 5.1 / 7, x64)

```powershell
irm https://raw.githubusercontent.com/7H-ANKUR/forge/main/scripts/install.ps1 | iex
```

**Safer download, inspect, then execute:**

```powershell
Invoke-WebRequest -Uri https://raw.githubusercontent.com/7H-ANKUR/forge/main/scripts/install.ps1 -OutFile install.ps1
Get-Content install.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
```

Installs per-user to `%LOCALAPPDATA%\Programs\FORGE-CLI\bin` (separate from FORGE Desktop) and updates current-user `PATH` idempotently (no Administrator privileges or global execution-policy change required). Open a new terminal if `forge` is not yet recognized.

Common flags: `-Version <ver>`, `-Channel stable|nightly`, `-InstallDir <dir>`, `-NoPath`, `-Uninstall`.

### Standalone CLI — Linux (x86_64, POSIX `sh`)

```sh
curl -fsSL https://raw.githubusercontent.com/7H-ANKUR/forge/main/scripts/install.sh | sh
```

**`wget` fallback:**

```sh
wget -qO- https://raw.githubusercontent.com/7H-ANKUR/forge/main/scripts/install.sh | sh
```

**Safer download, inspect, then execute:**

```sh
curl -fsSL https://raw.githubusercontent.com/7H-ANKUR/forge/main/scripts/install.sh -o install.sh
less install.sh
sh install.sh
```

Installs to `~/.local/share/forge-cli`, links `forge` and `dsh` into `~/.local/bin` without `sudo`, and safely updates Bash, Zsh, or Fish `PATH` without duplicates.

Common flags: `--version <ver>`, `--channel stable|nightly`, `--install-dir <dir>`, `--no-path`, `--uninstall`.

> **Tip:** Both installers verify SHA-256 against `SHA256SUMS.txt` and **fail closed** before extracting or executing anything. ARM64 (`win-arm64`, `linux-arm64`) builds are not yet published. See the full [CLI Distribution & Installation Guide](docs/forge-cli-distribution.md) for manual checksum verification, PATH troubleshooting, and offline archive installs.

---

## Quick Start & CLI Commands

Run `forge` with no arguments for the live welcome screen showing your version, runtime, workspace, provider, and model state. Existing `dsh` commands remain supported for backward compatibility.

| Category | Command | Purpose |
|---|---|---|
| **Getting started** | `forge` | Show live welcome screen and quick-start tips |
| | `forge status [--project <dir>] [--json]` | Inspect local server, providers, Skills Vault, Memory, and Code Graph |
| | `forge doctor [--project <dir>] [--json]` | Run secret-safe diagnostics with recovery hints |
| **AI & models** | `forge provider <list\|add\|test\|set-default\|remove>` | Manage AI providers, OS credentials, and default model |
| **Development** | `forge run "<task>" [--project <dir>] [--model <model>]` | Execute a task via the shared headless runtime |
| | `forge serve [--host <host>] [--port <port>] [--allow-public]` | Start the local FORGE Web/API server (`127.0.0.1:3080`) |
| | `forge <profile> [app-args...]` | Boot a named profile (`web`, `headless`, `acp`, `sdk`) |
| **Project knowledge** | `forge skills <status\|list\|search\|info\|mode\|install\|sync\|...>` | Manage Agent Skills Vault, routing mode, and trust |
| | `forge memory <status\|list\|search\|show\|add\|forget>` | Manage persistent project memory from the terminal |
| **Integrations** | `forge plugin --profile <name> <pnpm-args...>` | Manage a profile's plugins via `pnpm` |
| **Maintenance** | `forge update [--check] [--channel stable\|nightly] [--version <ver>]` | Check and install verified CLI updates |
| | `forge uninstall [--dry-run] [--yes]` | Remove standalone CLI while preserving `$DSH_HOME` |
| | `forge version` / `forge help` | Print CLI version or grouped help |

```sh
# Connect a provider and verify it
forge provider add openai --default
forge provider add ollama --base-url http://127.0.0.1:11434/v1
forge provider test openai

# Check health, skills, and project memory
forge doctor
forge skills sync
forge skills search "nextjs app router"
forge memory search "authentication"

# Update or uninstall the standalone CLI safely
forge update --check
forge update --yes
forge uninstall --dry-run
```

---

## Build & Run from Source

<a id="run-from-source"></a>
### Build and run the CLI

```sh
git clone https://github.com/7H-ANKUR/forge.git
cd forge
pnpm install
pnpm run forge:build:cli
pnpm forge --help
```

`pnpm run forge:build:cli` builds native addons, host runtime libraries, and the FORGE CLI entrypoint (`apps/cli/lib/bin.js`). To run the full local Web UI as well:

```sh
pnpm run forge:build
pnpm forge web
```

`pnpm forge web` starts the local Web UI on `http://127.0.0.1:3080` and opens it in your browser. Pass `--no-open` to keep it headless.

### Package Desktop & Standalone CLI

```sh
pnpm run forge:build:desktop      # Build Electron main, preload, and welcome shell
pnpm run forge:dev:desktop        # Run FORGE Desktop in development mode
pnpm run forge:package:win        # Build Windows x64 installer (.exe)
pnpm run forge:package:win:dir    # Build unpacked Windows x64 application directory
pnpm run forge:package:linux      # Build Linux x64 AppImage
pnpm run forge:package:mac        # Build macOS arm64 DMG
pnpm run forge:package:cli        # Package standalone CLI archive + SHA256SUMS.txt
```

## Architecture & roadmap

- [FORGE CLI Distribution & Installation Guide](docs/forge-cli-distribution.md)
- [FORGE Phase 7 Implementation Report](docs/forge-phase7-implementation-report.md)
- [FORGE upstream audit](docs/forge-upstream-audit.md)
- [FORGE implementation map](docs/implementation-map.md)
- [FORGE roadmap](docs/forge-roadmap.md)
- [Agent Skills Engine architecture](docs/forge-skills-engine.md) and [Gate G1 evaluation](docs/skills-engine-evaluation.md)
- [Onboarding & rebrand migration](docs/forge-onboarding-migration.md)
- [Upstream architecture documentation](docs/architecture.md) and [development guide](docs/development.md)

For coding agents, follow [AGENTS.md](AGENTS.md).

## Upstream attribution & license

FORGE builds upon [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) by DeepSeek AI (MIT License). Upstream licenses, copyrights, and third-party notices are preserved in [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
