import { describe, expect, it } from "vitest";
import type { Taste } from "../layout/tastatur";
import {
  antwortOhnePruefpunkte,
  hatAuswahlOptionen,
  kalibrierungSatz,
  kartenPruefpunkte,
  MAX_RUECKKEHR,
  nachNote,
  naechsterRhythmus,
  neueRunde,
  RHYTHMUS_START,
  rhythmusHinweisText,
  rundenFortschritt,
  rundenTaste,
  vorschlagNote,
  waehle,
  wirkungSatz,
  zielPhase,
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

describe("Abfrage-Modus & Auf-und-Ab-Rhythmus (#2641)", () => {
  const mcMitOptionen = (id: string): Karte => ({
    ...karte(id, true),
    optionen: [
      { index: 0, text: "A" },
      { index: 1, text: "B" },
    ],
    richtig: [0],
  });

  it("recognizes MC-capable cards and computes target phase per mode", () => {
    const mc = mcMitOptionen("m1");
    expect(hatAuswahlOptionen(mc)).toBe(true);
    expect(hatAuswahlOptionen(karte("f1"))).toBe(false);
    expect(hatAuswahlOptionen({ ...mc, eintippen: true })).toBe(false);
    expect(hatAuswahlOptionen({ ...mc, luecke: "$$x=1$$" })).toBe(false);

    expect(zielPhase(mc, "standard", "auswahl")).toBe("stichworte");
    expect(zielPhase(mc, "auswahl", "auswahl")).toBe("optionen");
    expect(zielPhase(mc, "frei", "auswahl")).toBe("frage");
    expect(zielPhase(mc, "rhythmus", "auswahl")).toBe("optionen");
    expect(zielPhase(mc, "rhythmus", "frei")).toBe("frage");
    // Cards without options stay on their native open question phase regardless of mode.
    expect(zielPhase(karte("f1"), "auswahl", "auswahl")).toBe("frage");
  });

  it("escalates to open recall after a confident MC answer and drops back with Auswahl-Hilfe on struggles", () => {
    const start = RHYTHMUS_START;
    expect(start).toEqual({ stufe: "auswahl", hinweis: null });

    const gesteigert = naechsterRhythmus(start, { art: "mc", richtig: true, weissNicht: false });
    expect(gesteigert).toEqual({ stufe: "frei", hinweis: "gesteigert" });
    expect(rhythmusHinweisText(gesteigert.hinweis, gesteigert.stufe)).toContain("frei aus dem Kopf");

    // Clean open recall alternates gently back to Auswahl without a struggle hint.
    const welleZurueck = naechsterRhythmus(gesteigert, { art: "frei", note: 3 });
    expect(welleZurueck).toEqual({ stufe: "auswahl", hinweis: null });
    expect(rhythmusHinweisText(welleZurueck.hinweis, welleZurueck.stufe)).toBeNull();

    // Struggle (note 1 or 2) offers Auswahl-Hilfe.
    const haenger = naechsterRhythmus(gesteigert, { art: "frei", note: 2 });
    expect(haenger).toEqual({ stufe: "auswahl", hinweis: "auswahl_hilfe" });
    expect(rhythmusHinweisText(haenger.hinweis, haenger.stufe)).toContain("Auswahl-Hilfe");

    // Wrong or weissNicht MC stays on Auswahl with Auswahl-Hilfe.
    expect(naechsterRhythmus(start, { art: "mc", richtig: false, weissNicht: false })).toEqual({
      stufe: "auswahl",
      hinweis: "auswahl_hilfe",
    });
    expect(naechsterRhythmus(start, { art: "mc", richtig: true, weissNicht: true })).toEqual({
      stufe: "auswahl",
      hinweis: "auswahl_hilfe",
    });

    // Direct Auswahl-Hilfe request drops immediately to Auswahl.
    expect(naechsterRhythmus(gesteigert, { art: "auswahl_hilfe" })).toEqual({
      stufe: "auswahl",
      hinweis: "auswahl_hilfe",
    });
  });

  it("handles arrow keys, Ctrl+Enter, Alt+A and Alt+M in rundenTaste", () => {
    expect(rundenTaste(taste("ArrowDown"), lage("optionen"))).toEqual({ art: "option_fokus", richtung: 1 });
    expect(rundenTaste(taste("ArrowUp"), lage("optionen"))).toEqual({ art: "option_fokus", richtung: -1 });
    expect(rundenTaste(taste("ArrowDown"), lage("frage"))).toBeNull();
    expect(rundenTaste(taste("Enter", { ctrlKey: true }), lage("optionen", { aufBedienelement: true }))).toEqual({
      art: "weiter",
    });
    expect(rundenTaste(taste("a", { altKey: true }), lage("frage"))).toEqual({ art: "auswahl_hilfe" });
    expect(rundenTaste(taste("a", { altKey: true }), lage("optionen"))).toBeNull();
    expect(rundenTaste(taste("m", { altKey: true }), lage("frage"))).toEqual({ art: "modus_wechseln" });
    expect(rundenTaste(taste("m", { altKey: true }), lage("optionen"))).toEqual({ art: "modus_wechseln" });
    expect(rundenTaste(taste("m", { altKey: true }), lage("stichworte"))).toEqual({ art: "modus_wechseln" });
    expect(rundenTaste(taste("m", { altKey: true }), lage("antwort"))).toBeNull();
  });
});

describe("Erst-produzieren & Prüfpunkte-Doppelung (FL5-PROD)", () => {
  it("erlaubt Strg+Enter/Cmd+Enter zum Aufdecken aus dem Eingabefeld und schützt Leertaste/Ziffern/E", () => {
    expect(rundenTaste(taste("Enter", { ctrlKey: true }), lage("frage", { imTextfeld: true }))).toEqual({
      art: "weiter",
    });
    expect(rundenTaste(taste("Enter", { metaKey: true }), lage("frage", { imTextfeld: true }))).toEqual({
      art: "weiter",
    });
    expect(rundenTaste(taste(" "), lage("frage", { imTextfeld: true }))).toBeNull();
    expect(rundenTaste(taste("Enter"), lage("frage", { imTextfeld: true }))).toBeNull();
    expect(rundenTaste(taste("1"), lage("frage", { imTextfeld: true }))).toBeNull();
    expect(rundenTaste(taste("2"), lage("frage", { imTextfeld: true }))).toBeNull();
    expect(rundenTaste(taste("3"), lage("frage", { imTextfeld: true }))).toBeNull();
    expect(rundenTaste(taste("4"), lage("frage", { imTextfeld: true }))).toBeNull();
    expect(rundenTaste(taste("e"), lage("frage", { imTextfeld: true }))).toBeNull();
  });

  it("entfernt doppelte Prüfpunkt-Listenpunkte aus dem Rückseiten-Text, ohne Einleitung oder freie Antworten zu verlieren", () => {
    const punkte = [
      { text: "Formel exakt", erfuellt: false, pflicht: false, gewicht: 1 },
      { text: "Gültigkeitsbereich", erfuellt: false, pflicht: false, gewicht: 1 },
      { text: "Einheiten geprüft", erfuellt: false, pflicht: false, gewicht: 1 },
    ];

    // Reine Aufzählung, die 1:1 den Prüfpunkten entspricht -> leer, kein Doppel-Render.
    expect(antwortOhnePruefpunkte("- Formel exakt\n- Gültigkeitsbereich\n- Einheiten geprüft", punkte)).toBe("");
    expect(antwortOhnePruefpunkte("- [ ] Formel exakt\n* [x] Gültigkeitsbereich\n* Einheiten geprüft", punkte)).toBe("");

    // Einleitung + Prüfpunkt-Liste -> Einleitung bleibt, Listenpunkte werden nicht doppelt gezeigt.
    expect(
      antwortOhnePruefpunkte("$\\sigma = ne^2\\tau/m$\n\n- Formel exakt\n- Gültigkeitsbereich\n- Einheiten geprüft", punkte),
    ).toBe("$\\sigma = ne^2\\tau/m$");

    // Echte separate Rückseite ohne Listenpunkte bleibt komplett erhalten.
    expect(antwortOhnePruefpunkte("Formel exakt", punkte)).toBe("Formel exakt");

    // Weniger als 2 Prüfpunkte (keine Checkliste sichtbar) -> Antwort unverändert.
    expect(antwortOhnePruefpunkte("- Formel exakt", [punkte[0]])).toBe("- Formel exakt");
    expect(antwortOhnePruefpunkte("- Formel exakt", [])).toBe("- Formel exakt");
  });
});

describe("Sitzungs-Fortschritt & schwache Karten (WIED-STAT)", () => {
  it("berechnet ehrlichen Fortschritt X / Y und bleibt bei Nochmal-Rückkehr stabil", () => {
    let r = neueRunde([karte("a"), karte("b"), karte("c")]);
    expect(rundenFortschritt(r)).toEqual({ erledigt: 0, gesamt: 3, anteil: 0 });

    // Karte a sofort gewusst -> 1 / 3 erledigt.
    r = nachNote(r, 3);
    expect(rundenFortschritt(r)).toEqual({ erledigt: 1, gesamt: 3, anteil: 1 / 3 });

    // Karte b nicht gewusst -> kommt ans Ende, bleibt bei 1 / 3.
    r = nachNote(r, 1);
    expect(rundenFortschritt(r)).toEqual({ erledigt: 1, gesamt: 3, anteil: 1 / 3 });

    // Karte c mit Mühe -> 2 / 3 erledigt.
    r = nachNote(r, 2);
    expect(rundenFortschritt(r)).toEqual({ erledigt: 2, gesamt: 3, anteil: 2 / 3 });

    // Karte b im zweiten Anlauf gewusst -> 3 / 3 erledigt.
    r = nachNote(r, 3);
    expect(rundenFortschritt(r)).toEqual({ erledigt: 3, gesamt: 3, anteil: 1 });
  });

  it("sammelt Nochmal- und Mit-Mühe-Karten ohne Duplikate und übernimmt Ersatz-Karten", () => {
    const a = karte("a");
    const b = karte("b");
    const c = karte("c");
    const bErsatz = karte("b", true);

    let r = neueRunde([a, b, c]);
    expect(r.schwach).toEqual([]);

    // a: sofort gewusst -> nicht schwach.
    r = nachNote(r, 3);
    expect(r.schwach).toEqual([]);

    // b: nicht gewusst mit Ersatz-Karte -> in schwach als Ersatz.
    r = nachNote(r, 1, bErsatz);
    expect(r.schwach).toEqual([bErsatz]);

    // c: mit Mühe -> in schwach nach b.
    r = nachNote(r, 2);
    expect(r.schwach).toEqual([bErsatz, c]);

    // b erneut nicht gewusst -> kein Duplikat in schwach.
    r = nachNote(r, 1);
    expect(r.schwach).toEqual([bErsatz, c]);

    // b beim nächsten Mal gewusst -> bleibt trotzdem als schwache Karte dieser Sitzung gemerkt.
    r = nachNote(r, 3);
    expect(r.schwach).toEqual([bErsatz, c]);
  });
});


