import type { TafelDaten } from "../../buehne/TafelBuehne";

export type HansKachelArt = "funktion" | "brewster" | "loesung" | "merksatz" | "mc" | "html";

export interface KachelZeigerPunkt {
  /** Whether the real Tutor mouse points on the open PDF (left) or the HTML tile stage (right). */
  ziel?: "pdf" | "kachel";
  /** Horizontal position in % of the target surface (0–100). */
  x: number;
  /** Vertical position in % of the target surface (0–100). */
  y: number;
  /** Short spoken caption shown while the tutor points at this spot. */
  text: string;
}

export interface HansKachelEintrag {
  id: string;
  kurz: string;
  titel: string;
  art: HansKachelArt;
  hinweis?: string;
  /** Optional raw HTML for future live `erklaer_bauen` tiles rendered directly in this slot. */
  html?: string;
  /** Full Vault tafel payload (`tafel_quelle`) so geruest:1, KaTeX, scripts and template data render cleanly. */
  tafelDaten?: TafelDaten;
  /** Guided pointer waypoints so the tutor can point directly onto PDF & tile while explaining. */
  zeiger?: readonly KachelZeigerPunkt[];
}

export const STANDARD_HANS_KACHELN: readonly HansKachelEintrag[] = [
  {
    id: "snellius-funktion",
    kurz: "Funktion & Regler",
    titel: "Brechung & Verlauf interaktiv",
    art: "funktion",
    hinweis: "Kachel 1 · Grundidee im Plot testen",
    zeiger: [
      { ziel: "pdf", x: 46, y: 34, text: "1/3 · Links im PDF: Hier steht der Ausgangspunkt im Skriptum." },
      { ziel: "kachel", x: 38, y: 40, text: "2/3 · Rechts in der Kachel: So sieht derselbe Zusammenhang grafisch aus." },
      { ziel: "kachel", x: 52, y: 78, text: "3/3 · Zieh den Regler selbst und prüfe deine Vermutung." },
    ],
  },
  {
    id: "brewster-strahl",
    kurz: "Brewster 90°",
    titel: "Grenzfläche & Brewster-Winkel",
    art: "brewster",
    hinweis: "Kachel 2 · Regler auf 90° zwischen reflektiert & gebrochen",
    zeiger: [
      { ziel: "pdf", x: 48, y: 38, text: "1/4 · Links im PDF: Hier geht es um den Brewster-Winkel bei Glas." },
      { ziel: "kachel", x: 46, y: 42, text: "2/4 · Rechts auf der Kachel: Einfallender Strahl trifft hier auf die Grenzfläche." },
      { ziel: "kachel", x: 64, y: 38, text: "3/4 · Bei α_B = 56,3° stehen reflektierter & gebrochener Strahl exakt 90° zueinander." },
      { ziel: "kachel", x: 50, y: 78, text: "4/4 · Stell den Regler auf 90° — p-Polarisation fällt auf 0 %." },
    ],
  },
  {
    id: "brewster-loesung",
    kurz: "Lösungskachel",
    titel: "Lösungskachel · Herleitung tan(α_B) = n₂/n₁",
    art: "loesung",
    hinweis: "Kachel 3 · Schrittweise Lösung zum Skriptum",
    zeiger: [
      { ziel: "pdf", x: 44, y: 52, text: "1/3 · Links im PDF: Gegeben ist n₁ = 1,0 und Glas n₂ = 1,50." },
      { ziel: "kachel", x: 42, y: 48, text: "2/3 · In Snellius einsetzen: sin(β) wird direkt zu cos(α_B)." },
      { ziel: "kachel", x: 48, y: 82, text: "3/3 · Ergebnis: tan(α_B) = 1,50 ⇒ α_B ≈ 56,3°." },
    ],
  },
  {
    id: "brewster-merksatz",
    kurz: "Merken",
    titel: "Merken · Brewster-Winkel",
    art: "merksatz",
    hinweis: "Kachel 4 · G5-Knoten verknüpft",
    zeiger: [
      { ziel: "kachel", x: 50, y: 36, text: "1/2 · Diese eine Formel reicht für alle Brewster-Aufgaben." },
      { ziel: "pdf", x: 48, y: 40, text: "2/2 · Direkt mit dem offenen Dokument & deinem G5-Stand verknüpft." },
    ],
  },
  {
    id: "brewster-nachfrage-mc",
    kurz: "Nachfrage (MC)",
    titel: "Nachfrage · Warum fällt R_p auf 0 %?",
    art: "mc",
    hinweis: "Temporäre Nachfrage auf der Tafel (steht nicht fest in der Lektion)",
    zeiger: [
      { ziel: "kachel", x: 50, y: 44, text: "Kurzer Verständnis-Check direkt auf der Tafel — die Lektion links bleibt ruhig." },
    ],
  },
];

export interface HansKachelStand {
  offen: boolean;
  /** Compact voice/focus mode: collapses the chat below so the tile stage takes almost the whole column. */
  fokus: boolean;
  /** Active guided pointer playback step (`null` when pointer is idle). */
  zeigerSchritt: number | null;
  /** Incremented only when a real G5 synapse connection happens (fires the wave→taut animation). */
  g5Trigger: number;
  /** Clear ownership label so the user always sees whether this Tafel belongs to a PDF, Lektion, or Übung. */
  kontextLabel?: string;
  index: number;
  kacheln: readonly HansKachelEintrag[];
}

