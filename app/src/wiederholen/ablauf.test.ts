import { describe, expect, it } from "vitest";
import type { Taste } from "../layout/tastatur";
import {
  kalibrierungSatz,
  kartenPruefpunkte,
  MAX_RUECKKEHR,
  nachNote,
  neueRunde,
  rundenTaste,
  vorschlagNote,
  waehle,
  wirkungSatz,
  type Phase,
} from "./ablauf";
import type { Karte } from "./api";

function karte(id: string, mc = false): Karte {
  return {
    id,
    art: mc ? "mc" : "formel",
    frage: id,
    auftrag: "",
    antwort: "",
    gueltig_wenn: null,
    grenzfaelle: [],
    fallen: [],
    optionen: [],
    richtig: [],
    stichworte_zuerst: mc,
    ohne_optionen: false,
    thema_titel: null,
    quelle: null,
    luecke: null,
    thema: null,
    eintippen: false,
  };
}

function taste(key: string, mods: Partial<Taste> & { repeat?: boolean } = {}) {
  return { key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods };
}

const lage = (phase: Phase, mehr = {}) => ({ phase, imTextfeld: false, aufBedienelement: false, ...mehr });

describe("Runde", () => {
  it("goes on with the form the core names for a card that failed", () => {
    const frei = { ...karte("A"), ohne_optionen: true };
    const mc = karte("A", true);
    const r = nachNote(neueRunde([frei, karte("B")]), 1, mc);
    expect(r.schlange).toEqual([karte("B"), mc]);
    expect(nachNote(r, 3).phase).toBe("stichworte");
    // A card that goes on as it is keeps its form.
    expect(nachNote(neueRunde([frei, karte("B")]), 1, null).schlange[1]).toBe(frei);
  });

  it("starts a quick card with the question and multiple choice with the own words", () => {
    expect(neueRunde([karte("a")]).phase).toBe("frage");
    expect(neueRunde([karte("a", true)]).phase).toBe("stichworte");
    const r = nachNote(neueRunde([karte("a"), karte("b", true)]), 3);
    expect(r.schlange.map((k) => k.id)).toEqual(["b"]);
    expect(r.phase).toBe("stichworte");
  });

  it("sends a failed card to the back, a limited number of times", () => {
    let r = neueRunde([karte("a"), karte("b")]);
    r = nachNote(r, 1);
    expect(r.schlange.map((k) => k.id)).toEqual(["b", "a"]);
    r = nachNote(r, 3);
    for (let i = 0; i < MAX_RUECKKEHR - 1; i++) r = nachNote(r, 1);
    expect(r.schlange.map((k) => k.id)).toEqual(["a"]);
    expect(nachNote(r, 1).schlange).toEqual([]);
  });

  it("does not bring back a hard or a good card", () => {
    expect(nachNote(neueRunde([karte("a")]), 2).schlange).toEqual([]);
    expect(nachNote(neueRunde([karte("a")]), 3).schlange).toEqual([]);
  });

  it("chooses one option or several", () => {
    expect(waehle([1], 2, false)).toEqual([2]);
    expect(waehle([1], 2, true)).toEqual([1, 2]);
    expect(waehle([1, 2], 1, true)).toEqual([2]);
  });
});

describe("rundenTaste", () => {
  it("turns a card with space and rates it with 1, 2 and 3", () => {
    expect(rundenTaste(taste(" "), lage("frage"))).toEqual({ art: "weiter" });
    expect(rundenTaste(taste("Enter"), lage("frage"))).toEqual({ art: "weiter" });
    expect(rundenTaste(taste("1"), lage("frage"))).toBeNull();
    expect(rundenTaste(taste("3"), lage("antwort"))).toEqual({ art: "note", note: 3 });
    expect(rundenTaste(taste("4"), lage("antwort"))).toBeNull();
    expect(rundenTaste(taste(" "), lage("antwort"))).toBeNull();
  });

  it("opens the card with E, but not while typing", () => {
    expect(rundenTaste(taste("e"), lage("frage"))).toEqual({ art: "bearbeiten" });
    expect(rundenTaste(taste("E", { shiftKey: true }), lage("antwort"))).toBeNull();
    expect(rundenTaste(taste("e"), lage("stichworte", { imTextfeld: true }))).toBeNull();
  });

  it("ends with Esc from anywhere, also while typing", () => {
    for (const phase of ["frage", "antwort", "stichworte", "optionen", "ergebnis"] as Phase[]) {
      expect(rundenTaste(taste("Escape"), lage(phase, { imTextfeld: true }))).toEqual({ art: "ende" });
    }
    expect(rundenTaste(taste("Escape", { shiftKey: true }), lage("frage"))).toBeNull();
  });

  it("leaves the text to the field and the keys of a button to the button", () => {
    expect(rundenTaste(taste(" "), lage("stichworte", { imTextfeld: true }))).toBeNull();
    expect(rundenTaste(taste("2"), lage("stichworte", { imTextfeld: true }))).toBeNull();
    expect(rundenTaste(taste(" "), lage("frage", { aufBedienelement: true }))).toBeNull();
    expect(rundenTaste(taste("w", { altKey: true }), lage("stichworte", { imTextfeld: true }))).toEqual({
      art: "weiss_nicht",
    });
  });

  it("picks options by number and checks with space", () => {
    expect(rundenTaste(taste("2"), lage("optionen"))).toEqual({ art: "option", nr: 1 });
    expect(rundenTaste(taste(" "), lage("optionen"))).toEqual({ art: "weiter" });
    expect(rundenTaste(taste(" "), lage("ergebnis"))).toEqual({ art: "weiter" });
  });

  it("ignores held keys and global shortcuts", () => {
    expect(rundenTaste(taste("3", { repeat: true }), lage("antwort"))).toBeNull();
    expect(rundenTaste(taste("1", { ctrlKey: true }), lage("antwort"))).toBeNull();
  });
});

