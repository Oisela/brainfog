import { Component, lazy, Suspense, type ErrorInfo, type ReactNode } from "react";
import { useDesignVergleich } from "./design-vergleich-stand";
import { useRasterSpiel } from "./spiel/raster-stand";

const DesignVergleich = /* @__PURE__ */ lazy(() =>
  import("./DesignVergleich").then((m) => ({ default: m.DesignVergleich })),
);

const WhiteboardRaster = /* @__PURE__ */ lazy(() =>
  import("./spiel/WhiteboardRaster").then((m) => ({ default: m.WhiteboardRaster })),
);

const LatexEcht = /* @__PURE__ */ lazy(() => import("./spiel/LatexEcht").then((m) => ({ default: m.LatexEcht })));

const CoachUeberall = /* @__PURE__ */ lazy(() => import("./spiel/CoachUeberall").then((m) => ({ default: m.CoachUeberall })));

const DevSeiten = /* @__PURE__ */ lazy(() => import("./spiel/DevSeiten").then((m) => ({ default: m.DevSeiten })));

const SpielKacheln = /* @__PURE__ */ lazy(() => import("./spiel/SpielKacheln").then((m) => ({ default: m.SpielKacheln })));

function DevDesignSchicht({ children }: { children: ReactNode }) {
  const { offen } = useDesignVergleich();
  const raster = useRasterSpiel().offen;
  if (!import.meta.env.DEV || import.meta.env.MODE === "test") return <>{children}</>;
  if (!(offen || raster))
    return (
      <>
        {children}
        <Suspense fallback={null}>
          <LatexEcht />
          <SpielKacheln />
          <CoachUeberall />
          <DevSeiten />
        </Suspense>
      </>
    );
  return (
    <>
      <Suspense fallback={null}>{raster ? <WhiteboardRaster /> : <DesignVergleich />}</Suspense>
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
