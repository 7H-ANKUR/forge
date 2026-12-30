import { CheckCircle2 } from "lucide-react";
import { FEATURES, WORKSPACE_MODULES } from "@/lib/site";
import { LightboxImage } from "@/components/ui/LightboxImage";
import { CodeGraphPreview } from "@/components/product/CodeGraphPreview";
import { SwarmPreview } from "@/components/product/SwarmPreview";

export function FeatureShowcase() {
  return (
    <section
      id="features"
      className="relative border-t border-[#303640]/80 bg-[#14161A] py-20 sm:py-28"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        {/* Section header */}
        <div className="max-w-2xl">
          <p className="font-mono text-xs font-medium uppercase tracking-[0.16em] text-[#FF8A33]">
            Architecture &amp; Capabilities
          </p>
          <h2 className="mt-3 text-3xl font-semibold tracking-tight text-[#F5F5F5] sm:text-4xl">
            Built for real engineering workflows, not prompt demos.
          </h2>
          <p className="mt-4 text-base leading-relaxed text-[#969DA8]">
            Every subsystem below maps directly to packages inside{" "}
            <code className="font-mono text-sm text-[#F5F5F5]">7H-ANKUR/forge</code>{" "}
            over the shared local runtime.
          </p>
        </div>

        {/* Alternating Asymmetric Feature Rows */}
        <div className="mt-16 space-y-24 sm:mt-20 sm:space-y-32">
          {FEATURES.map((feat) => {
            const mediaFirst = feat.layout === "left";
            return (
              <div
                key={feat.id}
                id={`feature-${feat.id}`}
                className="grid items-center gap-10 lg:grid-cols-12 lg:gap-14"
              >
                {/* Text column */}
                <div
                  className={`lg:col-span-5 ${
                    mediaFirst ? "lg:order-2" : "lg:order-1"
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[#FF8A33]">
                      {feat.eyebrow}
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-[#303640] bg-[#191C21] px-2.5 py-0.5 text-[11px] text-[#969DA8]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#22C55E]" />
                      {feat.status}
                    </span>
                  </div>

                  <h3 className="mt-3 text-2xl font-semibold tracking-tight text-[#F5F5F5] sm:text-[28px]">
                    {feat.title}
                  </h3>
                  <p className="mt-3.5 text-[15px] leading-relaxed text-[#969DA8]">
                    {feat.description}
                  </p>

                  <ul className="mt-6 space-y-2.5">
                    {feat.bullets.map((b) => (
                      <li
                        key={b}
                        className="flex items-start gap-2.5 text-sm leading-relaxed text-[#C9CFD7]"
                      >
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#FF6A1A]" />
                        <span>{b}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Media column */}
                <div
                  className={`lg:col-span-7 ${
                    mediaFirst ? "lg:order-1" : "lg:order-2"
                  }`}
                >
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
            );
          })}
        </div>

        {/* Feature 7 — Full Developer Workspace overview */}
        <div className="mt-24 rounded-2xl border border-[#303640] bg-[#191C21] p-6 sm:mt-32 sm:p-9">
          <div className="flex flex-col justify-between gap-4 border-b border-[#303640] pb-6 lg:flex-row lg:items-end">
            <div>
              <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[#FF8A33]">
                FULL DEVELOPER WORKSPACE
              </p>
              <h3 className="mt-2 text-2xl font-semibold tracking-tight text-[#F5F5F5]">
                Nine integrated tools over one shared runtime
              </h3>
            </div>
            <p className="max-w-md text-sm leading-relaxed text-[#969DA8]">
              Switch between Workspace, Code Graph, and Diffs without losing your active session, agent state, or right developer sidebar.
            </p>
          </div>

          <div className="mt-6 grid gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">
            {WORKSPACE_MODULES.map((m) => (
              <div
                key={m.name}
                className="border-l border-[#303640] pl-4 transition-colors hover:border-[#FF6A1A]"
              >
                <h4 className="text-sm font-semibold text-[#F5F5F5]">
                  {m.name}
                </h4>
                <p className="mt-1 text-xs leading-relaxed text-[#969DA8]">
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
