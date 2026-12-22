// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loesche, schreib } from "../einstellungen/speicher";
import { vorlesungAufnahme, type VorlesungZustand } from "./aufnahme";
import { AufnahmeFenster, EINVERSTAENDNIS_KEY, VorlesungAufnehmen } from "./VorlesungAufnehmen";

vi.mock("../sprache/MikrofonPegel", () => ({ MikrofonPegel: () => <span data-testid="pegel" /> }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const leer: VorlesungZustand = { stand: null, angefangene: [], meldung: null, marker: [], fenster: false };
const q = <T extends HTMLElement>(sel: string) => document.body.querySelector<T>(sel);
const knopf = (wort: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent?.trim() === wort)!;

describe("Vorlesung aufnehmen (VL5)", () => {
  let el: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    loesche(EINVERSTAENDNIS_KEY);
    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
    vi.spyOn(vorlesungAufnahme, "vorschlag").mockResolvedValue("VO 14 · 06.12.");
    vi.spyOn(vorlesungAufnahme, "pcTonStand").mockResolvedValue({ verfuegbar: false, grund: "Kein Monitor gefunden." });
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    el.remove();
    vi.restoreAllMocks();
  });
  const klick = (b: HTMLElement) => act(async () => b.click());

  it("shows the notice about the lecturer's consent the very first time only, then source and title, and starts", async () => {
    const start = vi.spyOn(vorlesungAufnahme, "start").mockResolvedValue();
    await act(async () => root.render(<VorlesungAufnehmen fach="F1" fachTitel="T4" />));
    await klick(q('[data-testid="vorlesung-aufnehmen"]')!);
    expect(q('[data-testid="vorlesung-einverstaendnis"]')!.textContent).toBe("Für Aufnahmen brauchst du das Einverständnis der Lehrperson (Hausordnung der Hochschule beachten).");
    expect(q('[data-testid="vorlesung-starten"]')).toBeNull();
    await klick(knopf("Verstanden"));
    expect(q('[data-testid="vorlesung-einverstaendnis"]')).toBeNull();
    expect(document.body.textContent).toContain("T4 · VO 14 · 06.12.");
    // When PC-Ton is unavailable on this machine, it is disabled and shows the reason sentence.
    const quellen = [...document.body.querySelectorAll<HTMLInputElement>('input[name="vl-quelle"]')];
    expect(quellen.map((r) => r.disabled)).toEqual([false, true, true]);
    expect(quellen[1].closest("label")!.textContent).toContain("Kein Monitor gefunden.");
    await klick(knopf("Abbrechen"));
    // The second time the notice does not come again, in a fresh mount either.
    await act(async () => root.render(<VorlesungAufnehmen key="neu" fach="F1" fachTitel="T4" />));
    await klick(q('[data-testid="vorlesung-aufnehmen"]')!);
    expect(q('[data-testid="vorlesung-einverstaendnis"]')).toBeNull();
    await klick(q('[data-testid="vorlesung-starten"]')!);
    expect(start).toHaveBeenCalledWith("F1", "mikro");
    expect(q('[data-testid="vorlesung-starten"]')).toBeNull();
  });

  it("VL7: enables PC-Ton when available, shows the system-audio notice and starts with pc source", async () => {
    schreib(EINVERSTAENDNIS_KEY, "ja");
    vi.spyOn(vorlesungAufnahme, "pcTonStand").mockResolvedValue({ verfuegbar: true, grund: null });
    const start = vi.spyOn(vorlesungAufnahme, "start").mockResolvedValue();
    await act(async () => root.render(<VorlesungAufnehmen fach="F1" fachTitel="T4" />));
    await klick(q('[data-testid="vorlesung-aufnehmen"]')!);
    const quellen = [...document.body.querySelectorAll<HTMLInputElement>('input[name="vl-quelle"]')];
    expect(quellen.map((r) => r.disabled)).toEqual([false, false, true]);
    expect(q('[data-testid="vl-pc-hinweis"]')).toBeNull();
    await act(async () => {
      quellen[1].click();
    });
    expect(q('[data-testid="vl-pc-hinweis"]')!.textContent).toContain("alles");
    await klick(q('[data-testid="vorlesung-starten"]')!);
    expect(start).toHaveBeenCalledWith("F1", "pc");
  });

  it("wires the Datei source option to the existing file import when onDatei is given (#1758)", async () => {
    schreib(EINVERSTAENDNIS_KEY, "ja");
    const start = vi.spyOn(vorlesungAufnahme, "start").mockResolvedValue();
    const onDatei = vi.fn();
    await act(async () => root.render(<VorlesungAufnehmen fach="F1" fachTitel="T4" onDatei={onDatei} />));
    await klick(q('[data-testid="vorlesung-aufnehmen"]')!);
    const quellen = [...document.body.querySelectorAll<HTMLInputElement>('input[name="vl-quelle"]')];
    expect(quellen.map((r) => r.disabled)).toEqual([false, true, false]);
    const dateiKarte = quellen[2].closest("label")!;
    expect(dateiKarte.textContent).not.toContain("kommt noch");
    await act(async () => {
      quellen[2].click();
    });
    expect(q('[data-testid="vorlesung-starten"]')!.textContent).toBe("Datei wählen");
    await klick(q('[data-testid="vorlesung-starten"]')!);
    expect(onDatei).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
    expect(q('[data-testid="vorlesung-starten"]')).toBeNull();
  });

  it("leads back to the running recording instead of starting a second", async () => {
    vi.spyOn(vorlesungAufnahme, "zustand").mockReturnValue({ ...leer, stand: { id: "A", titel: "VO 14 · 06.12.", sekunden: 5, audio_ms: 5000, pausiert: false, abgebrochen: false } });
    const zeige = vi.spyOn(vorlesungAufnahme, "zeige").mockImplementation(() => {});
    await act(async () => root.render(<VorlesungAufnehmen fach="F1" fachTitel="T4" />));
    expect(q('[data-testid="vorlesung-aufnehmen"]')!.textContent).toBe("Zur Aufnahme");
    await klick(q('[data-testid="vorlesung-aufnehmen"]')!);
    expect(zeige).toHaveBeenCalledWith(true);
  });

  it("the window of the recording: clock, four buttons that set a marker with one tap, a line for note, todo or idea, the list with the minute", async () => {
    const stand = { id: "A", titel: "VO 14 · 06.12.", sekunden: 2832, audio_ms: 2832000, pausiert: false, abgebrochen: false };
    const zustand = vi.spyOn(vorlesungAufnahme, "zustand").mockReturnValue({
      ...leer,
      stand,
      fenster: true,
      marker: [
        { id: "M1", was: "merken", sekunde: 760, text: "" },
        { id: "M2", was: "idee", sekunde: 2690, text: "Maxwell-Relation" },
      ],
    });
    const marker = vi.spyOn(vorlesungAufnahme, "marker").mockResolvedValue();
    const zeige = vi.spyOn(vorlesungAufnahme, "zeige").mockImplementation(() => {});
    await act(async () => root.render(<AufnahmeFenster />));
    expect(q('[data-testid="vorlesung-uhr"]')!.textContent).toBe("47:12");
    expect([...document.body.querySelectorAll(".vl-marker-knopf")].map((b) => b.textContent)).toEqual(["Nicht verstanden", "Mehr nachdenken", "Später prüfen", "Merken"]);
    await klick(knopf("Später prüfen"));
    expect(marker).toHaveBeenCalledWith("spaeter_pruefen");
    // The youngest marker on top, each with its minute.
    expect([...document.body.querySelectorAll('[data-testid="vorlesung-marker"] li')].map((li) => li.textContent)).toEqual(["44:50IdeeMaxwell-Relation", "12:40Merken"]);

    // The line: nothing without a word; with one, the kind chosen goes along and the line empties.
    expect(knopf("Setzen").disabled).toBe(true);
    const feld = q<HTMLInputElement>('input[aria-label="Notiz, Todo oder Idee"]')!;
    const wahl = q<HTMLSelectElement>('select[aria-label="Art der Zeile"]')!;
    const setze = (n: HTMLInputElement | HTMLSelectElement, wert: string) =>
      act(async () => {
        const proto = n instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(n, wert);
        n.dispatchEvent(new Event(n instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
      });
    await setze(wahl, "todo");
    await setze(feld, " Blatt 5 abgeben ");
    await klick(knopf("Setzen"));
    expect(marker).toHaveBeenLastCalledWith("todo", "Blatt 5 abgeben");
    expect(feld.value).toBe("");

    // Closing leaves the recording running; without the window nothing is drawn.
    await klick(knopf("Schließen"));
    expect(zeige).toHaveBeenCalledWith(false);
    zustand.mockReturnValue({ ...leer, stand });
    await act(async () => root.render(<AufnahmeFenster key="zu" />));
    expect(q(".vl-aufnahme")).toBeNull();
  });

  it("discards a slow older vorschlag() when switching fach rapidly (#2676)", async () => {
    schreib(EINVERSTAENDNIS_KEY, "ja");
    let loeseF1!: (t: string) => void;
    let loeseF2!: (t: string) => void;
    vi.spyOn(vorlesungAufnahme, "vorschlag").mockImplementation((fach) => {
      if (fach === "F1") return new Promise<string>((r) => (loeseF1 = r));
      return new Promise<string>((r) => (loeseF2 = r));
    });

    await act(async () => root.render(<VorlesungAufnehmen fach="F1" fachTitel="Physik" />));
    await klick(q('[data-testid="vorlesung-aufnehmen"]')!);
    await act(async () => root.render(<VorlesungAufnehmen fach="F2" fachTitel="Mathe" />));

    await act(async () => loeseF2("VO 09 · Mathe"));
    expect(document.body.textContent).toContain("Mathe · VO 09 · Mathe");

    // Slow F1 response arrives after F2: must not overwrite F2's title.
    await act(async () => loeseF1("VO 01 · Physik"));
    expect(document.body.textContent).toContain("Mathe · VO 09 · Mathe");
    expect(document.body.textContent).not.toContain("VO 01 · Physik");
  });

  it("handles unmount cleanly while start() is still pending (#2676)", async () => {
    schreib(EINVERSTAENDNIS_KEY, "ja");
    let loeseStart!: () => void;
    vi.spyOn(vorlesungAufnahme, "start").mockImplementation(
      () => new Promise<void>((r) => (loeseStart = r)),
    );

    await act(async () => root.render(<VorlesungAufnehmen fach="F1" fachTitel="Physik" />));
    await klick(q('[data-testid="vorlesung-aufnehmen"]')!);
    await act(async () => {
      q<HTMLButtonElement>('[data-testid="vorlesung-starten"]')!.click();
    });

    await act(async () => root.unmount());
    await act(async () => loeseStart());
    expect(q('[data-testid="vorlesung-starten"]')).toBeNull();
  });
});
