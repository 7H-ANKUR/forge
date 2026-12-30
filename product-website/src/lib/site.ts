const FALLBACK_SITE_URL = "https://forge-product-website.vercel.app";

/**
 * Normalize the configured canonical production site URL.
 * Rejects trailing slashes, localhost, Vercel git-branch preview URLs, and GitHub repo URLs
 * when evaluating whether a true production origin is configured.
 */
export function resolveCanonicalSiteUrl(): {
  url: string;
  isConfigured: boolean;
} {
  const raw = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (!raw) {
    return { url: FALLBACK_SITE_URL, isConfigured: true };
  }
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    const isVercelGitPreview = host.endsWith(".vercel.app") && host.includes("-git-");
    const isInvalidCanonical =
      host === "localhost" ||
      host === "127.0.0.1" ||
      isVercelGitPreview ||
      host === "github.com";
    if (!isInvalidCanonical && parsed.protocol === "http:") {
      parsed.protocol = "https:";
    }
    const clean = `${parsed.protocol}//${parsed.host}`.replace(/\/+$/, "");
    return { url: clean, isConfigured: !isInvalidCanonical };
  } catch {
    return { url: FALLBACK_SITE_URL, isConfigured: true };
  }
}

export const SITE_CANONICAL = resolveCanonicalSiteUrl();

export const SITE = {
  name: "FORGE",
  tagline: "Your AI. Your Models. Your Workspace.",
  category: "AI Developer Harness",
  positioning:
    "Open-source, local-first, model-independent AI developer harness built in India.",
  description:
    "Meet FORGE, an open-source, local-first AI developer harness. Bring your own models, automate development workflows, understand your codebase, and build with your AI workspace.",
  url: SITE_CANONICAL.url,
  repoOwner: "7H-ANKUR",
  repoName: "forge",
  repoUrl: "https://github.com/7H-ANKUR/forge",
  releasesUrl: "https://github.com/7H-ANKUR/forge/releases",
  issuesUrl: "https://github.com/7H-ANKUR/forge/issues",
  contributingUrl: "https://github.com/7H-ANKUR/forge/blob/main/CONTRIBUTING.md",
  licenseUrl: "https://github.com/7H-ANKUR/forge/blob/main/LICENSE",
  safetyUrl: "https://github.com/7H-ANKUR/forge/blob/main/SAFETY.md",
  thirdPartyUrl: "https://github.com/7H-ANKUR/forge/blob/main/THIRD_PARTY_NOTICES.md",
  docsBaseUrl: "https://github.com/7H-ANKUR/forge/blob/main/docs",
  upstreamUrl: "https://github.com/deepseek-ai/deepseek-harness",
  cordisUrl: "https://github.com/cordiverse/cordis",
  installWindows:
    "irm https://raw.githubusercontent.com/7H-ANKUR/forge/main/scripts/install.ps1 | iex",
  installLinux:
    "curl -fsSL https://raw.githubusercontent.com/7H-ANKUR/forge/main/scripts/install.sh | sh",
  installLinuxWget:
    "wget -qO- https://raw.githubusercontent.com/7H-ANKUR/forge/main/scripts/install.sh | sh",
} as const;

export const NAV_LINKS = [
  { label: "Product", href: "/#product" },
  { label: "Features", href: "/#features" },
  { label: "Developers", href: "/#cli-desktop" },
  { label: "Documentation", href: "/docs" },
  { label: "Community", href: "/community" },
] as const;

export const PLATFORM_SUPPORT = [
  { label: "Windows", detail: "x64 installer & CLI", status: "available" as const },
  { label: "Linux", detail: "x86_64 AppImage & CLI", status: "available" as const },
  { label: "CLI", detail: "Interactive TUI + headless", status: "available" as const },
  { label: "Desktop", detail: "Electron shell (unsigned)", status: "available" as const },
] as const;

export interface FeatureShowcaseItem {
  id: string;
  eyebrow: string;
  title: string;
  description: string;
  status: "Available now" | "In development" | "Planned";
  bullets: string[];
  screenshot?: {
    src: string;
    alt: string;
    caption: string;
    width: number;
    height: number;
  };
  kind: "screenshot" | "code-graph-preview" | "swarm-preview";
  layout: "left" | "right";
}

