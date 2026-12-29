import { Component, type ErrorInfo, type ReactNode } from "react";
import {
  leseAppSprache,
  uebersetze,
  useAppSprache,
  type AppSprache,
} from "../einstellungen/appSprache";

interface Props {
  children: ReactNode;
  /** Changing this key (e.g. active view id) clears a caught error automatically. */
  resetKey?: string | number;
  /** Shown as primary "Zurück zu Home" / "Back to Home" action only when navigation is available. */
  onHome?: () => void;
}

interface State {
  fehler: string | null;
}

function fehlerMeldung(error: unknown): string {
  if (error instanceof Error) return error.message ? `${error.name}: ${error.message}` : error.name;
  return String(error);
}

function FehlerGrenzeAnsicht({ fehler, onHome }: { fehler: string; onHome?: () => void }) {
  const [sprache] = useAppSprache();
  const hatHome = typeof onHome === "function";
  return (
    <section className="fehler-grenze" role="alert">
      <div className="fehler-grenze-karte">
        <h2>{uebersetze(sprache, "Etwas ist schiefgelaufen", "Something went wrong")}</h2>
        <p>
          {uebersetze(
            sprache,
            "Diese Ansicht konnte nicht angezeigt werden. Deine gespeicherten Daten bleiben unverändert.",
            "This view could not be displayed. Your saved data remains unchanged.",
          )}
        </p>
        <p className="fehler-grenze-detail">{fehler}</p>
        <div className="fehler-grenze-aktionen">
          {hatHome && (
            <button type="button" className="primaer" onClick={onHome}>
              {uebersetze(sprache, "Zurück zu Home", "Back to Home")}
            </button>
          )}
          <button
            type="button"
            className={hatHome ? undefined : "primaer"}
            onClick={() => location.reload()}
          >
            {uebersetze(sprache, "Neu laden", "Reload")}
          </button>
        </div>
      </div>
    </section>
  );
}

/**
 * Productive React error boundary for real vaults (top-level, secondary windows, and per view).
 * Shows a calm localized fallback with Home (when `onHome` is wired) and Reload actions.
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
    return (
      <FehlerGrenzeAnsicht
        fehler={this.state.fehler}
        onHome={typeof this.props.onHome === "function" ? this.zurueckZuHome : undefined}
      />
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
  sprache: AppSprache = leseAppSprache(),
): void {
  if (!wurzel) return;
  const bereich = document.createElement("section");
  bereich.className = "fehler-grenze";
  bereich.setAttribute("role", "alert");

  const karte = document.createElement("div");
  karte.className = "fehler-grenze-karte";

  const titel = document.createElement("h2");
  titel.textContent = uebersetze(
    sprache,
    "App konnte nicht gestartet werden",
    "App could not be started",
  );

  const hinweis = document.createElement("p");
  hinweis.textContent = uebersetze(
    sprache,
    "Beim Laden der Oberfläche ist ein Fehler aufgetreten. Bitte lade die App neu.",
    "An error occurred while loading the interface. Please reload the app.",
  );

  const detail = document.createElement("p");
  detail.className = "fehler-grenze-detail";
  detail.textContent = fehlerMeldung(error);

  const aktionen = document.createElement("div");
  aktionen.className = "fehler-grenze-aktionen";

  const knopf = document.createElement("button");
  knopf.type = "button";
  knopf.className = "primaer";
  knopf.textContent = uebersetze(sprache, "Neu laden", "Reload");
  knopf.addEventListener("click", neuladen);

  aktionen.append(knopf);
  karte.append(titel, hinweis, detail, aktionen);
  bereich.append(karte);
  wurzel.replaceChildren(bereich);
}
