import { describe, expect, it } from "vitest";
import { befundAnzeige, fortschritt, uhr, verlaufZeilen, type LaufStand } from "./fortschritt";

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

describe("Probe-Befunde ohne rohes LaTeX (T6f)", () => {
  it("wraps bare LaTeX from erklaer.js in $…$ so KaTeX renders it, including truncated labels", () => {
    expect(befundAnzeige("Schritt 2: „\\operatorname{Re} z_n …“ überdeckt „E“.")).toBe(
      "Schritt 2: „$\\operatorname{Re} z_n$ …“ überdeckt „E“.",
    );
    expect(befundAnzeige("Schritt 2: „\\operatorname{Re} z_n“ überdeckt „\\operatorname{Im} z_n“.")).toBe(
      "Schritt 2: „$\\operatorname{Re} z_n$“ überdeckt „$\\operatorname{Im} z_n$“.",
    );
    expect(befundAnzeige("Schritt 1: „z_n“ überdeckt „x^2“.")).toBe(
      "Schritt 1: „$z_n$“ überdeckt „$x^2$“.",
    );
  });

  it("replaces broken or mid-command truncated LaTeX and KaTeX errors with plain German words", () => {
    expect(befundAnzeige("Schritt 2: Text „\\operatorname{Re} z_n = \\frac{1}{2…“ ragt über den Rand der Kachel.")).toBe(
      "Schritt 2: Text „Formel“ ragt über den Rand der Kachel.",
    );
    expect(befundAnzeige("Schritt 3: KaTeX-Fehler in „\\fraq{1}{2}“: KaTeX parse error: Undefined control sequence: \\fraq.")).toBe(
      "Schritt 3: Formel lässt sich nicht setzen.",
    );
    expect(befundAnzeige("KaTeX-Fehler in „\\fraq{1}{2}“: nicht setzbar.")).toBe(
      "Formel lässt sich nicht setzen.",
    );
  });

  it("leaves plain labels, non-math identifiers, and already delimited math untouched", () => {
    expect(befundAnzeige("„λ“ überdeckt „E“.")).toBe("„λ“ überdeckt „E“.");
    expect(befundAnzeige("Schritt 1: „mein_label“ überdeckt „Feld E“.")).toBe(
      "Schritt 1: „mein_label“ überdeckt „Feld E“.",
    );
    expect(befundAnzeige("„$\\lambda$“ überdeckt „$E$“.")).toBe("„$\\lambda$“ überdeckt „$E$“.");
  });
});

