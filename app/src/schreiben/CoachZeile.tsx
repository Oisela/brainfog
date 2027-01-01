import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { SymbolBild } from "../design/SymbolBild";
import { pl, uebersetze, useAppSprache } from "../einstellungen/appSprache";
import type { KiStand, SchreibMarken, SchreibZaehlung } from "./api";
import { KLASSE, sprungTaste } from "./reparatur";
import type { UeberStand } from "./coach";
import {
  abonniereCoachEinstellung,
  coachQualitaet,
  coachQualitaetenFuer,
  coachStufenFuer,
  gesetzteCoachQualitaet,
  markenText,
  merkeCoachQualitaet,
  merkeStartStufe,
  mitSaetzen,
  startStufe,
  stufenFuer,
  woerterText,
  type CoachQualitaet,
  type Stufe,
} from "./stufe";

interface Props {
  stufe: Stufe;
  onStufe: (s: Stufe) => void;
  zaehlung: SchreibZaehlung | null;
  marken: SchreibMarken | null;
  /** The last round of AI work; `null` before the first. */
  ki?: KiStand | null;
  /** The margin that is open (A5); the buttons open and close it. */
  rand?: Rand;
  onRand?: (r: Exclude<Rand, null>) => void;
  /** What the assignment asks for, e.g. "300 bis 800 Wörter"; `null` without limits. */
  verlangt?: string | null;
  /** How many words wait in „Üben“; `null` while the list is not known. */
  uebenAnzahl?: number | null;
  /** „Überdenken“: the button and what is left to answer. */
  ueber?: UeberStand | null;
  onUeberdenken?: () => void;
  /** The misspelling selected for repair: the line offers „Das Wort stimmt“. */
  wort?: string | null;
  wortFehler?: string | null;
  onWortStimmt?: () => void;
  /** Click on the marks counter jumps to a mark like the jump key (#1729). */
  onSpringe?: () => void;
  /** The microphone (DK1): next to the text it dictates into, so the hand stays near the page. */
  diktat?: ReactNode;
  /** Read-only tile/board: hides editing actions („Schnell“, „Korrigieren“, jump button). */
  nurLesen?: boolean;
}

/** What stands at the margin of the page: the assignment (list or form) or the words to practise. */
export type Rand = "auftrag" | "anlegen" | "ueben" | null;

const MENUE_RAND = 8;
const MENUE_LUECKE = 4;

/** Viewport-clamped fixed position for the portaled coach settings popover (#3020). */
export function berechneMenuePosition(
  anker: Pick<DOMRect, "top" | "bottom" | "left" | "right">,
  menue: { width: number; height: number },
  viewport: { width: number; height: number },
  lage: "oben" | "unten" | "auto",
  ausrichtung: "links" | "rechts",
): { left: number; top: number; maxHeight: number; seite: "oben" | "unten" } {
  const maxHeight = Math.max(120, viewport.height - 2 * MENUE_RAND);
  const breite = Math.min(menue.width, Math.max(0, viewport.width - 2 * MENUE_RAND));
  const hoehe = Math.min(menue.height, maxHeight);
  const rawLeft = ausrichtung === "rechts" ? anker.right - breite : anker.left;
  const left = Math.min(Math.max(MENUE_RAND, rawLeft), Math.max(MENUE_RAND, viewport.width - breite - MENUE_RAND));

  const platzOben = anker.top - MENUE_RAND - MENUE_LUECKE;
  const platzUnten = viewport.height - anker.bottom - MENUE_RAND - MENUE_LUECKE;
  let seite: "oben" | "unten";
  if (lage === "oben") {
    seite = platzOben >= hoehe || platzOben >= platzUnten ? "oben" : "unten";
  } else if (lage === "unten") {
    seite = platzUnten >= hoehe || platzUnten >= platzOben ? "unten" : "oben";
  } else {
    const bevorzugtOben = anker.bottom > viewport.height * 0.55;
    if (bevorzugtOben) {
      seite = platzOben >= hoehe || platzOben >= platzUnten ? "oben" : "unten";
    } else {
      seite = platzUnten >= hoehe || platzUnten >= platzOben ? "unten" : "oben";
    }
  }
  const rawTop = seite === "oben" ? anker.top - MENUE_LUECKE - hoehe : anker.bottom + MENUE_LUECKE;
  const top = Math.min(Math.max(MENUE_RAND, rawTop), Math.max(MENUE_RAND, viewport.height - hoehe - MENUE_RAND));
  return { left, top, maxHeight, seite };
}

