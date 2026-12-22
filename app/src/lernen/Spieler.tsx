import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AppletRahmen, type AppletHandle } from "../applet/AppletRahmen";
import { Abbildung } from "../bild/Abbildung";
import type { AppletQuelle } from "../applet/rahmen";
import { wenigerBewegung } from "../einstellungen/darstellung";
import { Markdown } from "../markdown/Markdown";
import { meldeSpieler } from "../buehne/zustand";
import { useLernt } from "../pomodoro/lernt";
import { tauriTutorApi } from "../tutor/api";
import { TutorSteuerung } from "../tutor/steuerung";
import { TutorLeiste } from "../tutor/TutorLeiste";
import { Denkfeld } from "./Denkfeld";
import { useFarbschema } from "./farbschema";
import { bringeInSicht, marke, mitlaufZiel, type SchrittMarke } from "./mitlaufen";
import { type Steuerung, type SpielerZustand } from "./steuerung";
import { istBedienelement, istTextfeld, spielerTaste } from "./tasten";
import { istTextEingabeAktiv } from "../tastatur/kuerzelSchutz";
import { bilanz, lerntInLektion, messwertText, STUFEN_SATZ, stufenName } from "./spieler-darstellung";
import type { Fehlertyp, HaengerWahl, SchrittAnsicht, Stand, WettAnsicht } from "./typen";

export type AppletLage = { art: "laedt" } | { art: "da"; quelle: AppletQuelle } | { art: "fehlt" };

/** Recommendation shown at the end of a lesson (the next topic of the subject). */
export interface Empfehlung {
  titel: string;
  onStart: () => void;
}

interface Props {
  steuerung: Steuerung;
  applet: AppletLage;
  onZurueck: () => void;
  empfehlung?: Empfehlung | null;
}

/** Keeps a component in sync with the controller. */
export function useSpieler(steuerung: Steuerung): SpielerZustand {
  return useSyncExternalStore(steuerung.abonniere, steuerung.zustand, steuerung.zustand);
}

/**
 * The "Lernen" workspace: steps on the left, the applet in the middle, the thinking field on
 * the right, and the tutor in a bar of its own beside all of it. Keyboard first, see `tasten.ts`.
 */
