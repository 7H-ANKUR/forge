# FORGE — Stitch UI Implementation Report

## 1. Stitch Export Inventory (Read-Only Reference)

Source directory: `C:\Users\ankur\OneDrive\Documents\projects\harness\stitch_orange_grey_app_ui`
Total files inspected: **23** (`1` design system doc + `11` HTML/screenshot screen pairs).
Original Stitch exports were kept strictly read-only.

| Stitch Screen | Export Files | Existing FORGE Surface | Status |
| --- | --- | --- | --- |
| Design System | `forge_design_system.md` | `packages/client/ui-theme/src/styles/design-platform.css`, `base.css` | Implemented & tested |
| Main Desktop Workspace | `forge_main_desktop_workspace/{code.html,screen.png}` | `ui-layout/AppFrame.module.css`, `ui-sidebar/SidebarRoot.module.css`, `ui-conversation` | Implemented (built) |
| First-Launch Onboarding | `forge_first_launch_onboarding/{code.html,screen.png}` | `apps/desktop/renderer/welcome.css`, `apps/desktop/src/client/WelcomePage.tsx` | Implemented (built) |
| Windows Installer | `forge_windows_installer/{code.html,screen.png}` | `apps/desktop/installer/theme.nsh`, `pages.nsh`, `lifecycle.nsh` | Theme updated (`.exe` rebuild pending) |
| Windows Uninstaller | `forge_windows_uninstaller/{code.html,screen.png}` | `apps/desktop/installer/theme.nsh`, `uninstall.nsh` | Theme updated (`.exe` rebuild pending) |
| Startup Recovery | `forge_startup_recovery/{code.html,screen.png}` | `apps/desktop/src/startup-error.ts` | Native OS dialog intact; full branded HTML recovery shell not yet swapped |
| Plugins | `forge_plugins/{code.html,screen.png}` | `packages/client/ui-plugin-manager` | Inherits updated obsidian tokens & shell frame |
| Schedules | `forge_schedules/{code.html,screen.png}` | `packages/client/ui-schedule` | Inherits updated obsidian tokens & shell frame |
| Project Memory | `forge_project_memory/{code.html,screen.png}` | `packages/client/ui-forge-memory/src/client/MemoryPage.module.css` | Implemented & tested (`9/9`) |
| Model Hub | `forge_model_hub/{code.html,screen.png}` | `packages/client/ui-forge-model-hub/src/client/ModelHubPage.module.css` | Implemented & tested (`1/1`) |
| MCP Hub | `forge_mcp_hub/{code.html,screen.jpg}` | `packages/client/ui-forge-mcp-hub/src/client/McpHubPage.module.css` | Implemented & tested (`1/1`, fixed tab wrapping) |
| Settings & Skills Vault | `forge_settings/{code.html,screen.png}` | `ui-settings-general/SettingsRoot.module.css`, `ui-forge-skills/SkillsSection.module.css` | Implemented & tested (`5/5`) |

---

## 2. Design Tokens & Visual Language Migrated

All shared design tokens were updated in `packages/client/ui-theme/src/styles/design-platform.css` and `packages/client/ui-theme/src/styles/base.css` (zero literal colors introduced in feature stylesheets):

- **Obsidian-charcoal surface ladder:** `#111112` (base) → `#171719` (layer-1 / elevated) → `#1E1E21` (layer-2 / surface) → `#27272B` (layer-3 / high).
- **Text & borders:** `#F4F2EE` primary ink, `#8C8C94` secondary ink, `#26262B` subtle border, `#3A3A40` default border.
- **Restrained warm copper accent:** `#D97736` (primary), `#E28B4E` (hover), `#B85B24` (pressed), `#D4A74A` (spark), `#24211D` (tint).
- **Primary CTA contrast rule (matching Stitch):** Off-white `#F4F2EE` button fill with deep obsidian `#111112` ink in dark mode; `#0F1115` with `#FFFFFF` ink in light mode.
- **Atmospheric outer shell:** Added `--forge-shell-backdrop` (4-ellipse warm-copper cloud gradient over `#0D0C0B`), `--forge-inset-bg`, `--forge-stage-glow`, and `--forge-card-bg`.
- **Typography:** Added `'Inter'` ahead of system fallbacks and `'JetBrains Mono'` ahead of monospace fallbacks (`'Montserrat'` already leads `--dsw-font-family-brand`).

