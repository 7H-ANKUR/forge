"use client";

import { useState } from "react";
import { DEMO_TABS } from "@/lib/site";
import { LightboxImage } from "@/components/ui/LightboxImage";
import { TerminalTuiPreview } from "./TerminalTuiPreview";
import { SwarmPreview } from "./SwarmPreview";

export function DemoTabs() {
  const [activeId, setActiveId] = useState<string>(DEMO_TABS[0].id);
  const active = DEMO_TABS.find((t) => t.id === activeId) ?? DEMO_TABS[0];

  return (
    <div>
      {/* Tab bar */}
      <div
        role="tablist"
        aria-label="FORGE product demonstrations"
        className="flex flex-wrap items-center gap-1.5 border-b border-[#303640] pb-3"
      >
        {DEMO_TABS.map((tab) => {
          const isActive = tab.id === active.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-controls={`demo-panel-${tab.id}`}
              id={`demo-tab-${tab.id}`}
              onClick={() => setActiveId(tab.id)}
              className={`rounded-lg px-3.5 py-2 text-[13px] font-medium transition-colors ${
                isActive
                  ? "border border-[#FF6A1A]/50 bg-[#242830] text-[#F5F5F5]"
                  : "border border-transparent text-[#969DA8] hover:bg-[#1F232A] hover:text-[#F5F5F5]"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Panel */}
      <div
        role="tabpanel"
        id={`demo-panel-${active.id}`}
        aria-labelledby={`demo-tab-${active.id}`}
        className="mt-6"
      >
        <div className="mb-4 flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
          <div>
            <h3 className="text-lg font-semibold text-[#F5F5F5]">
              {active.title}
            </h3>
            <p className="mt-1 max-w-2xl text-sm leading-relaxed text-[#969DA8]">
              {active.description}
            </p>
          </div>
          <span className="shrink-0 font-mono text-[11px] text-[#666E79]">
            {active.caption}
          </span>
        </div>

        <div className="rounded-2xl border border-[#303640] bg-[#191C21] p-2 sm:p-3">
          {active.type === "image" && (
            <LightboxImage
              src={active.src}
              alt={active.alt}
              caption={active.caption}
              width={1280}
              height={1024}
            />
          )}
          {active.type === "tui" && <TerminalTuiPreview />}
          {active.type === "swarm" && <SwarmPreview />}
        </div>
      </div>
    </div>
  );
}
