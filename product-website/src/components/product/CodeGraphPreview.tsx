"use client";

import { useState } from "react";

interface GraphNode {
  id: string;
  label: string;
  pkg: string;
  x: number;
  y: number;
  kind: "core" | "storage" | "ui" | "rust";
  summary: string;
}

interface GraphEdge {
  from: string;
  to: string;
  provenance: "EXTRACTED" | "INFERRED";
}

const NODES: GraphNode[] = [
  {
    id: "store",
    label: "forge-memory-store",
    pkg: "packages/storage/",
    x: 270,
    y: 165,
    kind: "storage",
    summary: "Per-project memory.sqlite (WAL, FTS5, typed graph_nodes, serialized single-writer queue).",
  },
  {
    id: "graph",
    label: "forge-code-graph",
    pkg: "packages/context/",
    x: 110,
    y: 78,
    kind: "core",
    summary: "Offline web-tree-sitter WASM workers, recursive-CTE deps/impact queries & read-only diffs.",
  },
  {
    id: "memory",
    label: "forge-memory",
    pkg: "packages/context/",
    x: 430,
    y: 78,
    kind: "core",
    summary: "Semantic, Decision & Episodic memory with SHA-256 evidence validation and staleness checks.",
  },
  {
    id: "skills",
    label: "forge-skills-engine",
    pkg: "native/ (Rust)",
    x: 110,
    y: 255,
    kind: "rust",
    summary: "Native Rust SQLite FTS5 Skill Vault, SKILL.md validator, and deterministic router.",
  },
  {
    id: "hub",
    label: "forge-model-hub",
    pkg: "packages/llm/",
    x: 430,
    y: 255,
    kind: "core",
    summary: "Cloud & local runtime routing, INR budgets, and pre-outbound secret redaction.",
  },
  {
    id: "ui",
    label: "ui-forge-code-graph",
    pkg: "packages/client/",
    x: 270,
    y: 42,
    kind: "ui",
    summary: "Interactive SVG Code Graph & read-only Git Diffs panel inside Workspace switcher.",
  },
];

const EDGES: GraphEdge[] = [
  { from: "graph", to: "store", provenance: "EXTRACTED" },
  { from: "memory", to: "store", provenance: "EXTRACTED" },
  { from: "ui", to: "graph", provenance: "EXTRACTED" },
  { from: "memory", to: "graph", provenance: "INFERRED" },
  { from: "skills", to: "store", provenance: "INFERRED" },
  { from: "hub", to: "store", provenance: "EXTRACTED" },
  { from: "ui", to: "memory", provenance: "INFERRED" },
];

export function CodeGraphPreview() {
  const [selectedId, setSelectedId] = useState<string>("graph");
  const [filter, setFilter] = useState<"ALL" | "EXTRACTED" | "INFERRED">("ALL");

  const visibleEdges = EDGES.filter(
    (e) => filter === "ALL" || e.provenance === filter
  );
  const activeNode = NODES.find((n) => n.id === selectedId) ?? NODES[0];

  const connectedEdges = visibleEdges.filter(
    (e) => e.from === activeNode.id || e.to === activeNode.id
  );

  return (
    <div className="overflow-hidden rounded-xl border border-[#303640] bg-[#17191D] shadow-2xl">
      {/* Header bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#303640] bg-[#191C21] px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-[#FF6A1A]" />
          <span className="font-mono text-[11px] font-medium text-[#F5F5F5]">
            Code Graph — Interactive Architecture Preview
          </span>
        </div>
        <div className="flex items-center gap-1 rounded-md border border-[#303640] bg-[#14161A] p-0.5 text-[10.5px] font-mono">
          {(["ALL", "EXTRACTED", "INFERRED"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setFilter(mode)}
              className={`rounded px-2 py-0.5 transition-colors ${
                filter === mode
                  ? "bg-[#242830] text-[#F5F5F5]"
                  : "text-[#666E79] hover:text-[#969DA8]"
              }`}
            >
              {mode}
            </button>
          ))}
        </div>
      </div>

      {/* SVG schematic graph */}
      <div className="relative bg-[#14161A] forge-dot-grid px-2 py-4">
        <svg
          viewBox="0 0 540 310"
          className="mx-auto block h-auto w-full max-w-[540px]"
          role="img"
          aria-label="Interactive module dependency schematic of FORGE architecture showing EXTRACTED vs INFERRED edges"
        >
          {/* Edges */}
          {visibleEdges.map((edge, idx) => {
            const from = NODES.find((n) => n.id === edge.from)!;
            const to = NODES.find((n) => n.id === edge.to)!;
            const isHighlighted =
              edge.from === activeNode.id || edge.to === activeNode.id;
            const isInferred = edge.provenance === "INFERRED";
            return (
              <line
                key={idx}
                x1={from.x}
                y1={from.y}
                x2={to.x}
                y2={to.y}
                stroke={
                  isHighlighted
                    ? isInferred
                      ? "#FF8A33"
                      : "#F5F5F5"
                    : "#303640"
                }
                strokeWidth={isHighlighted ? 2 : 1.2}
                strokeDasharray={isInferred ? "5 4" : undefined}
                opacity={isHighlighted ? 0.95 : 0.65}
              />
            );
          })}

          {/* Nodes */}
          {NODES.map((node) => {
            const isActive = node.id === activeNode.id;
            const isRust = node.kind === "rust";
            return (
              <g
                key={node.id}
                transform={`translate(${node.x}, ${node.y})`}
                className="cursor-pointer"
                onClick={() => setSelectedId(node.id)}
                role="button"
                tabIndex={0}
                aria-label={`Inspect ${node.label}`}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setSelectedId(node.id);
                  }
                }}
              >
                <rect
                  x={-72}
                  y={-22}
                  width={144}
                  height={44}
                  rx={9}
                  fill={isActive ? "#242830" : "#191C21"}
                  stroke={isActive ? "#FF6A1A" : isRust ? "#FF8A33" : "#303640"}
                  strokeWidth={isActive ? 1.8 : 1}
                />
                <text
                  textAnchor="middle"
                  y={-2}
                  fill="#F5F5F5"
                  fontSize="10.5"
                  fontWeight="600"
                  fontFamily="ui-monospace, SFMono-Regular, monospace"
                >
                  {node.label}
                </text>
                <text
                  textAnchor="middle"
                  y={12}
                  fill={isRust ? "#FF8A33" : "#666E79"}
                  fontSize="9"
                  fontFamily="ui-monospace, SFMono-Regular, monospace"
                >
                  {node.pkg}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Selected node details */}
      <div className="border-t border-[#303640] bg-[#191C21] px-4 py-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono font-semibold text-[#F5F5F5]">
            {activeNode.pkg}
            {activeNode.label}
          </span>
          <span className="font-mono text-[10.5px] text-[#969DA8]">
            {connectedEdges.length} visible edge{connectedEdges.length === 1 ? "" : "s"}
          </span>
        </div>
        <p className="mt-1 leading-relaxed text-[#969DA8]">{activeNode.summary}</p>
        <p className="mt-2 font-mono text-[10.5px] text-[#666E79]">
          Solid lines: EXTRACTED · Dashed orange: INFERRED · Click any node to inspect (schematic illustration, not a live screenshot).
        </p>
      </div>
    </div>
  );
}
