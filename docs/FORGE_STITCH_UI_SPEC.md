# FORGE — Complete Desktop Installer & Application UI Specification (Stitch Design Handoff)

> **Purpose:** This document gives **Google Stitch** (or any UI/product designer) the complete context, visual design system, screen inventory, exact copy, component states, and layout hierarchy needed to design the **entire FORGE desktop experience** — from the Windows installer wizard through first-launch onboarding, the main workspace, Plugins, Settings, Skills Vault, Project Memory, Model Hub, MCP Hub, right-side developer tools, updates, errors, and uninstaller.

---

## 1. Product Identity & Brand

- **Product name:** `FORGE`
- **Tagline:** `"Your AI. Your Models. Your Workspace."`
- **Core promise:** Open-source, local-first, model-independent AI developer environment combining a desktop app and CLI over one shared local runtime. No mandatory vendor account, no cloud lock-in, secrets stored in the OS keyring (`Windows Credential Manager` / Linux `Secret Service`).
- **Brand assets in repo:**
  - Full logo (icon + wordmark): `assets/brand/forge-logo-full.svg`
  - Icon mark: `assets/brand/forge-logo-icon.svg`
  - Desktop/tray icons: `apps/desktop/resources/icon-windows.png`, `icon-macos.png`, `tray-windows.ico`
- **Desktop platforms:** Windows 10/11 (primary NSIS `.exe` installer), Linux (AppImage / deb), macOS (DMG).
- **Theme direction:** **Dark-first graphite developer aesthetic** with restrained forged-orange accents (`#FF6A1A`), crisp 0.5px hairlines, and a clean light-mode counterpart.

---

## 2. Design System & Tokens

### 2.1 Color Palette (Exact Repo Tokens)

| Token Role | Dark Mode (Default) | Light Mode | Source Token |
| --- | --- | --- | --- |
| App Canvas / Base | `#14161A` | `#FFFFFF` | `--forge-bg-base` / `--dsw-alias-bg-base` |
| Layer 1 / Elevated Shell & Sidebar | `#1D2026` | `#F5F6F7` | `--forge-bg-elevated` / `--dsw-alias-bg-layer-1` |
| Layer 2 / Cards & Settings Panels | `#242830` | `#FFFFFF` | `--forge-bg-surface` / `--dsw-alias-bg-layer-2` |
| Layer 3 / Active Hover & Raised Panels | `#2A2F38` | `#EDF0F4` | `--dsw-static-neutral-bluish-800` |
| Primary Text | `#FFFFFF` | `#0F1115` | `--forge-text-primary` |
| Secondary / Muted Text | `#8B95A1` | `#61666B` | `--forge-text-secondary` |
| Accent Primary (Forged Orange) | `#FF6A1A` | `#FF6A1A` | `--forge-accent-primary` |
| Accent Hover | `#FF8A33` | `#FF8A33` | `--forge-accent-secondary` |
| Accent Pressed | `#E05810` | `#E05810` | `--dsw-static-forge-600` |
| Accent Spark / Highlight | `#FFB23F` | `#FFB23F` | `--forge-accent-spark` |
| Accent Subtle Tint | `rgba(255, 106, 26, 0.14)` | `#FFF5EE` | `--dsw-static-forge-50` |
| Success | `#22C55E` (`#4ED17E` soft) | `#22C55E` | `--dsw-static-green-500` |
| Warning / Stale / Needs Review | `#F59E0B` (`#F7AD31` soft) | `#DD8629` | `--dsw-static-amber-500` |
| Error / Destructive | `#F25A5A` / `#EF4444` | `#EC1313` | `--dsw-static-red-400` / `-500` |
| Info / Graph Link | `#60A5FA` / `#3B82F6` | `#2563EB` | `--dsw-static-blue-400` / `-500` |
| Neutral Border Hairline | `0.5px solid #424957` (or translucent l4) | `0.5px solid rgba(0, 0, 0, 0.16)` | `--dsw-alias-border-l4` |
| Progress Track (Installer) | `#3A414E` | `#E9ECF2` | `$InstallerTrack` |

> **Important rule for Stitch:** Use orange (`#FF6A1A`) **sparingly** — for primary CTAs, active indicators, progress bars, selected chips, and spark highlights. Keep 90% of surfaces calm graphite/slate so code, diffs, and dense developer tools stay readable.

### 2.2 Typography

- **UI Sans:** `Inter` / `Segoe UI` / `-apple-system` / `Helvetica Neue`
- **Brand Display:** `Montserrat` (wordmark / welcome hero)
- **Monospace (Code, Diffs, IDs, Terminal):** `JetBrains Mono` / `SF Mono` / `Fira Code` / `Consolas`
- **Weights:** `400` (regular body), `500` (buttons, labels, nav items), `600` (headings, section titles), `700` (hero wordmark only). Avoid non-standard weights like `510`.

