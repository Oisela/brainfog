import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import {
  eckenNamenFuer,
  STANDARD_ECKEN,
  istGueltigesViereck,
  normiereWert,
  type Ecken,
} from "./typen";
import "./kamera.css";

const SCHRITT_FEIN = 0.01;
const SCHRITT_GROB = 0.05;

export interface RahmenKalibrierungProps {
  /** Four normalized corners `[x, y]` in `0..1` (TL, TR, BR, BL). */
  ecken: Ecken;
  /** Optional static preview image behind the calibration frame. */
  bildUrl?: string | null;
  /** Optional live camera stream behind the calibration frame. */
  videoStream?: MediaStream | null;
  onAendern?: (ecken: Ecken) => void;
  onSpeichern: (ecken: Ecken) => void;
  onAbbrechen?: () => void;
}

function kopiereEcken(ecken: Ecken): Ecken {
  return [
    [ecken[0][0], ecken[0][1]],
    [ecken[1][0], ecken[1][1]],
    [ecken[2][0], ecken[2][1]],
    [ecken[3][0], ecken[3][1]],
  ];
}

function prozent(v: number): number {
  return Math.round(v * 100);
}

/**
 * Interactive 4-corner frame calibration (`[x, y]` normalized `0..1`) via mouse/pointer drag
 * and keyboard arrow keys so only the framed physical whiteboard is rectified and sent.
 */
