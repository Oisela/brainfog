import { describe, expect, it } from "vitest";
import {
  abschnittHinweis,
  abschnitteBereit,
  aktuelleLiveAktionen,
  bucheLiveVerbrauch,
  erledigt,
  formatiereLiveProtokoll,
  fortschritt,
  kiBilanzText,
  liveBilanz,
  schrittQuelle,
  schrittTokenText,
  uhr,
  verlaufZeilen,
  zerlegeAktion,
  type LaufStand,
} from "./fortschritt";

const START: LaufStand = {
  quellen: 2,
  gelesen: 0,
  geplant: 0,
  schreibt: 0,
  planFertig: false,
  abschnitte: null,
  seitMs: 0,
};

describe("Fortschritt beim Erstellen einer Lektion (LP1)", () => {
  it("starts empty and counts the sources read", () => {
    expect(fortschritt(START).gesamt).toBe(0);
    const f = fortschritt({ ...START, gelesen: 1 });
    expect(f.schritt).toEqual({ text: "Quellen lesen: 1 von 2", anteil: 0.5 });
    expect(f.gesamt).toBeCloseTo(0.075);
  });

  it("does not know how long planning takes", () => {
    const f = fortschritt({ ...START, gelesen: 2, geplant: 3 });
    expect(f.schritt).toEqual({
      text: "Gliederung: 3 Schritte bisher",
      anteil: null,
    });
    expect(f.gesamt).toBeCloseTo(0.225);
  });

  it("counts the steps written, the current one not yet", () => {
    const f = fortschritt({ ...START, gelesen: 2, geplant: 4, schreibt: 3 });
    expect(f.schritt).toEqual({
      text: "Schritte schreiben: 3 von 4",
      anteil: 0.5,
    });
    expect(f.gesamt).toBeCloseTo(0.55);
  });

  it("is never full before the run is done", () => {
    const fast = {
      ...START,
      gelesen: 2,
      geplant: 4,
      schreibt: 4,
      abschnitte: { bereit: 4, geplant: 4 },
    };
    expect(fortschritt(fast).gesamt).toBeLessThan(1);
    const bereitUnfertig = {
      ...fast,
      planFertig: true,
      abschnitte: { bereit: 3, geplant: 4 },
    };
    expect(fortschritt(bereitUnfertig).gesamt).toBeLessThan(1);
    expect(fortschritt(bereitUnfertig).schritt.text).toBe(
      "Abschnitte prüfen: 3 von 4",
    );
    const fertig = fortschritt({
      ...bereitUnfertig,
      abschnitte: { bereit: 4, geplant: 4 },
    });
    expect(fertig).toMatchObject({
      gesamt: 1,
      fertig: true,
      schritt: { text: "Fertig" },
    });
  });

  it("without sources goes straight to planning, done once the plan is there", () => {
    expect(fortschritt({ ...START, quellen: 0 }).schritt.text).toBe(
      "Gliederung",
    );
    expect(
      fortschritt({ ...START, quellen: 0, geplant: 3, planFertig: true })
        .gesamt,
    ).toBe(1);
  });

  it("shows the time gone, and what is left once it can be guessed", () => {
    expect(uhr(42_500)).toBe("0:42");
    expect(fortschritt({ ...START, seitMs: 125_000 }).zeit).toBe("2:05");
    // Half done after 2 min: about 2 more.
    const halb = {
      ...START,
      gelesen: 2,
      geplant: 4,
      schreibt: 3,
      abschnitte: { bereit: 0, geplant: 4 },
    };
    expect(fortschritt({ ...halb, seitMs: 120_000 }).zeit).toMatch(
      /^2:00 · noch etwa 2 min$/,
    );
    expect(fortschritt({ ...halb, seitMs: 20_000 }).zeit).toBe(
      "0:20 · noch unter 1 min",
    );
    expect(fortschritt({ ...START, gelesen: 1, seitMs: 60_000 }).zeit).toBe(
      "1:00",
    );
  });
});