export const FEATURES: FeatureShowcaseItem[] = [
  {
    id: "skills",
    eyebrow: "AGENT SKILLS ENGINE",
    title: "Intelligent Agent Skills",
    description:
      "Equip coding agents with reusable workflows, domain patterns, and strict safety rules stored in a native Rust SQLite FTS5 Skill Vault.",
    status: "Available now",
    bullets: [
      "Searchable Skills Vault backed by Rust SQLite FTS5 (porter unicode61)",
      "Three routing modes: Off, Suggest, and Auto deterministic selection",
      "Manual activation and per-chat inspection of SKILL.md manifests",
      "SHA-256 integrity verification and approval gates on unreviewed scripts",
      "Zero-execution ingestion for local folders and external Git catalogs",
    ],
    screenshot: {
      src: "/screenshots/skills-vault.png",
      alt: "FORGE Skills Vault interface showing FTS5 search, Off/Suggest/Auto routing modes, and SKILL.md inspector",
      caption: "Skills Vault UI — design preview from the FORGE Stitch workspace system.",
      width: 1280,
      height: 1024,
    },
    kind: "screenshot",
    layout: "right",
  },
  {
    id: "memory",
    eyebrow: "PERSISTENT CONTEXT",
    title: "Persistent Project Memory",
    description:
      "Keep decisions, architecture rules, and turn summaries grounded in verifiable evidence across sessions instead of starting from zero every prompt.",
    status: "Available now",
    bullets: [
      "Semantic, Decision, and Episodic memory tables in per-project memory.sqlite",
      "Evidence-backed records linked to file SHA-256 hashes, excerpts, and git refs",
      "Hybrid FTS5 + Code Graph proximity retrieval within configurable token budgets",
      "Automatic staleness detection when referenced source files or commits change",
      "Full user control to inspect, add, verify, or forget stored memories",
    ],
    screenshot: {
      src: "/screenshots/project-memory.png",
      alt: "FORGE Project Memory screen displaying stale memory alerts, recent activity, and verified ADR records",
      caption: "Project Memory UI — design preview showing evidence confidence and staleness alerts.",
      width: 1280,
      height: 1024,
    },
    kind: "screenshot",
    layout: "left",
  },
  {
    id: "code-graph",
    eyebrow: "CODEBASE INTELLIGENCE",
    title: "Structural Code Graph",
    description:
      "Give agents a typed dependency graph of your repository rather than dumping raw files into context. Powered by offline web-tree-sitter WASM workers and SQLite recursive CTEs.",
    status: "Available now",
    bullets: [
      "Offline TypeScript, TSX, JavaScript, and Python AST extraction",
      "Deterministic symbol discovery (graph_find), deps, impact, path, and cycle detection",
      "Clear provenance tracking separating EXTRACTED edges from INFERRED links",
      "Incremental hash-based re-indexing with strict unique-hash rename tracking",
      "Read-only Git Diffs view sharing the same top-center Workspace switcher",
    ],
    kind: "code-graph-preview",
    layout: "right",
  },
  {
    id: "model-hub",
    eyebrow: "MODEL ORCHESTRATION",
    title: "Model Hub",
    description:
      "Connect cloud providers or local runtimes through one unified interface backed by OS-native credential storage, routing policies, and INR cost visibility.",
    status: "Available now",
    bullets: [
      "13 cloud providers and 5 local runtimes (Ollama, LM Studio, vLLM, llama.cpp, LAN)",
      "Live local model discovery and non-mutating llm/stream waterfall routing",
      "Routing policies: manual, auto, budget, performance, and local-first",
      "Pre-chunk failover chains, locked models, and local-only execution modes",
      "Per-profile usage ledger and INR budget gates (warn, block cloud, prefer local)",
    ],
    screenshot: {
      src: "/screenshots/model-hub.png",
      alt: "FORGE Model Hub displaying connected Ollama, Anthropic, OpenRouter, and LM Studio providers with routing policies",
      caption: "Model Hub UI — design preview with local runtimes, cloud keys, and INR spend.",
      width: 1280,
      height: 1024,
    },
    kind: "screenshot",
    layout: "left",
  },
  {
    id: "mcp-hub",
    eyebrow: "EXTERNAL TOOLS",
    title: "Universal MCP Hub",
    description:
      "Browse curated Model Context Protocol integrations or attach custom servers with credential templates, explicit stdio approvals, and per-tool guards.",
    status: "Available now",
    bullets: [
      "25-entry curated catalogue plus optional untrusted Official MCP Registry refresh",
      "Custom server lifecycle over ctx.mcpManager with ${credential:REF} substitution",
      "Explicit approval gate required for local stdio server commands",
      "Fine-grained per-tool permission guards and project-level server blocks",
      "Secret-redacted tool activity logs and /mcp slash command parity",
    ],
    screenshot: {
      src: "/screenshots/mcp-hub.jpg",
      alt: "FORGE MCP Hub showing Discover, Connected, and Custom Server tabs with GitHub, PostgreSQL, Playwright, and Docker",
      caption: "MCP Hub UI — design preview with credential-safe transports and tool guards.",
      width: 1280,
      height: 1024,
    },
    kind: "screenshot",
    layout: "right",
  },
  {
    id: "multi-agent",
    eyebrow: "COLLABORATION",
    title: "Multi-Agent Swarm Monitor",
    description:
      "Delegate parallel subtasks to subagents, inspect live delegation trees, and monitor activity feeds inside the interactive terminal UI.",
    status: "Available now",
    bullets: [
      "Built-in /swarm view inside the FORGE interactive TUI",
      "Real delegation roster displaying starting, working, waiting, and approval states",
      "Live activity and message feed for inspecting tool calls across agents",
      "Optional shared task board when Team mode is explicitly enabled",
      "Human-in-the-loop approval gates preserved for delegated tool execution",
    ],
    kind: "swarm-preview",
    layout: "left",
  },
];

