import { useState, type CSSProperties, type MutableRefObject } from "react";
import type { Teilaufgabe } from "../api";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { ProbeSchreibAnsicht } from "./ProbeSchreibAnsicht";
import type { SchreibModus } from "./PruefKopfLeiste";

export interface PruefblattEl {
  art: "pruefblatt";
  id: string;
  probe_id: string;
  pruefung_id?: string;
  titel?: string;
  schreib_modus?: string;
  zwischen_korrektur?: boolean;
  x: number;
  y: number;
  b: number;
  h: number;
}

export interface PruefblattKachelProps {
  /** Board element data when rendered on the whiteboard (`karten.tsx`). */
  el?: PruefblattEl;
  style?: CSSProperties;
  probeId?: string;
  titel?: string;
  teile?: Teilaufgabe[];
  schreibModus?: SchreibModus;
  zwischenKorrektur?: boolean;
  abgegeben?: boolean;
  restText?: string;
  speicherRef?: MutableRefObject<(() => Promise<void>) | null>;
  onAntwortenStand?: (bearbeitet: number, gesamt: number) => void;
}

/**
 * Productive board tile (`art: "pruefblatt"`, WF3):
 * Renders either the lined in-app writing sheet (`ProbeSchreibAnsicht` with crash-safe
 * `ProbeEntwurf` auto-save) or the compact paper/external task checklist.
 */
