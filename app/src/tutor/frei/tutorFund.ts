export interface FundPunkt {
  id: string;
  /** Short chip label shown in the compact completed row (e.g. "Vorwissen"). */
  kurz: string;
  /** One-line explanation shown while checking off and inside "Details". */
  detail: string;
}

export interface FundAktion {
  label: string;
  primaer?: boolean;
  onClick: () => void;
}

export type TutorFundStand =
  | null
  | {
      art: "fund";
      /** Stable run id so triggering the same check-off again replays cleanly. */
      lauf: number;
      titel: string;
      punkte: readonly FundPunkt[];
      /** Automatically collapses details to a quiet 1-line check chip strip once finished. */
      autoKompakt?: boolean;
      aktion?: FundAktion;
    }
  | {
      art: "frage";
      frage: string;
      antwort: string;
      aktionen: readonly FundAktion[];
    };

let stand: TutorFundStand = null;
let laufZaehler = 0;
const hoerer = new Set<() => void>();

function melde() {
  for (const h of hoerer) h();
}

/**
 * Real in-app tutor preparation & direct-reply strip rendered inside `HansLeiste`'s `inhalt` slot.
 * Shows animated check-offs ("gefunden: Thema, Vorwissen, Wiederholungen, Notation") cleanly above
 * the tutor input without covering the whiteboard or leaking any dev-dashboard chrome into the app.
 */
export const tutorFund = {
  zustand: (): TutorFundStand => stand,
  abonniere(h: () => void) {
    hoerer.add(h);
    return () => void hoerer.delete(h);
  },
  zeigeFund(titel: string, punkte: readonly FundPunkt[], optionen?: { aktion?: FundAktion; autoKompakt?: boolean }) {
    stand = {
      art: "fund",
      lauf: ++laufZaehler,
      titel,
      punkte,
      autoKompakt: optionen?.autoKompakt ?? true,
      aktion: optionen?.aktion,
    };
    melde();
  },
  zeigeFrage(frage: string, antwort: string, aktionen: readonly FundAktion[]) {
    stand = { art: "frage", frage, antwort, aktionen };
    melde();
  },
  leere() {
    if (!stand) return;
    stand = null;
    melde();
  },
};
