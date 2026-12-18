# Contributing to FORGE

Thank you for your interest in contributing to **FORGE**!

FORGE is an open-source, local-first, model-independent AI developer platform hosted at `https://github.com/7H-ANKUR/forge`.

## Ways to get involved

- **Report bugs and request features:** Open an issue in [GitHub Issues](https://github.com/7H-ANKUR/forge/issues) with reproduction steps, environment details, and expected behavior.
- **Contribute code via pull requests:** Fork the repository, create a feature branch off `main`, run the relevant Vitest and TypeScript checks (`pnpm run typecheck` and `pnpm run constraints`), and open a pull request.
- **Build plugins and skills:** Create `SKILL.md` agent skills or Cordis plugins compatible with the FORGE plugin API and share them with the community using the `forge-plugin` topic.
- **Improve documentation and guides:** Help expand tutorials, provider guides, and troubleshooting notes for Windows and Linux environments.

## Development standards

1. Keep provider keys strictly inside OS credential storage (Windows Credential Manager / Linux Secret Service) and never commit secrets or credentials.
2. Preserve desktop and CLI runtime parity across shared local configuration.
3. Run verification checks before submitting changes.

Build with models you choose.
