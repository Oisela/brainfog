// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FachZeile } from "../api";
import * as fachApi from "../cortex/fachApi";
import { Pruefungsangaben } from "./Pruefungsangaben";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  pruefungsdatumSetzen: vi.fn(async () => {}),
  prueferSetzen: vi.fn(async () => {}),
  hilfsmittelSetzen: vi.fn(async () => {}),
  termineSetzen: vi.fn(async () => {}),
}));

vi.mock("../cortex/fachApi", async (original) => ({
  ...(await original<typeof import("../cortex/fachApi")>()),
  formSetzen: vi.fn(async () => {}),
  taschenrechnerSetzen: vi.fn(async () => {}),
}));

const FACH = {
  id: "F1",
  titel: "Physik",
  datum: "2026-07-01",
  themen: [],
  angaben: { form: { dauer: 90, punkte: 60 }, termine: [], hilfsmittel: null, prof: null, taschenrechner: null },
} as unknown as FachZeile;

let root: Root;
let wurzel: HTMLDivElement;

beforeEach(() => {
  vi.clearAllMocks();
  wurzel = document.createElement("div");
  document.body.append(wurzel);
  root = createRoot(wurzel);
});

afterEach(() => {
  act(() => root.unmount());
  wurzel.remove();
});

async function tippeUndVerlasse(label: string, wert: string) {
  const feld = wurzel.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, wert);
    feld.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
}

describe("Pruefungsangaben (#1750)", () => {
  it("saves valid positive integers and clears on empty input", async () => {
    const onGeaendert = vi.fn();
    await act(async () => root.render(<Pruefungsangaben fach={FACH} onGeaendert={onGeaendert} immerOffen />));

    await tippeUndVerlasse("Dauer in Minuten", "1");
    expect(fachApi.formSetzen).toHaveBeenCalledWith("F1", { dauer: 1, punkte: 60 });
    expect(onGeaendert).toHaveBeenCalledTimes(1);
    const dauerZeile = wurzel.querySelector('input[aria-label="Dauer in Minuten"]')!.closest(".bearbeitfeld")!;
    expect(dauerZeile.textContent).toContain("Gespeichert");
    expect(dauerZeile.querySelector('[role="alert"]')).toBeNull();

    await tippeUndVerlasse("Punkte", " ");
    expect(fachApi.formSetzen).toHaveBeenLastCalledWith("F1", { dauer: 90, punkte: null });
  });

  it("rejects zero, negative numbers, suffixes, decimals and text in German without showing Gespeichert", async () => {
    const onGeaendert = vi.fn();
    await act(async () => root.render(<Pruefungsangaben fach={FACH} onGeaendert={onGeaendert} immerOffen />));

    for (const ungueltig of ["0", "00", "-10", "10min", "10.5", "neunzig", "99999999999"]) {
      await tippeUndVerlasse("Dauer in Minuten", ungueltig);
      const dauerZeile = wurzel.querySelector('input[aria-label="Dauer in Minuten"]')!.closest(".bearbeitfeld")!;
      expect(fachApi.formSetzen).not.toHaveBeenCalled();
      expect(onGeaendert).not.toHaveBeenCalled();
      expect(dauerZeile.textContent).not.toContain("Gespeichert");
      expect(dauerZeile.querySelector('[role="alert"]')?.textContent).toMatch(/ganze Zahl ab 1|zu groß/);
    }

    await tippeUndVerlasse("Punkte", "0");
    const punkteZeile = wurzel.querySelector('input[aria-label="Punkte"]')!.closest(".bearbeitfeld")!;
    expect(fachApi.formSetzen).not.toHaveBeenCalled();
    expect(punkteZeile.textContent).not.toContain("Gespeichert");
    expect(punkteZeile.querySelector('[role="alert"]')?.textContent).toMatch(/ganze Zahl ab 1/);
  });

  it("does not show Gespeichert when formSetzen rejects from the backend", async () => {
    vi.mocked(fachApi.formSetzen).mockRejectedValueOnce("Backend-Fehler");
    await act(async () => root.render(<Pruefungsangaben fach={FACH} onGeaendert={vi.fn()} immerOffen />));

    await tippeUndVerlasse("Dauer in Minuten", "120");
    const dauerZeile = wurzel.querySelector('input[aria-label="Dauer in Minuten"]')!.closest(".bearbeitfeld")!;
    expect(dauerZeile.textContent).not.toContain("Gespeichert");
    expect(dauerZeile.querySelector('[role="alert"]')?.textContent).toContain("Backend-Fehler");
    expect(wurzel.querySelectorAll('[role="alert"]')).toHaveLength(1);
  });
});
