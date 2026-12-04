import React from "react";

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * Last line of defence for the React tree: without this a single render error
 * unmounts the whole app and leaves a blank window.
 */
export class ErrorBoundary extends React.Component<
  React.PropsWithChildren,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error("[RDX] Unhandled render error:", error, info.componentStack);
  }

  private handleReload = (): void => {
    window.location.reload();
  };

  private handleReset = (): void => {
    this.setState({ error: null });
  };

  render(): React.ReactNode {
    if (!this.state.error) return this.props.children;

    return (
      <div
        style={{
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#09090b",
          color: "#fafafa",
          fontFamily:
            '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
          padding: "24px",
        }}
      >
        <div style={{ maxWidth: "520px", width: "100%" }}>
          <div
            style={{
              fontSize: "13px",
              fontWeight: 700,
              letterSpacing: "0.08em",
              color: "#f43f5e",
              textTransform: "uppercase",
              marginBottom: "12px",
            }}
          >
            RDX
          </div>
          <h1 style={{ fontSize: "24px", margin: "0 0 10px", fontWeight: 800 }}>
            Щось пішло не так
          </h1>
          <p style={{ color: "#a1a1aa", lineHeight: 1.55, margin: "0 0 18px" }}>
            Інтерфейс зіткнувся з неочікуваною помилкою. Спробуйте відновити
            вікно або перезапустити застосунок.
          </p>
          <pre
            style={{
              background: "#141418",
              border: "1px solid rgba(255,255,255,0.1)",
              borderRadius: "12px",
              padding: "12px",
              fontSize: "12px",
              color: "#fca5a5",
              overflow: "auto",
              maxHeight: "180px",
              margin: "0 0 18px",
              whiteSpace: "pre-wrap",
            }}
          >
            {this.state.error.message}
          </pre>
          <div style={{ display: "flex", gap: "10px" }}>
            <button
              onClick={this.handleReset}
              style={{
                flex: 1,
                padding: "11px 16px",
                borderRadius: "12px",
                border: "1px solid rgba(255,255,255,0.14)",
                background: "rgba(255,255,255,0.06)",
                color: "#fafafa",
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              Спробувати ще раз
            </button>
            <button
              onClick={this.handleReload}
              style={{
                flex: 1,
                padding: "11px 16px",
                borderRadius: "12px",
                border: "1px solid rgba(244,63,94,0.4)",
                background: "#e11d48",
                color: "#fff",
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              Перезавантажити
            </button>
          </div>
        </div>
      </div>
    );
  }
}
