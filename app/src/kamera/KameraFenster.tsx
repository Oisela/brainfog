import { useEffect, useRef } from "react";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { KameraAnschluss } from "./KameraAnschluss";
import { KAMERA_KANAL_NAME, type KameraBildNachricht } from "./einstellungen";

/**
 * Detached `"kamera"` window entry (`index.html#kamera`).
 * Shares captured frames that were not already forwarded to Gemini Live back to the main window
 * over `BroadcastChannel("brainfog-kamera")`.
 */
export function KameraFenster() {
  const [sprache] = useAppSprache();
  const kanalRef = useRef<BroadcastChannel | null>(null);

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const kanal = new BroadcastChannel(KAMERA_KANAL_NAME);
    kanalRef.current = kanal;
    return () => {
      kanal.close();
      kanalRef.current = null;
    };
  }, []);

  function weiterleiten(nachricht: KameraBildNachricht) {
    if (!nachricht.anLiveGesendet) {
      kanalRef.current?.postMessage(nachricht);
    }
  }

  return (
    <main className="kamera-fenster" aria-label={uebersetze(sprache, "Whiteboard-Kamera", "Whiteboard camera")}>
      <KameraAnschluss eigenesFenster onBildGesendet={weiterleiten} />
    </main>
  );
}
