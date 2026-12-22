import { useEffect, useState } from "react";

/** Hard ceiling for temporary scaling canvases (keeps WebKitGTK backing stores bounded). */
export const MAX_BILD_KANTE = 4096;
export const MAX_BILD_PIXEL = MAX_BILD_KANTE * MAX_BILD_KANTE;

/** Releases a temporary canvas's pixel buffer immediately instead of waiting for GC. */
export function freigebenCanvas(canvas: HTMLCanvasElement | null | undefined): void {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

/**
 * Scales dimensions proportionally down to fit within both edge and pixel caps.
 * Never enlarges; returns `null` for invalid or non-positive inputs.
 */
export function begrenzeBildMasse(
  breite: number,
  hoehe: number,
  { maxKante = MAX_BILD_KANTE, maxPixel = MAX_BILD_PIXEL }: { maxKante?: number; maxPixel?: number } = {},
): { breite: number; hoehe: number } | null {
  if (
    !Number.isFinite(breite) ||
    !Number.isFinite(hoehe) ||
    breite <= 0 ||
    hoehe <= 0 ||
    !Number.isFinite(maxKante) ||
    !Number.isFinite(maxPixel) ||
    maxKante <= 0 ||
    maxPixel <= 0
  ) {
    return null;
  }
  const kantenFaktor = Math.min(1, maxKante / Math.max(breite, hoehe));
  const pixel = breite * hoehe;
  const pixelFaktor = pixel > maxPixel ? Math.sqrt(maxPixel / pixel) : 1;
  const faktor = Math.min(kantenFaktor, pixelFaktor);
  return {
    breite: Math.max(1, Math.round(breite * faktor)),
    hoehe: Math.max(1, Math.round(hoehe * faktor)),
  };
}

export interface ObjectUrlZustand {
  url: string | null;
  fehler: unknown;
}

/**
 * Loads a Blob into a managed ObjectURL and guarantees `URL.revokeObjectURL` on
 * source change, error, unmount, and late async completion after unmount/switch.
 */
export function useObjectUrl<T>(
  schluessel: T | null,
  lader: (schluessel: T) => Promise<Blob | null>,
): ObjectUrlZustand {
  const [zustand, setZustand] = useState<ObjectUrlZustand>({ url: null, fehler: null });

  useEffect(() => {
    if (schluessel === null) {
      setZustand({ url: null, fehler: null });
      return;
    }

    let aktiv = true;
    let erzeugteUrl: string | null = null;
    setZustand({ url: null, fehler: null });

    Promise.resolve()
      .then(() => lader(schluessel))
      .then(
        (blob) => {
          if (!blob) {
            if (aktiv) setZustand({ url: null, fehler: null });
            return;
          }
          if (!aktiv) return;
          const url = URL.createObjectURL(blob);
          erzeugteUrl = url;
          setZustand({ url, fehler: null });
        },
        (fehler) => {
          if (aktiv) setZustand({ url: null, fehler });
        },
      );

    return () => {
      aktiv = false;
      if (erzeugteUrl) {
        URL.revokeObjectURL(erzeugteUrl);
        erzeugteUrl = null;
      }
    };
  }, [schluessel, lader]);

  return zustand;
}
