// @vitest-environment happy-dom
import { act } from "react";
import { createPortal } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Statusleiste } from "./Statusleiste";
import { useStatusPlatz } from "./statusPlatz";
import { sprachFeedback } from "../feedback/sprachFeedback";
import { tutorBrett } from "../brett/seite";
import { plan } from "../brett/lektion";
import { liveModus } from "../sprache/live";

vi.mock("../sprache/MikrofonPegel", () => ({ MikrofonPegel: () => <span data-testid="pegel" /> }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** A piece elsewhere on the page that hands a chip to the bar, like the exercise bar does. */
function Fremd() {
  const ziel = useStatusPlatz();
  return ziel ? createPortal(<span data-testid="chip">Hilfe 1</span>, ziel) : <span data-testid="chip-unten">Hilfe 1</span>;
}

describe("Statusleiste", () => {
  let el: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
  });
  afterEach(() => {
    act(() => root.unmount());
    el.remove();
  });

  it("takes the chips of other places into the middle of the bar (SL1)", async () => {
    await act(async () => root.render(<><Fremd /><Statusleiste onWaehle={() => {}} /></>));
    const gruppe = el.querySelector('[aria-label="Status"]')!;
    expect(gruppe.querySelector('[data-testid="chip"]')?.textContent).toBe("Hilfe 1");
    expect(el.querySelector('[data-testid="chip-unten"]')).toBeNull();
  });

  it("shows live mode while it is on, and a click ends it (LI1)", async () => {
    const aus = vi.spyOn(liveModus, "aus").mockResolvedValue(undefined);
    const zustand = vi.spyOn(liveModus, "zustand");
    await act(async () => root.render(<Statusleiste onWaehle={() => {}} />));
    expect(el.querySelector('[data-testid="status-live"]')).toBeNull();
    zustand.mockReturnValue({ ...liveModus.zustand(), an: true });
    await act(async () => root.render(<Statusleiste onWaehle={() => {}} key="an" />));
    const chip = el.querySelector<HTMLButtonElement>('[data-testid="status-live"]')!;
    expect(chip.textContent).toBe("Live");
    act(() => chip.click());
    expect(aus).toHaveBeenCalled();
    zustand.mockRestore();
    aus.mockRestore();
  });

  it("shows the running recording with its level and stops it", async () => {
    const stoppe = vi.spyOn(sprachFeedback, "stoppe").mockResolvedValue(undefined as never);
    const zustand = vi.spyOn(sprachFeedback, "zustand").mockReturnValue({ phase: "laeuft", seit: Date.now(), meldung: null });
    await act(async () => root.render(<Statusleiste onWaehle={() => {}} />));
    const chip = el.querySelector('[data-testid="status-aufnahme"]')!;
    expect(chip.textContent).toContain("Aufnahme läuft");
    expect(chip.querySelector('[data-testid="pegel"]')).not.toBeNull();
    act(() => chip.querySelector<HTMLButtonElement>("button")!.click());
    expect(stoppe).toHaveBeenCalled();
    zustand.mockRestore();
    stoppe.mockRestore();
  });

  it("shows the open lesson or exercise with its step on every page; a click goes to Tutor", async () => {
    const waehle = vi.fn();
    tutorBrett.setze({ art: "brett", brett: "B1", titel: "Blatt 5" });
    const stand = (fertig = false) => ({
      plan: "P1", ablauf: "uebung", fertig, selbst: true,
      schritte: [
        { titel: "A1", stand: "besucht", teile: [] },
        { titel: "A2", stand: "aktuell", teile: [] },
        { titel: "A3", stand: "kommend", teile: [] },
      ],
    });
    const mit = (s: unknown) => vi.spyOn(plan, "stand").mockReturnValue(s as never);
    let spion = mit(stand());
    await act(async () => root.render(<Statusleiste onWaehle={waehle} />));
    const chip = el.querySelector<HTMLButtonElement>(".kopf-offen")!;
    expect(chip.textContent).toBe("Übung 2 von 3");
    act(() => chip.click());
    expect(waehle).toHaveBeenCalledWith("tutor");
    // Done, or a free board: nothing to come back to.
    spion.mockRestore();
    spion = mit(stand(true));
    await act(async () => root.render(<Statusleiste onWaehle={waehle} />));
    expect(el.querySelector(".kopf-offen")).toBeNull();
    spion.mockRestore();
    tutorBrett.setze(null);
  });

  it("shows nothing while nothing runs", async () => {
    await act(async () => root.render(<Statusleiste onWaehle={() => {}} />));
    expect(el.querySelector(".kopf-lauf")).toBeNull();
    expect(el.querySelector('[data-testid="status-aufnahme"]')).toBeNull();
  });
});
