"use client";

import { useEffect, useRef } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

gsap.registerPlugin(ScrollTrigger);

interface ManifestoWord {
  text: string;
  accent?: boolean;
}

const WORDS: ManifestoWord[] = [
  { text: "Everything" },
  { text: "your" },
  { text: "AI" },
  { text: "coding" },
  { text: "workflow" },
  { text: "needs." },
  { text: "One", accent: true },
  { text: "local-first", accent: true },
  { text: "environment.", accent: true },
  { text: "Bring" },
  { text: "any" },
  { text: "model." },
  { text: "Keep" },
  { text: "your" },
  { text: "memory," },
  { text: "your" },
  { text: "code" },
  { text: "graph," },
  { text: "and" },
  { text: "your" },
  { text: "rules." },
];

export function ManifestoReveal() {
  const sectionRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const el = sectionRef.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const ctx = gsap.context(() => {
      const words = el.querySelectorAll<HTMLElement>("[data-manifesto-word]");
      gsap.fromTo(
        words,
        { opacity: 0.16, y: 8 },
        {
          opacity: 1,
          y: 0,
          stagger: 0.08,
          ease: "none",
          scrollTrigger: {
            trigger: el,
            start: "top 75%",
            end: "bottom 55%",
            scrub: 0.7,
          },
        }
      );
    }, el);

    return () => ctx.revert();
  }, []);

  return (
    <section
      ref={sectionRef}
      id="manifesto"
      className="relative bg-[#0E0F12] py-28 sm:py-36 lg:py-44"
    >
      <div className="mx-auto max-w-6xl px-5 sm:px-8 lg:px-12">
        <p className="mb-10 font-mono text-[11px] uppercase tracking-[0.2em] text-[#FF8A33]">
          01 / Philosophy
        </p>

        <h2 className="text-[32px] font-medium leading-[1.18] tracking-[-0.025em] sm:text-5xl lg:text-[62px]">
          {WORDS.map((w, i) => (
            <span
              key={`${w.text}-${i}`}
              data-manifesto-word
              className={`mr-[0.26em] inline-block ${
                w.accent ? "text-[#FF6A1A]" : "text-[#F5F5F5]"
              }`}
            >
              {w.text}
            </span>
          ))}
        </h2>

        <div className="mt-16 grid gap-10 border-t border-[#262A32] pt-10 sm:grid-cols-2 lg:grid-cols-4">
          {[
            {
              num: "01",
              title: "Freedom of models",
              body: "Cloud APIs or local Ollama, LM Studio, vLLM, and llama.cpp — switch anytime.",
            },
            {
              num: "02",
              title: "Project intelligence",
              body: "AST code graphs and evidence-backed memory replace disposable chat history.",
            },
            {
              num: "03",
              title: "Developer control",
              body: "OS keyring credentials, explicit approvals, and inspectable local SQLite state.",
            },
            {
              num: "04",
              title: "Extensible runtime",
              body: "Validated SKILL.md workflows and credential-safe MCP servers over Cordis.",
            },
          ].map((p) => (
            <div key={p.num} className="space-y-2.5">
              <span className="font-mono text-[11px] text-[#FF8A33]">{p.num}</span>
              <h3 className="text-[15px] font-medium text-[#F5F5F5]">
                {p.title}
              </h3>
              <p className="text-[13px] leading-relaxed text-[#7F8794]">
                {p.body}
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
