import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type MutableRefObject } from "react";
import { obersterDialog } from "../design/Dialog";
import { leseAppSprache, uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { fehlerText } from "../einstellungen/meldungen";
import {
  istLiveBlickMikroTaste,
  istLiveBlickSchauTaste,
  istLiveBlickStartTaste,
} from "../layout/tastatur";
import { leiste } from "../sprache/LeisteKnoepfe";
import { liveModus } from "../sprache/live";
import { BegleitStreifen } from "./BegleitStreifen";
import { quellenTextFuer, QuelleWahlDialog } from "./QuelleWahlDialog";
import { SchreibblattFenster } from "./SchreibblattFenster";
import {
  liveblickFensterOeffnen,
  liveblickFrame,
  liveblickPause,
  liveblickQuellen,
  liveblickSchauen,
  liveblickStarten,
  liveblickStatus,
  liveblickStoppen,
  type LiveStatus,
  type Modus,
  type Quelle,
  type QuelleInfo,
} from "./api";
import {
  LIVEBLICK_KANAL_NAME,
  ladeLiveBlickEinstellungen,
  type LiveBlickNachricht,
} from "./einstellungen";
import { uebungLiveBlick } from "./uebungBruecke";

export interface LiveBlickApi {
  quellen: typeof liveblickQuellen;
  starten: typeof liveblickStarten;
  stoppen: typeof liveblickStoppen;
  status: typeof liveblickStatus;
  pause: typeof liveblickPause;
  frame: typeof liveblickFrame;
  schauen: typeof liveblickSchauen;
  fensterOeffnen: typeof liveblickFensterOeffnen;
}

export const TAURI_LIVEBLICK_API: LiveBlickApi = {
  quellen: liveblickQuellen,
  starten: liveblickStarten,
  stoppen: liveblickStoppen,
  status: liveblickStatus,
  pause: liveblickPause,
  frame: liveblickFrame,
  schauen: liveblickSchauen,
  fensterOeffnen: liveblickFensterOeffnen,
};

export interface LiveBlickBlick {
  pngBase64: string;
  zeile: string;
  erzwungen: boolean;
  quelleTitel: string;
}

export interface LiveBlickAktionen {
  stoppen: () => Promise<void>;
  schauen: () => Promise<void>;
  beendetVonAussen: () => void;
}

export interface LiveBlickAnschlussProps {
  api?: LiveBlickApi;
  wahlOffen: boolean;
  streifenOffen: boolean;
  /** True inside the detached `#liveblick` window. */
  eigenesFenster?: boolean;
  /** True while the detached `#liveblick` window owns polling/auto-look. */
  abgeloest?: boolean;
  /** Latest tutor answer text shown inside the strip. */
  externeAntwort?: string | null;
  /** Reactive flag indicating whether the tutor is currently answering in the main window. */
  tutorAktiv?: boolean;
  tutorLaeuft?: () => boolean;
  actionsRef?: MutableRefObject<LiveBlickAktionen | null>;
  onWahlSchliessen: () => void;
  onWahlOeffnen: () => void;
  onQuelleWechsel?: (quelle: Quelle | null, vonAussen?: boolean) => void;
  onBlick?: (blick: LiveBlickBlick) => void;
  onFrage?: (text: string, pngBase64: string | null, quelleTitel: string) => void;
  onWhiteboard?: (pngBase64: string) => void;
  onAbgeloest?: () => void;
  onZurueck?: () => void;
  onSchreibblattOeffnen?: () => void;
  onBeendet?: () => void;
}

export function speicherePngDatei(pngUrl: string, name = "schreibblatt.png"): void {
  const link = document.createElement("a");
  link.href = pngUrl;
  link.download = name;
  link.click();
}

/**
 * Connects `QuelleWahlDialog`, `BegleitStreifen`, and inline `SchreibblattFenster` fallback
 * to `liveblick.rs`, with Boox polling, writing-pause stability ticks, and full cleanup.
 */
export function LiveBlickAnschluss({
  api = TAURI_LIVEBLICK_API,
  wahlOffen,
  streifenOffen,
  eigenesFenster = false,
  abgeloest = false,
  externeAntwort = null,
  tutorAktiv,
  tutorLaeuft,
  actionsRef,
  onWahlSchliessen,
  onWahlOeffnen,
  onQuelleWechsel,
  onBlick,
  onFrage,
  onWhiteboard,
  onAbgeloest,
  onZurueck,
  onSchreibblattOeffnen,
  onBeendet,
}: LiveBlickAnschlussProps) {
  const [sprache] = useAppSprache();
  const [quellen, setQuellen] = useState<QuelleInfo[] | null>(null);
  const [wahlFehler, setWahlFehler] = useState<string | null>(null);
  const [quelle, setQuelle] = useState<Quelle | null>(null);
  const [status, setStatus] = useState<LiveStatus>("still");
  const [pausiert, setPausiert] = useState(false);
  const [modus, setModus] = useState<Modus>("zuruf");
  const [tutorLaeuftRemote, setTutorLaeuftRemote] = useState(false);
  const [eingeklappt, setEingeklappt] = useState(false);
  const [vertikalDrehen, setVertikalDrehen] = useState(false);
  const [laden, setLaden] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [vorschauBase64, setVorschauBase64] = useState<string | null>(null);
  const [hinweisAntwort, setHinweisAntwort] = useState<string | null>(null);
  const [inlineBlatt, setInlineBlatt] = useState(false);

  const [vorlesenRemote, setVorlesenRemote] = useState(false);
  const [mikroRemote, setMikroRemote] = useState(false);

  const vorlesenLokal = useSyncExternalStore(
    leiste.abonniere,
    () => leiste.zustand().vorlesen,
    () => leiste.zustand().vorlesen,
  );
  const mikroLokal = useSyncExternalStore(
    liveModus.abonniere,
    () => liveModus.zustand().an,
    () => liveModus.zustand().an,
  );
  const vorlesenAn = eigenesFenster ? vorlesenRemote : vorlesenLokal;
  const mikroAn = eigenesFenster ? mikroRemote : mikroLokal;

  const apiRef = useRef(api);
  apiRef.current = api;
  const quelleRef = useRef(quelle);
  quelleRef.current = quelle;
  const abgeloestRef = useRef(abgeloest);
  abgeloestRef.current = abgeloest;
  const pausiertRef = useRef(pausiert);
  pausiertRef.current = pausiert;
  const modusRef = useRef(modus);
  modusRef.current = modus;
  const wahlOffenRef = useRef(wahlOffen);
  wahlOffenRef.current = wahlOffen;
  const vertikalRef = useRef(vertikalDrehen);
  vertikalRef.current = vertikalDrehen;
  const externeAntwortRef = useRef(externeAntwort);
  externeAntwortRef.current = externeAntwort;
  const onBlickRef = useRef(onBlick);
  onBlickRef.current = onBlick;
  const onQuelleWechselRef = useRef(onQuelleWechsel);
  onQuelleWechselRef.current = onQuelleWechsel;
  const onWahlOeffnenRef = useRef(onWahlOeffnen);
  onWahlOeffnenRef.current = onWahlOeffnen;
  const onWahlSchliessenRef = useRef(onWahlSchliessen);
  onWahlSchliessenRef.current = onWahlSchliessen;
  const onZurueckRef = useRef(onZurueck);
  onZurueckRef.current = onZurueck;
  const onSchreibblattOeffnenRef = useRef(onSchreibblattOeffnen);
  onSchreibblattOeffnenRef.current = onSchreibblattOeffnen;
  const onBeendetRef = useRef(onBeendet);
  onBeendetRef.current = onBeendet;
  const tutorLaeuftRef = useRef(tutorLaeuft);
  tutorLaeuftRef.current = tutorLaeuft;
  const tutorLaeuftRemoteRef = useRef(tutorLaeuftRemote);
  tutorLaeuftRemoteRef.current = tutorLaeuftRemote;
  const tutorBeschaeftigt = eigenesFenster ? tutorLaeuftRemote : (tutorAktiv ?? false);
  const tutorBeschaeftigtRef = useRef(tutorBeschaeftigt);
  tutorBeschaeftigtRef.current = tutorBeschaeftigt;

  const lebtRef = useRef(true);
  const sitzungRef = useRef(0);
  const frameLaufRef = useRef(0);
  const schauLaufRef = useRef(0);
  const beendetRef = useRef(false);
  const zurueckGesendetRef = useRef(false);
  const schauLaeuftRef = useRef(false);
  const pollLaeuftRef = useRef(false);
  const autoGerufenRef = useRef(false);
  const letzterFrameRef = useRef<string | null>(null);
  const stabilTimerRef = useRef<number | null>(null);
  const stabilTicksRef = useRef(0);
  const kanalRef = useRef<BroadcastChannel | null>(null);

  const loescheStabilTimer = useCallback(() => {
    if (stabilTimerRef.current !== null) {
      window.clearTimeout(stabilTimerRef.current);
      stabilTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    lebtRef.current = true;
    return () => {
      lebtRef.current = false;
      sitzungRef.current += 1;
      frameLaufRef.current += 1;
      schauLaufRef.current += 1;
      loescheStabilTimer();
    };
  }, [loescheStabilTimer]);

  const setzeZurueck = useCallback(() => {
    sitzungRef.current += 1;
    frameLaufRef.current += 1;
    schauLaufRef.current += 1;
    schauLaeuftRef.current = false;
    loescheStabilTimer();
    letzterFrameRef.current = null;
    stabilTicksRef.current = 0;
    autoGerufenRef.current = false;
    setQuelle(null);
    setStatus("still");
    setPausiert(false);
    setLaden(null);
    setFehler(null);
    setVorschauBase64(null);
    setHinweisAntwort(null);
    setInlineBlatt(false);
    if (!eigenesFenster) uebungLiveBlick.leere();
    onQuelleWechselRef.current?.(null);
  }, [eigenesFenster, loescheStabilTimer]);

  const startenRef = useRef<(q: Quelle, opt?: { ohneFenster?: boolean }) => Promise<boolean>>(async () => false);
  const sendeBlattFrameRef = useRef<(pngUrl: string) => Promise<void>>(async () => {});
  const beendenRef = useRef<() => Promise<void>>(async () => {});

  // Register the main-window Live-Blick host so a running exercise or embedded writing sheet can couple in one click.
  useEffect(() => {
    if (eigenesFenster) return;
    return uebungLiveBlick.registriereHost(
      () => {
        if (quelleRef.current !== null) {
          uebungLiveBlick.bindeQuelle(quelleRef.current);
          if (abgeloestRef.current) {
            void apiRef.current.fensterOeffnen("liveblick").catch((e) => {
              if (lebtRef.current) setFehler(fehlerText(e));
            });
          } else {
            onQuelleWechselRef.current?.(quelleRef.current);
          }
        } else {
          onWahlOeffnenRef.current();
        }
      },
      {
        starten: async (_wunsch, initialFrameUrl) => {
          const ok =
            quelleRef.current === "blatt"
              ? (uebungLiveBlick.bindeQuelle("blatt"), onQuelleWechselRef.current?.("blatt"), true)
              : await startenRef.current("blatt", { ohneFenster: true });
          if (!ok || !lebtRef.current) return false;
          await sendeBlattFrameRef.current(initialFrameUrl);
          return true;
        },
        frame: async (pngUrl) => {
          if (quelleRef.current !== "blatt" || !lebtRef.current) return;
          await sendeBlattFrameRef.current(pngUrl);
        },
        stoppen: async () => {
          if (quelleRef.current !== "blatt") {
            uebungLiveBlick.leere();
            return;
          }
          await beendenRef.current();
        },
      },
    );
  }, [eigenesFenster]);

  const warWahlOffenRef = useRef(wahlOffen);
  useEffect(() => {
    const warOffen = warWahlOffenRef.current;
    warWahlOffenRef.current = wahlOffen;
    if (!eigenesFenster && warOffen && !wahlOffen && quelleRef.current === null) {
      uebungLiveBlick.verwerfeVorgemerkt();
    }
  }, [eigenesFenster, wahlOffen]);

  // Inside the detached strip window, restore the active backend session on mount.
  useEffect(() => {
    if (!eigenesFenster) return;
    let lebt = true;
    const sitzung = sitzungRef.current;
    apiRef.current.status().then(
      (stand) => {
        if (!lebt || sitzung !== sitzungRef.current) return;
        setQuelle(stand.quelle);
        setStatus(stand.status);
        setPausiert(stand.pausiert);
        onQuelleWechselRef.current?.(stand.quelle);
      },
      (e) => {
        if (lebt && sitzung === sitzungRef.current) setFehler(fehlerText(e));
      },
    );
    return () => {
      lebt = false;
    };
  }, [eigenesFenster]);

  // Listen for cross-window status, mode, tutor busy state, answers, and lifecycle messages.
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const kanal = new BroadcastChannel(LIVEBLICK_KANAL_NAME);
    kanalRef.current = kanal;
    kanal.onmessage = (ev: MessageEvent<LiveBlickNachricht>) => {
      const msg = ev.data;
      if (!msg || typeof msg !== "object") return;
      if (msg.art === "status") {
        const vorher = quelleRef.current;
        setQuelle(msg.stand.quelle);
        setStatus(msg.stand.status);
        setPausiert(msg.stand.pausiert);
        if (!eigenesFenster) {
          if (msg.stand.quelle !== null) uebungLiveBlick.bindeQuelle(msg.stand.quelle);
          else uebungLiveBlick.leere();
        }
        if (msg.stand.quelle !== vorher) {
          onQuelleWechselRef.current?.(msg.stand.quelle, true);
        }
      } else if (msg.art === "modus") {
        setModus(msg.modus);
      } else if (eigenesFenster) {
        if (msg.art === "zustand") {
          setModus(msg.modus);
          setTutorLaeuftRemote(msg.tutorLaeuft);
          setVorlesenRemote(msg.vorlesen);
          setMikroRemote(msg.mikro);
          if (msg.antwort !== null) setHinweisAntwort(msg.antwort);
        } else if (msg.art === "sprache") {
          setVorlesenRemote(msg.vorlesen);
          setMikroRemote(msg.mikro);
        } else if (msg.art === "tutor_laeuft") {
          setTutorLaeuftRemote(msg.laeuft);
        } else if (msg.art === "antwort") {
          setHinweisAntwort(msg.text);
        } else if (msg.art === "beenden") {
          beendetRef.current = true;
          setzeZurueck();
        }
      } else if (msg.art === "hallo") {
        kanal.postMessage({
          art: "zustand",
          modus: modusRef.current,
          tutorLaeuft: tutorBeschaeftigtRef.current || Boolean(tutorLaeuftRef.current?.()),
          antwort: externeAntwortRef.current,
          vorlesen: leiste.zustand().vorlesen,
          mikro: liveModus.zustand().an,
        } satisfies LiveBlickNachricht);
      } else if (msg.art === "vorlesen") {
        if (leiste.zustand().vorlesen !== msg.an) {
          leiste.schalteVorlesen();
        } else {
          kanal.postMessage({
            art: "sprache",
            vorlesen: leiste.zustand().vorlesen,
            mikro: liveModus.zustand().an,
          } satisfies LiveBlickNachricht);
        }
      } else if (msg.art === "zurueck") {
        onZurueckRef.current?.();
      } else if (msg.art === "schreibblatt_oeffnen") {
        onSchreibblattOeffnenRef.current?.();
      }
    };
    if (eigenesFenster) {
      kanal.postMessage({ art: "hallo" } satisfies LiveBlickNachricht);
    }
    return () => {
      kanal.close();
      kanalRef.current = null;
    };
  }, [eigenesFenster, setzeZurueck]);

  // Keep the detached strip informed whenever the tutor starts or finishes answering.
  useEffect(() => {
    if (eigenesFenster || tutorAktiv === undefined) return;
    kanalRef.current?.postMessage({ art: "tutor_laeuft", laeuft: tutorAktiv } satisfies LiveBlickNachricht);
  }, [eigenesFenster, tutorAktiv]);

  // Keep the detached strip informed whenever reading-aloud or microphone state changes.
  useEffect(() => {
    if (eigenesFenster) return;
    kanalRef.current?.postMessage({
      art: "sprache",
      vorlesen: vorlesenLokal,
      mikro: mikroLokal,
    } satisfies LiveBlickNachricht);
  }, [eigenesFenster, vorlesenLokal, mikroLokal]);

  // Return ownership to the main window when the floating window closes via the system X.
  useEffect(() => {
    if (!eigenesFenster) return;
    const meldeZurueck = () => {
      if (beendetRef.current || zurueckGesendetRef.current) return;
      zurueckGesendetRef.current = true;
      kanalRef.current?.postMessage({ art: "zurueck" } satisfies LiveBlickNachricht);
    };
    window.addEventListener("pagehide", meldeZurueck);
    let aktiv = true;
    let unlisten: (() => void) | undefined;
    if ("__TAURI_INTERNALS__" in window) {
      void import("@tauri-apps/api/window")
        .then(({ getCurrentWindow }) => getCurrentWindow().onCloseRequested(() => meldeZurueck()))
        .then((fn) => {
          if (aktiv) unlisten = fn;
          else fn();
        })
        .catch(() => {});
    }
    return () => {
      aktiv = false;
      window.removeEventListener("pagehide", meldeZurueck);
      unlisten?.();
    };
  }, [eigenesFenster]);

  useEffect(() => {
    if (!wahlOffen) return;
    let lebt = true;
    setWahlFehler(null);
    setQuellen(null);
    apiRef.current.quellen().then(
      (liste) => {
        if (lebt) setQuellen(liste);
      },
      (e) => {
        if (lebt) {
          setQuellen([]);
          setWahlFehler(fehlerText(e));
        }
      },
    );
    return () => {
      lebt = false;
    };
  }, [wahlOffen]);

  const schauen = useCallback(async (erzwungen: boolean) => {
    const q = quelleRef.current;
    if (!q || pausiertRef.current || schauLaeuftRef.current) return;
    const beschaeftigt = eigenesFenster
      ? tutorLaeuftRemoteRef.current
      : Boolean(tutorLaeuftRef.current?.() ?? tutorBeschaeftigtRef.current);
    if (!erzwungen && beschaeftigt) return;
    const sitzung = sitzungRef.current;
    const schauLauf = ++schauLaufRef.current;
    schauLaeuftRef.current = true;
    setLaden(uebersetze(leseAppSprache(), "Prüft Ausschnitt …", "Checking region …"));
    setFehler(null);
    try {
      const ergebnis = await apiRef.current.schauen();
      if (!lebtRef.current || sitzung !== sitzungRef.current) return;
      setStatus("still");
      if (ergebnis.png_base64) {
        setVorschauBase64(ergebnis.png_base64);
        const blick: LiveBlickBlick = {
          pngBase64: ergebnis.png_base64,
          zeile: ergebnis.zeile,
          erzwungen,
          quelleTitel: quellenTextFuer(leseAppSprache())[q].name,
        };
        if (eigenesFenster) {
          kanalRef.current?.postMessage({ art: "blick", ...blick } satisfies LiveBlickNachricht);
        } else {
          onBlickRef.current?.(blick);
        }
      } else {
        setHinweisAntwort(ergebnis.zeile);
      }
    } catch (e) {
      if (lebtRef.current && sitzung === sitzungRef.current) setFehler(fehlerText(e));
    } finally {
      if (schauLauf === schauLaufRef.current) schauLaeuftRef.current = false;
      if (lebtRef.current && sitzung === sitzungRef.current && schauLauf === schauLaufRef.current) {
        setLaden(null);
      }
    }
  }, [eigenesFenster]);

  const beenden = useCallback(async () => {
    beendetRef.current = true;
    sitzungRef.current += 1;
    frameLaufRef.current += 1;
    schauLaufRef.current += 1;
    schauLaeuftRef.current = false;
    loescheStabilTimer();
    try {
      await apiRef.current.stoppen();
    } catch {
      // Clear local UI state even if backend session was already gone.
    }
    if (eigenesFenster) {
      kanalRef.current?.postMessage({ art: "beenden" } satisfies LiveBlickNachricht);
    }
    if (lebtRef.current) {
      setzeZurueck();
      onBeendetRef.current?.();
    }
  }, [eigenesFenster, loescheStabilTimer, setzeZurueck]);

  // Handle Ctrl+Alt+B/S/M locally when the floating window itself has focus (e.g. pure Wayland).
  useEffect(() => {
    if (!eigenesFenster) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (istLiveBlickStartTaste(e)) {
        e.preventDefault();
        if (quelleRef.current !== null) {
          void beenden();
        } else if (wahlOffenRef.current) {
          onWahlSchliessenRef.current();
        } else if (!obersterDialog()) {
          onWahlOeffnenRef.current();
        }
      } else if (istLiveBlickSchauTaste(e)) {
        if (quelleRef.current !== null && !obersterDialog()) {
          e.preventDefault();
          void schauen(true);
        }
      } else if (istLiveBlickMikroTaste(e)) {
        if (!obersterDialog()) {
          e.preventDefault();
          kanalRef.current?.postMessage({ art: "mikro" } satisfies LiveBlickNachricht);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [eigenesFenster, beenden, schauen]);

  useEffect(() => {
    if (!actionsRef) return;
    actionsRef.current = {
      stoppen: beenden,
      schauen: () => schauen(true),
      beendetVonAussen: setzeZurueck,
    };
    return () => {
      actionsRef.current = null;
    };
  }, [actionsRef, beenden, schauen, setzeZurueck]);

  // Boox folder polling (only while active, unpaused, and owned by this window).
  const pauseSekunden = ladeLiveBlickEinstellungen().pauseSekunden;
  useEffect(() => {
    if (quelle !== "boox" || pausiert || abgeloest) return;
    let lebt = true;
    const intervallMs = Math.max(1000, pauseSekunden * 1000);
    const id = window.setInterval(() => {
      if (pollLaeuftRef.current) return;
      pollLaeuftRef.current = true;
      apiRef.current.status().then(
        (stand) => {
          if (!lebt) return;
          setStatus(stand.status);
          setPausiert(stand.pausiert);
          setFehler(null);
        },
        (e) => {
          if (lebt) setFehler(fehlerText(e));
        },
      ).finally(() => {
        pollLaeuftRef.current = false;
      });
    }, intervallMs);
    return () => {
      lebt = false;
      window.clearInterval(id);
    };
  }, [quelle, pausiert, abgeloest, pauseSekunden]);

  // "Aufmerksam" mode looks automatically once when a new frame settles and the tutor is idle.
  useEffect(() => {
    if (status !== "neu_bereit" || modus !== "aufmerksam" || pausiert || abgeloest || !quelle) {
      autoGerufenRef.current = false;
      return;
    }
    const beschaeftigt = eigenesFenster
      ? tutorBeschaeftigt
      : Boolean(tutorLaeuftRef.current?.() ?? tutorBeschaeftigt);
    if (beschaeftigt) {
      autoGerufenRef.current = false;
      return;
    }
    if (autoGerufenRef.current) return;
    autoGerufenRef.current = true;
    void schauen(false);
  }, [status, modus, pausiert, abgeloest, quelle, eigenesFenster, tutorBeschaeftigt, schauen]);

  const sendeBlattFrame = useCallback(async (pngUrl: string) => {
    const sitzung = sitzungRef.current;
    const lauf = ++frameLaufRef.current;
    loescheStabilTimer();
    letzterFrameRef.current = pngUrl;
    stabilTicksRef.current = 0;
    if (pausiertRef.current) return;
    const schrittMs = Math.max(250, Math.round((ladeLiveBlickEinstellungen().pauseSekunden * 1000) / 2));

    const pruefe = async (istTick: boolean) => {
      if (
        !lebtRef.current ||
        lauf !== frameLaufRef.current ||
        sitzung !== sitzungRef.current ||
        pausiertRef.current ||
        !letzterFrameRef.current
      ) {
        return;
      }
      try {
        const stand = await apiRef.current.frame(letzterFrameRef.current, vertikalRef.current);
        if (
          !lebtRef.current ||
          lauf !== frameLaufRef.current ||
          sitzung !== sitzungRef.current ||
          pausiertRef.current
        ) {
          return;
        }
        setStatus(stand.status);
        setPausiert(stand.pausiert);
        if (stand.status === "schreibt" && !stand.pausiert && stabilTicksRef.current < 2) {
          stabilTicksRef.current += istTick ? 1 : 0;
          if (!istTick) stabilTicksRef.current = 1;
          loescheStabilTimer();
          stabilTimerRef.current = window.setTimeout(() => {
            void pruefe(true);
          }, schrittMs);
        }
      } catch (e) {
        if (lebtRef.current && lauf === frameLaufRef.current && sitzung === sitzungRef.current) {
          setFehler(fehlerText(e));
        }
      }
    };

    await pruefe(false);
  }, [loescheStabilTimer]);

  async function starten(q: Quelle, optionen?: { ohneFenster?: boolean }): Promise<boolean> {
    const sitzung = ++sitzungRef.current;
    frameLaufRef.current += 1;
    schauLaufRef.current += 1;
    schauLaeuftRef.current = false;
    loescheStabilTimer();
    setLaden(null);
    setWahlFehler(null);
    setFehler(null);
    try {
      const stand = await apiRef.current.starten(q);
      if (!lebtRef.current || sitzung !== sitzungRef.current) return false;
      beendetRef.current = false;
      zurueckGesendetRef.current = false;
      loescheStabilTimer();
      autoGerufenRef.current = false;
      const aktiveQuelle = stand.quelle ?? q;
      quelleRef.current = aktiveQuelle;
      pausiertRef.current = stand.pausiert;
      setQuelle(aktiveQuelle);
      setStatus(stand.status);
      setPausiert(stand.pausiert);
      setVorschauBase64(null);
      setHinweisAntwort(null);
      setInlineBlatt(false);
      if (!eigenesFenster) uebungLiveBlick.bindeQuelle(aktiveQuelle);
      onQuelleWechselRef.current?.(aktiveQuelle);
      if (eigenesFenster) {
        kanalRef.current?.postMessage({ art: "status", stand } satisfies LiveBlickNachricht);
      }
      if (!optionen?.ohneFenster || wahlOffenRef.current) onWahlSchliessen();
      if (q === "blatt" && !optionen?.ohneFenster) {
        if (eigenesFenster) {
          kanalRef.current?.postMessage({ art: "schreibblatt_oeffnen" } satisfies LiveBlickNachricht);
        } else {
          try {
            await apiRef.current.fensterOeffnen("schreibblatt");
          } catch {
            // Headless CI, browser preview, or windowing restriction: degrade seamlessly inline.
            if (lebtRef.current && sitzung === sitzungRef.current) setInlineBlatt(true);
          }
        }
      }
      return true;
    } catch (e) {
      if (lebtRef.current && sitzung === sitzungRef.current) setWahlFehler(fehlerText(e));
      return false;
    }
  }

  startenRef.current = starten;
  sendeBlattFrameRef.current = sendeBlattFrame;
  beendenRef.current = beenden;

  function aendereModus(neu: Modus) {
    setModus(neu);
    kanalRef.current?.postMessage({ art: "modus", modus: neu } satisfies LiveBlickNachricht);
  }

  async function pauseWechsel(neu: boolean) {
    const sitzung = sitzungRef.current;
    if (neu) {
      frameLaufRef.current += 1;
      loescheStabilTimer();
    }
    try {
      const stand = await apiRef.current.pause(neu);
      if (!lebtRef.current || sitzung !== sitzungRef.current) return;
      setStatus(stand.status);
      setPausiert(stand.pausiert);
      setFehler(null);
      if (eigenesFenster) {
        kanalRef.current?.postMessage({ art: "status", stand } satisfies LiveBlickNachricht);
      }
    } catch (e) {
      if (lebtRef.current && sitzung === sitzungRef.current) setFehler(fehlerText(e));
    }
  }

  async function loesen() {
    const sitzung = sitzungRef.current;
    setFehler(null);
    try {
      await apiRef.current.fensterOeffnen("liveblick");
      if (lebtRef.current && sitzung === sitzungRef.current) onAbgeloest?.();
    } catch (e) {
      if (lebtRef.current && sitzung === sitzungRef.current) setFehler(fehlerText(e));
    }
  }

  function frageSenden(text: string) {
    const titel = quelle
      ? quellenTextFuer(leseAppSprache())[quelle].name
      : uebersetze(leseAppSprache(), "Live-Blick", "Live View");
    if (eigenesFenster) {
      kanalRef.current?.postMessage({
        art: "frage",
        text,
        pngBase64: vorschauBase64,
        quelleTitel: titel,
      } satisfies LiveBlickNachricht);
    } else {
      onFrage?.(text, vorschauBase64, titel);
    }
  }

  function aufsWhiteboard() {
    if (!vorschauBase64) return;
    if (eigenesFenster) {
      kanalRef.current?.postMessage({
        art: "whiteboard",
        pngBase64: vorschauBase64,
      } satisfies LiveBlickNachricht);
    } else {
      onWhiteboard?.(vorschauBase64);
    }
  }

  const standardQuelle = ladeLiveBlickEinstellungen().standardQuelle;
  const antwortText = externeAntwort ?? hinweisAntwort;
  const vorschauUrl = vorschauBase64 ? `data:image/png;base64,${vorschauBase64}` : null;

  return (
    <>
      {wahlOffen && (
        <QuelleWahlDialog
          quellen={quellen}
          aktiveQuelle={quelle}
          standardQuelle={standardQuelle}
          fehler={wahlFehler}
          onWaehlen={(q) => void starten(q)}
          onSchliessen={onWahlSchliessen}
        />
      )}
      {streifenOffen && (
        <>
          <BegleitStreifen
            quelle={quelle}
            quelleTitel={quelle ? quellenTextFuer(sprache)[quelle].name : ""}
            laden={laden}
            fehler={fehler}
            eingeklappt={eingeklappt}
            modus={modus}
            status={status}
            vorlesenAn={vorlesenAn}
            pausiert={pausiert}
            mikroAn={mikroAn}
            vertikalDrehen={vertikalDrehen}
            antwort={antwortText}
            vorschauUrl={vorschauUrl}
            onEinklappen={setEingeklappt}
            onModus={aendereModus}
            onSchau={() => void schauen(true)}
            onMikroToggle={() => {
              if (eigenesFenster) {
                kanalRef.current?.postMessage({ art: "mikro" } satisfies LiveBlickNachricht);
              } else {
                void leiste.schalteLive();
              }
            }}
            onVorlesen={(an) => {
              if (eigenesFenster) {
                kanalRef.current?.postMessage({ art: "vorlesen", an } satisfies LiveBlickNachricht);
              } else if (leiste.zustand().vorlesen !== an) {
                leiste.schalteVorlesen();
              }
            }}
            onPause={(p) => void pauseWechsel(p)}
            onVertikalDrehen={setVertikalDrehen}
            onAufWhiteboard={aufsWhiteboard}
            onFrage={frageSenden}
            onQuelleWaehlen={() => {
              setFehler(null);
              onWahlOeffnen();
            }}
            onSchreibblatt={() => void starten("blatt")}
            onErneut={() => {
              const sitzung = sitzungRef.current;
              setFehler(null);
              void apiRef.current.status().then(
                (stand) => {
                  if (!lebtRef.current || sitzung !== sitzungRef.current) return;
                  setStatus(stand.status);
                  setPausiert(stand.pausiert);
                },
                (e) => {
                  if (lebtRef.current && sitzung === sitzungRef.current) setFehler(fehlerText(e));
                },
              );
            }}
            onLoesen={eigenesFenster || !onAbgeloest ? undefined : () => void loesen()}
            onBeenden={() => void beenden()}
          />
          {inlineBlatt && quelle === "blatt" && (
            <SchreibblattFenster
              onFrame={(url) => void sendeBlattFrame(url)}
              onExport={(url) => speicherePngDatei(url)}
            />
          )}
        </>
      )}
    </>
  );
}
