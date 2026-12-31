import { useEffect, useState, useSyncExternalStore } from "react";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { useKopfVerdeckt, useStatusPlatz } from "../layout/statusPlatz";
import { istImeKomposition, istMarkeTaste } from "../layout/tastatur";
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
  const [sprache] = useAppSprache();
  const z = useSyncExternalStore(sf.abonniere, sf.zustand);
  const { bereit } = useSyncExternalStore(beobachteFeedback, feedbackLage);
  const [, tick] = useState(0);
  const imKopf = useStatusPlatz();
  const aktiv = z.phase !== "ruhe" || !!z.meldung;
  const kopfVerdeckt = useKopfVerdeckt(!!imKopf && aktiv);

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
      if (e.repeat || e.defaultPrevented || istImeKomposition(e)) return;
      if (!istMarkeTaste(e)) return;
      e.preventDefault();
      e.stopPropagation();
      sf.marke();
    };
    // Capture phase so stopPropagation in dialogs, editors, or stage overlays never swallows Alt+K (FB3460).
    window.addEventListener("keydown", onTaste, true);
    return () => window.removeEventListener("keydown", onTaste, true);
  }, [z.phase, sf]);

  if (!aktiv) return null;
  // The header bar shows all voice feedback states when visible (SL1, #3046); keep the corner when missing or covered.
  if (imKopf && !kopfVerdeckt) return null;
  const ui = { [FEEDBACK_UI]: "" };
  const sek = z.seit === null ? 0 : Math.floor((Date.now() - z.seit) / 1000);

  return (
    <div className="sprach-feedback" role="status" data-testid="sprach-feedback" {...ui}>
      {z.phase === "startet" && <span>{uebersetze(sprache, "Mikrofon startet …", "Starting microphone …")}</span>}
      {z.phase === "laeuft" && (
        <>
          <span className="sprach-feedback-punkt" aria-hidden="true" />
          <span>
            {uebersetze(sprache, "Aufnahme läuft", "Recording")}{" "}
            <span className="sprach-feedback-zeit">{mmss(sek)}</span>
            <span className="gedaempft"> / {mmss(MAX_MS / 1000)}</span>
          </span>
          <MikrofonPegel />
          <button type="button" onClick={() => sf.marke()}>
            {uebersetze(sprache, "Marke", "Marker")}
            {z.marken ? ` (${z.marken})` : ""} <kbd>Alt+K</kbd>
          </button>
          <button type="button" className="primaer" onClick={() => void sf.stoppe()}>
            {uebersetze(sprache, "Stopp", "Stop")}
          </button>
          <button
            type="button"
            title={uebersetze(sprache, "Aufnahme verwerfen", "Discard recording")}
            onClick={() => void sf.breche()}
          >
            {uebersetze(sprache, "Verwerfen", "Discard")}
          </button>
        </>
      )}
      {z.phase === "speichert" && (
        <span>{uebersetze(sprache, "Wird aufgeschrieben und gespeichert …", "Transcribing and saving …")}</span>
      )}
      {z.phase === "ruhe" && z.meldung && (
        <span className={z.meldung.art === "fehler" ? "sprach-feedback-fehler" : undefined}>{z.meldung.text}</span>
      )}
    </div>
  );
}
