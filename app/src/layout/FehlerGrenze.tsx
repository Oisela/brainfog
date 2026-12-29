import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children: ReactNode;
  /** Changing this key (e.g. active view id) clears a caught error automatically. */
  resetKey?: string | number;
  /** Shown as primary "Zurück zu Home" action only when navigation is actually available. */
  onHome?: () => void;
}

interface State {
  fehler: string | null;
}

function fehlerMeldung(error: unknown): string {
  if (error instanceof Error) return error.message ? `${error.name}: ${error.message}` : error.name;
  return String(error);
}

/**
 * Productive React error boundary for real vaults (top-level, secondary windows, and per view).
 * Shows a calm German fallback with "Zurück zu Home" (when `onHome` is wired) and "Neu laden".
 */
export class FehlerGrenze extends Component<Props, State> {
  state: State = { fehler: null };

  static getDerivedStateFromError(error: unknown): State {
    return { fehler: fehlerMeldung(error) };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error("FehlerGrenze:", error, info.componentStack);
  }

  componentDidUpdate(prevProps: Props) {
    if (this.state.fehler !== null && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ fehler: null });
    }
  }

  private zurueckZuHome = () => {
    this.setState({ fehler: null });
    this.props.onHome?.();
  };

  render() {
    if (this.state.fehler === null) return this.props.children;
    const hatHome = typeof this.props.onHome === "function";
    return (
      <section className="fehler-grenze" role="alert">
        <div className="fehler-grenze-karte">
          <h2>Etwas ist schiefgelaufen</h2>
          <p>Diese Ansicht konnte nicht angezeigt werden. Deine gespeicherten Daten bleiben unverändert.</p>
          <p className="fehler-grenze-detail">{this.state.fehler}</p>
          <div className="fehler-grenze-aktionen">
            {hatHome && (
              <button type="button" className="primaer" onClick={this.zurueckZuHome}>
                Zurück zu Home
              </button>
            )}
            <button type="button" className={hatHome ? undefined : "primaer"} onClick={() => location.reload()}>
              Neu laden
            </button>
          </div>
        </div>
      </section>
    );
  }
}

/**
 * Safe DOM fallback when the initial app boot (`Promise.all` in `main.tsx`) rejects.
 * Uses only `textContent` (never `innerHTML`) so raw error strings cannot inject markup.
 */
export function zeigeStartFehler(
  wurzel: HTMLElement | null,
  error: unknown,
  neuladen: () => void = () => location.reload(),
): void {
  if (!wurzel) return;
  const bereich = document.createElement("section");
  bereich.className = "fehler-grenze";
  bereich.setAttribute("role", "alert");

  const karte = document.createElement("div");
  karte.className = "fehler-grenze-karte";

  const titel = document.createElement("h2");
  titel.textContent = "App konnte nicht gestartet werden";

  const hinweis = document.createElement("p");
  hinweis.textContent = "Beim Laden der Oberfläche ist ein Fehler aufgetreten. Bitte lade die App neu.";

  const detail = document.createElement("p");
  detail.className = "fehler-grenze-detail";
  detail.textContent = fehlerMeldung(error);

  const aktionen = document.createElement("div");
  aktionen.className = "fehler-grenze-aktionen";

  const knopf = document.createElement("button");
  knopf.type = "button";
  knopf.className = "primaer";
  knopf.textContent = "Neu laden";
  knopf.addEventListener("click", neuladen);

  aktionen.append(knopf);
  karte.append(titel, hinweis, detail, aktionen);
  bereich.append(karte);
  wurzel.replaceChildren(bereich);
}
