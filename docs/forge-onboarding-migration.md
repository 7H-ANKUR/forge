# FORGE Onboarding & Product Rebrand Migration Specification

## 1. Existing Onboarding Architecture

The upstream DeepSeek Harness baseline gates first-launch entry across three loosely coupled UI layers before a user can reach a productive workspace.

1. **Desktop Pre-Launch Welcome Window (`apps/desktop/src/welcome-window.ts`, `welcome-backend.ts`, `client/WelcomePage.tsx`):** Before revealing the main Electron workspace window, `openInitialWindow()` invokes `needsWelcome(state)` which returns `true` whenever `loggedIn` (`deepseek-account`) is `false` AND `hasApiKey` (`llm-deepseek` `DEEPSEEK_API_KEY`) is `false`. Users configuring OpenAI, Anthropic, Gemini, OpenRouter, Groq, or Ollama still trigger the DeepSeek Welcome window and are presented primarily with **Sign in** (DeepSeek browser OAuth) and **Add API Key** (writing only `llm-deepseek`).
2. **Desktop Post-Sign-In Overlay (`packages/client/ui-settings-account/src/client/DesktopOnboardingEntry.tsx`, `onboarding-state.ts`):** When `dshDesktop` is present and the user holds a DeepSeek account credential, an inert full-screen wizard walks through welcome, balance/top-up, purpose, process, and developer-tools preferences before entering the workspace.
3. **Web Client Onboarding Modals (`packages/client/ui-settings-models/src/client/WelcomeNotice.tsx`, `DeepSeekOnboardingDialog.tsx`):** Outside Desktop, `WelcomeNotice` shows a versioned preview notice stored in `ui-settings-general.welcomeNoticeVersion`, followed by `DeepSeekOnboardingDialog`, which checks `onboardingReadiness()` and prompts exclusively for a DeepSeek OAuth sign-in or `llm-deepseek` API key whenever no provider in the Models join is usable.

In addition, `packages/bundle/base/cordis.patch.yml` defaults `agent-default-model` to `provider: deepseek-official, model: deepseek-flash`, and `ui-conversation` / `ui-model-selection` assumes an active model route is available immediately or surfaces generic prompt failures instead of guiding the user to connect an AI provider while allowing non-AI workspace workflows.

---

## 2. DeepSeek-Specific Authentication & Branding Dependencies

The repository audit identified the following DeepSeek-specific authentication and user-facing brand touchpoints:

| Surface / Package | Current Dependency | Impact on FORGE |
|---|---|---|
| `apps/desktop/src/welcome-api.ts` & `welcome-backend.ts` | `needsWelcome()` checks only `deepseek-account` and `llm-deepseek`; `save()` writes only `DEEPSEEK_API_KEY`. | Forces DeepSeek setup even when other providers are configured and limits quick setup to DeepSeek. |
| `apps/desktop/src/client/WelcomePage.tsx` & `renderer/assets/welcome-brand.svg` | Hardcoded DeepSeek logo wordmark, "Welcome to DeepSeek Harness", DeepSeek browser sign-in flow. | Must become the native FORGE local-first welcome flow with multi-provider selection and "Explore FORGE" skip path. |
| `packages/client/ui-settings-models/src/client/DeepSeekOnboardingDialog.tsx` | Targets only `deepseek-official` / `deepseek-account` via `onboardingReadiness()`. | Replace/extend with provider-independent onboarding supporting OpenAI, Gemini, Anthropic, OpenRouter, Groq, Ollama, and Custom endpoints. |
| `packages/client/ui-settings-account/src/client/` | Mounts `DesktopOnboardingEntry` full-screen wizard and `HeroGreeting` (`deepseek-account` gated). | Disable mandatory post-login recharge wizard; retain optional legacy DeepSeek Account settings for compatibility without blocking startup. |
| `packages/client/ui-brand-official` & `ui-primitives` (`FishLogo`, `BrandWordmark`, `HeroShell`) | Renders whale SVG mark (`PixelWhale`, `FishLogo`, DeepSeek wordmark) in sidebar and blank home hero. | Replace user-facing whale/DeepSeek branding with the official FORGE SVGs (`forge-logo-icon.svg`, `forge-logo-full.svg`). |
| `packages/client/ui-theme/src/styles/design-platform.css` | DeepSeek blue (`--dsw-static-deepseek-*`) accent tokens. | Apply FORGE dark-first graphite palette (`#14161A`, `#1D2026`, `#242830`) and restrained orange accent (`#FF6A1A`, `#FF8A33`, `#FFB23F`) while preserving light mode compatibility. |
| `apps/desktop` packaging & locales | Product name `DeepSeek Harness`, `deepseek-harness-*` artifacts, DeepSeek NSIS bitmaps and installer strings. | Rebrand to `FORGE`, generate platform icons from `forge-logo-icon.svg`, update `locale.ts` and `installer/locales/*.json`. |
| `apps/web`, `packages/client/web/src/boot-page.ts`, `apps/cli` | Titles `DSH Local Build`, boot wordmark `HARNESS`, CLI description referencing DeepSeek Harness. | Rebrand to `FORGE`, add `forge` CLI binary entry alongside `dsh`, add `provider` subcommands sharing Host storage/keyring. |

