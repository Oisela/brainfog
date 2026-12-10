export type StrukturModus = "chat" | "lektion" | "mindmap" | "uebung" | "uebung_mindmap" | null;

export interface UebernommeneKachel {
  id: string;
  titel: string;
  vorlageKey: string;
  quelleHinweis: string;
}

export interface PausierterAnker {
  modus: "uebung" | "lektion";
  kapitelIdx: number;
  aufgabeIdx: number;
  titel: string;
}

export interface StrukturStand {
  modus: StrukturModus;
  kapitelIdx: number;
  aufgabeIdx: number;
  pdfOffen: boolean;
  /** Remembered return anchor when the learner jumps from Übung → Lektion (or back) mid-session. */
  pausiert: PausierterAnker | null;
  /** Tiles explicitly moved from the temporary right-hand Tafel into a Lektion chapter. */
  uebernommen: Record<number, readonly UebernommeneKachel[]>;
}

type Hoerer = () => void;
const hoerer = new Set<Hoerer>();

let stand: StrukturStand = {
  modus: null,
  kapitelIdx: 0,
  aufgabeIdx: 0,
  pdfOffen: false,
  pausiert: null,
  uebernommen: {},
};

function melde() {
  for (const h of hoerer) h();
}

export function strukturKontextText(s: StrukturStand): string | null {
  if (s.modus === "lektion") return `Lektion · Optik · Spalte ${s.kapitelIdx + 1}/5`;
  if (s.modus === "mindmap") return "Lektion · Übersichts-Whiteboard";
  if (s.modus === "uebung") {
    if (s.aufgabeIdx === 0) return "Übung · Blatt 9 · Spalte 1 (Theorie)";
    const nr = s.aufgabeIdx === 1 ? "1a" : s.aufgabeIdx === 2 ? "1b" : "2";
    return `Übung · Blatt 9 · Lösungsblatt (Aufg. ${nr})`;
  }
  if (s.modus === "uebung_mindmap") return "Übung · Blatt 9 · Abschluss-Whiteboard";
  return null;
}

/**
 * Shared state for the structured Tutor workspace (chapter columns + stacked tiles for Lektion,
 * 2-column Übung with Lösungsblatt, pause/return anchors so the Tutor always knows where we are).
 */
export const strukturBus = {
  abonniere(fn: Hoerer): () => void {
    hoerer.add(fn);
    return () => {
      hoerer.delete(fn);
    };
  },
  stand(): StrukturStand {
    return stand;
  },
  oeffne(modus: Exclude<StrukturModus, null>, opts?: { kapitelIdx?: number; aufgabeIdx?: number; pdfOffen?: boolean }) {
    stand = {
      ...stand,
      modus,
      kapitelIdx: opts?.kapitelIdx ?? (modus === stand.modus ? stand.kapitelIdx : 0),
      aufgabeIdx: opts?.aufgabeIdx ?? (modus === stand.modus ? stand.aufgabeIdx : 0),
      pdfOffen: opts?.pdfOffen ?? false,
    };
    melde();
  },
  wechsleMitRuecksprung(ziel: "lektion" | "uebung", opts?: { kapitelIdx?: number; aufgabeIdx?: number }) {
    const vorher: PausierterAnker | null =
      stand.modus === "uebung" || stand.modus === "lektion"
        ? {
            modus: stand.modus,
            kapitelIdx: stand.kapitelIdx,
            aufgabeIdx: stand.aufgabeIdx,
            titel: strukturKontextText(stand) ?? (stand.modus === "uebung" ? "Übung · Blatt 9" : "Lektion · Optik"),
          }
        : stand.pausiert;
    stand = {
      ...stand,
      modus: ziel,
      kapitelIdx: opts?.kapitelIdx ?? (ziel === "lektion" ? stand.kapitelIdx : 0),
      aufgabeIdx: opts?.aufgabeIdx ?? (ziel === "uebung" ? stand.aufgabeIdx : 0),
      pausiert: vorher,
    };
    melde();
  },
  zurueckZumPausierten() {
    if (!stand.pausiert) return;
    const ziel = stand.pausiert;
    stand = {
      ...stand,
      modus: ziel.modus,
      kapitelIdx: ziel.kapitelIdx,
      aufgabeIdx: ziel.aufgabeIdx,
      pausiert: null,
    };
    melde();
  },
  setzeKapitel(idx: number) {
    stand = { ...stand, kapitelIdx: idx };
    melde();
  },
  setzeAufgabe(idx: number) {
    stand = { ...stand, aufgabeIdx: idx };
    melde();
  },
  togglePdf() {
    stand = { ...stand, pdfOffen: !stand.pdfOffen };
    melde();
  },
  uebernehmeVonTafel(kachel: Omit<UebernommeneKachel, "id">) {
    const kap = stand.kapitelIdx;
    const bisher = stand.uebernommen[kap] ?? [];
    const neu: UebernommeneKachel = { ...kachel, id: `tafel-${Date.now()}` };
    stand = {
      ...stand,
      modus: stand.modus ?? "lektion",
      uebernommen: { ...stand.uebernommen, [kap]: [...bisher, neu] },
    };
    melde();
  },
  schliesse() {
    if (stand.modus === null) return;
    stand = { modus: null, kapitelIdx: 0, aufgabeIdx: 0, pdfOffen: false, pausiert: null, uebernommen: {} };
    melde();
  },
};
