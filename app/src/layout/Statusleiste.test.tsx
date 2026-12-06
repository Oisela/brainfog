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
import { ansichtStand } from "./ansichtStand";
import { beobachteTutorWartet, tutorWartet } from "../brett/wartet";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { liveModus } from "../sprache/live";
import { vorlesungAufnahme } from "../vorlesung/aufnahme";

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

  it("shows a lecture that records with its clock, pause and stop; else what a crash left (VL3)", async () => {
    const pause = vi.spyOn(vorlesungAufnahme, "pause").mockResolvedValue();
    const stopp = vi.spyOn(vorlesungAufnahme, "stopp").mockResolvedValue();
    const retten = vi.spyOn(vorlesungAufnahme, "retten").mockResolvedValue();
    const pruefe = vi.spyOn(vorlesungAufnahme, "pruefe").mockResolvedValue();
    const stand = { id: "A", titel: "VO 03 · 07.12.", sekunden: 3723, pausiert: false, abgebrochen: false };
    const zustand = vi.spyOn(vorlesungAufnahme, "zustand").mockReturnValue({ stand, angefangene: [], meldung: null, marker: [], fenster: false });
    await act(async () => root.render(<Statusleiste onWaehle={() => {}} />));
    expect(pruefe).toHaveBeenCalled();
    const chip = el.querySelector('[data-testid="status-vorlesung"]')!;
    expect(chip.textContent).toContain("VO 03 · 07.12. 1:02:03");
    const [p, s] = chip.querySelectorAll<HTMLButtonElement>("button");
    expect(p.textContent).toBe("Pause");
    act(() => p.click());
    expect(pause).toHaveBeenCalledWith(true);
    act(() => s.click());
    expect(stopp).toHaveBeenCalled();

    zustand.mockReturnValue({ stand: { ...stand, pausiert: true }, angefangene: [], meldung: null, marker: [], fenster: false });
    await act(async () => root.render(<Statusleiste onWaehle={() => {}} key="pause" />));
    const weiter = el.querySelector<HTMLButtonElement>('[data-testid="status-vorlesung"] button')!;
    expect(weiter.textContent).toBe("Weiter");
    expect(el.querySelector('[data-testid="status-vorlesung"]')!.textContent).toContain("Pause");

    zustand.mockReturnValue({ stand: null, angefangene: [{ id: "B", titel: "VO 02 · 30.11." }], meldung: null, marker: [], fenster: false });
    await act(async () => root.render(<Statusleiste onWaehle={() => {}} key="retten" />));
    expect(el.querySelector('[data-testid="status-vorlesung"]')).toBeNull();
    const r = el.querySelector<HTMLButtonElement>('[data-testid="status-vorlesung-retten"]')!;
    expect(r.textContent).toBe("Aufnahme VO 02 · 30.11. retten");
    act(() => r.click());
    expect(retten).toHaveBeenCalledWith("B");
    for (const m of [pause, stopp, retten, pruefe, zustand]) m.mockRestore();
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

  it("SL2: away from the board the tutor waits, begins when he is on Tutor, and the chip says so", async () => {
    beobachteTutorWartet();
    tutorWartet.leere();
    tutorBrett.setze({ art: "brett", brett: "B1", titel: "Blatt 5" });
    const spion = vi.spyOn(plan, "stand").mockReturnValue({
      plan: "P1", ablauf: "lektion", fertig: false, selbst: true,
      schritte: [{ titel: "A1", stand: "kommend", teile: [] }],
    } as never);
    const waehle = vi.fn();
    const los = vi.fn(async () => {});
    ansichtStand.setze("heute");
    await act(async () => root.render(<Statusleiste onWaehle={waehle} />));
    await act(async () => void tutorWartet.starte("B1", los));
    // Not started away from the board; the chip says what waits.
    expect(los).not.toHaveBeenCalled();
    expect(el.querySelector(".kopf-offen")!.textContent).toBe("Lektion wartet auf dich");
    // On the page Tutor it begins by itself.
    await act(async () => ansichtStand.setze("tutor"));
    expect(los).toHaveBeenCalledTimes(1);
    expect(el.querySelector(".kopf-offen")!.textContent).toBe("Lektion noch nicht begonnen");
    // On the board it starts at once.
    await act(async () => void tutorWartet.starte("B1", los));
    expect(los).toHaveBeenCalledTimes(2);
    spion.mockRestore();
    tutorBrett.setze(null);
    ansichtStand.setze("heute");
  });

  it("SL2: a free question in the bar of another page does not mark the exercise „Antwort fertig“", async () => {
    beobachteTutorWartet();
    tutorWartet.leere();
    ansichtStand.setze("heute");
    const laeuft = vi.spyOn(freiSteuerung, "laeuft");
    const lauscher = (freiSteuerung as unknown as { lauscher: Set<() => void> }).lauscher;
    const wirf = () => lauscher.forEach((f) => f());
    laeuft.mockReturnValue(true);
    wirf();
    laeuft.mockReturnValue(false);
    wirf();
    expect(tutorWartet.stand().fertig).toBe(false);
    // A turn that began on Tutor and ends while he is away does.
    await act(async () => ansichtStand.setze("tutor"));
    laeuft.mockReturnValue(true);
    wirf();
    await act(async () => ansichtStand.setze("heute"));
    laeuft.mockReturnValue(false);
    wirf();
    expect(tutorWartet.stand().fertig).toBe(true);
    laeuft.mockRestore();
    tutorWartet.leere();
  });

  it("shows nothing while nothing runs", async () => {
    await act(async () => root.render(<Statusleiste onWaehle={() => {}} />));
    expect(el.querySelector(".kopf-lauf")).toBeNull();
    expect(el.querySelector('[data-testid="status-aufnahme"]')).toBeNull();
  });
});