export const WORKSPACE_MODULES = [
  { name: "Chat", detail: "Streaming multi-model conversations with inline diffs & approvals." },
  { name: "Files", detail: "Repository tree with git status indicators and quick filtering." },
  { name: "Terminal", detail: "Integrated shell sessions grounded in your active workspace." },
  { name: "Browser", detail: "In-workspace preview panel for inspecting local web apps." },
  { name: "Diffs", detail: "Read-only Git diffs viewer integrated into the top switcher." },
  { name: "Skills", detail: "FTS5 Skill Vault with Off / Suggest / Auto routing controls." },
  { name: "Memory", detail: "Verified Semantic, Decision, and Episodic project records." },
  { name: "Code Graph", detail: "Interactive symbol, dependency, and impact exploration." },
  { name: "MCP", detail: "Curated & custom MCP servers with per-tool permission guards." },
] as const;

export const DEMO_TABS = [
  {
    id: "desktop",
    label: "Desktop Workspace",
    title: "Unified 3-column developer shell",
    description:
      "Chat, inline code edits, OS keyring security prompts, and workspace files/terminal/browser panels share one calm obsidian-charcoal layout with a top-center Workspace | Code Graph | Diffs switcher.",
    type: "image" as const,
    src: "/screenshots/desktop-workspace.png",
    alt: "FORGE Desktop Workspace showing agent conversation, inline diff, approval card, and right developer sidebar",
    caption: "Stitch UI design preview · Main Desktop Workspace (v0.3.0-rc.4 layout)",
  },
  {
    id: "cli",
    label: "Interactive CLI",
    title: "Full-screen terminal UI (TUI)",
    description:
      "The standalone FORGE CLI launches a keyboard-first TUI with live slash command discovery, inline Plan Mode review, model/routing selectors, and a direct /swarm monitor — reading the exact same $DSH_HOME state.",
    type: "tui" as const,
    caption: "Authentic rendering based on apps/cli/src/tui/screens/home.ts",
  },
  {
    id: "swarm",
    label: "Agent Swarm",
    title: "Delegated subagents & activity feed",
    description:
      "Monitor active, waiting, and approval-blocked subagents with live event logs and an optional shared task board when Team mode is enabled.",
    type: "swarm" as const,
    caption: "Authentic rendering based on apps/cli/src/tui/screens/swarm.ts",
  },
  {
    id: "models",
    label: "Model Hub",
    title: "Cloud providers & local runtimes",
    description:
      "Discover Ollama, LM Studio, vLLM, and llama.cpp models alongside 13 cloud providers, configure waterfall routing policies, and enforce INR budgets.",
    type: "image" as const,
    src: "/screenshots/model-hub.png",
    alt: "FORGE Model Hub showing local and cloud provider management and INR spend tracking",
    caption: "Stitch UI design preview · Model Hub overview",
  },
  {
    id: "mcp",
    label: "MCP Integrations",
    title: "Credential-safe tool hub",
    description:
      "Connect GitHub, PostgreSQL, Playwright, Docker, or custom MCP servers using ${credential:REF} templates and explicit stdio approval prompts.",
    type: "image" as const,
    src: "/screenshots/mcp-hub.jpg",
    alt: "FORGE MCP Hub showing curated and connected MCP servers",
    caption: "Stitch UI design preview · MCP Hub catalogue",
  },
  {
    id: "memory",
    label: "Project Memory",
    title: "Evidence-backed project knowledge",
    description:
      "Track verified decisions and architectural notes with automatic staleness flags whenever referenced files or git commits change.",
    type: "image" as const,
    src: "/screenshots/project-memory.png",
    alt: "FORGE Project Memory overview with stale memory detection and activity log",
    caption: "Stitch UI design preview · Project Memory panel",
  },
] as const;