describe("wirkungSatz", () => {
  it("speaks of the effect in plain time", () => {
    const satz = (haelt_tage: number) => wirkungSatz({ karten: 5, haelt_tage, gewusst: 5, muehe: 0, nicht_gewusst: 0, hakte: [] });
    expect(satz(0)).toBe("Das hält bis morgen.");
    expect(satz(1)).toBe("Das hält bis morgen.");
    expect(satz(4)).toBe("Das hält jetzt rund 4 Tage.");
    expect(satz(8)).toBe("Das hält jetzt rund eine Woche.");
    expect(satz(21)).toBe("Das hält jetzt rund 3 Wochen.");
    expect(satz(30)).toBe("Das hält jetzt rund einen Monat.");
    expect(satz(90)).toBe("Das hält jetzt rund 3 Monate.");
  });
});

describe("kalibrierungSatz", () => {
  it("stays silent without enough data and classifies with rounded percentages", () => {
    expect(
      kalibrierungSatz({
        selbst_quote: 1,
        pruefung_quote: 0,
        abweichung: 1,
        reviews: 4,
        pruefungen: 0,
        einordnung: "zu_wenig_daten",
      }),
    ).toBeNull();
    expect(
      kalibrierungSatz({
        selbst_quote: 1,
        pruefung_quote: 0.5,
        abweichung: 0.5,
        reviews: 5,
        pruefungen: 1,
        einordnung: "ueberschaetzt",
      }),
    ).toBe(
      "Kalibrierung: Du schätzt dich bei Karten höher ein als in Probeprüfungen (100 % vs. 50 %, 5 Bewertungen · 1 Probeprüfung).",
    );
    expect(
      kalibrierungSatz({
        selbst_quote: 0.4,
        pruefung_quote: 0.85,
        abweichung: -0.45,
        reviews: 5,
        pruefungen: 2,
        einordnung: "unterschaetzt",
      }),
    ).toBe(
      "Kalibrierung: In Probeprüfungen warst du stärker als bei deinen Karten (40 % vs. 85 %, 5 Bewertungen · 2 Probeprüfungen).",
    );
    expect(
      kalibrierungSatz({
        selbst_quote: 0.8,
        pruefung_quote: 0.72,
        abweichung: 0.08,
        reviews: 10,
        pruefungen: 2,
        einordnung: "passend",
      }),
    ).toBe(
      "Kalibrierung: Deine Selbstbewertung passt zu den Probeprüfungen (80 % vs. 72 %, 10 Bewertungen · 2 Probeprüfungen).",
    );
  });
});

describe("Pruefpunkte-Helfer (FL5B)", () => {
  it("liefert erst ab zwei Pruefpunkten eine Checkliste", () => {
    expect(kartenPruefpunkte(karte("a"))).toEqual([]);
    expect(kartenPruefpunkte({ ...karte("a"), pruefpunkte: [] })).toEqual([]);
    expect(
      kartenPruefpunkte({
        ...karte("a"),
        pruefpunkte: [{ text: "Nur einer", erfuellt: false, pflicht: false, gewicht: 1 }],
      }),
    ).toEqual([]);
    const punkte = [
      { text: "Formel exakt", erfuellt: false, pflicht: false, gewicht: 1 },
      { text: "Gültigkeitsbereich", erfuellt: false, pflicht: false, gewicht: 1 },
    ];
    expect(kartenPruefpunkte({ ...karte("a"), pruefpunkte: punkte })).toEqual(punkte);
  });

  it("bildet Kernstufen 1..=4 auf die drei UI-Tasten 1..=3 ab", () => {
    expect(vorschlagNote(1)).toBe(1);
    expect(vorschlagNote(2)).toBe(2);
    expect(vorschlagNote(3)).toBe(3);
    expect(vorschlagNote(4)).toBe(3);
    expect(vorschlagNote(null)).toBeNull();
    expect(vorschlagNote(undefined)).toBeNull();
    expect(vorschlagNote(0)).toBeNull();
    expect(vorschlagNote(5)).toBeNull();
    expect(vorschlagNote(2.5)).toBeNull();
  });
});