export function Spieler({ steuerung, applet, onZurueck, empfehlung = null }: Props) {
  const z = useSpieler(steuerung);
  const farbschema = useFarbschema();
  const [auswahl, setAuswahl] = useState<number[]>([]);
  const rahmen = useRef<AppletHandle>(null);
  const tutor = useMemo(() => new TutorSteuerung(tauriTutorApi), []);
  // The key handler is registered once; it reads the latest choice through this ref.
  const auswahlRef = useRef(auswahl);
  auswahlRef.current = auswahl;
  const stand = z.stand;
  useLernt(lerntInLektion(stand), stand);
  // Only a mounted player is on screen; the feedback context keeps its lesson beyond that.
  useEffect(() => {
    meldeSpieler(true);
    return () => meldeSpieler(false);
  }, []);
  const aktuell = steuerung.aktuell();
  const spalteRef = useRef<HTMLDivElement>(null);
  const gezeigt = useRef<SchrittMarke | null>(null);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing) return;
      const st = steuerung.zustand().stand;
      if (!st) return;
      const aktiv = document.activeElement;
      const taste = spielerTaste(e, {
        phase: st.ansicht.phase,
        imTextfeld: istTextEingabeAktiv(e) || istTextfeld(aktiv),
        aufBedienelement: istBedienelement(aktiv),
        papier: st.papier,
        pause: st.pause,
        haengerZeile: st.hilfe === "haenger_zeile",
        woranFrage: !!steuerung.aktuell()?.woran_frage,
      });
      if (!taste) return;
      if (steuerung.taste(taste)) {
        e.preventDefault();
        return;
      }
      const schritt = steuerung.aktuell();
      if (taste.art === "abschicken" && schritt?.frage?.art === "auswahl" && schritt.versuch_moeglich) {
        e.preventDefault();
        if (auswahlRef.current.length > 0) {
          void steuerung.tu({ art: "auswahl", wahl: auswahlRef.current });
        }
        return;
      }
      if (taste.art === "option" && schritt?.frage?.art === "auswahl" && schritt.versuch_moeglich) {
        e.preventDefault();
        if (taste.nr < schritt.frage.optionen.length) setAuswahl((a) => umschalten(a, taste.nr));
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [steuerung]);

  useEffect(() => {
    const onSicht = () => void steuerung.tu({ art: "hintergrund", an: document.hidden });
    document.addEventListener("visibilitychange", onSicht);
    return () => document.removeEventListener("visibilitychange", onSicht);
  }, [steuerung]);

  // A new step starts with an empty choice.
  useEffect(() => setAuswahl([]), [aktuell?.id]);

  // The left column follows the current step: a new step, hint, solution or explanation
  // comes into view (layout effect: scrolled before the first paint of the new content).
  const jetzt = stand?.ansicht.phase === "schritt" ? marke(aktuell) : null;
  const jetztSchluessel = jetzt ? `${jetzt.id}:${jetzt.hinweise}:${jetzt.loesung}:${jetzt.erklaerung}` : "";
  useLayoutEffect(() => {
    const ziel = mitlaufZiel(gezeigt.current, jetzt);
    gezeigt.current = jetzt;
    if (ziel && jetzt && spalteRef.current) bringeInSicht(spalteRef.current, jetzt.id, ziel, wenigerBewegung());
  }, [jetztSchluessel]);

  useEffect(() => {
    if (applet.art === "fehlt" && stand?.ansicht.applet) steuerung.appletFehlt();
  }, [applet.art, stand?.sitzung, stand?.ansicht.applet, steuerung]);

  if (!stand) return null;
  const a = stand.ansicht;
  // On A there is no applet: no empty stage in the middle, only a line to sketch it oneself.
  const ausDemKopf = a.applet === "aus_dem_kopf";
  const mitApplet = a.applet !== null && !ausDemKopf;

  return (
    <div className="spieler-huelle">
      <div className="spieler-platz">
        <section
          className={mitApplet ? "spieler drei" : "spieler zwei"}
          data-testid="spieler"
          data-phase={a.phase}
          aria-label={stand.titel}
        >
          <div className="spieler-schritte" ref={spalteRef}>
            <nav className="brotkrumen klein" aria-label="Pfad">
              <button className="verweis" onClick={onZurueck}>
                Lektionen
              </button>
              <span aria-hidden="true">/</span>
              <span aria-current="page">{stand.titel}</span>
            </nav>
            <header className="spieler-kopf">
              <h1>{stand.titel}</h1>
              {/* The mask as a plain letter: no stage colors while the Lernzentrale keeps the stages. */}
              <span className="spieler-stufe" title={STUFEN_SATZ[a.stufe]}>
                <span className="modus-zeichen" aria-hidden="true">
                  {a.stufe}
                </span>
                <span className="klein gedaempft">{stufenName(a.stufe)}</span>
              </span>
            </header>
            <Markdown text={a.einleitung} />
            {a.einleitung_bilder.map((b, i) => (
              <Abbildung key={i} pfad={b.pfad} text={b.text} />
            ))}
            {ausDemKopf && (
              <p className="spieler-kopfbild klein">
                Ohne Applet: skizziere das Bild selbst, auf Papier oder im Kopf, bevor du weitergehst.
              </p>
            )}
            {a.schritte.map((s, i) => (
              <SchrittBlock
                key={s.id}
                s={s}
                aktuell={a.phase === "schritt" && i === a.schritte.length - 1}
                onErklaerung={() => void steuerung.tu({ art: "erklaerung" })}
              />
            ))}
          </div>

          {/* Fullscreen is the kit's own button (applet kit 2); the frame allows it. */}
          {mitApplet && (
            <div className="spieler-applet">
              {applet.art === "da" ? (
                <AppletRahmen
                  key={stand.sitzung}
                  applet={applet.quelle}
                  stufe={a.stufe}
                  farbschema={farbschema}
                  sperre={z.sperre}
                  ausblenden={z.ausblenden}
                  ref={rahmen}
                  onBereit={() => {
                    const b = rahmen.current?.bruecke();
                    if (b) steuerung.appletBereit(b);
                  }}
                  onNachricht={(n) => {
                    if (n.typ === "wert") steuerung.messwert(n.name, n.wert, n.nr);
                  }}
                  onKeinApplet={() => steuerung.appletFehlt()}
                />
              ) : applet.art === "laedt" ? (
                <p className="gedaempft">Applet lädt …</p>
              ) : (
                <p className="gedaempft">Ohne Applet.</p>
              )}
            </div>
          )}

          <aside className="spieler-feld" data-testid="spieler-feld">
            <Feld
              steuerung={steuerung}
              stand={stand}
              aktuell={aktuell}
              auswahl={auswahl}
              setAuswahl={setAuswahl}
              onZurueck={onZurueck}
              empfehlung={empfehlung}
            />
            {z.zeile && (
              <p className="spieler-zeile gedaempft" role="status">
                {z.zeile}
              </p>
            )}
          </aside>
        </section>
      </div>
      <TutorLeiste
        steuerung={tutor}
        sitzung={stand.sitzung}
        stufe={a.stufe}
        hinweisMoeglich={!!aktuell?.hinweis_verfuegbar}
        onHinweis={() => void steuerung.tu({ art: "hinweis" })}
        schritt={aktuell}
        sperre={z.sperre}
        ausblenden={z.ausblenden}
      />
    </div>
  );
}

