import { useState, type ReactNode } from "react";
import type { KiStand, SchreibMarken, SchreibZaehlung } from "./api";
import { KLASSE, sprungTaste } from "./reparatur";
import type { UeberStand } from "./coach";
import { COACH_STUFEN, STUFEN, markenText, mitSaetzen, woerterText, type Stufe } from "./stufe";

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
  const [infoOffen, setInfoOffen] = useState(false);
  const an = stufe !== "aus";
  const stufen = nurLesen ? STUFEN : COACH_STUFEN;
  const arten = new Set(an ? (marken?.marken ?? []).map((m) => KLASSE[m.art]) : []);
  const anzahl = an ? markenText(marken?.marken.length ?? 0) : "";
  // UI5: one message per cause. Without a key both rounds fail for the same reason; it stands once.
  const kiFehler = an ? (ki?.fehler ?? null) : null;
  const woerter = woerterText(zaehlung);
  const verlangtText = verlangt && zaehlung ? `verlangt: ${verlangt}` : "";
  const ueberFehler = ueber?.fehler && ueber.fehler !== kiFehler ? ueber.fehler : null;
  const sprung = sprungTaste().label;
  const infoText = nurLesen
    ? "Markiert Stellen nur zum Lesen. Stufen: Wörter (Rechtschreibung), Sätze (KI-Grammatik)."
    : `„Korrigieren“ prüft den Text und springt zur nächsten Stelle (oder ${sprung}). Stufen: Wörter (Rechtschreibung), Sätze (KI-Grammatik), Schnell (verbessert direkt, Strg+Z macht rückgängig).`;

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
      <span className="auswahl" role="group" aria-label="Stufe">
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
          title={`Rechtschreib- und Textkorrektur starten (${sprung})`}
          data-testid="coach-korrigieren"
        >
          Korrigieren
        </button>
      )}
      <button
        type="button"
        className="coach-info-knopf"
        aria-label="Hilfe zum Schreib-Coach"
        aria-expanded={infoOffen}
        title={infoText}
        data-testid="coach-info-knopf"
        onClick={() => setInfoOffen((o) => !o)}
      >
        ?
      </button>
      {stufe === "schnell" && (
        <span className="klein" role="status" data-testid="coach-schnell">
          Schnell: Der Coach verbessert selbst. <kbd>Strg</kbd>+<kbd>Z</kbd> nimmt jede Änderung zurück.
        </span>
      )}
      {onUeberdenken && (
        <button type="button" onClick={onUeberdenken} disabled={ueber?.laeuft} data-testid="coach-ueberdenken">
          {ueber?.laeuft ? "Überdenken …" : "Überdenken"}
        </button>
      )}
      {onRand && (
        <button type="button" aria-pressed={rand === "auftrag" || rand === "anlegen"} onClick={() => onRand("auftrag")}>
          Auftrag
        </button>
      )}
      {an && wort && onWortStimmt && (
        <button type="button" className="coach-wort" onClick={onWortStimmt} data-testid="coach-wort-stimmt">
          <span className="coach-wort-vor">Das Wort </span>„{wort}“ stimmt
        </button>
      )}
      {diktat}
      </span>
      <span className="coach-teil coach-stand">
      {an && (
        <span className="coach-legende" data-testid="coach-legende">
          <span>
            <b className="schreib-falsch">abc</b> Rechtschreibung
          </span>
          {(mitSaetzen(stufe) || arten.has("zeichen")) && (
            <span>
              <b className="schreib-zeichen">abc</b> Satzzeichen
            </span>
          )}
          {(mitSaetzen(stufe) || arten.has("grammatik")) && (
            <span>
              <b className="schreib-grammatik">abc</b> Grammatik
            </span>
          )}
          {!!ueber?.anmerkungen && (
            <span>
              <b className="schreib-anmerkung">abc</b> Anmerkung
            </span>
          )}
        </span>
      )}
      {/* Messages only get the room that is left, so they never push the count or the legend. */}
      <span className="coach-meldung">
      {an && marken && !marken.wortliste && (
        <span className="klein gedaempft" data-testid="coach-ohne-liste">
          Ohne Wortliste nur Satzzeichen und Satzanfang. Liste bauen: <code>scripts/wortliste/laden.sh</code>
          {marken.fehler && ` (${marken.fehler})`}
        </span>
      )}
      {kiFehler && (
        <span className="klein gedaempft" role="status" title={kiFehler} data-testid="coach-ki">
          KI: {kiFehler}
        </span>
      )}
      {ueberFehler && (
        <span className="klein gedaempft" role="status" title={ueberFehler} data-testid="coach-ueber-fehler">
          Überdenken: {ueberFehler}
        </span>
      )}
      {an && wortFehler && (
        <span className="klein fehler" role="status" title={wortFehler} data-testid="coach-wort-fehler">
          Eigenes Wort: {wortFehler}
        </span>
      )}
      {!!ueber && !ueber.laeuft && !ueber.fehler && (ueber.anmerkungen > 0 || ueber.vorschlaege > 0) && (
        <span data-testid="coach-ueber" className="klein">
          {ueber.anmerkungen > 0 && `${ueber.anmerkungen} ${ueber.anmerkungen === 1 ? "Anmerkung" : "Anmerkungen"}`}
          {ueber.anmerkungen > 0 && ueber.vorschlaege > 0 && ", "}
          {ueber.vorschlaege > 0 && `${ueber.vorschlaege} ${ueber.vorschlaege === 1 ? "Satz" : "Sätze"} zum Verschieben`}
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
          <button type="button" className="verweis" onClick={onSpringe} title="Zur nächsten Marke springen" data-testid="coach-marken">
            {anzahl}, springen <kbd>{sprung}</kbd>
          </button>
        ))}
      {onRand && (
        <button type="button" className="verweis" aria-pressed={rand === "ueben"} onClick={() => onRand("ueben")} data-testid="coach-ueben">
          Üben{uebenAnzahl ? ` (${uebenAnzahl})` : ""}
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
