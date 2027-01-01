import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { Markdown } from "../markdown/Markdown";
import {
  behalteNurRichtigeLuecken,
  extrahiereLuecken,
  findeLueckeFuerBaustein,
  loeseLuecke,
  mischeBausteine,
  naechsteFreieLuecke,
  setzeEin,
  stabilerAufgabenSchluessel,
  werteLueckentextAus,
  type LueckenBelegung,
  type LueckentextBaustein,
  type LueckentextErgebnis,
  type LueckentextSegment,
} from "./lueckentext";
import "./lueckentext.css";

export interface LueckentextUebungProps {
  /** Text and gap segments (typically 1–5 gaps) forming a sentence or derivation step. */
  segmente: readonly LueckentextSegment[];
  /** Word or formula blocks available to insert (may include distractors). */
  bausteine: readonly LueckentextBaustein[];
  /** Optional prompt or title above the exercise. */
  titel?: string;
  /** Heading for the block bank (default: "Bausteine"). */
  bausteinTitel?: string;
  /** Deterministic shuffle seed for the block bank. */
  seed?: number | string;
  /** Explicit order of block IDs (takes precedence over `seed`). */
  bausteinReihenfolge?: readonly string[];
  /** Render text and block contents via Markdown/KaTeX (default: true). */
  markdown?: boolean;
  /** Invoked on every "Prüfen" click with the structured evaluation result. */
  onErgebnis?: (ergebnis: LueckentextErgebnis) => void;
}

type Status = "richtig" | "falsch" | "offen";

/**
 * Interactive cloze & formula-block exercise ("Lückentext", #2648):
 * fills 1–5 inline gaps from a shuffled block bank (including optional distractors) via click or
 * keyboard, evaluates immediately with accessible symbol+color+text markers, supports direct
 * correction or partial/full reset, and reports results via `onErgebnis`.
 */
