"use client";

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#fafafa",
          color: "#111111",
          fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
          padding: "16px",
        }}
      >
        <div
          style={{
            width: "100%",
            maxWidth: "420px",
            background: "#ffffff",
            border: "1px solid #e5e5e5",
            borderRadius: "16px",
            padding: "32px",
          }}
        >
          <h1 style={{ fontFamily: "Georgia, serif", fontSize: "26px", fontWeight: 400, margin: "0 0 8px" }}>
            Unexpected error
          </h1>
          <p style={{ fontSize: "14px", color: "#525252", margin: "0 0 24px", lineHeight: 1.5 }}>
            ReportFlow hit an unexpected error. Click below to reload the view.
          </p>
          <button
            type="button"
            onClick={reset}
            style={{
              width: "100%",
              height: "42px",
              borderRadius: "8px",
              border: 0,
              background: "#111111",
              color: "#ffffff",
              fontSize: "14px",
              fontWeight: 500,
              cursor: "pointer",
            }}
          >
            Reload
          </button>
        </div>
      </body>
    </html>
  );
}
