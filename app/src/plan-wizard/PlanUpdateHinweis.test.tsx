// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { PlanAenderungen } from "../../../typen/PlanAenderungen";
import type { PlanWizardApi } from "./api";
import { PlanUpdateHinweis } from "./PlanUpdateHinweis";

let root: Root | null = null;
let wurzel: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  wurzel?.remove();
});

const AENDERUNGEN: PlanAenderungen = {
  hinweis: true,
  gruende: [
    { art: "neue_quellen", schritt: 2, fach: "F-T3", titel: "2 neue Quellen in T3" },
    { art: "pruefung_nah", schritt: 3, fach: "F-T3", titel: "Prüfung in T3 in 10 Tagen" },
  ],
  schritte: [2, 3],
  letzter_abgleich: "2026-12-01",
  snooze_bis: null,
  gesnoozt: false,
};

function fakeApi(start: PlanAenderungen = AENDERUNGEN) {
  let aktuell = structuredClone(start);
  const log: string[] = [];
  const api: PlanWizardApi = {
    faecher: async () => [{ id: "F-T3", titel: "Theoretische Physik 3", kurz: "T3", datum: "2026-12-30", tage_bis: 10, themen: [] }],
    brain: async () => ({
      haupt_brain: { begleitung_version: 1, begleitung_ueberschrieben: false, didaktik_module: [], skills_version: 1, modus_prompts: [] },
      nutzer_gedaechtnis: { profil_vorhanden: false, profil_vorschau: "", globale_erfahrungen: [], cortex_erfahrungen: {}, cortex_lernregeln: {}, max_regeln_je_bereich: 20 },
    }),
    plan: async () => ({ tag: "2026-12-20", plan: { id: "P", titel: "Plan", wochen: [] }, auslastung: null, fortschritt: null, rest: null, vorschlaege: [], titel: {} }),
    regelSpeichern: async (cortex, text) => ({ id: "R1", cortex, text, seit: "2026-12-20" }),
    regelEntfernen: async () => {},
    erfahrungZurueck: async () => {},
    pauseSetzen: async () => {},
    prioSetzen: async () => {},
    pruefungsdatumSetzen: async () => {},
    lernmittel: async () => [],
    lernmittelSetzen: async () => {},
    tutorFragen: async () => "",
    tutorAbbrechen: async () => {},
    lernzeit: async () => ({ jeTag: [], grenze: null }),
    tutorBeraten: async () => "",
    restVorschlagen: async () => "",
    entscheiden: async () => {},
    aenderungen: async () => structuredClone(aktuell),
    snoozeSetzen: async (tage) => {
      log.push(`snooze:${tage}`);
      aktuell = { ...aktuell, hinweis: tage === null, gesnoozt: tage !== null, snooze_bis: tage === null ? null : "2026-12-27" };
    },
    aufgabenSuchen: async () => [],
  };
  return { api, log };
}

const knopf = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);

