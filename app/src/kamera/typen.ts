import { leseAppSprache, uebersetze, type AppSprache } from "../einstellungen/appSprache";

export type KameraStatus = "aus" | "bereit" | "bewegung" | "neu" | "gesendet";

export type KameraModus = "manuell" | "auto" | "live";

export type DrehungGrad = 0 | 90 | 180 | 270;

/** Normalized `[x, y]` corner coordinates in `0..1`. */
export type Ecke = [number, number];

/** Four corners in perimeter order: top-left, top-right, bottom-right, bottom-left. */
export type Ecken = [Ecke, Ecke, Ecke, Ecke];

export interface KameraGeraet {
  id: string;
  label: string;
}

export interface KameraProfil {
  kamera_id: string;
  name: string;
  ecken: Ecken;
  kontrast_an: boolean;
  drehung_grad: DrehungGrad;
  spiegeln: boolean;
}

export interface KameraKalibrierungStand {
  profil: KameraProfil | null;
  alle: KameraProfil[];
}

export interface FrameAuftrag {
  bild_base64: string;
  ecken: Ecken;
  modus: KameraModus;
  kontrast_an: boolean;
  drehung_grad: DrehungGrad;
  spiegeln: boolean;
  erzwingen: boolean;
  als_foto_speichern?: boolean;
  fach?: string | null;
}

export interface FrameErgebnis {
  status: KameraStatus;
  gesendet: boolean;
  breite: number;
  hoehe: number;
  diff_anteil: number;
  bereich: string;
  vorschau_data_url: string | null;
  jpeg_base64: string | null;
  foto_pfad: string | null;
  hinweis: string | null;
  /** `true` when the rectified JPEG was forwarded directly into an active Gemini Live session. */
  an_live_gesendet?: boolean;
}

export interface FotoErgebnis {
  pfad: string;
  breite: number;
  hoehe: number;
}

export interface KameraFehlerHinweis {
  meldung: string;
  hinweis: string;
}

export const STANDARD_ECKEN: Ecken = [
  [0.08, 0.08],
  [0.92, 0.08],
  [0.92, 0.92],
  [0.08, 0.92],
];

export const ECKEN_NAMEN: readonly [string, string, string, string] = [
  "Oben links",
  "Oben rechts",
  "Unten rechts",
  "Unten links",
];

const ECKEN_NAMEN_EN: readonly [string, string, string, string] = [
  "Top left",
  "Top right",
  "Bottom right",
  "Bottom left",
];

export function eckenNamenFuer(
  sprache: AppSprache = leseAppSprache(),
): readonly [string, string, string, string] {
  return sprache === "en" ? ECKEN_NAMEN_EN : ECKEN_NAMEN;
}

/** Clamps a finite coordinate to `0..1` and rounds to 4 decimal places. */
export function normiereWert(wert: number): number {
  if (!Number.isFinite(wert)) return 0;
  const geklemmt = Math.min(1, Math.max(0, wert));
  return Math.round(geklemmt * 10_000) / 10_000;
}

/** Validates that 4 normalized corners lie in `0..1` and form a convex, non-crossed quad. */
export function istGueltigesViereck(ecken: Ecken): boolean {
  for (const [x, y] of ecken) {
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) {
      return false;
    }
  }
  const kreuz: number[] = [];
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = ecken[i];
    const [bx, by] = ecken[(i + 1) % 4];
    const [cx, cy] = ecken[(i + 2) % 4];
    const z = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
    if (!Number.isFinite(z) || Math.abs(z) < 1e-6) return false;
    kreuz.push(z);
  }
  const positiv = kreuz[0] > 0;
  return kreuz.every((z) => (z > 0) === positiv);
}

export function naechsteDrehung(grad: DrehungGrad): DrehungGrad {
  switch (grad) {
    case 0:
      return 90;
    case 90:
      return 180;
    case 180:
      return 270;
    case 270:
      return 0;
  }
}