### 2.3 Corner Radius Scale (`docs/ui-radius.md`)

Ordinary rounded surfaces use a smooth superellipse (`superellipse(1.5)` feel). Keep circles (`50%`) and full pills (`999px`) strictly circular.

| Role | Typical Height / Example | Radius | Token |
| --- | --- | --- | --- |
| Small detail | `< 20px` (keycaps, inline code, tiny badges) | `4px` | `--dsw-radius-xs` |
| Compact control | `20–28px` (small buttons `sm`, compact menu items, chips) | `8px` | `--dsw-radius-sm` |
| Standard control | `32–40px` (default buttons `md`, inputs, selects, nav rows) | `12px` | `--dsw-radius-md` |
| Large control / nested group | Code blocks, diffs, preview cards, `SegmentedTabs`, standard menus | `16px` | `--dsw-radius-lg` |
| Independent content card | Settings cards, skill cards, memory cards, provider cards, guide entries | `20px` | `--dsw-radius-xl` |
| Main enclosing surface | Composer, modals/dialogs, floating panels | `28px` | `--dsw-radius-panel` |

- **Nested rule:** Standard menu (`R16`, `4px` padding) holds `R12` items. `SegmentedControl` (`R12`, `4px` inset) holds `R8` segments. `SegmentedTabs` (`R16`, `4px` inset) holds `R12` tabs.

### 2.4 Window Dimensions

| Surface | Dimensions | Chrome |
| --- | --- | --- |
| Windows Installer / Updater / Uninstaller | **`600 × 600 px`** (fixed square, centered, DPI-scaled) | Frameless custom rounded window with drag header (`504×48`) + custom `−` / `×` controls |
| First-Launch Welcome Window | **`680 × 740 px`** | Frameless transparent titlebar (`42px` overlay) |
| Main Desktop Workspace | **`1280 × 820 px`** default (`min 520 × 600 px`) | Custom titlebar overlay (`42px` height), collapsible left sidebar + main stage + dockable right sidebar |

---

## 3. End-to-End User Flow

```text
[1] Windows Installer (.exe)
     ├── 1A. Installer Welcome / Basic Setup (600×600)
     ├── 1B. Expanded Install Location Picker (inline expansion)
     ├── 1C. Installing / Extraction Progress (4-stage bar)
     ├── 1D. Installation Complete ("Launch now")
     └── 1E. Error / Running-App / Extraction-Report / Update-Wait / Uninstall States
          │
          ▼  (Launch FORGE)
[2] First-Launch Onboarding Window (680×740)
     ├── 2A. Welcome Screen ("Connect AI Provider" | "Explore FORGE")
     └── 2B. Provider Setup (7 providers + Test Connection + Save & Continue)
          │
          ▼  (Enter Main App)
[3] Main Desktop Workspace (1280×820)
     ├── Left Navigation Rail + Workspaces/Sessions List
     ├── Main Stage (switches between):
     │    ├── [3A] Chat / Conversation (Default + Empty Home State + Composer + Slash Menu + Docks)
     │    ├── [3B] Plugins (My Plugins / Discover / Detail / Install / Approvals)
     │    ├── [3C] Schedules (Tasks & Session Reminders)
     │    ├── [3D] Memory (Phase 5 — 6 tabs + Details Drawer + Modals)
     │    ├── [3E] Model Hub (Phase 6 — 6 tabs + Routing Preview + INR Budgets)
     │    └── [3F] MCP Hub (Phase 6 — 5 tabs + Custom Server + Tool Permissions)
     ├── Right Dockable Sidebar (Files, Document Preview, Terminal, Browser)
     └── Settings Modal (Overlay — General, Account, Models, Agent Presets, Skills Vault, Remote)
```

---

## 4. Phase 1: Desktop Installer Screens (`600 × 600 px`)

All installer screens support **Light** and **Dark** themes (follows Windows `AppsUseLightTheme` by default via `/THEME=auto|light|dark`).

