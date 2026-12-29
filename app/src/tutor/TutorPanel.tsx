import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { schreibtZeile } from "./woerter";
import { AppletRahmen } from "../applet/AppletRahmen";
import { chat } from "../brett/chat";
import { abspiel } from "../brett/lektion";
import { parseMeta, type Teil } from "../applet/protokoll";
import type { AppletQuelle } from "../applet/rahmen";
import { istTutorTaste } from "../layout/tastatur";
import { tauriLernApi, type LernApi } from "../lernen/api";
import { useFarbschema } from "../lernen/farbschema";
import type { SchrittAnsicht, Stufe } from "../lernen/typen";
import { ModellZeile } from "./ModellZeile";
import { TutorAntwort } from "./TutorAntwort";
import { DiagnoseFeedback } from "./DiagnoseFeedback";
import { ErwartungsHinweis } from "./AbschlussCheck";
import { FeldDiktat } from "../sprache/DiktatKnopf";
import { leiste, LiveKnopf, VorlesenKnopf, VorlesenPause } from "../sprache/LeisteKnoepfe";
import { KartenStimmeSymbol } from "../wiederholen/KartenStimmeKnopf";
import { MeldungsPlatz } from "../sprache/meldung";
import { SCHILD } from "./frei/HansLeiste";
import { tutorName } from "./tutorName";
import { BudgetLink, zeitraumText } from "./gefuehrt/BudgetLink";
import type { TutorSteuerung, TutorZustand } from "./steuerung";
import type { AppletEintrag } from "./typen";
import "./tutor.css";

interface Props {
  steuerung: TutorSteuerung;
  /** Session of the running lesson; a new one clears offers and history. */
  sitzung: string;
  stufe: Stufe;
  /** The lesson would open the next hint now (attempt made, a level left). */
  hinweisMoeglich: boolean;
  /** Opens the hint through the lesson, never through the tutor. */
  onHinweis: () => void;
  /** The current step; a new one (or a new hint in it) clears the offers. */
  schritt: SchrittAnsicht | null;
  /** Lock and hidden parts of the lesson's applet, live. */
  sperre: boolean;
  ausblenden: readonly Teil[];
  lernApi?: LernApi;
  /** Attachment control rendered in the tool row below the full-width input. */
  anhang?: ReactNode;
  /** Alt+T: the bar around the panel opens (returns true) or folds away (returns false). */
  onOeffne?: () => boolean | void;
}

/**
 * What an applet the tutor offered may show: the same mask as the lesson's applet, and locked
 * while a bet of the step is open or measuring, so no value can be read off before the bet.
 */
export function appletSchutz(
  sperre: boolean,
  ausblenden: readonly Teil[],
  schritt: SchrittAnsicht | null,
): { sperre: boolean; ausblenden: readonly Teil[] } {
  const wette = schritt?.wette ?? null;
  return { sperre: sperre || (wette !== null && wette.stand.stand !== "fertig"), ausblenden };
}

/** Keeps a component in sync with the panel's controller. */
export function useTutor(steuerung: TutorSteuerung): TutorZustand {
  return useSyncExternalStore(steuerung.abonniere, steuerung.zustand, steuerung.zustand);
}

/**
 * The tutor next to the lesson (docs/PLAN.md §4: a panel, not a place of its own), as a chat in
 * the bar on the right. Grey with one calm sentence when there is no key or budget; the lesson
 * goes on either way.
 */
export function TutorPanel({
  steuerung,
  sitzung,
  stufe,
  hinweisMoeglich,
  onHinweis,
  schritt,
  sperre,
  ausblenden,
  lernApi = tauriLernApi,
  anhang,
  onOeffne,
}: Props) {
  const z = useTutor(steuerung);
  const feld = useRef<HTMLInputElement>(null);
  const schutz = appletSchutz(sperre, ausblenden, schritt);

  useEffect(() => {
    void steuerung.neueLektion();
  }, [steuerung, sitzung]);

  // An offer belongs to the step it was made in.
  useEffect(() => steuerung.schrittGewechselt(), [steuerung, schritt?.id]);
  useEffect(() => steuerung.hinweiseGeaendert(), [steuerung, schritt?.hinweise.length]);

  const oeffne = useRef(onOeffne);
  oeffne.current = onOeffne;
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || !istTutorTaste(e)) return;
      e.preventDefault();
      if (oeffne.current?.() !== false) feld.current?.focus();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <TutorAnsicht
      z={z}
      sitzung={sitzung}
      hinweisMoeglich={hinweisMoeglich}
      feld={feld}
      onFrage={(t) => steuerung.frage(t)}
      // The offer goes once the lesson really opened a hint (see `hinweiseGeaendert`), so it
      // stays when the action fails.
      onHinweis={onHinweis}
      onApplet={() => steuerung.oeffneApplet()}
      onAppletZu={() => steuerung.schliesseApplet()}
      anhang={anhang}
      applet={
        z.applet && (
          <TutorApplet
            key={z.applet.key}
            eintrag={z.applet}
            stufe={stufe}
            api={lernApi}
            sperre={schutz.sperre}
            ausblenden={schutz.ausblenden}
          />
        )
      }
    />
  );
}

