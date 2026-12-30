"use client";

import { useState } from "react";

const AGENTS = [
  {
    name: "coordinator",
    role: "Plan & review",
    state: "working" as const,
    activity: "Waiting on test summary",
    accent: "#FF8A33",
  },
  {
    name: "indexer",
    role: "Code Graph",
    state: "done" as const,
    activity: "360 files · 0 cycles",
    accent: "#22C55E",
  },
  {
    name: "auditor",
    role: "Secret check",
    state: "approval" as const,
    activity: "pnpm test pending approval",
    accent: "#F59E0B",
  },
];

const FEED = [
  {
    time: "14:02:11",
    agent: "coordinator",
    color: "#FF8A33",
    text: "Delegated graph boundary scan to indexer and security sweep to auditor.",
  },
  {
    time: "14:02:14",
    agent: "indexer",
    color: "#22C55E",
    text: "graph_impact finished on refreshKeyringToken (3 callers, 0 import cycles).",
  },
  {
    time: "14:02:18",
    agent: "auditor",
    color: "#F59E0B",
    text: "Requested approval: execute vitest suite for packages/llm/forge-model-hub.",
  },
  {
    time: "14:02:21",
    agent: "coordinator",
    color: "#FF8A33",
    text: "Holding merge step until user approves or denies auditor tool request.",
  },
];

const TASKS = [
  { id: "T1", title: "Scan import cycles in packages/context", owner: "indexer", status: "Done" },
  { id: "T2", title: "Check pre-outbound redactor patterns", owner: "auditor", status: "Needs approval" },
  { id: "T3", title: "Summarize diff & evidence links", owner: "coordinator", status: "Queued" },
];

export function SwarmPreview() {
  const [teamEnabled, setTeamEnabled] = useState(true);
  const [selectedAgent, setSelectedAgent] = useState(0);

  return (
    <div className="overflow-hidden rounded-xl border border-[#303640] bg-[#111112] font-mono shadow-2xl">
      {/* Top chrome */}
      <div className="flex items-center justify-between border-b border-[#26262B] bg-[#171719] px-4 py-2.5 text-[11px] text-[#969DA8]">
        <span>~/forge</span>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setTeamEnabled((v) => !v)}
            className="rounded border border-[#303640] bg-[#1F232A] px-2 py-0.5 text-[10px] hover:border-[#FF6A1A]/60"
          >
            team:{" "}
            <span className={teamEnabled ? "text-[#22C55E]" : "text-[#969DA8]"}>
              {teamEnabled ? "enabled" : "off"}
            </span>
          </button>
          <span className="hidden text-[#666E79] sm:inline">/swarm</span>
        </div>
      </div>

      <div className="p-4 text-[11.5px] sm:p-5">
        <div className="mb-3 text-center">
          <span className="text-xs font-bold tracking-[0.2em] text-[#FF8A33]">
            FORGE
          </span>
          <p className="mt-0.5 text-[11px] text-[#666E79]">
            swarm · &ldquo;keyring refactor verification&rdquo; ·{" "}
            <span className="text-[#22C55E]">follow: on</span>
          </p>
        </div>

        {/* Agent Roster */}
        <div className="grid gap-2 border-y border-[#26262B] py-3 sm:grid-cols-3">
          {AGENTS.map((a, idx) => {
            const active = selectedAgent === idx;
            return (
              <button
                key={a.name}
                type="button"
                onClick={() => setSelectedAgent(idx)}
                className={`flex items-start gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-colors ${
                  active
                    ? "border-[#FF6A1A]/50 bg-[#1F232A]"
                    : "border-[#26262B] bg-[#171719] hover:border-[#303640]"
                }`}
              >
                <span
                  className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[#303640] bg-[#14161A] text-[10px] font-bold"
                  style={{ color: a.accent }}
                  aria-hidden="true"
                >
                  {a.name.slice(0, 2).toUpperCase()}
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-semibold text-[#F5F5F5]">
                      {a.name}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[10.5px]">
                    {a.state === "working" && (
                      <span className="text-[#22C55E]">● working</span>
                    )}
                    {a.state === "done" && (
                      <span className="text-[#22C55E]">✓ done</span>
                    )}
                    {a.state === "approval" && (
                      <span className="text-[#F59E0B]">! approval</span>
                    )}
                  </div>
                  <p className="mt-0.5 truncate text-[10px] text-[#666E79]">
                    {a.activity}
                  </p>
                </div>
              </button>
            );
          })}
        </div>

        {/* Activity Feed */}
        <div className="mt-3">
          <p className="mb-2 text-[10.5px] font-semibold uppercase tracking-wider text-[#969DA8]">
            Activity &amp; Messages{" "}
            <span className="font-normal text-[#666E79]">(illustrative preview)</span>
          </p>
          <div className="space-y-1.5 rounded-lg border border-[#26262B] bg-[#14161A] p-3">
            {FEED.map((item, i) => (
              <div key={i} className="flex flex-col gap-0.5 sm:flex-row sm:gap-2.5">
                <span className="shrink-0 text-[10.5px] text-[#666E79]">
                  {item.time}
                </span>
                <span
                  className="w-24 shrink-0 text-[10.5px] font-semibold"
                  style={{ color: item.color }}
                >
                  {item.agent}
                </span>
                <span className="text-[11px] text-[#D2D6DC]">{item.text}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Optional Shared Task Board */}
        {teamEnabled && (
          <div className="mt-3 rounded-lg border border-[#26262B] bg-[#171719] p-3">
            <p className="mb-2 text-[10.5px] font-semibold uppercase tracking-wider text-[#969DA8]">
              Shared Task Board
            </p>
            <div className="space-y-1.5">
              {TASKS.map((t) => (
                <div
                  key={t.id}
                  className="flex flex-wrap items-center justify-between gap-2 text-[11px]"
                >
                  <span className="text-[#F5F5F5]">
                    <span className="mr-2 text-[#666E79]">{t.id}</span>
                    {t.title}
                  </span>
                  <span className="text-[10.5px] text-[#969DA8]">
                    {t.owner} ·{" "}
                    <span
                      className={
                        t.status === "Done"
                          ? "text-[#22C55E]"
                          : t.status === "Needs approval"
                          ? "text-[#F59E0B]"
                          : "text-[#666E79]"
                      }
                    >
                      {t.status}
                    </span>
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