export const BENCHMARK_SUITES = [
  {
    id: "skills-g1",
    title: "Skills Engine — Gate G1",
    subtitle: "Native Rust SQLite FTS5 Vault & deterministic router",
    environment: "Windows 11 x64 · Native Rust release build · 309 indexed skills (305 Antigravity + 4 built-in)",
    sourceDoc: "https://github.com/7H-ANKUR/forge/blob/main/docs/skills-engine-evaluation.md",
    date: "Measured against native/forge-skills-engine/eval/dataset.json",
    metrics: [
      { label: "Evaluation cases", value: "161", note: "142 task · 19 negative/off" },
      { label: "Hit@3 (task prompts)", value: "93.66%", note: "Target ≥ 85%" },
      { label: "False activation rate", value: "5.26%", note: "Target ≤ 10%" },
      { label: "Routing latency (p50 / p95)", value: "4.54 / 6.45 ms", note: "Target ≤ 50 ms p50" },
      { label: "Duplicate activation", value: "0.00%", note: "Target 0%" },
      { label: "Max injected overhead", value: "2,499 tok", note: "Target ≤ 2,500 tok" },
    ],
  },
  {
    id: "code-graph-s9",
    title: "Code Graph — Spike S9 Scaling",
    subtitle: "4-worker web-tree-sitter WASM AST + SQLite recursive CTE",
    environment: "Windows 11 x64 · Node v26.13.0 · 360 multi-language files (49,920 LOC, 8,520 symbols, 12,120 edges)",
    sourceDoc: "https://github.com/7H-ANKUR/forge/blob/main/docs/code-graph-evaluation.md",
    date: "Measured via packages/context/forge-code-graph/scripts/bench-s9.mjs",
    metrics: [
      { label: "Cold WASM parse", value: "337.31 ms", note: "4 worker threads" },
      { label: "Cold total index", value: "556.12 ms", note: "89,765 LOC/sec" },
      { label: "Warm no-change scan", value: "145.54 ms", note: "360 files hashed" },
      { label: "Incremental 5-file update", value: "48.50 ms", note: "WAL commit" },
      { label: "Query latency (p50 / p95)", value: "0.039 / 0.051 ms", note: "Recursive CTE" },
      { label: "Peak RSS / JS Heap", value: "187.96 / 13.38 MB", note: "memory.sqlite 7.17 MB" },
    ],
  },
  {
    id: "gate-g3",
    title: "5-Repo Deterministic Eval — Gate G3",
    subtitle: "Code Graph context retrieval & pre-outbound secret redactor",
    environment: "Windows x64 · Node v22.14.0 · Commit c2a1fa3e73 (phase-7.5) · 4 TypeScript + 1 Python repo",
    sourceDoc: "https://github.com/7H-ANKUR/forge/blob/main/docs/forge-gate-g3-evaluation.md",
    date: "2026-12-30 · LLM-in-the-loop A/B run pending live provider key",
    metrics: [
      { label: "Symbol lookups hit", value: "12 / 13", note: "92.3% (1 honest miss)" },
      { label: "Query p50 range", value: "0.18 – 0.42 ms", note: "Across 5 repos" },
      { label: "Warm re-index range", value: "4.8 – 40.0 ms", note: "12× – 52× faster vs cold" },
      { label: "Context size reduction", value: "97.4 – 99.8%", note: "vs raw source baseline" },
      { label: "Residual secret leaks", value: "0", note: "22 pattern hits flagged" },
      { label: "Live LLM A/B edits", value: "Pending", note: "Requires provider API key" },
    ],
  },
] as const;

export interface RoadmapItem {
  phase: string;
  title: string;
  status: "Implemented" | "In development" | "Planned" | "Future research";
  summary: string;
}

