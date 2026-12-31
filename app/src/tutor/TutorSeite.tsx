import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { tauriBrettApi, whiteboardsListe, type BrettApi } from "../brett/api";
import { arbeitsort } from "../arbeitsort/arbeitsort";
import { leereBrett } from "../brett/leeren";
import { BrettAbspielen } from "../brett/BrettAbspielen";
import { BrettFenster } from "../brett/BrettFenster";
import { BrettFlaeche } from "../brett/BrettFlaeche";
import { chat } from "../brett/chat";
import { lektionFenster, usePlanStand } from "../brett/lektion";
import { pdfLeiste } from "../brett/pdf-leiste";
import { planOrt } from "../brett/planOrt";
import { PunkteUebersicht } from "../brett/PunkteLeiste";
import { tutorBrett } from "../brett/seite";
import { datum, WhiteboardKopf, zuletzt } from "../brett/Uebersicht";
import { vorschau } from "../brett/vorschau";
import { werkzeug, type Werkzeug } from "../brett/werkzeug";
import { meldeSeite } from "../buehne/zustand";
import { Steckplatz } from "../design/steckplatz";
import { SymbolBild, type SymbolName } from "../design/SymbolBild";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { istTextfeld } from "../layout/tastatur";
import type { BrettStand } from "../../../typen/BrettStand";
import type { Whiteboard } from "../../../typen/Whiteboard";
import { findeOffenenTutorVorschlag, oeffneGespeichertesBrett } from "./einstieg";
import { freiSteuerung } from "./frei/steuerung";
import { PdfLeiste } from "./PdfLeiste";
import { KachelPopup } from "../brett/kacheln/KachelPopup";
import { PlanUpdateHinweis } from "../plan-wizard/PlanUpdateHinweis";
import "./tutor-seite.css";

/** Before the tutor sent a board: an empty plane, nothing is saved yet. */
const LEER: BrettStand = { id: "", titel: "Whiteboard", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };

/** His tools in the order of the design; the hint says what the pointer does with it. */
const WERKZEUGE: { w: Werkzeug; name: string; nameEn: string; symbol: SymbolName; tipp?: string; tippEn?: string }[] = [
  { w: "schieben", name: "Auswählen und schieben", nameEn: "Select and move", symbol: "zeiger" },
  { w: "zeigen", name: "Zeigen", nameEn: "Point", symbol: "zeigen", tipp: "etwas einkreisen, dann den Tutor fragen", tippEn: "circle something, then ask the tutor" },
  { w: "stift", name: "Stift", nameEn: "Pen", symbol: "stift" },
  { w: "text", name: "Text", nameEn: "Text", symbol: "text", tipp: "auf die Fläche klicken und schreiben", tippEn: "click on the board and type" },
  { w: "formel", name: "Formel (LaTeX)", nameEn: "Formula (LaTeX)", symbol: "formel", tipp: "auf die Fläche klicken und LaTeX tippen", tippEn: "click on the board and type LaTeX" },
  { w: "verbinden", name: "Verbinden", nameEn: "Connect", symbol: "verbinden", tipp: "von einer Kachel zur anderen ziehen", tippEn: "drag from one tile to another" },
  { w: "radierer", name: "Radierer", nameEn: "Eraser", symbol: "radierer", tipp: "nimmt weg, was du selbst gelegt hast", tippEn: "removes what you placed yourself" },
];

/**
 * The page "Tutor" (0.6, entwuerfe/v0.6/seite): the whiteboard fills it, the toolbar on the left
 * and Hans' bar at the bottom (`HansLeiste`, placed by the shell) float over it. The toolbar only
 * says which tool is taken (`werkzeug`); the board does the work (A4). Only the PDF is pinned: a
 * sidebar the board makes room for (A8, `PdfLeiste`).
 */