### Screen 1A — Installer Welcome (Basic Setup)
- **Top bar:** Draggable empty space (`504×48`) on left; custom `−` (Minimize, `40×32`) and `×` (Close, `40×32`) buttons on top-right.
- **Hero center (`Y: 174`, height `196`):** Full-width centered **FORGE** emblem + wordmark (`brand-dark.bmp` / `brand.bmp`).
- **Secondary link above primary button (`Y: 438`):** Ghost/text button **`Choose location`** (`136×28`).
- **Primary CTA (`Y: 490`, `120×44` or wider pill):** Solid Forged Orange `#FF6A1A` button **`Install now`**.
- **Design upgrade opportunity for Stitch:** While preserving the clean `600×600` minimalist square spirit, add subtle version badge (`v0.3.0-rc.4`), short tagline (`Your AI. Your Models. Your Workspace.`), optional quiet checkbox row or compact summary (`Per-user install · ~325 MB`), and crisp dark-graphite card elevation so it feels like a flagship modern developer installer instead of a bare blank square.

### Screen 1B — Installer Location Expanded
- Replaces `Choose location` button at `Y: 434` with:
  - Bordered path input box (`384×34`, rounded `R10–R12`) displaying e.g. `C:\Users\<user>\AppData\Local\Programs\FORGE`.
  - **`Browse`** button (`80×34`, outlined) on the right.
- **Inline validation status line (`Y: 542`, centered):**
  - Invalid path: `"Choose a full local folder path. Drive roots, system folders, links and special characters are not supported."`
  - Existing non-empty folder: `"Choose an empty folder or the registered FORGE installation folder."`
  - Read-only path: `"This location is not writable. Choose a folder available to the current user."`
  - Disk space: `"There is not enough free disk space. Choose another location."`
  - Per-user conflict: `"This installer supports the current user only. Uninstall the existing all-users installation first."`

### Screen 1C — Installing / Progress Screen
- Same `600×600` frameless window with centered FORGE brand mark (optionally subtle glowing orange forge anvil pulse).
- **Progress bar (`Y: 482`, `472×6` rounded pill):**
  - Track: `#3A414E` (dark) / `#E9ECF2` (light)
  - Fill: Forged Orange `#FF6A1A` → `#FF8A33` gradient
- **Stage status label (`Y: 512`, centered):** Cycles through 4 exact stages:
  1. `"Preparing installation… %d%"`
  2. `"Extracting files… %d%"`
  3. `"Installing files… %d%"`
  4. `"Finishing installation… %d%"`
  5. `"Cleaning temporary files… %d%"`
- *(Stitch upgrade idea: show a quiet 4-step micro-stepper beneath the bar + estimated status hint so users know installation is healthy.)*

### Screen 1D — Installation Complete (Finish Screen)
- Centered FORGE logo + subtle green success indicator (`#22C55E`) — *"FORGE is ready"* / `"Installation complete"`.
- Optional **"What's included"** compact checklist card (Shared CLI `forge`, Built-in Core Skills, Code Graph Engine, OS Keyring Security).
- **Checkbox toggle:** `[✓] Launch now`
- **Primary CTA:** **`Finish`** (`#FF6A1A`).
- *(Fallback banner if launch fails: `"FORGE could not be launched. Retry, or clear Launch now and close the installer."`)*

### Screen 1E — Installer Update, Error & Uninstall Variants
- **Silent/Auto-Update Wait Overlay:** `"Installing the update. The app will restart automatically when the update is complete."` + indeterminate/percent orange progress bar.
- **App Running Warning:** `"FORGE is running. Quit it from the system tray and try again."`
- **Extraction / Directory Failure Report:** Heading (`"The application files could not be extracted."`), hint text, expandable `"Show details"` / `"Hide details"` monospace log box, **`Copy error details`** button (`"Error details were copied to the clipboard."`), saved report path banner.
- **Uninstaller States (`600×600` matching style):**
  1. Multi-location ownership warning (`"FORGE is installed in multiple locations"`, shows registered path + target path + `"Continue cleaning uninstall directory"`).
  2. Blocked file retry dialog (`"This file could not be deleted..."`).
  3. Unsafe scope / Incomplete abort (`"The removal scope could not be verified. No deletion was started."`).
  4. Uninstall complete (`"Uninstall completed"`, optional `"Save cleanup report…"` if leftover registry entries remain). Note: **never deletes `$DSH_HOME` (`~/.dsh`) user sessions/memories.**

---

## 5. Phase 2: First-Launch Onboarding Window (`680 × 740 px`)

No DeepSeek account or FORGE cloud signup is ever required.

### Screen 2A — Welcome Screen
- Top minimal frameless titlebar (`42px`, draggable).
- Centered **FORGE** full SVG logo (`384×96`).
- **Heading:** `"Welcome to FORGE"`
- **Tagline (highlighted muted/orange):** `"Your AI. Your Models. Your Workspace."`
- **Description:** `"Connect your preferred AI provider and build with the models you choose. No vendor lock-in. Your workspace stays yours."`
- **Two actions:**
  - Primary (`#FF6A1A`): **`Connect AI Provider`**
  - Secondary (outlined): **`Explore FORGE`** (skips directly into workspace — Files, Terminal, Memory, Skills, MCP Hub all work without a configured model!)

