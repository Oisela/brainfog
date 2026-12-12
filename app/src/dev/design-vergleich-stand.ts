import { useSyncExternalStore } from "react";

export type Entscheidung = "A" | "B" | "C";

export interface DesignFrageMeta {
  nr: number;
  id: string;
  kurz: string;
  titel: string;
  empfehlung: Entscheidung;
}

export const DESIGN_FRAGEN: readonly DesignFrageMeta[] = [
  { nr: 1, id: "pillen", kurz: "Pillen vs. eckig", titel: "Filter- & Impuls-Knöpfe", empfehlung: "A" },
  { nr: 2, id: "symbole", kurz: "Symbol-Knöpfe", titel: "Symbol-Knöpfe in Leisten & Zeilen", empfehlung: "A" },
  { nr: 3, id: "hoehen", kurz: "Knopf-Höhen (v2)", titel: "Knopf-Höhen (alle gleich groß, nur Farbe trennt)", empfehlung: "B" },
  { nr: 4, id: "menues", kurz: "Menüs & Pop-ups", titel: "Kontext- & Drei-Punkte-Menüs", empfehlung: "A" },
  { nr: 5, id: "listen", kurz: "Listen & Hover", titel: "Listenzeilen & Seitenleiste", empfehlung: "A" },
  { nr: 6, id: "karten", kurz: "Karten & Kacheln", titel: "Karten-Ecken, Flächen & Schatten", empfehlung: "A" },
  { nr: 7, id: "tabellen", kurz: "Tabellen", titel: "Daten-Tabellen in der App", empfehlung: "A" },
  { nr: 8, id: "reiter", kurz: "Reiter / Tabs", titel: "Horizontale Reiter (Tabs)", empfehlung: "A" },
  { nr: 9, id: "auswahl", kurz: "Segmentwahl (v2)", titel: "Segmentwahl (schmal & farbig)", empfehlung: "A" },
  { nr: 10, id: "chips", kurz: "Chips & Suche", titel: "Status-Chips & Suchfelder", empfehlung: "A" },
] as const;

const SPEICHER_KEY = "dev.designVergleich.wahl";

interface Stand {
  offen: boolean;
  fokusNr: number | null;
  wahl: Record<number, Entscheidung>;
}

function ladeWahl(): Record<number, Entscheidung> {
  try {
    const roh = localStorage.getItem(SPEICHER_KEY);
    if (!roh) return {};
    const parsed = JSON.parse(roh) as Record<string, unknown>;
    const out: Record<number, Entscheidung> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const nr = Number(k);
      if (Number.isInteger(nr) && (v === "A" || v === "B" || v === "C")) {
        out[nr] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

let stand: Stand = {
  offen: false,
  fokusNr: null,
  wahl: typeof localStorage === "undefined" ? {} : ladeWahl(),
};

const hoerer = new Set<() => void>();
function melde() {
  for (const h of hoerer) h();
}

export const designVergleich = {
  oeffne(nr?: number) {
    stand = { ...stand, offen: true, fokusNr: nr ?? stand.fokusNr };
    melde();
  },
  schliesse() {
    stand = { ...stand, offen: false };
    melde();
  },
  waehle(nr: number, opt: Entscheidung) {
    const neu = { ...stand.wahl, [nr]: opt };
    stand = { ...stand, wahl: neu };
    try {
      localStorage.setItem(SPEICHER_KEY, JSON.stringify(neu));
    } catch {
      // ignore storage errors
    }
    melde();
  },
  alleEmpfehlungen() {
    const neu: Record<number, Entscheidung> = {};
    for (const f of DESIGN_FRAGEN) neu[f.nr] = f.empfehlung;
    stand = { ...stand, wahl: neu };
    try {
      localStorage.setItem(SPEICHER_KEY, JSON.stringify(neu));
    } catch {
      // ignore
    }
    melde();
  },
  zuruecksetzen() {
    stand = { ...stand, wahl: {} };
    try {
      localStorage.removeItem(SPEICHER_KEY);
    } catch {
      // ignore
    }
    melde();
  },
  textZusammenfassung(): string {
    return DESIGN_FRAGEN.map((f) => `#${f.nr} ${f.kurz}: ${stand.wahl[f.nr] ?? "offen"}`).join("\n");
  },
  abonniere(fn: () => void) {
    hoerer.add(fn);
    return () => {
      hoerer.delete(fn);
    };
  },
  lese(): Stand {
    return stand;
  },
};

export function useDesignVergleich(): Stand {
  return useSyncExternalStore(designVergleich.abonniere, designVergleich.lese);
}
