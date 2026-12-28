// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import {
  abonniereCoachEinstellung,
  COACH_QUALITAETEN,
  coachQualitaet,
  markenText,
  merkeCoachQualitaet,
  merkeStartStufe,
  mitSaetzen,
  startStufe,
  STUFEN,
  woerterText,
  type CoachQualitaet,
  type Stufe,
} from "./stufe";

const STUFE_KEY = "lern.schreiben.stufe";
const QUALITAET_KEY = "lern.schreiben.qualitaet";

beforeEach(() => localStorage.clear());

describe("mitSaetzen", () => {
  it.each<[Stufe, boolean]>([
    ["aus", false],
    ["woerter", false],
    ["saetze", true],
    ["schnell", true],
  ])("%s: %s", (stufe, erwartet) => {
    expect(mitSaetzen(stufe)).toBe(erwartet);
  });
});

describe("startStufe", () => {
  it("is Wörter if nothing is stored", () => {
    expect(startStufe()).toBe("woerter");
  });

  it("offers Aus, Wörter and Sätze to start with", () => {
    expect(STUFEN.map((s) => s.id)).toEqual(["aus", "woerter", "saetze"]);
  });

  it.each<Stufe>(["aus", "woerter", "saetze"])("remembers %s on this device", (stufe) => {
    merkeStartStufe(stufe);
    // The key is part of the behaviour: renaming it would lose the stored setting.
    expect(localStorage.getItem(STUFE_KEY)).toBe(stufe);
    expect(startStufe()).toBe(stufe);
  });

  it("never starts with Schnell, neither remembered nor already stored", () => {
    merkeStartStufe("saetze");
    merkeStartStufe("schnell");
    expect(startStufe()).toBe("woerter");
    localStorage.setItem(STUFE_KEY, "schnell");
    expect(startStufe()).toBe("woerter");
  });

  it.each(["", "quatsch", "Saetze"])("falls back to Wörter for the unknown value %j", (wert) => {
    localStorage.setItem(STUFE_KEY, wert);
    expect(startStufe()).toBe("woerter");
  });
});

describe("woerterText", () => {
  it("says nothing before the first count", () => {
    expect(woerterText(null)).toBe("");
  });

  it.each([
    [0, "0 Wörter"],
    [1, "1 Wort"],
    [5, "5 Wörter"],
  ])("%i without a references section: %s", (n, erwartet) => {
    expect(woerterText({ words: n, without_references: n })).toBe(erwartet);
  });

  it.each([
    [60, 52, "60 Wörter, 52 ohne Literaturverzeichnis"],
    [1, 0, "1 Wort, 0 ohne Literaturverzeichnis"],
  ])("%i words, %i without the references: %s", (words, without_references, erwartet) => {
    expect(woerterText({ words, without_references })).toBe(erwartet);
  });
});

describe("markenText", () => {
  it.each([
    [0, ""],
    [1, "1 Marke"],
    [3, "3 Marken"],
  ])("%i: %j", (n, erwartet) => {
    expect(markenText(n)).toBe(erwartet);
  });
});

describe("coachQualitaet (#3020)", () => {
  it("falls back to sanft when unset or unknown", () => {
    expect(coachQualitaet()).toBe("sanft");
    localStorage.setItem(QUALITAET_KEY, "quatsch");
    expect(coachQualitaet()).toBe("sanft");
    localStorage.setItem(QUALITAET_KEY, "");
    expect(coachQualitaet()).toBe("sanft");
  });

  it("offers Sanft, Ausgewogen and Gründlich and persists each choice", () => {
    expect(COACH_QUALITAETEN.map((q) => q.id)).toEqual(["sanft", "ausgewogen", "gruendlich"]);
    for (const q of ["sanft", "ausgewogen", "gruendlich"] as CoachQualitaet[]) {
      merkeCoachQualitaet(q);
      expect(localStorage.getItem(QUALITAET_KEY)).toBe(q);
      expect(coachQualitaet()).toBe(q);
    }
  });

  it("notifies subscribers when default stage or quality changes", () => {
    let calls = 0;
    const stop = abonniereCoachEinstellung(() => calls++);
    merkeCoachQualitaet("gruendlich");
    merkeStartStufe("saetze");
    stop();
    merkeCoachQualitaet("sanft");
    expect(calls).toBe(2);
  });
});
