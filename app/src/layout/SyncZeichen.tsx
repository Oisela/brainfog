import { useEffect, useState } from "react";
import { autoSyncStand, beiAutoSync, type AutoStand } from "../api";
import { meldeAppFehler } from "../feedback/konsole";
import { zeichenFuer } from "./syncZeichenText";

/** Quiet line at the foot of the sidebar: where the automatic sync stands. */
export function SyncZeichen({ schmal }: { schmal: boolean }) {
  const [stand, setStand] = useState<AutoStand | null>(null);
  // Re-renders the "heute 08:12" of the last sync after midnight; once a minute is plenty.
  const [jetzt, setJetzt] = useState(() => new Date());
  useEffect(() => {
    let lebt = true;
    let aufhoeren: (() => void) | null = null;
    // Listen first, then ask: a state that comes in between is not lost.
    let letzterSyncFehler: string | null = null;
    const uebernehme = (s: AutoStand) => {
      if (!lebt) return;
      if (s.art === "fehler" && s.text !== letzterSyncFehler) {
        letzterSyncFehler = s.text;
        meldeAppFehler("sync", s.text);
      } else if (s.art === "konflikt") {
        const msg = `Konflikt: ${s.dateien.join(", ")}`;
        if (msg !== letzterSyncFehler) {
          letzterSyncFehler = msg;
          meldeAppFehler("sync", msg);
        }
      } else if (s.art !== "fehler") {
        letzterSyncFehler = null;
      }
      setStand(s);
    };
    beiAutoSync(uebernehme).then(
      (stop) => (lebt ? (aufhoeren = stop) : stop()),
      () => {},
    );
    autoSyncStand().then(
      (s) => lebt && s && setStand((alt) => alt ?? s),
      () => {},
    );
    const uhr = window.setInterval(() => setJetzt(new Date()), 60_000);
    return () => {
      lebt = false;
      aufhoeren?.();
      window.clearInterval(uhr);
    };
  }, []);
  const z = zeichenFuer(stand, jetzt);
  if (!z) return null;
  return (
    <p
      className={`sync-zeichen ${z.art}`}
      role="status"
      aria-label={schmal ? z.text : undefined}
      title={schmal ? `${z.text}. ${z.titel}` : z.titel}
      data-testid="sync-zeichen"
    >
      <span className="sync-punkt" aria-hidden="true" />
      {!schmal && <span className="sync-text">{z.text}</span>}
    </p>
  );
}