/**
 * Reusable coach settings popover (#3020): rendered via portal outside clipping containers
 * (board tiles, tutor header) and positioned relative to its trigger button.
 */
export function CoachEinstellungsMenue({
  ankerRef,
  lage = "auto",
  ausrichtung = "links",
  onSchliessen,
  brettCoach,
  stufe,
  onStufe,
  nurLesen = false,
}: {
  ankerRef?: RefObject<HTMLElement | null>;
  lage?: "oben" | "unten" | "auto";
  ausrichtung?: "links" | "rechts";
  onSchliessen: () => void;
  brettCoach?: { an: boolean; onWechsel: (an: boolean) => void };
  stufe?: Stufe;
  onStufe?: (s: Stufe) => void;
  nurLesen?: boolean;
}) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const [qualitaet, setQualitaet] = useState<CoachQualitaet>(coachQualitaet);
  const [gesetzt, setGesetzt] = useState<CoachQualitaet | undefined>(gesetzteCoachQualitaet);
  const [standard, setStandard] = useState<Stufe>(startStufe);
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight: number; seite: "oben" | "unten" }>({
    left: MENUE_RAND,
    top: MENUE_RAND,
    maxHeight: 480,
    seite: lage === "unten" ? "unten" : "oben",
  });
  const menueRef = useRef<HTMLDivElement>(null);

  const aktualisierePosition = useCallback(() => {
    const anker = ankerRef?.current;
    const menue = menueRef.current;
    if (!anker || !menue || typeof window === "undefined") return;
    const ar = anker.getBoundingClientRect();
    const mr = menue.getBoundingClientRect();
    setPos(
      berechneMenuePosition(
        ar,
        { width: mr.width || 300, height: mr.height || 260 },
        { width: window.innerWidth, height: window.innerHeight },
        lage,
        ausrichtung,
      ),
    );
  }, [ankerRef, lage, ausrichtung]);

  useLayoutEffect(() => {
    aktualisierePosition();
  }, [aktualisierePosition, qualitaet, standard, brettCoach?.an, stufe, gesetzt]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const beiScroll = (e: Event) => {
      if (menueRef.current?.contains(e.target as Node)) return;
      aktualisierePosition();
    };
    window.addEventListener("resize", aktualisierePosition);
    window.addEventListener("scroll", beiScroll, true);
    return () => {
      window.removeEventListener("resize", aktualisierePosition);
      window.removeEventListener("scroll", beiScroll, true);
    };
  }, [aktualisierePosition]);

  useEffect(() => {
    const sync = () => {
      setQualitaet(coachQualitaet());
      setGesetzt(gesetzteCoachQualitaet());
      setStandard(startStufe());
    };
    return abonniereCoachEinstellung(sync);
  }, []);

  useEffect(() => {
    menueRef.current?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const daneben = (e: PointerEvent) => {
      const ziel = e.target as Element | null;
      if (menueRef.current?.contains(ziel) || ziel?.closest("[data-coach-menue-ausloeser]")) return;
      onSchliessen();
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      onSchliessen();
      ankerRef?.current?.focus();
    };
    document.addEventListener("pointerdown", daneben, true);
    document.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("pointerdown", daneben, true);
      document.removeEventListener("keydown", esc, true);
    };
  }, [onSchliessen, ankerRef]);

  const qualitaeten = coachQualitaetenFuer(sprache);
  const basisHilfe = qualitaeten.find((q) => q.id === qualitaet)?.hilfe ?? "";
  const aktiveHilfe =
    qualitaet === "sanft" && !gesetzt
      ? `${basisHilfe} ${tr("Ohne eigene Wahl nutzt „Überdenken“ „Ausgewogen“.", 'Without an explicit choice, "Reconsider" uses "Balanced".')}`
      : basisHilfe;
  const stufen = nurLesen ? stufenFuer(sprache) : coachStufenFuer(sprache);
  const standardStufen = stufenFuer(sprache);

  const inhalt = (
    <div
      ref={menueRef}
      className={`menue coach-einstellungen-menue coach-menue-${pos.seite}`}
      style={{ left: `${pos.left}px`, top: `${pos.top}px`, maxHeight: `${pos.maxHeight}px` }}
      role="dialog"
      aria-label={tr("Schreib-Coach-Einstellungen", "Writing coach settings")}
      data-testid="coach-einstellungen-menue"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      {brettCoach && (
        <div className="coach-menue-gruppe">
          <span className="coach-menue-label">{tr("Auf diesem Brett", "On this board")}</span>
          <span className="auswahl" role="group" aria-label={tr("Schreib-Coach auf diesem Brett", "Writing coach on this board")}>
            <button
              type="button"
              aria-pressed={!brettCoach.an}
              data-testid="coach-menue-brett-aus"
              onClick={() => brettCoach.onWechsel(false)}
            >
              {tr("Aus", "Off")}
            </button>
            <button
              type="button"
              aria-pressed={brettCoach.an}
              data-testid="coach-menue-brett-an"
              onClick={() => brettCoach.onWechsel(true)}
            >
              {tr("An", "On")}
            </button>
          </span>
        </div>
      )}
      {stufe && onStufe && (
        <div className="coach-menue-gruppe">
          <span className="coach-menue-label">{tr("Stufe", "Level")}</span>
          <span className="auswahl" role="group" aria-label={tr("Coach-Stufe im Menü", "Coach level in menu")}>
            {stufen.map((s) => (
              <button key={s.id} type="button" aria-pressed={stufe === s.id} onClick={() => onStufe(s.id)}>
                {s.titel}
              </button>
            ))}
          </span>
        </div>
      )}
      <div className="coach-menue-gruppe">
        <span className="coach-menue-label">{tr("Gründlichkeit", "Thoroughness")}</span>
        <span className="auswahl" role="group" aria-label={tr("Gründlichkeit", "Thoroughness")}>
          {qualitaeten.map((q) => (
            <button
              key={q.id}
              type="button"
              aria-pressed={qualitaet === q.id}
              data-testid={`coach-qualitaet-${q.id}`}
              onClick={() => {
                merkeCoachQualitaet(q.id);
                setQualitaet(q.id);
                setGesetzt(q.id);
              }}
            >
              {q.titel}
            </button>
          ))}
        </span>
        <span className="coach-menue-hilfe klein gedaempft" data-testid="coach-qualitaet-hilfe">
          {aktiveHilfe}
        </span>
      </div>
      <div className="coach-menue-gruppe">
        <span className="coach-menue-label">{tr("Standard beim Öffnen", "Default on open")}</span>
        <span className="auswahl" role="group" aria-label={tr("Standard beim Öffnen", "Default on open")}>
          {standardStufen.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-pressed={standard === s.id}
              data-testid={`coach-standard-${s.id}`}
              onClick={() => {
                merkeStartStufe(s.id);
                setStandard(s.id);
              }}
            >
              {s.titel}
            </button>
          ))}
        </span>
      </div>
    </div>
  );
  return typeof document !== "undefined" ? createPortal(inhalt, document.body) : inhalt;
}