export function TutorSeite({ api = tauriBrettApi }: { api?: BrettApi }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const brett = useSyncExternalStore(tutorBrett.abonniere, tutorBrett.zustand);
  useEffect(() => {
    meldeSeite(brett);
    return () => meldeSeite(null);
  }, [brett]);
  // Back from another view (0.8.11, B6): his stop stays, unless he asked something since.
  useEffect(() => {
    if (freiSteuerung.gestoppt === freiSteuerung.runde()) chat.setze({ angehalten: true });
  }, []);
  // The toolbar is only here: a board elsewhere must not stay in a tool he cannot put down there.
  useEffect(() => () => werkzeug.setze("schieben"), []);
  // Esc puts the tool down, back to the pointer (F30), unless a field takes the key (a draft, the chat).
  useEffect(() => {
    const taste = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && !istTextfeld(e.target) && werkzeug.setze("schieben");
    window.addEventListener("keydown", taste);
    return () => window.removeEventListener("keydown", taste);
  }, []);
  const wahl = useSyncExternalStore(werkzeug.abonniere, werkzeug.wahl);
  const tiefe = useSyncExternalStore(werkzeug.abonniere, () => (brett ? werkzeug.tiefe(brett.brett) : 0));
  const [fehler, setFehler] = useState<string | null>(null);
  // Start with calm Tutor start card + suggestion instead of an empty dotted whiteboard;
  // clicking "Whiteboard öffnen" (or opening any board) reveals the full interactive board immediately.
  const [whiteboardManuellOffen, setWhiteboardManuellOffen] = useState(false);
  const [uebersichtOeffnen, setUebersichtOeffnen] = useState(false);
  const verbraucheUebersichtOeffnen = useCallback(() => setUebersichtOeffnen(false), []);
  // After emptying: how long he can still take it back (WB1), for a few seconds.
  const [leerHinweis, setLeerHinweis] = useState(false);
  useEffect(() => {
    if (!leerHinweis) return;
    const t = setTimeout(() => setLeerHinweis(false), 6000);
    return () => clearTimeout(t);
  }, [leerHinweis]);
  const [cortex, setCortex] = useState<string | null>(null);
  useEffect(() => {
    if (!brett?.brett) return;
    const alt = arbeitsort.lese();
    const lektionPasst = alt?.lektion?.id === brett.brett;
    if (alt?.whiteboard?.id === brett.brett && (!alt?.lektion || lektionPasst)) return;
    arbeitsort.aktualisiere({
      whiteboard: { id: brett.brett, x: 0, y: 0, k: 1 },
      ...(lektionPasst ? {} : { lektion: null }),
    });
  }, [brett?.brett]);
  useEffect(() => {
    if (brett) return;
    const gemerkt = arbeitsort.sollWiederherstellen("tutor") ? arbeitsort.lese() : null;
    if (!gemerkt) return;
    const warStartRestore = arbeitsort.istStartWiederherstellung("tutor");
    const gesuchteId = gemerkt.lektion?.id ?? gemerkt.whiteboard?.id ?? null;
    if (!gesuchteId) {
      arbeitsort.markiereWiederhergestellt("tutor");
      return;
    }
    let aktiv = true;
    whiteboardsListe()
      .then((liste) => {
        if (!aktiv) return;
        arbeitsort.markiereWiederhergestellt("tutor");
        const gefunden = liste.find((w) => w.id === gesuchteId);
        if (gefunden) {
          // The step he was at stands in the board's log.
          void oeffneGespeichertesBrett(gefunden);
          return;
        }
        arbeitsort.verwerfeWhiteboard();
        arbeitsort.verwerfeLektion();
        if (warStartRestore) arbeitsort.rueckfallAufHeute();
      })
      .catch(() => {});
    return () => {
      aktiv = false;
    };
  }, [brett]);
  useEffect(() => {
    setCortex((alt) => (alt === null ? alt : null));
    if (!brett) return;
    let aus = false;
    whiteboardsListe()
      .then((l) => {
        if (!aus) setCortex(l.find((w) => w.id === brett.brett)?.cortex || null);
      })
      .catch(() => {});
    return () => {
      aus = true;
    };
  }, [brett?.brett]);
  // A block for a new whiteboard plays from its preview while the tutor still writes it (0.8, N3).
  const vs = useSyncExternalStore(vorschau.abonniere, vorschau.zustand);
  const laeuft = useSyncExternalStore(freiSteuerung.abonniere, () => freiSteuerung.laeuft());
  const neues = vs?.stand.id === "" && laeuft ? vs : null;
  // The board open when that preview came. Is it still the one when the round ends, the new
  // whiteboard never came (block refused): the preview goes, or the old board would play it.
  const vorher = useRef<string | null | undefined>(undefined);
  if (vs?.stand.id !== "") vorher.current = undefined;
  else if (vorher.current === undefined) vorher.current = brett?.brett ?? null;
  useEffect(() => {
    if (!laeuft && vs?.stand.id === "" && vorher.current === (brett?.brett ?? null)) vorschau.setze(null);
  }, [laeuft, vs, brett]);
  const pdf = useSyncExternalStore(pdfLeiste.abonniere, pdfLeiste.zustand);
  // A lesson or exercise has its overview at the very top; free mode has its dots in the tutor window (0.7, A5).
  const plan = usePlanStand(brett?.brett ?? null);
  const uebersicht = plan && plan.ablauf !== "frei" ? plan : null;
  // Entering a lesson or its next step must not keep an open PDF over the board (LV2023, #2202).
  const ort = useSyncExternalStore(planOrt.abonniere, planOrt.stand, planOrt.stand);
  const lektionsSchritt = ort?.modus === "lektion" ? `${ort.brettId}:${ort.schritt}` : null;
  useEffect(() => {
    if (lektionsSchritt && pdfLeiste.zustand().offen) pdfLeiste.schliesse();
  }, [lektionsSchritt]);
  const zeigeStartKarte = !neues && !brett && !whiteboardManuellOffen && !pdf.offen;
  return (
    <section className={`tutor-whiteboard pdf-${pdf.rand}${pdf.offen ? " pdf-offen" : ""}${uebersicht ? " mit-plan" : ""}`} aria-label="Whiteboard">
      {neues ? <BrettAbspielen stand={neues.stand} /> : brett ? <BrettFenster key={brett.brett} id={brett.brett} api={api} /> : <BrettFlaeche stand={LEER} />}
      {zeigeStartKarte && (
        <TutorStartKarte
          onOeffneWhiteboard={() => {
            setWhiteboardManuellOffen(true);
            setUebersichtOeffnen(true);
          }}
        />
      )}
      <WhiteboardKopf
        api={api}
        uebersichtOeffnen={uebersichtOeffnen}
        onUebersichtOeffnenVerbraucht={verbraucheUebersichtOeffnen}
        plan={uebersicht ? <PunkteUebersicht stand={uebersicht} titel={brett?.titel} cortex={cortex} brett={brett?.brett ?? null} imKopf /> : null}
        mitte={
      <div className="wb-werkzeuge" role="toolbar" aria-label={t("Werkzeuge", "Tools")} aria-orientation="horizontal">
        {WERKZEUGE.map(({ w, name, nameEn, symbol, tipp, tippEn }) => {
          const wName = sprache === "en" ? nameEn : name;
          const wTipp = sprache === "en" ? tippEn : tipp;
          return (
            <button
              key={w}
              type="button"
              className="mit-symbol"
              // Before there is a whiteboard there is nothing to write on: only the view moves.
              aria-pressed={w === (brett ? wahl : "schieben")}
              disabled={!brett && w !== "schieben"}
              aria-label={wName}
              title={brett || w === "schieben" ? (wTipp ? `${wName}: ${wTipp}` : wName) : t(`${wName}: erst, wenn ein Whiteboard offen ist`, `${wName}: available once a whiteboard is open`)}
              // Taken again, a tool is put down (feedback 1. 12., B5: „Stift abwählen“ kept drawing).
              onClick={() => werkzeug.setze(w === wahl ? "schieben" : w)}
            >
              <SymbolBild name={symbol} />
            </button>
          );
        })}
        <button
          type="button"
          className="mit-symbol"
          disabled={!brett || tiefe === 0}
          aria-label={t("Rückgängig", "Undo")}
          title={t("Rückgängig (Strg+Z)", "Undo (Ctrl+Z)")}
          onClick={() => {
            setFehler(null);
            if (brett) werkzeug.zurueck(brett.brett, (e) => api.anhaengen(brett.brett, e)).catch((f) => setFehler(String(f)));
          }}
        >
          <SymbolBild name="zurueck" />
        </button>
        <button
          type="button"
          className="mit-symbol"
          disabled={!brett}
          aria-label={t("Whiteboard leeren", "Clear whiteboard")}
          title={t("Whiteboard leeren (danach mit Rückgängig zurückholen)", "Clear whiteboard (undo to restore)")}
          onClick={() => {
            setFehler(null);
            if (brett) leereBrett(api, brett.brett, () => setLeerHinweis(true)).catch((f) => setFehler(String(f)));
          }}
        >
          <SymbolBild name="papierkorb" />
        </button>
      </div>
        }
      />
      {leerHinweis && !fehler && (
        <p className="brett-hinweis" role="status">
          {t("Whiteboard geleert. Rückgängig mit Strg+Z, solange die App offen ist.", "Whiteboard cleared. Undo with Ctrl+Z while the app is open.")}
        </p>
      )}
      {fehler && (
        <p className="brett-hinweis fehler" role="alert">
          {fehler}
        </p>
      )}
      <PdfLeiste brett={brett?.brett ?? null} />
      <div className="wb-rand" data-testid="wb-rand">
        <Steckplatz platz="rand" brett={brett?.brett ?? null} />
      </div>
      <KachelPopup brett={brett?.brett ?? null} />
    </section>
  );
}