### Screen 2B — Connect AI Provider Screen
- **Provider Selection Grid** (7 selectable cards with active orange border + `"Configured"` green badge when already saved):
  1. **OpenAI** — API key
  2. **Google Gemini** — API key
  3. **Anthropic** — API key
  4. **OpenRouter** — API key
  5. **Groq** — API key
  6. **Ollama** — Local server URL (`http://localhost:11434/v1`), API key optional
  7. **Custom OpenAI-Compatible** — Provider ID + Protocol selector (`OpenAI Completions`, `OpenAI Responses`, `Anthropic Messages`, `Google Gemini`)
- **Configuration Form:**
  - `API Key` (password input with masked preview placeholder; marked `(Optional)` for Ollama/Custom)
  - `Base URL` (URL input)
  - `Default Model ID` (dropdown populated from live `Test Connection` discovery, or manual text input fallback)
  - **`Test Connection`** button (`Testing…` loading state)
- **Live Status Banner:**
  - Success (green): `"Connected — 18 models available."` or `"Connected to endpoint. Enter a Model ID below."`
  - Error (red): real validation/auth/network message (no fake success states)
- **Footer Actions:** `Back` (ghost link on left) | `Explore FORGE` (secondary) + **`Save & Continue`** (primary `#FF6A1A`) on right.
- **Note:** Raw API keys go straight to OS keyring (`Windows Credential Manager` / Linux `Secret Service`).

---

## 6. Phase 3: Main Desktop Workspace Shell (`1280 × 820 px`)

Persistent 3-column adaptive layout:

1. **Left Navigation Sidebar (`~248–260px`, collapsible):**
   - Top: **FORGE** brand mark + window collapse toggle + **`New Chat`** primary/compact action.
   - **Workspaces & Sessions Tree:** Group sessions by project directory (with directory picker, expand/collapse, active session highlight, search/filter, context menu: rename, open in app, export, delete).
   - **Primary Panel Switchers (`sidebar.panellist`):**
     - `Chat / Workspace` (default active session view)
     - `Plugins` (`ui-plugin-manager`)
     - `Schedules` (`ui-schedule`)
     - `Memory` (`ui-forge-memory` — Phase 5)
     - `Model Hub` (`ui-forge-model-hub` — Phase 6)
     - `MCP Hub` (`ui-forge-mcp-hub` — Phase 6)
     - *(`More` / pin-unpin customization actions via `ui-entry-customization`)*
   - Bottom Footer: **Settings** gear trigger + Connection status dot (`Connected` / `Reconnecting`) + Update indicator pill (when an update is downloading/ready: `New version`, `64%`, `Install & restart`).

2. **Main Stage (Fluid center column)** — hosts whichever panel is selected (`Chat`, `Plugins`, `Schedules`, `Memory`, `Model Hub`, `MCP Hub`).

3. **Right Dockable Sidebar (`~380–460px`, resizable, per-session tabs via `ui-dockkit`):**
   - **Guide / Empty Launcher:** Cards (`R20`, `40×40` `R10` neutral icon tiles) for opening `Workspace Files`, `New Terminal`, `Browser`.
   - **Files Tab (`ui-sidebar-files`):** Project file tree, search/filter, git change badges, open-in-app menu.
   - **Document Preview Tab (`ui-sidebar-documentpreview`):** Bounded file viewer supporting Markdown, syntax-highlighted code, HTML, PDF, Office (LibreOffice kit), and plain text.
   - **Terminal Tab (`ui-sidebar-terminal`):** Integrated interactive shell/PTY terminal (multiple terminal tabs supported).
   - **Browser Tab (`ui-sidebar-browser`, Desktop only):** Sandboxed HTTP(S) web preview/browser tab.

---

## 7. Detailed Main Stage Screens

### 7.1 Chat / Conversation Screen (`ui-conversation`, `ui-chat`, `ui-tool`, `ui-deliverables`)

- **Session Header:**
  - Active session title + workspace folder chip
  - **Background Jobs Roster (`ui-jobs`)** badge/dropdown with streaming job output drawer
  - **Agent Terminals** action button
  - **Session Panel toggle (`ui-session-panel`)** — floating overlay showing Environment & session metadata
  - **Right Sidebar toggle**
- **Empty Home / New Session State:**
  - Centered FORGE mark + greeting / quick-start workspace cards
  - If no AI provider is configured yet: calm non-blocking banner *"Connect an AI provider to start chatting — Files, Terminal, Skills, and Memory are ready to use."* with **`Connect Provider`** button.