type Hoerer = () => void;

const hoerer = new Set<Hoerer>();
const STANDARD_KONTEXT = "dateien";
let aktuellerKontext = STANDARD_KONTEXT;

function leererStand(): HansKachelStand {
  return {
    offen: false,
    fokus: false,
    zeigerSchritt: null,
    g5Trigger: 0,
    index: 0,
    kacheln: STANDARD_HANS_KACHELN,
  };
}

let staende: Record<string, HansKachelStand> = {
  [STANDARD_KONTEXT]: leererStand(),
};

function hole(kontext?: string): { key: string; s: HansKachelStand } {
  const key = kontext || aktuellerKontext || STANDARD_KONTEXT;
  if (!staende[key]) staende[key] = leererStand();
  return { key, s: staende[key] };
}

function setze(key: string, neu: HansKachelStand) {
  staende = { ...staende, [key]: neu };
  melde();
}

function melde() {
  for (const h of hoerer) h();
}

function begrenze(index: number, laenge: number): number {
  if (laenge <= 0) return 0;
  return Math.max(0, Math.min(laenge - 1, index));
}

/**
 * Context-scoped state for the unified HTML tile stage inside the real Tutor side column
 * (`HansLeiste.tsx`). Each surface (`dateien` for PDF/MD, `tutor` for Lektion/Übung, etc.)
 * keeps its own Tafel state so a PDF's Tafel never wanders over to a Lektion or vice versa.
 */
export const hansKachelBus = {
  abonniere(fn: Hoerer): () => void {
    hoerer.add(fn);
    return () => {
      hoerer.delete(fn);
    };
  },
  setzeAktivenKontext(kontext: string) {
    if (!kontext || aktuellerKontext === kontext) return;
    aktuellerKontext = kontext;
    if (!staende[kontext]) staende = { ...staende, [kontext]: leererStand() };
  },
  standFuer(kontext: string): HansKachelStand {
    return hole(kontext).s;
  },
  stand(): HansKachelStand {
    return hole().s;
  },
  oeffne(
    index?: number,
    opts?: { fokus?: boolean; zeiger?: boolean; kontext?: string; kontextLabel?: string },
  ) {
    const { key, s } = hole(opts?.kontext);
    const neuIndex = index === undefined ? s.index : begrenze(index, s.kacheln.length);
    const standardLabel = key === "dateien" ? "PDF / Dokument" : undefined;
    setze(key, {
      ...s,
      offen: true,
      index: neuIndex,
      fokus: opts?.fokus ?? s.fokus,
      zeigerSchritt: opts?.zeiger ? 0 : null,
      kontextLabel: opts?.kontextLabel ?? s.kontextLabel ?? standardLabel,
    });
  },
  schliesse(kontext?: string) {
    const { key, s } = hole(kontext);
    if (!s.offen) return;
    setze(key, { ...s, offen: false, fokus: false, zeigerSchritt: null });
  },
  umschalten(kontext?: string) {
    const { key, s } = hole(kontext);
    setze(key, { ...s, offen: !s.offen, fokus: false, zeigerSchritt: null });
  },
  waehle(index: number, kontext?: string) {
    const { key, s } = hole(kontext);
    setze(key, { ...s, index: begrenze(index, s.kacheln.length), zeigerSchritt: null });
  },
  setzeFokus(fokus: boolean, kontext?: string) {
    const { key, s } = hole(kontext);
    setze(key, { ...s, offen: true, fokus });
  },
  toggleFokus(kontext?: string) {
    const { key, s } = hole(kontext);
    setze(key, { ...s, fokus: !s.fokus });
  },
  setzeZeiger(schritt: number | null, kontext?: string) {
    const { key, s } = hole(kontext);
    const akt = s.kacheln[s.index];
    const max = akt?.zeiger?.length ?? 0;
    if (schritt === null || max === 0) {
      setze(key, { ...s, zeigerSchritt: null });
    } else {
      setze(key, { ...s, zeigerSchritt: Math.max(0, Math.min(max - 1, schritt)) });
    }
  },
  verbindeG5(kontext?: string) {
    const { key, s } = hole(kontext);
    setze(key, {
      ...s,
      offen: true,
      index: Math.min(3, s.kacheln.length - 1),
      g5Trigger: s.g5Trigger + 1,
    });
  },
  setzeKacheln(kacheln: readonly HansKachelEintrag[], index = 0, kontext?: string) {
    const { key, s } = hole(kontext);
    const liste = kacheln.length > 0 ? kacheln : STANDARD_HANS_KACHELN;
    setze(key, {
      offen: true,
      fokus: false,
      zeigerSchritt: null,
      g5Trigger: s.g5Trigger,
      index: begrenze(index, liste.length),
      kacheln: liste,
    });
  },
  zuruecksetzen() {
    aktuellerKontext = STANDARD_KONTEXT;
    staende = { [STANDARD_KONTEXT]: leererStand() };
    melde();
  },
};
