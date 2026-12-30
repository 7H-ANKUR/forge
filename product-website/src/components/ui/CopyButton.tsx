"use client";

import { useState } from "react";
import { Check, Copy, AlertCircle } from "lucide-react";

interface CopyButtonProps {
  value: string;
  label?: string;
  className?: string;
  size?: "sm" | "md";
}

export function CopyButton({
  value,
  label = "Copy",
  className = "",
  size = "sm",
}: CopyButtonProps) {
  const [status, setStatus] = useState<"idle" | "copied" | "error">("idle");

  async function handleCopy() {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(value);
      } else {
        const ta = document.createElement("textarea");
        ta.value = value;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        document.execCommand("copy");
        ta.remove();
      }
      setStatus("copied");
      window.setTimeout(() => setStatus("idle"), 1800);
    } catch {
      setStatus("error");
      window.setTimeout(() => setStatus("idle"), 2200);
    }
  }

  const padding = size === "sm" ? "px-2.5 py-1.5 text-xs" : "px-3 py-2 text-xs";

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={status === "copied" ? "Copied to clipboard" : `${label} to clipboard`}
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border border-[#303640] bg-[#1F232A] font-medium text-[#F5F5F5] transition-colors hover:border-[#FF6A1A]/60 hover:bg-[#242830] ${padding} ${className}`}
    >
      {status === "copied" ? (
        <>
          <Check className="h-3.5 w-3.5 text-[#22C55E]" />
          <span className="text-[#22C55E]">Copied</span>
        </>
      ) : status === "error" ? (
        <>
          <AlertCircle className="h-3.5 w-3.5 text-[#F25A5A]" />
          <span className="text-[#F25A5A]">Failed</span>
        </>
      ) : (
        <>
          <Copy className="h-3.5 w-3.5 text-[#969DA8]" />
          <span>{label}</span>
        </>
      )}
    </button>
  );
}
