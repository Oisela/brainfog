import { useEffect, useLayoutEffect, useState, type ComponentProps } from "react";
import { flushSync } from "react-dom";
import { SymbolBild } from "../design/SymbolBild";
import { lies, schreib } from "../einstellungen/speicher";
import { gemerkteBreite, useZiehBreite } from "../layout/ziehbreite";
import { leiste } from "../sprache/LeisteKnoepfe";
import { frageAusAuswahl, hoereTutorAnfragen } from "./anfrage";
import { useTutorBelegen } from "./frei/belegt";
import { BlattBereich, BlattKnopf } from "./frei/BlattBereich";
import { freiSteuerung } from "./frei/steuerung";
import { TutorPanel } from "./TutorPanel";
import "./tutor.css";

const OFFEN_KEY = "lern.tutorLeiste";
export const BREITE_KEY = "lern.tutorLeisteBreite";
export const STANDARD_BREITE = 340;
export const MIN_BREITE = 280;
export const MAX_BREITE = 700;

/** Below this the bar would squeeze the lesson, so it starts closed there and lies over it. */
const BREIT_AB = 1100;

function maxBreite(): number {
  return typeof window !== "undefined"
    ? Math.max(MIN_BREITE, Math.min(MAX_BREITE, window.innerWidth - 320))
    : MAX_BREITE;
}

/** The remembered choice; without one, open where there is room next to the lesson. */
export function leisteStartetOffen(gemerkt: string | null, breite: number): boolean {
  if (gemerkt === "offen") return true;
  if (gemerkt === "zu") return false;
  return breite >= BREIT_AB;
}

/** The remembered sidebar width, clamped within safe limits. */
export function leisteBreite(gemerkt: string | null): number {
  return gemerkteBreite(gemerkt, { min: MIN_BREITE, max: MAX_BREITE, standard: STANDARD_BREITE });
}

type PanelProps = Omit<ComponentProps<typeof TutorPanel>, "onOeffne">;

/**
 * The tutor beside the lesson: a bar on the right that folds away, so lesson and chat are in view
 * together. The panel stays mounted while it is folded, or a running answer would be lost.
 */
export function TutorLeiste(props: PanelProps) {
  const [offen, setOffen] = useState(() =>
    leisteStartetOffen(lies(OFFEN_KEY), typeof window === "undefined" ? 0 : window.innerWidth),
  );
  const { breite, griff } = useZiehBreite({
    key: BREITE_KEY,
    standard: STANDARD_BREITE,
    min: MIN_BREITE,
    max: MAX_BREITE,
    schritt: 20,
    grenze: maxBreite,
  });

  // The panel of the whole app steps back: in a lesson this bar is the tutor.
  useTutorBelegen(true);
  // What he says in the live mode comes here now, so its answers are read from here.
  useEffect(() => leiste.nimm(props.steuerung), [props.steuerung]);

  function setze(neu: boolean) {
    schreib(OFFEN_KEY, neu ? "offen" : "zu");
    setOffen(neu);
  }

  useEffect(() => {
    return hoereTutorAnfragen((a) => {
      flushSync(() => setze(true));
      const text = frageAusAuswahl(a.aktion, a.text);
      void props.steuerung.frage(text);
    });
  }, [props.steuerung]);

  useLayoutEffect(() => {
    if (offen) {
      document.documentElement.style.setProperty("--tutor-breite", `${breite}px`);
    } else {
      document.documentElement.style.removeProperty("--tutor-breite");
    }
    return () => {
      document.documentElement.style.removeProperty("--tutor-breite");
    };
  }, [breite, offen]);

  return (
    <>
      {!offen && (
        <button
          className="tutor-griff"
          aria-expanded={false}
          aria-label="Tutor öffnen"
          title="Tutor öffnen (Alt+T)"
          onClick={() => setze(true)}
        >
          <SymbolBild name="tutor" />
        </button>
      )}
      {offen && <div className="tutor-schleier" onClick={() => setze(false)} aria-hidden="true" />}
      <aside
        className="tutor-leiste"
        hidden={!offen}
        data-testid="tutor-leiste"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            setze(false);
          }
        }}
      >
        <div
          className="tutor-ziehgriff"
          aria-label="Tutor-Breite anpassen"
          title="Ziehen, Doppelklick: wie vorher"
          {...griff}
        />
        <button className="tutor-einklappen tutor-symbol" aria-label="Einklappen" title="Tutor-Leiste einklappen" aria-expanded={true} onClick={() => setze(false)}>
          <SymbolBild name="einklappen" />
        </button>
        {/* The field has to be visible before it can take the focus. */}
        <TutorPanel
          {...props}
          anhang={<BlattKnopf steuerung={freiSteuerung} aus={false} />}
          onOeffne={() => {
            const neu = !offen;
            flushSync(() => setze(neu));
            return neu;
          }}
        />
        <BlattBereich steuerung={freiSteuerung} mitZeile />
      </aside>
    </>
  );
}
