import { useCallback, useEffect, useRef, useState } from "react";
import { begrenzeBildMasse, freigebenCanvas } from "../bild/speicher";
import { leseAppSprache, uebersetze } from "../einstellungen/appSprache";
import { KameraPanel } from "./KameraPanel";
import {
  kameraFensterOeffnen,
  kameraFilterZuruecksetzen,
  kameraFotoSpeichern,
  kameraFrameVerarbeiten,
  kameraFreigabeSetzen,
  kameraKalibrierungLaden,
  kameraKalibrierungSpeichern,
} from "./api";
import { ladeKameraEinstellungen, type KameraBildNachricht } from "./einstellungen";
import {
  STANDARD_ECKEN,
  kameraFehlerAusAusnahme,
  naechsteDrehung,
  type DrehungGrad,
  type Ecken,
  type KameraFehlerHinweis,
  type KameraGeraet,
  type KameraModus,
  type KameraStatus,
} from "./typen";

export interface KameraApi {
  freigabeSetzen: typeof kameraFreigabeSetzen;
  kalibrierungLaden: typeof kameraKalibrierungLaden;
  kalibrierungSpeichern: typeof kameraKalibrierungSpeichern;
  frameVerarbeiten: typeof kameraFrameVerarbeiten;
  fotoSpeichern: typeof kameraFotoSpeichern;
  filterZuruecksetzen: typeof kameraFilterZuruecksetzen;
  fensterOeffnen: typeof kameraFensterOeffnen;
}

const TAURI_KAMERA_API: KameraApi = {
  freigabeSetzen: kameraFreigabeSetzen,
  kalibrierungLaden: kameraKalibrierungLaden,
  kalibrierungSpeichern: kameraKalibrierungSpeichern,
  frameVerarbeiten: kameraFrameVerarbeiten,
  fotoSpeichern: kameraFotoSpeichern,
  filterZuruecksetzen: kameraFilterZuruecksetzen,
  fensterOeffnen: kameraFensterOeffnen,
};

const AUTO_INTERVALL_MS = 1500;
const LIVE_INTERVALL_MS = 1000;

function istDrehungGrad(grad: number | undefined): grad is DrehungGrad {
  return grad === 0 || grad === 90 || grad === 180 || grad === 270;
}

function stoppeStream(stream: MediaStream | null): void {
  if (!stream) return;
  for (const track of stream.getTracks()) track.stop();
}

function trenneVideo(container: HTMLElement | null): void {
  const video = container?.querySelector("video");
  if (video && "srcObject" in video) {
    video.srcObject = null;
  }
}

function leseVideoFrame(container: HTMLElement | null): string | null {
  const video = container?.querySelector("video");
  if (!video) return null;
  const masse = begrenzeBildMasse(video.videoWidth, video.videoHeight);
  if (!masse) return null;
  const canvas = document.createElement("canvas");
  canvas.width = masse.breite;
  canvas.height = masse.hoehe;
  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.9);
  } finally {
    freigebenCanvas(canvas);
  }
}

export interface KameraAnschlussProps {
  api?: KameraApi;
  mediaDevices?: MediaDevices | null;
  /** Optional override for tests (returns a base64 PNG/JPEG data URL). */
  frameLesen?: () => string | null;
  /** Optional active subject forwarded when saving whiteboard photos. */
  fach?: string | null;
  /** Hides the "Eigenes Fenster" action inside the detached camera window itself. */
  eigenesFenster?: boolean;
  onBildGesendet?: (nachricht: KameraBildNachricht) => void;
  onAktivWechsel?: (aktiv: boolean) => void;
  onAbgeloest?: () => void;
}

/**
 * Connects `KameraPanel` (`0.9, K1`) to browser `MediaDevices`, Tauri camera commands (`kamera.rs`),
 * persisted camera defaults, auto/live polling, and tutor frame forwarding.
 */
