interface ForgeMarkProps {
  className?: string;
  size?: number;
  monochrome?: boolean;
}

/**
 * Clean, modern architectural FORGE mark.
 * Minimal Swiss-geometric anvil silhouette with a forged spark accent,
 * faithful to the official brand assets stored in /public/branding/.
 */
export function ForgeMark({
  className = "",
  size = 28,
  monochrome = false,
}: ForgeMarkProps) {
  const gradId = monochrome ? undefined : "forge-mark-grad";
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
    >
      {!monochrome && (
        <defs>
          <linearGradient
            id="forge-mark-grad"
            x1="4"
            y1="30"
            x2="30"
            y2="14"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#FF5A0A" />
            <stop offset="100%" stopColor="#FF913D" />
          </linearGradient>
        </defs>
      )}
      {/* Precision geometric anvil body */}
      <path
        d="M3 17.5L9.5 15.5H31.5V19.5H25L23 24.5H27.5V28.5H11.5V24.5H15.8L14 19.5H9.5L3 17.5Z"
        fill={monochrome ? "currentColor" : `url(#${gradId})`}
      />
      {/* Clean geometric spark */}
      <path
        d="M22.5 5L23.95 8.85L27.8 10.3L23.95 11.75L22.5 15.6L21.05 11.75L17.2 10.3L21.05 8.85L22.5 5Z"
        fill={monochrome ? "currentColor" : "#FFB23F"}
      />
    </svg>
  );
}

interface ForgeWordmarkProps {
  className?: string;
  markSize?: number;
}

export function ForgeWordmark({
  className = "",
  markSize = 24,
}: ForgeWordmarkProps) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <ForgeMark size={markSize} />
      <span className="text-[15px] font-semibold tracking-[0.22em] text-[#F5F5F5]">
        FORGE
      </span>
    </span>
  );
}
