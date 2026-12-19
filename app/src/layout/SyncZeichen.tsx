import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { autoSyncStand, beiAutoSync, type AutoStand } from "../api";
import { meldeAppFehler } from "../feedback/konsole";
import { KonfliktDialog } from "../sync/KonfliktDialog";
import { syncV2Store } from "../sync/store";
import { SyncAssistent } from "../sync/SyncAssistent";
import { SyncPopover } from "../sync/SyncPopover";
import { zeichenFuer, type Zeichen } from "./syncZeichenText";

/** Quiet button in the header: shows Git auto-sync / Sync v2 status and opens SyncPopover. */
export function SyncZeichen({ schmal }: { schmal: boolean }) {
  const [stand, setStand] = useState<AutoStand | null>(null);
  const v2 = useSyncExternalStore(syncV2Store.abonniere, syncV2Store.zustand);
  const [popoverOffen, setPopoverOffen] = useState(false);
  const [assistentOffen, setAssistentOffen] = useState(false);
  const [konflikteOffen, setKonflikteOffen] = useState(false);
  const knopfRef = useRef<HTMLButtonElement>(null);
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
    void syncV2Store.konfigLaden();
    const uhr = window.setInterval(() => setJetzt(new Date()), 60_000);
    return () => {
      lebt = false;
      aufhoeren?.();
      window.clearInterval(uhr);
    };
  }, []);

  const v2Aktiv = v2.konfigAntwort !== null && v2.konfigAntwort.konfig.ziel !== "aus";
  const gitZeichen = zeichenFuer(stand, jetzt);

  let z: Zeichen;
  if (v2Aktiv) {
    if (v2.pausiert) {
      z = { text: "Sync pausiert", titel: "Sync v2 ist pausiert.", art: "ruhig" };
    } else if (v2.stand === "konflikt") {
      const n = v2.konflikte.length;
      z = {
        text: n === 1 ? "Konflikt in 1 Datei" : `Konflikt in ${n} Dateien`,
        titel: "Klicken, um Sync-Konflikte zu lösen.",
        art: "warnung",
      };
    } else if (v2.stand === "fehler") {
      z = { text: "Sync-Fehler", titel: v2.fehler ?? "Sync v2 fehlgeschlagen.", art: "fehler" };
    } else if (v2.stand === "laeuft") {
      z = { text: "Gleicht ab …", titel: "Sync v2 gleicht ab.", art: "laeuft" };
    } else if (v2.stand === "offline") {
      z = {
        text: "Offline · gleicht später ab",
        titel: v2.fehler ?? "Keine Verbindung zum Sync-Ziel.",
        art: "ruhig",
      };
    } else {
      z = gitZeichen ?? { text: "Synchron", titel: "Sync v2 ist aktiv.", art: "ruhig" };
    }
  } else {
    z = gitZeichen ?? { text: "Sync einrichten", titel: "Sync v2 einrichten.", art: "ruhig" };
  }

  function schliessePopover() {
    setPopoverOffen(false);
    knopfRef.current?.focus();
  }

  return (
    <div className="sync-zeichen-wrap">
      <button
        ref={knopfRef}
        type="button"
        className={`sync-zeichen ${z.art}${!gitZeichen && !v2Aktiv ? " offen" : ""}`}
        aria-label={z.text}
        aria-expanded={popoverOffen}
        aria-haspopup="dialog"
        title={schmal ? `${z.text}. ${z.titel}` : z.titel}
        data-testid="sync-zeichen"
        onClick={() => setPopoverOffen((o) => !o)}
      >
        <span className="sync-punkt" aria-hidden="true" />
        {!schmal && <span className="sync-text">{z.text}</span>}
      </button>

      {popoverOffen && (
        <SyncPopover
          eingerichtet={v2Aktiv}
          stand={v2.stand}
          pausiert={v2.pausiert}
          fortschritt={v2.fortschritt}
          letzteDateien={v2.letzteDateien}
          konflikte={v2.konflikte}
          zuletzt={v2.zuletzt}
          fehler={v2.fehler}
          onJetztAbgleichen={() => void syncV2Store.jetztAbgleichen()}
          onPauseToggle={() => syncV2Store.togglePause()}
          onKonfliktLoesen={() => {
            setPopoverOffen(false);
            setKonflikteOffen(true);
          }}
          onEinrichten={() => {
            setPopoverOffen(false);
            setAssistentOffen(true);
          }}
          onSchliessen={schliessePopover}
        />
      )}

      {assistentOffen && (
        <SyncAssistent
          portal
          initial={v2.konfigAntwort}
          onGespeichert={(antwort) => syncV2Store.setzeKonfigAntwort(antwort)}
          onSchliessen={() => setAssistentOffen(false)}
        />
      )}

      {konflikteOffen && (
        <KonfliktDialog
          portal
          konflikte={v2.konflikte}
          onGeloest={(pfad) => syncV2Store.konfliktAlsGeloestEntfernen(pfad)}
          onSchliessen={() => setKonflikteOffen(false)}
        />
      )}
    </div>
  );
}