function umschalten(a: number[], nr: number): number[] {
  return a.includes(nr) ? a.filter((x) => x !== nr) : [...a, nr].sort((x, y) => x - y);
}

interface SchrittProps {
  s: SchrittAnsicht;
  aktuell: boolean;
  onErklaerung: () => void;
}

/** One revealed step in the left column. Only the current one highlights new terms. */
export function SchrittBlock({ s, aktuell, onErklaerung }: SchrittProps) {
  return (
    <article className={aktuell ? "schritt aktuell" : "schritt"} data-schritt={s.id}>
      <h2>{s.titel}</h2>
      {s.erklaerung !== null ? (
        <Markdown text={s.erklaerung} />
      ) : s.erklaerung_verfuegbar ? (
        aktuell && (
          <button onClick={onErklaerung}>Erklärung zeigen</button>
        )
      ) : (
        <p className="gedaempft">Verdeckt. Erst dein eigener Versuch.</p>
      )}
      {s.bilder.map((b, i) => (
        <Abbildung key={i} pfad={b.pfad} text={b.text} />
      ))}
      {s.frage && <Markdown text={s.frage.text} />}
      {s.hinweise.length > 0 && (
        <ol className="schritt-hinweise">
          {s.hinweise.map((h, i) => (
            <li key={i}>
              <Markdown text={h} />
            </li>
          ))}
        </ol>
      )}
      {s.loesung !== null && (
        <div className="schritt-loesung">
          <p className="gedaempft">Lösung</p>
          <Markdown text={s.loesung} />
        </div>
      )}
      {s.checks.length > 0 && (
        <ul className="schritt-checks">
          {s.checks.map((c) => (
            <li key={c.buchstabe} className={c.pflicht ? "pflicht" : undefined} data-pflicht={c.pflicht ? "" : undefined}>
              <span className="schritt-check-name">
                {CHECK_NAME[c.buchstabe] ?? c.buchstabe}
                {c.pflicht && (
                  <span className="schritt-check-pflicht" title={PFLICHT_TITEL}>
                    Pflicht
                  </span>
                )}
              </span>
              <Markdown text={c.text} />
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

/** The check bar E/G/V/O, written out: a lone letter in front of a sentence reads like a stray mark. */
const CHECK_NAME: Record<string, string> = {
  E: "Einheit",
  G: "Grenzfall",
  V: "Vorzeichen",
  O: "Größenordnung",
};

/** The one line that explains a mandatory check (docs/PLAN.md: every duty explains itself once). */
const PFLICHT_TITEL = "Dieser Fehlertyp hat sich bei dir gehäuft. Der Check bleibt Pflicht, bis er dreimal sauber war.";

/** The answers of „Woran lag's?“ in the order of docs/PLAN.md §4. */
const FEHLERTYPEN: readonly { typ: Fehlertyp; text: string }[] = [
  { typ: "modell", text: "Modell" },
  { typ: "gueltigkeit", text: "Gültigkeit" },
  { typ: "konzept", text: "Konzept" },
  { typ: "faktor", text: "Faktor/Vorzeichen" },
  { typ: "einheit", text: "Einheit" },
  { typ: "mathe", text: "Mathe" },
  { typ: "lesen", text: "Lesen" },
  { typ: "zeit", text: "Zeit" },
];

/**
 * „Woran lag's?“ after a wrong answer of unknown type, once the solution is in view: one click
 * names the type, Esc or „Überspringen“ drops the question. Neither costs anything.
 */
export function WoranFrage({ steuerung }: { steuerung: Steuerung }) {
  return (
    <div className="feld-woran" role="group" aria-label="Woran lag's?" data-testid="woran-frage">
      <p className="klein">Woran lag's?</p>
      <div className="feld-woran-typen">
        {FEHLERTYPEN.map((f) => (
          <button key={f.typ} data-typ={f.typ} onClick={() => void steuerung.tu({ art: "fehlertyp", typ: f.typ })}>
            {f.text}
          </button>
        ))}
        <button
          className="feld-woran-weg"
          data-testid="woran-weg"
          title="Überspringen, kostet nichts"
          onClick={() => void steuerung.tu({ art: "fehlertyp_weg" })}
        >
          Überspringen <kbd>Esc</kbd>
        </button>
      </div>
    </div>
  );
}

const ERGEBNIS: Record<string, string> = {
  richtig: "Stimmt.",
  falsch: "Noch nicht.",
  faktor_vorzeichen: "Fast: bis auf einen Faktor.",
  einheit: "Die Einheit passt nicht.",
  unlesbar: "Das kann ich nicht lesen.",
};

/** Unsent answers by session, phase and step; a sent one leaves. */
const ENTWUERFE = new Map<string, string>();

interface FeldProps {
  steuerung: Steuerung;
  stand: Stand;
  aktuell: SchrittAnsicht | null;
  auswahl: number[];
  setAuswahl: (a: number[]) => void;
  onZurueck: () => void;
  empfehlung?: Empfehlung | null;
}

/** The right column: what the learner does now. */
export function Feld({ steuerung, stand, aktuell, auswahl, setAuswahl, onZurueck, empfehlung = null }: FeldProps) {
  const a = stand.ansicht;
  // A draft lives beyond the player, so a switch of the tutor window or the view loses nothing.
  const schluessel = `${a.phase}:${aktuell?.id ?? ""}`;
  const entwurfKey = `${stand.sitzung}:${schluessel}`;
  const [text, setTextRoh] = useState(() => ENTWUERFE.get(entwurfKey) ?? "");
  // The text in the field was sent as it is; it is no unsent input any more (`buehne/vorrang`).
  const [gesendet, setGesendet] = useState(false);
  const setText = (t: string) => {
    setTextRoh(t);
    setGesendet(false);
    if (t.trim()) ENTWUERFE.set(entwurfKey, t);
    else ENTWUERFE.delete(entwurfKey);
  };
  // "Weiß ich nicht" leaves no result behind; the field then offers the ways on (U4).
  const weissNicht = !!aktuell && steuerung.zustand().weissNicht === aktuell.id;
  const [sicherheit, setSicherheit] = useState<number | null>(null);
  const feldRef = useRef<HTMLTextAreaElement>(null);
  const tu = steuerung.tu.bind(steuerung);

  // A new step or phase starts with its own draft (usually none), focused if it accepts an attempt.
  useEffect(() => {
    setTextRoh(ENTWUERFE.get(entwurfKey) ?? "");
    setGesendet(false);
    setSicherheit(null);
  }, [entwurfKey]);
  const gesendetHaben = () => {
    ENTWUERFE.delete(entwurfKey);
    setGesendet(true);
  };
  const versuch = aktuell?.versuch_moeglich ?? false;
  useEffect(() => {
    if (versuch || a.phase === "kernaussage") feldRef.current?.focus();
  }, [schluessel, versuch]);

  if (stand.papier) {
    return (
      <div className="feld-papier">
        <p>Auf Papier. Die Uhr steht.</p>
        <button onClick={() => void tu({ art: "papier", an: false })}>
          Zurück <kbd>Esc</kbd>
        </button>
      </div>
    );
  }

  if (stand.pause) {
    return (
      <div className="feld-papier">
        <p>Pause. Die Uhr steht.</p>
        <button onClick={() => void tu({ art: "pause_ende" })}>
          Zurück zur Aufgabe <kbd>Esc</kbd>
        </button>
      </div>
    );
  }

  if (a.phase === "einleitung") {
    return (
      <button className="primaer" data-testid="los" onClick={() => void tu({ art: "weiter" })}>
        Los <kbd>→</kbd>
      </button>
    );
  }

  if (a.phase === "kernaussage") {
    return (
      <Denkfeld
        titel="Deine Kernaussage in einem Satz"
        wert={text}
        onWert={setText}
        feldRef={feldRef}
        knopf="Abschließen"
        bewahrt
        onAbschicken={() => {
          gesendetHaben();
          void tu({ art: "ende", kernaussage: text });
        }}
      />
    );
  }

  if (a.phase === "beendet") {
    const b = bilanz(a.schritte);
    return (
      <div className="feld-ende" data-testid="lektion-ende">
        <div className="bilanz" aria-label="Bilanz der Lektion">
          <p className="etikett">Bilanz</p>
          <ul>
            <li>
              <b>{b.allein}</b> allein gelöst
            </li>
            <li>
              <b>{b.mitHilfe}</b> mit Hinweis oder Lösung
            </li>
            <li>
              <b>{b.offen}</b> übersprungen oder offen
            </li>
          </ul>
        </div>
        {a.eigene_kernaussage && (
          <>
            <p className="gedaempft">Deine Kernaussage</p>
            <Markdown text={a.eigene_kernaussage} />
          </>
        )}
        {a.kernaussage && (
          <>
            <p className="gedaempft">Kernaussage der Lektion</p>
            <Markdown text={a.kernaussage} />
          </>
        )}
        <div className="feld-weiter">
          {empfehlung && (
            <button className="primaer" onClick={empfehlung.onStart}>
              Weiter mit {empfehlung.titel}
            </button>
          )}
          <button className={empfehlung ? "" : "primaer"} onClick={onZurueck}>
            Andere Lektion
          </button>
        </div>
      </div>
    );
  }

  if (!aktuell) return null;
  const s = aktuell;
  const frage = s.frage;
  // After a wrong answer the next move is another try or a hint, not "Weiter" (U9).
  const falschOffen = s.ergebnis !== null && s.ergebnis !== "richtig" && !s.geloest;
  const hinweisZuerst = (falschOffen || weissNicht) && s.hinweis_stufen > 0 && s.hinweis_verfuegbar;
  const weiterHaupt = a.weiter_moeglich && !falschOffen && !(weissNicht && !s.geloest);

  function abschicken() {
    if (frage?.art === "auswahl") {
      void tu({ art: "auswahl", wahl: auswahl, sicherheit });
    } else {
      gesendetHaben();
      void tu({ art: "versuch", text, sicherheit });
    }
  }

  return (
    <div className="feld">
      {s.wette && <Wette key={s.id} w={s.wette} onWetten={(wahl) => void tu({ art: "wetten", wahl })} />}

      {frage?.art === "auswahl" && (
        // The options stay after answering, the chosen ones ticked (U8).
        <fieldset className="feld-auswahl" disabled={!versuch}>
          {frage.optionen.map((o, i) => (
            <label key={i} className={auswahl.includes(i) ? "gewaehlt" : undefined}>
              <input
                type="checkbox"
                checked={auswahl.includes(i)}
                onChange={() => setAuswahl(umschalten(auswahl, i))}
              />
              <kbd>{i + 1}</kbd> <Markdown text={o} />
            </label>
          ))}
          {versuch && (
            <button className="primaer" disabled={auswahl.length === 0} onClick={abschicken}>
              Prüfen <kbd>Strg+Enter</kbd>
            </button>
          )}
        </fieldset>
      )}

      {versuch && frage?.art !== "auswahl" && (
        <Denkfeld
          titel={frage ? "Deine Antwort" : "Was kommt als Nächstes? Erst aus dem Kopf."}
          wert={text}
          onWert={(t) => {
            setText(t);
            steuerung.eingabe();
          }}
          feldRef={feldRef}
          bewahrt
          gesendet={gesendet}
          onFokus={(fokus) => void tu({ art: "denkfeld", fokus })}
          sicherheit={sicherheit}
          onSicherheit={setSicherheit}
          knopf="Prüfen"
          onAbschicken={abschicken}
        />
      )}

      {stand.hilfe === "haenger_zeile" && <HaengerZeile steuerung={steuerung} kleinerMoeglich={stand.kleiner_moeglich} />}

      {s.ergebnis && (
        <div className="feld-ergebnis" data-testid="ergebnis" data-ergebnis={s.ergebnis}>
          <p>{ERGEBNIS[s.ergebnis]}</p>
          {s.meldung && <p className="gedaempft">{s.meldung}</p>}
          {s.rueckfrage && <Markdown text={s.rueckfrage} />}
        </div>
      )}

      {s.fehler_satz && (
        <p className="feld-fehlersatz gedaempft" data-testid="fehler-satz">
          {s.fehler_satz}
        </p>
      )}
      {s.woran_frage && <WoranFrage steuerung={steuerung} />}

      {weissNicht && !s.ergebnis && !s.geloest && (
        <div className="feld-weissnicht" role="status">
          <p>Kein Problem. So kommst du weiter:</p>
          <div className="feld-knoepfe">
            {s.erklaerung === null && s.erklaerung_verfuegbar && (
              <button onClick={() => void tu({ art: "erklaerung" })}>Erklärung lesen</button>
            )}
            {s.hinweis_stufen > 0 && s.hinweis_verfuegbar && (
              <button className="primaer" onClick={() => void tu({ art: "hinweis" })}>
                Hinweis <kbd>H</kbd>
              </button>
            )}
            {s.loesung_verfuegbar && s.loesung === null && (
              <button onClick={() => void tu({ art: "loesung" })}>Lösung zeigen</button>
            )}
          </div>
        </div>
      )}

      {falschOffen && versuch && (
        <p className="gedaempft klein">Versuch es noch einmal, oder nimm einen Hinweis.</p>
      )}

      {s.vergleich_offen && (
        <div className="feld-vergleich">
          <p>Vergleiche deine Antwort mit der Lösung.</p>
          <button onClick={() => void tu({ art: "selbstvergleich", richtig: true })}>Passt</button>{" "}
          <button onClick={() => void tu({ art: "selbstvergleich", richtig: false })}>Passt nicht</button>
        </div>
      )}

      <div className="feld-knoepfe">
        {versuch && !weissNicht && (
          <button data-testid="weiss-nicht" onClick={() => void tu({ art: "weiss_nicht" })}>
            Weiß ich nicht <kbd>W</kbd>
          </button>
        )}
        {s.hinweis_stufen > 0 && !(weissNicht && !s.ergebnis) && (
          <button
            className={[
              "taste-h",
              stand.hilfe === "h_leuchten" ? "leuchtet" : "",
              hinweisZuerst ? "primaer" : "",
              // Before the gate the core refuses a hint; the button says so instead of looking ready
              // (unless it glows: then it is the way to „Weiß ich nicht“ and must stay visible).
              s.tor === "zu" && stand.hilfe !== "h_leuchten" ? "wartet" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            aria-label="Hinweis"
            data-testid="hinweis"
            title={
              s.tor === "zu" ? "Hinweise gibt es nach deinem ersten Versuch" : "Hinweis (H, im Feld Alt+H)"
            }
            onClick={() => void tu({ art: "hinweis" })}
          >
            {hinweisZuerst ? "Hinweis H" : "H"}
          </button>
        )}
        {/* After „Weiß ich nicht“ the box above already offers the solution; once is enough. */}
        {s.loesung_verfuegbar && !(weissNicht && !s.ergebnis && !s.geloest) && (
          <button onClick={() => void tu({ art: "loesung" })}>Lösung zeigen</button>
        )}
        <button onClick={() => void tu({ art: "papier", an: true })}>
          Rechne auf Papier <kbd>P</kbd>
        </button>
      </div>

      <div className="feld-weiter">
        <button
          className={weiterHaupt ? "primaer" : ""}
          data-testid="weiter"
          disabled={!a.weiter_moeglich}
          onClick={() => void tu({ art: "weiter" })}
        >
          Weiter <kbd>→</kbd>
        </button>
        <button data-testid="spaeter" onClick={() => void tu({ art: "ueberspringen" })} title="Straffrei, die Aufgabe bleibt offen">
          Später <kbd>Esc</kbd>
        </button>
      </div>
    </div>
  );
}

const HAENGER_OPTIONEN: readonly { wahl: HaengerWahl; text: string; taste: string; titel: string }[] = [
  { wahl: "kleiner_machen", text: "Kleiner machen", taste: "Alt+1", titel: "Der nächste Hinweis als Brücke" },
  { wahl: "parken", text: "Parken", taste: "Alt+2", titel: "Straffrei offen lassen und weiter" },
  { wahl: "pause", text: "Pause", taste: "Alt+3", titel: "Die Uhr hält an, bis du zurückkommst" },
];

/**
 * The Haenger line (K6): quiet, under the thinking field, never together with the glowing `H`
 * (the core shows one or the other). Esc or × dismisses it without a trace. Without a next
 * hint „Kleiner machen“ stays visible but greyed out, so the line keeps its shape.
 */
export function HaengerZeile({ steuerung, kleinerMoeglich }: { steuerung: Steuerung; kleinerMoeglich: boolean }) {
  const aus = (wahl: HaengerWahl) => wahl === "kleiner_machen" && !kleinerMoeglich;
  return (
    <div className="feld-haenger gedaempft" role="group" aria-label="Hänger">
      {HAENGER_OPTIONEN.map((o, i) => (
        <Fragment key={o.wahl}>
          {i > 0 && <span aria-hidden="true">·</span>}
          <button
            title={aus(o.wahl) ? "Kleiner geht dieser Schritt nicht" : o.titel}
            disabled={aus(o.wahl)}
            onClick={() => steuerung.haenger({ art: "haenger_wahl", wahl: o.wahl })}
          >
            {o.text} <kbd>{o.taste}</kbd>
          </button>
        </Fragment>
      ))}
      <button
        className="feld-haenger-weg"
        aria-label="Wegwischen"
        title="Wegwischen (Esc)"
        onClick={() => steuerung.haenger({ art: "haenger_weg" })}
      >
        ×
      </button>
    </div>
  );
}

function Wette({ w, onWetten }: { w: WettAnsicht; onWetten: (wahl: number | string) => void }) {
  const [zahl, setZahl] = useState("");
  const st = w.stand;
  return (
    <div className="feld-wette">
      <p>{w.frage}</p>
      {st.stand === "offen" &&
        (w.optionen.length > 0 ? (
          <div className="feld-wette-optionen">
            {w.optionen.map((o, i) => (
              <button key={i} data-testid="wette-option" onClick={() => onWetten(i)}>
                <kbd>{i + 1}</kbd> {o}
              </button>
            ))}
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (zahl.trim() === "") return;
              onWetten(zahl);
            }}
          >
            <input
              type="text"
              inputMode="decimal"
              value={zahl}
              onChange={(e) => setZahl(e.target.value)}
            />{" "}
            <button type="submit">Wetten</button>
          </form>
        ))}
      {st.stand === "misst" && <p className="gedaempft">Schau zu, das Applet misst …</p>}
      {st.stand === "fertig" && (
        <p className="gedaempft">
          {st.gemessen === null
            ? "Keine Messung, die Wette zählt nicht."
            : `Gemessen: ${messwertText(st.gemessen)}. ${st.richtig ? "Deine Vorhersage trifft." : "Anders als vorhergesagt. Woran liegt das?"}`}
        </p>
      )}
    </div>
  );
}
