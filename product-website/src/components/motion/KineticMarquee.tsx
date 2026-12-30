"use client";

import { useEffect, useRef } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

gsap.registerPlugin(ScrollTrigger);

const TOKENS = [
  "LOCAL-FIRST",
  "MODEL-INDEPENDENT",
  "CODE GRAPH",
  "SKILLS VAULT",
  "PROJECT MEMORY",
  "MCP HUB",
  "SWARM MONITOR",
  "INTERACTIVE CLI",
  "BUILT IN INDIA",
];

export function KineticMarquee() {
  const trackRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const track = trackRef.current;
    const wrap = wrapRef.current;
    if (!track || !wrap) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const ctx = gsap.context(() => {
      gsap.fromTo(
        track,
        { xPercent: -4 },
        {
          xPercent: -26,
          ease: "none",
          scrollTrigger: {
            trigger: wrap,
            start: "top bottom",
            end: "bottom top",
            scrub: 0.6,
          },
        }
      );
    }, wrap);

    return () => ctx.revert();
  }, []);

  const items = [...TOKENS, ...TOKENS];

  return (
    <div
      ref={wrapRef}
      aria-hidden="true"
      className="overflow-hidden border-y border-[#232730] bg-[#0E0F12] py-8 sm:py-10"
    >
      <div
        ref={trackRef}
        className="flex w-max items-center gap-10 whitespace-nowrap will-change-transform"
      >
        {items.map((label, idx) => (
          <span key={`${label}-${idx}`} className="flex items-center gap-10">
            <span
              className={`text-[32px] font-semibold tracking-[-0.02em] sm:text-5xl lg:text-6xl ${
                idx % 3 === 0 ? "text-[#F5F5F5]/90" : "text-[#262B34]"
              }`}
            >
              {label}
            </span>
            <span className="h-2 w-2 rounded-full bg-[#FF6A1A]" />
          </span>
        ))}
      </div>
    </div>
  );
}
