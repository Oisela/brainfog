import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { Markdown } from "../markdown/Markdown";
import {
  behalteNurRichtige,
  findeLinksZuRechts,
  loeseLinks,
  loeseRechts,
  mischeRechts,
  verknuepfe,
  werteAus,
  type ZuordnenErgebnis,
  type ZuordnenPaar,
  type Zuordnungen,
} from "./zuordnen";
import "./zuordnen.css";

export interface ZuordnenUebungProps {
  paare: readonly ZuordnenPaar[];
  /** Optional prompt or title above the two columns. */
  titel?: string;
  /** Left column heading (default: "Begriff"). */
  linksTitel?: string;
  /** Right column heading (default: "Zuordnung"). */
  rechtsTitel?: string;
  /** Deterministic shuffle seed for the right column. */
  seed?: number | string;
  /** Explicit order of right-side IDs (takes precedence over `seed`). */
  rechtsReihenfolge?: readonly string[];
  /** Render pair texts via Markdown/KaTeX (default: true). */
  markdown?: boolean;
  /** Invoked on every "Prüfen" click with the structured evaluation result. */
  onErgebnis?: (ergebnis: ZuordnenErgebnis) => void;
}

type Seite = "links" | "rechts";
type Auswahl = { seite: Seite; id: string };
type Status = "richtig" | "falsch" | "offen";

/**
 * Interactive 1:1 matching exercise ("Zuordnen", #2644): links items from a left and a shuffled
 * right column via click or keyboard, evaluates immediately with accessible status markers,
 * allows direct correction or reset, and reports results via `onErgebnis`.
 */
