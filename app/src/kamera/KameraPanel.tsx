import { useCallback, useEffect, useRef, useState } from "react";
import { Hilfe } from "../design/Hilfe";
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

const MODI: ReadonlyArray<{ wert: KameraModus; label: string }> = [
  { wert: "manuell", label: "Manuell" },
  { wert: "auto", label: "Auto" },
  { wert: "live", label: "Live" },
];

function formatiereUhrzeit(zeitstempel: number): string {
  const d = new Date(zeitstempel);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

function formatiereZuletztGesendet(
  gesendetVorS?: number | null,
  gesendetAm?: number | null,
): { text: string; tooltip?: string } {
  const hatZeitstempel = typeof gesendetAm === "number" && Number.isFinite(gesendetAm);
  const uhrzeit = hatZeitstempel ? formatiereUhrzeit(gesendetAm) : null;
  const tooltip = uhrzeit ? `Zuletzt gesendet um ${uhrzeit} Uhr` : undefined;

  if (typeof gesendetVorS === "number" && Number.isFinite(gesendetVorS) && gesendetVorS >= 0) {
    const sek = Math.round(gesendetVorS);
    const relativ =
      sek < 60
        ? `vor ${sek} s`
        : sek < 3600
          ? `vor ${Math.floor(sek / 60)} min`
          : `vor ${Math.floor(sek / 3600)} h`;
    return { text: `Zuletzt gesendet: ${relativ}`, tooltip };
  }
  if (uhrzeit) {
    return { text: `Zuletzt gesendet: ${uhrzeit}`, tooltip };
  }
  return { text: "Noch nicht gesendet" };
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
  ladeText = "Verbinde Kamera …",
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
  const [kalibrieren, setKalibrieren] = useState(false);
  const [zeigeLetztes, setZeigeLetztes] = useState(true);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const zeigeLaden = useNachVerzoegerung(laedt, 200);
  const anzeige = statusAnzeige(status, gesendetVorS);
  const modusLabel = MODI.find((m) => m.wert === modus)?.label ?? modus;
  const zuletztGesendet = formatiereZuletztGesendet(gesendetVorS, gesendetAm);
  const hatBildWerkzeuge = Boolean(onDrehen || onSpiegeln || onKontrastWechsel);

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
          aria-label="Kamera wählen"
          value={gewaehlteKamera}
          disabled={kameras.length === 0 || laedt}
          onChange={(e) => onKameraWaehlen(e.target.value)}
        >
          {kameras.length === 0 ? (
            <option value="">Standard-Kamera</option>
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
    <section className="karte kamera-panel" aria-label="Whiteboard-Kamera">
      <header className="kamera-kopf">
        <div className="kamera-kopf-links">
          <h3 className="kamera-titel">Whiteboard-Kamera</h3>
          <span className={anzeige.klasse}>{anzeige.text}</span>
        </div>
        {status !== "aus" && !fehler && (
          <div className="zeile-knoepfe">
            {kameraAuswahl()}
            {onEigenesFenster && (
              <button type="button" onClick={onEigenesFenster}>
                Eigenes Fenster
              </button>
            )}
            <button type="button" onClick={onKameraAus}>
              Kamera aus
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
              Erneut prüfen
            </button>
          </div>
        </div>
      ) : laedt ? (
        <div className="kamera-laden" aria-live="polite">
          {zeigeLaden && (
            <span className="kamera-laden-zeile">
              <span className="dreht" aria-hidden="true" />
              {ladeText}
            </span>
          )}
        </div>
      ) : status === "aus" ? (
        <div className="kamera-leer">
          <p>Keine Kamera aktiv</p>
          <p className="klein gedaempft">
            Wähle deine Webcam oder virtuelle Handy-Kamera und rahme dein physisches Whiteboard
            ein.
          </p>
          <div className="zeile">
            {kameraAuswahl()}
            <button type="button" className="primaer" onClick={onKameraStarten}>
              Kamera starten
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
            <span>Nur der markierte Rahmen wird gesendet · kein Video gespeichert</span>
            <Hilfe
              name="Datenschutz-Zuschnitt"
              text="Vor dem Senden wird dein Kamerabild lokal anhand deiner vier Ecken zugeschnitten und entzerrt. Alles außerhalb des Rahmens verlässt deinen Rechner nicht."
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
                alt="Aktuelle Kamera-Vorschau"
                className="kamera-vorschau-bild"
              />
            ) : (
              <span className="kamera-vorschau-leer">
                Kamera aktiv · bereit für „Jetzt schauen“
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
            <div className="kamera-badges" aria-label="Aktiver Kamera-Zustand">
              <span className="chip">Modus: {modusLabel}</span>
              {drehungGrad !== 0 && (
                <span className="chip kamera-badge-aktiv">Drehung {drehungGrad}°</span>
              )}
              {spiegeln && <span className="chip kamera-badge-aktiv">Gespiegelt</span>}
              {kontrastAn && <span className="chip kamera-badge-aktiv">Kontrast an</span>}
            </div>
            <span className="kamera-gesendet" title={zuletztGesendet.tooltip}>
              {zuletztGesendet.text}
            </span>
          </div>

          <div className="kamera-steuerung">
            <button type="button" className="primaer" onClick={onJetztSchauen}>
              Jetzt schauen
            </button>
            <div className="auswahl" role="group" aria-label="Kamera-Modus">
              {MODI.map((m) => (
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
              <div className="kamera-werkzeug-gruppe" role="group" aria-label="Bild-Werkzeuge">
                {onDrehen && (
                  <button
                    type="button"
                    className="kamera-werkzeug-knopf"
                    aria-pressed={drehungGrad !== 0}
                    onClick={onDrehen}
                    title={`Bild um 90° drehen (aktuell ${drehungGrad}°)`}
                  >
                    Drehen ({drehungGrad}°)
                  </button>
                )}
                {onSpiegeln && (
                  <button
                    type="button"
                    className="kamera-werkzeug-knopf"
                    aria-pressed={spiegeln}
                    onClick={onSpiegeln}
                    title={spiegeln ? "Spiegelung aufheben" : "Bild horizontal spiegeln"}
                  >
                    {spiegeln ? "Gespiegelt" : "Spiegeln"}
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
                        ? "Whiteboard-Kontrast ausschalten"
                        : "Whiteboard-Kontrast einschalten"
                    }
                  >
                    Kontrast
                  </button>
                )}
              </div>
            )}
            <div className="kamera-werkzeug-gruppe" role="group" aria-label="Rahmen und Foto">
              <button type="button" onClick={() => setKalibrieren(true)}>
                Rahmen kalibrieren
              </button>
              <button type="button" onClick={onAlsFotoSpeichern}>
                Als Foto speichern
              </button>
            </div>
          </div>

          <div className="kamera-letztes">
            <div className="kamera-letztes-kopf">
              <span className="etikett">Letztes gesendetes Bild</span>
              <button
                type="button"
                className="verweis"
                onClick={() => setZeigeLetztes((v) => !v)}
              >
                {zeigeLetztes ? "Ausblenden" : "Anzeigen"}
              </button>
            </div>
            {zeigeLetztes &&
              (letztesBildUrl ? (
                <img
                  src={letztesBildUrl}
                  alt="Letztes gesendetes Whiteboard-Bild"
                  className="kamera-letztes-bild"
                />
              ) : (
                <p className="klein gedaempft">
                  Noch kein Bild gesendet. Klicke auf „Jetzt schauen“, um das zugeschnittene
                  Whiteboard zu prüfen.
                </p>
              ))}
          </div>
        </>
      )}
    </section>
  );
}
