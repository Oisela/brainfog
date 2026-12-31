import type { PlanStand } from "../../../typen/PlanStand";
import { plan } from "./lektion";
import { tutorBrett } from "./seite";

/** Where he is in the lesson or exercise on the open whiteboard. */
export interface PlanOrt {
  modus: "lektion" | "uebung";
  brettId: string;
  titel: string;
  cortex: string | null;
  /** 0-based step of the plan, 0 before the first. */
  schritt: number;
  anzahl: number;
}

let zuletzt: { brett: unknown; stand: PlanStand | null; ort: PlanOrt | null } | null = null;

/** Read from the open whiteboard and its plan, nothing stored; `null` in free mode or once finished. */
export const planOrt = {
  stand(): PlanOrt | null {
    const brett = tutorBrett.zustand();
    const s = plan.stand(brett?.brett ?? null);
    // The same object while nothing changed, as `useSyncExternalStore` needs it.
    if (zuletzt && zuletzt.brett === brett && zuletzt.stand === s) return zuletzt.ort;
    const schritte = s?.schritte ?? [];
    const ort: PlanOrt | null =
      brett && s && s.ablauf !== "frei" && !s.fertig
        ? {
            modus: s.ablauf === "uebung" ? "uebung" : "lektion",
            brettId: brett.brett,
            titel: brett.titel,
            cortex: tutorBrett.meta()?.cortex ?? null,
            schritt: Math.max(0, schritte.findIndex((p) => p.stand === "aktuell")),
            anzahl: schritte.length,
          }
        : null;
    zuletzt = { brett, stand: s, ort };
    return ort;
  },
  abonniere(l: () => void): () => void {
    const a = tutorBrett.abonniere(l);
    const b = plan.abonniere(l);
    return () => {
      a();
      b();
    };
  },
};

/** One line for the tutor and the context bar, e.g. `Lektion · Gauß · Schritt 2/5`. */
export function planKontextText(o: PlanOrt | null): string | null {
  if (!o) return null;
  const [was, schritt] = o.modus === "lektion" ? ["Lektion", "Schritt"] : ["Übung", "Aufgabe"];
  return [was, o.titel.trim(), o.anzahl > 0 ? `${schritt} ${o.schritt + 1}/${o.anzahl}` : ""].filter(Boolean).join(" · ");
}

export interface SeitenastAnzeige {
  badge: string;
  zurueck: string;
  schritt: number | null;
  anzahl: number | null;
}

/** Compact i18n labels for an active side-question branch (badge + 1-click return button, Karte 3352). */
export function seitenastText(
  ort: PlanOrt | null,
  seitenast: { punkt?: number | null } | null | undefined,
  sprache: "de" | "en" = "de",
): SeitenastAnzeige | null {
  if (!seitenast) return null;
  const schritt =
    typeof seitenast.punkt === "number" && seitenast.punkt >= 0
      ? seitenast.punkt + 1
      : ort && ort.anzahl > 0
        ? ort.schritt + 1
        : null;
  const anzahl = ort && ort.anzahl > 0 ? ort.anzahl : null;
  if (sprache === "en") {
    const pos = schritt !== null ? (anzahl !== null ? `Step ${schritt}/${anzahl}` : `Step ${schritt}`) : null;
    return {
      badge: pos ? `Side question · ${pos} paused` : "Side question · paused",
      zurueck: schritt !== null ? `Back to step ${schritt}` : "Back to lesson",
      schritt,
      anzahl,
    };
  }
  const pos = schritt !== null ? (anzahl !== null ? `Schritt ${schritt}/${anzahl}` : `Schritt ${schritt}`) : null;
  return {
    badge: pos ? `Zwischenfrage · ${pos} pausiert` : "Zwischenfrage · pausiert",
    zurueck: schritt !== null ? `Zurück zu Schritt ${schritt}` : "Zurück zur Lektion",
    schritt,
    anzahl,
  };
}
