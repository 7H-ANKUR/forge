import { ArrowUpRight } from "lucide-react";
import type { ContributorProfile } from "@/lib/github";

interface ContributorCardProps {
  contributor: ContributorProfile;
}

export function ContributorCard({ contributor }: ContributorCardProps) {
  return (
    <a
      href={contributor.profileUrl}
      target="_blank"
      rel="noreferrer"
      className="group flex flex-col rounded-xl border border-[#303640] bg-[#191C21] p-5 transition-colors hover:border-[#FF6A1A]/50 hover:bg-[#1F232A]"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={contributor.avatarUrl}
            alt={`${contributor.displayName} GitHub avatar`}
            width={52}
            height={52}
            loading="lazy"
            className="h-13 w-13 rounded-full border border-[#303640] bg-[#242830] object-cover"
          />
          <div>
            <h3 className="text-base font-semibold text-[#F5F5F5]">
              {contributor.displayName}
            </h3>
            <p className="font-mono text-xs text-[#969DA8]">
              @{contributor.login}
            </p>
          </div>
        </div>
        <ArrowUpRight className="h-4 w-4 shrink-0 text-[#666E79] transition-colors group-hover:text-[#FF8A33]" />
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-medium text-[#FF8A33]">
          {contributor.roleLabel}
        </span>
        <span className="font-mono text-[#666E79] tabular-nums">
          {contributor.contributions} commit{contributor.contributions === 1 ? "" : "s"}
        </span>
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {contributor.areas.map((area) => (
          <span
            key={area}
            className="rounded-md border border-[#303640] bg-[#14161A] px-2 py-0.5 text-[11px] text-[#969DA8]"
          >
            {area}
          </span>
        ))}
      </div>

      <p className="mt-3 text-[11.5px] leading-relaxed text-[#666E79]">
        {contributor.note}
      </p>
    </a>
  );
}