---

## 3. Components Modified vs. Components Reused

### Reused Upstream Subsystems (Preserved Intact)

- **Agent Execution & Session Engine:** `@deepseek-ai/dsh-agent-loop`, `@deepseek-ai/dsh-agent`, `@deepseek-ai/dsh-session-store`, `@deepseek-ai/dsh-session-persistence-jsonl`, and Cordis plugin lifecycle remain untouched.
- **Provider Wire Engine & Discovery:** `@deepseek-ai/dsh-llm` and `@deepseek-ai/dsh-llm-pi-ai` (`catalogProviders()` already ships built-in support for `openai`, `google`, `anthropic`, `openrouter`, `groq`, and custom `openai-completions` / `openai-responses` / `anthropic-messages` / `google-generative-ai` routes, plus real `GET /models` discovery in `discovery.ts`).
- **Workspace, Terminal, MCP & Settings Plumbing:** `@deepseek-ai/dsh-settings`, `@deepseek-ai/dsh-api-settings-controller`, `@deepseek-ai/dsh-mcp-client`, `@deepseek-ai/dsh-workspace`, `@deepseek-ai/dsh-terminal`, and `@deepseek-ai/dsh-api-gateway` are reused verbatim.

### Modified / New Components

- **Brand Assets & Theme:** Add `assets/brand/forge-logo-full.svg` and `assets/brand/forge-logo-icon.svg` verbatim; regenerate PNG/ICO/BMP assets; update `ui-theme`, `ui-brand-official`, `ui-sidebar`, `ui-conversation`, `apps/web`, and `apps/desktop`.
- **Local-First Onboarding & Empty State:** Replace mandatory DeepSeek sign-in gating in Desktop Welcome (`apps/desktop/src/`) and Web (`ui-settings-models/`) with native FORGE onboarding supporting **Connect AI Provider** (7 providers + real connection testing) and **Explore FORGE** (skip directly into workspace). Add an actionable empty-state prompt when no provider is configured while leaving Files, Terminal, and Settings usable.
- **OS Keyring Credential Storage:** Upgrade `packages/credentials/credentials-local` to store and resolve API keys through OS-backed secure storage (Windows Credential Manager via Win32 `advapi32.dll` / `koffi`, Linux Secret Service via `secret-tool`) with explicit failure when no keyring is available rather than silent plaintext fallback.
- **Shared Provider Configuration & CLI:** Add project-level provider/model override support and expose shared `forge provider` CLI commands (`list`, `add`, `test`, `set-default`, `remove`) backed by the same `$DSH_HOME` profile configuration and OS credential store as Desktop.

---

## 4. Credential Storage Strategy

FORGE keeps secrets out of configuration files, SQLite databases, logs, and browser renderers:

