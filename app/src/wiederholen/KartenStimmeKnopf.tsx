import { useSyncExternalStore } from "react";
import { SymbolBild } from "../design/SymbolBild";
import { SpracheFehler } from "../sprache/DiktatKnopf";
import { Meldung } from "../sprache/meldung";
import { kartenStimme } from "./kartenStimme";

export const useKartenStimme = () =>
  useSyncExternalStore(kartenStimme.abonniere, kartenStimme.zustand, kartenStimme.zustand);

const PHASE: Record<string, string> = {
  startet: "Die Runde beginnt …",
  frage: "Die Frage wird gesagt …",
  hoert: "Ich höre dir zu.",
  note: "Sag: nochmal, schwer, gut oder leicht.",
};

/** What the round says about itself: where it is, its effect when it ended, or why it stopped. */
export function KartenStimmeMeldung() {
  const z = useKartenStimme();
  return (
    <>
      {z.an && (
        <span className="klein gedaempft" role="status" data-testid="kartenstimme-phase">
          {PHASE[z.phase] ?? ""}
          {z.gemacht > 0 ? ` ${z.gemacht} bewertet.` : ""}
        </span>
      )}
      {z.teil && (
        <span className="klein gedaempft diktat-vorschau" role="status" data-testid="kartenstimme-teil">
          {z.teil}
        </span>
      )}
      {!z.an && z.hinweis && (
        <span className="klein gedaempft" role="status" data-testid="kartenstimme-hinweis">
          {z.hinweis}
        </span>
      )}
      {z.fehler && <SpracheFehler text={z.fehler} onSchliessen={() => kartenStimme.vergissFehler()} />}
    </>
  );
}

/** The button of the round: on the page „Wiederholen“ with its words. */
export function KartenStimmeKnopf() {
  const z = useKartenStimme();
  return (
    <>
      <button type="button" className="verweis" aria-pressed={z.an} onClick={() => void kartenStimme.schalte()}>
        {z.an ? "Karten mit Stimme beenden" : "Karten mit Stimme"}
      </button>
      <KartenStimmeMeldung />
    </>
  );
}

/** The same in the tutor's bar: only a symbol, the notices go to the bar's place. */
export function KartenStimmeSymbol() {
  const z = useKartenStimme();
  const name = z.an ? "Karten mit Stimme beenden" : "Karten mit Stimme: ich lese dir die fälligen Karten vor";
  return (
    <>
      <button
        type="button"
        className="tutor-symbol"
        aria-label={name}
        title={name}
        aria-pressed={z.an}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => void kartenStimme.schalte()}
      >
        <SymbolBild name="kartenstimme" />
      </button>
      <Meldung>
        <KartenStimmeMeldung />
      </Meldung>
    </>
  );
}