interface AnsichtProps {
  z: TutorZustand;
  sitzung?: string;
  hinweisMoeglich: boolean;
  feld?: React.RefObject<HTMLInputElement | null>;
  onFrage: (text: string) => Promise<boolean>;
  onHinweis: () => void;
  onApplet: () => void;
  onAppletZu: () => void;
  anhang?: ReactNode;
  applet?: ReactNode;
}

/** The panel as drawn from a state; separate so it renders in tests without a shell. */
export function TutorAnsicht({
  z,
  sitzung,
  hinweisMoeglich,
  feld,
  onFrage,
  onHinweis,
  onApplet,
  onAppletZu,
  anhang,
  applet,
}: AnsichtProps) {
  const [eingabe, setEingabe] = useState("");
  const eigenesFeld = useRef<HTMLInputElement>(null);
  const eingabeFeld = feld ?? eigenesFeld;
  const stand = z.stand;
  const bereit = !!stand?.bereit;
  const laeuft = z.frage !== null;
  const hinweis = z.angebot?.hinweis ?? null;
  const gespraech = useRef<HTMLOListElement>(null);
  const [meldungsPlatz, setMeldungsPlatz] = useState<HTMLDivElement | null>(null);
  // The sign of the tutor bar (`schildVon`), the voice first: in the live mode he sees when he can talk.
  const stimme = useSyncExternalStore(chat.abonniere, chat.zustand, chat.zustand).stimme;
  const schild = !bereit ? null : (stimme ?? (laeuft ? (z.live ? "schreibt" : "denkt") : null));

  // The newest answer stays in view, throttled to one scroll per frame during streaming.
  useEffect(() => {
    const ol = gespraech.current;
    if (!ol) return;
    const scrolle = () => {
      ol.scrollTop = ol.scrollHeight;
    };
    if (typeof requestAnimationFrame !== "function") {
      scrolle();
      return;
    }
    const rahmen = requestAnimationFrame(scrolle);
    return () => cancelAnimationFrame(rahmen);
  }, [stand?.verlauf.length, z.frage, z.live]);

  function unterbrichWiedergabe() {
    const akt = chat.zustand();
    if ((akt.spielt || abspiel.laeuft()) && !akt.angehalten) chat.setze({ angehalten: true });
    if (akt.stimme === "spricht" || leiste.zustand().pausiert) leiste.schweige();
  }

  async function schicke() {
    const t = eingabe;
    if (!t.trim()) return;
    unterbrichWiedergabe();
    setEingabe("");
    // A refused question keeps its text, so nothing typed is lost.
    if (!(await onFrage(t))) setEingabe((jetzt) => jetzt || t);
  }

  return (
    <section className={bereit ? "tutor" : "tutor grau"} aria-label="Tutor">
      <h2 className="tutor-kopf">Tutor</h2>
      {!stand && <p className="gedaempft">Tutor lädt …</p>}
      {stand && <ErwartungsHinweis />}
      {stand && !bereit && (
        <p className="tutor-grund gedaempft" role="status">
          {stand.grund}
          {stand.budget && stand.budget.rest_usd <= 0 && (
            <span className="mono">{` (${stand.budget.ausgegeben_usd.toFixed(2)} $ von ${stand.budget.budget_usd.toFixed(2)} $${zeitraumText(stand.budget.zeitraum)})`}</span>
          )}{" "}
          {stand.budget && stand.budget.rest_usd <= 0 && <BudgetLink />}
        </p>
      )}

      {stand && stand.verlauf.length + (laeuft ? 1 : 0) > 0 && (
        <ol className="tutor-verlauf" ref={gespraech}>
          {stand.verlauf.map((a, i) => {
            const nachrichtId = sitzung ? `panel-${sitzung}-${i}` : null;
            return (
              <li key={nachrichtId ?? i}>
                <p className="tutor-frage">{a.frage}</p>
                <TutorAntwort text={a.antwort} />
                {nachrichtId && (
                  <DiagnoseFeedback
                    key={nachrichtId}
                    nachrichtId={nachrichtId}
                    nachrichtText={a.antwort}
                    phase="panel"
                    modus="lektion"
                  />
                )}
              </li>
            );
          })}
          {laeuft && (
            <li aria-live="polite" aria-busy="true">
              <p className="tutor-frage">{z.frage}</p>
              {z.live ? <TutorAntwort text={z.live} streaming /> : <p className="gedaempft">…</p>}
              {z.live && <p className="gedaempft klein">{schreibtZeile(z.live, tutorName())}</p>}
            </li>
          )}
          {!laeuft && <ModellZeile meldung={z.meldung} />}
        </ol>
      )}

      {!laeuft && (hinweis !== null || z.angebot?.applet) && (
        <div className="tutor-angebot">
          {hinweis !== null && hinweisMoeglich && (
            <button title="Nächsten Hinweis der Aufgabe öffnen" onClick={onHinweis}>
              Nächsten Hinweis öffnen
            </button>
          )}
          {z.angebot?.applet && !z.applet && (
            <button title={`Applet „${z.angebot.applet.titel}“ öffnen`} onClick={onApplet}>
              {`Applet zeigen: ${z.angebot.applet.titel}`}
            </button>
          )}
        </div>
      )}

      {z.applet && (
        <div className="tutor-applet">
          {applet}
          <button className="tutor-zu" title="Applet schließen" onClick={onAppletZu}>
            Applet schließen
          </button>
        </div>
      )}

      {schild && (
        <span className={`hans-schild z-${schild}`} title={`Tutor-Status: ${SCHILD[schild]}`}>
          {SCHILD[schild]}
        </span>
      )}
      {/* Line and notices above the row: the field and its buttons stay where they are (test 29. 11.). */}
      {z.zeile && (
        <p className="gedaempft tutor-zeile" role="status">
          {z.zeile}
        </p>
      )}
      <div className="tutor-meldung" ref={setMeldungsPlatz} />
      <MeldungsPlatz value={meldungsPlatz}>
      <form
        className="tutor-eingabe"
        onSubmit={(e) => {
          e.preventDefault();
          void schicke();
        }}
      >
        <input
          ref={eingabeFeld}
          type="text"
          value={eingabe}
          disabled={!bereit || laeuft}
          aria-label="Frage an den Tutor"
          placeholder={bereit ? "Kurz nachfragen (Alt+T)" : ""}
          data-entwurf=""
          onChange={(e) => {
            const neu = e.target.value;
            setEingabe(neu);
            if (neu.trim()) unterbrichWiedergabe();
          }}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) {
              e.stopPropagation();
              e.nativeEvent.stopPropagation();
              return;
            }
            e.preventDefault();
            e.stopPropagation();
            e.nativeEvent.stopPropagation();
            e.currentTarget.blur();
          }}
        />
        {anhang}
        <FeldDiktat feld={eingabeFeld} wert={eingabe} onWert={setEingabe} deaktiviert={!bereit || laeuft} />
        <LiveKnopf bereit={bereit} />
        <KartenStimmeSymbol />
        <VorlesenKnopf />
        <VorlesenPause />
      </form>
      </MeldungsPlatz>
    </section>
  );
}

