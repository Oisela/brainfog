import { describe, expect, it } from "vitest";
import type { FachZeile } from "../api";
import { cortexVon, lernmodusVon, neuSeit, planAuftrag, wiesoText } from "./logik";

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
      { id: "1", cortex: "T3", text: "Lernmodus: Übungen", seit: "2026-12-01T10:00:00+01:00" },
      { id: "2", cortex: "T3", text: "Lernmodus: Altklausuren", seit: "2026-12-02T10:00:00+01:00" },
      { id: "3", cortex: "T3", text: "Erst Skizze, dann Formel", seit: "2026-12-03T10:00:00+01:00" },
    ];
    expect(lernmodusVon(regeln)?.text).toBe("Lernmodus: Altklausuren");
    expect(lernmodusVon([])).toBeNull();
  });
});

describe("neuSeit", () => {
  it("counts only entries after the last check, all without one", () => {
    const e = [{ seit: "2026-12-01T10:00:00+01:00" }, { seit: "2026-12-10T10:00:00+01:00" }];
    expect(neuSeit(e, "2026-12-05T00:00:00+01:00")).toHaveLength(1);
    expect(neuSeit(e, null)).toHaveLength(0);
  });
});

describe("wiesoText", () => {
  it("names exam distance, priority and mode", () => {
    expect(wiesoText(T3, "Altklausuren")).toBe("Prüfung in 12 Tagen · Priorität hoch · Lernmodus Altklausuren");
    expect(wiesoText(OPTIK, null)).toBe("");
  });
});

describe("planAuftrag", () => {
  it("asks for a new plan with budgets, pauses and a reason per block", () => {
    const text = planAuftrag("neu", [T3, { ...OPTIK, pausiert: true }], { "F-T3": "2" });
    expect(text).toContain("ganz neuen Plan");
    expect(text).toContain("T3: 2 Lerntage");
    expect(text).toContain("Pausiert: Optik");
    expect(text).toContain("bedacht");
  });
  it("asks for an update without budgets", () => {
    const text = planAuftrag("update", [T3], {});
    expect(text).toContain("bestehenden Plan");
    expect(text).not.toContain("Wochen-Budget");
  });
});