describe("was passiert ist, bleibt stehen (LP1, Nachtrag)", () => {
  it("keeps every step with a tick, only the last one runs", () => {
    const z = verlaufZeilen({
      gelesen: ["Skriptum gelesen"],
      aktionen: ["Quelle lesen", "Kachel 1 bauen", "Schritt 1 schreiben", "Schritt 2 schreiben"],
      geplant: 3,
      planFertig: false,
      abschnitte: { bereit: 1, geplant: 3 },
    });
    expect(z).toEqual([
      { text: "Skriptum gelesen", fertig: true },
      { text: "Gliederung: 3 Schritte", fertig: true },
      { text: "Kachel 1 gebaut", fertig: true },
      { text: "Schritt 1 geschrieben", fertig: true },
      { text: "Schritt 2 schreiben …", fertig: false },
      { text: "Abschnitte geprüft: 1 von 3", fertig: false },
    ]);
  });

  it("shows reading while it runs; once the plan is back everything is ticked", () => {
    expect(verlaufZeilen({ gelesen: [], aktionen: ["Quelle lesen"], geplant: 0, planFertig: false, abschnitte: null })).toEqual([
      { text: "Quelle lesen …", fertig: false },
    ]);
    const fertig = verlaufZeilen({ gelesen: [], aktionen: ["Schritt 1 schreiben"], geplant: 1, planFertig: true, abschnitte: null });
    expect(fertig.every((z) => z.fertig)).toBe(true);
  });
});

describe("AT1895: Probe-Befunde im UI filtern und spielbare Abschnitte zählen", () => {
  it("counts playable sections with layout findings as ready so progress reaches 100 %", () => {
    const bereit = abschnitteBereit({
      bereit: 2,
      abschnitte: [
        { bereit: false, spielbar: true },
        { bereit: true, spielbar: true },
        { bereit: true, spielbar: true },
      ],
    });
    expect(bereit).toBe(3);
    const f = fortschritt({
      ...START,
      gelesen: 2,
      geplant: 3,
      schreibt: 3,
      planFertig: true,
      abschnitte: { bereit, geplant: 3 },
    });
    expect(f).toMatchObject({ gesamt: 1, fertig: true, schritt: { text: "Fertig" } });
  });

  it("replaces internal probe diagnostics with concise user-facing status lines", () => {
    const mitBefund = {
      punkt: 1,
      probe: "befunde",
      befunde: [{ schritt: 3, text: "Schritt 3: „: Eigenzustände, Energien von“ überdeckt „H_0 + λV“." }],
      drehbuch: [],
    };
    const laufend = abschnittHinweis(mitBefund, true);
    expect(laufend).toBe("Abschnitt 2 wird nachgebessert …");
    expect(laufend).not.toContain("Probe mit Befund");
    expect(laufend).not.toContain("überdeckt");

    expect(abschnittHinweis({ punkt: 0, probe: "gebeten", drehbuch: [] }, true)).toBe(
      "Abschnitt 1 wird geprüft …",
    );
    expect(abschnittHinweis({ punkt: 2, probe: "keine", drehbuch: [] }, true)).toBe(
      "Abschnitt 3 wird vorbereitet …",
    );
    const fertig = abschnittHinweis(mitBefund, false);
    expect(fertig).toBe("Abschnitt 2 wird beim Start live erklärt.");
    expect(fertig).not.toContain("Probe mit Befund");
    expect(fertig).not.toContain("überdeckt");
  });
});

describe("FB3087: Einheitliche Live-Schritte inkl. Assembler-Info", () => {
  it("erkennt Assembler-Schritte und trennt das Präfix sauber ab", () => {
    expect(zerlegeAktion("Assembler · Kern & Vorlagen: 12 Bausteine, 21 Vorlagen")).toEqual({
      bereich: "Assembler",
      text: "Kern & Vorlagen: 12 Bausteine, 21 Vorlagen",
    });
    expect(zerlegeAktion("Aufgaben planen")).toEqual({
      bereich: null,
      text: "Aufgaben planen",
    });
  });

  it("formuliert fertige Assembler-, Planungs- und Übungsschritte sauber im Perfekt", () => {
    expect(erledigt("Assembler · Lernstand abfragen")).toBe("Assembler · Lernstand abgefragt");
    expect(erledigt("Assembler · Cortex-Wissen prüfen: Optik")).toBe("Assembler · Cortex-Wissen geprüft: Optik");
    expect(erledigt("Assembler · Lernregeln laden")).toBe("Assembler · Lernregeln geladen");
    expect(erledigt("Assembler · Suche: Gauß")).toBe("Assembler · Gesucht: Gauß");
    expect(erledigt("Assembler · Suche: Kondensator laden")).toBe("Assembler · Gesucht: Kondensator laden");
    expect(erledigt("Assembler · Suche: Ergebnis prüfen")).toBe("Assembler · Gesucht: Ergebnis prüfen");
    expect(erledigt("Assembler · Suche: Status abfragen")).toBe("Assembler · Gesucht: Status abfragen");
    expect(erledigt("Gliederung planen")).toBe("Gliederung geplant");
    expect(erledigt("Aufgaben planen")).toBe("Aufgaben geplant");
    expect(erledigt("Theorie vorbereiten")).toBe("Theorie vorbereitet");
    expect(erledigt("Blatt lesen")).toBe("Blatt gelesen");
    expect(erledigt("Vertieft planen")).toBe("Vertieft geplant");
    expect(erledigt("Kachel bauen")).toBe("Kachel gebaut");
  });
});

