// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AlteAufgabe } from "../steuerung/api";
import { UebungenWiederholen, zielVon } from "./UebungenWiederholen";

const oeffne = vi.fn();
vi.mock("../steuerung/ziel", () => ({ useZielOeffnen: () => ({ oeffne, fehler: null }) }));
vi.mock("../vault", () => ({ useVault: () => ({ vault: { root: "/v" } }) }));
vi.mock("../markdown/Formeltext", () => ({ Formeltext: ({ text }: { text: string }) => <span>{text}</span> }));

const lektion: AlteAufgabe = { aufgabe: "L1", titel: "Kondensator", thema: "T1", fach: null, ganz: true, text: null };
const blatt: AlteAufgabe = { aufgabe: "B1#2a", titel: "Blatt 1, 2a", thema: "T2", fach: "F1", ganz: false, text: null };

let ziel: HTMLElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  ziel = document.createElement("div");
  document.body.appendChild(ziel);
  root = createRoot(ziel);
  oeffne.mockClear();
});
afterEach(() => {
  act(() => root.unmount());
  ziel.remove();
});

async function zeige(liste: AlteAufgabe[]) {
  await act(async () => root.render(<UebungenWiederholen laden={() => Promise.resolve(liste)} />));
}

describe("Übungen wiederholen auf Heute", () => {
  it("shows nothing when nothing is due", async () => {
    await zeige([]);
    expect(ziel.querySelector("[data-testid=uebungen-wiederholen]")).toBeNull();
  });

  it("lists the old tasks by title and opens one", async () => {
    await zeige([lektion, blatt]);
    expect(ziel.textContent).toContain("Kondensator");
    expect(ziel.textContent).toContain("ganz rechnen");
    expect(ziel.textContent).toContain("nur der Anfang");
    await act(async () => ziel.querySelector<HTMLButtonElement>("button")!.click());
    expect(oeffne).toHaveBeenCalledWith(zielVon(lektion));
  });

  it("opens a lesson as itself, a sheet part at its sheet and without a subject through its topic", () => {
    expect(zielVon(lektion)).toMatchObject({ art: "lektion", lektion: "L1", aufgabe: true });
    expect(zielVon(blatt)).toEqual({ art: "blatt", blatt: "B1", titel: "Blatt 1, 2a", fach: "F1", nr: "2a" });
    expect(zielVon({ ...blatt, fach: null })).toEqual({ art: "thema", thema: "T2", titel: "Blatt 1, 2a" });
  });

  it("discards stale out-of-order laden responses (#2689)", async () => {
    let resolveAlt!: (v: AlteAufgabe[]) => void;
    let resolveNeu!: (v: AlteAufgabe[]) => void;
    const ladenAlt = () => new Promise<AlteAufgabe[]>((r) => (resolveAlt = r));
    const ladenNeu = () => new Promise<AlteAufgabe[]>((r) => (resolveNeu = r));

    await act(async () => root.render(<UebungenWiederholen laden={ladenAlt} />));
    await act(async () => root.render(<UebungenWiederholen laden={ladenNeu} />));

    await act(async () => resolveNeu([blatt]));
    expect(ziel.textContent).toContain("Blatt 1, 2a");

    await act(async () => resolveAlt([lektion]));
    expect(ziel.textContent).toContain("Blatt 1, 2a");
    expect(ziel.textContent).not.toContain("Kondensator");
  });
});