export function KameraAnschluss({
  api = TAURI_KAMERA_API,
  mediaDevices = typeof navigator !== "undefined" ? navigator.mediaDevices : null,
  frameLesen,
  fach = null,
  eigenesFenster = false,
  onBildGesendet,
  onAktivWechsel,
  onAbgeloest,
}: KameraAnschlussProps) {
  const anfang = ladeKameraEinstellungen();
  const [kameras, setKameras] = useState<KameraGeraet[]>([]);
  const [aktiveKamera, setAktiveKamera] = useState<string | null>(anfang.standardKamera || null);
  const [status, setStatus] = useState<KameraStatus>("aus");
  const [modus, setModus] = useState<KameraModus>(anfang.standardModus);
  const [ecken, setEcken] = useState<Ecken>(STANDARD_ECKEN);
  const [kontrastAn, setKontrastAn] = useState(false);
  const [drehungGrad, setDrehungGrad] = useState<DrehungGrad>(0);
  const [spiegeln, setSpiegeln] = useState(false);
  const [videoStream, setVideoStream] = useState<MediaStream | null>(null);
  const [letztesBildUrl, setLetztesBildUrl] = useState<string | null>(null);
  const [laedt, setLaedt] = useState(false);
  const [fehler, setFehler] = useState<KameraFehlerHinweis | null>(null);
  const [aufnahmeFehler, setAufnahmeFehler] = useState<string | null>(null);
  const [hinweis, setHinweis] = useState<string | null>(null);
  const [gesendetAm, setGesendetAm] = useState<number | null>(null);
  const [gesendetVorS, setGesendetVorS] = useState<number | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const lebtRef = useRef(true);
  const anfrageRef = useRef(0);
  const kameraListeRef = useRef(0);
  const profilAnfrageRef = useRef(0);
  const laeuftFrame = useRef(false);
  const apiRef = useRef(api);
  apiRef.current = api;
  const onBildGesendetRef = useRef(onBildGesendet);
  onBildGesendetRef.current = onBildGesendet;
  const onAktivWechselRef = useRef(onAktivWechsel);
  onAktivWechselRef.current = onAktivWechsel;
  const onAbgeloestRef = useRef(onAbgeloest);
  onAbgeloestRef.current = onAbgeloest;

  const kameraBezeichnung = useCallback(
    (id: string | null) =>
      kameras.find((k) => k.id === id)?.label ??
      id ??
      uebersetze(leseAppSprache(), "Standard-Kamera", "Default camera"),
    [kameras],
  );

  const ladeKameras = useCallback(async () => {
    if (!mediaDevices?.enumerateDevices) return;
    const lauf = ++kameraListeRef.current;
    try {
      const geraete = await mediaDevices.enumerateDevices();
      if (!lebtRef.current || lauf !== kameraListeRef.current) return;
      const sprache = leseAppSprache();
      const video = geraete
        .filter((d) => d.kind === "videoinput" && Boolean(d.deviceId?.trim()))
        .map((d, i) => ({
          id: d.deviceId,
          label: d.label || uebersetze(sprache, `Kamera ${i + 1}`, `Camera ${i + 1}`),
        }));
      setKameras(video);
      setAktiveKamera((alt) => (alt && video.some((v) => v.id === alt) ? alt : (video[0]?.id ?? alt)));
    } catch {
      // Enumeration can fail silently before permission is granted.
    }
  }, [mediaDevices]);

  const ladeProfil = useCallback(async (kameraId: string | null) => {
    const lauf = ++profilAnfrageRef.current;
    try {
      const stand = await apiRef.current.kalibrierungLaden(kameraId);
      if (!lebtRef.current || lauf !== profilAnfrageRef.current) return;
      const p = stand.profil ?? stand.alle[0] ?? null;
      if (!p) return;
      setEcken(p.ecken);
      setKontrastAn(p.kontrast_an);
      setDrehungGrad(istDrehungGrad(p.drehung_grad) ? p.drehung_grad : 0);
      setSpiegeln(p.spiegeln);
    } catch {
      // Keep default corners if no vault is open or profile cannot be read.
    }
  }, []);

  useEffect(() => {
    void ladeKameras();
  }, [ladeKameras]);

  useEffect(() => {
    void ladeProfil(aktiveKamera);
  }, [aktiveKamera, ladeProfil]);

  useEffect(() => {
    onAktivWechselRef.current?.(status !== "aus");
  }, [status]);

  useEffect(() => {
    if (gesendetAm === null) {
      setGesendetVorS(null);
      return;
    }
    const tick = () => setGesendetVorS(Math.max(0, Math.round((Date.now() - gesendetAm) / 1000)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [gesendetAm]);

  useEffect(() => {
    lebtRef.current = true;
    return () => {
      lebtRef.current = false;
      anfrageRef.current += 1;
      kameraListeRef.current += 1;
      profilAnfrageRef.current += 1;
      stoppeStream(streamRef.current);
      streamRef.current = null;
      trenneVideo(containerRef.current);
      onAktivWechselRef.current?.(false);
      void apiRef.current.freigabeSetzen(false).catch(() => {});
    };
  }, []);

  const speichereProfil = useCallback(
    async (update: {
      ecken?: Ecken;
      kontrastAn?: boolean;
      drehungGrad?: DrehungGrad;
      spiegeln?: boolean;
    }) => {
      const id = aktiveKamera || "standard";
      const profil = {
        kamera_id: id,
        name: kameraBezeichnung(aktiveKamera),
        ecken: update.ecken ?? ecken,
        kontrast_an: update.kontrastAn ?? kontrastAn,
        drehung_grad: update.drehungGrad ?? drehungGrad,
        spiegeln: update.spiegeln ?? spiegeln,
      };
      try {
        await apiRef.current.kalibrierungSpeichern(profil);
        if (!lebtRef.current) return;
        await apiRef.current.filterZuruecksetzen();
      } catch (e) {
        if (lebtRef.current) setAufnahmeFehler(e instanceof Error ? e.message : String(e));
      }
    },
    [aktiveKamera, drehungGrad, ecken, kameraBezeichnung, kontrastAn, spiegeln],
  );

  const starteKamera = useCallback(
    async (zielKameraId?: string | null) => {
      if (!mediaDevices?.getUserMedia) {
        setFehler(kameraFehlerAusAusnahme("NichtUnterstuetzt"));
        return;
      }
      const lauf = ++anfrageRef.current;
      const veraltet = () => !lebtRef.current || lauf !== anfrageRef.current;
      // Release any previous camera stream immediately so single-stream webcams are freed before switching.
      stoppeStream(streamRef.current);
      streamRef.current = null;
      trenneVideo(containerRef.current);
      setVideoStream(null);
      setFehler(null);
      setAufnahmeFehler(null);
      setHinweis(null);
      setLaedt(true);
      try {
        await apiRef.current.freigabeSetzen(true);
        if (veraltet()) return;
        const gewaehlt = (zielKameraId !== undefined ? zielKameraId : aktiveKamera)?.trim() || "";
        const video = gewaehlt ? { deviceId: { exact: gewaehlt } } : true;
        const stream = await mediaDevices.getUserMedia({ video, audio: false });
        if (veraltet()) {
          stoppeStream(stream);
          return;
        }
        stoppeStream(streamRef.current);
        streamRef.current = stream;
        setVideoStream(stream);
        setStatus("bereit");
        await ladeKameras();
        if (veraltet()) return;
        await apiRef.current.filterZuruecksetzen().catch(() => {});
      } catch (e) {
        if (veraltet()) return;
        stoppeStream(streamRef.current);
        streamRef.current = null;
        trenneVideo(containerRef.current);
        setVideoStream(null);
        setStatus("aus");
        setFehler(kameraFehlerAusAusnahme(e));
        await apiRef.current.freigabeSetzen(false).catch(() => {});
      } finally {
        if (!veraltet()) setLaedt(false);
      }
    },
    [aktiveKamera, ladeKameras, mediaDevices],
  );

  const stoppeKamera = useCallback(async () => {
    anfrageRef.current += 1;
    setLaedt(false);
    stoppeStream(streamRef.current);
    streamRef.current = null;
    trenneVideo(containerRef.current);
    setVideoStream(null);
    setStatus("aus");
    setAufnahmeFehler(null);
    setHinweis(null);
    await apiRef.current.freigabeSetzen(false).catch(() => {});
    await apiRef.current.filterZuruecksetzen().catch(() => {});
  }, []);

  const loeseInEigenesFenster = useCallback(async () => {
    // Release the camera before opening the detached window so single-stream webcams stay free.
    await stoppeKamera();
    if (!lebtRef.current) return;
    try {
      await apiRef.current.fensterOeffnen();
      if (lebtRef.current) onAbgeloestRef.current?.();
    } catch (e) {
      if (lebtRef.current) {
        setFehler({
          meldung: uebersetze(
            leseAppSprache(),
            "Eigenes Kamera-Fenster konnte nicht geöffnet werden.",
            "Could not open detached camera window.",
          ),
          hinweis: e instanceof Error ? e.message : String(e),
        });
      }
    }
  }, [stoppeKamera]);

  const verarbeiteFrame = useCallback(
    async (erzwingen: boolean) => {
      if (laeuftFrame.current) return;
      const bild = frameLesen ? frameLesen() : leseVideoFrame(containerRef.current);
      if (!bild) {
        if (erzwingen) {
          setHinweis(
            uebersetze(
              leseAppSprache(),
              "Noch kein Kamerabild verfügbar. Einen Moment warten.",
              "No camera image available yet. Please wait a moment.",
            ),
          );
        }
        return;
      }
      const lauf = anfrageRef.current;
      laeuftFrame.current = true;
      if (erzwingen) setAufnahmeFehler(null);
      try {
        const res = await apiRef.current.frameVerarbeiten({
          bild_base64: bild,
          ecken,
          modus,
          kontrast_an: kontrastAn,
          drehung_grad: drehungGrad,
          spiegeln,
          erzwingen,
          fach,
        });
        if (!lebtRef.current || lauf !== anfrageRef.current) return;
        setAufnahmeFehler(null);
        setStatus(res.status);
        setHinweis(res.hinweis);
        if (res.gesendet && res.vorschau_data_url) {
          setLetztesBildUrl(res.vorschau_data_url);
          setGesendetAm(Date.now());
          onBildGesendetRef.current?.({
            dataUrl: res.vorschau_data_url,
            jpegBase64: res.jpeg_base64,
            bereich: res.bereich,
            erzwungen: erzwingen,
            anLiveGesendet: !!res.an_live_gesendet,
          });
        }
      } catch (e) {
        if (!lebtRef.current || lauf !== anfrageRef.current) return;
        if (erzwingen) setAufnahmeFehler(e instanceof Error ? e.message : String(e));
      } finally {
        laeuftFrame.current = false;
      }
    },
    [drehungGrad, ecken, fach, frameLesen, kontrastAn, modus, spiegeln],
  );

  useEffect(() => {
    if (status === "aus" || modus === "manuell" || fehler || laedt) return;
    const ms = modus === "live" ? LIVE_INTERVALL_MS : AUTO_INTERVALL_MS;
    const timer = window.setInterval(() => {
      void verarbeiteFrame(false);
    }, ms);
    return () => window.clearInterval(timer);
  }, [fehler, laedt, modus, status, verarbeiteFrame]);

  return (
    <div ref={containerRef} className="kamera-anschluss">
      <KameraPanel
        kameras={kameras}
        aktiveKamera={aktiveKamera}
        status={status}
        modus={modus}
        ecken={ecken}
        kontrastAn={kontrastAn}
        drehungGrad={drehungGrad}
        spiegeln={spiegeln}
        letztesBildUrl={letztesBildUrl}
        videoStream={videoStream}
        laedt={laedt}
        fehler={fehler}
        aufnahmeFehler={aufnahmeFehler}
        hinweis={hinweis}
        gesendetVorS={gesendetVorS}
        gesendetAm={gesendetAm}
        onKameraWaehlen={(id) => {
          setAktiveKamera(id);
          if (status !== "aus") void starteKamera(id);
        }}
        onKameraStarten={() => void starteKamera()}
        onKameraAus={() => void stoppeKamera()}
        onErneutPruefen={() => void starteKamera()}
        onModusWechsel={(m) => setModus(m)}
        onJetztSchauen={() => void verarbeiteFrame(true)}
        onEckenSpeichern={(neueEcken) => {
          setEcken(neueEcken);
          void speichereProfil({ ecken: neueEcken });
        }}
        onAlsFotoSpeichern={() => {
          const lauf = anfrageRef.current;
          const bild = frameLesen ? frameLesen() : leseVideoFrame(containerRef.current);
          setAufnahmeFehler(null);
          void apiRef.current
            .fotoSpeichern({
              bildBase64: bild,
              ecken,
              kontrastAn,
              drehungGrad,
              spiegeln,
              fach,
            })
            .then(
              (erg) => {
                if (!lebtRef.current || lauf !== anfrageRef.current) return;
                setHinweis(
                  uebersetze(
                    leseAppSprache(),
                    `Foto gespeichert: ${erg.pfad}`,
                    `Photo saved: ${erg.pfad}`,
                  ),
                );
              },
              (e) => {
                if (!lebtRef.current || lauf !== anfrageRef.current) return;
                setAufnahmeFehler(e instanceof Error ? e.message : String(e));
              },
            );
        }}
        onKontrastWechsel={(an) => {
          setKontrastAn(an);
          void speichereProfil({ kontrastAn: an });
        }}
        onDrehen={() => {
          const neu = naechsteDrehung(drehungGrad);
          setDrehungGrad(neu);
          void speichereProfil({ drehungGrad: neu });
        }}
        onSpiegeln={() => {
          const neu = !spiegeln;
          setSpiegeln(neu);
          void speichereProfil({ spiegeln: neu });
        }}
        onEigenesFenster={
          eigenesFenster
            ? undefined
            : () => {
                void loeseInEigenesFenster();
              }
        }
      />
    </div>
  );
}
