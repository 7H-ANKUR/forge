"use client";

import { useEffect, useRef } from "react";

/**
 * Interactive atmospheric forged-ember light canvas.
 * Tracks pointer movement softly over obsidian graphite — inspired by
 * editorial WebGL reveal canvases while staying whisper-light at 60fps.
 */
export function EmberCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    let rafId = 0;
    let width = 0;
    let height = 0;
    let targetX = 0.5;
    let targetY = 0.44;
    let currX = 0.5;
    let currY = 0.44;
    let t = 0;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const onPointerMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      targetX = (e.clientX - rect.left) / rect.width;
      targetY = (e.clientY - rect.top) / rect.height;
    };

    const draw = () => {
      t += 0.004;
      const idleX = 0.5 + Math.sin(t) * 0.06;
      const idleY = 0.42 + Math.cos(t * 0.8) * 0.04;
      currX += ((reduced ? 0.5 : targetX * 0.65 + idleX * 0.35) - currX) * 0.045;
      currY += ((reduced ? 0.44 : targetY * 0.65 + idleY * 0.35) - currY) * 0.045;

      ctx.clearRect(0, 0, width, height);

      // Primary cursor-following warm forged glow
      const r1 = Math.max(width, height) * 0.52;
      const g1 = ctx.createRadialGradient(
        currX * width,
        currY * height,
        0,
        currX * width,
        currY * height,
        r1
      );
      g1.addColorStop(0, "rgba(255, 106, 26, 0.22)");
      g1.addColorStop(0.32, "rgba(255, 138, 51, 0.08)");
      g1.addColorStop(0.7, "rgba(20, 22, 26, 0)");
      ctx.fillStyle = g1;
      ctx.fillRect(0, 0, width, height);

      // Secondary counter-drifting graphite-amber rim light
      const r2 = Math.max(width, height) * 0.4;
      const x2 = (1 - currX) * 0.72 + 0.14;
      const y2 = (1 - currY) * 0.55 + 0.18;
      const g2 = ctx.createRadialGradient(
        x2 * width,
        y2 * height,
        0,
        x2 * width,
        y2 * height,
        r2
      );
      g2.addColorStop(0, "rgba(255, 178, 63, 0.08)");
      g2.addColorStop(0.5, "rgba(255, 106, 26, 0.02)");
      g2.addColorStop(1, "rgba(14, 15, 18, 0)");
      ctx.fillStyle = g2;
      ctx.fillRect(0, 0, width, height);

      if (!reduced) {
        rafId = window.requestAnimationFrame(draw);
      }
    };

    resize();
    draw();

    window.addEventListener("resize", resize);
    if (!reduced) {
      window.addEventListener("pointermove", onPointerMove, { passive: true });
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onPointerMove);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full"
    />
  );
}
