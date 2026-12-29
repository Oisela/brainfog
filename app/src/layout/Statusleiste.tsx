import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { lektionFenster, plan, planWeiter, starteBrett, type LaufAnzeige } from "../brett/lektion";
import { oeffneGespeichertesBrett } from "../tutor/einstieg";
import { halten } from "../brett/halten";
import { protokolliere, whiteboardsListe } from "../brett/api";
import { tutorBrett } from "../brett/seite";
import { tutorWartet } from "../brett/wartet";
import { messen } from "../brett/messen/messen";
import { Haken } from "../design/Tinte";
import { hashFuer } from "../einstellungen/seiten";
import { FEEDBACK_UI } from "../feedback/markierung";
import { mmss, sprachFeedback } from "../feedback/sprachFeedback";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { tutorFund } from "../tutor/frei/tutorFund";
import { liveModus } from "../sprache/live";
import { MikrofonPegel } from "../sprache/MikrofonPegel";
import { uhr, vorlesungAufnahme } from "../vorlesung/aufnahme";
import { dollar, prozent, vorlesungText } from "../vorlesung/text";
import type { AnsichtId } from "./ansichten";
import { statusPlatz, useKopfVerdeckt } from "./statusPlatz";
import "./marken.css";

const LAUF_TEXT = {
  laeuft: "wird vorbereitet",
  bereit: "ist bereit",
  wartet: "braucht dich",
  fehler: "fehlgeschlagen",
};

/** T6f / LV2014: a lesson ready to start whose sections are partially ready (never 0). */
const teilweise = (l: LaufAnzeige) =>
  l.art === "bereit" && !!l.abschnitte && l.abschnitte.bereitePunkte.length > 0 && l.abschnitte.bereitePunkte.length < l.abschnitte.geplant;

/** A click with the mouse must not leave the focus on the chip (Space belongs to the view). */
const loseFokus = (e: { detail: number; currentTarget: HTMLElement }) => {
  if (e.detail > 0) e.currentTarget.blur();
};

/**
 * What prepares in the background (NO2, 8. 12.): one mark per run with its name and a sign: it
 * turns while it runs, a tick once ready, a calling dot when it needs him. A click brings the big
 * window back (#2717). Under the pointer or after arrow down a small field lies over everything: the steps as the core counts them, „Los“ when
 * ready, „Beantworten“ when it needs him, else a small „Abbrechen“. The window stays put away.
 */
