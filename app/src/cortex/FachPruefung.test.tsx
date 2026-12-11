// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../api";
import type { FachZeile, PruefungKurz } from "../api";
import * as fachApi from "./fachApi";
import { FachPruefung } from "./FachPruefung";
import { FachKopf } from "./FachThemen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  altpruefungen: vi.fn(async () => ({ pruefungen: [aufgespart, geplant], heatmap, vorschlag: null, kaputt: [] })),
  probeListe: vi.fn(async () => []),
  pruefbereich: vi.fn(async () => {
    throw new Error("ohne");
  }),
  kiProbeStand: vi.fn(async () => ({ bereit: false, key_da: false, grund: null, kosten_usd: null, plan: null })),
  heuteLaden: vi.fn(async () => ({ lerntag: "2027-01-17" })),
  todoAnlegen: vi.fn(async () => ({})),
}));

vi.mock("../explorer/api", () => ({
  explorerApi: {
    vaults: vi.fn(async () => [{ id: "DV", name: "Uni", pfad: null }]),
    baum: vi.fn(async () => ({
      dateien: [
        { kennung: "D1", pfad: "T4/Skriptum.pdf", art: null, cortex: null, herkunft: null, da: true },
        { kennung: "D9", pfad: "T4/Mitschrift.pdf", art: null, cortex: null, herkunft: null, da: true },
      ],
      ordner: [],
      cortex: [],
      verschieben: [],
    })),
  },
}));

vi.mock("./fachApi", async (original) => ({
  ...(await original<typeof import("./fachApi")>()),
  taschenrechnerSetzen: vi.fn(async () => {}),
  lernmittelListe: vi.fn(async () => [
    { datei: "D1", titel: "Skriptum", art: "datei", entscheidung: "durcharbeiten", text: "Kapitel 1 bis 6" },
    { datei: "P2", titel: "SS 25", art: "altpruefung", entscheidung: null, text: null },
  ]),
  lernmittelSetzen: vi.fn(async () => {}),
  fristenLaden: vi.fn(async () => [
    { id: "T", art: "todo", titel: "Prüfung anmelden", tag: "2027-01-20", tage: 3, fach: "F" },
    { id: "B", art: "blatt", titel: "Blatt 9", tag: "2027-01-18", tage: 1, fach: "F" },
  ]),
  aufsparenOffen: vi.fn(async () => [
    { vorschlag: "V", fach: "F", pruefungen: ["P1"], grund: null, quelle: "bruecke", t: "2026-11-30T10:00:00+01:00" },
  ]),
  aufsparenEntscheiden: vi.fn(async () => {}),
}));

const heatmap = { familien: [], kapitel: [], ohne_familie_punkte: 0, ohne_familie_teilaufgaben: 0 };
const basis: PruefungKurz = {
  id: "P1",
  titel: "WS 25",
  datum: "2026-01-29",
  art: "pruefung",
  dauer_min: 90,
  max: 40,
  unberuehrt: true,
  teilaufgaben: [],
};
const aufgespart: PruefungKurz = { ...basis, zustand: "aufgespart", im_plan: [] };
const geplant: PruefungKurz = { ...basis, id: "P2", titel: "SS 25", unberuehrt: false, zustand: "zum_ueben", im_plan: ["2027-01-11"] };

const FACH = { id: "F", titel: "T4", themen: [], angaben: null, datum: "2027-01-29" } as unknown as FachZeile;

let root: Root;
let wurzel: HTMLDivElement;
beforeEach(() => {
  wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  root = createRoot(wurzel);
});
afterEach(() => {
  act(() => root.unmount());
  wurzel.remove();
});

