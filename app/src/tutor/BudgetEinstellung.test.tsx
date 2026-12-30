// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GespeichertRahmen } from "../einstellungen/gespeichert";
import { BudgetEinstellung, erneuertText } from "./BudgetEinstellung";
import type { Budgetstand } from "./typen";

const api = vi.hoisted(() => ({ tutorBudget: vi.fn(), tutorBudgetSetzen: vi.fn(), tutorZeitraumStartSetzen: vi.fn() }));
vi.mock("./api", () => api);

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const WOCHE: Budgetstand = {
  budget_usd: 5,
  ausgegeben_usd: 1,
  rest_usd: 4,
  zeitraum: "woche",
  zeitraum_start: 1,
  erneuert_am: "2026-12-07",
  budget_je_verbindung: {},
  ausgegeben_je_verbindung: {},
};

async function zeige() {
  const div = document.createElement("div");
  document.body.append(div);
  await act(async () =>
    createRoot(div).render(
      <GespeichertRahmen>
        <BudgetEinstellung />
      </GespeichertRahmen>,
    ),
  );
  return div;
}

beforeEach(() => {
  document.body.innerHTML = "";
  api.tutorBudget.mockResolvedValue(WOCHE);
  api.tutorZeitraumStartSetzen.mockImplementation(async (start: number | null) => ({
    ...WOCHE,
    zeitraum_start: start ?? 1,
    erneuert_am: "2026-12-09",
  }));
});

describe("Beginn des Budget-Zeitraums", () => {
  it("zeigt, wann das Budget erneuert wird, und lässt den Wochentag wählen", async () => {
    const div = await zeige();
    expect(div.textContent).toContain("Erneuert am");
    const sel = div.querySelector<HTMLSelectElement>("[aria-label='Beginn des Zeitraums']")!;
    expect([...sel.options].map((o) => o.text)).toEqual([
      "ab Montag",
      "ab Dienstag",
      "ab Mittwoch",
      "ab Donnerstag",
      "ab Freitag",
      "ab Samstag",
      "ab Sonntag",
    ]);
    await act(async () => {
      sel.value = "3";
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(api.tutorZeitraumStartSetzen).toHaveBeenCalledWith(3);
    expect(sel.value).toBe("3");
  });

  it("bietet bei einem Monat die Tage 1 bis 28 an und bei „insgesamt“ keinen Beginn", async () => {
    api.tutorBudget.mockResolvedValue({ ...WOCHE, zeitraum: "monat", erneuert_am: "2026-12-15", zeitraum_start: 15 });
    const div = await zeige();
    const sel = div.querySelector<HTMLSelectElement>("[aria-label='Beginn des Zeitraums']")!;
    expect(sel.options).toHaveLength(28);
    expect(sel.value).toBe("15");
    document.body.innerHTML = "";
    api.tutorBudget.mockResolvedValue({ ...WOCHE, zeitraum: null, erneuert_am: null });
    const ohne = await zeige();
    expect(ohne.querySelector("[aria-label='Beginn des Zeitraums']")).toBeNull();
    expect(ohne.textContent).not.toContain("Erneuert am");
  });

  it("schreibt den Tag des Erneuerns aus dem Datum des Kerns ohne doppelten Punkt (#1738)", () => {
    const dez7 = erneuertText("2026-12-07");
    expect(dez7).toMatch(/^ Erneuert am .*7\.12\.$/);
    expect(dez7).not.toContain("..");
    const dez15 = erneuertText("2026-12-15");
    expect(dez15).toMatch(/^ Erneuert am .*15\.12\.$/);
    expect(dez15).not.toContain("..");
    expect(erneuertText(null)).toBe("");
  });

  it("lässt das Zeitraum-Dropdown bei ungültigem Betrag oder Speicherfehler nicht hängen (#1738)", async () => {
    const div = await zeige();
    const feld = div.querySelector<HTMLInputElement>("#tutor-budget")!;
    const zr = div.querySelector<HTMLSelectElement>("[aria-label='Zeitraum des Budgets']")!;
    expect(zr.value).toBe("woche");

    // Invalid amount: changing period must reject and keep saved period & start picker.
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, "abc");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      zr.value = "monat";
      zr.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(api.tutorBudgetSetzen).not.toHaveBeenCalled();
    expect(zr.value).toBe("woche");
    expect(div.querySelector("[aria-label='Beginn des Zeitraums']")).not.toBeNull();
    expect(div.textContent).toContain("Bitte einen Betrag in Dollar eintragen");

    // Valid amount, backend error: period reverts cleanly.
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, "12,50");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    api.tutorBudgetSetzen.mockRejectedValueOnce("Speichern fehlgeschlagen");
    await act(async () => {
      zr.value = "monat";
      zr.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(api.tutorBudgetSetzen).toHaveBeenCalledWith(12.5, "monat");
    expect(zr.value).toBe("woche");
    expect(div.textContent).toContain("Speichern fehlgeschlagen");

    // Valid amount and successful save: period updates to "monat".
    api.tutorBudgetSetzen.mockResolvedValueOnce({ ...WOCHE, budget_usd: 12.5, zeitraum: "monat", erneuert_am: "2026-12-15", zeitraum_start: 15 });
    await act(async () => {
      zr.value = "monat";
      zr.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(zr.value).toBe("monat");
  });

  it("renders English budget labels, period options, and US date format when app language is EN (EN-06)", async () => {
    const { setzeAppSprache } = await import("../einstellungen/appSprache");
    setzeAppSprache("en");
    try {
      const div = await zeige();
      expect(div.textContent).toContain("Tutor budget");
      expect(div.textContent).toContain("$4.00 left this week, $1.00 spent.");
      expect(div.textContent).toContain("Renews on ");
      const zr = div.querySelector<HTMLSelectElement>("[aria-label='Budget period']")!;
      expect([...zr.options].map((o) => o.text)).toEqual(["per week", "per month", "total"]);
      const start = div.querySelector<HTMLSelectElement>("[aria-label='Period start']")!;
      expect([...start.options].map((o) => o.text)).toEqual([
        "from Monday",
        "from Tuesday",
        "from Wednesday",
        "from Thursday",
        "from Friday",
        "from Saturday",
        "from Sunday",
      ]);
      expect(erneuertText("2026-12-07", "en")).toMatch(/^ Renews on .*12\/7$/);
    } finally {
      setzeAppSprache("de");
    }
  });
});