1. **Settings Store Holds References Only:** Provider configs in `cordis.patch.yml` store only non-sensitive metadata (`provider`, `baseURL`, `api`, `models`, and an `apiKeyEnv` reference such as `OPENAI_API_KEY` or `CUSTOM_API_KEY`).
2. **OS-Backed Primary Backend (`credentials-local`):** New `set(ref, value)` writes target **Windows Credential Manager** (`CredWriteW` / `CredReadW` / `CredDeleteW` under target `FORGE/<ref>`) on Windows and **Secret Service** (`secret-tool store/lookup/clear`) on Linux.
3. **Fail-Closed Policy (No Silent Plaintext Fallback):** If OS secure storage is unavailable (for example, a headless Linux environment without D-Bus/keyring) or fails initialization, FORGE surfaces a clear error explaining that OS keyring storage is unavailable rather than silently writing plaintext secrets to disk. Unattended environments can supply process environment variables (`OPENAI_API_KEY`, etc.) or opt in explicitly where consented.
4. **Masking & Renderer Isolation:** Only masked previews (e.g., `sk-••••1234`) and boolean configuration status cross the RPC/IPC bridge via `credentials/describe`; raw secrets never reach React/renderer state.

---

## 5. Supported Providers (Initial Release)

All seven onboarding providers run directly through `@deepseek-ai/dsh-llm-pi-ai` (using `dsh-llm`'s `discoverModels` RPC for real connection checks) without introducing a parallel inference stack:

| Provider | Adapter / Route | Auth Mechanism | Model Discovery & Selection |
|---|---|---|---|
| **OpenAI** | `llm-pi-ai` catalog `openai` | API key (`OPENAI_API_KEY`) | Built-in catalog + live `GET {baseURL}/models` test |
| **Google Gemini** | `llm-pi-ai` catalog `google` | API key (`GEMINI_API_KEY`) | Built-in catalog + live Gemini `/models` test |
| **Anthropic** | `llm-pi-ai` catalog `anthropic` | API key (`ANTHROPIC_API_KEY`) | Built-in catalog + live `/v1/models` test |
| **OpenRouter** | `llm-pi-ai` catalog `openrouter` | API key (`OPENROUTER_API_KEY`) | Built-in catalog + live `GET /models` test |
| **Groq** | `llm-pi-ai` catalog `groq` | API key (`GROQ_API_KEY`) | Built-in catalog + live `GET /models` test |
| **Ollama** | `llm-pi-ai` route `ollama` (`openai-completions`, default `http://localhost:11434/v1`) | Optional API key (none needed for local daemon) | Live discovery via `GET {baseURL}/models` + manual model ID entry |
| **Custom OpenAI-Compatible** | `llm-pi-ai` user-named route (`openai-completions` / other supported protocol) | Optional API key + custom Base URL | Live `GET {baseURL}/models` probe before saving + manual model ID fallback |

---

## 6. Migration & Backward Compatibility Risks

- **Preserving Existing User Data & Paths (`~/.dsh`):** Desktop paths (`resolveDesktopPaths`), session logs (`~/.dsh/sessions`), profile patches (`~/.dsh/profiles/*`), and workspace metadata stay under `$DSH_HOME` (`~/.dsh`) so existing sessions and settings survive upgrades untouched.
- **Legacy Plaintext `.credentials.yaml` Migration:** Existing credentials written by earlier builds into `$DSH_HOME/.credentials.yaml` continue to resolve cleanly on read and are migrated safely into the OS keyring when updated or explicitly migrated, without deleting user history or sessions.
- **Legacy DeepSeek Account Compatibility:** Users with existing DeepSeek accounts or `llm-deepseek` configs keep working seamlessly; legacy `deepseek-account` plugins remain non-mandatory rather than destructively stripped, while upstream MIT attribution and notices (`LICENSE`, `THIRD_PARTY_NOTICES.md`) stay intact.
- **Coexistence of `dsh` and `forge` Commands:** `apps/cli` exposes both `forge` and `dsh` pointing to `lib/bin.js`, keeping existing scripts and CI gates green while enabling native `forge` commands.
