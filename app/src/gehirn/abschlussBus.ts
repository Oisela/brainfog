export interface EchterAbschluss {
  id: string;
  brettId?: string | null;
  titel: string;
  cortex?: string | null;
  art: "lektion" | "uebung";
  zusammenfassung: string;
  erstellt: string;
  status: "offen" | "bestaetigt" | "weg";
}

const SPEICHER_KEY = "brainfog.gehirn.abschluesse";

function liesGespeichert(): EchterAbschluss[] {
  try {
    if (typeof sessionStorage === "undefined") return [];
    const roh = sessionStorage.getItem(SPEICHER_KEY);
    if (!roh) return [];
    const parsed = JSON.parse(roh);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is EchterAbschluss =>
        !!x && typeof x.id === "string" && typeof x.titel === "string" && (x.art === "lektion" || x.art === "uebung"),
    );
  } catch {
    return [];
  }
}

function speichere(liste: readonly EchterAbschluss[]) {
  try {
    if (typeof sessionStorage === "undefined") return;
    if (liste.length === 0) sessionStorage.removeItem(SPEICHER_KEY);
    else sessionStorage.setItem(SPEICHER_KEY, JSON.stringify(liste));
  } catch {
    // Storage unavailable in restricted environments; in-memory state still works.
  }
}

type Hoerer = () => void;
const hoerer = new Set<Hoerer>();
let seq = 0;
let eintraege: EchterAbschluss[] = liesGespeichert();

function melde() {
  speichere(eintraege);
  for (const h of hoerer) h();
}

/**
 * Shared store transferring real completed Vault lessons & exercises from
 * `✓ Abschließen → Gehirn` into `GehirnVisualTab` so they appear as real open
 * completions and brain nodes instead of only hardcoded demo items (#1896).
 */
export const abschlussBus = {
  abonniere(fn: Hoerer): () => void {
    hoerer.add(fn);
    return () => {
      hoerer.delete(fn);
    };
  },
  liste(): readonly EchterAbschluss[] {
    return eintraege;
  },
  melde(daten: {
    brettId?: string | null;
    titel: string;
    cortex?: string | null;
    art: "lektion" | "uebung";
    zusammenfassung: string;
  }): string {
    const titel = daten.titel.trim();
    if (!titel) return "";
    const jetzt = new Date().toISOString();
    const vorhanden = daten.brettId
      ? eintraege.find((e) => e.brettId === daten.brettId)
      : eintraege.find((e) => e.titel === titel && e.art === daten.art);
    if (vorhanden) {
      eintraege = [
        { ...vorhanden, titel, cortex: daten.cortex ?? vorhanden.cortex, zusammenfassung: daten.zusammenfassung, erstellt: jetzt, status: "offen" },
        ...eintraege.filter((e) => e.id !== vorhanden.id),
      ];
      melde();
      return vorhanden.id;
    }
    const id = `abschluss-${++seq}-${Date.now()}`;
    eintraege = [
      {
        id,
        brettId: daten.brettId ?? null,
        titel,
        cortex: daten.cortex ?? null,
        art: daten.art,
        zusammenfassung: daten.zusammenfassung,
        erstellt: jetzt,
        status: "offen",
      },
      ...eintraege,
    ];
    melde();
    return id;
  },
  setzeStatus(id: string, status: EchterAbschluss["status"]) {
    if (!eintraege.some((e) => e.id === id)) return;
    eintraege = eintraege.map((e) => (e.id === id ? { ...e, status } : e));
    melde();
  },
  leere() {
    eintraege = [];
    seq = 0;
    melde();
  },
};