export function PruefblattKachel({
  el,
  style,
  probeId,
  titel,
  teile = [],
  schreibModus,
  zwischenKorrektur,
  abgegeben = false,
  restText = "",
  speicherRef,
  onAntwortenStand,
}: PruefblattKachelProps) {
  const [sprache] = useAppSprache();
  const tx = (de: string, en: string) => uebersetze(sprache, de, en);
  const aktiveProbeId = probeId ?? el?.probe_id ?? "entwurf";
  const aktiverTitel = titel ?? el?.titel ?? tx("Lösungsblatt", "Answer sheet");
  const modus: SchreibModus =
    schreibModus ?? (el?.schreib_modus === "papier" ? "papier" : "app");
  const mitZwischen = zwischenKorrektur ?? el?.zwischen_korrektur ?? false;

  const [papierFertig, setPapierFertig] = useState<Record<string, boolean>>({});
  // shortcut: Zwischen-Korrektur has no pre-hand-in backend check yet; remove disabled state once core supports it.
  const zwischenHinweisText = tx(
    "Zwischen-Korrektur ist noch nicht angebunden — die Auswertung erfolgt nach der Abgabe.",
    "Intermediate check is not wired up yet — grading happens after hand-in.",
  );

  function togglePapier(nr: string) {
    if (abgegeben) return;
    setPapierFertig((prev) => {
      const next = { ...prev, [nr]: !prev[nr] };
      const anzahl = Object.values(next).filter(Boolean).length;
      onAntwortenStand?.(anzahl, teile.length);
      return next;
    });
  }

  const klassen = el ? "brett-el pruef-kachel pruefblatt-kachel" : "pruef-kachel pruefblatt-kachel";

  return (
    <section
      className={klassen}
      data-id={el?.id}
      data-testid="pruefblatt-kachel"
      data-schreibmodus={modus}
      style={style}
      aria-label={aktiverTitel}
    >
      <header className="pruef-kachel-kopf">
        <h2 className="pruef-kachel-titel">{aktiverTitel}</h2>
        <span className="gedaempft klein">
          {abgegeben
            ? tx("Schreibgeschützt (abgegeben)", "Read-only (handed in)")
            : modus === "app"
              ? tx("In der App · Auto-Save", "In the app · Auto-save")
              : tx("Auf Papier / Extern", "On paper / External")}
        </span>
      </header>

      {modus === "papier" ? (
        <div className="pruefblatt-papier" data-testid="pruefblatt-papier">
          <p className="gedaempft klein">
            {tx(
              "Du rechnest auf Papier oder extern. Hake fertige Aufgaben ab — die Auswertung startet erst nach der Abgabe.",
              "You are working on paper or externally. Check off finished tasks — grading starts only after hand-in.",
            )}
          </p>
          {teile.length === 0 ? (
            <p className="gedaempft klein">{tx("Keine Teilaufgaben hinterlegt.", "No sub-tasks stored.")}</p>
          ) : (
            <ul className="pruefblatt-papier-liste">
              {teile.map((t) => {
                const fertig = Boolean(papierFertig[t.nr]);
                return (
                  <li key={t.nr} className="pruefblatt-papier-zeile">
                    <div className="pruefblatt-papier-kopf">
                      <span className="mono">{tx(`Aufgabe ${t.nr}`, `Task ${t.nr}`)}</span>
                      {t.titel && <span>{t.titel}</span>}
                      <span className="gedaempft klein">{t.punkte} {tx("P", "pts")}</span>
                    </div>
                    <div className="pruefblatt-papier-aktionen">
                      <button
                        type="button"
                        className="pruef-kopf-knopf"
                        disabled={abgegeben}
                        aria-pressed={fertig}
                        title={
                          fertig
                            ? tx(`Aufgabe ${t.nr} wieder als offen markieren`, `Mark task ${t.nr} as open again`)
                            : tx(`Aufgabe ${t.nr} als fertig markieren`, `Mark task ${t.nr} as done`)
                        }
                        aria-label={
                          fertig
                            ? tx(`Aufgabe ${t.nr} als offen markieren`, `Mark task ${t.nr} as open`)
                            : tx(`Aufgabe ${t.nr} als fertig markieren`, `Mark task ${t.nr} as done`)
                        }
                        onClick={() => togglePapier(t.nr)}
                      >
                        {fertig ? tx("Fertig ✓", "Done ✓") : tx("Als fertig markieren", "Mark done")}
                      </button>
                      {mitZwischen && !abgegeben && (
                        <button
                          type="button"
                          className="pruef-kopf-knopf"
                          disabled
                          title={zwischenHinweisText}
                          aria-label={tx(
                            `Zwischen-Korrektur für Aufgabe ${t.nr} (noch nicht verfügbar)`,
                            `Intermediate check for task ${t.nr} (not available yet)`,
                          )}
                        >
                          {tx("Zwischen-Korrektur", "Intermediate check")}
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {mitZwischen && !abgegeben && teile.length > 0 && (
            <p className="gedaempft klein" data-testid="pruef-zwischen-nicht-aktiv">
              {zwischenHinweisText}
            </p>
          )}
        </div>
      ) : teile.length > 0 ? (
        <div className={abgegeben ? "pruefblatt-gesperrt" : undefined}>
          <ProbeSchreibAnsicht
            probeId={aktiveProbeId}
            teile={teile}
            restText={restText}
            speicherRef={speicherRef}
            onAntwortenStand={onAntwortenStand}
            gesperrt={abgegeben}
          />
          {mitZwischen && !abgegeben && (
            <>
              <div className="pruefblatt-zwischen-leiste">
                {teile.map((t) => (
                  <button
                    key={t.nr}
                    type="button"
                    className="pruef-kopf-knopf"
                    disabled
                    title={zwischenHinweisText}
                    aria-label={tx(
                      `Zwischen-Korrektur für Aufgabe ${t.nr} (noch nicht verfügbar)`,
                      `Intermediate check for task ${t.nr} (not available yet)`,
                    )}
                  >
                    {tx(`Zwischen-Korrektur A${t.nr}`, `Intermediate check T${t.nr}`)}
                  </button>
                ))}
              </div>
              <p className="gedaempft klein" data-testid="pruef-zwischen-nicht-aktiv">
                {zwischenHinweisText}
              </p>
            </>
          )}
        </div>
      ) : (
        <p className="gedaempft klein">
          {tx(`Lösungsblatt bereit (Probe-ID: ${aktiveProbeId}).`, `Answer sheet ready (mock ID: ${aktiveProbeId}).`)}
        </p>
      )}
    </section>
  );
}