- **Message Stream:**
  - **Turn Outline Rail** (subtle vertical jump rail for long conversations)
  - **User Message Bubbles** (`R20`, secret masking automatically hides API keys typed by user)
  - **Assistant Messages:**
    - Markdown, syntax-highlighted code blocks (`R16`), inline copy button
    - **Tool Call Cards (`ui-tool`):** Collapsible execution tree (file reads/edits, bash/pwsh, web search, Code Graph queries, MCP tool calls) with status pills (running / passed / failed)
    - **Approval Cards (`ui-approval`):** Inline permission gate when a command, script, or MCP tool requires approval (`Allow once`, `Allow for session`, `Deny`)
    - **User Questions Card (`ui-user-questions`):** Structured interactive multiple-choice prompt from the agent
    - **Trajectory View (`ui-trajectory`):** Optional developer mode trace & step inspection
    - **Turn Tail Cards (`ui-deliverables`):** `Changed files` diff card (`R16`, `40×40` `R10` icon tile) + `Delivered files` cards
    - **Recommendation Card (`ui-action-cards`):** Optional suggestion card offering a related page or plugin
    - **Message Action Strip:** Copy, Quote (`message-quotes`), Like / Dislike feedback (`ui-message-feedback` modal on Dislike)
- **Floating Bottom Composer (`R28` main enclosing surface):**
  - **Context Docks above composer (`conversation.input.dock`):**
    1. **Goal Bar (`ui-goal`):** Active `/goal` tracking progress strip
    2. **Session Skills Dock (`ui-forge-skills`):** Shows:
       - `Selected in chat` chips (orange accent, `×` to unselect from chat)
       - `Auto-selected` / `Active for task` badges (verified runtime state)
       - `Suggested skills` cards when routing mode is `Suggest` (`Approve & Use` | `Dismiss`)
    3. **Session Memory Dock (`ui-forge-memory`):** Shows which project memories were injected into the current turn with click-to-inspect details
  - **Text Input + Attachments:** Drag-and-drop files (`ui-file-drag`), paste images/files (`ui-attachment`)
  - **Floating Trigger Popups (`R16` container, `R12` items):**
    - **`/` Slash Command Menu (`ui-commands`):** Built-in commands (`/plan`, `/goal`, `/compact`, `/schedule`, `/skills`, `/memory`, `/index`, `/models`, `/providers`, `/routing`, `/mcp`, `/export`, `/feedback`) **plus custom skills**. Each skill row shows a **human-readable Title** (e.g., `Backend Architect`, `Bash Pro`, `Bazel Build Optimization`) on the left and a **concise, word-boundary-safe description** on the right (no repeated title prefix, no mid-word cut).
    - **`@` Reference Menu (`ui-reference`):** Files, symbols, sessions.
  - **Bottom Composer Control Bar:**
    - `+` Attach file button
    - **Permission Preset selector (`ui-permission-presets`)** (e.g. `Workspace Write`, `Read Only`, `Full Access`)
    - **Plan Mode toggle (`ui-plan`)**
    - **Model / Provider selector (`ui-model-selection`)** (quick switch without restart + `/model` popup)
    - **Token / Context Occupancy meter** (`R8` compact pill, expandable stats strip)
    - **Send / Stop button** (circular `#FF6A1A` arrow icon)

---

### 7.2 Plugins Screen (`ui-plugin-manager`, `ui-connector-account`)

- **Header:** `"Plugins"` title, **`Refresh`**, **`+ Add plugin`** primary button.
- **View Tabs (`SegmentedTabs`):** `My Plugins` (`Installed`), `Built-in`, `Experimental` / `Discover`.
- **My Plugins Workspace:**
  - Status summary strip (Running / Disabled / Problem / Beta badges)
  - Plugin cards (`R20`): Name, version badge (`v1.x.x`), source (`Built-in` / `npm` / `Git` / `Local`), enable/disable `Switch`, `Configure`, `Open details`, `Uninstall` (for user-installed).
  - **Restart / Override notices** when profile changes require restart or are shadowed by higher-priority config.
- **Plugin Detail View:**
  - Breadcrumb: `Plugins / <Plugin Name>`
  - Source metadata card (code source, package name, version)
  - **Components / Parts list** with search filter, per-part lifecycle phase badge (`Pending`, `Loading`, `Running`, `Failed`, `Unloading`), per-part enable `Switch`.
  - Embedded companion configuration sections (`ui-settings-shell`, `ui-settings-agent-loop`, `ui-settings-subagent`, `ui-settings-web-search`).
  - **Connector Accounts (`ui-connector-account`):** OAuth sign-in / connection status rows for external CLI/MCP app plugins.
