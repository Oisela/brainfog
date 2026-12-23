import { useState, type CSSProperties, type MutableRefObject } from "react";
import type { Teilaufgabe } from "../api";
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
  const aktiveProbeId = probeId ?? el?.probe_id ?? "entwurf";
  const aktiverTitel = titel ?? el?.titel ?? "Lösungsblatt";
  const modus: SchreibModus =
    schreibModus ?? (el?.schreib_modus === "papier" ? "papier" : "app");
  const mitZwischen = zwischenKorrektur ?? el?.zwischen_korrektur ?? false;

  const [papierFertig, setPapierFertig] = useState<Record<string, boolean>>({});
  const [zwischenHinweis, setZwischenHinweis] = useState<Record<string, string>>({});

  function togglePapier(nr: string) {
    if (abgegeben) return;
    setPapierFertig((prev) => {
      const next = { ...prev, [nr]: !prev[nr] };
      const anzahl = Object.values(next).filter(Boolean).length;
      onAntwortenStand?.(anzahl, teile.length);
      return next;
    });
  }

  function pruefeZwischen(nr: string) {
    setZwischenHinweis((prev) => ({
      ...prev,
      [nr]: "Zwischen-Check aktiv: Einheiten und Randbedingungen prüfen (ohne Lösungs-Spoiler).",
    }));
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
          {abgegeben ? "Schreibgeschützt (abgegeben)" : modus === "app" ? "In der App · Auto-Save" : "Auf Papier / Extern"}
        </span>
      </header>

      {modus === "papier" ? (
        <div className="pruefblatt-papier" data-testid="pruefblatt-papier">
          <p className="gedaempft klein">
            Du rechnest auf Papier oder extern. Hake fertige Aufgaben ab — die Auswertung startet erst nach der Abgabe.
          </p>
          {teile.length === 0 ? (
            <p className="gedaempft klein">Keine Teilaufgaben hinterlegt.</p>
          ) : (
            <ul className="pruefblatt-papier-liste">
              {teile.map((t) => {
                const fertig = Boolean(papierFertig[t.nr]);
                return (
                  <li key={t.nr} className="pruefblatt-papier-zeile">
                    <div className="pruefblatt-papier-kopf">
                      <span className="mono">Aufgabe {t.nr}</span>
                      {t.titel && <span>{t.titel}</span>}
                      <span className="gedaempft klein">{t.punkte} P</span>
                    </div>
                    <div className="pruefblatt-papier-aktionen">
                      <button
                        type="button"
                        className="pruef-kopf-knopf"
                        disabled={abgegeben}
                        aria-pressed={fertig}
                        title={fertig ? `Aufgabe ${t.nr} wieder als offen markieren` : `Aufgabe ${t.nr} als fertig markieren`}
                        aria-label={fertig ? `Aufgabe ${t.nr} als offen markieren` : `Aufgabe ${t.nr} als fertig markieren`}
                        onClick={() => togglePapier(t.nr)}
                      >
                        {fertig ? "Fertig ✓" : "Als fertig markieren"}
                      </button>
                      {mitZwischen && !abgegeben && (
                        <button
                          type="button"
                          className="pruef-kopf-knopf"
                          title={`Zwischen-Korrektur für Aufgabe ${t.nr} ohne Lösungsspoiler`}
                          aria-label={`Zwischen-Korrektur für Aufgabe ${t.nr}`}
                          onClick={() => pruefeZwischen(t.nr)}
                        >
                          Zwischen-Korrektur
                        </button>
                      )}
                    </div>
                    {zwischenHinweis[t.nr] && (
                      <p className="pruef-zwischen-hinweis klein" role="status">
                        {zwischenHinweis[t.nr]}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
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
            <div className="pruefblatt-zwischen-leiste">
              {teile.map((t) => (
                <button
                  key={t.nr}
                  type="button"
                  className="pruef-kopf-knopf"
                  title={`Zwischen-Korrektur für Aufgabe ${t.nr} ohne Lösungsspoiler`}
                  aria-label={`Zwischen-Korrektur für Aufgabe ${t.nr}`}
                  onClick={() => pruefeZwischen(t.nr)}
                >
                  Zwischen-Korrektur A{t.nr}
                </button>
              ))}
            </div>
          )}
          {Object.entries(zwischenHinweis).map(([nr, text]) => (
            <p key={nr} className="pruef-zwischen-hinweis klein" role="status" data-testid={`pruef-zwischen-hinweis-${nr}`}>
              <strong className="mono">A{nr}:</strong> {text}
            </p>
          ))}
        </div>
      ) : (
        <p className="gedaempft klein">Lösungsblatt bereit (Probe-ID: {aktiveProbeId}).</p>
      )}
    </section>
  );
}
