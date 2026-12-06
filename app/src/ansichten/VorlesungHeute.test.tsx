// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { VorlesungHeute as Daten } from "../../../typen/VorlesungHeute";
import { lektionFenster } from "../brett/lektion";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { VORLESUNG_FRAGE, VorlesungHeute } from "./VorlesungHeute";

const zustand = vi.hoisted(() => ({ daten: null as unknown, fehler: false }));

vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  vorlesungHeute: vi.fn(async () => {
    if (zustand.fehler) throw new Error("kein Vault");
    return zustand.daten;
  }),
}));

let wurzel: HTMLDivElement;
let root: Root;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const zeige = async (daten: Daten | null, fehler = false) => {
  zustand.daten = daten;
  zustand.fehler = fehler;
  wurzel = document.createElement("div");
  document.body.append(wurzel);
  root = createRoot(wurzel);
  await act(async () => root.render(<VorlesungHeute />));
  await act(async () => {});
};

afterEach(() => {
  act(() => root.unmount());
  wurzel.remove();
  vi.restoreAllMocks();
});

describe("KW12: Heute in der Vorlesung", () => {
  it("asks first when he has not said what was on, and asks the tutor, never guesses", async () => {
    await zeige({ gesagt: false, quelle: "keine", offene_marker: 0, punkte: [] });
    expect(wurzel.textContent).toContain("Was war heute in der Vorlesung dran?");
    const frage = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
    await act(async () => wurzel.querySelector("button")!.click());
    expect(frage.mock.calls[0][0]).toBe(VORLESUNG_FRAGE);
  });

  it("shows the points with their line and opens the lesson window on a click, no sentence to the tutor", async () => {
    await zeige({
      gesagt: true,
      quelle: "aufnahme",
      offene_marker: 2,
      punkte: [
        { thema: "T1", titel: "Linsen", fach: "F1", cortex: "19-Optik", zeile: "neu, prüfungsrelevant" },
        { thema: "T2", titel: "Beugung", fach: null, cortex: null, zeile: "neu" },
      ],
    });
    const zeilen = [...wurzel.querySelectorAll("li")].map((l) => l.textContent);
    expect(zeilen[0]).toContain("Linsen: neu, prüfungsrelevant");
    expect(zeilen).toHaveLength(2);
    // VL12: the card says where the topics come from and how many markers are open.
    expect(wurzel.querySelector("[data-testid=vorlesung-quelle]")!.textContent).toContain("aus der Aufnahme, 2 Marker offen");
    const frage = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
    const oeffne = vi.spyOn(lektionFenster, "oeffne").mockReturnValue("f1");
    await act(async () => wurzel.querySelectorAll("button")[0].click());
    expect(oeffne).toHaveBeenCalledWith({ cortex: "19-Optik", was: "Linsen", seite: "start" });
    expect(frage).not.toHaveBeenCalled();
  });

  it("shows nothing when there is nothing to say or the core cannot answer", async () => {
    await zeige({ gesagt: true, quelle: "antwort", offene_marker: 0, punkte: [] });
    expect(wurzel.innerHTML).toBe("");
    act(() => root.unmount());
    wurzel.remove();
    await zeige(null, true);
    expect(wurzel.innerHTML).toBe("");
  });
});
