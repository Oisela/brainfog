import { useCallback, useEffect, useRef, useState } from "react";
import { Hilfe } from "../design/Hilfe";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { useNachVerzoegerung } from "../sync/SyncPopover";
import { RahmenKalibrierung } from "./RahmenKalibrierung";
import {
  statusAnzeige,
  type DrehungGrad,
  type Ecken,
  type KameraFehlerHinweis,
  type KameraGeraet,
  type KameraModus,
  type KameraStatus,
} from "./typen";
import "./kamera.css";

function modiFuer(sprache: AppSprache): ReadonlyArray<{ wert: KameraModus; label: string }> {
  return [
    { wert: "manuell", label: uebersetze(sprache, "Manuell", "Manual") },
    { wert: "auto", label: "Auto" },
    { wert: "live", label: "Live" },
  ];
}

function formatiereUhrzeit(zeitstempel: number): string {
  const d = new Date(zeitstempel);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

function formatiereZuletztGesendet(
  sprache: AppSprache,
  gesendetVorS?: number | null,
  gesendetAm?: number | null,
): { text: string; tooltip?: string } {
  const hatZeitstempel = typeof gesendetAm === "number" && Number.isFinite(gesendetAm);
  const uhrzeit = hatZeitstempel ? formatiereUhrzeit(gesendetAm) : null;
  const tooltip = uhrzeit
    ? uebersetze(sprache, `Zuletzt gesendet um ${uhrzeit} Uhr`, `Last sent at ${uhrzeit}`)
    : undefined;

  if (typeof gesendetVorS === "number" && Number.isFinite(gesendetVorS) && gesendetVorS >= 0) {
    const sek = Math.round(gesendetVorS);
    const relativ =
      sek < 60
        ? uebersetze(sprache, `vor ${sek} s`, `${sek} s ago`)
        : sek < 3600
          ? uebersetze(sprache, `vor ${Math.floor(sek / 60)} min`, `${Math.floor(sek / 60)} min ago`)
          : uebersetze(sprache, `vor ${Math.floor(sek / 3600)} h`, `${Math.floor(sek / 3600)} h ago`);
    return { text: `${uebersetze(sprache, "Zuletzt gesendet", "Last sent")}: ${relativ}`, tooltip };
  }
  if (uhrzeit) {
    return { text: `${uebersetze(sprache, "Zuletzt gesendet", "Last sent")}: ${uhrzeit}`, tooltip };
  }
  return { text: uebersetze(sprache, "Noch nicht gesendet", "Not sent yet") };
}

export interface KameraPanelProps {
  kameras: KameraGeraet[];
  aktiveKamera: string | null;
  status: KameraStatus;
  modus: KameraModus;
  ecken: Ecken;
  kontrastAn: boolean;
  drehungGrad?: DrehungGrad;
  spiegeln?: boolean;
  letztesBildUrl: string | null;
  /** Optional static raw frame URL (used when calibrating without a live video element). */
  liveBildUrl?: string | null;
  /** Optional live browser MediaStream attached to the preview video element. */
  videoStream?: MediaStream | null;
  /** True while connecting to the camera or processing an initial handshake (D12 > 200 ms). */
  laedt?: boolean;
  ladeText?: string;
  fehler?: KameraFehlerHinweis | null;
  aufnahmeFehler?: string | null;
  hinweis?: string | null;
  gesendetVorS?: number | null;
  /** Optional Unix timestamp (ms) of the last frame sent to the tutor. */
  gesendetAm?: number | null;
  onKameraWaehlen: (kameraId: string) => void;
  onKameraStarten: () => void;
  onKameraAus: () => void;
  onErneutPruefen: () => void;
  onModusWechsel: (modus: KameraModus) => void;
  onJetztSchauen: () => void;
  onEckenSpeichern: (ecken: Ecken) => void;
  onAlsFotoSpeichern: () => void;
  onKontrastWechsel?: (an: boolean) => void;
  onDrehen?: () => void;
  onSpiegeln?: () => void;
  onEigenesFenster?: () => void;
}

/**
 * Physical whiteboard camera panel (`0.9, K1`).
 * Covers all four mandatory states (Leer, Laden > 200 ms, Fehler, Gefüllt), interactive 4-corner
 * calibration, mode switching (`manuell | auto | live`), privacy crop notice, and preview of the
 * last rectified frame sent to the tutor.
 */
export function KameraPanel({
  kameras,
  aktiveKamera,
  status,
  modus,
  ecken,
  kontrastAn,
  drehungGrad = 0,
  spiegeln = false,
  letztesBildUrl,
  liveBildUrl = null,
  videoStream = null,
  laedt = false,
  ladeText,
  fehler = null,
  aufnahmeFehler = null,
  hinweis = null,
  gesendetVorS = null,
  gesendetAm = null,
  onKameraWaehlen,
  onKameraStarten,
  onKameraAus,
  onErneutPruefen,
  onModusWechsel,
  onJetztSchauen,
  onEckenSpeichern,
  onAlsFotoSpeichern,
  onKontrastWechsel,
  onDrehen,
  onSpiegeln,
  onEigenesFenster,
}: KameraPanelProps) {
  const [sprache] = useAppSprache();
  const [kalibrieren, setKalibrieren] = useState(false);
  const [zeigeLetztes, setZeigeLetztes] = useState(true);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const zeigeLaden = useNachVerzoegerung(laedt, 200);
  const anzeige = statusAnzeige(status, gesendetVorS, sprache);
  const modi = modiFuer(sprache);
  const modusLabel = modi.find((m) => m.wert === modus)?.label ?? modus;
  const zuletztGesendet = formatiereZuletztGesendet(sprache, gesendetVorS, gesendetAm);
  const hatBildWerkzeuge = Boolean(onDrehen || onSpiegeln || onKontrastWechsel);
  const effektiverLadeText = ladeText ?? uebersetze(sprache, "Verbinde Kamera …", "Connecting camera …");

  // Ref callback re-attaches `srcObject` whenever `<video>` remounts (e.g. after leaving
  // calibration or finishing a loading/error state) without requiring `videoStream` to change.
  const bindeVideo = useCallback(
    (video: HTMLVideoElement | null) => {
      if (videoElRef.current && videoElRef.current !== video && "srcObject" in videoElRef.current) {
        videoElRef.current.srcObject = null;
      }
      videoElRef.current = video;
      if (video && "srcObject" in video) {
        video.srcObject = videoStream ?? null;
      }
    },
    [videoStream],
  );

  // Leave calibration mode automatically if the camera turns off or errors out.
  useEffect(() => {
    if (status === "aus" || fehler) {
      setKalibrieren(false);
    }
  }, [status, fehler]);

  const gewaehlteKamera = aktiveKamera ?? kameras[0]?.id ?? "";

  function kameraAuswahl() {
    return (
      <div className="kamera-waehler">
        <select
          aria-label={uebersetze(sprache, "Kamera wählen", "Select camera")}
          value={gewaehlteKamera}
          disabled={kameras.length === 0 || laedt}
          onChange={(e) => onKameraWaehlen(e.target.value)}
        >
          {kameras.length === 0 ? (
            <option value="">{uebersetze(sprache, "Standard-Kamera", "Default camera")}</option>
          ) : (
            kameras.map((k) => (
              <option key={k.id} value={k.id}>
                {k.label || k.id}
              </option>
            ))
          )}
        </select>
      </div>
    );
  }

  return (
    <section
      className="karte kamera-panel"
      aria-label={uebersetze(sprache, "Whiteboard-Kamera", "Whiteboard camera")}
    >
      <header className="kamera-kopf">
        <div className="kamera-kopf-links">
          <h3 className="kamera-titel">{uebersetze(sprache, "Whiteboard-Kamera", "Whiteboard camera")}</h3>
          <span className={anzeige.klasse}>{anzeige.text}</span>
        </div>
        {status !== "aus" && !fehler && (
          <div className="zeile-knoepfe">
            {kameraAuswahl()}
            {onEigenesFenster && (
              <button type="button" onClick={onEigenesFenster}>
                {uebersetze(sprache, "Eigenes Fenster", "Pop out window")}
              </button>
            )}
            <button type="button" onClick={onKameraAus}>
              {uebersetze(sprache, "Kamera aus", "Camera off")}
            </button>
          </div>
        )}
      </header>

      {fehler ? (
        <div className="kamera-fehler" role="alert">
          <p className="fehler">{fehler.meldung}</p>
          <p className="klein gedaempft">{fehler.hinweis}</p>
          <div className="zeile-knoepfe">
            <button type="button" className="primaer" onClick={onErneutPruefen}>
              {uebersetze(sprache, "Erneut prüfen", "Check again")}
            </button>
          </div>
        </div>
      ) : laedt ? (
        <div className="kamera-laden" aria-live="polite">
          {zeigeLaden && (
            <span className="kamera-laden-zeile">
              <span className="dreht" aria-hidden="true" />
              {effektiverLadeText}
            </span>
          )}
        </div>
      ) : status === "aus" ? (
        <div className="kamera-leer">
          <p>{uebersetze(sprache, "Keine Kamera aktiv", "No camera active")}</p>
          <p className="klein gedaempft">
            {uebersetze(
              sprache,
              "Wähle deine Webcam oder virtuelle Handy-Kamera und rahme dein physisches Whiteboard ein.",
              "Choose your webcam or virtual phone camera and frame your physical whiteboard.",
            )}
          </p>
          <div className="zeile">
            {kameraAuswahl()}
            <button type="button" className="primaer" onClick={onKameraStarten}>
              {uebersetze(sprache, "Kamera starten", "Start camera")}
            </button>
          </div>
        </div>
      ) : kalibrieren ? (
        <RahmenKalibrierung
          ecken={ecken}
          bildUrl={liveBildUrl}
          videoStream={videoStream}
          onSpeichern={(neueEcken) => {
            onEckenSpeichern(neueEcken);
            setKalibrieren(false);
          }}
          onAbbrechen={() => setKalibrieren(false)}
        />
      ) : (
        <>
          <div className="kamera-datenschutz">
            <span>
              {uebersetze(
                sprache,
                "Nur der markierte Rahmen wird gesendet · kein Video gespeichert",
                "Only the framed area is sent · no video is stored",
              )}
            </span>
            <Hilfe
              name={uebersetze(sprache, "Datenschutz-Zuschnitt", "Privacy crop")}
              text={uebersetze(
                sprache,
                "Vor dem Senden wird dein Kamerabild lokal anhand deiner vier Ecken zugeschnitten und entzerrt. Alles außerhalb des Rahmens verlässt deinen Rechner nicht.",
                "Before sending, your camera image is cropped and rectified locally using your four corners. Nothing outside the frame leaves your computer.",
              )}
            />
          </div>

          <div className="kamera-vorschau-feld">
            {videoStream ? (
              <video
                ref={bindeVideo}
                className="kamera-vorschau-video"
                autoPlay
                muted
                playsInline
              />
            ) : liveBildUrl ? (
              <img
                src={liveBildUrl}
                alt={uebersetze(sprache, "Aktuelle Kamera-Vorschau", "Current camera preview")}
                className="kamera-vorschau-bild"
              />
            ) : (
              <span className="kamera-vorschau-leer">
                {uebersetze(
                  sprache,
                  "Kamera aktiv · bereit für „Jetzt schauen“",
                  "Camera active · ready for “Look now”",
                )}
              </span>
            )}
          </div>

          {aufnahmeFehler && (
            <p className="fehler klein" role="alert">
              {aufnahmeFehler}
            </p>
          )}

          {hinweis && (
            <p className="klein gedaempft" aria-live="polite">
              {hinweis}
            </p>
          )}

          <div className="kamera-kurzinfo">
            <div
              className="kamera-badges"
              aria-label={uebersetze(sprache, "Aktiver Kamera-Zustand", "Active camera state")}
            >
              <span className="chip">
                {uebersetze(sprache, "Modus", "Mode")}: {modusLabel}
              </span>
              {drehungGrad !== 0 && (
                <span className="chip kamera-badge-aktiv">
                  {uebersetze(sprache, "Drehung", "Rotation")} {drehungGrad}°
                </span>
              )}
              {spiegeln && (
                <span className="chip kamera-badge-aktiv">
                  {uebersetze(sprache, "Gespiegelt", "Mirrored")}
                </span>
              )}
              {kontrastAn && (
                <span className="chip kamera-badge-aktiv">
                  {uebersetze(sprache, "Kontrast an", "Contrast on")}
                </span>
              )}
            </div>
            <span className="kamera-gesendet" title={zuletztGesendet.tooltip}>
              {zuletztGesendet.text}
            </span>
          </div>

          <div className="kamera-steuerung">
            <button type="button" className="primaer" onClick={onJetztSchauen}>
              {uebersetze(sprache, "Jetzt schauen", "Look now")}
            </button>
            <div
              className="auswahl"
              role="group"
              aria-label={uebersetze(sprache, "Kamera-Modus", "Camera mode")}
            >
              {modi.map((m) => (
                <button
                  key={m.wert}
                  type="button"
                  aria-pressed={modus === m.wert}
                  onClick={() => onModusWechsel(m.wert)}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div className="kamera-werkzeuge">
            {hatBildWerkzeuge && (
              <div
                className="kamera-werkzeug-gruppe"
                role="group"
                aria-label={uebersetze(sprache, "Bild-Werkzeuge", "Image tools")}
              >
                {onDrehen && (
                  <button
                    type="button"
                    className="kamera-werkzeug-knopf"
                    aria-pressed={drehungGrad !== 0}
                    onClick={onDrehen}
                    title={uebersetze(
                      sprache,
                      `Bild um 90° drehen (aktuell ${drehungGrad}°)`,
                      `Rotate image by 90° (currently ${drehungGrad}°)`,
                    )}
                  >
                    {uebersetze(sprache, "Drehen", "Rotate")} ({drehungGrad}°)
                  </button>
                )}
                {onSpiegeln && (
                  <button
                    type="button"
                    className="kamera-werkzeug-knopf"
                    aria-pressed={spiegeln}
                    onClick={onSpiegeln}
                    title={
                      spiegeln
                        ? uebersetze(sprache, "Spiegelung aufheben", "Unmirror image")
                        : uebersetze(sprache, "Bild horizontal spiegeln", "Mirror image horizontally")
                    }
                  >
                    {spiegeln
                      ? uebersetze(sprache, "Gespiegelt", "Mirrored")
                      : uebersetze(sprache, "Spiegeln", "Mirror")}
                  </button>
                )}
                {onKontrastWechsel && (
                  <button
                    type="button"
                    className="kamera-werkzeug-knopf"
                    aria-pressed={kontrastAn}
                    onClick={() => onKontrastWechsel(!kontrastAn)}
                    title={
                      kontrastAn
                        ? uebersetze(sprache, "Whiteboard-Kontrast ausschalten", "Turn off whiteboard contrast")
                        : uebersetze(sprache, "Whiteboard-Kontrast einschalten", "Turn on whiteboard contrast")
                    }
                  >
                    {uebersetze(sprache, "Kontrast", "Contrast")}
                  </button>
                )}
              </div>
            )}
            <div
              className="kamera-werkzeug-gruppe"
              role="group"
              aria-label={uebersetze(sprache, "Rahmen und Foto", "Frame and photo")}
            >
              <button type="button" onClick={() => setKalibrieren(true)}>
                {uebersetze(sprache, "Rahmen kalibrieren", "Calibrate frame")}
              </button>
              <button type="button" onClick={onAlsFotoSpeichern}>
                {uebersetze(sprache, "Als Foto speichern", "Save as photo")}
              </button>
            </div>
          </div>

          <div className="kamera-letztes">
            <div className="kamera-letztes-kopf">
              <span className="etikett">
                {uebersetze(sprache, "Letztes gesendetes Bild", "Last sent image")}
              </span>
              <button
                type="button"
                className="verweis"
                onClick={() => setZeigeLetztes((v) => !v)}
              >
                {zeigeLetztes
                  ? uebersetze(sprache, "Ausblenden", "Hide")
                  : uebersetze(sprache, "Anzeigen", "Show")}
              </button>
            </div>
            {zeigeLetztes &&
              (letztesBildUrl ? (
                <img
                  src={letztesBildUrl}
                  alt={uebersetze(sprache, "Letztes gesendetes Whiteboard-Bild", "Last sent whiteboard image")}
                  className="kamera-letztes-bild"
                />
              ) : (
                <p className="klein gedaempft">
                  {uebersetze(
                    sprache,
                    "Noch kein Bild gesendet. Klicke auf „Jetzt schauen“, um das zugeschnittene Whiteboard zu prüfen.",
                    "No image sent yet. Click “Look now” to check the cropped whiteboard.",
                  )}
                </p>
              ))}
          </div>
        </>
      )}
    </section>
  );
}
