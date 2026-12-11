import type { BuehnenBefehl } from "./api";

export type TafelBefehl = Extract<BuehnenBefehl, { art: "tafel" }>;

export interface TafelStand {
  /** The tafeln of today, oldest first. */
  tafeln: readonly TafelBefehl[];
  /** The one he picked; `null` follows the newest. */
  pos: number | null;
  /** A tafel came that the tab has not shown yet: its dot in the header. */
  neu: boolean;
  /** A tafel is currently open on the stage (`Buehne`), so the header marks Tafel active. */
  offen: boolean;
}

const LEER: TafelStand = { tafeln: [], pos: null, neu: false, offen: false };
let stand = LEER;
/** How often a tafel came again (the tutor carried it on): the frame loads the newest version. */
const wieder = new Map<string, number>();
const hoerer = new Set<() => void>();

function setze(neu: TafelStand) {
  stand = neu;
  for (const f of hoerer) f();
}

/**
 * The tafeln for the tab "Tafel" (0.8.11, B3), fed by `Buehne` from the commands of its history;
 * the tab and the dot in the header read them.
 */
export const tafelReiter = {
  stand: () => stand,
  abonniere(f: () => void) {
    hoerer.add(f);
    return () => {
      hoerer.delete(f);
    };
  },
  /** A new tafel: the tab jumps to it. One that came before moves to the end, as its newest version. */
  nimm(t: TafelBefehl) {
    const schon = stand.tafeln.some((x) => x.tafel === t.tafel);
    if (schon) wieder.set(t.tafel, (wieder.get(t.tafel) ?? 0) + 1);
    setze({ ...stand, tafeln: [...stand.tafeln.filter((x) => x.tafel !== t.tafel), t], pos: null, neu: !stand.offen });
  },
  /** For the key of the frame: changes when the same tafel is shown again. */
  fassung: (id: string) => wieder.get(id) ?? 0,
  /** Today's tafeln from before the start, in front of those since. */
  frueher: (alt: readonly TafelBefehl[]) =>
    setze({ ...stand, tafeln: [...alt, ...stand.tafeln], pos: stand.pos === null ? null : stand.pos + alt.length }),
  waehle: (pos: number) => setze({ ...stand, pos }),
  gesehen: () => {
    if (stand.neu) setze({ ...stand, neu: false });
  },
  setzeOffen(offen: boolean) {
    const neu = offen ? false : stand.neu;
    if (stand.offen === offen && stand.neu === neu) return;
    setze({ ...stand, offen, neu });
  },
  leere() {
    wieder.clear();
    setze(LEER);
  },
};