export function statusAnzeige(
  status: KameraStatus,
  gesendetVorS?: number | null,
  sprache: AppSprache = leseAppSprache(),
): { text: string; klasse: string } {
  switch (status) {
    case "aus":
      return { text: uebersetze(sprache, "Aus", "Off"), klasse: "status status-offen" };
    case "bereit":
      return { text: uebersetze(sprache, "Bereit", "Ready"), klasse: "status status-geloest" };
    case "bewegung":
      return {
        text: uebersetze(sprache, "Bewegung – warte …", "Motion – waiting …"),
        klasse: "status status-hilfe",
      };
    case "neu":
      return {
        text: uebersetze(sprache, "Neues erkannt", "Change detected"),
        klasse: "status status-laeuft",
      };
    case "gesendet":
      return {
        text:
          typeof gesendetVorS === "number" && gesendetVorS >= 0
            ? uebersetze(
                sprache,
                `Gesendet vor ${Math.round(gesendetVorS)} s`,
                `Sent ${Math.round(gesendetVorS)} s ago`,
              )
            : uebersetze(sprache, "Gesendet", "Sent"),
        klasse: "status status-geloest",
      };
  }
}

export function kameraFehlerAusAusnahme(
  fehler: unknown,
  sprache: AppSprache = leseAppSprache(),
): KameraFehlerHinweis {
  const code =
    typeof fehler === "string"
      ? fehler
      : fehler && typeof fehler === "object" && "name" in fehler && typeof fehler.name === "string"
        ? fehler.name
        : "";
  switch (code) {
    case "NotAllowedError":
    case "PermissionDeniedError":
    case "SecurityError":
      return {
        meldung: uebersetze(
          sprache,
          "Kamera-Zugriff wurde verweigert oder ist vom System gesperrt.",
          "Camera access was denied or is blocked by the system.",
        ),
        hinweis: uebersetze(
          sprache,
          "Erlaube den Kamera-Zugriff in den System-Berechtigungen (unter Linux: Desktop-Portal / Kamera-Freigabe) und klicke auf „Erneut prüfen“.",
          "Allow camera access in your system permissions (on Linux: desktop portal / camera permission) and click “Check again”.",
        ),
      };
    case "NotFoundError":
    case "DevicesNotFoundError":
      return {
        meldung: uebersetze(sprache, "Keine Kamera gefunden.", "No camera found."),
        hinweis: uebersetze(
          sprache,
          "Schließe eine Webcam oder virtuelle Handy-Kamera (z. B. DroidCam/OBS) an und klicke auf „Erneut prüfen“.",
          "Connect a webcam or virtual phone camera (e.g. DroidCam/OBS) and click “Check again”.",
        ),
      };
    case "NotReadableError":
    case "TrackStartError":
      return {
        meldung: uebersetze(
          sprache,
          "Die Kamera wird bereits von einer anderen App verwendet oder antwortet nicht.",
          "The camera is already in use by another app or not responding.",
        ),
        hinweis: uebersetze(
          sprache,
          "Schließe andere Video-Apps, stecke die Kamera bei Bedarf neu an und klicke auf „Erneut prüfen“.",
          "Close other video apps, reconnect the camera if needed, and click “Check again”.",
        ),
      };
    case "OverconstrainedError":
      return {
        meldung: uebersetze(
          sprache,
          "Die gewählte Kamera unterstützt die angeforderte Auflösung nicht.",
          "The selected camera does not support the requested resolution.",
        ),
        hinweis: uebersetze(
          sprache,
          "Wähle eine andere Kamera aus oder klicke auf „Erneut prüfen“.",
          "Choose another camera or click “Check again”.",
        ),
      };
    case "NichtUnterstuetzt":
      return {
        meldung: uebersetze(
          sprache,
          "Diese Umgebung unterstützt keinen direkten Kamera-Zugriff im WebView.",
          "This environment does not support direct camera access in the WebView.",
        ),
        hinweis: uebersetze(
          sprache,
          "Prüfe die System-Unterstützung für MediaStream (unter Linux: PipeWire und xdg-desktop-portal) und klicke auf „Erneut prüfen“.",
          "Check system MediaStream support (on Linux: PipeWire and xdg-desktop-portal) and click “Check again”.",
        ),
      };
    default:
      return {
        meldung: uebersetze(sprache, "Kamera konnte nicht gestartet werden.", "Could not start camera."),
        hinweis: uebersetze(
          sprache,
          "Prüfe Anschluss und System-Berechtigung der Kamera und klicke auf „Erneut prüfen“.",
          "Check the camera connection and system permissions and click “Check again”.",
        ),
      };
  }
}