- **Add Plugin Modal (`R28`):**
  - Spec input (`npm package`, `GitHub repo URL`, or `local directory path`)
  - Collapsible **Install Guide & Examples** (`Fill example` buttons)
  - **Registry Source Selector:** `Default`, `npm Official`, `Custom URL`
  - **Security Warning Banner:** *"Plugins run locally with your user permissions. Only install trusted sources."*
  - **Build Approval Dialog (`BuildApproval`):** Explicit consent prompt before running plugin build scripts.

---

### 7.3 Schedules Screen (`ui-schedule`)

- Manage recurring tasks (cron) and one-time reminders attached to target Sessions.
- List cards (`R20`): Task title, schedule expression, next run time, target session link, active/paused `Switch`, Edit/Delete/Run Now actions.
- Create/Edit Schedule modal (`R28`).

---

### 7.4 Project Memory Screen — Phase 5 (`ui-forge-memory`)

- **Header:** `"Project Memory"`, subtitle, **`Re-check evidence`**, **`Refresh`**, **`+ Add memory`** primary button.
- **No-Project Empty State:** Prompt to select a workspace folder.
- **Stale Banner (conditional amber alert):** `"{count} stale memory item(s) detected because referenced files or commits changed."`
- **6 Sub-Navigation Tabs (`SegmentedTabs`, `R16`):**
  1. **Overview** — Compact KPI cards (`Total memories`, `Semantic`, `Decisions`, `Episodes`, `Needs review`, `Stale`, `Last updated`, `Memory status`), Quick actions (`Search memories`, `Add memory manually`, `Open all memories`, `Review stale ({count})`), **Recent activity timeline** (`Created`, `Updated`, `Verified`, `Marked stale`, `Forgotten`).
  2. **All Memories** — Search bar (hybrid FTS5 + Code Graph retrieval showing match score pills: `FTS`, `Graph +`, `Recency`, `Conf`, `Validity ×`, `Via graph: symbols` + token budget meter), Filter chips (`Type`: All/Semantic/Decisions/Episodes · `Validity`: Valid/Stale/Needs verification/Invalidated · `Source`: File/Commit/Event/User note), Sort dropdown (`Most recent`, `Oldest`, `Highest confidence`, `Lowest confidence`, `Recently verified`). Compact memory rows/cards showing title, preview, type pill, validity badge, confidence %, evidence count, updated date.
  3. **Decisions** — Filtered architectural/technical decision memories showing rationale, alternatives, trade-offs.
  4. **Project Knowledge** — Filtered semantic conventions & facts.
  5. **Episodes** — Filtered development events & solved issues.
  6. **Settings** — Switches & sliders: Auto-capture, Enable retrieval, Review before save, Max results, Retrieval token budget.
- **Memory Details Drawer / Slide-Over Panel:**
  - Full content, ID, type, created/updated/verified timestamps, confidence, validity status.
  - Sections: `Rationale`, `Alternatives considered`, `Trade-offs`, `Related files`, `Related symbols`, `Evidence records` (each tagged `Verified` green / `Unverified` neutral / `Stale` amber).
  - Actions: `Verify`, `Mark for review`, `Edit`, `Forget` (confirmation modal).
- **Add Memory Modal (`R28`):** Title, Type (`Semantic`/`Decision`/`Episode`), Content, Rationale/Alternatives/Trade-offs (for decisions), Related files.

---

### 7.5 Model Hub Screen — Phase 6 (`ui-forge-model-hub`)

- **Header:** `"Model Hub"`, subtitle, **`Refresh`**.
- **6 Sub-Navigation Tabs (`SegmentedTabs`, `R16`):**
  1. **Overview** — Compact stat tiles (`Active providers`, `Available models`, `Routing mode`, `Spend today (INR)`, `Spend this month (INR)`, `Budget status`, `Saved profiles`, `Local requests`) + **Last routing decision** card.
  2. **Providers** — 13 cloud provider catalog cards (showing `Connected` green / `Available` neutral / `API key required`), links to secure OS keyring key setup in Settings → Models.
  3. **Local Models** — 5 local runtime cards (Ollama, LM Studio, vLLM, llama.cpp, Custom LAN OpenAI-compatible). Endpoint URL input, **`Discover models`** button, status badges (`Reachable`, `Unreachable`, `Insecure HTTP (LAN)`), discovered model chips. (Never auto-downloads models.)
  4. **Routing** — 5 routing mode selector cards (`Manual`, `Auto`, `Budget`, `Performance`, `Local-First`), toggles: `Local-only privacy policy`, `Allow cloud fallback in Local-First mode`, `Automatic pre-chunk fallback on retryable errors`, **`Save routing policy`**. Includes **Test Routing Decision** sandbox (enter sample prompt → `Preview route` shows chosen model + reason).
  5. **Usage & Budgets** — Exchange rate banner (`1 USD = ₹XX.XX`), Usage ledger table (tokens reported, missing usage count, INR cost estimate, local = `₹0.00`), Budget limits form (`Daily limit (INR)`, `Monthly limit (INR)`, `USD to INR rate`, `Action at 100% limit`: Warn / Block cloud / Switch to cheaper fallback / Prefer local model).
  6. **Profiles** — Reusable saved model profile cards showing `Primary` + `Fallback` chain, routing preference, Delete button.

