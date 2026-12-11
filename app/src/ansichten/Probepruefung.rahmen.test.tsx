// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../api";
import type { PruefungKurz, Teilaufgabe } from "../api";
import { Probepruefung } from "./Probepruefung";

vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  probeStarten: vi.fn(async () => "PR1"),
  probeUhr: vi.fn(async () => ({ gerechnet_s: 10, pausiert_s: 0, limit_s: 5400, rest_s: 5390, ueberzogen_s: 0, laeuft: true, abgegeben: false })),
  probeAufgaben: vi.fn(async () => teile),
  pdfStand: vi.fn(async (link: string) => ({ datei: "alt.pdf", seite: Number(link.split("#page=")[1] ?? 1), vorhanden: true, ordner: null })),
  ausschnittSetzen: vi.fn(async (_id: string, _nr: string, seite: number) => `alt.pdf#page=${seite}`),
}));
// The window itself is tested in PdfFenster.test.tsx; here it only draws the frame it is asked to keep.
vi.mock("./PdfFenster", () => ({
  PdfFenster: ({ behalten }: { behalten?: { name: string; onRahmen: (seite: number, bereich: object) => void } }) =>
    behalten ? <button onClick={() => behalten.onRahmen(3, { x: 0.1, y: 0.2, b: 0.5, h: 0.3 })}>{behalten.name}</button> : <p>PDF</p>,
}));

const teil = (nr: string): Teilaufgabe => ({ nr, punkte: 10, typ: null, familie: null, hauptknoten: null, themen: [], titel: null });
const teile = [teil("1"), teil("2")];
const pruefung: PruefungKurz = { id: "P1", titel: "Altprüfung 2023", datum: null, art: "pruefung", dauer_min: null, max: 20, unberuehrt: false, link: "alt.pdf", teilaufgaben: teile };

async function starte(p: PruefungKurz) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const w = document.createElement("div");
  document.body.appendChild(w);
  await act(async () => createRoot(w).render(<Probepruefung ziel={{ art: "neu", pruefung: p }} onEnde={() => {}} />));
  await act(async () => knopf(w, "Uhr starten")!.click());
  return w;
}
const knopf = (w: HTMLElement, text: string) => [...w.querySelectorAll("button")].find((b) => b.textContent?.includes(text));

describe("Probepruefung: the cut-out of a task (FX3)", () => {
  beforeEach(() => vi.mocked(api.ausschnittSetzen).mockClear());

  it("keeps the frame he draws for the task he picked, then moves on to the next", async () => {
    const w = await starte(pruefung);
    await act(async () => knopf(w, "Rahmen setzen")!.click());
    await act(async () => knopf(w, "als Aufgabe 1 speichern")!.click());
    expect(api.ausschnittSetzen).toHaveBeenCalledWith("P1", "1", 3, { x: 0.1, y: 0.2, b: 0.5, h: 0.3 });
    // Still in the PDF, the first part done, the second one up next.
    expect(knopf(w, "Rahmen ändern")).toBeDefined();
    expect(knopf(w, "als Aufgabe 2 speichern")).toBeDefined();
  });

  it("offers no frame for an exam kept back", async () => {
    const w = await starte({ ...pruefung, unberuehrt: true, teilaufgaben: null });
    expect(w.textContent).toContain("PDF");
    expect(knopf(w, "Rahmen setzen")).toBeUndefined();
  });

  it("sets a frame from the exam list without the clock: no attempt is started (FX3b)", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.mocked(api.probeStarten).mockClear();
    const onEnde = vi.fn();
    const w = document.createElement("div");
    document.body.appendChild(w);
    await act(async () => createRoot(w).render(<Probepruefung ziel={{ art: "rahmen", pruefung }} onEnde={onEnde} />));
    expect(knopf(w, "Uhr starten")).toBeUndefined();
    const schliessen = knopf(w, "Schließen")!;
    expect(schliessen).toBeDefined();
    await act(async () => knopf(w, "Rahmen setzen")!.click());
    await act(async () => knopf(w, "als Aufgabe 1 speichern")!.click());
    expect(api.ausschnittSetzen).toHaveBeenCalledWith("P1", "1", 3, { x: 0.1, y: 0.2, b: 0.5, h: 0.3 });
    expect(knopf(w, "als Aufgabe 2 speichern")).toBeDefined();
    expect(api.probeStarten).not.toHaveBeenCalled();
    expect(api.probeUhr).not.toHaveBeenCalled();
    await act(async () => schliessen.click());
    expect(onEnde).toHaveBeenCalledTimes(1);
  });
});
