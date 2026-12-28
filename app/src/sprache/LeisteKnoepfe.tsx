import { useEffect, useSyncExternalStore } from "react";
import { chat } from "../brett/chat";
import { SymbolBild } from "../design/SymbolBild";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { sprachAufnahme } from "./aufnahme";
import { SpracheFehler, useAufnahme } from "./DiktatKnopf";
import { neueLeiste } from "./leiste";
import { GESPRAECHSWEG_TITEL, gemerkterGespraechsweg, liveModus, tauriLiveApi } from "./live";
import { Meldung } from "./meldung";
import "./sprache.css";
import { MikrofonPegel } from "./MikrofonPegel";

export const leiste = neueLeiste({ api: tauriLiveApi, live: liveModus, aufnahme: sprachAufnahme, steuerung: freiSteuerung });

const useLive = () => useSyncExternalStore(liveModus.abonniere, liveModus.zustand, liveModus.zustand);

export type LiveStatusArt = "aus" | "hoert" | "nimmt_auf" | "spricht" | "pausiert" | "verarbeitet";

const LIVE_STATUS_TEXT: Record<Exclude<LiveStatusArt, "aus">, string> = {
  hoert: "Live · Hört zu",
  nimmt_auf: "Live · Nimmt auf",
  spricht: "Live · Spricht",
  pausiert: "Live · Pausiert",
  verarbeitet: "Live · Verarbeitet",
};

/** Left of the field, after dictation: the live mode (design v0.6.5 `leiste/`, only a symbol). */
export function LiveKnopf({ bereit }: { bereit: boolean }) {
  const live = useLive();
  const diktat = useAufnahme(sprachAufnahme).phase !== "ruhe";
  const stimme = useSyncExternalStore(chat.abonniere, () => chat.zustand().stimme, () => chat.zustand().stimme);
  const leisteStand = useSyncExternalStore(leiste.abonniere, leiste.zustand, leiste.zustand);
  useEffect(() => leiste.zeige(), []);
  const weg = gemerkterGespraechsweg();
  const zustand: LiveStatusArt = !live.an
    ? "aus"
    : leisteStand.pausiert
      ? "pausiert"
      : stimme === "nimmt_auf"
        ? "nimmt_auf"
        : stimme === "spricht"
          ? "spricht"
          : leisteStand.verarbeitet
            ? "verarbeitet"
            : "hoert";
  const name = live.an ? `Live-Modus beenden (${LIVE_STATUS_TEXT[zustand === "aus" ? "hoert" : zustand]})` : `Live-Modus (${GESPRAECHSWEG_TITEL[weg]}): er hört immer zu`;
  const gesperrt = !live.an && (diktat || (!bereit && weg === "kette"));
  return (
    <>
      <button
        type="button"
        className="tutor-symbol live-knopf"
        data-live-zustand={zustand}
        aria-label={name}
        title={name}
        aria-pressed={live.an}
        disabled={gesperrt}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => void leiste.schalteLive()}
      >
        <SymbolBild name="live" />
        {/* LI1 (5. 12.): on, it stands out at a glance, not only by a pressed state. */}
        {live.an && <span className="live-punkt" aria-hidden="true" data-testid="live-punkt" />}
      </button>
      <Meldung>
        {live.an && (
          <span className={`klein live-status-etikett z-${zustand}`} role="status" data-testid="live-status">
            {LIVE_STATUS_TEXT[zustand === "aus" ? "hoert" : zustand]}
          </span>
        )}
        {live.an && <MikrofonPegel stummErlaubt={stimme === "spricht" || leisteStand.pausiert} nurBisErstenTon />}
        {live.teil && (
          <span className="klein gedaempft diktat-vorschau" role="status" data-testid="live-vorschau">
            {live.teil}
          </span>
        )}
        {live.hinweis && (
          <span className="klein gedaempft" role="status" data-testid="live-hinweis">
            {live.hinweis}
          </span>
        )}
        {live.fehler && (
          <SpracheFehler
            text={live.fehler}
            onErneut={live.an || gesperrt ? undefined : () => void leiste.schalteLive()}
            onSchliessen={() => liveModus.vergissFehler()}
          />
        )}
      </Meldung>
    </>
  );
}

/** Right of the field, before pause: reading aloud on or off; in the live mode always on. */
export function VorlesenKnopf() {
  const live = useLive();
  const z = useSyncExternalStore(leiste.abonniere, leiste.zustand, leiste.zustand);
  const an = z.vorlesen || live.an;
  const name = live.an ? "Vorlesen: im Live-Modus immer an" : an ? "Vorlesen aus" : "Vorlesen an";
  return (
    <>
      <button
        type="button"
        className="tutor-symbol"
        aria-label={name}
        title={name}
        aria-pressed={an}
        disabled={live.an}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => leiste.schalteVorlesen()}
      >
        <SymbolBild name={an ? "vorlesen" : "vorlesen_aus"} />
      </button>
      <Meldung>
        {z.hinweis && (
          <span className="klein gedaempft" role="status" data-testid="ausgabe-hinweis">
            {z.hinweis}{" "}
            <button type="button" className="verweis" onMouseDown={(e) => e.preventDefault()} onClick={() => leiste.vergissHinweis()}>
              Schließen
            </button>
          </span>
        )}
        {z.fehler && <SpracheFehler text={z.fehler} onSchliessen={() => leiste.vergissFehler()} />}
      </Meldung>
    </>
  );
}

/** Beside "Vorlesen" in the column of a lesson, only while the voice reads: pause and go on (VP1). */
export function VorlesenPause() {
  const spricht = () => chat.zustand().stimme === "spricht";
  const an = useSyncExternalStore(chat.abonniere, spricht, spricht);
  const z = useSyncExternalStore(leiste.abonniere, leiste.zustand, leiste.zustand);
  if (!an) return null;
  const name = z.pausiert ? "Weiter vorlesen" : "Vorlesen anhalten";
  return (
    <button
      type="button"
      className="tutor-symbol"
      aria-label={name}
      title={name}
      aria-pressed={z.pausiert}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => leiste.pausiere()}
    >
      <SymbolBild name={z.pausiert ? "weiter" : "pause"} />
    </button>
  );
}
