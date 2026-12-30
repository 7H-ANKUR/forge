"use client";

import { useEffect, useRef } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

gsap.registerPlugin(ScrollTrigger);

export function MonumentalFooterWordmark() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const ctx = gsap.context(() => {
      gsap.fromTo(
        "[data-footer-mark]",
        { yPercent: 28, opacity: 0.25 },
        {
          yPercent: 0,
          opacity: 1,
          ease: "none",
          scrollTrigger: {
            trigger: el,
            start: "top bottom",
            end: "bottom bottom",
            scrub: 0.6,
          },
        }
      );
    }, el);

    return () => ctx.revert();
  }, []);

  return (
    <div
      ref={ref}
      aria-hidden="true"
      className="overflow-hidden border-t border-[#232730] bg-[#0E0F12] px-4 pt-10 pb-2 text-center select-none"
    >
      <div
        data-footer-mark
        className="text-[clamp(4.5rem,21vw,18rem)] font-bold leading-[0.8] tracking-[-0.05em] text-[#1A1D23] will-change-transform"
      >
        FORGE<span className="text-[#FF6A1A]/75">.</span>
      </div>
    </div>
  );
}