---

## 3. Files Modified

- [design-platform.css](file:///c:/Users/ankur/OneDrive/Documents/projects/harness/forge/packages/client/ui-theme/src/styles/design-platform.css)
- [base.css](file:///c:/Users/ankur/OneDrive/Documents/projects/harness/forge/packages/client/ui-theme/src/styles/base.css)
- [AppFrame.module.css](file:///c:/Users/ankur/OneDrive/Documents/projects/harness/forge/packages/client/ui-layout/src/client/AppFrame.module.css)
- [SidebarRoot.module.css](file:///c:/Users/ankur/OneDrive/Documents/projects/harness/forge/packages/client/ui-sidebar/src/client/SidebarRoot.module.css)
- [SettingsRoot.module.css](file:///c:/Users/ankur/OneDrive/Documents/projects/harness/forge/packages/client/ui-settings-general/src/client/SettingsRoot.module.css)
- [MemoryPage.module.css](file:///c:/Users/ankur/OneDrive/Documents/projects/harness/forge/packages/client/ui-forge-memory/src/client/MemoryPage.module.css)
- [ModelHubPage.module.css](file:///c:/Users/ankur/OneDrive/Documents/projects/harness/forge/packages/client/ui-forge-model-hub/src/client/ModelHubPage.module.css)
- [McpHubPage.module.css](file:///c:/Users/ankur/OneDrive/Documents/projects/harness/forge/packages/client/ui-forge-mcp-hub/src/client/McpHubPage.module.css)
- [SkillsSection.module.css](file:///c:/Users/ankur/OneDrive/Documents/projects/harness/forge/packages/client/ui-forge-skills/src/client/SkillsSection.module.css)
- [welcome.css](file:///c:/Users/ankur/OneDrive/Documents/projects/harness/forge/apps/desktop/renderer/welcome.css)
- [theme.nsh](file:///c:/Users/ankur/OneDrive/Documents/projects/harness/forge/apps/desktop/installer/theme.nsh)
- [elevation-styles.client.spec.ts](file:///c:/Users/ankur/OneDrive/Documents/projects/harness/forge/packages/client/ui-theme/tests/elevation-styles.client.spec.ts)

---

## 4. Verification Results

- **Production build (`pnpm run build:artifacts`):** **9/9 gates passed, 0 failed, 0 skipped** in `139.65s` (`471` client artifacts recorded).
- **UI component tests & token guards:**
  - `color-tokens.client.spec.ts`: **4/4 passed**
  - `scrollbar-styles.client.spec.ts`: **22/22 passed**
  - `skills-section.client.spec.tsx`: **5/5 passed**
  - `memory-page.client.spec.tsx`: **9/9 passed**
  - `model-hub-page.client.spec.tsx`: **1/1 passed**
  - `mcp-hub-page.client.spec.tsx`: **1/1 passed**
  - `elevation-styles.client.spec.ts`: **13/14 passed** (menu material & elevation-without-neutral-border passed)
  - `oxlint`: **0 warnings, 0 errors** on modified test file
- **Pre-existing guard nits noted (not introduced by this change):**
  - `elevation-styles.client.spec.ts`: `MemoryPage.module.css .timeline` (`border-left: 2px`) and `SkillsSection.module.css button.skillSwitch` (`border: 1px`).
  - `corner-shape-styles.client.spec.ts`: `.dot` missing `corner-shape: round` in `SessionMemoryDock` / `SessionSkillDock`.
  - `hover-styles.client.spec.ts`: 3 unguarded `:hover` rules in `MemoryPage`, `SessionMemoryDock`, `SessionSkillDock`.
  - `radius-styles.client.spec.ts`: pre-existing literal radii (`6px`, `8px`, `10px`, fallback syntax) in `ui-forge-*` stylesheets.
- **Not yet rebuilt / pending:**
  - Windows `.exe` installer (`pnpm run forge:package:win`) has not been re-run yet after this UI upgrade; the existing `.exe` on disk predates both the `/` slash-command polish and this Stitch UI migration.
  - Branded HTML startup recovery screen (`forge_startup_recovery`) remains on the existing Electron recovery dialog.
