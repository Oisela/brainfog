import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { autoSyncStand, beiAutoSync, type AutoStand } from "../api";
import { syncJetzt } from "../einstellungen/befehle";
import { fehlerText, zeitpunktText } from "../einstellungen/meldungen";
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
  const [popoverOrt, setPopoverOrt] = useState({ top: 48, right: 12 });
  const [assistentOffen, setAssistentOffen] = useState(false);
  const [konflikteOffen, setKonflikteOffen] = useState(false);
  // Manual git sync in flight: its outcome arrives as an auto-sync event (`Botschaft::NachHand`).
  const [gitLaeuft, setGitLaeuft] = useState(false);
  // Error shown locally when auto-sync is off (the backend sends only `aus`, no error event).
  const [gitFehler, setGitFehler] = useState<string | null>(null);
  const [konfigFehler, setKonfigFehler] = useState<string | null>(null);
  // Guards a double click within one render tick, before `gitLaeuft` disables the button.
  const gitLaeuftRef = useRef(false);
  const lebtRef = useRef(true);
  const assistentLaedtRef = useRef(false);
  const knopfRef = useRef<HTMLButtonElement>(null);
  // Re-renders the "heute 08:12" of the last sync after midnight; once a minute is plenty.
  const [jetzt, setJetzt] = useState(() => new Date());

  useEffect(() => {
    lebtRef.current = true;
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
      if (s.art !== "aus") setGitFehler(null);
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
    if (!syncV2Store.zustand().konfigAntwort) {
      void syncV2Store.konfigLaden();
    }
    const uhr = window.setInterval(() => setJetzt(new Date()), 60_000);
    return () => {
      lebt = false;
      lebtRef.current = false;
      aufhoeren?.();
      window.clearInterval(uhr);
    };
  }, []);

  const v2Aktiv = v2.konfigAntwort !== null && v2.konfigAntwort.konfig.ziel !== "aus";
  useEffect(() => {
    if (v2Aktiv) setGitFehler(null);
  }, [v2Aktiv]);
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
  } else if (gitFehler) {
    z = { text: "Sync-Fehler", titel: gitFehler, art: "fehler" };
  } else {
    z = gitZeichen ?? { text: "Sync einrichten", titel: "Sync v2 einrichten.", art: "ruhig" };
  }
  if (gitLaeuft && !v2Aktiv) z = { ...z, text: "Gleicht ab …", art: "laeuft" };
  const kannJetzt = v2Aktiv || gitZeichen !== null;
  const zuletzt = v2Aktiv && v2.zuletzt ? ` Zuletzt abgeglichen ${zeitpunktText(v2.zuletzt, jetzt)}.` : "";
  // A paused Sync v2 does not sync (like "Jetzt abgleichen" in the popover); a conflict opens its dialog.
  const v2Konflikt = v2Aktiv && !v2.pausiert && v2.stand === "konflikt";
  const jetztGesperrt = z.art === "laeuft" || (v2Aktiv && v2.pausiert);
  const klickHinweis = jetztGesperrt || v2Konflikt ? "" : " Klicken: jetzt abgleichen.";

  /** #3119: one click syncs at once, through the same paths as the popover and the settings. */
  function jetztAbgleichen() {
    if (v2Konflikt) {
      setKonflikteOffen(true);
      return;
    }
    if (v2Aktiv) {
      void syncV2Store.jetztAbgleichen();
      return;
    }
    if (gitLaeuftRef.current) return;
    gitLaeuftRef.current = true;
    setGitFehler(null);
    setGitLaeuft(true);
    syncJetzt()
      .catch((e) => {
        // Usually the auto-sync event that follows shows the failure. With auto-sync switched off
        // the backend only sends `aus` (sicherung.rs, `nach_hand`), so show it here instead of
        // calling meldeAppFehler (tauriCore.ts already logs the rejected invoke).
        if (stand?.art === "aus") setGitFehler(fehlerText(e));
      })
      .finally(() => {
        gitLaeuftRef.current = false;
        setGitLaeuft(false);
      });
  }

  useEffect(() => {
    if (!popoverOffen) {
      setKonfigFehler(null);
      return;
    }
    const platziere = () => {
      const r = knopfRef.current?.getBoundingClientRect();
      if (!r) return;
      setPopoverOrt({ top: r.bottom + 8, right: Math.max(8, window.innerWidth - r.right) });
    };
    platziere();
    window.addEventListener("resize", platziere);
    return () => window.removeEventListener("resize", platziere);
  }, [popoverOffen]);

  function schliessePopover() {
    setPopoverOffen(false);
    knopfRef.current?.focus();
  }

  async function oeffneAssistent() {
    if (assistentLaedtRef.current) return;
    assistentLaedtRef.current = true;
    setKonfigFehler(null);
    let geladen = null;
    try {
      geladen = await syncV2Store.konfigLaden();
    } finally {
      assistentLaedtRef.current = false;
    }
    if (!lebtRef.current) return;
    if (!geladen && !syncV2Store.zustand().konfigAntwort) {
      setKonfigFehler("Sync-Konfiguration ließ sich nicht laden. Bitte erneut versuchen.");
      return;
    }
    setPopoverOffen(false);
    setAssistentOffen(true);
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
        <svg className="sync-punkt" viewBox="0 0 10 10" width={9} height={9} aria-hidden="true">
          <circle cx="5" cy="5" r="3.5" />
        </svg>
        {!schmal && <span className="sync-text">{z.text}</span>}
      </button>
      {kannJetzt && (
        <button
          type="button"
          className={`sync-jetzt ${z.art}`}
          aria-label={v2Konflikt ? "Sync-Konflikte lösen" : "Jetzt abgleichen"}
          title={`${z.text}. ${z.titel}${zuletzt}${klickHinweis}`}
          data-testid="sync-jetzt"
          disabled={jetztGesperrt}
          onClick={jetztAbgleichen}
        >
          {/* A cloud, not circling arrows: those already mean "Karten wiederholen" in the header. */}
          <svg viewBox="0 0 24 24" width={17} height={17} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M7 19a4.5 4.5 0 0 1-.7-8.95A6 6 0 0 1 17.7 9.1 4.5 4.5 0 0 1 17 19H7Z" />
            <path d="M12 16.5v-5M9.8 13.7 12 11.5l2.2 2.2" />
          </svg>
        </button>
      )}

      {popoverOffen &&
        createPortal(
          <SyncPopover
            eingerichtet={v2Aktiv}
            gitStatus={v2Aktiv ? null : gitZeichen}
            style={{ top: popoverOrt.top, right: popoverOrt.right }}
            stand={v2.stand}
            pausiert={v2.pausiert}
            fortschritt={v2.fortschritt}
            letzteDateien={v2.letzteDateien}
            konflikte={v2.konflikte}
            zuletzt={v2.zuletzt}
            fehler={v2Aktiv ? v2.fehler : konfigFehler}
            onJetztAbgleichen={() => void syncV2Store.jetztAbgleichen()}
            onPauseToggle={() => syncV2Store.togglePause()}
            onKonfliktLoesen={() => {
              setPopoverOffen(false);
              setKonflikteOffen(true);
            }}
            onEinrichten={() => void oeffneAssistent()}
            onSchliessen={schliessePopover}
          />,
          document.body,
        )}

      {assistentOffen && (
        <SyncAssistent
          portal
          initial={v2.konfigAntwort}
          onGespeichert={(antwort) => syncV2Store.setzeKonfigAntwort(antwort, true)}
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
