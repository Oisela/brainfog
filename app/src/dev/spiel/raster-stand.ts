import { useSyncExternalStore } from "react";

/** Played state of the whiteboard-grid sketch (DEV only, konzepte/whiteboard-raster.md). */
export interface RasterSpielStand {
  offen: boolean;
  pdfOrt: "seite" | "brett" | "zu";
  karten: { id: number; text: string; seite: number; x: number; y: number }[];
  extraRaster: number;
  menue: { links: number; oben: number } | null;
  hinweis: string | null;
}

const START: RasterSpielStand = { offen: false, pdfOrt: "seite", karten: [], extraRaster: 0, menue: null, hinweis: null };
let stand: RasterSpielStand = START;
const hoerer = new Set<() => void>();

function setze(teil: Partial<RasterSpielStand>) {
  stand = { ...stand, ...teil };
  for (const h of hoerer) h();
}

export const rasterSpiel = {
  oeffne: (teil: Partial<RasterSpielStand> = {}) => setze({ ...START, offen: true, ...teil }),
  schliesse: () => setze({ offen: false }),
  setze,
  stand: () => stand,
};

export function useRasterSpiel(): RasterSpielStand {
  return useSyncExternalStore(
    (h) => {
      hoerer.add(h);
      return () => hoerer.delete(h);
    },
    () => stand,
  );
}