function TutorStartKarte({ onOeffneWhiteboard }: { onOeffneWhiteboard: () => void }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [zuletztBretter, setZuletztBretter] = useState<Whiteboard[]>([]);
  const [vorschlag, setVorschlag] = useState<{
    id: string;
    titel: string;
    cortex: string | null;
    ablauf: "lektion" | "uebung";
  } | null>(null);

  useEffect(() => {
    let aktiv = true;
    whiteboardsListe()
      .then((liste) => {
        if (!aktiv) return;
        const sortiert = [...liste].sort((a, b) => b.zuletzt.localeCompare(a.zuletzt));
        setZuletztBretter(zuletzt(sortiert));
        return findeOffenenTutorVorschlag(sortiert);
      })
      .then((v) => {
        if (aktiv && v !== undefined) setVorschlag(v);
      })
      .catch(() => {
        if (aktiv) {
          setZuletztBretter([]);
          setVorschlag(null);
        }
      });
    return () => {
      aktiv = false;
    };
  }, []);

  return (
    <div className="tutor-start-mitte" data-testid="tutor-start-karte">
      <div className="tutor-start-karte">
        <span className="tutor-start-eyebrow">{t("Vorschlag für jetzt", "Suggested for now")}</span>
        <div className="tutor-start-titelzeile">
          <h2>
            {vorschlag
              ? vorschlag.cortex
                ? `${vorschlag.cortex} · ${vorschlag.titel}`
                : vorschlag.titel
              : t("Neue Lektion oder Übung starten", "Start a new lesson or exercise")}
          </h2>
          <button
            type="button"
            className="tutor-start-btn primaer"
            title={
              vorschlag
                ? t("Offene Sitzung im Tutor fortsetzen", "Continue open session in tutor")
                : t("Neue Lektion oder Übung erstellen", "Create new lesson or exercise")
            }
            onClick={() => {
              if (vorschlag) void oeffneGespeichertesBrett(vorschlag);
              else lektionFenster.oeffne({});
            }}
          >
            {t("Diesen Punkt starten →", "Start this item →")}
          </button>
        </div>
        <p className="tutor-start-text">
          {vorschlag
            ? t(
                `Setze deine offene ${vorschlag.ablauf === "uebung" ? "Übung" : "Lektion"} direkt im Tutor fort oder starte etwas Neues.`,
                `Continue your open ${vorschlag.ablauf === "uebung" ? "exercise" : "lesson"} right in the tutor or start something new.`,
              )
            : t(
                "Erstelle eine strukturierte Lektion oder Übung aus deinen Dateien, frag deinen Tutor rechts oder öffne das Whiteboard-Menü.",
                "Create a structured lesson or exercise from your files, ask your tutor on the right, or open the whiteboard menu.",
              )}
        </p>
        <div className="tutor-start-aktionen">
          <button
            type="button"
            className="tutor-start-btn"
            title={t("Interaktives Whiteboard anzeigen", "Show interactive whiteboard")}
            onClick={onOeffneWhiteboard}
          >
            {t("Whiteboard öffnen", "Open whiteboard")}
          </button>
          <button
            type="button"
            className="tutor-start-btn"
            title={t("Neue Lektion aus deinen Dateien erstellen", "Create a new lesson from your files")}
            onClick={() => lektionFenster.oeffne({})}
          >
            {t("Lektion erstellen", "Create lesson")}
          </button>
          <button
            type="button"
            className="tutor-start-btn"
            title={t("Neue Übung mit Theorie-Kacheln erstellen", "Create a new exercise with theory tiles")}
            onClick={() => lektionFenster.oeffne({ uebung: true, theorie: true })}
          >
            {t("Übung + Theorie", "Exercise + theory")}
          </button>
          <button
            type="button"
            className="tutor-start-btn"
            title={t("Probeprüfung schriftlich oder mündlich starten", "Start a written or oral mock exam")}
            aria-label={t("Probeprüfung starten", "Start mock exam")}
            onClick={() => window.dispatchEvent(new CustomEvent("brainfog:probepruefung-starten", { detail: {} }))}
          >
            {t("Probeprüfung", "Mock exam")}
          </button>
        </div>
        <PlanUpdateHinweis />
        {zuletztBretter.length > 0 && (
          <section
            className="wb-zuletzt tutor-start-zuletzt"
            data-testid="tutor-start-zuletzt"
            aria-label={t("Zuletzt verwendete Whiteboards", "Recently used whiteboards")}
          >
            <h3>{t("Zuletzt verwendete Whiteboards", "Recently used whiteboards")}</h3>
            <div className="wb-zuletzt-liste">
              {zuletztBretter.map((w) => (
                <button
                  key={w.id}
                  type="button"
                  className="wb-zuletzt-eintrag"
                  title={w.cortex ? `${w.cortex} / ${w.titel}` : w.titel}
                  onClick={() => void oeffneGespeichertesBrett({ id: w.id, titel: w.titel, cortex: w.cortex || null })}
                >
                  <span className="wb-kachel-titel">{w.titel}</span>
                  <span className="wb-kachel-datum">{[w.cortex, datum(w.zuletzt)].filter(Boolean).join(" · ")}</span>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