---

### 7.6 MCP Hub Screen — Phase 6 (`ui-forge-mcp-hub`)

- **Header:** `"MCP Hub"`, subtitle, **`Refresh Registry`**, **`Refresh`**.
- **5 Sub-Navigation Tabs (`SegmentedTabs`, `R16`):**
  1. **Discover** — Search bar (`Search GitHub, PostgreSQL, Playwright, Slack, Docker...`), **7 Category filter chips** (`All`, `Source Control`, `Databases`, `Browser & Web`, `Productivity`, `Cloud & Infra`, `Dev Environments`, `Other`), Marketplace grid of integration cards (`R20`):
     - Display name, description, publisher, transport (`stdio` / `SSE` / `HTTP`)
     - Trust badge: `Verified by FORGE` (green) / `Community` (blue/neutral) / `Unverified` (amber)
     - State badge: `Available` / `Connecting` / `Connected` / `Needs auth` / `Failed` / `Disabled` / `Disconnected`
     - Action: **`Configure & Connect`**
  2. **Connected** — Active MCP servers list with tool count (`{count} tool(s)`), status dot, **`Test connection`**, **`Reconnect`**, **`Disconnect`**, **`Remove`**.
  3. **Custom Server** — Toggle between **`Guided form`** and **`Advanced JSON`**. Fields: Server name, Description, Transport (`stdio`/`http`/`sse`), Command & Arguments (or URL), Environment variables (`KEY=VALUE`), Headers. Security rule notice: *"Use `${credential:REF}` placeholders — plaintext secrets are rejected."* Required approval checkbox for local commands: *"I approve running this local command with my user permissions."* **`Save & Connect`**.
  4. **Permissions** — Per-server/per-tool governance table: Tool name, description, **`Enabled`** switch, **`Require approval`** switch.
  5. **Activity** — Redacted chronological audit log of MCP connections, tool invocations, permission denials, and registry refreshes.

---

### 7.7 Settings Modal (`ui-settings`, `R28` Enclosing Dialog)

Left vertical nav list inside the modal + right scrollable content pane + header with **`Open configuration file`** button and `×` Close.

| Order | Nav Section | Contents |
| --- | --- | --- |
| `-10` | **Account** *(optional)* | Legacy DeepSeek account info/sign-out & notification prefs (non-mandatory) |
| `0` | **General** | Groups: `General`, `Display & Conversation`, `Interaction & Shortcuts` (`ui-shortcuts` keybinding editor), `Notifications`, `Data Management` (session log export / chat import), `Updates & Channel` (`Stable` / `Development` / `Nightly` + unlock warning modal), Developer Tools switch (`Show code work view: trajectory, diffs, full agent presets`), Current version footer |
| `10` | **Models** | Provider directory cards (`R20`), **`Add model provider`** (`Catalog` vs `Custom API` modal), API key masked input with reveal/replace/clear & env fallback status, Base URL, Advanced Retry policy (`Transient` / `All errors`, max retries, backoff, error codes), Model list customization |
| `20` | **Agent Presets** | Manage default agent presets (`standard`, `cordis`, `ptc`, etc.) for new sessions |
| `25` | **Skills** *(FORGE Skills Vault)* | Unified library (NO separate Antigravity/Built-in tabs!): **Scope selector** (`Global default` vs `This project`), **Routing Mode** `SegmentedControl` (`Off` / `Suggest` / `Auto`), **Current Conversation Skills** strip, **Add Skills to Library** bar (folder / `SKILL.md` / parent dir / Git URL / repo subdir + `Browse Folder...` + `Import` + `Sync Catalog` + `Reload`), **Search bar** (FTS5) + **3 clean filter pills** (`All Skills`, `Selected in chat`, `Auto-routing enabled`), **Compact Unified Skill Cards** (`R20`): Human-readable formatted title (e.g., `Frontend Developer`), subtle `Core` tag only on the 4 built-in skills, **accurate 5-state indicator** (`Available`, `Selected in chat`, `Auto-selected`, `Active for task`), `Auto-route` switch, **`+ Use in chat`** / `Unselect from chat`, **`Inspect`**, **`Refresh`** (NO destructive `Remove` button on normal cards!). Expandable Inspector shows Canonical ID, Version, Content hash, Source path/repo, License, Token count, Trust/Validation, full `SKILL.md` instructions, and Stage 4 supporting files. |
| — | **Remote Connection** | Host / remote connection configuration (`remote-connection`) |

