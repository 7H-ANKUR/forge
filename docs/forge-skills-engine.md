# FORGE Phase 3 — Intelligent Agent Skills Engine

FORGE's Agent Skills Engine combines a native Rust SQLite FTS5 Skill Vault and deterministic multi-stage router (`native/forge-skills-engine`) with the existing DeepSeek Harness Cordis runtime (`ctx.skills`, `agent/pre-step`, `agent.ctx.skills.register()`, `ctx.commands`, `tools/pre-execute`, and Typert `@Remote`).

## Architecture Overview

1. **Native Rust Core Engine (`native/forge-skills-engine`)**: Compiled binary communicating with Node.js over persistent NDJSON JSON-RPC on stdio, backed by `rusqlite` with bundled SQLite FTS5 (`porter unicode61`).
2. **Cordis Host Service (`@deepseek-ai/dsh-forge-skills`)**: Manages the persistent worker lifecycle, registers a `modelInvocable: false` catalog provider on `ctx.skills`, subscribes to `agent/pre-step` for automatic/manual skill routing, registers active skills into `agent.ctx.skills`, enforces `tools/pre-execute` script approval, and publishes `forgeSkills.*` `@Remote` endpoints.
3. **Slash Commands (`@deepseek-ai/dsh-command-skills`)**: Provides `/skills` (`list`, `search`, `add`, `remove`, `approve`, `why`, `info`, `mode`, `reload`, `install`, `sync`, `trust`, `pin`, `block`, `unblock`) inside chat sessions without shell execution of arguments.
4. **CLI Parity (`forge skills`)**: Shares the same `$DSH_HOME/skills-vault.sqlite` and Rust worker binary for `status`, `list`, `search`, `info`, `mode`, `install`, `sync`, `enable`, `disable`, `trust`, `remove`, and `eval`.
5. **Settings UI (`@deepseek-ai/dsh-client-ui-forge-skills`)**: Exposes a **Skills** section inside the FORGE Settings modal over `ctx.remote.forgeSkills` using `--dsw-alias-*` surface tokens.

## Progressive 4-Stage Skill Loading

1. **Stage 1 — Discovery**: Startup indexes lightweight metadata (`name`, `description`, `source_type`, `trust_level`, `tags`, `token_estimate`, `has_scripts`) without injecting skill bodies into prompts.
2. **Stage 2 — Selection**: At `agent/pre-step`, the Rust router detects project stack markers (TypeScript, Next.js, Rust, Python, Docker, etc.), analyzes user task intent and synonyms, filters out chitchat, retrieves FTS5 BM25 candidates, scores specificity/stack/intent/negative cues, and applies a Jaccard diversity filter capped at 3 skills and 2,500 tokens.
3. **Stage 3 — Activation**: Only selected skills have their full `SKILL.md` body loaded, registered dynamically into `agent.ctx.skills`, and injected as a bounded `<skill_content>` message paired with a concise `<system-reminder>` summary (`Applied skills: ...` or `Suggested skills: ...`).
4. **Stage 4 — Supporting Resources**: Files in `scripts/`, `references/`, `resources/`, and `assets/` are hashed and stored in `skill_files`, never loaded upfront, and fetched lazily through `loadResource` with canonical path containment.

## Routing Modes

- **OFF (`off`)**: Automatic routing is skipped; manually added `/skills add <name>` skills still activate cleanly.
- **SUGGEST (`suggest`)**: Identifies top matching skills and emits a lightweight `<system-reminder>` suggestion list without activating unrequested automatic skills until approved via `/skills approve <name>` or `/skills add <name>`.
- **AUTO (`auto`, default)**: Automatically activates bounded relevant skills, merges manual overrides with priority, and respects per-session exclusions from `/skills remove <name>` as well as global and per-project `pin`/`block` rules.

## External Catalog Ingestion (`rmyndharis/antigravity-skills`)

FORGE supports zero-execution ingestion from Git repositories (`https://github.com/rmyndharis/antigravity-skills.git`, subpath `skills`) and local directories. Ingestion validates every `SKILL.md` against the Agent Skills specification (`name` kebab-case rules, YAML frontmatter bounds up to 256 KiB, total skill directory size up to 10 MiB, and existence of supporting file references), separates non-fatal warnings from fatal errors, preserves MIT attribution/license metadata, and computes SHA-256 content hashes for incremental updates.

## Built-in Gap Skills

After auditing the 307 directories in `rmyndharis/antigravity-skills`, FORGE ships four built-in gap skills under `skills/` marked with `metadata.maintainer: FORGE` and trust level `builtin`: `forge-codebase-exploration`, `forge-docker-containerization`, `forge-integration-testing`, and `forge-typescript-monorepo`.

## Security and Trust Model

Every skill carries a trust classification (`builtin`, `user_trusted`, `imported_reviewed`, `imported_unreviewed`, `rejected`) stored with source provenance and content hash in SQLite. Ingestion never executes any script, rejects parent-directory traversal (`..`) and symlink escapes out of the skill root, screens prompt-injection/exfiltration phrases, escapes framing close tags (`</skill_content>`, `</system-reminder>`), and hooks `tools/pre-execute` so commands touching scripts under an `imported_unreviewed` skill trigger an explicit `{ kind: 'ask' }` approval gate.
