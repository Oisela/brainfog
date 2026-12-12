import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { tauriBrettApi, whiteboardsListe, type BrettApi } from "../brett/api";
import { leereBrett } from "../brett/leeren";
import { BrettAbspielen } from "../brett/BrettAbspielen";
import { BrettFenster } from "../brett/BrettFenster";
import { BrettFlaeche } from "../brett/BrettFlaeche";
import { chat } from "../brett/chat";
import { lektionFenster, usePlanStand } from "../brett/lektion";
import { pdfLeiste } from "../brett/pdf-leiste";
import { PunkteUebersicht } from "../brett/PunkteLeiste";
import { tutorBrett } from "../brett/seite";
import { WhiteboardKopf } from "../brett/Uebersicht";
import { vorschau } from "../brett/vorschau";
import { werkzeug, type Werkzeug } from "../brett/werkzeug";
import { meldeSeite } from "../buehne/zustand";
import { Steckplatz } from "../design/steckplatz";
import { SymbolBild, type SymbolName } from "../design/SymbolBild";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { istTextfeld } from "../layout/tastatur";
import type { BrettStand } from "../../../typen/BrettStand";
import { freiSteuerung } from "./frei/steuerung";
import { PdfLeiste } from "./PdfLeiste";
import { StrukturArbeitsflaeche } from "./StrukturArbeitsflaeche";
import { strukturBus } from "./strukturBus";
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
  // After emptying: how long he can still take it back (WB1), for a few seconds.
  const [leerHinweis, setLeerHinweis] = useState(false);
  useEffect(() => {
    if (!leerHinweis) return;
    const t = setTimeout(() => setLeerHinweis(false), 6000);
    return () => clearTimeout(t);
  }, [leerHinweis]);
  const [cortex, setCortex] = useState<string | null>(null);
  useEffect(() => {
    setCortex(null);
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
  const struktur = useSyncExternalStore(strukturBus.abonniere, strukturBus.stand, strukturBus.stand);
  // A lesson or exercise has its overview at the very top; free mode has its dots in the tutor window (0.7, A5).
  const plan = usePlanStand(brett?.brett ?? null);
  const uebersicht = plan && plan.ablauf !== "frei" ? plan : null;
  if (struktur.modus !== null) {
    return (
      <section className="tutor-whiteboard" aria-label={t("Strukturierter Tutor", "Structured tutor")}>
        <StrukturArbeitsflaeche stand={struktur} />
      </section>
    );
  }
  const zeigeStartKarte = !neues && !brett && !whiteboardManuellOffen && !pdf.offen;
  return (
    <section className={`tutor-whiteboard pdf-${pdf.rand}${pdf.offen ? " pdf-offen" : ""}${uebersicht ? " mit-plan" : ""}`} aria-label="Whiteboard">
      {uebersicht && <PunkteUebersicht stand={uebersicht} titel={brett?.titel} cortex={cortex} brett={brett?.brett ?? null} />}
      {neues ? <BrettAbspielen stand={neues.stand} /> : brett ? <BrettFenster key={brett.brett} id={brett.brett} api={api} /> : <BrettFlaeche stand={LEER} />}
      {zeigeStartKarte && (
        <div className="tutor-start-mitte" data-testid="tutor-start-karte">
          <div className="tutor-start-karte">
            <span className="tutor-start-eyebrow">{t("Vorschlag für jetzt", "Suggested for now")}</span>
            <div className="tutor-start-titelzeile">
              <h2>{t("Optik · Brewster-Winkel & Polarisation", "Optics · Brewster angle & polarization")}</h2>
              <button
                type="button"
                className="tutor-start-btn primaer"
                onClick={() => strukturBus.oeffne("lektion", { kapitelIdx: 0 })}
              >
                {t("Diesen Punkt starten →", "Start this item →")}
              </button>
            </div>
            <p className="tutor-start-text">
              {t(
                "Starte direkt in die strukturierte Lektion, frag deinen Tutor rechts oder öffne das Whiteboard-Menü.",
                "Jump straight into the structured lesson, ask your tutor on the right, or open the whiteboard menu.",
              )}
            </p>
            <div className="tutor-start-aktionen">
              <button
                type="button"
                className="tutor-start-btn"
                onClick={() => {
                  setWhiteboardManuellOffen(true);
                  window.setTimeout(() => {
                    document.querySelector<HTMLButtonElement>('button[aria-label="Neu oder öffnen"]')?.click();
                  }, 30);
                }}
              >
                {t("Whiteboard öffnen", "Open whiteboard")}
              </button>
              <button
                type="button"
                className="tutor-start-btn"
                onClick={() => lektionFenster.oeffne({})}
              >
                {t("Lektion erstellen", "Create lesson")}
              </button>
              <button
                type="button"
                className="tutor-start-btn"
                onClick={() => strukturBus.oeffne("uebung", { aufgabeIdx: 0 })}
              >
                {t("Übung + Theorie", "Exercise + theory")}
              </button>
            </div>
          </div>
        </div>
      )}
      <WhiteboardKopf
        api={api}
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
    </section>
  );
}