/**
 * Everything of the coach in one line below the page, which stays while the page scrolls
 * (feature 1). "Auftrag" and "Üben" open the margin (A5). Nothing stands in the line before it works.
 */
export function CoachZeile({
  stufe,
  onStufe,
  zaehlung,
  marken,
  ki = null,
  ueber = null,
  onUeberdenken,
  rand = null,
  onRand,
  verlangt = null,
  uebenAnzahl = null,
  wort = null,
  wortFehler = null,
  onWortStimmt,
  onSpringe,
  diktat,
  nurLesen = false,
}: Props) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const [infoOffen, setInfoOffen] = useState(false);
  const [menueOffen, setMenueOffen] = useState(false);
  const menueKnopfRef = useRef<HTMLButtonElement>(null);
  const an = stufe !== "aus";
  const stufen = nurLesen ? stufenFuer(sprache) : coachStufenFuer(sprache);
  const arten = new Set(an ? (marken?.marken ?? []).map((m) => KLASSE[m.art]) : []);
  const anzahl = an ? markenText(marken?.marken.length ?? 0, sprache) : "";
  // UI5: one message per cause. Without a key both rounds fail for the same reason; it stands once.
  const kiFehler = an ? (ki?.fehler ?? null) : null;
  const woerter = woerterText(zaehlung, sprache);
  const verlangtText = verlangt && zaehlung ? `${tr("verlangt:", "required:")} ${verlangt}` : "";
  const ueberFehler = ueber?.fehler && ueber.fehler !== kiFehler ? ueber.fehler : null;
  const sprung = sprungTaste().label;
  const infoText = nurLesen
    ? tr(
        "Markiert Stellen nur zum Lesen. Stufen: Wörter (Rechtschreibung), Sätze (KI-Grammatik).",
        "Highlights passages read-only. Levels: Words (spelling), Sentences (AI grammar).",
      )
    : tr(
        `„Korrigieren“ prüft den Text und springt zur nächsten Stelle (oder ${sprung}). Stufen: Wörter (Rechtschreibung), Sätze (KI-Grammatik), Schnell (verbessert direkt, Strg+Z macht rückgängig).`,
        `"Fix" checks the text and jumps to the next mark (or ${sprung}). Levels: Words (spelling), Sentences (AI grammar), Quick (applies fixes directly, Ctrl+Z undoes).`,
      );

  function korrigieren() {
    if (stufe === "aus") onStufe("woerter");
    onSpringe?.();
  }
  return (
    <div className="coach-zeile" role="toolbar" aria-label="Coach" data-testid="coach-zeile">
      {/* UI5: two parts that never wrap inside, so the line keeps its height while messages come and
          go (one row when wide, two below 1100 px); messages shrink to an ellipsis instead. */}
      <span className="coach-teil">
      <span className="coach-name">Coach</span>
      <span className="auswahl" role="group" aria-label={tr("Stufe", "Level")}>
        {stufen.map((s) => (
          <button key={s.id} type="button" aria-pressed={stufe === s.id} onClick={() => onStufe(s.id)} data-testid={`coach-stufe-${s.id}`}>
            {s.titel}
          </button>
        ))}
      </span>
      {!nurLesen && (
        <button
          type="button"
          className="coach-korrigieren"
          onClick={korrigieren}
          title={tr(`Rechtschreib- und Textkorrektur starten (${sprung})`, `Start spelling and text correction (${sprung})`)}
          data-testid="coach-korrigieren"
        >
          {tr("Korrigieren", "Fix")}
        </button>
      )}
      <button
        type="button"
        className="coach-info-knopf"
        aria-label={tr("Hilfe zum Schreib-Coach", "Writing coach help")}
        aria-expanded={infoOffen}
        title={infoText}
        data-testid="coach-info-knopf"
        onClick={() => setInfoOffen((o) => !o)}
      >
        ?
      </button>
      <span className="coach-menue-anker">
        <button
          ref={menueKnopfRef}
          type="button"
          className="coach-einstellungen-knopf"
          aria-label={tr("Schreib-Coach-Einstellungen", "Writing coach settings")}
          aria-expanded={menueOffen}
          title={tr("Schreib-Coach-Einstellungen: Gründlichkeit und Standard-Stufe", "Writing coach settings: thoroughness and default level")}
          data-coach-menue-ausloeser=""
          data-testid="coach-einstellungen-knopf"
          onClick={() => setMenueOffen((o) => !o)}
        >
          <SymbolBild name="einstellungen" groesse={15} />
        </button>
        {menueOffen && (
          <CoachEinstellungsMenue
            ankerRef={menueKnopfRef}
            lage="oben"
            stufe={stufe}
            onStufe={onStufe}
            nurLesen={nurLesen}
            onSchliessen={() => setMenueOffen(false)}
          />
        )}
      </span>
      {stufe === "schnell" && (
        <span className="klein" role="status" data-testid="coach-schnell">
          {sprache === "en" ? (
            <>
              Quick: The coach fixes directly. <kbd>Ctrl</kbd>+<kbd>Z</kbd> undoes every change.
            </>
          ) : (
            <>
              Schnell: Der Coach verbessert selbst. <kbd>Strg</kbd>+<kbd>Z</kbd> nimmt jede Änderung zurück.
            </>
          )}
        </span>
      )}
      {onUeberdenken && (
        <button type="button" onClick={onUeberdenken} disabled={ueber?.laeuft} data-testid="coach-ueberdenken">
          {ueber?.laeuft ? tr("Überdenken …", "Reconsidering …") : tr("Überdenken", "Reconsider")}
        </button>
      )}
      {onRand && (
        <button type="button" aria-pressed={rand === "auftrag" || rand === "anlegen"} onClick={() => onRand("auftrag")}>
          {tr("Auftrag", "Assignment")}
        </button>
      )}
      {an && wort && onWortStimmt && (
        <button type="button" className="coach-wort" onClick={onWortStimmt} data-testid="coach-wort-stimmt">
          {sprache === "en" ? (
            <>
              <span className="coach-wort-vor">Word </span>"{wort}" is correct
            </>
          ) : (
            <>
              <span className="coach-wort-vor">Das Wort </span>„{wort}“ stimmt
            </>
          )}
        </button>
      )}
      {diktat}
      </span>
      <span className="coach-teil coach-stand">
      {an && (
        <span className="coach-legende" data-testid="coach-legende">
          <span>
            <b className="schreib-falsch">abc</b> {tr("Rechtschreibung", "Spelling")}
          </span>
          {(mitSaetzen(stufe) || arten.has("zeichen")) && (
            <span>
              <b className="schreib-zeichen">abc</b> {tr("Satzzeichen", "Punctuation")}
            </span>
          )}
          {(mitSaetzen(stufe) || arten.has("grammatik")) && (
            <span>
              <b className="schreib-grammatik">abc</b> {tr("Grammatik", "Grammar")}
            </span>
          )}
          {!!ueber?.anmerkungen && (
            <span>
              <b className="schreib-anmerkung">abc</b> {tr("Anmerkung", "Note")}
            </span>
          )}
        </span>
      )}
      {/* Messages only get the room that is left, so they never push the count or the legend. */}
      <span className="coach-meldung">
      {an && marken && !marken.wortliste && (
        <span className="klein gedaempft" data-testid="coach-ohne-liste">
          {tr(
            "Ohne Wortliste nur Satzzeichen und Satzanfang. Liste bauen:",
            "Without a word list, only punctuation and capitalization are checked. Build list:",
          )}{" "}
          <code>scripts/wortliste/laden.sh</code>
          {marken.fehler && ` (${marken.fehler})`}
        </span>
      )}
      {kiFehler && (
        <span className="klein gedaempft" role="status" title={kiFehler} data-testid="coach-ki">
          {tr("KI:", "AI:")} {kiFehler}
        </span>
      )}
      {ueberFehler && (
        <span className="klein gedaempft" role="status" title={ueberFehler} data-testid="coach-ueber-fehler">
          {tr("Überdenken:", "Reconsider:")} {ueberFehler}
        </span>
      )}
      {an && wortFehler && (
        <span className="klein fehler" role="status" title={wortFehler} data-testid="coach-wort-fehler">
          {tr("Eigenes Wort:", "Custom word:")} {wortFehler}
        </span>
      )}
      {!!ueber && !ueber.laeuft && !ueber.fehler && (ueber.anmerkungen > 0 || ueber.vorschlaege > 0) && (
        <span data-testid="coach-ueber" className="klein">
          {ueber.anmerkungen > 0 &&
            `${ueber.anmerkungen} ${pl(sprache, ueber.anmerkungen, "Anmerkung", "Anmerkungen", "note", "notes")}`}
          {ueber.anmerkungen > 0 && ueber.vorschlaege > 0 && ", "}
          {ueber.vorschlaege > 0 &&
            `${ueber.vorschlaege} ${pl(sprache, ueber.vorschlaege, "Satz zum Verschieben", "Sätze zum Verschieben", "sentence to move", "sentences to move")}`}
        </span>
      )}
      </span>
      <span className="coach-woerter" title={verlangtText ? `${woerter}, ${verlangtText}` : woerter} data-testid="coach-woerter">
        {/* The count itself is never cut; only what the assignment asks gives way. */}
        <span>
          {woerter}
          {verlangtText && ", "}
        </span>
        {verlangtText && <span className="coach-verlangt">{verlangtText}</span>}
      </span>
      {anzahl &&
        (nurLesen ? (
          <span className="klein" data-testid="coach-marken">
            {anzahl}
          </span>
        ) : (
          <button type="button" className="verweis" onClick={onSpringe} title={tr("Zur nächsten Marke springen", "Jump to next mark")} data-testid="coach-marken">
            {anzahl}, {tr("springen", "jump")} <kbd>{sprung}</kbd>
          </button>
        ))}
      {onRand && (
        <button type="button" className="verweis" aria-pressed={rand === "ueben"} onClick={() => onRand("ueben")} data-testid="coach-ueben">
          {tr("Üben", "Practice")}
          {uebenAnzahl ? ` (${uebenAnzahl})` : ""}
        </button>
      )}
      </span>
      {infoOffen && (
        <span className="coach-info klein gedaempft" role="note" data-testid="coach-info">
          {infoText}
        </span>
      )}
    </div>
  );
}
