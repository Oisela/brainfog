import { useEffect, useRef } from "react";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { istDiktatTaste, istImeKomposition } from "../layout/tastatur";
import { sprachAufnahme, type Aufnahme } from "./aufnahme";
import { AufnahmeStatus, hatEigenenDiktatKnopf, SpracheFehler, useAufnahme } from "./DiktatKnopf";
import { fuegeInDomFeldEin, istTextInput } from "./einfuegen";
import { MikrofonPegel } from "./MikrofonPegel";
import "./sprache.css";

const GLOBAL_DIKTAT = "global-diktat";

/** Resolves the currently focused editable text field (incl. open Shadow DOM), or `null`. */
export function aktivesDiktatFeld(): HTMLElement | null {
  let el: Element | null = document.activeElement;
  while (el?.shadowRoot?.activeElement) {
    el = el.shadowRoot.activeElement;
  }
  if (!(el instanceof HTMLElement)) return null;
  if (el instanceof HTMLTextAreaElement) {
    return el.disabled || el.readOnly ? null : el;
  }
  if (el instanceof HTMLInputElement) {
    return istTextInput(el) ? el : null;
  }
  if (el.isContentEditable && el.getAttribute("aria-disabled") !== "true") {
    return el;
  }
  return null;
}

/**
 * Fallback Alt+D handler for any focused text field (`<input>`, `<textarea>`, `contentEditable`)
 * that has no dedicated `DiktatKnopf` next to it (FB3460). Reuses the slim `.gedanke-leiste` bar.
 */
export function GlobalDiktat({ aufnahme = sprachAufnahme }: { aufnahme?: Aufnahme }) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const z = useAufnahme(aufnahme);
  const meins = z.besitzer === GLOBAL_DIKTAT;
  const hoert = meins && z.phase === "hoert";
  const schreibt = meins && z.phase === "schreibt";
  const fehler = z.fehler?.besitzer === GLOBAL_DIKTAT ? z.fehler.text : null;
  const hinweis = z.hinweis?.besitzer === GLOBAL_DIKTAT ? z.hinweis.text : null;
  const aRef = useRef(aufnahme);
  aRef.current = aufnahme;
  const zielRef = useRef<HTMLElement | null>(null);

  const umschalten = () =>
    void aRef.current.umschalte(GLOBAL_DIKTAT, (text) => {
      const ziel = zielRef.current;
      if (ziel) fuegeInDomFeldEin(ziel, text);
    });

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (istImeKomposition(e)) return;
      const stand = aRef.current.zustand();
      const istMeins = stand.besitzer === GLOBAL_DIKTAT;
      const aktivHoert = istMeins && stand.phase === "hoert";
      const aktivSchreibt = istMeins && stand.phase === "schreibt";
      if (e.key === "Escape" && aktivHoert) {
        e.preventDefault();
        e.stopPropagation();
        aRef.current.breche(GLOBAL_DIKTAT);
      } else if (
        e.key === "Enter" &&
        !e.shiftKey &&
        !e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        (aktivHoert || aktivSchreibt)
      ) {
        e.preventDefault();
        e.stopPropagation();
        if (aktivHoert && !e.repeat) umschalten();
      } else if (istDiktatTaste(e)) {
        if (aktivHoert) {
          e.preventDefault();
          e.stopPropagation();
          umschalten();
          return;
        }
        if (e.defaultPrevented || stand.phase !== "ruhe") return;
        const feld = aktivesDiktatFeld();
        if (!feld || hatEigenenDiktatKnopf(feld)) return;
        zielRef.current = feld;
        e.preventDefault();
        e.stopPropagation();
        umschalten();
      }
    }
    // Capture phase so stopPropagation in modals, panels, or editors cannot swallow Alt+D.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  useEffect(() => () => aRef.current.breche(GLOBAL_DIKTAT), []);

  if (!hoert && !schreibt && !fehler && !hinweis) return null;
  const schliessen = (
    <button
      type="button"
      className="verweis"
      data-testid="global-diktat-schliessen"
      onClick={() => aufnahme.vergissFehler()}
    >
      {tr("Schließen", "Close")}
    </button>
  );
  return (
    <div className="gedanke-leiste" data-testid="global-diktat-leiste">
      {hoert && <span className="gedanke-punkt" aria-hidden="true" />}
      {hoert && <MikrofonPegel />}
      {(hoert || schreibt) && (
        <AufnahmeStatus z={z}>
          <kbd>Alt+D</kbd> {tr("oder", "or")} <kbd>Enter</kbd> {tr("beendet,", "stops,")} <kbd>Esc</kbd>{" "}
          {tr("verwirft.", "cancels.")}
        </AufnahmeStatus>
      )}
      {hinweis && (
        <span className="klein gedaempft" role="status" data-testid="sprache-hinweis">
          {hinweis}
        </span>
      )}
      {fehler && (
        <SpracheFehler text={fehler} onErneut={umschalten}>
          {schliessen}
        </SpracheFehler>
      )}
    </div>
  );
}
