"use client";

import { useEffect, useRef } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { LightboxImage } from "@/components/ui/LightboxImage";

gsap.registerPlugin(ScrollTrigger);

export function ScrollWorkspaceStage() {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const glowRef = useRef<HTMLDivElement>(null);
  const captionRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const wrapper = wrapperRef.current;
    const frame = frameRef.current;
    const glow = glowRef.current;
    const caption = captionRef.current;
    if (!wrapper || !frame) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const ctx = gsap.context(() => {
      const tl = gsap.timeline({
        scrollTrigger: {
          trigger: wrapper,
          start: "top top",
          end: "bottom bottom",
          scrub: 0.75,
        },
      });

      tl.fromTo(
        frame,
        {
          scale: 0.8,
          rotateX: 18,
          y: 48,
          borderRadius: "28px",
        },
        {
          scale: 1,
          rotateX: 0,
          y: 0,
          borderRadius: "16px",
          ease: "power2.out",
        },
        0
      );

      if (glow) {
        tl.fromTo(
          glow,
          { opacity: 0.25, scale: 0.75 },
          { opacity: 0.9, scale: 1.15, ease: "power1.out" },
          0
        );
      }

      if (caption) {
        tl.fromTo(
          caption,
          { opacity: 0, y: 18 },
          { opacity: 1, y: 0, ease: "power2.out" },
          0.35
        );
      }
    }, wrapper);

    return () => ctx.revert();
  }, []);

  return (
    <div
      ref={wrapperRef}
      id="workspace-stage"
      className="relative bg-[#0E0F12] md:h-[185vh]"
    >
      <div className="sticky top-0 flex min-h-[75vh] flex-col items-center justify-center overflow-hidden px-4 py-20 sm:px-8 md:h-[100svh]">
        {/* Horizon forged-orange bloom */}
        <div
          ref={glowRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-1/2 h-[520px] -translate-y-1/2 bg-[radial-gradient(ellipse_55%_55%_at_50%_50%,rgba(255,106,26,0.22),rgba(255,138,51,0.05)_48%,transparent_76%)] will-change-transform"
        />

        {/* Perspective stage */}
        <div
          className="relative w-full max-w-5xl"
          style={{ perspective: "1400px" }}
        >
          <div
            ref={frameRef}
            className="overflow-hidden rounded-2xl border border-[#303640]/90 bg-[#14161A] p-2 shadow-[0_40px_120px_-24px_rgba(0,0,0,0.92)] will-change-transform sm:p-2.5"
          >
            <LightboxImage
              src="/screenshots/desktop-workspace.png"
              alt="FORGE Desktop Workspace showing agent chat, inline diff, approval card, and right developer sidebar"
              width={1280}
              height={1024}
              priority
            />
          </div>
        </div>

        <div
          ref={captionRef}
          className="relative z-10 mt-6 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-center font-mono text-[11px] uppercase tracking-[0.14em] text-[#7F8794]"
        >
          <span className="text-[#FF8A33]">Workspace · Code Graph · Diffs</span>
          <span className="hidden sm:inline">·</span>
          <span>Shared $DSH_HOME local runtime</span>
          <span className="hidden sm:inline">·</span>
          <span>Click preview to enlarge</span>
        </div>
      </div>
    </div>
  );
}
