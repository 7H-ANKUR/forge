# FORGE CLI Distribution, Installation & Audit

This document covers the **Phase 7.5** audit of the FORGE CLI runtime, packaging architecture, cross-platform installation scripts, PATH configuration, verification, updating, uninstalling, and security model.

## 1. CLI Architecture Audit (Part 1)

Before Phase 7.5:
- `apps/cli` (`@deepseek-ai/dsh`) was a **bundled ESM Node.js application** (`apps/cli/lib/bin.js` built by `tsc-compat -b && tsdown`), exposed through `package.json` `bin` aliases (`forge` and `dsh`).
- Desktop packaged a thin wrapper script (`apps/desktop/cli/{forge,forge.cmd,dsh,dsh.cmd}`) that invoked the Electron executable with `ELECTRON_RUN_AS_NODE=1`.
- It was **not** an independently distributable executable.

### Runtime Dependencies Requiring Preservation
| Dependency | Reason | Bundled in CLI Archive |
|---|---|---|
| Node.js (`>=24.22.3`, e.g. `v26.13.0` / Node 24 LTS) | Built-in `node:sqlite` (`DatabaseSync` with FTS5 + WAL) | Yes (`runtime/node(.exe)`) |
| Rust `forge-skills-engine(.exe)` | Phase 3 SQLite FTS5 Skill Vault & deterministic router | Yes (`bin/forge-skills-engine(.exe)`) |
| `web-tree-sitter` WASM grammars | Phase 4 offline AST extraction (TS/TSX/JS/Python) | Yes (`grammars/*.wasm`) |
| Built-in FORGE gap skills | Default 4 Core skills under `skills/` | Yes (`app/skills/`) |
| Cordis production dependency closure | Dynamic profile boot (`headless`, `web`, `acp`, `sdk`, `plugin`) | Yes (`app/apps/cli/node_modules/`) |
| Electron / Desktop UI assets | Desktop shell only | **No** (excluded) |

### Selected Distribution Strategy
A **self-contained portable CLI bundle** fronted by a zero-dependency native Rust launcher (`native/forge-cli-launcher`):

```text
forge/
├── bin/
│   ├── forge(.exe)               # Native PE/ELF launcher (also aliased as dsh)
│   ├── dsh(.exe)                 # Backward-compatible dsh alias
│   └── forge-skills-engine(.exe) # Native Rust SQLite FTS5 Skills Engine
├── runtime/
│   └── node(.exe)                # Bundled Node runtime (zero host Node required)
├── app/
│   ├── apps/cli/                 # Production Cordis closure (no desktop assets)
│   └── skills/                   # Shipped built-in FORGE Core skills
└── metadata.json                 # Product, version, platform, arch, commit, nodeVersion
```

Both the desktop app and the standalone CLI read and write the **exact same `$DSH_HOME`** directory (`~/.dsh` by default on Linux, `%USERPROFILE%\.dsh` on Windows), sharing providers, OS keyring credentials, sessions, Skills Vault, Project Memory, and Code Graph.

### Release Hosting
- Repository: `https://github.com/7H-ANKUR/forge`
- Release API: `https://api.github.com/repos/7H-ANKUR/forge/releases`
- Assets per release:
  - `forge-windows-x64.zip`
  - `forge-linux-x64.tar.gz`
  - `SHA256SUMS.txt`
  - `forge-cli-manifest.json`
- ARM64 status: `win-arm64` and `linux-arm64` are **not yet built or published**; installers fail clearly when run on unsupported architectures.

---

## 2. Installing on Windows 10/11 (x64)

### One-line PowerShell install
```powershell
irm https://raw.githubusercontent.com/7H-ANKUR/forge/main/scripts/install.ps1 | iex
```

### Safer download, inspect, then execute
```powershell
Invoke-WebRequest -Uri https://raw.githubusercontent.com/7H-ANKUR/forge/main/scripts/install.ps1 -OutFile install.ps1
Get-Content install.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
```

