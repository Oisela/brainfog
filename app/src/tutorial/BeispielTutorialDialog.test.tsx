// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setzeAppSprache } from "../einstellungen/appSprache";
import { hoereFeedbackAnfragen, setzeAnfragenZurueck, type FeedbackAnfrage } from "../feedback/anfrage";
import { BeispielTutorialDialog } from "./BeispielTutorialDialog";
import { BeispielTutorialEinstieg } from "./BeispielTutorialEinstieg";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("BeispielTutorialDialog", () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    setzeAnfragenZurueck();
    setzeAppSprache("de");
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
    document.body.innerHTML = "";
    setzeAnfragenZurueck();
    setzeAppSprache("de");
    localStorage.clear();
  });

  async function zeige(ui: React.ReactNode) {
    await act(async () => root.render(ui));
  }

  const findeDialog = () =>
    document.body.querySelector<HTMLElement>('[role="dialog"].beispiel-tutorial-dialog');

  function findeKnopf(text: string): HTMLButtonElement {
    const dialog = findeDialog();
    if (!dialog) throw new Error("BeispielTutorialDialog nicht offen");
    const treffer = [...dialog.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.trim() === text,
    );
    if (!treffer) throw new Error(`Knopf nicht gefunden: ${text}`);
    return treffer;
  }

  it("walks through the lesson tutorial with live g^(2)(0) slider, quiz feedback, and derivation without writing storage", async () => {
    const speicherSchreib = vi.spyOn(Storage.prototype, "setItem");
    const onSchliessen = vi.fn();
    await zeige(<BeispielTutorialDialog offen onSchliessen={onSchliessen} initialDurchlauf="lektion" />);

    const dialog = findeDialog()!;
    expect(dialog).not.toBeNull();
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.textContent).toContain("Schritt 1 von 5");
    expect(dialog.querySelector(".katex")).not.toBeNull();
    expect(dialog.querySelector('[data-testid="tutorial-so-gedacht"]')?.textContent).toContain(
      "So ist dieser Schritt gedacht:",
    );

    // Step 2: interactive photon number slider
    await act(async () => findeKnopf("Weiter").click());
    expect(dialog.textContent).toContain("Schritt 2 von 5");
    expect(dialog.querySelector('[data-testid="tutorial-g2-wert"]')?.textContent).toContain("0.000");

    const regler = dialog.querySelector<HTMLInputElement>('input[type="range"]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(regler, "4");
      regler.dispatchEvent(new Event("input", { bubbles: true }));
      regler.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(dialog.querySelector('[data-testid="tutorial-g2-wert"]')?.textContent).toContain("3/4 = 0.750");

    // Step 3: understanding question
    await act(async () => findeKnopf("Weiter").click());
    const optionen = dialog.querySelectorAll<HTMLButtonElement>(".beispiel-tutorial-option");
    expect(optionen).toHaveLength(3);
    await act(async () => optionen[0].click());
    expect(dialog.querySelector('[data-ergebnis="richtig"]')).not.toBeNull();

    // Step 4: collapsible derivation
    await act(async () => findeKnopf("Weiter").click());
    const herleitungKnopf = dialog.querySelector<HTMLButtonElement>(
      '[data-testid="tutorial-neben-erklaerung"] button',
    )!;
    expect(herleitungKnopf.getAttribute("aria-expanded")).toBe("false");
    await act(async () => herleitungKnopf.click());
    expect(herleitungKnopf.getAttribute("aria-expanded")).toBe("true");
    expect(dialog.textContent).toContain("Normquadrat");

    // Step 5: wrap-up and finish
    await act(async () => findeKnopf("Weiter").click());
    expect(dialog.textContent).toContain("Schritt 5 von 5");
    await act(async () => findeKnopf("Fertig").click());
    expect(onSchliessen).toHaveBeenCalledTimes(1);

    // Zero writes to localStorage during the entire walkthrough.
    expect(speicherSchreib).not.toHaveBeenCalled();
    speicherSchreib.mockRestore();
  });

  it("switches to exercise tutorial and supports scratchpad, reveal 1a/1b, hints, and local tutor", async () => {
    const speicherSchreib = vi.spyOn(Storage.prototype, "setItem");
    await zeige(<BeispielTutorialDialog offen onSchliessen={vi.fn()} initialDurchlauf="lektion" />);

    await act(async () => findeKnopf("Übung-Tutorial").click());
    const dialog = findeDialog()!;
    expect(dialog.textContent).toContain("Übung-Tutorial: Problem Sheet");
    expect(dialog.textContent).toContain("Schritt 1 von 5");

    // Step 2: scratchpad
    await act(async () => findeKnopf("Weiter").click());
    const feld = dialog.querySelector<HTMLTextAreaElement>("textarea")!;
    expect(feld).not.toBeNull();

    // Step 3: reveal 1a and 1b independently
    await act(async () => findeKnopf("Weiter").click());
    const aufdeckKnoepfe = dialog.querySelectorAll<HTMLButtonElement>(
      '[data-testid="tutorial-aufdecken"] button',
    );
    expect(aufdeckKnoepfe).toHaveLength(2);
    await act(async () => aufdeckKnoepfe[0].click());
    expect(aufdeckKnoepfe[0].getAttribute("aria-expanded")).toBe("true");
    expect(aufdeckKnoepfe[1].getAttribute("aria-expanded")).toBe("false");

    // Step 4: graduated hints — titles render LaTeX via KaTeX without raw $ or \hat visible
    await act(async () => findeKnopf("Weiter").click());
    const hinweisKasten = dialog.querySelector('[data-testid="tutorial-hinweise"]')!;
    const klon = hinweisKasten.cloneNode(true) as HTMLElement;
    klon.querySelectorAll(".katex-mathml").forEach((n) => n.remove());
    const hinweisTitel = [...klon.querySelectorAll(".beispiel-tutorial-klapp-titel")].map(
      (el) => el.textContent ?? "",
    );
    expect(hinweisTitel.join(" ")).not.toContain("$");
    expect(hinweisTitel.join(" ")).not.toContain("\\hat");
    expect(hinweisKasten.querySelector(".beispiel-tutorial-klapp-titel .katex")).not.toBeNull();
    const hinweisKnoepfe = hinweisKasten.querySelectorAll<HTMLButtonElement>("button");
    expect(hinweisKnoepfe).toHaveLength(3);
    await act(async () => hinweisKnoepfe[0].click());
    expect(hinweisKnoepfe[0].getAttribute("aria-expanded")).toBe("true");

    // Step 5: local simulated tutor
    await act(async () => findeKnopf("Weiter").click());
    const tutorKnoepfe = dialog.querySelectorAll<HTMLButtonElement>(
      '[data-testid="tutorial-tutor"] button',
    );
    expect(tutorKnoepfe.length).toBeGreaterThanOrEqual(2);
    await act(async () => tutorKnoepfe[0].click());
    expect(dialog.querySelector('[data-testid="tutorial-tutor"] [role="status"]')).not.toBeNull();

    // Switching walkthroughs resets all interactive state
    await act(async () => findeKnopf("Lektion-Tutorial").click());
    await act(async () => findeKnopf("Weiter").click());
    expect(dialog.querySelector('[data-testid="tutorial-g2-wert"]')?.textContent).toContain("0.000");
    await act(async () => findeKnopf("Übung-Tutorial").click());
    await act(async () => findeKnopf("Weiter").click());
    await act(async () => findeKnopf("Weiter").click());
    await act(async () => findeKnopf("Weiter").click());
    const resetHinweisKnoepfe = dialog.querySelectorAll<HTMLButtonElement>(
      '[data-testid="tutorial-hinweise"] button',
    );
    expect(resetHinweisKnoepfe[0].getAttribute("aria-expanded")).toBe("false");

    expect(speicherSchreib).not.toHaveBeenCalled();
    speicherSchreib.mockRestore();
  });

  it("closes on Escape and triggers onFeedback or global feedback channel", async () => {
    const onSchliessen = vi.fn();
    const onFeedback = vi.fn();
    await zeige(
      <BeispielTutorialDialog
        offen
        onSchliessen={onSchliessen}
        initialDurchlauf="lektion"
        onFeedback={onFeedback}
      />,
    );

    await act(async () => findeKnopf("Änderungswunsch melden").click());
    expect(onFeedback).toHaveBeenCalledWith({
      durchlauf: "lektion",
      schrittId: "lektion-einstieg",
      schrittNummer: 1,
      schrittTitel: "1. Einstieg & Lernziel",
    });

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(onSchliessen).toHaveBeenCalledTimes(1);

    // Fallback to global feedback event when onFeedback is omitted
    const empfangen: FeedbackAnfrage[] = [];
    const abbestellen = hoereFeedbackAnfragen((a) => empfangen.push(a));
    await zeige(<BeispielTutorialDialog offen onSchliessen={vi.fn()} initialDurchlauf="uebung" />);
    await act(async () => findeKnopf("Änderungswunsch melden").click());
    abbestellen();
    expect(empfangen).toHaveLength(1);
    expect(empfangen[0].art).toBe("wunsch");
    expect(empfangen[0].text).toContain("Übung-Tutorial");
  });

  it("renders EN labels when app language is en and opens from BeispielTutorialEinstieg buttons", async () => {
    setzeAppSprache("en");
    await zeige(<BeispielTutorialEinstieg />);

    const lektionBtn = box.querySelector<HTMLButtonElement>('[data-testid="tutorial-start-lektion"]')!;
    const uebungBtn = box.querySelector<HTMLButtonElement>('[data-testid="tutorial-start-uebung"]')!;
    expect(lektionBtn.textContent).toBe("Lesson tutorial (uni example)");
    expect(uebungBtn.textContent).toBe("Exercise tutorial (uni example)");

    await act(async () => uebungBtn.click());
    const dialog = findeDialog()!;
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain("Exercise tutorial: Problem Sheet");
    expect(dialog.textContent).toContain("Step 1 of 5");

    await act(async () => findeKnopf("Exit tutorial").click());
    expect(findeDialog()).toBeNull();
  });
});
