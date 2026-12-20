import { describe, expect, it } from "vitest";
import type { FachZeile } from "../api";
import { bekannteIds, cortexVon, lernmodusVon, neuSeit, planAuftrag, wiesoText } from "./logik";

const T3: FachZeile = { id: "F-T3", titel: "Theoretische Physik 3", kurz: "T3", datum: null, tage_bis: 12, themen: [], prio: "hoch" };
const OPTIK: FachZeile = { id: "F-OP", titel: "Optik", kurz: null, datum: null, tage_bis: null, themen: [] };

describe("cortexVon", () => {
  it("takes the known Cortex name that matches title, short name or id", () => {
    expect(cortexVon(T3, ["t3", "Optik"])).toBe("t3");
    expect(cortexVon(OPTIK, ["T3", "optik"])).toBe("optik");
  });
  it("falls back to the short name, then the title", () => {
    expect(cortexVon(T3, [])).toBe("T3");
    expect(cortexVon(OPTIK, [])).toBe("Optik");
  });
});

describe("lernmodusVon", () => {
  it("reads the newest mode rule", () => {
    const regeln = [
      { id: "1", cortex: "T3", text: "Lernmodus: Übungen", seit: "2026-12-01" },
      { id: "2", cortex: "T3", text: "Lernmodus: Altklausuren", seit: "2026-12-02" },
      { id: "3", cortex: "T3", text: "Erst Skizze, dann Formel", seit: "2026-12-03" },
    ];
    expect(lernmodusVon(regeln)?.text).toBe("Lernmodus: Altklausuren");
    expect(lernmodusVon([])).toBeNull();
  });
  it("takes the later ULID of two mode rules from the same day", () => {
    const regeln = [
      { id: "01KABC", cortex: "T3", text: "Lernmodus: Mix", seit: "2026-12-20" },
      { id: "01KABD", cortex: "T3", text: "Lernmodus: Altklausuren", seit: "2026-12-20" },
    ];
    expect(lernmodusVon(regeln)?.text).toBe("Lernmodus: Altklausuren");
  });
});

describe("neuSeit", () => {
  it("counts entries unknown at the last check, none without one", () => {
    const e = [{ id: "R1", seit: "2026-12-20" }, { id: "R2", seit: "2026-12-20" }];
    expect(neuSeit(e, ["R1"]).map((x) => x.id)).toEqual(["R2"]);
    expect(neuSeit(e, null)).toHaveLength(0);
  });
  it("reads stored IDs and treats anything else as no check", () => {
    expect(bekannteIds('["R1","E1"]')).toEqual(["R1", "E1"]);
    expect(bekannteIds(null)).toBeNull();
    expect(bekannteIds("2026-12-05T00:00:00+01:00")).toBeNull();
    expect(bekannteIds("[1]")).toBeNull();
  });
});

describe("wiesoText", () => {
  it("names exam distance, priority and mode", () => {
    expect(wiesoText(T3, "Altklausuren")).toBe("Prüfung in 12 Tagen · Priorität hoch · Lernmodus Altklausuren");
    expect(wiesoText(OPTIK, null)).toBe("");
    expect(wiesoText({ ...T3, tage_bis: 0, prio: undefined }, null)).toBe("Prüfung heute");
  });
});

describe("planAuftrag", () => {
  it("asks for a new plan with budgets, pauses and a reason per block", () => {
    const text = planAuftrag("neu", [T3, { ...OPTIK, pausiert: true }], { "F-T3": "2" });
    expect(text).toContain("ganz neuen Plan");
    expect(text).toContain("T3: 2 Lerntage");
    expect(text).toContain("Pausiert: Optik");
    expect(text).toContain("bedacht");
    expect(text).not.toContain("Optik:");
  });
  it("sends rules, sources, exam date and profile along, the tutor cannot read them in the plan view", () => {
    const text = planAuftrag(
      "neu",
      [{ ...T3, datum: "2027-01-27" }],
      {},
      {
        "F-T3": {
          regeln: [{ text: "Lernmodus: Altklausuren" }, { text: "Prüfer-Schwerpunkt: Fourier-Optik" }],
          quellen: [
            { datei: "s.pdf", titel: "Skript", art: "datei", entscheidung: "durcharbeiten", text: null },
            { datei: "b1.pdf", titel: "Blatt 1", art: "blatt", entscheidung: "nicht", text: null },
            { datei: "b2.pdf", titel: "Blatt 2", art: "blatt", entscheidung: null, text: null },
          ],
        },
      },
      "Lernt mit Skizzen.",
    );
    expect(text).toContain("Lernprofil: Lernt mit Skizzen.");
    expect(text).toContain("T3: Prüfung am 2027-01-27 · Priorität hoch · Regeln: Lernmodus: Altklausuren; Prüfer-Schwerpunkt: Fourier-Optik · Prio 1: Skript · Ignorieren: Blatt 1.");
    expect(text).not.toContain("Blatt 2");
  });
  it("asks for an update without budgets", () => {
    const text = planAuftrag("update", [T3], {});
    expect(text).toContain("bestehenden Plan");
    expect(text).not.toContain("Wochen-Budget");
  });
});
