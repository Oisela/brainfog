import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Dialog } from "../design/Dialog";
import { lernpauseMerken, pomodoroLesen, type PomodoroLaengen } from "../einstellungen/befehle";
import { pausenErfolg, type PausenErfolg } from "./erfolg";
import { lerntGerade, regung } from "./lernt";
import { MAX_SCHRITT_MS, restText, schritt, START, type Laengen, type Uhr } from "./uhr";
import "./pausen.css";

const TAKT_MS = 1000;
const REGUNGEN = ["keydown", "pointerdown", "pointermove", "wheel"] as const;

function alsLaengen(l: PomodoroLaengen): Laengen | null {
  return l.an ? { arbeitMs: l.arbeit_min * 60_000, pauseMs: l.pause_min * 60_000 } : null;
}

/** Hidden or in the background the clock stands: it runs only with the eyes on the app. */
function siehtHin(): boolean {
  return document.visibilityState === "visible" && document.hasFocus();
}

interface Props {
  /** Something else needs the screen now (the feedback dialog): the clock waits. */
  gesperrt: boolean;
}

/**
 * Counts real learning in the background, nothing of it is visible, and darkens the screen for a
 * break when the work phase is over. Lives in the shell, so it does not care which view or mode
 * is underneath. While a break shows it takes every key, so nothing underneath reacts: Esc ends
 * the break and not focus mode, Enter does not send an answer.
 */
export function PausenUhr({ gesperrt }: Props) {
  const [uhr, setUhr] = useState<Uhr>(START);
  const uhrRef = useRef(uhr);
  const arbeitsbeginn = useRef(0);
  const [erfolg, setErfolg] = useState<PausenErfolg | "fehler" | null>(null);
  const inPause = uhr.phase === "pause";
  const laengen = useRef<Laengen | null>(null);
  const gesperrtRef = useRef(gesperrt);
  gesperrtRef.current = gesperrt;
  const flaeche = useRef<HTMLDivElement>(null);

  function setze(neu: Uhr) {
    const alt = uhrRef.current;
    uhrRef.current = neu;
    // During work nothing is drawn, so a whole phase passes without a render.
    if (alt.phase === "pause" || neu.phase === "pause") setUhr(neu);
    if (alt.phase === "pause" && neu.phase === "arbeit") {
      const sekunden = Math.round((alt.vorbeiMs + TAKT_MS) / 1000);
      lernpauseMerken(sekunden).catch(() => {});
    }
  }

  useEffect(() => {
    const lade = () =>
      pomodoroLesen().then(
        (l) => {
          laengen.current = alsLaengen(l);
        },
        () => {},
      );
    void lade();
    let letzter = Date.now();
    let lernte = false;
    const takt = window.setInterval(() => {
      const jetzt = Date.now();
      const dt = Math.max(0, jetzt - letzter);
      letzter = jetzt;
      const lernt = !gesperrtRef.current && siehtHin() && lerntGerade(jetzt);
      // Settings change in another view, so a new start of learning is the moment to read them.
      if (lernt && !lernte) void lade();
      lernte = lernt;
      const alt = uhrRef.current;
      const neu = schritt(alt, dt, lernt, laengen.current);
      if (alt.phase === "arbeit" && alt.arbeitMs === 0 && neu.phase === "arbeit" && neu.arbeitMs > 0) {
        arbeitsbeginn.current = jetzt - Math.min(dt, MAX_SCHRITT_MS);
      }
      setze(neu);
    }, TAKT_MS);
    return () => window.clearInterval(takt);
  }, []);

  useEffect(() => {
    const melde = () => regung();
    for (const art of REGUNGEN) window.addEventListener(art, melde, { capture: true, passive: true });
    return () => {
      for (const art of REGUNGEN) window.removeEventListener(art, melde, { capture: true });
    };
  }, []);

  useEffect(() => {
    if (!inPause) {
      setErfolg(null);
      return;
    }
    let aktiv = true;
    void pausenErfolg(arbeitsbeginn.current).then(
      (daten) => {
        if (aktiv) setErfolg(daten);
      },
      () => {
        if (aktiv) setErfolg("fehler");
      },
    );
    return () => {
      aktiv = false;
    };
  }, [inPause]);

  if (uhr.phase !== "pause") return null;
  const pauseMs = laengen.current?.pauseMs ?? 0;
  const daten = erfolg === "fehler" ? null : erfolg;
  const anteil = daten && daten.gesamt > 0 ? (daten.allein / daten.gesamt) * 100 : 0;
  return (
    <Dialog
      ref={flaeche}
      portal
      schleier={false}
      fangTasten
      className="pause-flaeche"
      label="Pause"
      data-testid="pause-flaeche"
      fokusAuf={flaeche}
      onClick={() => setze(START)}
      onSchliessen={() => setze(START)}
    >
      <p className="pause-rest" role="timer" aria-live="off">
        Pause · noch {restText(pauseMs - uhr.vorbeiMs)}
      </p>
      <div role="status" className="pause-erfolg">
        {daten && (
          <>
            <div className="pause-ring" style={{ "--pause-anteil": `${anteil}%` } as CSSProperties}>
              <div>
                <strong>{daten.allein}</strong>
                <span>allein heute</span>
              </div>
            </div>
            <p className="pause-satz">{daten.satz ?? "Zeit zum Durchatmen."}</p>
          </>
        )}
        {erfolg === "fehler" && <p className="pause-satz">Dein Fortschritt konnte gerade nicht geladen werden.</p>}
      </div>
      <button type="button" className="pause-knopf">
        Pause beenden
        <kbd>Esc</kbd>
      </button>
    </Dialog>
  );
}
