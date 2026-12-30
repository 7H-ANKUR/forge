"use client";

import { useState } from "react";

const SLASH_COMMANDS = [
  { cmd: "/models", hint: "[provider]", desc: "Switch active provider or local runtime" },
  { cmd: "/routing", hint: "[policy]", desc: "Change manual, auto, budget, or local-first routing" },
  { cmd: "/swarm", hint: "", desc: "Open live subagents & delegation monitor" },
  { cmd: "/plan", hint: "", desc: "Toggle inline Plan Mode & PLAN READY review" },
  { cmd: "/skills", hint: "<search>", desc: "Browse or route Agent Skills Vault" },
  { cmd: "/memory", hint: "<query>", desc: "Inspect evidence-backed project memory" },
];

export function TerminalTuiPreview({ compact = false }: { compact?: boolean }) {
  const [showSlash, setShowSlash] = useState(true);
  const [selected, setSelected] = useState(0);
  const [mode, setMode] = useState<"Build" | "Plan">("Plan");

  return (
    <div className="overflow-hidden rounded-xl border border-[#303640] bg-[#111112] font-mono shadow-2xl">
      {/* Terminal window bar */}
      <div className="flex items-center justify-between border-b border-[#26262B] bg-[#171719] px-3.5 py-2 text-[11px] text-[#969DA8]">
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full bg-[#3A3A40]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#3A3A40]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#3A3A40]" />
          <span className="ml-2 text-[#969DA8]">forge — Windows Terminal / POSIX sh</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setMode((m) => (m === "Plan" ? "Build" : "Plan"))}
            className="rounded border border-[#303640] bg-[#1F232A] px-2 py-0.5 text-[10px] text-[#F5F5F5] hover:border-[#FF6A1A]/60"
          >
            Mode: {mode}
          </button>
          <button
            type="button"
            onClick={() => setShowSlash((v) => !v)}
            className="rounded border border-[#303640] bg-[#1F232A] px-2 py-0.5 text-[10px] text-[#FF8A33] hover:border-[#FF6A1A]/60"
          >
            {showSlash ? "Hide / menu" : "Show / menu"}
          </button>
        </div>
      </div>

      {/* TUI body — mirrors apps/cli/src/tui/screens/home.ts */}
      <div className={`px-4 ${compact ? "py-4" : "py-6"} text-[12px] leading-relaxed sm:px-6`}>
        {/* Top minimal tab bar */}
        <div className="flex items-center justify-between text-[11.5px]">
          <div className="flex items-center gap-4">
            <span className="border-b border-[#F5F5F5] pb-0.5 text-[#F5F5F5]">
              forge
            </span>
            <span className="text-[#666E79]">swarm (2)</span>
          </div>
          <div className="flex items-center gap-2 text-[#666E79]">
            {mode === "Plan" && (
              <span className="font-semibold text-[#F59E0B]">PLAN MODE</span>
            )}
            <span className="hidden sm:inline">forge · phase-7.5</span>
          </div>
        </div>

        {/* Centered orange-to-white FORGE block wordmark */}
        <div className={`${compact ? "my-4" : "my-6"} overflow-x-auto text-center select-none`}>
          <pre
            aria-label="FORGE ASCII wordmark"
            className="mx-auto inline-block bg-gradient-to-b from-[#FF6A1A] via-[#FF8A33] to-[#F5F5F5] bg-clip-text text-[7.5px] leading-[1.08] font-bold tracking-tight text-transparent sm:text-[11px] lg:text-[12px]"
          >
{`███████  ██████  ██████   ██████  ███████
██      ██    ██ ██   ██ ██       ██     
█████   ██    ██ ██████  ██   ███ █████  
██      ██    ██ ██   ██ ██    ██ ██     
██       ██████  ██   ██  ██████  ███████`}
          </pre>
          <p className="mt-2.5 text-[11.5px] text-[#969DA8]">
            <span className="text-[#F59E0B]">/swarm</span> for parallel agents ·{" "}
            <span className="text-[#F59E0B]">/models</span> to switch provider
          </p>
        </div>

        {/* Flush slash command popover attached above prompt box */}
        {showSlash && (
          <div
            role="listbox"
            aria-label="Live slash command preview"
            className="mx-auto max-w-xl overflow-hidden rounded-t-md border-x border-t border-[#303640] bg-[#171719]"
          >
            {SLASH_COMMANDS.slice(0, compact ? 4 : 6).map((item, idx) => {
              const active = idx === selected;
              return (
                <button
                  key={item.cmd}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => setSelected(idx)}
                  className={`flex w-full items-center gap-3 px-3 py-1.5 text-left text-[11.5px] transition-colors ${
                    active
                      ? "border-l-2 border-[#FF8A33] bg-[#F2A679] text-[#111112]"
                      : "border-l-2 border-[#3A3A40] text-[#969DA8] hover:bg-[#1F232A]"
                  }`}
                >
                  <span className={`w-20 shrink-0 font-semibold ${active ? "text-[#111112]" : "text-[#F5F5F5]"}`}>
                    {item.cmd}
                  </span>
                  <span className="truncate">
                    {active && item.hint ? `${item.hint} ` : ""}
                    {item.desc}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Composer prompt box */}
        <div
          className={`mx-auto max-w-xl border border-[#303640] border-l-2 border-l-[#FF6A1A] bg-[#191C21] px-3.5 py-2.5 ${
            showSlash ? "rounded-b-md" : "rounded-md"
          }`}
        >
          <div className="flex items-center gap-1.5 text-[12px] text-[#F5F5F5]">
            <span className="text-[#FF8A33]">›</span>
            <span>{showSlash ? SLASH_COMMANDS[selected].cmd : "Audit auth keyring locking and summarize diffs"}</span>
            <span className="inline-block h-3.5 w-1.5 bg-[#FF6A1A]" />
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-[#666E79]">
            <span>
              <span className="text-[#F5F5F5]">{mode}</span> · qwen2.5-coder:14b (Ollama) · local-first
            </span>
            <span>Ctrl+P commands · Tab mode</span>
          </div>
        </div>

        {/* Footer line */}
        <div className="mt-4 flex items-center justify-between text-[10.5px] text-[#666E79]">
          <span>~/projects/forge</span>
          <span>v0.3.0-rc.4 · shared $DSH_HOME</span>
        </div>
      </div>
    </div>
  );
}
