import { useSyncExternalStore } from "react";

export type SpielAnsicht =
  | {
      id: "pruefung";
      bereich?: "import" | "schriftlich" | "muendlich";
      muendlichSchritt?: "start" | "sitzung" | "protokoll";
    }
  | {
      id: "latex";
      reiter?: "arbeitsflaeche" | "neu";
      zustand?: "normal" | "leer" | "laden" | "fehler";
    };

let aktiv: SpielAnsicht | null = null;
const hoerer = new Set<() => void>();

function melden() {
  for (const fn of hoerer) fn();
}

export const devSpielBus = {
  oeffne(ansicht: SpielAnsicht) {
    aktiv = { ...ansicht };
    melden();
  },
  schliesse() {
    if (!aktiv) return;
    aktiv = null;
    melden();
  },
  stand(): SpielAnsicht | null {
    return aktiv;
  },
  abonnieren(fn: () => void): () => void {
    hoerer.add(fn);
    return () => {
      hoerer.delete(fn);
    };
  },
};

export function useDevSpiel(): SpielAnsicht | null {
  return useSyncExternalStore(devSpielBus.abonnieren, devSpielBus.stand, () => null);
}
