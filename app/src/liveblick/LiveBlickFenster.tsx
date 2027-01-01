import { useCallback, useEffect, useRef, useState } from "react";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { fehlerText } from "../einstellungen/meldungen";
import { LiveBlickAnschluss, speicherePngDatei } from "./LiveBlickAnschluss";
import { SchreibblattFenster } from "./SchreibblattFenster";
import { liveblickFrame } from "./api";
import {
  LIVEBLICK_KANAL_NAME,
  ladeLiveBlickEinstellungen,
  type LiveBlickNachricht,
} from "./einstellungen";

/** Detached `"liveblick"` window (`index.html#liveblick`). */
export function LiveBlickFenster() {
  const [sprache] = useAppSprache();
  const [wahlOffen, setWahlOffen] = useState(false);

  return (
    <main className="liveblick-fenster" aria-label={uebersetze(sprache, "Live-Blick", "Live View")}>
      <LiveBlickAnschluss
        eigenesFenster
        wahlOffen={wahlOffen}
        streifenOffen
        onWahlOeffnen={() => setWahlOffen(true)}
        onWahlSchliessen={() => setWahlOffen(false)}
      />
    </main>
  );
}

/** Detached `"schreibblatt"` window (`index.html#schreibblatt`). */
export function SchreibblattDetached() {
  const [sprache] = useAppSprache();
  const [fehler, setFehler] = useState<string | null>(null);
  const kanalRef = useRef<BroadcastChannel | null>(null);
  const letzterRef = useRef<string | null>(null);
  const timerRef = useRef<number | null>(null);
  const ticksRef = useRef(0);
  const frameLaufRef = useRef(0);
  const lebtRef = useRef(true);

  const loescheTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    lebtRef.current = true;
    if (typeof BroadcastChannel !== "undefined") {
      const kanal = new BroadcastChannel(LIVEBLICK_KANAL_NAME);
      kanalRef.current = kanal;
      return () => {
        lebtRef.current = false;
        frameLaufRef.current += 1;
        loescheTimer();
        kanal.close();
        kanalRef.current = null;
      };
    }
    return () => {
      lebtRef.current = false;
      frameLaufRef.current += 1;
      loescheTimer();
    };
  }, [loescheTimer]);

  const sendeFrame = useCallback(
    async (pngUrl: string) => {
      const lauf = ++frameLaufRef.current;
      loescheTimer();
      letzterRef.current = pngUrl;
      ticksRef.current = 0;
      const schrittMs = Math.max(
        250,
        Math.round((ladeLiveBlickEinstellungen().pauseSekunden * 1000) / 2),
      );

      const pruefe = async (istTick: boolean) => {
        if (!lebtRef.current || lauf !== frameLaufRef.current || !letzterRef.current) return;
        try {
          const stand = await liveblickFrame(letzterRef.current, false);
          if (!lebtRef.current || lauf !== frameLaufRef.current) return;
          setFehler(null);
          kanalRef.current?.postMessage({ art: "status", stand } satisfies LiveBlickNachricht);
          if (stand.status === "schreibt" && !stand.pausiert && ticksRef.current < 2) {
            ticksRef.current = istTick ? ticksRef.current + 1 : 1;
            loescheTimer();
            timerRef.current = window.setTimeout(() => {
              void pruefe(true);
            }, schrittMs);
          }
        } catch (e) {
          if (lebtRef.current && lauf === frameLaufRef.current) setFehler(fehlerText(e));
        }
      };

      await pruefe(false);
    },
    [loescheTimer],
  );

  return (
    <main className="liveblick-fenster" aria-label={uebersetze(sprache, "Schreibblatt", "Writing pad")}>
      {fehler && (
        <p className="fehler" role="alert">
          {fehler}
        </p>
      )}
      <SchreibblattFenster
        onFrame={(url) => void sendeFrame(url)}
        onExport={(url) => speicherePngDatei(url)}
      />
    </main>
  );
}
