import { ImageResponse } from "next/og";

export const alt =
  "FORGE — Open-Source, Local-First, Model-Independent AI Developer Harness";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          backgroundColor: "#0E0F12",
          backgroundImage:
            "radial-gradient(circle at 82% 20%, rgba(255, 106, 26, 0.24), transparent 45%), radial-gradient(circle at 18% 85%, rgba(255, 138, 51, 0.12), transparent 40%)",
          color: "#F5F5F5",
          padding: "64px 72px",
          fontFamily: "system-ui, sans-serif",
          border: "1px solid #232730",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "16px",
          }}
        >
          <div
            style={{
              width: "48px",
              height: "48px",
              borderRadius: "12px",
              background: "linear-gradient(135deg, #FF8A33 0%, #E04F0F 100%)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: "28px",
              fontWeight: 800,
              color: "#0E0F12",
            }}
          >
            F
          </div>
          <span
            style={{
              fontSize: "22px",
              letterSpacing: "0.24em",
              color: "#FF8A33",
              fontWeight: 600,
            }}
          >
            OPEN-SOURCE · LOCAL-FIRST · MODEL-INDEPENDENT
          </span>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
          <div
            style={{
              fontSize: "104px",
              fontWeight: 800,
              letterSpacing: "-0.04em",
              lineHeight: 0.95,
              display: "flex",
              alignItems: "baseline",
            }}
          >
            <span>FORGE</span>
            <span style={{ color: "#FF6A1A" }}>.</span>
          </div>
          <div
            style={{
              fontSize: "34px",
              fontWeight: 500,
              color: "#D5DAE1",
              lineHeight: 1.25,
            }}
          >
            Your AI. Your Models. Your Workspace.
          </div>
          <div
            style={{
              fontSize: "22px",
              color: "#8E96A3",
              maxWidth: "880px",
              lineHeight: 1.4,
            }}
          >
            AI coding agents, Rust Skills Vault, offline AST Code Graph,
            persistent Project Memory, Model Hub &amp; MCP Hub over one shared
            local runtime.
          </div>
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            borderTop: "1px solid #232730",
            paddingTop: "24px",
            fontSize: "20px",
            color: "#8E96A3",
          }}
        >
          <span>Windows · Linux · Desktop · Interactive CLI/TUI</span>
          <span style={{ color: "#F5F5F5", fontWeight: 600 }}>
            MIT License · github.com/7H-ANKUR/forge
          </span>
        </div>
      </div>
    ),
    { ...size }
  );
}
