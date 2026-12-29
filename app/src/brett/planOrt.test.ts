import { afterEach, describe, expect, it, vi } from "vitest";

const staende = vi.hoisted(() => new Map<string, unknown>());
vi.mock("./lektion", () => ({ plan: { stand: (b: string | null) => (b && staende.get(b)) || null, abonniere: () => () => {} } }));

import { planKontextText, planOrt } from "./planOrt";
import { tutorBrett } from "./seite";

afterEach(() => {
  staende.clear();
  tutorBrett.setze(null);
});

const schritte = (n: number, akt: number) => Array.from({ length: n }, (_, i) => ({ titel: `P${i}`, stand: i === akt ? "aktuell" : "offen" }));

describe("planOrt (0.9, WBB1)", () => {
  it("reads the lesson and its step from the plan of the open whiteboard and keeps the object while nothing changes", () => {
    staende.set("B1", { ablauf: "lektion", schritte: schritte(5, 1) });
    tutorBrett.setze({ art: "brett", brett: "B1", titel: "Gauß" }, { ablauf: "lektion", cortex: "T3" });
    expect(planOrt.stand()).toEqual({ modus: "lektion", brettId: "B1", titel: "Gauß", cortex: "T3", schritt: 1, anzahl: 5 });
    expect(planOrt.stand()).toBe(planOrt.stand());
    expect(planKontextText(planOrt.stand())).toBe("Lektion · Gauß · Schritt 2/5");
    staende.set("B1", { ablauf: "lektion", schritte: schritte(5, 2) });
    expect(planOrt.stand()?.schritt).toBe(2);
  });

  it("is null in free mode, once finished, and without a board", () => {
    expect(planOrt.stand()).toBeNull();
    staende.set("B1", { ablauf: "frei", fertig: false, schritte: schritte(2, 0) });
    tutorBrett.setze({ art: "brett", brett: "B1", titel: "Frei" });
    expect(planOrt.stand()).toBeNull();
    expect(planKontextText(null)).toBeNull();

    const erledigt = Array.from({ length: 3 }, (_, i) => ({ titel: `P${i}`, stand: "erledigt" }));
    staende.set("B2", { ablauf: "lektion", fertig: true, schritte: erledigt });
    tutorBrett.setze({ art: "brett", brett: "B2", titel: "Gauß" }, { ablauf: "lektion", cortex: "T3" });
    expect(planOrt.stand()).toBeNull();
    expect(planKontextText(planOrt.stand())).toBeNull();

    staende.set("B3", { ablauf: "uebung", fertig: true, schritte: erledigt });
    tutorBrett.setze({ art: "brett", brett: "B3", titel: "Blatt 1" }, { ablauf: "uebung", cortex: "T3" });
    expect(planOrt.stand()).toBeNull();
  });
});