describe("PlanUpdateHinweis", () => {
  it("stays hidden when there is no change or while snoozed", async () => {
    const { api } = fakeApi({ hinweis: false, gruende: [], schritte: [], letzter_abgleich: "2026-12-20", snooze_bis: null, gesnoozt: false });
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root!.render(<PlanUpdateHinweis api={api} />));
    expect(document.querySelector("[data-testid='plan-update-hinweis']")).toBeNull();
  });

  it("shows the calm prompt, opens the wizard directly in update mode on the first changed step", async () => {
    const { api } = fakeApi();
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root!.render(<PlanUpdateHinweis api={api} />));
    await act(() => vi.waitFor(() => expect(document.querySelector("[data-testid='plan-update-hinweis']")).not.toBeNull()));
    const text = document.querySelector("[data-testid='plan-update-hinweis']")!.textContent!;
    expect(text).toContain("Anscheinend hat sich etwas geändert");
    expect(text).toContain("2 neue Quellen in T3");
    await act(async () => knopf("Plan updaten")!.click());
    await act(() => vi.waitFor(() => expect(document.querySelector("[data-testid='plan-wizard'] h2")?.textContent).toContain("Stoff Fach für Fach")));
    expect(document.body.textContent).toContain("Bestehenden Stand updaten");
    expect(document.body.textContent).toContain("Schritt 1 von 4");
  });

  it("persists snooze via Später and hides the banner without reloading Home", async () => {
    const { api, log } = fakeApi();
    const onGeaendert = vi.fn();
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root!.render(<PlanUpdateHinweis api={api} onGeschlossen={onGeaendert} />));
    await act(() => vi.waitFor(() => expect(document.querySelector("[data-testid='plan-update-hinweis']")).not.toBeNull()));
    await act(async () => knopf("Später")!.click());
    expect(log).toEqual(["snooze:7"]);
    expect(document.querySelector("[data-testid='plan-update-hinweis']")).toBeNull();
    expect(onGeaendert).not.toHaveBeenCalled();
  });

  it("blocks double-click on Später and shows role=alert error on failure", async () => {
    const { api } = fakeApi();
    let rejectSnooze!: (err: unknown) => void;
    const snoozeMock = vi.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectSnooze = reject;
        }),
    );
    api.snoozeSetzen = snoozeMock;
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root!.render(<PlanUpdateHinweis api={api} />));
    await act(() => vi.waitFor(() => expect(document.querySelector("[data-testid='plan-update-hinweis']")).not.toBeNull()));

    const btn = knopf("Später")!;
    await act(async () => {
      btn.click();
      btn.click();
    });
    expect(snoozeMock).toHaveBeenCalledTimes(1);
    expect(knopf("Später")!.disabled).toBe(true);

    await act(async () => {
      rejectSnooze(new Error("Snooze fehlgeschlagen"));
    });
    const alert = document.querySelector("[data-testid='plan-update-hinweis'] [role='alert']");
    expect(alert?.textContent).toContain("Snooze fehlgeschlagen");
    expect(knopf("Später")!.disabled).toBe(false);
  });

  it("ignores stale out-of-order aenderungen responses on version bump", async () => {
    const { api } = fakeApi();
    let resolveAlt!: (v: PlanAenderungen) => void;
    let resolveNeu!: (v: PlanAenderungen) => void;
    api.aenderungen = vi
      .fn()
      .mockImplementationOnce(() => new Promise<PlanAenderungen>((r) => (resolveAlt = r)))
      .mockImplementationOnce(() => new Promise<PlanAenderungen>((r) => (resolveNeu = r)));

    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root!.render(<PlanUpdateHinweis api={api} version={0} />));
    await act(async () => root!.render(<PlanUpdateHinweis api={api} version={1} />));

    // Newer version resolves with no hint; older version resolves afterwards with a stale hint.
    await act(async () => {
      resolveNeu({ ...AENDERUNGEN, hinweis: false, gruende: [] });
    });
    await act(async () => {
      resolveAlt(AENDERUNGEN);
    });
    expect(document.querySelector("[data-testid='plan-update-hinweis']")).toBeNull();
  });

  it("renders English banner copy and buttons when app language is EN (EN-07)", async () => {
    const { setzeAppSprache } = await import("../einstellungen/appSprache");
    setzeAppSprache("en");
    try {
      const { api } = fakeApi();
      wurzel = document.createElement("div");
      document.body.append(wurzel);
      root = createRoot(wurzel);
      await act(async () => root!.render(<PlanUpdateHinweis api={api} />));
      const hinweis = document.querySelector("[data-testid='plan-update-hinweis']")!;
      expect(hinweis.textContent).toContain("Looks like something changed — should we briefly update the plan?");
      expect(hinweis.textContent).toContain("Update plan");
      expect(hinweis.textContent).toContain("Later");
    } finally {
      setzeAppSprache("de");
    }
  });
});