### Options
- `-Version 0.3.0-rc.4` — pin an explicit release tag.
- `-Channel stable|nightly` — defaults to `stable`; opt into prereleases with `nightly`.
- `-InstallDir "D:\Tools\FORGE-CLI"` — custom per-user directory (default: `%LOCALAPPDATA%\Programs\FORGE-CLI`, kept separate from FORGE Desktop at `%LOCALAPPDATA%\Programs\FORGE`).
- `-NoPath` — skip updating current-user `PATH`.
- `-Uninstall` — remove the verified CLI install and its owned `PATH` entry while preserving `$DSH_HOME`.

The Windows installer **does not require Administrator privileges**, **does not change PowerShell execution policy**, and updates only the **current-user** `HKCU\Environment\Path` idempotently (no duplicate entries). Open a new terminal if `forge` is not recognized yet.

---

## 3. Installing on Linux (x86_64)

### One-line POSIX shell install
```sh
curl -fsSL https://raw.githubusercontent.com/7H-ANKUR/forge/main/scripts/install.sh | sh
```

### `wget` fallback
```sh
wget -qO- https://raw.githubusercontent.com/7H-ANKUR/forge/main/scripts/install.sh | sh
```

### Safer download, inspect, then execute
```sh
curl -fsSL https://raw.githubusercontent.com/7H-ANKUR/forge/main/scripts/install.sh -o install.sh
less install.sh
sh install.sh
```

### Options
- `--version 0.3.0-rc.4`
- `--channel stable|nightly`
- `--install-dir ~/.local/share/forge-cli`
- `--no-path`
- `--uninstall`

Binaries are linked into `~/.local/bin/{forge,dsh}` without `sudo`. The installer detects Bash (`~/.bashrc`), Zsh (`~/.zshrc`), and Fish (`~/.config/fish/config.fish`) and appends `~/.local/bin` only when absent.

---

## 4. Verifying Integrity Manually

```sh
# Linux
sha256sum -c SHA256SUMS.txt --ignore-missing
```

```powershell
# Windows
Get-FileHash .\forge-windows-x64.zip -Algorithm SHA256
Get-Content .\SHA256SUMS.txt
```

Both `install.ps1`, `install.sh`, and `forge update` **fail closed**: if `SHA256SUMS.txt` is missing, omits the target archive, or mismatches the computed SHA-256 hash, extraction and execution are aborted immediately.

---

## 5. Updating & Uninstalling

```sh
# Check for updates
forge update --check

# Download, verify SHA-256, and update safely
forge update --yes

# Preview uninstall without modifying files
forge uninstall --dry-run

# Uninstall CLI (preserves $DSH_HOME, sessions, providers, skills, and project memory)
forge uninstall --yes
```

On Windows, running executables cannot delete or overwrite themselves in place. Both `forge update` and `forge uninstall` stage cleanly and run a short detached PowerShell swap/cleanup with rollback on failure.

---

## 6. Diagnostics & Troubleshooting

Run:
```sh
forge doctor
forge status --json
```

Common issues:
- **`forge` not found after install:** Open a new terminal so updated user `PATH` is loaded.
- **Missing `SHA256SUMS.txt` or no stable release yet:** Use `-Channel nightly` / `--channel nightly`, or install a verified local archive via `-LocalArchive <zip> -LocalChecksum <sha256>`.
- **GitHub API rate limit:** Retry later or pass an explicit `-Version` / `--version`.
- **Network timeout to `github.com:443`:** Verify proxy/firewall settings (`HTTPS_PROXY`) or download the archive manually.

---

## 7. Security Boundaries

- Archives are **never extracted or executed** before SHA-256 verification succeeds.
- Archive entry paths are checked to reject absolute paths, drive letters, and `..` path traversal before extraction.
- Uninstall refuses to remove any directory lacking `metadata.json` with `"product": "forge-cli"`, and explicitly refuses to remove `$DSH_HOME` / `.dsh`.
- `forge doctor` and `forge status` never print API keys or credential values.
- No global PowerShell ExecutionPolicy changes, no `sudo`, no machine-level `PATH` edits.

---

## 8. Building Locally

```sh
pnpm run forge:package:cli
```

Artifacts are written to `dist-cli/` (`forge-windows-x64.zip` or `forge-linux-x64.tar.gz`, `SHA256SUMS.txt`, and `forge-cli-manifest.json`).