describe("AT0886-LEKTION-LIVE (#3093): Fortschritt und Live-Aktivität bleiben nicht bei Gliederung planen / 42 % hängen", () => {
  it("lässt Gesamt über 42 % wachsen, sobald Abschnitte fertig sind, auch wenn schreibt noch 0 ist", () => {
    const nurGelesenUndPlan = fortschritt({
      ...START,
      gelesen: 2,
      geplant: 2,
      schreibt: 0,
      abschnitte: { bereit: 1, geplant: 2 },
    });
    expect(nurGelesenUndPlan.gesamt).toBeGreaterThan(0.42);
    expect(nurGelesenUndPlan.gesamt).toBeCloseTo(0.65);
    expect(nurGelesenUndPlan.schritt.text).toBe("Schritte schreiben: 1 von 2");

    const alleAbschnitteBereit = fortschritt({
      ...START,
      gelesen: 2,
      geplant: 2,
      schreibt: 0,
      abschnitte: { bereit: 2, geplant: 2 },
    });
    expect(alleAbschnitteBereit.gesamt).toBeCloseTo(0.99);
    expect(alleAbschnitteBereit.fertig).toBe(false);
    expect(alleAbschnitteBereit.schritt.text).toBe("Abschnitte prüfen: 2 von 2");
  });

  it("zählt nachgebesserte Kacheln nicht als neue Schritte (nur Start von Schreiben)", () => {
    // 4 planned steps, Kachel 1..4 emitted (capped at schreibt=1), 1 section ready -> NOT „4 von 4“ / 72 %.
    const eineBereit = fortschritt({
      ...START,
      gelesen: 2,
      geplant: 4,
      schreibt: 1,
      abschnitte: { bereit: 1, geplant: 4 },
    });
    expect(eineBereit.schritt.text).toBe("Schritte schreiben: 1 von 4");
    expect(eineBereit.gesamt).toBeCloseTo(0.475);

    const zweiBereit = fortschritt({
      ...START,
      gelesen: 2,
      geplant: 4,
      schreibt: 1,
      abschnitte: { bereit: 2, geplant: 4 },
    });
    expect(zweiBereit.schritt.text).toBe("Schritte schreiben: 2 von 4");
    expect(zweiBereit.gesamt).toBeCloseTo(0.65);
  });

  it("löst ein veraltetes Gliederung planen durch den echten Kern-Schritt ab", () => {
    const live = aktuelleLiveAktionen(
      ["Assembler · Kern & Vorlagen: 12 Bausteine, 21 Vorlagen", "Gliederung planen"],
      [
        { schritt: "lesen", text: "Gelesen: Skript.pdf", stand: "fertig" },
        { schritt: "planen", text: "Gliederung geplant", stand: "fertig" },
        { schritt: "schreiben", text: "Schritte schreiben: 4 fertig", stand: "laeuft" },
      ],
      { bereit: 2, geplant: 2 },
    );
    expect(live.planAbgeschlossen).toBe(true);
    expect(live.laufend).toBe("Schritte schreiben: 4 fertig");
    expect(live.aktionen).toEqual([
      "Assembler · Kern & Vorlagen: 12 Bausteine, 21 Vorlagen",
      "Gliederung planen",
      "Schritte schreiben: 4 fertig",
    ]);

    const ohneKernSchreibZeile = aktuelleLiveAktionen(
      ["Gliederung planen"],
      [
        { schritt: "lesen", text: "Gelesen: Skript.pdf", stand: "fertig" },
        { schritt: "planen", text: "Gliederung geplant", stand: "fertig" },
        { schritt: "schreiben", text: "Schritte geschrieben", stand: "fertig" },
      ],
      { bereit: 2, geplant: 2 },
    );
    expect(ohneKernSchreibZeile.laufend).toBe("Schritte schreiben");
    expect(erledigt(ohneKernSchreibZeile.laufend!)).toBe("Schritte geschrieben");

    const waehrendPlanung = aktuelleLiveAktionen(
      ["Gliederung planen"],
      [
        { schritt: "lesen", text: "Gelesen: Skript.pdf", stand: "fertig" },
        { schritt: "planen", text: "Gliederung planen", stand: "laeuft" },
      ],
      null,
    );
    expect(waehrendPlanung.planAbgeschlossen).toBe(false);
    expect(waehrendPlanung.aktionen).toEqual(["Gliederung planen"]);
    expect(waehrendPlanung.laufend).toBe("Gliederung planen");

    const nachNeuermLabel = aktuelleLiveAktionen(
      ["Gliederung planen", "Kachel 1 bauen"],
      [
        { schritt: "planen", text: "Gliederung geplant", stand: "fertig" },
        { schritt: "schreiben", text: "Schritte schreiben: 1 fertig", stand: "laeuft" },
      ],
      { bereit: 1, geplant: 2 },
    );
    expect(nachNeuermLabel.aktionen).toEqual(["Gliederung planen", "Kachel 1 bauen"]);
    expect(nachNeuermLabel.laufend).toBe("Kachel 1 bauen");
  });
});

