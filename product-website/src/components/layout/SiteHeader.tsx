"use client";

import Link from "next/link";
import { useState, useEffect } from "react";
import { Menu, X } from "lucide-react";
import { NAV_LINKS, SITE } from "@/lib/site";
import { ForgeWordmark } from "@/components/brand/ForgeMark";

function GitHubIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2Z" />
    </svg>
  );
}

export function SiteHeader() {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 32);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <header
      className={`fixed inset-x-0 top-0 z-50 transition-all duration-300 ${
        scrolled
          ? "border-b border-[#232730]/90 bg-[#0E0F12]/82 backdrop-blur-md"
          : "border-b border-transparent bg-transparent"
      }`}
    >
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-5 sm:px-8 lg:px-12">
        {/* Left: Minimal architectural FORGE logo */}
        <Link
          href="/"
          className="shrink-0 rounded-md focus-visible:outline-[#FF6A1A]"
          aria-label="FORGE Home"
        >
          <ForgeWordmark markSize={22} />
        </Link>

        {/* Center quiet editorial nav */}
        <nav
          aria-label="Primary navigation"
          className="hidden items-center gap-7 md:flex"
        >
          {NAV_LINKS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#8E96A3] transition-colors hover:text-[#F5F5F5]"
            >
              {item.label}
            </Link>
          ))}
        </nav>

        {/* Right minimal actions */}
        <div className="hidden items-center gap-4 md:flex">
          <a
            href={SITE.repoUrl}
            target="_blank"
            rel="noreferrer"
            aria-label="FORGE on GitHub"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[#8E96A3] transition-colors hover:bg-[#1F232A] hover:text-[#F5F5F5]"
          >
            <GitHubIcon className="h-4 w-4" />
          </a>
          <Link
            href="/downloads"
            className="forge-orange-btn rounded-full px-4 py-1.5 text-[12px] font-semibold tracking-[0.02em]"
          >
            Download
          </Link>
        </div>

        {/* Mobile menu button */}
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#303640] bg-[#14161A]/80 text-[#F5F5F5] backdrop-blur-sm md:hidden"
          aria-expanded={open}
          aria-controls="mobile-nav"
          aria-label={open ? "Close navigation menu" : "Open navigation menu"}
        >
          {open ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
        </button>
      </div>

      {/* Mobile Drawer */}
      {open && (
        <div
          id="mobile-nav"
          className="border-t border-[#232730] bg-[#0E0F12]/96 px-5 pb-6 pt-4 backdrop-blur-md md:hidden"
        >
          <nav aria-label="Mobile navigation" className="flex flex-col divide-y divide-[#232730]">
            {NAV_LINKS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setOpen(false)}
                className="py-3 font-mono text-xs uppercase tracking-[0.14em] text-[#F5F5F5] hover:text-[#FF8A33]"
              >
                {item.label}
              </Link>
            ))}
          </nav>
          <div className="mt-5 flex flex-col gap-2.5">
            <a
              href={SITE.repoUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center justify-center gap-2 rounded-full border border-[#303640] bg-[#191C21] px-4 py-2.5 text-xs font-medium text-[#F5F5F5]"
            >
              <GitHubIcon className="h-3.5 w-3.5" />
              <span>GitHub</span>
            </a>
            <Link
              href="/downloads"
              onClick={() => setOpen(false)}
              className="forge-orange-btn inline-flex items-center justify-center rounded-full px-4 py-2.5 text-xs font-semibold"
            >
              Download FORGE
            </Link>
          </div>
        </div>
      )}
    </header>
  );
}
