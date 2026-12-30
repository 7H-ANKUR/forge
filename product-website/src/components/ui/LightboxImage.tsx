"use client";

import { useState, useEffect } from "react";
import { Maximize2, X } from "lucide-react";

interface LightboxImageProps {
  src: string;
  alt: string;
  caption?: string;
  width?: number;
  height?: number;
  priority?: boolean;
  className?: string;
}

export function LightboxImage({
  src,
  alt,
  caption,
  width = 1280,
  height = 1024,
  priority = false,
  className = "",
}: LightboxImageProps) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <>
      <figure className={`group relative ${className}`}>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="relative block w-full overflow-hidden rounded-xl border border-[#303640] bg-[#191C21] text-left transition-colors hover:border-[#FF6A1A]/50 focus-visible:outline-[#FF6A1A]"
          aria-label={`Enlarge preview: ${alt}`}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={src}
            alt={alt}
            width={width}
            height={height}
            loading={priority ? "eager" : "lazy"}
            className="block h-auto w-full object-cover"
          />
          <span className="pointer-events-none absolute right-3 top-3 inline-flex items-center gap-1.5 rounded-md border border-[#303640] bg-[#14161A]/85 px-2.5 py-1 text-[11px] font-medium text-[#F5F5F5] opacity-0 backdrop-blur-sm transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
            <Maximize2 className="h-3 w-3 text-[#FF8A33]" />
            Enlarge
          </span>
        </button>
        {caption && (
          <figcaption className="mt-2.5 text-xs text-[#666E79]">
            {caption}
          </figcaption>
        )}
      </figure>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={alt}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-[#0B0C0F]/90 p-4 backdrop-blur-sm sm:p-8"
          onClick={() => setOpen(false)}
        >
          <div
            className="relative max-h-[92vh] w-full max-w-6xl overflow-hidden rounded-2xl border border-[#303640] bg-[#191C21] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#303640] px-4 py-3">
              <p className="truncate pr-4 text-xs text-[#969DA8]">
                {caption || alt}
              </p>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[#303640] bg-[#242830] text-[#F5F5F5] hover:border-[#FF6A1A]/60"
                aria-label="Close enlarged preview"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-[calc(92vh-52px)] overflow-auto bg-[#111215] p-2 sm:p-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={src}
                alt={alt}
                className="mx-auto block h-auto max-h-[82vh] w-auto max-w-full rounded-lg"
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