describe("FB3103-LIVE-AKTIVITAET-TOKENS (#3103): Code vs. KI, Token-Summen & Protokoll-Export", () => {
  it("trennt lokale Code-Schritte (0 Tokens) zuverlässig von KI-Schritten", () => {
    expect(schrittQuelle("Quelle lesen")).toBe("code");
    expect(schrittQuelle("Blatt gelesen")).toBe("code");
    expect(schrittQuelle("Quelle suchen: Gauß")).toBe("code");
    expect(schrittQuelle("Ordner prüfen")).toBe("code");
    expect(schrittQuelle("Assembler · Kern & Vorlagen: 12 Bausteine, 21 Vorlagen")).toBe("code");
    expect(schrittQuelle("Assembler · Cortex-Wissen geprüft: Elektrostatik")).toBe("code");

    expect(schrittQuelle("Gliederung planen")).toBe("ki");
    expect(schrittQuelle("Aufgaben planen")).toBe("ki");
    expect(schrittQuelle("Kachel 1 bauen")).toBe("ki");
    expect(schrittQuelle("Schritt 2 schreiben")).toBe("ki");
    expect(schrittQuelle("Theorie vorbereiten")).toBe("ki");
    expect(schrittQuelle("Vertieft planen")).toBe("ki");
  });

  it("bucht Token-Verbrauch auf den letzten KI-Schritt und summiert korrekt in der Bilanz", () => {
    const aktionen = [
      "Quelle lesen",
      "Assembler · Kern & Vorlagen: 12 Bausteine, 21 Vorlagen",
      "Gliederung planen",
      "Assembler · Cortex-Wissen prüfen: Optik",
      "Kachel 1 bauen",
    ];
    let verbrauch = bucheLiveVerbrauch(aktionen.slice(0, 3), {}, { tokens_ein: 1200, tokens_aus: 250 });
    verbrauch = bucheLiveVerbrauch(aktionen, verbrauch, { tokens_ein: 800, tokens_aus: 400 });
    verbrauch = bucheLiveVerbrauch(aktionen, verbrauch, { tokens_ein: 100, tokens_aus: 50 });

    expect(verbrauch[2]).toEqual({ tokens_ein: 1200, tokens_aus: 250 });
    expect(verbrauch[4]).toEqual({ tokens_ein: 900, tokens_aus: 450 });
    expect(schrittTokenText("code", undefined, false)).toBe("Code · 0 Tokens");
    expect(schrittTokenText("ki", verbrauch[2], false)).toBe("KI · 1.450 Tokens (1.200 In / 250 Out)");
    expect(schrittTokenText("ki", undefined, true)).toBe("KI · läuft");
    expect(schrittTokenText("ki", undefined, false)).toBe("KI");

    const bilanz = liveBilanz(aktionen, verbrauch);
    expect(bilanz).toEqual({
      codeSchritte: 3,
      kiSchritte: 2,
      tokensEin: 2100,
      tokensAus: 700,
      cacheTreffer: 0,
      tokensGesamt: 2800,
      text: "Code: 3 (0 Tokens) · KI: 2 · Gesamt: 2.800 Tokens (2.100 In / 700 Out)",
    });

    const leer = liveBilanz([], {});
    expect(leer.text).toBe("Code: 0 (0 Tokens) · KI: 0 · Gesamt: 0 Tokens");
  });

  it("weist Cache-Hit-Tokens getrennt von ungecachten In-Tokens aus (Karte 3329)", () => {
    const aktionen = ["Quelle lesen", "Gliederung planen", "Kachel 1 bauen"];
    let verbrauch = bucheLiveVerbrauch(aktionen.slice(0, 2), {}, { tokens_ein: 12000, tokens_aus: 400, cache_treffer: 9500 });
    verbrauch = bucheLiveVerbrauch(aktionen, verbrauch, { tokens_ein: 14000, tokens_aus: 600, cache_treffer: 11000 });

    expect(verbrauch[1]).toEqual({ tokens_ein: 12000, tokens_aus: 400, cache_treffer: 9500 });
    expect(schrittTokenText("ki", verbrauch[1], false)).toBe(
      "KI · 12.400 Tokens (12.000 In (davon 9.500 Cache) / 400 Out)",
    );

    const bilanz = liveBilanz(aktionen, verbrauch, false);
    expect(bilanz.cacheTreffer).toBe(20500);
    expect(kiBilanzText(bilanz, false)).toBe(
      "KI: 2 · 27.000 Tokens (26.000 In (davon 20.500 Cache) / 1.000 Out)",
    );
    expect(bilanz.text).toBe(
      "Code: 1 (0 Tokens) · KI: 2 · Gesamt: 27.000 Tokens (26.000 In (davon 20.500 Cache) / 1.000 Out)",
    );
  });

  it("formatiert das Live-Protokoll strukturiert inkl. Code-/KI-Badges und Token-Infos zum Kopieren", () => {
    const aktionen = [
      "Assembler · Kern & Vorlagen: 12 Bausteine, 21 Vorlagen",
      "Gliederung planen",
      "Kachel 1 bauen",
    ];
    const verbrauch = { 1: { tokens_ein: 1000, tokens_aus: 250 } };
    const text = formatiereLiveProtokoll(aktionen, true, verbrauch);
    expect(text).toBe(
      [
        "Live-Aktivität (3 Schritte · Code: 1 (0 Tokens) · KI: 2 · Gesamt: 1.250 Tokens (1.000 In / 250 Out))",
        "1. [✓] [Code · 0 Tokens] Assembler · Kern & Vorlagen: 12 Bausteine, 21 Vorlagen",
        "2. [✓] [KI · 1.250 Tokens (1.000 In / 250 Out)] Gliederung geplant",
        "3. […] [KI · läuft] Kachel 1 bauen …",
      ].join("\n"),
    );
  });

  it("FB3446: zeigt bei laufenden oder ungemeldeten KI-Schritten nie irreführend 0 Tokens", () => {
    const nurCode = ["Quelle lesen", "Assembler · Kern & Vorlagen: 12 Bausteine, 21 Vorlagen"];
    const mitKi = [...nurCode, "Gliederung planen"];

    // Pure local code steps genuinely use 0 AI tokens.
    const codeBilanz = liveBilanz(nurCode, {}, true);
    expect(codeBilanz.text).toBe("Code: 2 (0 Tokens) · KI: 0 · Gesamt: 0 Tokens");
    expect(kiBilanzText(codeBilanz, true)).toBe("KI: 0 · 0 Tokens");

    // While an AI step is still running and has not reported tokens yet.
    const laufend = liveBilanz(mitKi, {}, true);
    expect(laufend.text).toBe("Code: 2 (0 Tokens) · KI: 1 · Gesamt: läuft …");
    expect(kiBilanzText(laufend, true)).toBe("KI: 1 · läuft …");
    expect(formatiereLiveProtokoll(mitKi, true, {})).toContain("Gesamt: läuft …");
    expect(formatiereLiveProtokoll(mitKi, true, {})).not.toContain("Gesamt: 0 Tokens");

    // Finished run where an AI step ran without any reported token count.
    const ohneAngabe = liveBilanz(mitKi, {}, false);
    expect(ohneAngabe.text).toBe("Code: 2 (0 Tokens) · KI: 1 · Gesamt: keine Token-Angabe");
    expect(kiBilanzText(ohneAngabe, false)).toBe("KI: 1 · keine Token-Angabe");
    expect(formatiereLiveProtokoll(mitKi, false, {})).toContain("Gesamt: keine Token-Angabe");
  });
});


