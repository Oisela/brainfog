import { useSyncExternalStore } from "react";
import { SymbolBild } from "../design/SymbolBild";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { SpracheFehler } from "../sprache/DiktatKnopf";
import { Meldung } from "../sprache/meldung";
import { kartenStimme } from "./kartenStimme";

export const useKartenStimme = () =>
  useSyncExternalStore(kartenStimme.abonniere, kartenStimme.zustand, kartenStimme.zustand);

/** What the round says about itself: where it is, its effect when it ended, or why it stopped. */
export function KartenStimmeMeldung() {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const z = useKartenStimme();
  const phaseText: Record<string, string> = {
    startet: t("Die Runde beginnt …", "Starting round …"),
    frage: t("Die Frage wird gesagt …", "Reading question …"),
    hoert: t("Ich höre dir zu.", "Listening to you."),
    note: t("Sag: nochmal, schwer, gut oder leicht.", "Say: again, hard, good, or easy."),
  };
  return (
    <>
      {z.an && (
        <span className="klein gedaempft" role="status" data-testid="kartenstimme-phase">
          {phaseText[z.phase] ?? ""}
          {z.gemacht > 0 ? t(` ${z.gemacht} bewertet.`, ` ${z.gemacht} rated.`) : ""}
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
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const z = useKartenStimme();
  return (
    <>
      <button type="button" className="verweis" aria-pressed={z.an} onClick={() => void kartenStimme.schalte()}>
        {z.an ? t("Karten mit Stimme beenden", "Stop voice cards") : t("Karten mit Stimme", "Cards by voice")}
      </button>
      <KartenStimmeMeldung />
    </>
  );
}

/** The same in the tutor's bar: only a symbol, the notices go to the bar's place. */
export function KartenStimmeSymbol() {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const z = useKartenStimme();
  const name = z.an
    ? t("Karten mit Stimme beenden", "Stop voice cards")
    : t("Karten mit Stimme: ich lese dir die fälligen Karten vor", "Cards by voice: I'll read due cards aloud");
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
