import { useCallback, useEffect, useRef, useState } from "react";
import { vorlesungHeute } from "../api";
import { lektionFenster } from "../brett/lektion";
import type { VorlesungHeute as Daten } from "../../../typen/VorlesungHeute";
import { freiSteuerung, type FreiSteuerung } from "../tutor/frei/steuerung";
import { useNachVerlauf } from "./nachVerlauf";

/** KW12: what the button asks the tutor when he has not been told yet; he asks, he does not guess. */
export const VORLESUNG_FRAGE = "Was war heute in der Vorlesung dran? Frag mich kurz, welche Themen es waren, und ordne sie für heute Abend ein.";

const kontext = (fach: string | null) => ({ ansicht: "heute" as const, fach, blatt: null, brett: null, datei: null, stift: null });

/**
 * KW12, evening on Home: today's lecture as the core ordered it, at most three points with one
 * line each. A click opens the lesson window on it (start page, the Cortex folder of his Fach and the topic as wish),
 * so the lesson starts at once instead of a sentence to the tutor; without his answer the card only asks. Shows
 * nothing when the core has nothing to say (no answer needed that day, or an error).
 */
export function VorlesungHeute({ steuerung = freiSteuerung }: { steuerung?: Pick<FreiSteuerung, "zustand" | "abonniere"> } = {}) {
  const [daten, setDaten] = useState<Daten | null>(null);
  const aktivRef = useRef(true);
  useEffect(() => {
    aktivRef.current = true;
    return () => {
      aktivRef.current = false;
    };
  }, []);
  const laden = useCallback(() => {
    void (async () => vorlesungHeute())().then(
      (d) => {
        if (aktivRef.current) setDaten(d);
      },
      () => {
        if (aktivRef.current) setDaten(null);
      },
    );
  }, []);
  useEffect(laden, [laden]);
  useNachVerlauf(laden);
  // Also reload when a free Tutor turn finishes (on Home without a watched whiteboard useNachVerlauf does not fire, #1742).
  useEffect(() => {
    const start = steuerung.zustand();
    let warLaufend = start.frage !== null;
    let verlaufLen = start.stand?.verlauf.length ?? null;
    return steuerung.abonniere(() => {
      const z = steuerung.zustand();
      const laeuftJetzt = z.frage !== null;
      const lenJetzt = z.stand?.verlauf.length ?? null;
      const beendet = warLaufend && !laeuftJetzt;
      const neuerBeitrag = verlaufLen !== null && lenJetzt !== null && lenJetzt > verlaufLen;
      warLaufend = laeuftJetzt;
      if (lenJetzt !== null) verlaufLen = lenJetzt;
      if (beendet || neuerBeitrag) laden();
    });
  }, [steuerung, laden]);
  if (!daten) return null;
  if (!daten.gesagt) {
    return (
      <div className="heute-vorlesung" data-testid="vorlesung-heute">
        <p>Was war heute in der Vorlesung dran?</p>
        <button type="button" className="heute-schluss-knopf" onClick={() => void freiSteuerung.frage(VORLESUNG_FRAGE, kontext(null))}>
          Dem Tutor sagen
        </button>
      </div>
    );
  }
  if (daten.punkte.length === 0) return null;
  return (
    <div className="heute-vorlesung" data-testid="vorlesung-heute">
      <p>
        Heute in der Vorlesung
        <small data-testid="vorlesung-quelle"> ({daten.quelle === "aufnahme" ? "aus der Aufnahme" : "nach deiner Angabe"}
        {daten.offene_marker > 0 ? `, ${daten.offene_marker} Marker offen` : ""})</small>
      </p>
      <ul>
        {daten.punkte.map((p) => (
          <li key={p.thema}>
            <span>
              <strong>{p.titel}</strong>: {p.zeile}
            </span>
            <button type="button" className="heute-schluss-knopf" onClick={() => lektionFenster.oeffne({ cortex: p.cortex, was: p.titel, seite: "start" })}>
              Lektion starten
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
