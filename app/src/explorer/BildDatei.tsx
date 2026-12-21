import { useEffect, useState, type ReactNode } from "react";
import type { Datei } from "../../../typen/Datei";
import { alsDataUrl, dateiname, tinte } from "../bild/bild";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import type { ExplorerApi } from "./api";

const BILD_ENDUNGEN = new Set(["png", "jpg", "jpeg", "webp", "gif", "svg"]);
const VISION_BILD_ENDUNGEN = new Set(["png", "jpg", "jpeg", "webp"]);
const ZOOM_STUFEN = [50, 75, 100, 125, 150, 200, 300];

/** Image extensions the Explorer displays directly (#2013). */
export const istBildEndung = (art: string): boolean => BILD_ENDUNGEN.has(art);

/** Image extensions supported as Vision sources for lessons and exercises (#2013). */
export const istVisionBildEndung = (art: string): boolean => VISION_BILD_ENDUNGEN.has(art);

function gifDataUrl(bytes: ArrayBuffer): string {
  const b = new Uint8Array(bytes);
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) {
    s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  }
  return `data:image/gif;base64,${btoa(s)}`;
}

function bildDataUrl(bytes: ArrayBuffer, pfad: string): string {
  if (pfad.toLowerCase().endsWith(".gif")) return gifDataUrl(bytes);
  return alsDataUrl(bytes, pfad, tinte());
}

/**
 * Displays an image file (`.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.svg`) in the Explorer's
 * content pane with fit/zoom controls and the lesson/exercise actions (#2013).
 */
export function BildDatei({
  api,
  vault,
  datei,
  kopf,
  onExternOeffnen,
}: {
  api: Pick<ExplorerApi, "lesen">;
  vault: string;
  datei: Datei;
  kopf?: ReactNode;
  onExternOeffnen?: () => void;
}) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [url, setUrl] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number | null>(null);
  const name = dateiname(datei.pfad);

  useEffect(() => {
    let weg = false;
    setUrl(null);
    setFehler(null);
    setZoom(null);
    api
      .lesen(vault, datei.kennung)
      .then((bytes) => {
        if (!weg) setUrl(bildDataUrl(bytes, datei.pfad));
      })
      .catch((e) => {
        if (!weg) setFehler(e instanceof Error ? e.message : String(e));
      });
    return () => {
      weg = true;
    };
  }, [api, vault, datei.kennung, datei.pfad]);

  function zoomSchritt(richtung: -1 | 1) {
    setZoom((aktuell) => {
      if (aktuell === null) return richtung < 0 ? 75 : 125;
      const idx = ZOOM_STUFEN.indexOf(aktuell);
      if (idx < 0) return 100;
      return ZOOM_STUFEN[Math.min(ZOOM_STUFEN.length - 1, Math.max(0, idx + richtung))];
    });
  }

  return (
    <div className="explorer-bild" aria-label={t(`Bild ${name}`, `Image ${name}`)}>
      <div className="explorer-bild-kopf">
        <h2 className="explorer-bild-name">{name}</h2>
        <div className="explorer-bild-zoom" role="group" aria-label={t("Bildgröße", "Image zoom")}>
          <button
            type="button"
            aria-label={t("Verkleinern", "Zoom out")}
            title={t("Verkleinern", "Zoom out")}
            disabled={zoom === ZOOM_STUFEN[0]}
            onClick={() => zoomSchritt(-1)}
          >
            −
          </button>
          <button
            type="button"
            aria-label={t("Größe zurücksetzen", "Reset zoom")}
            title={t("Größe zurücksetzen", "Reset zoom")}
            onClick={() => setZoom((z) => (z === null ? 100 : null))}
          >
            {zoom === null ? t("Einpassen", "Fit") : `${zoom}%`}
          </button>
          <button
            type="button"
            aria-label={t("Vergrößern", "Zoom in")}
            title={t("Vergrößern", "Zoom in")}
            disabled={zoom === ZOOM_STUFEN[ZOOM_STUFEN.length - 1]}
            onClick={() => zoomSchritt(1)}
          >
            +
          </button>
        </div>
        {(kopf || onExternOeffnen) && (
          <div className="explorer-bild-aktionen">
            {kopf}
            {onExternOeffnen && (
              <button
                type="button"
                title={t("Bild im Standardprogramm öffnen", "Open image in default app")}
                onClick={onExternOeffnen}
              >
                {t("Extern öffnen", "Open externally")}
              </button>
            )}
          </div>
        )}
      </div>
      <div className="explorer-bild-buehne">
        {fehler ? (
          <p className="fehler explorer-leer" role="alert">
            {fehler}
          </p>
        ) : !url ? (
          <p className="gedaempft explorer-leer">{t("Wird gelesen …", "Loading …")}</p>
        ) : (
          <img
            className={zoom === null ? "explorer-bild-inhalt" : "explorer-bild-inhalt explorer-bild-gezoomt"}
            src={url}
            alt={name}
            style={zoom === null ? undefined : { width: `${zoom}%` }}
          />
        )}
      </div>
    </div>
  );
}
