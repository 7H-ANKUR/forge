<p align="center">
  <img src="assets/brand/forge-logo-full.svg" alt="FORGE — Your AI coder that remembers." width="640" />
</p>

# FORGE

**FORGE** is an open-source, local-first, model-independent AI developer harness combining a shared local runtime, command-line interface (`forge` / `dsh`), Web UI, and Windows/Linux desktop application.

Built on the MIT-licensed [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) and [Cordis](https://github.com/cordiverse/cordis) plugin runtime, FORGE lets you connect OpenAI, Google Gemini, Anthropic, OpenRouter, Groq, Ollama, or any custom OpenAI-compatible endpoint with OS-backed credential storage and zero mandatory cloud sign-in.

## Highlights

- **Bring Your Own Models:** First-class support for OpenAI, Google Gemini, Anthropic, OpenRouter, Groq, local Ollama, and custom OpenAI-compatible APIs with live endpoint connection verification and model discovery.
- **Local-First & Secure:** API keys stay isolated in operating-system secure storage (Windows Credential Manager / Linux Secret Service) rather than plaintext config files or browser state.
- **Shared Runtime (`Desktop`, `Web`, `CLI`):** Configure providers, workspaces, skills, MCP servers, and sessions once—every client shares the same local runtime and `$DSH_HOME` state.
- **Plugin-Native Extensibility:** Powered by the Cordis plugin composition model and upstream DeepSeek Harness tool and session engines.

Review the [safety notice](SAFETY.md) before running untrusted code or skills.

## Run

<a id="run-from-source"></a>
### Build and run the CLI

```sh
git clone https://github.com/7H-ANKUR/forge.git
cd forge
pnpm install
pnpm run forge:build:cli
pnpm forge --help
```

`pnpm run forge:build:cli` builds native addons, host runtime libraries, and the FORGE CLI entrypoint (`apps/cli/lib/bin.js`). To run the full local Web UI as well, run a complete build (`pnpm run forge:build`) and start the web interface:

```sh
pnpm run forge:build
pnpm forge web
```

`pnpm forge web` starts the local Web UI on `http://127.0.0.1:3080` and opens it in your browser. Pass `--no-open` to keep it headless.

### Manage AI providers and Agent Skills from the CLI

```sh
pnpm forge provider list
pnpm forge provider add openai
pnpm forge provider add ollama --base-url http://127.0.0.1:11434/v1
pnpm forge provider test openai
pnpm forge provider set-default openai gpt-4o

pnpm forge skills status
pnpm forge skills sync
pnpm forge skills search "nextjs app router"
pnpm forge skills mode auto
```

### Build and package the Desktop app

```sh
pnpm run forge:build:desktop      # Build Electron main, preload, and welcome shell
pnpm run forge:dev:desktop        # Run FORGE Desktop in development mode
pnpm run forge:package:win        # Build Windows x64 installer (.exe)
pnpm run forge:package:win:dir    # Build unpacked Windows x64 application directory
pnpm run forge:package:linux      # Build Linux x64 AppImage
pnpm run forge:package:mac        # Build macOS arm64 DMG
```

## Architecture & roadmap

- Technical architecture specification (`../AI_Harness_Technical_Architecture.md`)
- [FORGE upstream audit](docs/forge-upstream-audit.md)
- [FORGE implementation map](docs/implementation-map.md)
- [FORGE roadmap](docs/forge-roadmap.md)
- [Agent Skills Engine architecture](docs/forge-skills-engine.md) and [Gate G1 evaluation](docs/skills-engine-evaluation.md)
- [Onboarding & rebrand migration](docs/forge-onboarding-migration.md)
- [Upstream architecture documentation](docs/architecture.md) and [development guide](docs/development.md)

For coding agents, follow [AGENTS.md](AGENTS.md).

## Upstream attribution & license

FORGE builds upon [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) by DeepSeek AI (MIT License). Upstream licenses, copyrights, and third-party notices are preserved in [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