---

## 8. Global System Overlays, Notices & Recovery States

- **Startup Fatal Crash / Recovery Dialog:** Friendly error summary + pending services list + diagnostic log file path + actions: `Exit`, `Restart`, `Disable third-party plugins, back up profile patch, and restart`, `Get diagnostic report`.
- **Mandatory Update Window:** Blocking branded screen with version delta, release notes summary, download progress bar, restart CTA.
- **Host Version Changed Banner:** `"Service version changed — reload to load the latest version."` (`Reload` | `Later`).
- **Connection Toast / Pill:** `Reconnecting…` / `Connected` / `Connection error — click to reconnect`.
- **Quit Confirmation Dialog:** When background jobs or active agent turns are running.
- **Desktop System Tray Menu:** Quick open FORGE, status, check for updates, quit.

---

## 9. Ready-to-Paste Prompt for Google Stitch

> Copy this prompt into Stitch alongside the spec above when generating screens:

```text
Design the complete UI system for **FORGE** ("Your AI. Your Models. Your Workspace.") — an open-source, local-first, model-independent AI developer desktop application and Windows installer.

Visual Language:
- Dark-first graphite developer aesthetic (#14161A canvas, #1D2026 elevated sidebar/shell, #242830 cards, #2A2F38 hover) with restrained forged-orange accents (#FF6A1A primary, #FF8A33 hover, #FFB23F spark highlight). Include a matching clean light theme.
- Semantic colors: #22C55E success/verified/connected, #F59E0B warning/stale/needs-review, #F25A5A error/destructive, #60A5FA info/graph links.
- Typography: Inter/Segoe UI for UI, Montserrat for the FORGE display wordmark, JetBrains Mono for code/IDs/logs.
- Geometry: smooth superellipse corners (8px compact controls, 12px buttons/inputs, 16px code/menus/tabs, 20px content cards, 28px composer/modals), 0.5px crisp hairlines, calm flat dark elevation with no heavy drop shadows on ordinary cards.

Design every screen in this cohesive family:
1. Windows Installer (600×600 frameless square): Welcome ("Install now" + "Choose location"), Expanded path picker with validation, 4-stage extraction progress bar, Finish screen ("Launch now" + what's included), Error/details report, and Uninstall screen.
2. First-Launch Onboarding (680×740): Welcome ("Connect AI Provider" | "Explore FORGE") and 7-provider setup screen (OpenAI, Gemini, Anthropic, OpenRouter, Groq, Ollama, Custom OpenAI-compatible) with live Test Connection and discovered model picker.
3. Main Desktop Workspace (1280×820): Left rail (New Chat, workspace session tree, Nav: Chat, Plugins, Schedules, Memory, Model Hub, MCP Hub, bottom Settings/Update status), Main Chat Stage (empty state, message stream with tool call cards, approval cards, changed-files diff card, floating R28 composer with Goal/Skills/Memory docks and polished "/" slash menu showing readable titles + concise descriptions), Right dockable sidebar (Files, Document Preview, Terminal, Browser).
4. Plugins page (My Plugins, Built-in, Discover, Detail with component lifecycle toggles, Add Plugin modal with security warning).
5. Project Memory page (Overview, All Memories with hybrid FTS+Graph search scores, Decisions, Project Knowledge, Episodes, Settings + Details slide-over drawer showing verified/stale evidence).
6. Model Hub page (Overview, 13 Cloud Providers, Local Models discovery, Intelligent Routing with prompt preview sandbox, Usage & INR Budgets ledger, Profiles).
7. MCP Hub page (Discover marketplace across 7 categories with trust badges, Connected servers, Custom Server form/JSON with ${credential:REF} note, Tool Permissions governance table, redacted Activity log).
8. Settings modal (General, Account, Models, Agent Presets, Unified FORGE Skills Vault with Off/Suggest/Auto routing, accurate 5-state badges Available/Selected in chat/Auto-selected/Active for task, clean compact skill cards without Remove button, and expandable SKILL.md Inspector).
```