export function LueckentextUebung({
  segmente,
  bausteine,
  titel,
  bausteinTitel,
  seed,
  bausteinReihenfolge,
  markdown = true,
  onErgebnis,
}: LueckentextUebungProps) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const bankTitel = bausteinTitel ?? t("Bausteine", "Blocks");
  const statusZeichen: Record<Status, { symbol: string; wort: string }> = {
    richtig: { symbol: "✓", wort: t("Richtig", "Correct") },
    falsch: { symbol: "✕", wort: t("Falsch", "Wrong") },
    offen: { symbol: "○", wort: t("Offen", "Open") },
  };
  const luecken = useMemo(() => extrahiereLuecken(segmente), [segmente]);
  const aufgabenSchluessel = useMemo(
    () => stabilerAufgabenSchluessel(segmente, bausteine),
    [segmente, bausteine],
  );
  const gemischteBausteine = useMemo(
    () => mischeBausteine(bausteine, { seed, bausteinReihenfolge }),
    [bausteine, seed, bausteinReihenfolge],
  );
  const bausteinNachId = useMemo(() => new Map(bausteine.map((b) => [b.id, b])), [bausteine]);
  const lueckenIndexNachId = useMemo(
    () => new Map(luecken.map((l, idx) => [l.id, idx])),
    [luecken],
  );

  const [belegung, setBelegung] = useState<LueckenBelegung>({});
  const [ausgewaehlteLueckeId, setAusgewaehlteLueckeId] = useState<string | null>(null);
  const [geprueft, setGeprueft] = useState<LueckentextErgebnis | null>(null);
  const [versuch, setVersuch] = useState(0);

  const lueckenRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const bausteinRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // Clean reset whenever the underlying exercise structure (gap/block IDs) changes.
  useEffect(() => {
    setBelegung({});
    setAusgewaehlteLueckeId(null);
    setGeprueft(null);
    setVersuch(0);
  }, [aufgabenSchluessel]);

  const statusNachLuecke = useMemo(() => {
    const map = new Map<string, Status>();
    if (!geprueft) return map;
    for (const b of geprueft.luecken) {
      map.set(b.lueckeId, b.gewaehltBausteinId === null ? "offen" : b.richtig ? "richtig" : "falsch");
    }
    return map;
  }, [geprueft]);

  if (luecken.length === 0) {
    return (
      <section className="lueckentext-uebung" aria-label={titel ?? t("Lückentext-Übung", "Cloze exercise")}>
        <p className="gedaempft">{t("Keine Lücken zum Ausfüllen vorhanden.", "No gaps to fill in.")}</p>
      </section>
    );
  }

  const freieLueckeId = naechsteFreieLuecke(luecken, belegung);
  const zielLueckeId = ausgewaehlteLueckeId ?? freieLueckeId;
  const gefuelltAnzahl = Object.keys(belegung).length;
  const kannZuruecksetzen = gefuelltAnzahl > 0 || ausgewaehlteLueckeId !== null || geprueft !== null;

  function klickLuecke(lueckeId: string) {
    if (belegung[lueckeId]) {
      setBelegung((s) => loeseLuecke(s, lueckeId));
      setGeprueft(null);
      setAusgewaehlteLueckeId(null);
      return;
    }
    setAusgewaehlteLueckeId((prev) => (prev === lueckeId ? null : lueckeId));
  }

  function loese(lueckeId: string) {
    setBelegung((s) => loeseLuecke(s, lueckeId));
    setGeprueft(null);
    setAusgewaehlteLueckeId((prev) => (prev === lueckeId ? null : prev));
  }

  function klickBaustein(bausteinId: string) {
    if (findeLueckeFuerBaustein(belegung, bausteinId) !== null) return;
    if (!zielLueckeId) return;
    setBelegung((s) => setzeEin(s, zielLueckeId, bausteinId));
    setGeprueft(null);
    setAusgewaehlteLueckeId(null);
  }

  function pruefen() {
    const naechster = versuch + 1;
    const ergebnis = werteLueckentextAus(luecken, bausteine, belegung, naechster);
    setVersuch(naechster);
    setGeprueft(ergebnis);
    setAusgewaehlteLueckeId(null);
    onErgebnis?.(ergebnis);
  }

  function falscheLoesen() {
    setBelegung((s) => behalteNurRichtigeLuecken(luecken, bausteine, s));
    setGeprueft(null);
    setAusgewaehlteLueckeId(null);
  }

  function zuruecksetzen() {
    setBelegung({});
    setAusgewaehlteLueckeId(null);
    setGeprueft(null);
    setVersuch(0);
  }

  function fokusNaechstenAktiven(refs: Array<HTMLButtonElement | null>, start: number, schritt: 1 | -1) {
    const n = refs.length;
    if (n === 0) return;
    for (let k = 1; k <= n; k++) {
      const idx = (start + schritt * k + n) % n;
      const el = refs[idx];
      if (el && !el.disabled) {
        el.focus();
        return;
      }
    }
  }

  function tasteAufLuecke(e: KeyboardEvent<HTMLButtonElement>, index: number, lueckeId: string) {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      klickLuecke(lueckeId);
      return;
    }
    if (e.key === "Backspace" || e.key === "Delete") {
      if (belegung[lueckeId]) {
        e.preventDefault();
        loese(lueckeId);
      }
      return;
    }
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault();
      lueckenRefs.current[(index + 1) % luecken.length]?.focus();
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault();
      lueckenRefs.current[(index - 1 + luecken.length) % luecken.length]?.focus();
    }
  }

  function tasteAufBaustein(e: KeyboardEvent<HTMLButtonElement>, index: number, bausteinId: string) {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      klickBaustein(bausteinId);
      return;
    }
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault();
      fokusNaechstenAktiven(bausteinRefs.current, index, 1);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault();
      fokusNaechstenAktiven(bausteinRefs.current, index, -1);
    }
  }

  function tasteImBereich(e: KeyboardEvent<HTMLElement>) {
    if (e.key === "Escape" && ausgewaehlteLueckeId !== null) {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopImmediatePropagation();
      setAusgewaehlteLueckeId(null);
    }
  }

  return (
    <section
      className="lueckentext-uebung"
      aria-label={titel ?? t("Lückentext-Übung", "Cloze exercise")}
      data-testid="lueckentext-uebung"
      onKeyDown={tasteImBereich}
    >
      <div className="lueckentext-kopf">
        {titel && <h2 className="lueckentext-titel">{titel}</h2>}
        <p className="gedaempft klein">
          {t(
            "Wähle einen Baustein für die markierte oder nächste freie Lücke (Klick, Pfeiltasten, Enter/Leertaste, Backspace/Entf zum Lösen, Esc zum Abwählen).",
            "Pick a block for the selected or next empty gap (click, arrow keys, Enter/Space, Backspace/Delete to clear, Esc to deselect).",
          )}
        </p>
      </div>

      <div className="lueckentext-satz" data-testid="lueckentext-satz">
        {segmente.map((seg, segIdx) => {
          if (seg.typ === "text") {
            return (
              <span key={`t-${segIdx}`} className="lueckentext-inline">
                {markdown ? <Markdown text={seg.text} /> : seg.text}
              </span>
            );
          }

          const lueckeIdx = lueckenIndexNachId.get(seg.id) ?? 0;
          const nummer = lueckeIdx + 1;
          const eingesetzteId = belegung[seg.id] ?? null;
          const baustein = eingesetzteId ? bausteinNachId.get(eingesetzteId) ?? null : null;
          const gefuellt = baustein !== null;
          const gewaehlt = ausgewaehlteLueckeId === seg.id;
          const status = statusNachLuecke.get(seg.id);
          const statusInfo = status ? statusZeichen[status] : null;

          const labelTeile = [
            t(`Lücke ${nummer}`, `Gap ${nummer}`),
            gefuellt
              ? t(`eingesetzt: ${baustein.inhalt}`, `filled: ${baustein.inhalt}`)
              : seg.hinweis
                ? t(`leer (${seg.hinweis})`, `empty (${seg.hinweis})`)
                : t("leer", "empty"),
            statusInfo ? statusInfo.wort : null,
          ].filter(Boolean);

          const tipp = gefuellt
            ? t(`Eingesetzt: ${baustein.inhalt} – klicken oder Backspace/Entf zum Lösen`, `Filled: ${baustein.inhalt} — click or press Backspace/Delete to clear`)
            : gewaehlt
              ? t(`Lücke ${nummer} ausgewählt – Baustein wählen oder erneut klicken zum Abwählen`, `Gap ${nummer} selected — choose a block or click again to deselect`)
              : t(`Lücke ${nummer} auswählen`, `Select gap ${nummer}`);

          return (
            <button
              key={seg.id}
              ref={(el) => {
                lueckenRefs.current[lueckeIdx] = el;
              }}
              type="button"
              className="lueckentext-luecke"
              data-testid={`lueckentext-luecke-${seg.id}`}
              data-gefuellt={gefuellt ? "true" : "false"}
              data-status={status}
              aria-pressed={gewaehlt}
              aria-label={labelTeile.join(", ")}
              title={tipp}
              onClick={() => klickLuecke(seg.id)}
              onKeyDown={(e) => tasteAufLuecke(e, lueckeIdx, seg.id)}
            >
              {gefuellt ? (
                <span className="lueckentext-inline">
                  {markdown ? <Markdown text={baustein.inhalt} /> : baustein.inhalt}
                </span>
              ) : (
                <span className="lueckentext-platzhalter">{seg.hinweis ?? t(`Lücke ${nummer}`, `Gap ${nummer}`)}</span>
              )}
              {statusInfo && (
                <span className={`lueckentext-status ist-${status}`} aria-hidden="true">
                  <span>{statusInfo.symbol}</span>
                  <span>{statusInfo.wort}</span>
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="lueckentext-bank-bereich">
        <span className="etikett">{bankTitel}</span>
        <ul className="lueckentext-bank" aria-label={bankTitel}>
          {gemischteBausteine.map((b, i) => {
            const verwendet = findeLueckeFuerBaustein(belegung, b.id) !== null;
            const gesperrt = verwendet || zielLueckeId === null;
            const label = verwendet
              ? t(`Baustein ${b.inhalt}, bereits eingesetzt`, `Block ${b.inhalt}, already placed`)
              : t(`Baustein ${b.inhalt} einsetzen`, `Place block ${b.inhalt}`);
            const tipp = verwendet
              ? t("Bereits in einer Lücke eingesetzt", "Already placed in a gap")
              : zielLueckeId === null
                ? t("Alle Lücken sind belegt – zuerst eine Lücke lösen", "All gaps are filled — clear a gap first")
                : t(`Baustein „${b.inhalt}“ in Lücke einsetzen`, `Place block “${b.inhalt}” in gap`);

            return (
              <li key={b.id}>
                <button
                  ref={(el) => {
                    bausteinRefs.current[i] = el;
                  }}
                  type="button"
                  className="lueckentext-baustein"
                  data-testid={`lueckentext-baustein-${b.id}`}
                  data-verwendet={verwendet ? "true" : "false"}
                  disabled={gesperrt}
                  aria-label={label}
                  title={tipp}
                  onClick={() => klickBaustein(b.id)}
                  onKeyDown={(e) => tasteAufBaustein(e, i, b.id)}
                >
                  <span className="lueckentext-inline">
                    {markdown ? <Markdown text={b.inhalt} /> : b.inhalt}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      {geprueft && (
        <p
          className={`lueckentext-ergebnis ${geprueft.alleRichtig ? "ist-richtig" : "ist-falsch"}`}
          role="status"
          aria-live="polite"
          data-testid="lueckentext-ergebnis"
        >
          {geprueft.alleRichtig
            ? geprueft.gesamt === 1
              ? t("✓ Lücke richtig ausgefüllt.", "✓ Gap filled correctly.")
              : t(`✓ Alle ${geprueft.gesamt} Lücken richtig ausgefüllt.`, `✓ All ${geprueft.gesamt} gaps filled correctly.`)
            : t(
                `${geprueft.richtig} von ${geprueft.gesamt} richtig${
                  geprueft.falsch > 0 ? ` · ${geprueft.falsch} falsch` : ""
                }${geprueft.offen > 0 ? ` · ${geprueft.offen} offen` : ""}. Falsche Lücken direkt anklicken oder lösen.`,
                `${geprueft.richtig} of ${geprueft.gesamt} correct${
                  geprueft.falsch > 0 ? ` · ${geprueft.falsch} wrong` : ""
                }${geprueft.offen > 0 ? ` · ${geprueft.offen} open` : ""}. Click wrong gaps directly or clear them.`,
              )}
        </p>
      )}

      <div className="lueckentext-aktionen">
        <button
          type="button"
          className="primaer"
          data-testid="lueckentext-pruefen"
          aria-label={t("Lückentext prüfen", "Check cloze")}
          title={t("Eingesetzte Bausteine auswerten", "Evaluate placed blocks")}
          disabled={gefuelltAnzahl === 0 || geprueft !== null}
          onClick={pruefen}
        >
          {t("Prüfen", "Check")}
        </button>

        {geprueft && geprueft.falsch > 0 && (
          <button
            type="button"
            data-testid="lueckentext-falsche-loesen"
            aria-label={t("Falsche Lücken lösen", "Clear wrong gaps")}
            title={t("Nur falsche Lücken leeren und richtige behalten", "Clear only wrong gaps and keep correct ones")}
            onClick={falscheLoesen}
          >
            {t("Falsche lösen", "Clear wrong")}
          </button>
        )}

        <button
          type="button"
          data-testid="lueckentext-reset"
          aria-label={t("Alle Lücken zurücksetzen", "Reset all gaps")}
          title={t("Alle Lücken leeren und Ergebnis zurücksetzen", "Clear all gaps and reset result")}
          disabled={!kannZuruecksetzen}
          onClick={zuruecksetzen}
        >
          {t("Zurücksetzen", "Reset")}
        </button>
      </div>
    </section>
  );
}