async function waehle(s: HTMLSelectElement, wert: string) {
  await act(async () => {
    s.value = wert;
    s.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("Reiter Prüfung (0.8.20, S5)", () => {
  // Testpunkte 22, 23.
  it("changes the calculator, decides a file, confirms keeping back and writes a saved exam", async () => {
    const onProbe = vi.fn();
    const onGeaendert = vi.fn();
    await act(async () => root.render(<FachPruefung fach={FACH} onGeaendert={onGeaendert} onProbe={onProbe} version={0} />));
    await act(async () => {});

    await waehle(wurzel.querySelector<HTMLSelectElement>('select[aria-label="Taschenrechner"]')!, "ja");
    expect(fachApi.taschenrechnerSetzen).toHaveBeenCalledWith("F", true);
    expect(onGeaendert).toHaveBeenCalled();

    const anmeldung = wurzel.querySelector('[data-testid="anmeldung"]')!.textContent;
    expect(anmeldung).toContain("Prüfung anmelden");
    expect(anmeldung).toContain("in 3 Tagen");
    expect(anmeldung).not.toContain("Blatt 9");

    const zeilen = wurzel.querySelectorAll('[data-testid="lernmittel"]');
    expect(zeilen[0].textContent).toContain("Kapitel 1 bis 6");
    await waehle(zeilen[1].querySelector("select")!, "nicht");
    expect(fachApi.lernmittelSetzen).toHaveBeenCalledWith("F", "P2", "nicht", null);

    // "+ Datei" offers only files not yet listed; picking one stores nothing until it is decided.
    const plus = wurzel.querySelector<HTMLSelectElement>('select[aria-label="Datei dazunehmen"]')!;
    expect([...plus.options].map((o) => o.value)).toEqual(["", "D9"]);
    await waehle(plus, "D9");
    const neu = wurzel.querySelectorAll('[data-testid="lernmittel"]')[2];
    expect(neu.textContent).toContain("Mitschrift.pdf");
    expect(fachApi.lernmittelSetzen).toHaveBeenCalledTimes(1);
    await waehle(neu.querySelector("select")!, "nicht");
    expect(fachApi.lernmittelSetzen).toHaveBeenCalledWith("F", "D9", "nicht", null);

    const vorschlag = wurzel.querySelector('[data-testid="aufsparen-vorschlag"]')!;
    expect(vorschlag.textContent).toContain("von Claude");
    expect(vorschlag.textContent).toContain("WS 25 als Probe aufsparen");
    await act(async () => [...vorschlag.querySelectorAll("button")].find((b) => b.textContent === "Aufsparen")!.click());
    expect(fachApi.aufsparenEntscheiden).toHaveBeenCalledWith("V", true);

    const zustand = [...wurzel.querySelectorAll('[data-testid="pruefung-zustand"]')].map((p) => p.textContent);
    expect(zustand).toEqual(["aufgespart · nicht geplant", "zum Üben · Woche 11. – 17. 1."]);
    await act(async () => [...wurzel.querySelectorAll("button")].find((b) => b.textContent?.includes("Jetzt schreiben"))!.click());
    expect(onProbe).toHaveBeenCalledWith(expect.objectContaining({ art: "neu", pruefung: aufgespart }));
  });

  it("adds a deadline under Anmeldung, preset with the subject, and triggers live head refresh (#1743)", async () => {
    const onGeaendert = vi.fn();
    await act(async () => root.render(<FachPruefung fach={FACH} onGeaendert={onGeaendert} onProbe={vi.fn()} version={0} />));
    await act(async () => {});
    const anmeldung = wurzel.querySelector('[data-testid="anmeldung"]')!;
    await act(async () => [...anmeldung.querySelectorAll("button")].find((b) => b.textContent === "+ Frist")!.click());
    expect(anmeldung.querySelector<HTMLSelectElement>('[data-testid="frist-fach"]')!.value).toBe("F");
    const feld = anmeldung.querySelector<HTMLInputElement>('[data-testid="frist-eingabe"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, "Prüfung anmelden bis 2027-01-20");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const vorher = vi.mocked(fachApi.fristenLaden).mock.calls.length;
    await act(async () => feld.closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(api.todoAnlegen).toHaveBeenCalledWith("Prüfung anmelden", "2027-01-20", "F");
    expect(vi.mocked(fachApi.fristenLaden).mock.calls.length).toBeGreaterThan(vorher);
    expect(onGeaendert).toHaveBeenCalledTimes(1);
  });

  it("reloads deadlines in FachKopf live when version changes (#1743)", async () => {
    const kette = [{ id: "T", art: "todo" as const, titel: "Prüfung anmelden", tag: "2027-01-20", tage: 3, bis: null, ab: null, fach: "F", fach_titel: null, fertig: null, gesamt: null, abhakbar: true }];
    vi.mocked(fachApi.fristenLaden)
      .mockResolvedValueOnce(kette)
      .mockResolvedValueOnce([...kette, { id: "T2", art: "todo", titel: "Labor abgeben", tag: "2027-01-22", tage: 5, bis: null, ab: null, fach: "F", fach_titel: null, fertig: null, gesamt: null, abhakbar: true }]);

    await act(async () => root.render(<FachKopf fach={FACH} version={0} />));
    expect(wurzel.querySelector('[data-testid="fach-fristen"]')?.textContent).not.toContain("Labor abgeben");

    await act(async () => root.render(<FachKopf fach={FACH} version={1} />));
    expect(wurzel.querySelector('[data-testid="fach-fristen"]')?.textContent).toContain("Labor abgeben");
  });
});
