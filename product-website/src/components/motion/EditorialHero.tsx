"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { ArrowDown, ArrowUpRight, Download } from "lucide-react";
import { EmberCanvas } from "./EmberCanvas";
import { ForgeMark } from "@/components/brand/ForgeMark";
import { SITE } from "@/lib/site";

gsap.registerPlugin(ScrollTrigger);

interface EditorialHeroProps {
  latestVersion: string;
}

export function EditorialHero({ latestVersion }: EditorialHeroProps) {
  const heroRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const el = heroRef.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const ctx = gsap.context(() => {
      // Gentle entrance (starts legible immediately so no blank flash)
      gsap.fromTo(
        "[data-hero-reveal]",
        { y: 18, opacity: 0.85 },
        {
          y: 0,
          opacity: 1,
          duration: 0.85,
          stagger: 0.08,
          ease: "power3.out",
          clearProps: "transform",
        }
      );

      // Scroll-scrubbed depth exit
      gsap.to("[data-hero-title]", {
        yPercent: -24,
        scale: 0.94,
        opacity: 0.15,
        ease: "none",
        scrollTrigger: {
          trigger: el,
          start: "top top",
          end: "bottom top",
          scrub: 0.6,
        },
      });

      gsap.to("[data-hero-sub]", {
        yPercent: -16,
        opacity: 0,
        ease: "none",
        scrollTrigger: {
          trigger: el,
          start: "top top",
          end: "70% top",
          scrub: 0.6,
        },
      });
    }, el);

    return () => ctx.revert();
  }, []);

  return (
    <section
      ref={heroRef}
      id="product"
      className="relative flex min-h-[100svh] flex-col justify-between overflow-hidden bg-[#0E0F12] px-5 pb-8 pt-24 sm:px-8 lg:px-12"
    >
      {/* Interactive cursor-tracking forged amber light field */}
      <EmberCanvas />

      {/* Whisper-quiet hairline architectural grid */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 forge-tech-grid opacity-55"
      />

      {/* Top spacing / eyebrow */}
      <div
        data-hero-reveal
        className="relative z-10 mx-auto mt-auto flex max-w-6xl flex-col items-center text-center"
      >
        <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.22em] text-[#969DA8] sm:text-[11px]">
          <span className="mr-2 inline-block h-1.5 w-1.5 rounded-full bg-[#FF6A1A] align-middle" />
          <span className="align-middle">
            India&apos;s First AI Developer Harness · Open-Source · Local-First
          </span>
        </p>

        {/* Monumental Display Mark + Wordmark */}
        <div
          data-hero-title
          className="mt-7 flex flex-col items-center will-change-transform sm:mt-9"
        >
          <ForgeMark
            size={64}
            className="mb-5 h-12 w-12 sm:mb-6 sm:h-16 sm:w-16"
          />
          <h1 className="text-[clamp(3.6rem,15vw,12.5rem)] font-bold leading-[0.86] tracking-[-0.045em] text-[#F5F5F5]">
            FORGE
            <span className="text-[#FF6A1A]">.</span>
          </h1>
        </div>

        {/* Quiet positioning statement + actions */}
        <div
          data-hero-sub
          className="mt-7 flex max-w-xl flex-col items-center will-change-transform sm:mt-9"
        >
          <p className="text-lg font-medium tracking-[-0.01em] text-[#F5F5F5] sm:text-xl">
            Your AI. Your Models. Your Workspace.
          </p>
          <p className="mt-2.5 max-w-md text-sm leading-relaxed text-[#8E96A3]">
            One local-first developer environment for AI agents, project memory,
            code graphs, models, and MCP tools.
          </p>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
            <Link
              href="/downloads"
              className="forge-orange-btn inline-flex items-center gap-2 rounded-full px-6 py-3 text-sm font-semibold"
            >
              <Download className="h-4 w-4 stroke-[2.4]" />
              <span>Download FORGE</span>
            </Link>
            <a
              href={SITE.repoUrl}
              target="_blank"
              rel="noreferrer"
              className="group inline-flex items-center gap-1.5 border-b border-[#303640] pb-1 text-sm font-medium text-[#D5DAE1] transition-colors hover:border-[#FF6A1A] hover:text-[#F5F5F5]"
            >
              <span>Explore on GitHub</span>
              <ArrowUpRight className="h-4 w-4 text-[#FF8A33] transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
            </a>
          </div>
        </div>
      </div>

      {/* Minimal editorial bottom rail */}
      <div className="relative z-10 mx-auto mt-auto flex w-full max-w-7xl items-end justify-between border-t border-[#232730]/80 pt-5 font-mono text-[10.5px] uppercase tracking-[0.14em] text-[#666E79]">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="text-[#969DA8]">Windows</span>
          <span>·</span>
          <span className="text-[#969DA8]">Linux</span>
          <span>·</span>
          <span className="text-[#969DA8]">CLI</span>
          <span>·</span>
          <span className="text-[#969DA8]">Desktop</span>
        </div>

        <a
          href="#workspace-stage"
          className="hidden items-center gap-2 text-[#969DA8] transition-colors hover:text-[#FF8A33] sm:inline-flex"
        >
          <span>Scroll to explore</span>
          <ArrowDown className="h-3.5 w-3.5 animate-bounce" />
        </a>

        <span className="tabular-nums text-[#969DA8]">
          {latestVersion} · MIT
        </span>
      </div>
    </section>
  );
}
