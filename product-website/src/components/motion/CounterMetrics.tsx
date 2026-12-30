"use client";

import { useEffect, useRef } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

gsap.registerPlugin(ScrollTrigger);

const HEADLINE_METRICS = [
  {
    target: 93.66,
    decimals: 2,
    suffix: "%",
    label: "Skills Hit@3",
    detail: "161 labeled cases · 309 indexed skills (Gate G1)",
  },
  {
    target: 4.54,
    decimals: 2,
    suffix: "ms",
    label: "Routing latency p50",
    detail: "Native Rust SQLite FTS5 Vault (Gate G1)",
  },
  {
    target: 556,
    decimals: 0,
    suffix: "ms",
    label: "Cold 50k LOC index",
    detail: "360 TS/JS/Python files · 4 WASM workers (Spike S9)",
  },
  {
    target: 0,
    decimals: 0,
    suffix: "",
    label: "Residual secret leaks",
    detail: "Pre-outbound redactor across 5 repos (Gate G3)",
  },
];

export function CounterMetrics() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const ctx = gsap.context(() => {
      const nums = el.querySelectorAll<HTMLElement>("[data-counter]");
      nums.forEach((node) => {
        const target = parseFloat(node.dataset.target || "0");
        const decimals = parseInt(node.dataset.decimals || "0", 10);
        const suffix = node.dataset.suffix || "";
        const obj = { val: 0 };

        gsap.to(obj, {
          val: target,
          duration: 1.4,
          ease: "power3.out",
          scrollTrigger: {
            trigger: node,
            start: "top 85%",
            once: true,
          },
          onUpdate: () => {
            node.textContent = `${obj.val.toFixed(decimals)}${suffix}`;
          },
        });
      });
    }, el);

    return () => ctx.revert();
  }, []);

  return (
    <div
      ref={ref}
      className="grid gap-10 border-y border-[#262B34] py-12 sm:grid-cols-2 lg:grid-cols-4"
    >
      {HEADLINE_METRICS.map((m) => (
        <div key={m.label}>
          <div
            data-counter
            data-target={m.target}
            data-decimals={m.decimals}
            data-suffix={m.suffix}
            className="font-mono text-4xl font-semibold tracking-[-0.03em] text-[#F5F5F5] tabular-nums sm:text-5xl"
          >
            {m.target.toFixed(m.decimals)}
            {m.suffix}
          </div>
          <p className="mt-2.5 text-sm font-medium text-[#FF8A33]">
            {m.label}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-[#7F8794]">
            {m.detail}
          </p>
        </div>
      ))}
    </div>
  );
}
