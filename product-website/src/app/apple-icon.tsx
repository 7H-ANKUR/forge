import { ImageResponse } from "next/og";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: "#0E0F12",
          borderRadius: "36px",
        }}
      >
        <div
          style={{
            width: "120px",
            height: "120px",
            borderRadius: "28px",
            background: "linear-gradient(135deg, #FF8A33 0%, #E04F0F 100%)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: "78px",
            fontWeight: 800,
            color: "#0E0F12",
            fontFamily: "system-ui, sans-serif",
          }}
        >
          F
        </div>
      </div>
    ),
    { ...size }
  );
}