type Lage = { art: "laedt" } | { art: "da"; quelle: AppletQuelle } | { art: "fehlt" };

/** An applet the tutor offered, from the vault's catalog, under the lesson's mask and bet lock. */
export function TutorApplet({
  eintrag,
  stufe,
  api = tauriLernApi,
  sperre = false,
  ausblenden = [],
}: {
  eintrag: AppletEintrag;
  stufe: Stufe;
  api?: LernApi;
  sperre?: boolean;
  ausblenden?: readonly Teil[];
}) {
  const farbschema = useFarbschema();
  const [lage, setLage] = useState<Lage>({ art: "laedt" });
  useEffect(() => {
    let aktuell = true;
    api.applet(eintrag.key).then(
      (d) => aktuell && setLage(d ? { art: "da", quelle: { meta: parseMeta(d.meta), codeUrl: api.codeUrl(d.code) } } : { art: "fehlt" }),
      () => aktuell && setLage({ art: "fehlt" }),
    );
    return () => {
      aktuell = false;
    };
  }, [api, eintrag.key]);
  if (lage.art === "laedt") return <p className="gedaempft">Applet lädt …</p>;
  if (lage.art === "fehlt") return <p className="gedaempft">Das Applet ließ sich nicht laden.</p>;
  return (
    <AppletRahmen applet={lage.quelle} stufe={stufe} farbschema={farbschema} sperre={sperre} ausblenden={ausblenden} />
  );
}
