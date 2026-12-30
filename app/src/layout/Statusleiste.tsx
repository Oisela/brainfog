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
import { formatiereUsd, uebersetze, useAppSprache } from "../einstellungen/appSprache";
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

const LAUF_TEXT_EN: Record<keyof typeof LAUF_TEXT, string> = {
  laeuft: "preparing",
  bereit: "ready",
  wartet: "needs you",
  fehler: "failed",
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
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const laufText = sprache === "en" ? LAUF_TEXT_EN : LAUF_TEXT;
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
        const wasLabel = sprache === "en" ? (lauf.was === "Lektion" ? "Lesson" : lauf.was === "Übung" ? "Exercise" : lauf.was) : lauf.was;
        const titel = `${wasLabel} ${i + 1}`;
        const name = teil ? `${titel} (${lauf.abschnitte!.bereitePunkte.length}/${lauf.abschnitte!.geplant})` : titel;
        const wo = teil
          ? (teilGrund ??
            t(
              `${lauf.abschnitte!.bereitePunkte.length} von ${lauf.abschnitte!.geplant} Kapiteln bereit – kannst starten`,
              `${lauf.abschnitte!.bereitePunkte.length} of ${lauf.abschnitte!.geplant} chapters ready – ready to start`,
            ))
          : hatWarnung
            ? t("dauert länger", "taking longer")
            : art === "laeuft" && messen.abgegeben(lauf.key)
              ? t("passt die Kacheln an", "adjusting tiles")
              : laufText[art];
        const fehlerText =
          lauf.fehler ??
          lauf.schritte.find((s) => s.stand === "fehler")?.text ??
          (nullKapitel
            ? t(`Es wurden keine Kapitel gebaut (0 von ${lauf.abschnitte!.geplant}).`, `No chapters were built (0 of ${lauf.abschnitte!.geplant}).`)
            : t("Die Vorbereitung ist fehlgeschlagen.", "Preparation failed."));
        const wiederholenText = /Theorie-Kacheln/i.test(fehlerText) ? t("Theorie erneut bauen", "Rebuild theory") : t("Neu versuchen", "Try again");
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
              title={`${titel} ${wo} – ${t("klicken zum Öffnen", "click to open")}`}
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
                      {/Budget|Obergrenze|Schlüssel|Verbindung|limit|key|connection/i.test(fehlerText) && (
                        <>
                          {" "}
                          <a className="verweis" href={hashFuer("verbindungen")} onClick={zu}>
                            {t("Zu den Verbindungen", "Go to Connections")}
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
                        title={teil ? t("Mit den fertigen Kapiteln starten", "Start with the completed chapters") : t("Vorbereitete Sitzung starten", "Start prepared session")}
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
                        {teil
                          ? t(
                              `Mit ${lauf.abschnitte!.bereitePunkte.length} von ${lauf.abschnitte!.geplant} starten`,
                              `Start with ${lauf.abschnitte!.bereitePunkte.length} of ${lauf.abschnitte!.geplant}`,
                            )
                          : t("Los", "Start")}
                      </button>
                      <div className="kopf-plan-fuss">
                        <button
                          type="button"
                          className="kopf-plan-ab"
                          title={t("Vorbereitung schließen und neu einrichten", "Close preparation and set up again")}
                          onClick={() => {
                            zu();
                            lektionFenster.vonVorn(lauf.key);
                          }}
                        >
                          {t("Neu starten", "Restart")}
                        </button>
                        <button
                          type="button"
                          className="kopf-plan-ab"
                          title={t("Vorbereitung abbrechen und schließen", "Cancel and close preparation")}
                          onClick={() => {
                            zu();
                            lektionFenster.schliesse(lauf.key);
                          }}
                        >
                          {t("Abbrechen", "Cancel")}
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
                          title={t("Fehlgeschlagenen Schritt erneut ausführen", "Retry failed step")}
                          onClick={() => {
                            zu();
                            if (!lektionFenster.nochmal(lauf.key)) zeigeFenster(lauf.key);
                          }}
                        >
                          {wiederholenText}
                        </button>
                        <button
                          type="button"
                          title={t("Mit einem anderen Modell erneut versuchen", "Try again with another model")}
                          onClick={() => {
                            zu();
                            if (!lektionFenster.anderesModell(lauf.key)) zeigeFenster(lauf.key);
                          }}
                        >
                          {t("Anderes Modell", "Other model")}
                        </button>
                        {hatSchrittFehler && lauf.was === "Übung" && (
                          <button
                            type="button"
                            title={t("Übung ohne Theorie-Kacheln starten", "Start exercise without theory tiles")}
                            onClick={() => {
                              zu();
                              onWaehle("tutor");
                              if (!lektionFenster.starte(lauf.key)) lektionFenster.setzeKlein(false, lauf.key);
                            }}
                          >
                            {t("Ohne Theorie starten", "Start without theory")}
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        className="kopf-plan-ab"
                        title={t("Vorbereitung abbrechen und schließen", "Cancel and close preparation")}
                        onClick={() => {
                          zu();
                          lektionFenster.schliesse(lauf.key);
                        }}
                      >
                        {t("Abbrechen", "Cancel")}
                      </button>
                    </>
                  )}
                  {hatWarnung && (
                    <div className="kopf-plan-aktionen">
                      <button
                        type="button"
                        title={t("Vorbereitung erneut starten", "Restart preparation")}
                        onClick={() => {
                          zu();
                          if (!lektionFenster.nochmal(lauf.key)) zeigeFenster(lauf.key);
                        }}
                      >
                        {t("Neu versuchen", "Try again")}
                      </button>
                      <button
                        type="button"
                        title={t("Mit einem anderen Modell erneut versuchen", "Try again with another model")}
                        onClick={() => {
                          zu();
                          if (!lektionFenster.anderesModell(lauf.key)) zeigeFenster(lauf.key);
                        }}
                      >
                        {t("Anderes Modell", "Other model")}
                      </button>
                    </div>
                  )}
                  {art === "wartet" && (
                    <button
                      type="button"
                      className="primaer kopf-plan-los"
                      title={t("Offene Rückfragen öffnen und beantworten", "Open and answer open questions")}
                      onClick={() => {
                        if (!messen.wartet(lauf.key)) return zeigeFenster(lauf.key);
                        zu();
                        messen.zeige(lauf.key);
                      }}
                    >
                      {t("Beantworten", "Answer")}
                    </button>
                  )}
                  {art !== "bereit" && art !== "fehler" && (
                    <button
                      type="button"
                      className="kopf-plan-ab"
                      title={t("Vorbereitung abbrechen und schließen", "Cancel and close preparation")}
                      onClick={() => {
                        zu();
                        lektionFenster.schliesse(lauf.key);
                      }}
                    >
                      {t("Abbrechen", "Cancel")}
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
const HALT_TEXT_EN = { laeuft: "Tutor preparing", fertig: "Next tile ready", fehler: "Preparation canceled" };

/**
 * A bigger preparation on the board (BG1): „läuft“ while the tutor works, he may leave meanwhile;
 * „fertig“ once it waits for „Start“. A click goes to the frame on the board.
 */
function Halten({ onWaehle }: { onWaehle: (id: AnsichtId) => void }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const haltText = sprache === "en" ? HALT_TEXT_EN : HALT_TEXT;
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
        <button type="button" className="kopf-knopf" title={h.fehler || t("Zur abgebrochenen Vorbereitung springen", "Jump to canceled preparation")} onClick={(e) => { halten.zeige(); onWaehle("tutor"); loseFokus(e); }}>
          <span role="status">{titel ? t(`${titel}: abgebrochen`, `${titel}: canceled`) : haltText.fehler}</span>
        </button>
        <button type="button" className="kopf-knopf" aria-label={t("Wegnehmen", "Dismiss")} title={t("Wegnehmen", "Dismiss")} onClick={() => halten.verwirf()}>
          ×
        </button>
      </span>
    );
  if (h.art === "fertig")
    return (
      <span className="kopf-lauf" data-art="bereit" role="group" data-testid="status-halten" title={t("Zum Rahmen auf dem Whiteboard", "Go to frame on the whiteboard")}>
        <button
          type="button"
          className="kopf-knopf"
          title={t("Zum Rahmen auf dem Whiteboard", "Go to frame on the whiteboard")}
          onClick={(e) => {
            halten.zeige();
            onWaehle("tutor");
            loseFokus(e);
          }}
        >
          <Haken />
          <span role="status">{haltText.fertig}</span>
        </button>
        <button type="button" className="kopf-knopf" aria-label={t("Wegnehmen", "Dismiss")} title={t("Wegnehmen", "Dismiss")} onClick={() => halten.verwirf()}>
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
        title={t("Der Tutor antwortet im Hintergrund, du kannst weiterreden", "The tutor is replying in the background, you can keep talking")}
      >
        <button
          type="button"
          className="kopf-knopf"
          title={t("Zum laufenden Tutor-Gespräch wechseln", "Switch to active tutor conversation")}
          onClick={(e) => {
            halten.zeige();
            onWaehle("tutor");
            loseFokus(e);
          }}
        >
          {h.art === "laeuft" ? <span className="dreht" aria-hidden="true" /> : null}
          <span role="status">{haltText[h.art]}</span>
        </button>
        <button
          type="button"
          className="kopf-knopf"
          aria-label={t("Vorbereitung abbrechen", "Cancel preparation")}
          title={t("Vorbereitung abbrechen", "Cancel preparation")}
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
      title={t("Du kannst weggehen, ich sage Bescheid", "You can leave, I'll let you know")}
      onClick={(e) => {
        halten.zeige();
        onWaehle("tutor");
        loseFokus(e);
      }}
    >
      {h.art === "laeuft" ? <span className="dreht" aria-hidden="true" /> : null}
      <span role="status">{haltText[h.art]}</span>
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
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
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

  const was = s.ablauf === "uebung" ? t("Übung", "Exercise") : t("Lektion", "Lesson");
  const planIdx = s.schritte.findIndex((p) => p.stand === "aktuell");
  const nichtBegonnen = planIdx < 0;
  // SL2: away from the board the tutor waits; a turn that ended meanwhile says so, a click leads back.
  const wo = w.wartet
    ? t("wartet auf dich", "waiting for you")
    : w.fertig
      ? t("Antwort fertig", "answer ready")
      : nichtBegonnen
        ? t("noch nicht begonnen", "not started yet")
        : t(`${planIdx + 1} von ${s.schritte.length}`, `${planIdx + 1} of ${s.schritte.length}`);
  const art = w.fertig && !w.wartet ? "bereit" : w.wartet || nichtBegonnen ? "wartet" : undefined;
  return (
    <span className="kopf-lauf" data-art={art} role="group" aria-label={`${was} ${wo}`} title={`${was} ${wo}`}>
      <button
        type="button"
        className="kopf-knopf kopf-offen"
        data-art={art}
        title={nichtBegonnen ? t(`${ziel.titel || was} starten`, `Start ${ziel.titel || was}`) : t(`${ziel.titel || was} öffnen`, `Open ${ziel.titel || was}`)}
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
        aria-label={t(`${was} abbrechen`, `Cancel ${was}`)}
        title={t(`${was} beenden`, `End ${was}`)}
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
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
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
    const kurz = z.phase === "startet" ? t("Startet …", "Starting …") : t("Speichert …", "Saving …");
    const voll = z.phase === "startet" ? t("Mikrofon startet …", "Starting microphone …") : t("Wird aufgeschrieben und gespeichert …", "Transcribing and saving …");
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
          <span className="kopf-aufnahme-wort">{istFehler ? t("Fehler", "Error") : t("Gespeichert", "Saved")}</span>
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
    <span className="kopf-lauf kopf-aufnahme" role="group" aria-label={t("Aufnahme", "Recording")} title={t("Sprach-Feedback-Aufnahme läuft", "Voice feedback recording in progress")} data-testid="status-aufnahme" {...ui}>
      <span className="sprach-feedback-punkt" aria-hidden="true" />
      <span role="status">
        <span className="kopf-aufnahme-lang">{t("Aufnahme läuft ", "Recording ")}</span>
        <span className="sprach-feedback-zeit">{mmss(z.seit === null ? 0 : (Date.now() - z.seit) / 1000)}</span>
      </span>
      <MikrofonPegel />
      <button type="button" className="kopf-aufnahme-stopp" title={t("Sprach-Feedback beenden und speichern", "Stop and save voice feedback")} onClick={() => void sprachFeedback.stoppe()}>
        {t("Stopp", "Stop")}
      </button>
      <button type="button" className="kopf-aufnahme-stopp kopf-aufnahme-marke" title={t("Zeitmarke in der Aufnahme setzen (Alt+K)", "Set timestamp marker in recording (Alt+K)")} onClick={() => sprachFeedback.marke()}>
        {t("Marke", "Marker")}{z.marken ? ` (${z.marken})` : ""} <kbd>Alt+K</kbd>
      </button>
    </span>
  );
}

/**
 * A lecture that records (VL3), seen from every page: its title, the clock without pauses, pause or
 * go on, stop. Without a recording, what a crash left behind, to be rescued with a click.
 */
function Vorlesung() {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const z = useSyncExternalStore(vorlesungAufnahme.abonniere, vorlesungAufnahme.zustand);
  useEffect(() => void vorlesungAufnahme.pruefe(), []);
  const s = z.stand;
  return (
    <>
      {s && (
        <span className="kopf-lauf kopf-aufnahme" role="group" aria-label={t("Vorlesungsaufnahme", "Lecture recording")} title={t("Vorlesungsaufnahme läuft", "Lecture recording in progress")} data-testid="status-vorlesung">
          {!s.pausiert && <span className="sprach-feedback-punkt" aria-hidden="true" />}
          <span role="status">
            {s.titel}
            {s.pausiert ? t(" Pause", " Paused") : ""} <span className="sprach-feedback-zeit">{uhr(s.sekunden)}</span>
          </span>
          {!s.pausiert && <MikrofonPegel />}
          <button type="button" className="kopf-aufnahme-stopp" title={s.pausiert ? t("Vorlesungsaufnahme fortsetzen", "Resume lecture recording") : t("Vorlesungsaufnahme pausieren", "Pause lecture recording")} onClick={() => void vorlesungAufnahme.pause(!s.pausiert)}>
            {s.pausiert ? t("Weiter", "Resume") : t("Pause", "Pause")}
          </button>
          <button type="button" className="kopf-aufnahme-stopp" title={t("Vorlesungsaufnahme beenden und speichern", "Stop and save lecture recording")} onClick={() => void vorlesungAufnahme.stopp()}>
            {t("Stopp", "Stop")}
          </button>
          <button type="button" className="kopf-aufnahme-stopp" title={t("Marker setzen, Notiz, Todo oder Idee", "Set marker, note, todo, or idea")} onClick={() => vorlesungAufnahme.zeige(true)}>
            {t("Marker", "Marker")}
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
            title={t("Die Aufnahme wurde nicht beendet. Retten behält alles bis zum Abbruch.", "The recording did not finish. Recovering keeps everything up to the interruption.")}
            onClick={(e) => {
              void vorlesungAufnahme.retten(a.id);
              loseFokus(e);
            }}
          >
            <span role="status">
              {t(`Aufnahme ${a.titel ?? "ohne Vorlesung"} retten`, `Recover recording ${a.titel ?? "without lecture"}`)}
            </span>
          </button>
        ))}
      {z.meldung && (
        <button type="button" className="kopf-lauf" data-art="wartet" title={t("Schließen", "Close")} onClick={() => vorlesungAufnahme.vergiss()}>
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
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const geld = (usd: number) => (sprache === "en" ? formatiereUsd(usd, "en") : dollar(usd));
  const z = useSyncExternalStore(vorlesungText.abonniere, vorlesungText.zustand);
  useEffect(() => void vorlesungText.pruefe(), []);
  const s = z.stand;
  if (z.frage) {
    const p = z.frage.preis;
    const ueber = p.ausgegeben_usd + p.usd > p.grenze_usd;
    return (
      <span className="kopf-lauf" role="group" aria-label={t("Mit Scribe schreiben", "Transcribe with Scribe")} data-testid="status-text-scribe">
        <span role="status">
          {ueber
            ? t(
                `Scribe kostet ${geld(p.usd)}, das Monatslimit (${geld(p.grenze_usd)}) reicht nicht.`,
                `Scribe costs ${geld(p.usd)}, which exceeds the monthly limit (${geld(p.grenze_usd)}).`,
              )
            : t(
                `Mit Scribe schreiben für ${geld(p.usd)}${p.fachwoerter > 0 ? ` (mit ${p.fachwoerter} Fachwörtern)` : ""}?`,
                `Transcribe with Scribe for ${geld(p.usd)}${p.fachwoerter > 0 ? ` (with ${p.fachwoerter} ${p.fachwoerter === 1 ? "term" : "terms"})` : ""}?`,
              )}
        </span>
        {!ueber && (
          <button type="button" className="kopf-aufnahme-stopp" title={t("Text mit Scribe neu erstellen", "Recreate transcript with Scribe")} onClick={() => void vorlesungText.start(z.frage!.id, "scribe")}>
            {t("Ja", "Yes")}
          </button>
        )}
        <button type="button" className="kopf-aufnahme-stopp" title={ueber ? t("Hinweis schließen", "Close notice") : t("Ohne Scribe fortfahren", "Continue without Scribe")} onClick={() => vorlesungText.verwirf()}>
          {ueber ? t("Schließen", "Close") : t("Nein", "No")}
        </button>
      </span>
    );
  }
  if (z.meldung) {
    return (
      <button type="button" className="kopf-lauf" data-art="wartet" title={t("Schließen", "Close")} onClick={() => vorlesungText.verwirf()}>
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
          ? t("Scribe schreibt den Text …", "Scribe is transcribing …")
          : t(`Text ${prozent(s.bis, s.dauer)} %`, `Transcript ${prozent(s.bis, s.dauer)}%`)
        : halb
          ? t(`Text angehalten bei ${prozent(s.bis, s.dauer)} %`, `Transcript paused at ${prozent(s.bis, s.dauer)}%`)
          : t("Text fertig", "Transcript ready");
    return (
      <span className="kopf-lauf" role="group" aria-label={t("Text der Vorlesung", "Lecture transcript")} data-testid="status-text" data-art={s.fertig && !halb && !s.fehler ? "bereit" : undefined}>
        {!s.fertig && <span className="dreht" aria-hidden="true" />}
        <span role="status">
          {s.titel}: {wo}
        </span>
        {!s.fertig && (
          <button type="button" className="kopf-aufnahme-stopp" title={t("Texterstellung abbrechen", "Cancel transcription")} onClick={() => void vorlesungText.abbrechen()}>
            {t("Abbrechen", "Cancel")}
          </button>
        )}
        {s.fertig && halb && s.weg === "lokal" && !s.fehler && (
          <button type="button" className="kopf-aufnahme-stopp" title={t("Texterstellung fortsetzen", "Resume transcription")} onClick={() => void vorlesungText.start(s.id, "lokal")}>
            {t("Weiter", "Resume")}
          </button>
        )}
        {s.fertig && !halb && !s.fehler && s.weg === "lokal" && (
          <button type="button" className="kopf-aufnahme-stopp" title={t("Vorlesungstext mit Scribe neu erstellen", "Recreate lecture transcript with Scribe")} onClick={() => void vorlesungText.fragScribe(s.id)}>
            {t("Mit Scribe neu schreiben", "Retranscribe with Scribe")}
          </button>
        )}
        {s.fertig && (
          <button type="button" className="kopf-aufnahme-stopp" title={t("Aus der Leiste nehmen", "Dismiss from bar")} onClick={() => void vorlesungText.schliessen()}>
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
          title={t("Der Text wird dort weitergeschrieben, wo er stehen geblieben ist.", "Transcription will resume where it left off.")}
          onClick={(e) => {
            void vorlesungText.start(o.id, "lokal");
            loseFokus(e);
          }}
        >
          <span role="status">
            {t(
              `${o.titel}: Text weiterschreiben (${prozent(o.bis, o.dauer)} %)`,
              `${o.titel}: Resume transcript (${prozent(o.bis, o.dauer)}%)`,
            )}
          </span>
        </button>
      ))}
    </>
  );
}

/** Live mode on (LI1): seen from every page, and a click ends it. */
function Live() {
  const [sprache] = useAppSprache();
  const an = useSyncExternalStore(liveModus.abonniere, () => liveModus.zustand().an);
  if (!an) return null;
  return (
    <button
      type="button"
      className="kopf-lauf kopf-live"
      title={uebersetze(sprache, "Live-Modus aktiv – klicken zum Beenden", "Live mode active – click to stop")}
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
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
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
  const statusText = alleFertig ? t("ist bereit", "ready") : t("wird vorbereitet", "preparing");

  return (
    <span className="kopf-marke-platz" data-testid="status-tutor-fund" data-stand={alleFertig ? "fertig" : "laeuft"} data-gefunden={String(fertigBis)}>
      <button
        ref={knopfRef}
        type="button"
        className="kopf-marke"
        data-art={alleFertig ? "bereit" : "laeuft"}
        aria-label={`${name} ${statusText}`}
        title={`${name} ${statusText} – ${t("klicken für Details", "click for details")}`}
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
            <p className="gedaempft">{statusText}</p>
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
                      <b>{p.kurz}:</b> {stand === "offen" ? t("wartet …", "waiting …") : p.detail}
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
              <button type="button" className="kopf-plan-ab" title={t("Fortschrittsanzeige erneut abspielen", "Replay progress indicator")} onClick={() => setRunde((x) => x + 1)}>
                {t("Nochmal abspielen", "Replay")}
              </button>
              <button type="button" className="kopf-plan-ab" title={t("Vorbereitung abbrechen und schließen", "Cancel and close preparation")} onClick={() => tutorFund.leere()}>
                {t("Abbrechen", "Cancel")}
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
