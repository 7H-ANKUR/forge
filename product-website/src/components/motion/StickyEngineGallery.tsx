"use client";

import { useEffect, useRef, useState } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { FEATURES, WORKSPACE_MODULES } from "@/lib/site";
import { LightboxImage } from "@/components/ui/LightboxImage";
import { CodeGraphPreview } from "@/components/product/CodeGraphPreview";
import { SwarmPreview } from "@/components/product/SwarmPreview";

gsap.registerPlugin(ScrollTrigger);

export function StickyEngineGallery() {
  const [activeIndex, setActiveIndex] = useState(0);
  const sectionRef = useRef<HTMLElement>(null);
  const itemRefs = useRef<Array<HTMLDivElement | null>>([]);
  const progressBarRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const section = sectionRef.current;
    if (!section) return;

    const triggers: ScrollTrigger[] = [];

    itemRefs.current.forEach((node, idx) => {
      if (!node) return;
      const st = ScrollTrigger.create({
        trigger: node,
        start: "top 58%",
        end: "bottom 42%",
        onEnter: () => setActiveIndex(idx),
        onEnterBack: () => setActiveIndex(idx),
      });
      triggers.push(st);
    });

    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    const ctx = gsap.context(() => {
      if (reduced) return;

      if (progressBarRef.current) {
        gsap.fromTo(
          progressBarRef.current,
          { scaleY: 0 },
          {
            scaleY: 1,
            ease: "none",
            scrollTrigger: {
              trigger: section,
              start: "top 30%",
              end: "bottom 70%",
              scrub: 0.4,
            },
          }
        );
      }

      itemRefs.current.forEach((node) => {
        if (!node) return;
        const inner = node.querySelector("[data-engine-media]");
        if (!inner) return;
        gsap.fromTo(
          inner,
          { y: 36, opacity: 0.65, scale: 0.96 },
          {
            y: 0,
            opacity: 1,
            scale: 1,
            ease: "power2.out",
            scrollTrigger: {
              trigger: node,
              start: "top 82%",
              end: "top 35%",
              scrub: 0.6,
            },
          }
        );
      });
    }, section);

    return () => {
      triggers.forEach((t) => t.kill());
      ctx.revert();
    };
  }, []);

  const current = FEATURES[activeIndex] ?? FEATURES[0];

  return (
    <section
      ref={sectionRef}
      id="features"
      className="relative bg-[#14161A] py-24 sm:py-32"
    >
      <div className="mx-auto max-w-7xl px-5 sm:px-8 lg:px-12">
        {/* Editorial intro */}
        <div className="mb-16 flex flex-col justify-between gap-6 border-b border-[#262B34] pb-10 lg:flex-row lg:items-end">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#FF8A33]">
              02 / Architecture
            </p>
            <h2 className="mt-3 text-4xl font-semibold tracking-[-0.03em] text-[#F5F5F5] sm:text-5xl">
              Six engines. One runtime.
            </h2>
          </div>
          <p className="max-w-sm text-sm leading-relaxed text-[#8E96A3]">
            Scroll through the real subsystems powering{" "}
            <code className="font-mono text-[#F5F5F5]">7H-ANKUR/forge</code> —
            zero synthetic illustrations passed off as screenshots.
          </p>
        </div>

        {/* Desktop Sticky Split Layout */}
        <div className="grid gap-12 lg:grid-cols-12 lg:gap-16">
          {/* Left Sticky Narrative Column */}
          <div className="hidden lg:col-span-5 lg:block">
            <div className="sticky top-28 flex gap-6">
              {/* Vertical orange scroll progress rail */}
              <div
                aria-hidden="true"
                className="relative w-[2px] shrink-0 overflow-hidden rounded-full bg-[#262B34]"
              >
                <div
                  ref={progressBarRef}
                  className="h-full w-full origin-top scale-y-0 bg-gradient-to-b from-[#FF6A1A] to-[#FFB23F]"
                />
              </div>

              <div className="min-w-0 flex-1 py-2">
                <div className="flex items-center justify-between font-mono text-[11px] uppercase tracking-[0.16em]">
                  <span className="text-[#FF8A33]">
                    {String(activeIndex + 1).padStart(2, "0")} /{" "}
                    {String(FEATURES.length).padStart(2, "0")}
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-[#8E96A3]">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#22C55E]" />
                    {current.status}
                  </span>
                </div>

                <h3 className="mt-5 text-3xl font-semibold tracking-[-0.02em] text-[#F5F5F5] transition-opacity duration-200">
                  {current.title}
                </h3>

                <p className="mt-4 text-[15px] leading-relaxed text-[#969DA8]">
                  {current.description}
                </p>

                <ul className="mt-7 space-y-3 border-t border-[#262B34] pt-6">
                  {current.bullets.slice(0, 4).map((b) => (
                    <li
                      key={b}
                      className="flex items-start gap-2.5 text-[13px] leading-relaxed text-[#C9CFD7]"
                    >
                      <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-[#FF6A1A]" />
                      <span>{b}</span>
                    </li>
                  ))}
                </ul>

                {/* Minimal engine jump buttons */}
                <div className="mt-8 flex flex-wrap gap-2">
                  {FEATURES.map((f, idx) => (
                    <a
                      key={f.id}
                      href={`#engine-${f.id}`}
                      className={`rounded-full px-3 py-1 font-mono text-[10.5px] transition-colors ${
                        idx === activeIndex
                          ? "bg-[#FF6A1A] font-semibold text-[#0E0F12]"
                          : "border border-[#2A2F38] text-[#8E96A3] hover:border-[#FF6A1A]/50 hover:text-[#F5F5F5]"
                      }`}
                    >
                      {String(idx + 1).padStart(2, "0")}
                    </a>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Right Scrolling Visual Column */}
          <div className="space-y-20 lg:col-span-7 lg:space-y-32">
            {FEATURES.map((feat, idx) => (
              <div
                key={feat.id}
                id={`engine-${feat.id}`}
                ref={(el) => {
                  itemRefs.current[idx] = el;
                }}
                className="scroll-mt-28"
              >
                {/* Mobile / tablet inline heading */}
                <div className="mb-5 lg:hidden">
                  <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-[#FF8A33]">
                    {String(idx + 1).padStart(2, "0")} / {feat.eyebrow}
                  </span>
                  <h3 className="mt-2 text-2xl font-semibold text-[#F5F5F5]">
                    {feat.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-[#969DA8]">
                    {feat.description}
                  </p>
                </div>

                <div data-engine-media className="will-change-transform">
                  {feat.kind === "screenshot" && feat.screenshot && (
                    <LightboxImage
                      src={feat.screenshot.src}
                      alt={feat.screenshot.alt}
                      caption={feat.screenshot.caption}
                      width={feat.screenshot.width}
                      height={feat.screenshot.height}
                    />
                  )}
                  {feat.kind === "code-graph-preview" && <CodeGraphPreview />}
                  {feat.kind === "swarm-preview" && <SwarmPreview />}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Minimal 9-module hairline index */}
        <div className="mt-28 border-t border-[#262B34] pt-14">
          <div className="mb-10 flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
            <h3 className="text-2xl font-semibold tracking-tight text-[#F5F5F5]">
              One workspace. Nine integrated surfaces.
            </h3>
            <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#666E79]">
              Top-center switcher preserves session state
            </span>
          </div>

          <div className="grid gap-x-10 gap-y-6 sm:grid-cols-2 lg:grid-cols-3">
            {WORKSPACE_MODULES.map((m, i) => (
              <div
                key={m.name}
                className="group border-t border-[#262B34] pt-4 transition-colors hover:border-[#FF6A1A]"
              >
                <div className="flex items-baseline justify-between">
                  <span className="text-[15px] font-medium text-[#F5F5F5]">
                    {m.name}
                  </span>
                  <span className="font-mono text-[10.5px] text-[#666E79] group-hover:text-[#FF8A33]">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-[#7F8794]">
                  {m.detail}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
