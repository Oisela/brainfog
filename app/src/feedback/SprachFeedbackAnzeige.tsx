import { useEffect, useState, useSyncExternalStore } from "react";
import { useStatusPlatz } from "../layout/statusPlatz";
import { istMarkeTaste, istTextfeld } from "../layout/tastatur";
import { MikrofonPegel } from "../sprache/MikrofonPegel";
import { beobachteFeedback, feedbackLage } from "./anfrage";
import { FEEDBACK_UI } from "./markierung";
import { MAX_MS, mmss, sprachFeedback } from "./sprachFeedback";

/**
 * "Aufnahme läuft" with the running time and a stop button, in the bottom right corner of every
 * view while a voice feedback records (SF1). Part of the feedback UI: clicks on it are no trace
 * lines and the screenshot leaves it out.
 */
export function SprachFeedbackAnzeige({ sf = sprachFeedback }: { sf?: typeof sprachFeedback }) {
  const z = useSyncExternalStore(sf.abonniere, sf.zustand);
  const { bereit } = useSyncExternalStore(beobachteFeedback, feedbackLage);
  const [, tick] = useState(0);
  const imKopf = useStatusPlatz();

  useEffect(() => {
    if (bereit) void sf.rette();
  }, [bereit, sf]);

  useEffect(() => {
    if (z.phase !== "laeuft") return;
    const uhr = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(uhr);
  }, [z.phase]);

  useEffect(() => {
    if (z.phase !== "laeuft") return;
    const onTaste = (e: KeyboardEvent) => {
      if (e.repeat || e.defaultPrevented || istTextfeld(e.target)) return;
      if (!istMarkeTaste(e)) return;
      e.preventDefault();
      sf.marke();
    };
    window.addEventListener("keydown", onTaste);
    return () => window.removeEventListener("keydown", onTaste);
  }, [z.phase, sf]);

  if (z.phase === "ruhe" && !z.meldung) return null;
  // The header bar shows the running recording (SL1); the corner keeps it only without a header.
  if (z.phase === "laeuft" && imKopf) return null;
  const ui = { [FEEDBACK_UI]: "" };
  const sek = z.seit === null ? 0 : Math.floor((Date.now() - z.seit) / 1000);

  return (
    <div className="sprach-feedback" role="status" data-testid="sprach-feedback" {...ui}>
      {z.phase === "startet" && <span>Mikrofon startet …</span>}
      {z.phase === "laeuft" && (
        <>
          <span className="sprach-feedback-punkt" aria-hidden="true" />
          <span>
            Aufnahme läuft <span className="sprach-feedback-zeit">{mmss(sek)}</span>
            <span className="gedaempft"> / {mmss(MAX_MS / 1000)}</span>
          </span>
          <MikrofonPegel />
          <button type="button" onClick={() => sf.marke()}>
            Marke{z.marken ? ` (${z.marken})` : ""} <kbd>Alt+⇧+M</kbd>
          </button>
          <button type="button" className="primaer" onClick={() => void sf.stoppe()}>
            Stopp
          </button>
          <button type="button" title="Aufnahme verwerfen" onClick={() => void sf.breche()}>
            Verwerfen
          </button>
        </>
      )}
      {z.phase === "speichert" && <span>Wird aufgeschrieben und gespeichert …</span>}
      {z.phase === "ruhe" && z.meldung && (
        <span className={z.meldung.art === "fehler" ? "sprach-feedback-fehler" : undefined}>{z.meldung.text}</span>
      )}
    </div>
  );
}