export const ROADMAP: RoadmapItem[] = [
  {
    phase: "Phases 1–6",
    title: "Core Harness, Skills, Code Graph, Memory, Model & MCP Hubs",
    status: "Implemented",
    summary:
      "Upstream Cordis plugin runtime, native Rust SQLite FTS5 Skills Engine (Gate G1), WASM Code Graph (Gate G2A), evidence-backed Project Memory, 13 cloud + 5 local model routing, and credential-safe MCP Hub.",
  },
  {
    phase: "Phase 7 & 7.5",
    title: "Desktop Workspace, Interactive Code Graph, Standalone CLI & TUI",
    status: "Implemented",
    summary:
      "Top-center Workspace | Code Graph | Diffs switcher, Stitch dark recovery dialog, zero-dependency Rust CLI launcher (`forge-cli-launcher`), SHA-256-verified installers, and full-screen interactive TUI with /swarm.",
  },
  {
    phase: "Phase 8",
    title: "Hardening, Security & Cross-Platform Release Verification",
    status: "In development",
    summary:
      "Pre-outbound secret redactor, upgraded MCP redaction, Skills Vault SHA-256 integrity checks, cross-platform CI workflow, and Gate G3 deterministic evaluation. Remaining: Authenticode signing, Linux CI packaging, and live LLM A/B run.",
  },
  {
    phase: "Rust Runtime",
    title: "Broader Rust-Native Runtime Transformation",
    status: "Planned",
    summary:
      "FORGE currently includes native Rust components (`forge-skills-engine` and `forge-cli-launcher`). Longer-term migration aims to lower memory overhead, tighten startup latency, strengthen concurrency, and simplify native distribution — without claiming full Rust parity before it is verified.",
  },
  {
    phase: "ARM64 & Beyond",
    title: "ARM64 Builds, Signed Distribution & Deeper Evaluation",
    status: "Future research",
    summary:
      "Investigating win-arm64 and linux-arm64 binaries, reproducible build attestations, expanded AST language grammars, and live multi-model benchmark harnesses.",
  },
];

export const DOCS_SECTIONS = [
  {
    category: "Getting Started",
    items: [
      {
        title: "Quickstart Guide",
        description: "Install FORGE Desktop or CLI, connect a local or cloud provider, and run your first task.",
        href: "https://github.com/7H-ANKUR/forge/blob/main/docs/forge-quickstart.md",
      },
      {
        title: "CLI Distribution & Installation",
        description: "PowerShell and POSIX shell installers, SHA-256 verification, PATH behavior, and offline archives.",
        href: "https://github.com/7H-ANKUR/forge/blob/main/docs/forge-cli-distribution.md",
      },
      {
        title: "Safety & Security Notice",
        description: "Experimental preview boundaries, sandboxing limits, and responsible use guidelines.",
        href: "https://github.com/7H-ANKUR/forge/blob/main/SAFETY.md",
      },
    ],
  },
  {
    category: "Core Subsystems",
    items: [
      {
        title: "Agent Skills Engine",
        description: "Native Rust SQLite FTS5 Skill Vault, SKILL.md validation, and deterministic routing.",
        href: "https://github.com/7H-ANKUR/forge/blob/main/docs/forge-skills-engine.md",
      },
      {
        title: "Code Graph Architecture",
        description: "Offline web-tree-sitter WASM extraction, SQLite recursive CTEs, and provenance tracking.",
        href: "https://github.com/7H-ANKUR/forge/blob/main/docs/forge-code-graph-architecture.md",
      },
      {
        title: "Implementation Map",
        description: "How FORGE extends upstream DeepSeek Harness and Cordis packages via documented seams.",
        href: "https://github.com/7H-ANKUR/forge/blob/main/docs/implementation-map.md",
      },
    ],
  },
  {
    category: "Architecture & Roadmap",
    items: [
      {
        title: "System Architecture",
        description: "Shared $DSH_HOME runtime across Desktop, Web UI, CLI, ACP, and headless SDK profiles.",
        href: "https://github.com/7H-ANKUR/forge/blob/main/docs/architecture.md",
      },
      {
        title: "FORGE Roadmap",
        description: "Completed phases, current hardening work, and the planned Rust-native runtime path.",
        href: "https://github.com/7H-ANKUR/forge/blob/main/docs/forge-roadmap.md",
      },
      {
        title: "Phase 8 Threat Model",
        description: "Pre-outbound secret redaction, MCP credential templates, and Vault integrity controls.",
        href: "https://github.com/7H-ANKUR/forge/blob/main/docs/forge-phase8-threat-model.md",
      },
    ],
  },
  {
    category: "Reports & Evaluations",
    items: [
      {
        title: "Skills Gate G1 Evaluation",
        description: "161 labeled evaluation cases across 309 Vault skills.",
        href: "https://github.com/7H-ANKUR/forge/blob/main/docs/skills-engine-evaluation.md",
      },
      {
        title: "Code Graph Gate G2A Evaluation",
        description: "Cross-runtime compatibility matrix and 50k LOC scaling benchmark.",
        href: "https://github.com/7H-ANKUR/forge/blob/main/docs/code-graph-evaluation.md",
      },
      {
        title: "Gate G3 5-Repo Evaluation",
        description: "Deterministic indexing, context reduction, and secret redaction results.",
        href: "https://github.com/7H-ANKUR/forge/blob/main/docs/forge-gate-g3-evaluation.md",
      },
    ],
  },
] as const;

