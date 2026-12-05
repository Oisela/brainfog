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

  it("schreibt den Tag des Erneuerns aus dem Datum des Kerns", () => {
    expect(erneuertText("2026-12-07")).toMatch(/^ Erneuert am .*7\.12\.\.$/);
    expect(erneuertText(null)).toBe("");
  });
});