function Vorbereitungen({ onWaehle }: { onWaehle: (id: AnsichtId) => void }) {
  const laeufe = useSyncExternalStore(lektionFenster.abonniere, lektionFenster.laeufe);
  // NO7: a run with check questions waits for him; once handed in it fits its tiles.
  useSyncExternalStore(messen.abonniere, messen.offene);
  const [offen, setOffen] = useState<string | null>(null);
  const [nah, setNah] = useState<string | null>(null);
  const [ort, setOrt] = useState({ x: 0, y: 0 });
  const weg = useRef(0);
  // The header clips what hangs below it, so the field lives on the body, under its mark.
  const zeigeNah = (key: string, el?: HTMLElement) => {
    window.clearTimeout(weg.current);
    if (el) {
      const r = el.getBoundingClientRect();
      setOrt({ x: Math.max(0, Math.min(r.left, window.innerWidth - 320)), y: r.bottom + 6 });
    }
    setNah(key);
  };
  const lassNah = () => {
    weg.current = window.setTimeout(() => setNah(null), 250);
  };
  useEffect(() => () => window.clearTimeout(weg.current), []);
  const zu = () => {
    setOffen(null);
    setNah(null);
  };
  // NO2 follow-up: opened with arrow down, the field takes the focus on its first
  // button (Los, Beantworten or Abbrechen); Esc closes it and gives the focus back to the mark.
  const feld = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (offen) feld.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, [offen]);
  // Only a field opened by the keyboard holds Esc; clicking anywhere outside closes it too.
  useEffect(() => {
    if (!offen) return;
    const key = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(offen) : offen.replace(/["\\]/g, "\\$&");
    const sel = `.kopf-marke[data-key="${key}"]`;
    const taste = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const marke = document.querySelector<HTMLButtonElement>(sel);
      zu();
      marke?.focus();
      e.stopPropagation();
    };
    const aussen = (e: PointerEvent) => {
      const ziel = e.target instanceof Element ? e.target : null;
      if (feld.current?.contains(ziel) || ziel?.closest(sel)) return;
      zu();
    };
    window.addEventListener("keydown", taste, true);
    document.addEventListener("pointerdown", aussen, true);
    return () => {
      window.removeEventListener("keydown", taste, true);
      document.removeEventListener("pointerdown", aussen, true);
    };
  }, [offen]);
  const zeigeFenster = (key: string) => {
    zu();
    onWaehle("tutor");
    lektionFenster.setzeKlein(false, key);
  };
  return (
    <>
      {laeufe.map((lauf, i) => {
        // LV1976 / LV2014: a preparation with a failed step or 0 built chapters must never show green „ist bereit“ or „Mit 0 von N starten“.
        // While `erklaer_stand` is still loading (`laedt`), stay in calm running state instead of flashing an error.
        const laedtAbschnitte = lauf.art === "bereit" && !!lauf.abschnitte?.laedt;
        const nullKapitel = lauf.art === "bereit" && !!lauf.abschnitte && !lauf.abschnitte.laedt && lauf.abschnitte.geplant > 0 && lauf.abschnitte.bereitePunkte.length === 0;
        const hatSchrittFehler = lauf.art === "bereit" && lauf.schritte.some((s) => s.stand === "fehler");
        const art = hatSchrittFehler || nullKapitel ? "fehler" : laedtAbschnitte ? "laeuft" : lauf.art;
        const hatWarnung = art === "laeuft" && !!lauf.warnung;
        const teil = !hatSchrittFehler && !nullKapitel && !laedtAbschnitte && teilweise(lauf);
        const teilGrund = teil ? (lauf.schritte.find((s) => /fehlgeschlagen/i.test(s.text))?.text ?? null) : null;
        const titel = `${lauf.was} ${i + 1}`;
        const name = teil ? `${titel} (${lauf.abschnitte!.bereitePunkte.length}/${lauf.abschnitte!.geplant})` : titel;
        const wo = teil
          ? (teilGrund ?? `${lauf.abschnitte!.bereitePunkte.length} von ${lauf.abschnitte!.geplant} Kapiteln bereit – kannst starten`)
          : hatWarnung
            ? "dauert länger"
            : art === "laeuft" && messen.abgegeben(lauf.key)
              ? "passt die Kacheln an"
              : LAUF_TEXT[art];
        const fehlerText =
          lauf.fehler ??
          lauf.schritte.find((s) => s.stand === "fehler")?.text ??
          (nullKapitel ? `Es wurden keine Kapitel gebaut (0 von ${lauf.abschnitte!.geplant}).` : "Die Vorbereitung ist fehlgeschlagen.");
        const wiederholenText = /Theorie-Kacheln/i.test(fehlerText) ? "Theorie erneut bauen" : "Neu versuchen";
        const sichtbar = offen === lauf.key || nah === lauf.key;
        return (
          <span key={lauf.key} className="kopf-marke-platz">
            <button
              type="button"
              className="kopf-marke"
              data-key={lauf.key}
              data-art={art}
              data-warnung={hatWarnung ? "ja" : undefined}
              aria-label={`${titel} ${wo}`}
              title={`${titel} ${wo} – klicken zum Öffnen`}
              aria-expanded={sichtbar}
              onMouseEnter={(e) => zeigeNah(lauf.key, e.currentTarget)}
              onMouseLeave={lassNah}
              onClick={(e) => {
                // #2717: the click brings the big window back (his open questions first), on the page he is on.
                zu();
                loseFokus(e);
                if (messen.wartet(lauf.key)) messen.zeige(lauf.key);
                else lektionFenster.setzeKlein(false, lauf.key);
              }}
              onKeyDown={(e) => {
                if (e.key !== "ArrowDown") return;
                e.preventDefault();
                zeigeNah(lauf.key, e.currentTarget);
                setOffen(lauf.key);
              }}
            >
              {art === "laeuft" ? (
                <span className="dreht" aria-hidden="true" />
              ) : art === "bereit" ? (
                <Haken />
              ) : art === "fehler" ? (
                <span className="kopf-fehler" aria-hidden="true" />
              ) : (
                <span className="kopf-ruft" aria-hidden="true" />
              )}
              {name}
            </button>
            {sichtbar &&
              createPortal(
                <div ref={offen === lauf.key ? feld : undefined} className="kopf-plan" role="dialog" aria-label={name} style={{ left: ort.x, top: ort.y }} onMouseEnter={() => zeigeNah(lauf.key)} onMouseLeave={lassNah}>
                  <strong>{name}</strong>
                  {art === "fehler" ? (
                    <p className="kopf-plan-fehler" role="alert">
                      {fehlerText}
                      {/Budget|Obergrenze|Schlüssel|Verbindung/i.test(fehlerText) && (
                        <>
                          {" "}
                          <a className="verweis" href={hashFuer("verbindungen")} onClick={zu}>
                            Zu den Verbindungen
                          </a>
                        </>
                      )}
                    </p>
                  ) : (
                    <>
                      <p className="gedaempft">{wo}</p>
                      {hatWarnung && (
                        <p className="kopf-plan-warnung" role="status">
                          {lauf.warnung}
                        </p>
                      )}
                      {messen.zusammenfassung(lauf.key) && (
                        <p className="kopf-plan-messen" role="status">
                          {messen.zusammenfassung(lauf.key)}
                        </p>
                      )}
                    </>
                  )}
                  {lauf.schritte.length > 0 && (
                    <ul>
                      {lauf.schritte.map((s, k) => {
                        const stand = art === "fehler" && s.stand === "laeuft" ? "fehler" : s.stand;
                        return (
                          <li key={k} data-stand={stand}>
                            {stand === "laeuft" ? <span className="dreht" aria-hidden="true" /> : stand === "fertig" ? <Haken /> : stand === "fehler" ? <span className="kopf-fehler" aria-hidden="true" /> : <span className="kopf-plan-offen" aria-hidden="true" />}
                            <span className="kopf-plan-text">{s.text}</span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {art === "bereit" && (
                    <>
                      <button
                        type="button"
                        className="primaer kopf-plan-los"
                        title={teil ? "Mit den fertigen Kapiteln starten" : "Vorbereitete Sitzung starten"}
                        onClick={() => {
                          if (messen.wartet(lauf.key)) {
                            zu();
                            messen.zeige(lauf.key);
                            return;
                          }
                          zu();
                          // The tutor speaks on the page Tutor only (SL2): there it begins.
                          onWaehle("tutor");
                          if (!lektionFenster.starte(lauf.key)) lektionFenster.setzeKlein(false, lauf.key);
                        }}
                      >
                        {teil ? `Mit ${lauf.abschnitte!.bereitePunkte.length} von ${lauf.abschnitte!.geplant} starten` : "Los"}
                      </button>
                      <div className="kopf-plan-fuss">
                        <button
                          type="button"
                          className="kopf-plan-ab"
                          title="Vorbereitung schließen und neu einrichten"
                          onClick={() => {
                            zu();
                            lektionFenster.vonVorn(lauf.key);
                          }}
                        >
                          Neu starten
                        </button>
                        <button
                          type="button"
                          className="kopf-plan-ab"
                          title="Vorbereitung abbrechen und schließen"
                          onClick={() => {
                            zu();
                            lektionFenster.schliesse(lauf.key);
                          }}
                        >
                          Abbrechen
                        </button>
                      </div>
                    </>
                  )}
                  {art === "fehler" && (
                    <>
                      <div className="kopf-plan-aktionen">
                        <button
                          type="button"
                          className="primaer"
                          title="Fehlgeschlagenen Schritt erneut ausführen"
                          onClick={() => {
                            zu();
                            if (!lektionFenster.nochmal(lauf.key)) zeigeFenster(lauf.key);
                          }}
                        >
                          {wiederholenText}
                        </button>
                        <button
                          type="button"
                          title="Mit einem anderen Modell erneut versuchen"
                          onClick={() => {
                            zu();
                            if (!lektionFenster.anderesModell(lauf.key)) zeigeFenster(lauf.key);
                          }}
                        >
                          Anderes Modell
                        </button>
                        {hatSchrittFehler && lauf.was === "Übung" && (
                          <button
                            type="button"
                            title="Übung ohne Theorie-Kacheln starten"
                            onClick={() => {
                              zu();
                              onWaehle("tutor");
                              if (!lektionFenster.starte(lauf.key)) lektionFenster.setzeKlein(false, lauf.key);
                            }}
                          >
                            Ohne Theorie starten
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        className="kopf-plan-ab"
                        title="Vorbereitung abbrechen und schließen"
                        onClick={() => {
                          zu();
                          lektionFenster.schliesse(lauf.key);
                        }}
                      >
                        Abbrechen
                      </button>
                    </>
                  )}
                  {hatWarnung && (
                    <div className="kopf-plan-aktionen">
                      <button
                        type="button"
                        title="Vorbereitung erneut starten"
                        onClick={() => {
                          zu();
                          if (!lektionFenster.nochmal(lauf.key)) zeigeFenster(lauf.key);
                        }}
                      >
                        Neu versuchen
                      </button>
                      <button
                        type="button"
                        title="Mit einem anderen Modell erneut versuchen"
                        onClick={() => {
                          zu();
                          if (!lektionFenster.anderesModell(lauf.key)) zeigeFenster(lauf.key);
                        }}
                      >
                        Anderes Modell
                      </button>
                    </div>
                  )}
                  {art === "wartet" && (
                    <button
                      type="button"
                      className="primaer kopf-plan-los"
                      title="Offene Rückfragen öffnen und beantworten"
                      onClick={() => {
                        if (!messen.wartet(lauf.key)) return zeigeFenster(lauf.key);
                        zu();
                        messen.zeige(lauf.key);
                      }}
                    >
                      Beantworten
                    </button>
                  )}
                  {art !== "bereit" && art !== "fehler" && (
                    <button
                      type="button"
                      className="kopf-plan-ab"
                      title="Vorbereitung abbrechen und schließen"
                      onClick={() => {
                        zu();
                        lektionFenster.schliesse(lauf.key);
                      }}
                    >
                      Abbrechen
                    </button>
                  )}
                </div>,
                document.body,
              )}
          </span>
        );
      })}
    </>
  );
}

const HALT_TEXT = { laeuft: "Tutor bereitet vor", fertig: "Nächste Kachel bereit", fehler: "Vorbereitung abgebrochen" };

/**
 * A bigger preparation on the board (BG1): „läuft“ while the tutor works, he may leave meanwhile;
 * „fertig“ once it waits for „Start“. A click goes to the frame on the board.
 */
function Halten({ onWaehle }: { onWaehle: (id: AnsichtId) => void }) {
  const h = useSyncExternalStore(halten.abonniere, halten.zustand);
  const brett = useSyncExternalStore(tutorBrett.abonniere, () => tutorBrett.zustand());
  const offen = brett?.brett === h?.brett ? brett?.titel : undefined;
  const fehlerBrett = h?.art === "fehler" && !offen ? h.brett : null;
  const [gefunden, setGefunden] = useState<{ id: string; titel: string }>();
  useEffect(() => {
    if (!fehlerBrett) return;
    let aus = false;
    void whiteboardsListe().then((liste) => {
      const eigenes = liste?.find((eintrag) => eintrag.id === fehlerBrett);
      if (!aus) setGefunden(eigenes);
    }, () => {});
    return () => { aus = true; };
  }, [fehlerBrett]);
  if (!h) return null;
  const titel = offen ?? (gefunden?.id === h.brett ? gefunden.titel : undefined);
  if (h.art === "fehler")
    return (
      <span className="kopf-lauf" data-art="wartet" role="group" data-testid="status-halten" title={h.fehler}>
        <button type="button" className="kopf-knopf" title={h.fehler || "Zur abgebrochenen Vorbereitung springen"} onClick={(e) => { halten.zeige(); onWaehle("tutor"); loseFokus(e); }}>
          <span role="status">{titel ? `${titel}: abgebrochen` : HALT_TEXT.fehler}</span>
        </button>
        <button type="button" className="kopf-knopf" aria-label="Wegnehmen" title="Wegnehmen" onClick={() => halten.verwirf()}>
          ×
        </button>
      </span>
    );
  if (h.art === "fertig")
    return (
      <span className="kopf-lauf" data-art="bereit" role="group" data-testid="status-halten" title="Zum Rahmen auf dem Whiteboard">
        <button
          type="button"
          className="kopf-knopf"
          title="Zum Rahmen auf dem Whiteboard"
          onClick={(e) => {
            halten.zeige();
            onWaehle("tutor");
            loseFokus(e);
          }}
        >
          <Haken />
          <span role="status">{HALT_TEXT.fertig}</span>
        </button>
        <button type="button" className="kopf-knopf" aria-label="Wegnehmen" title="Wegnehmen" onClick={() => halten.verwirf()}>
          ×
        </button>
      </span>
    );
  if (h.brett === "")
    return (
      <span
        className="kopf-lauf"
        role="group"
        data-testid="status-halten"
        title="Der Tutor antwortet im Hintergrund, du kannst weiterreden"
      >
        <button
          type="button"
          className="kopf-knopf"
          title="Zum laufenden Tutor-Gespräch wechseln"
          onClick={(e) => {
            halten.zeige();
            onWaehle("tutor");
            loseFokus(e);
          }}
        >
          {h.art === "laeuft" ? <span className="dreht" aria-hidden="true" /> : null}
          <span role="status">{HALT_TEXT[h.art]}</span>
        </button>
        <button
          type="button"
          className="kopf-knopf"
          aria-label="Vorbereitung abbrechen"
          title="Vorbereitung abbrechen"
          onClick={() => freiSteuerung.abbrechen(h.id)}
        >
          ×
        </button>
      </span>
    );
  return (
    <button
      type="button"
      className="kopf-lauf"
      data-testid="status-halten"
      title="Du kannst weggehen, ich sage Bescheid"
      onClick={(e) => {
        halten.zeige();
        onWaehle("tutor");
        loseFokus(e);
      }}
    >
      {h.art === "laeuft" ? <span className="dreht" aria-hidden="true" /> : null}
      <span role="status">{HALT_TEXT[h.art]}</span>
    </button>
  );
}

/**
 * The lesson or exercise that is open on the board (SL1), with where it stands: „Übung 2 von 5“.
 * Stays reachable after switching views or whiteboards; clicking jumps back (and starts directly
 * when not begun yet). Step selection and cancel live in the step bar (`PunkteLeiste`).
 */
// Survives header unmount/remount in focus mode so the open-board chip comes back.
let gemerktesBrett: { brett: string; titel: string } | null = null;

function OffenesBrett({ onWaehle }: { onWaehle: (id: AnsichtId) => void }) {
  const brett = useSyncExternalStore(tutorBrett.abonniere, () => tutorBrett.zustand());
  const [gemerkt, setGemerktState] = useState<{ brett: string; titel: string } | null>(() => gemerktesBrett);
  const setGemerkt = (
    wert:
      | { brett: string; titel: string }
      | null
      | ((alt: { brett: string; titel: string } | null) => { brett: string; titel: string } | null),
  ) => {
    setGemerktState((alt) => {
      const neu = typeof wert === "function" ? wert(alt) : wert;
      gemerktesBrett = neu;
      return neu;
    });
  };
  const aktuellerStand = useSyncExternalStore(plan.abonniere, () => plan.stand(brett?.brett ?? null));
  const gemerkterStand = useSyncExternalStore(plan.abonniere, () => plan.stand(gemerkt?.brett ?? null));
  const w = useSyncExternalStore(tutorWartet.abonniere, tutorWartet.stand);

  const aktuellAktiv = !!aktuellerStand && aktuellerStand.ablauf !== "frei" && !aktuellerStand.fertig;
  useEffect(() => {
    if (aktuellAktiv && brett) {
      setGemerkt((alt) => (alt?.brett === brett.brett && alt.titel === brett.titel ? alt : { brett: brett.brett, titel: brett.titel }));
    } else if (gemerkt && (!gemerkterStand || gemerkterStand.ablauf === "frei" || gemerkterStand.fertig)) {
      setGemerkt(null);
    }
  }, [aktuellAktiv, brett?.brett, brett?.titel, gemerkt, gemerkterStand]);

  const ziel = aktuellAktiv && brett ? { brett: brett.brett, titel: brett.titel } : gemerkterStand && gemerkterStand.ablauf !== "frei" && !gemerkterStand.fertig ? gemerkt : null;
  const s = aktuellAktiv ? aktuellerStand : ziel ? gemerkterStand : null;
  if (!s || !ziel || s.ablauf === "frei" || s.fertig) return null;

  const was = s.ablauf === "uebung" ? "Übung" : "Lektion";
  const planIdx = s.schritte.findIndex((p) => p.stand === "aktuell");
  const nichtBegonnen = planIdx < 0;
  // SL2: away from the board the tutor waits; a turn that ended meanwhile says so, a click leads back.
  const wo = w.wartet ? "wartet auf dich" : w.fertig ? "Antwort fertig" : nichtBegonnen ? "noch nicht begonnen" : `${planIdx + 1} von ${s.schritte.length}`;
  const art = w.fertig && !w.wartet ? "bereit" : w.wartet || nichtBegonnen ? "wartet" : undefined;
  return (
    <span className="kopf-lauf" data-art={art} role="group" aria-label={`${was} ${wo}`} title={`${was} ${wo}`}>
      <button
        type="button"
        className="kopf-knopf kopf-offen"
        data-art={art}
        title={nichtBegonnen ? `${ziel.titel || was} starten` : `${ziel.titel || was} öffnen`}
        onClick={(e) => {
          if (tutorBrett.zustand()?.brett !== ziel.brett) {
            void oeffneGespeichertesBrett({ id: ziel.brett, titel: ziel.titel }, () => onWaehle("tutor"));
          } else {
            onWaehle("tutor");
            if (nichtBegonnen) {
              starteBrett(ziel.brett);
              void planWeiter(ziel.brett).catch(() => {});
            }
          }
          loseFokus(e);
        }}
      >
        <span role="status">
          {was} {wo}
        </span>
      </button>
      <button
        type="button"
        className="kopf-knopf"
        aria-label={`${was} abbrechen`}
        title={`${was} beenden`}
        onClick={(e) => {
          tutorWartet.leere();
          void Promise.resolve(protokolliere({ art: "wb_plan_ende", brett: ziel.brett, plan: s.plan }))
            .catch(() => {})
            .finally(() => void plan.lies(ziel.brett));
          setGemerkt(null);
          loseFokus(e);
        }}
      >
        ×
      </button>
    </span>
  );
}

/** The voice feedback in the header (SF1, #3046): starting, running, saving, saved or error. */
function Aufnahme() {
  const z = useSyncExternalStore(sprachFeedback.abonniere, sprachFeedback.zustand);
  const [, tick] = useState(0);
  const fehlerRef = useRef<HTMLSpanElement>(null);
  const [ort, setOrt] = useState({ x: 8, y: 46 });
  const fehlerText = z.phase === "ruhe" && z.meldung?.art === "fehler" ? z.meldung.text : null;
  const kopfVerdeckt = useKopfVerdeckt(!!fehlerText);
  useEffect(() => {
    if (z.phase !== "laeuft") return;
    const uhr = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(uhr);
  }, [z.phase]);
  useLayoutEffect(() => {
    if (!fehlerText || kopfVerdeckt) return;
    const messe = () => {
      const r = fehlerRef.current?.getBoundingClientRect();
      if (!r) return;
      setOrt({ x: Math.max(8, Math.min(r.left + r.width / 2 - 144, window.innerWidth - 296)), y: r.bottom + 6 });
    };
    messe();
    window.addEventListener("resize", messe);
    return () => window.removeEventListener("resize", messe);
  }, [fehlerText, kopfVerdeckt]);
  const ui = { [FEEDBACK_UI]: "" };
  if (z.phase === "startet" || z.phase === "speichert") {
    const kurz = z.phase === "startet" ? "Startet …" : "Speichert …";
    const voll = z.phase === "startet" ? "Mikrofon startet …" : "Wird aufgeschrieben und gespeichert …";
    return (
      <span className="kopf-lauf kopf-aufnahme-text" role="status" aria-label={voll} title={voll} data-testid="status-aufnahme" {...ui}>
        <span className="dreht" aria-hidden="true" />
        <span className="kopf-aufnahme-wort">{kurz}</span>
      </span>
    );
  }
  if (z.phase === "ruhe" && z.meldung) {
    const istFehler = z.meldung.art === "fehler";
    return (
      <>
        <span
          ref={istFehler ? fehlerRef : undefined}
          className="kopf-lauf kopf-aufnahme-text"
          data-art={istFehler ? "wartet" : "bereit"}
          role={istFehler ? "group" : "status"}
          aria-label={z.meldung.text}
          title={z.meldung.text}
          data-testid="status-aufnahme"
          {...ui}
        >
          <span className="kopf-aufnahme-wort">{istFehler ? "Fehler" : "Gespeichert"}</span>
        </span>
        {istFehler &&
          !kopfVerdeckt &&
          typeof document !== "undefined" &&
          createPortal(
            <div className="kopf-plan" role="alert" data-testid="status-aufnahme-fehler" style={{ left: ort.x, top: ort.y }} {...ui}>
              <p className="kopf-plan-fehler">{z.meldung.text}</p>
            </div>,
            document.body,
          )}
      </>
    );
  }
  if (z.phase !== "laeuft") return null;
  return (
    <span className="kopf-lauf kopf-aufnahme" role="group" aria-label="Aufnahme" title="Sprach-Feedback-Aufnahme läuft" data-testid="status-aufnahme" {...ui}>
      <span className="sprach-feedback-punkt" aria-hidden="true" />
      <span role="status">
        <span className="kopf-aufnahme-lang">Aufnahme läuft </span>
        <span className="sprach-feedback-zeit">{mmss(z.seit === null ? 0 : (Date.now() - z.seit) / 1000)}</span>
      </span>
      <MikrofonPegel />
      <button type="button" className="kopf-aufnahme-stopp" title="Sprach-Feedback beenden und speichern" onClick={() => void sprachFeedback.stoppe()}>
        Stopp
      </button>
      <button type="button" className="kopf-aufnahme-stopp kopf-aufnahme-marke" title="Zeitmarke in der Aufnahme setzen (Alt+K)" onClick={() => sprachFeedback.marke()}>
        Marke{z.marken ? ` (${z.marken})` : ""} <kbd>Alt+K</kbd>
      </button>
    </span>
  );
}

/**
 * A lecture that records (VL3), seen from every page: its title, the clock without pauses, pause or
 * go on, stop. Without a recording, what a crash left behind, to be rescued with a click.
 */
function Vorlesung() {
  const z = useSyncExternalStore(vorlesungAufnahme.abonniere, vorlesungAufnahme.zustand);
  useEffect(() => void vorlesungAufnahme.pruefe(), []);
  const s = z.stand;
  return (
    <>
      {s && (
        <span className="kopf-lauf kopf-aufnahme" role="group" aria-label="Vorlesungsaufnahme" title="Vorlesungsaufnahme läuft" data-testid="status-vorlesung">
          {!s.pausiert && <span className="sprach-feedback-punkt" aria-hidden="true" />}
          <span role="status">
            {s.titel}
            {s.pausiert ? " Pause" : ""} <span className="sprach-feedback-zeit">{uhr(s.sekunden)}</span>
          </span>
          {!s.pausiert && <MikrofonPegel />}
          <button type="button" className="kopf-aufnahme-stopp" title={s.pausiert ? "Vorlesungsaufnahme fortsetzen" : "Vorlesungsaufnahme pausieren"} onClick={() => void vorlesungAufnahme.pause(!s.pausiert)}>
            {s.pausiert ? "Weiter" : "Pause"}
          </button>
          <button type="button" className="kopf-aufnahme-stopp" title="Vorlesungsaufnahme beenden und speichern" onClick={() => void vorlesungAufnahme.stopp()}>
            Stopp
          </button>
          <button type="button" className="kopf-aufnahme-stopp" title="Marker setzen, Notiz, Todo oder Idee" onClick={() => vorlesungAufnahme.zeige(true)}>
            Marker
          </button>
        </span>
      )}
      {!s &&
        z.angefangene.map((a) => (
          <button
            key={a.id}
            type="button"
            className="kopf-lauf"
            data-art="wartet"
            data-testid="status-vorlesung-retten"
            title="Die Aufnahme wurde nicht beendet. Retten behält alles bis zum Abbruch."
            onClick={(e) => {
              void vorlesungAufnahme.retten(a.id);
              loseFokus(e);
            }}
          >
            <span role="status">Aufnahme {a.titel ?? "ohne Vorlesung"} retten</span>
          </button>
        ))}
      {z.meldung && (
        <button type="button" className="kopf-lauf" data-art="wartet" title="Schließen" onClick={() => vorlesungAufnahme.vergiss()}>
          <span role="alert">{z.meldung}</span>
        </button>
      )}
    </>
  );
}

/**
 * The text of a lecture (VL4): how far it is, stop; stopped half way, go on; done on the device,
 * Scribe with its price asked first. Seen from every page like the recording.
 */
function VorlesungText() {
  const z = useSyncExternalStore(vorlesungText.abonniere, vorlesungText.zustand);
  useEffect(() => void vorlesungText.pruefe(), []);
  const s = z.stand;
  if (z.frage) {
    const p = z.frage.preis;
    const ueber = p.ausgegeben_usd + p.usd > p.grenze_usd;
    return (
      <span className="kopf-lauf" role="group" aria-label="Mit Scribe schreiben" data-testid="status-text-scribe">
        <span role="status">
          {ueber
            ? `Scribe kostet ${dollar(p.usd)}, das Monatslimit (${dollar(p.grenze_usd)}) reicht nicht.`
            : `Mit Scribe schreiben für ${dollar(p.usd)}${p.fachwoerter > 0 ? ` (mit ${p.fachwoerter} Fachwörtern)` : ""}?`}
        </span>
        {!ueber && (
          <button type="button" className="kopf-aufnahme-stopp" title="Text mit Scribe neu erstellen" onClick={() => void vorlesungText.start(z.frage!.id, "scribe")}>
            Ja
          </button>
        )}
        <button type="button" className="kopf-aufnahme-stopp" title={ueber ? "Hinweis schließen" : "Ohne Scribe fortfahren"} onClick={() => vorlesungText.verwirf()}>
          {ueber ? "Schließen" : "Nein"}
        </button>
      </span>
    );
  }
  if (z.meldung) {
    return (
      <button type="button" className="kopf-lauf" data-art="wartet" title="Schließen" onClick={() => vorlesungText.verwirf()}>
        <span role="alert">{z.meldung}</span>
      </button>
    );
  }
  if (s) {
    const halb = s.fertig && s.bis < s.dauer;
    const wo = s.fehler
      ? s.fehler
      : !s.fertig
        ? s.weg === "scribe"
          ? "Scribe schreibt den Text …"
          : `Text ${prozent(s.bis, s.dauer)} %`
        : halb
          ? `Text angehalten bei ${prozent(s.bis, s.dauer)} %`
          : "Text fertig";
    return (
      <span className="kopf-lauf" role="group" aria-label="Text der Vorlesung" data-testid="status-text" data-art={s.fertig && !halb && !s.fehler ? "bereit" : undefined}>
        {!s.fertig && <span className="dreht" aria-hidden="true" />}
        <span role="status">
          {s.titel}: {wo}
        </span>
        {!s.fertig && (
          <button type="button" className="kopf-aufnahme-stopp" title="Texterstellung abbrechen" onClick={() => void vorlesungText.abbrechen()}>
            Abbrechen
          </button>
        )}
        {s.fertig && halb && s.weg === "lokal" && !s.fehler && (
          <button type="button" className="kopf-aufnahme-stopp" title="Texterstellung fortsetzen" onClick={() => void vorlesungText.start(s.id, "lokal")}>
            Weiter
          </button>
        )}
        {s.fertig && !halb && !s.fehler && s.weg === "lokal" && (
          <button type="button" className="kopf-aufnahme-stopp" title="Vorlesungstext mit Scribe neu erstellen" onClick={() => void vorlesungText.fragScribe(s.id)}>
            Mit Scribe neu schreiben
          </button>
        )}
        {s.fertig && (
          <button type="button" className="kopf-aufnahme-stopp" title="Aus der Leiste nehmen" onClick={() => void vorlesungText.schliessen()}>
            OK
          </button>
        )}
      </span>
    );
  }
  return (
    <>
      {z.offen.map((o) => (
        <button
          key={o.id}
          type="button"
          className="kopf-lauf"
          data-art="wartet"
          data-testid="status-text-offen"
          title="Der Text wird dort weitergeschrieben, wo er stehen geblieben ist."
          onClick={(e) => {
            void vorlesungText.start(o.id, "lokal");
            loseFokus(e);
          }}
        >
          <span role="status">
            {o.titel}: Text weiterschreiben ({prozent(o.bis, o.dauer)} %)
          </span>
        </button>
      ))}
    </>
  );
}

/** Live mode on (LI1): seen from every page, and a click ends it. */
function Live() {
  const an = useSyncExternalStore(liveModus.abonniere, () => liveModus.zustand().an);
  if (!an) return null;
  return (
    <button
      type="button"
      className="kopf-lauf kopf-live"
      title="Live-Modus aktiv – klicken zum Beenden"
      data-testid="status-live"
      onClick={(e) => {
        void liveModus.aus();
        loseFokus(e);
      }}
    >
      <span className="live-punkt" aria-hidden="true" />
      <span role="status">Live</span>
    </button>
  );
}

/**
 * Animated preparation check-off chip right inside the top Statusleiste (Alessio 16. 12.):
 * spins while ticking off each found item (Thema, Vorwissen, Wiederholungen, Notation) in the
 * dropdown directly under the top bar, then settles into a calm green chip you can click anytime.
 * Testable via `data-testid="status-tutor-fund"` and `data-stand="laeuft" | "fertig"`.
 */
function TutorFundStatus() {
  const s = useSyncExternalStore(tutorFund.abonniere, tutorFund.zustand, tutorFund.zustand);
  const [fertigBis, setFertigBis] = useState(0);
  const [offen, setOffen] = useState(false);
  const [runde, setRunde] = useState(0);
  const [ort, setOrt] = useState({ x: 180, y: 46 });
  const knopfRef = useRef<HTMLButtonElement>(null);
  const feldRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (s?.art !== "fund") return;
    setFertigBis(0);
    setOffen(true);
    const r = knopfRef.current?.getBoundingClientRect();
    if (r && r.width > 0) setOrt({ x: Math.max(8, Math.min(r.left, window.innerWidth - 320)), y: r.bottom + 6 });
    const timers: number[] = [];
    for (let i = 1; i <= s.punkte.length; i++) {
      timers.push(window.setTimeout(() => setFertigBis(i), i * 480));
    }
    if (s.autoKompakt) {
      timers.push(window.setTimeout(() => setOffen(false), s.punkte.length * 480 + 1100));
    }
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [s?.art === "fund" ? s.lauf : 0, runde]);

  const zeigeDialog = offen && s?.art === "fund";
  useEffect(() => {
    if (!zeigeDialog) return;
    const taste = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOffen(false);
      knopfRef.current?.focus();
      e.stopPropagation();
    };
    const aussen = (e: PointerEvent) => {
      const ziel = e.target instanceof Node ? e.target : null;
      if (feldRef.current?.contains(ziel) || knopfRef.current?.contains(ziel)) return;
      setOffen(false);
    };
    window.addEventListener("keydown", taste, true);
    document.addEventListener("pointerdown", aussen, true);
    return () => {
      window.removeEventListener("keydown", taste, true);
      document.removeEventListener("pointerdown", aussen, true);
    };
  }, [zeigeDialog]);

  if (!s || s.art !== "fund") return null;
  const alleFertig = fertigBis >= s.punkte.length;
  const name = /\d$/.test(s.titel) ? s.titel : `${s.titel} 1`;

  return (
    <span className="kopf-marke-platz" data-testid="status-tutor-fund" data-stand={alleFertig ? "fertig" : "laeuft"} data-gefunden={String(fertigBis)}>
      <button
        ref={knopfRef}
        type="button"
        className="kopf-marke"
        data-art={alleFertig ? "bereit" : "laeuft"}
        aria-label={`${name} ${alleFertig ? "ist bereit" : "wird vorbereitet"}`}
        title={`${name} ${alleFertig ? "ist bereit" : "wird vorbereitet"} – klicken für Details`}
        aria-expanded={offen}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setOrt({ x: Math.max(8, Math.min(r.left, window.innerWidth - 320)), y: r.bottom + 6 });
          setOffen((v) => !v);
          loseFokus(e);
        }}
      >
        {alleFertig ? <Haken /> : <span className="dreht" aria-hidden="true" />}
        {name}
      </button>
      {offen &&
        typeof document !== "undefined" &&
        createPortal(
          <div ref={feldRef} className="kopf-plan" role="dialog" aria-label={name} style={{ left: ort.x, top: ort.y }}>
            <strong>{name}</strong>
            <p className="gedaempft">{alleFertig ? "ist bereit" : "wird vorbereitet"}</p>
            <ul>
              {s.punkte.map((p, idx) => {
                const stand = idx < fertigBis ? "fertig" : idx === fertigBis ? "laeuft" : "offen";
                return (
                  <li key={p.id} data-stand={stand} data-fund-id={p.id}>
                    {stand === "laeuft" ? (
                      <span className="dreht" aria-hidden="true" />
                    ) : stand === "fertig" ? (
                      <Haken />
                    ) : (
                      <span className="kopf-plan-offen" aria-hidden="true" />
                    )}
                    <span className="kopf-plan-text">
                      <b>{p.kurz}:</b> {stand === "offen" ? "wartet …" : p.detail}
                    </span>
                  </li>
                );
              })}
            </ul>
            {s.aktion && alleFertig && (
              <button
                type="button"
                className="primaer kopf-plan-los"
                title={s.aktion.label}
                onClick={() => {
                  setOffen(false);
                  s.aktion!.onClick();
                }}
              >
                {s.aktion.label}
              </button>
            )}
            <div className="kopf-plan-fuss">
              <button type="button" className="kopf-plan-ab" title="Fortschrittsanzeige erneut abspielen" onClick={() => setRunde((x) => x + 1)}>
                Nochmal abspielen
              </button>
              <button type="button" className="kopf-plan-ab" title="Vorbereitung abbrechen und schließen" onClick={() => tutorFund.leere()}>
                Abbrechen
              </button>
            </div>
          </div>,
          document.body,
        )}
    </span>
  );
}

/**
 * The status bar in the middle of the main header (SL1), between the places and the version: what
 * runs or waits now, each as a chip you can click. Preparations of lessons and exercises, the
 * chip of the open exercise (it comes from the page Tutor through `statusPlatz`), a running voice
 * feedback with its level and a lecture that records. Nothing runs: nothing shows.
 */
export function Statusleiste({ onWaehle }: { onWaehle: (id: AnsichtId) => void }) {
  return (
    <div className="kopf-mitte" role="group" aria-label="Status">
      <Vorbereitungen onWaehle={onWaehle} />
      <TutorFundStatus />
      <Halten onWaehle={onWaehle} />
      <OffenesBrett onWaehle={onWaehle} />
      <span className="kopf-marken" ref={statusPlatz.setze} />
      <Live />
      <Aufnahme />
      <Vorlesung />
      <VorlesungText />
    </div>
  );
}