export function RahmenKalibrierung({
  ecken,
  bildUrl = null,
  videoStream = null,
  onAendern,
  onSpeichern,
  onAbbrechen,
}: RahmenKalibrierungProps) {
  const [sprache] = useAppSprache();
  const eckenNamen = eckenNamenFuer(sprache);
  const [entwurf, setEntwurf] = useState<Ecken>(() => kopiereEcken(ecken));
  const [medienGroesse, setMedienGroesse] = useState<{ breite: number; hoehe: number } | null>(
    null,
  );
  const entwurfRef = useRef<Ecken>(kopiereEcken(ecken));
  const buehneRef = useRef<HTMLDivElement>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const bildElRef = useRef<HTMLImageElement | null>(null);
  const ziehIndex = useRef<number | null>(null);

  const uebernehmeGroesse = useCallback((breite: number, hoehe: number) => {
    if (breite > 0 && hoehe > 0) {
      setMedienGroesse((alt) =>
        alt && alt.breite === breite && alt.hoehe === hoehe ? alt : { breite, hoehe },
      );
    }
  }, []);

  useEffect(() => {
    const frisch = kopiereEcken(ecken);
    entwurfRef.current = frisch;
    setEntwurf(frisch);
  }, [ecken]);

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

  // Sync stage aspect ratio with the active video/image so overlay and pointer coordinates
  // always map 1:1 to the real frame pixels without letterbox offset.
  useEffect(() => {
    const video = videoElRef.current;
    if (videoStream && video && video.videoWidth > 0 && video.videoHeight > 0) {
      uebernehmeGroesse(video.videoWidth, video.videoHeight);
      return;
    }
    const bild = bildElRef.current;
    if (
      !videoStream &&
      bildUrl &&
      bild &&
      bild.complete &&
      bild.naturalWidth > 0 &&
      bild.naturalHeight > 0
    ) {
      uebernehmeGroesse(bild.naturalWidth, bild.naturalHeight);
      return;
    }
    setMedienGroesse(null);
  }, [videoStream, bildUrl, uebernehmeGroesse]);

  const gueltig = istGueltigesViereck(entwurf);

  function uebernehmeEcken(naechste: Ecken) {
    entwurfRef.current = naechste;
    setEntwurf(naechste);
    onAendern?.(naechste);
  }

  function aktualisiereEcke(index: number, x: number, y: number) {
    const naechste = kopiereEcken(entwurfRef.current);
    naechste[index] = [normiereWert(x), normiereWert(y)];
    uebernehmeEcken(naechste);
  }

  function zeigerKoordinaten(e: PointerEvent<HTMLButtonElement>): [number, number] | null {
    const rect = buehneRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    return [(e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height];
  }

  function onPointerDown(index: number, e: PointerEvent<HTMLButtonElement>) {
    e.preventDefault();
    ziehIndex.current = index;
    if (typeof e.currentTarget.setPointerCapture === "function") {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic pointer events in test environments have no active browser pointer ID.
      }
    }
    const punkt = zeigerKoordinaten(e);
    if (punkt) aktualisiereEcke(index, punkt[0], punkt[1]);
  }

  function onPointerMove(index: number, e: PointerEvent<HTMLButtonElement>) {
    if (ziehIndex.current !== index) return;
    const punkt = zeigerKoordinaten(e);
    if (punkt) aktualisiereEcke(index, punkt[0], punkt[1]);
  }

  function onPointerUp(index: number, e: PointerEvent<HTMLButtonElement>) {
    if (ziehIndex.current !== index) return;
    ziehIndex.current = null;
    if (typeof e.currentTarget.releasePointerCapture === "function") {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if capture was not acquired.
      }
    }
  }

  function verschiebeEcke(index: number, dx: number, dy: number) {
    const [altX, altY] = entwurfRef.current[index];
    aktualisiereEcke(index, altX + dx, altY + dy);
  }

  function onGriffTaste(index: number, e: KeyboardEvent<HTMLButtonElement>) {
    const schritt = e.shiftKey ? SCHRITT_GROB : SCHRITT_FEIN;
    switch (e.key) {
      case "ArrowLeft":
        e.preventDefault();
        verschiebeEcke(index, -schritt, 0);
        break;
      case "ArrowRight":
        e.preventDefault();
        verschiebeEcke(index, schritt, 0);
        break;
      case "ArrowUp":
        e.preventDefault();
        verschiebeEcke(index, 0, -schritt);
        break;
      case "ArrowDown":
        e.preventDefault();
        verschiebeEcke(index, 0, schritt);
        break;
      case "Enter":
        if (gueltig) {
          e.preventDefault();
          onSpeichern(kopiereEcken(entwurf));
        }
        break;
      default:
        break;
    }
  }

  function onRahmenTaste(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape" && onAbbrechen) {
      e.preventDefault();
      e.stopPropagation();
      onAbbrechen();
    }
  }

  function zuruecksetzen() {
    uebernehmeEcken(kopiereEcken(STANDARD_ECKEN));
  }

  const punkteSvg = entwurf.map(([x, y]) => `${x * 100},${y * 100}`).join(" ");
  const maskenPfad = `M 0 0 H 100 V 100 H 0 Z M ${entwurf
    .map(([x, y]) => `${x * 100} ${y * 100}`)
    .join(" L ")} Z`;
  const buehnenStil: CSSProperties | undefined = medienGroesse
    ? ({
        aspectRatio: `${medienGroesse.breite} / ${medienGroesse.hoehe}`,
        "--kamera-verhaeltnis": String(medienGroesse.breite / medienGroesse.hoehe),
      } as CSSProperties)
    : undefined;

  return (
    <div className="kamera-rahmen" onKeyDown={onRahmenTaste}>
      <p className="klein gedaempft">
        {uebersetze(
          sprache,
          "Ziehe die vier Ecken genau auf dein Whiteboard oder verschiebe sie mit den Pfeiltasten (Umschalt für größere Schritte). Alles außerhalb wird abgeschnitten.",
          "Drag the four corners onto your whiteboard or move them with the arrow keys (Shift for larger steps). Everything outside is cropped.",
        )}
      </p>

      <div className="kamera-rahmen-feld">
        <div
          ref={buehneRef}
          className="kamera-rahmen-buehne"
          style={buehnenStil}
          data-testid="kamera-rahmen-buehne"
        >
          {videoStream ? (
            <video
              ref={bindeVideo}
              className="kamera-vorschau-video"
              autoPlay
              muted
              playsInline
              onLoadedMetadata={(e) =>
                uebernehmeGroesse(e.currentTarget.videoWidth, e.currentTarget.videoHeight)
              }
              onResize={(e) =>
                uebernehmeGroesse(e.currentTarget.videoWidth, e.currentTarget.videoHeight)
              }
            />
          ) : bildUrl ? (
            <img
              ref={bildElRef}
              src={bildUrl}
              alt={uebersetze(
                sprache,
                "Kamerabild zum Ausrichten der vier Whiteboard-Ecken",
                "Camera image for aligning the four whiteboard corners",
              )}
              className="kamera-vorschau-bild"
              onLoad={(e) =>
                uebernehmeGroesse(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)
              }
            />
          ) : (
            <span className="kamera-vorschau-leer">
              {uebersetze(
                sprache,
                "Whiteboard-Rahmen ausrichten (normierte Fläche 0–100 %)",
                "Align whiteboard frame (normalized area 0–100%)",
              )}
            </span>
          )}

          <svg
            className="kamera-rahmen-svg"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <path d={maskenPfad} className="kamera-rahmen-maske" />
            <polygon
              points={punkteSvg}
              className={
                gueltig
                  ? "kamera-rahmen-linie"
                  : "kamera-rahmen-linie kamera-rahmen-linie-fehler"
              }
            />
          </svg>

          {entwurf.map(([x, y], index) => (
            <button
              key={index}
              type="button"
              data-ecke={index}
              className="kamera-ecke-griff"
              style={{ left: `${x * 100}%`, top: `${y * 100}%` }}
              aria-label={uebersetze(
                sprache,
                `Ecke ${eckenNamen[index]} (${prozent(x)} %, ${prozent(y)} %)`,
                `Corner ${eckenNamen[index]} (${prozent(x)}%, ${prozent(y)}%)`,
              )}
              onPointerDown={(e) => onPointerDown(index, e)}
              onPointerMove={(e) => onPointerMove(index, e)}
              onPointerUp={(e) => onPointerUp(index, e)}
              onPointerCancel={(e) => onPointerUp(index, e)}
              onKeyDown={(e) => onGriffTaste(index, e)}
            >
              {index + 1}
            </button>
          ))}
        </div>
      </div>

      <div className="kamera-rahmen-koordinaten">
        {entwurf.map(([x, y], index) => (
          <span key={index}>
            {index + 1}. {eckenNamen[index]}: {prozent(x)} %, {prozent(y)} %
          </span>
        ))}
      </div>

      {!gueltig && (
        <p className="fehler klein" role="alert">
          {uebersetze(
            sprache,
            "Die vier Ecken müssen ein konvexes Viereck ohne Überschneidung bilden.",
            "The four corners must form a convex quadrilateral without self-intersection.",
          )}
        </p>
      )}

      <div className="kamera-rahmen-aktionen">
        <div className="zeile-knoepfe">
          <button type="button" onClick={zuruecksetzen}>
            {uebersetze(sprache, "Zurücksetzen", "Reset")}
          </button>
          {onAbbrechen && (
            <button type="button" onClick={onAbbrechen}>
              {uebersetze(sprache, "Abbrechen", "Cancel")}
            </button>
          )}
        </div>
        <button
          type="button"
          className="primaer"
          disabled={!gueltig}
          onClick={() => onSpeichern(kopiereEcken(entwurf))}
        >
          {uebersetze(sprache, "Ecken speichern", "Save corners")}
        </button>
      </div>
    </div>
  );
}
