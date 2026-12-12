import { Component, lazy, Suspense, type ErrorInfo, type ReactNode } from "react";
import { useDesignVergleich } from "./design-vergleich-stand";
import { devSpielBus, useDevSpiel } from "./spiel/spielBus";

const DesignVergleich = /* @__PURE__ */ lazy(() =>
  import("./DesignVergleich").then((m) => ({ default: m.DesignVergleich })),
);

const V09PruefungSpiel = /* @__PURE__ */ lazy(() =>
  import("./spiel/v09-pruefung").then((m) => ({ default: m.V09PruefungSpiel })),
);

const V09LatexSpiel = /* @__PURE__ */ lazy(() =>
  import("./spiel/v09-latex").then((m) => ({ default: m.V09LatexSpiel })),
);

function DevDesignSchicht({ children }: { children: ReactNode }) {
  const { offen } = useDesignVergleich();
  const spiel = useDevSpiel();
  if (!import.meta.env.DEV || import.meta.env.MODE === "test") return <>{children}</>;
  if (spiel) {
    return (
      <>
        <div className="dev-spiel-schicht">
          <Suspense fallback={null}>
            {spiel.id === "pruefung" && (
              <V09PruefungSpiel
                onSchliessen={() => devSpielBus.schliesse()}
                startBereich={spiel.bereich}
                startMuendlichSchritt={spiel.muendlichSchritt}
              />
            )}
            {spiel.id === "latex" && (
              <V09LatexSpiel
                onSchliessen={() => devSpielBus.schliesse()}
                startReiter={spiel.reiter}
                startZustand={spiel.zustand}
              />
            )}
          </Suspense>
        </div>
        <div hidden>{children}</div>
      </>
    );
  }
  if (!offen) return <>{children}</>;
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