export function ZuordnenUebung({
  paare,
  titel,
  linksTitel,
  rechtsTitel,
  seed,
  rechtsReihenfolge,
  markdown = true,
  onErgebnis,
}: ZuordnenUebungProps) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const linksSpalteTitel = linksTitel ?? t("Begriff", "Term");
  const rechtsSpalteTitel = rechtsTitel ?? t("Zuordnung", "Match");
  const statusZeichen: Record<Status, { symbol: string; wort: string }> = {
    richtig: { symbol: "✓", wort: t("Richtig", "Correct") },
    falsch: { symbol: "✕", wort: t("Falsch", "Wrong") },
    offen: { symbol: "○", wort: t("Offen", "Open") },
  };
  const rechtsSpalte = useMemo(
    () => mischeRechts(paare, { seed, rechtsReihenfolge }),
    [paare, seed, rechtsReihenfolge],
  );

  const [zuordnungen, setZuordnungen] = useState<Zuordnungen>({});
  const [auswahl, setAuswahl] = useState<Auswahl | null>(null);
  const [geprueft, setGeprueft] = useState<ZuordnenErgebnis | null>(null);
  const [versuch, setVersuch] = useState(0);

  const linksRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const rechtsRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // Reset internal state when the pair list changes.
  useEffect(() => {
    setZuordnungen({});
    setAuswahl(null);
    setGeprueft(null);
    setVersuch(0);
  }, [paare]);

  // Stable 1-based pair numbers matching each left item with its paired right item.
  const paarNummer = useMemo(() => {
    const linksNr = new Map<string, number>();
    const rechtsNr = new Map<string, number>();
    let n = 1;
    for (const p of paare) {
      const rechtsId = zuordnungen[p.id];
      if (rechtsId) {
        linksNr.set(p.id, n);
        rechtsNr.set(rechtsId, n);
        n++;
      }
    }
    return { linksNr, rechtsNr };
  }, [paare, zuordnungen]);

  const statusLinks = useMemo(() => {
    const map = new Map<string, Status>();
    if (!geprueft) return map;
    for (const b of geprueft.paare) {
      map.set(b.paarId, b.gewaehltRechtsId === null ? "offen" : b.richtig ? "richtig" : "falsch");
    }
    return map;
  }, [geprueft]);

  const statusRechts = useMemo(() => {
    const map = new Map<string, Status>();
    if (!geprueft) return map;
    for (const b of geprueft.paare) {
      if (b.gewaehltRechtsId !== null) {
        map.set(b.gewaehltRechtsId, b.richtig ? "richtig" : "falsch");
      }
    }
    for (const p of rechtsSpalte) {
      if (!map.has(p.id)) map.set(p.id, "offen");
    }
    return map;
  }, [geprueft, rechtsSpalte]);

  if (paare.length === 0) {
    return (
      <section className="zuordnen-uebung" aria-label={titel ?? t("Zuordnen-Übung", "Matching exercise")}>
        <p className="gedaempft">{t("Keine Paare zum Zuordnen vorhanden.", "No pairs available to match.")}</p>
      </section>
    );
  }

  function aktiviere(seite: Seite, id: string) {
    if (!auswahl) {
      setAuswahl({ seite, id });
      return;
    }
    if (auswahl.seite === seite && auswahl.id === id) {
      setAuswahl(null);
      return;
    }
    if (auswahl.seite === seite) {
      setAuswahl({ seite, id });
      return;
    }
    const linksId = seite === "links" ? id : auswahl.id;
    const rechtsId = seite === "rechts" ? id : auswahl.id;
    if (zuordnungen[linksId] === rechtsId) {
      setZuordnungen((s) => loeseLinks(s, linksId));
    } else {
      setZuordnungen((s) => verknuepfe(s, linksId, rechtsId));
    }
    setGeprueft(null);
    setAuswahl(null);
  }

  function loese(seite: Seite, id: string) {
    setZuordnungen((s) => (seite === "links" ? loeseLinks(s, id) : loeseRechts(s, id)));
    setGeprueft(null);
    setAuswahl((a) => (a && a.seite === seite && a.id === id ? null : a));
  }

  function pruefen() {
    const naechster = versuch + 1;
    const ergebnis = werteAus(paare, zuordnungen, naechster);
    setVersuch(naechster);
    setGeprueft(ergebnis);
    setAuswahl(null);
    onErgebnis?.(ergebnis);
  }

  function falscheLoesen() {
    setZuordnungen((s) => behalteNurRichtige(s));
    setGeprueft(null);
    setAuswahl(null);
  }

  function zuruecksetzen() {
    setZuordnungen({});
    setAuswahl(null);
    setGeprueft(null);
    setVersuch(0);
  }

  function tasteAufEintrag(e: KeyboardEvent<HTMLButtonElement>, seite: Seite, index: number, id: string) {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      aktiviere(seite, id);
      return;
    }
    if (e.key === "Backspace" || e.key === "Delete") {
      const verbunden = seite === "links" ? Boolean(zuordnungen[id]) : findeLinksZuRechts(zuordnungen, id) !== null;
      if (verbunden) {
        e.preventDefault();
        loese(seite, id);
      }
      return;
    }
    const eigene = seite === "links" ? linksRefs.current : rechtsRefs.current;
    const andere = seite === "links" ? rechtsRefs.current : linksRefs.current;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      eigene[(index + 1) % paare.length]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      eigene[(index - 1 + paare.length) % paare.length]?.focus();
    } else if (e.key === "ArrowRight" && seite === "links") {
      e.preventDefault();
      andere[Math.min(index, rechtsSpalte.length - 1)]?.focus();
    } else if (e.key === "ArrowLeft" && seite === "rechts") {
      e.preventDefault();
      andere[Math.min(index, paare.length - 1)]?.focus();
    }
  }

  function tasteImBereich(e: KeyboardEvent<HTMLElement>) {
    if (e.key === "Escape" && auswahl) {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopImmediatePropagation();
      setAuswahl(null);
    }
  }

  const verknuepftAnzahl = Object.keys(zuordnungen).length;
  const kannZuruecksetzen = verknuepftAnzahl > 0 || auswahl !== null || geprueft !== null;

  return (
    <section
      className="zuordnen-uebung"
      aria-label={titel ?? t("Zuordnen-Übung", "Matching exercise")}
      data-testid="zuordnen-uebung"
      onKeyDown={tasteImBereich}
    >
      <div className="zuordnen-kopf">
        {titel && <h2 className="zuordnen-titel">{titel}</h2>}
        <p className="gedaempft klein">
          {t(
            "Wähle links und rechts passende Paare per Klick oder Tastatur (Pfeiltasten, Enter/Leertaste, Esc zum Abwählen).",
            "Match pairs on the left and right by click or keyboard (arrow keys, Enter/Space, Esc to deselect).",
          )}
        </p>
      </div>

      <div className="zuordnen-spalten">
        <div className="zuordnen-spalte">
          <span className="etikett">{linksSpalteTitel}</span>
          <ul className="zuordnen-liste" aria-label={linksSpalteTitel}>
            {paare.map((p, i) => {
              const gewaehlt = auswahl?.seite === "links" && auswahl.id === p.id;
              const nr = paarNummer.linksNr.get(p.id);
              const verbunden = nr !== undefined;
              const status = statusLinks.get(p.id);
              const statusInfo = status ? statusZeichen[status] : null;
              const labelTeile = [
                `${linksSpalteTitel}: ${p.links}`,
                verbunden ? t(`Paar ${nr}`, `Pair ${nr}`) : t("nicht zugeordnet", "unmatched"),
                statusInfo ? statusInfo.wort : null,
              ].filter(Boolean);
              const tipp = gewaehlt
                ? t("Ausgewählt – Ziel rechts wählen oder erneut klicken zum Abwählen", "Selected — pick target on the right or click again to deselect")
                : verbunden
                  ? t(`Mit Paar ${nr} verknüpft – klicken zum Umhängen oder Lösen`, `Linked as pair ${nr} — click to reassign or unlink`)
                  : t("Auswählen zum Zuordnen", "Select to match");

              return (
                <li key={p.id} className="zuordnen-zeile">
                  <button
                    ref={(el) => {
                      linksRefs.current[i] = el;
                    }}
                    type="button"
                    className="zuordnen-eintrag"
                    data-testid={`zuordnen-links-${p.id}`}
                    data-verbunden={verbunden ? "true" : "false"}
                    data-status={status}
                    aria-pressed={gewaehlt}
                    aria-label={labelTeile.join(", ")}
                    title={tipp}
                    onClick={() => aktiviere("links", p.id)}
                    onKeyDown={(e) => tasteAufEintrag(e, "links", i, p.id)}
                  >
                    <span className="zuordnen-inhalt">{markdown ? <Markdown text={p.links} /> : p.links}</span>
                    <span className="zuordnen-marken">
                      {nr !== undefined && (
                        <span className="zuordnen-nr" aria-hidden="true">
                          {nr}
                        </span>
                      )}
                      {statusInfo && (
                        <span className={`zuordnen-status ist-${status}`} aria-hidden="true">
                          <span>{statusInfo.symbol}</span>
                          <span>{statusInfo.wort}</span>
                        </span>
                      )}
                    </span>
                  </button>
                  {verbunden && (
                    <button
                      type="button"
                      className="zuordnen-loesen"
                      data-testid={`zuordnen-loesen-${p.id}`}
                      aria-label={t(`Zuordnung für ${p.links} lösen`, `Unlink match for ${p.links}`)}
                      title={t("Zuordnung lösen (Backspace/Entf)", "Unlink match (Backspace/Delete)")}
                      onClick={() => loese("links", p.id)}
                    >
                      ×
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>

        <div className="zuordnen-spalte">
          <span className="etikett">{rechtsSpalteTitel}</span>
          <ul className="zuordnen-liste" aria-label={rechtsSpalteTitel}>
            {rechtsSpalte.map((p, i) => {
              const gewaehlt = auswahl?.seite === "rechts" && auswahl.id === p.id;
              const nr = paarNummer.rechtsNr.get(p.id);
              const verbunden = nr !== undefined;
              const status = statusRechts.get(p.id);
              const statusInfo = status ? statusZeichen[status] : null;
              const labelTeile = [
                `${rechtsSpalteTitel}: ${p.rechts}`,
                verbunden ? t(`Paar ${nr}`, `Pair ${nr}`) : t("nicht zugeordnet", "unmatched"),
                statusInfo ? statusInfo.wort : null,
              ].filter(Boolean);
              const tipp = gewaehlt
                ? t("Ausgewählt – Partner links wählen oder erneut klicken zum Abwählen", "Selected — pick partner on the left or click again to deselect")
                : verbunden
                  ? t(`Mit Paar ${nr} verknüpft – klicken zum Umhängen oder Lösen`, `Linked as pair ${nr} — click to reassign or unlink`)
                  : t("Auswählen zum Zuordnen", "Select to match");

              return (
                <li key={p.id} className="zuordnen-zeile">
                  <button
                    ref={(el) => {
                      rechtsRefs.current[i] = el;
                    }}
                    type="button"
                    className="zuordnen-eintrag"
                    data-testid={`zuordnen-rechts-${p.id}`}
                    data-verbunden={verbunden ? "true" : "false"}
                    data-status={status}
                    aria-pressed={gewaehlt}
                    aria-label={labelTeile.join(", ")}
                    title={tipp}
                    onClick={() => aktiviere("rechts", p.id)}
                    onKeyDown={(e) => tasteAufEintrag(e, "rechts", i, p.id)}
                  >
                    <span className="zuordnen-inhalt">{markdown ? <Markdown text={p.rechts} /> : p.rechts}</span>
                    <span className="zuordnen-marken">
                      {nr !== undefined && (
                        <span className="zuordnen-nr" aria-hidden="true">
                          {nr}
                        </span>
                      )}
                      {statusInfo && (
                        <span className={`zuordnen-status ist-${status}`} aria-hidden="true">
                          <span>{statusInfo.symbol}</span>
                          <span>{statusInfo.wort}</span>
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </div>

      {geprueft && (
        <p
          className={`zuordnen-ergebnis ${geprueft.alleRichtig ? "ist-richtig" : "ist-falsch"}`}
          role="status"
          aria-live="polite"
          data-testid="zuordnen-ergebnis"
        >
          {geprueft.alleRichtig
            ? t(`✓ Alle ${geprueft.gesamt} Paare richtig zugeordnet.`, `✓ All ${geprueft.gesamt} pairs matched correctly.`)
            : t(
                `${geprueft.richtig} von ${geprueft.gesamt} richtig${
                  geprueft.falsch > 0 ? ` · ${geprueft.falsch} falsch` : ""
                }${geprueft.offen > 0 ? ` · ${geprueft.offen} offen` : ""}. Falsche Paare direkt umhängen oder lösen.`,
                `${geprueft.richtig} of ${geprueft.gesamt} correct${
                  geprueft.falsch > 0 ? ` · ${geprueft.falsch} wrong` : ""
                }${geprueft.offen > 0 ? ` · ${geprueft.offen} open` : ""}. Reassign or unlink wrong pairs directly.`,
              )}
        </p>
      )}

      <div className="zuordnen-aktionen">
        <button
          type="button"
          className="primaer"
          data-testid="zuordnen-pruefen"
          aria-label={t("Zuordnungen prüfen", "Check matches")}
          title={t("Aktuelle Zuordnungen auswerten", "Evaluate current matches")}
          disabled={verknuepftAnzahl === 0 || geprueft !== null}
          onClick={pruefen}
        >
          {t("Prüfen", "Check")}
        </button>

        {geprueft && geprueft.falsch > 0 && (
          <button
            type="button"
            data-testid="zuordnen-falsche-loesen"
            aria-label={t("Falsche Paare lösen", "Unlink wrong pairs")}
            title={t("Nur falsche Zuordnungen lösen und richtige behalten", "Unlink only wrong matches and keep correct ones")}
            onClick={falscheLoesen}
          >
            {t("Falsche lösen", "Clear wrong")}
          </button>
        )}

        <button
          type="button"
          data-testid="zuordnen-reset"
          aria-label={t("Alle Zuordnungen zurücksetzen", "Reset all matches")}
          title={t("Alle Zuordnungen und Ergebnisse zurücksetzen", "Reset all matches and results")}
          disabled={!kannZuruecksetzen}
          onClick={zuruecksetzen}
        >
          {t("Zurücksetzen", "Reset")}
        </button>
      </div>
    </section>
  );
}