export const CLI_COMMANDS = [
  { group: "Getting started", cmd: "forge", purpose: "Launch live welcome screen / interactive TUI" },
  { group: "Getting started", cmd: "forge status [--project <dir>] [--json]", purpose: "Inspect server, providers, Vault, Memory, and Graph" },
  { group: "Getting started", cmd: "forge doctor [--project <dir>] [--json]", purpose: "Secret-safe diagnostics with recovery hints" },
  { group: "AI & models", cmd: "forge provider <list|add|test|set-default|remove>", purpose: "Manage providers, OS credentials, and default model" },
  { group: "Development", cmd: 'forge run "<task>" [--project <dir>] [--model <model>]', purpose: "Run a task via the shared headless runtime" },
  { group: "Development", cmd: "forge serve [--host <host>] [--port <port>]", purpose: "Start local FORGE Web/API server (127.0.0.1:3080)" },
  { group: "Project knowledge", cmd: "forge skills <status|list|search|info|mode|install|sync>", purpose: "Manage Agent Skills Vault, routing mode, and trust" },
  { group: "Project knowledge", cmd: "forge memory <status|list|search|show|add|forget>", purpose: "Inspect and manage persistent project memory" },
  { group: "Maintenance", cmd: "forge update [--check] [--channel stable|nightly]", purpose: "Check and install SHA-256-verified CLI updates" },
  { group: "Maintenance", cmd: "forge uninstall [--dry-run] [--yes]", purpose: "Remove standalone CLI while preserving $DSH_HOME" },
] as const;

export interface FaqItem {
  question: string;
  answer: string;
}

export const FAQ_ITEMS: FaqItem[] = [
  {
    question: "What is FORGE?",
    answer:
      "FORGE is an open-source, local-first, model-independent AI developer harness built in India. It brings AI coding agents, a native Rust SQLite FTS5 Skills Vault, offline AST Code Graph intelligence, evidence-backed Project Memory, Model Hub, and universal MCP Hub into one shared local runtime across Desktop, Web UI, and CLI.",
  },
  {
    question: "Is FORGE India's first AI developer harness?",
    answer:
      "FORGE is built in India and positioned by its maintainers as India's first open-source, local-first, model-independent AI developer harness — combining multi-provider model orchestration, persistent project memory, AST code graphs, agent skills, and MCP integrations without requiring a mandatory cloud account. Built in India, open to the world under the MIT License.",
  },
  {
    question: "Which AI models and local runtimes does FORGE support?",
    answer:
      "FORGE supports 13 cloud model providers (including OpenAI, Google Gemini, Anthropic, OpenRouter, and Groq) and 5 local runtimes (Ollama, LM Studio, vLLM, llama.cpp, and custom OpenAI-compatible LAN endpoints) with live local discovery, fallback chains, and INR spend/budget controls.",
  },
  {
    question: "Does FORGE run locally without vendor lock-in?",
    answer:
      "Yes. Sessions, Skills Vault, Code Graph, and Project Memory are stored locally inside $DSH_HOME using SQLite. Provider API keys stay inside OS-backed credential storage (Windows Credential Manager or Linux Secret Service), with no mandatory cloud sign-in.",
  },
  {
    question: "What platforms does FORGE support?",
    answer:
      "FORGE currently publishes Windows (x64) desktop installers and Linux (x86_64) AppImage builds via GitHub Releases, plus a full-screen interactive CLI/TUI (forge / dsh aliases). Windows and Linux desktop builds are currently unsigned preview releases with SHA-256 checksums. ARM64 builds are planned.",
  },
  {
    question: "Is FORGE free and open source?",
    answer:
      "Yes. FORGE is free and open source under the MIT License at github.com/7H-ANKUR/forge. It builds on the MIT-licensed DeepSeek Harness and Cordis plugin runtime, preserving all upstream notices in LICENSE and THIRD_PARTY_NOTICES.md.",
  },
];
