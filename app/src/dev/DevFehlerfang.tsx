import { Component, lazy, Suspense, type ErrorInfo, type ReactNode } from "react";
import { useDesignVergleich } from "./design-vergleich-stand";

const DesignVergleich = /* @__PURE__ */ lazy(() =>
  import("./DesignVergleich").then((m) => ({ default: m.DesignVergleich })),
);

function DevDesignSchicht({ children }: { children: ReactNode }) {
  const { offen } = useDesignVergleich();
  if (!import.meta.env.DEV || import.meta.env.MODE === "test" || !offen) return <>{children}</>;
  return (
    <>
      <Suspense fallback={null}>
        <DesignVergleich />
      </Suspense>
      <div hidden>{children}</div>
    </>
  );
}

/** Catches render crashes in dev/test-vault mode so the window never silently goes blank/black. */
export class DevFehlerfang extends Component<{ children: ReactNode }, { fehler: string | null; ort: string | null }> {
  state = { fehler: null as string | null, ort: null as string | null };

  static getDerivedStateFromError(error: unknown) {
    return { fehler: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error("DevFehlerfang:", error, info.componentStack);
    this.setState({ ort: info.componentStack?.trim() ?? null });
  }

  render() {
    if (!this.state.fehler) return <DevDesignSchicht>{this.props.children}</DevDesignSchicht>;
    return (
      <div className="dev-fehler" role="alert">
        <strong>Oberflächen-Fehler (Test-Vault)</strong>
        <pre>
          {this.state.fehler}
          {this.state.ort ? `\n${this.state.ort}` : ""}
        </pre>
        <button type="button" className="primaer" onClick={() => location.reload()}>
          ↻ Neu laden
        </button>
      </div>
    );
  }
}
