// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { tutorBrett } from "../brett/seite";
import { werkzeug } from "../brett/werkzeug";
import { appZustand, meldeBuehne } from "../buehne/zustand";
import { vorschau } from "../brett/vorschau";
import { chat } from "../brett/chat";
import { tempo } from "../brett/tempo";
import { freiSteuerung } from "./frei/steuerung";
import { TutorSeite } from "./TutorSeite";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (befehl: string) => {
    if (befehl === "brett_wache") return null;
    if (befehl === "whiteboards_liste") return [];
    if (befehl === "brett_lesen")
      return { id: "B1", titel: "Gauß", elemente: [{ art: "text", id: "a", text: "Fluss", schritt: 1, wer: "tutor", x: 0, y: 0 }], fremde: [], verbindungen: [], gemeldet: [], schritte: [{ nr: 1 }] };
    throw `unbekannter Befehl ${befehl}`;
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BRETT = { art: "brett", brett: "B1", titel: "Gauß" } as const;

describe("Seite Tutor (0.6, A1)", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    tutorBrett.setze(null);
    vi.mocked(invoke).mockClear();
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
    await act(async () => root.render(<TutorSeite />));
  });
  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
    tutorBrett.setze(null);
    freiSteuerung.gestoppt = null;
  });

  it("is an empty whiteboard over the whole page with a floating toolbar", () => {
    const seite = ziel.querySelector(".tutor-whiteboard")!;
    expect(seite.querySelector(".wb-kopf")).not.toBeNull();
    expect(seite.querySelector(".brett-raum")).not.toBeNull();
    expect(seite.querySelectorAll(".brett-el")).toHaveLength(0);
    const leiste = seite.querySelector('[role="toolbar"][aria-label="Werkzeuge"]')!;
    expect(leiste.querySelector('[aria-pressed="true"]')?.getAttribute("aria-label")).toBe("Auswählen und schieben");
    expect(invoke).not.toHaveBeenCalled();
    expect(appZustand().buehne).toBeNull();
  });

  it("offers his tools in the order of the design, and only moving before there is a whiteboard (A4)", async () => {
    const knoepfe = () => [...ziel.querySelectorAll<HTMLButtonElement>('[aria-label="Werkzeuge"] button')];
    expect(knoepfe().map((k) => k.getAttribute("aria-label"))).toEqual(["Auswählen und schieben", "Zeigen", "Stift", "Text", "Formel (LaTeX)", "Verbinden", "Radierer", "Rückgängig", "Whiteboard leeren"]);
    expect(knoepfe().map((k) => k.disabled)).toEqual([false, true, true, true, true, true, true, true, true]);
    await act(async () => tutorBrett.setze(BRETT));
    await act(() => vi.waitFor(() => expect(ziel.querySelector(".brett-el")).not.toBeNull()));
    // Nothing done yet: nothing to take back.
    expect(knoepfe().map((k) => k.disabled)).toEqual([false, false, false, false, false, false, false, true, false]);
    await act(async () => knoepfe()[2].click());
    expect(knoepfe().map((k) => k.getAttribute("aria-pressed"))).toEqual(["false", "false", "true", "false", "false", "false", "false", null, null]);
    expect(ziel.querySelector(".brett-raum")!.getAttribute("data-werkzeug")).toBe("stift");
    // Feedback 1. 12. (B5): the pen taken again is put down, it does not go on drawing.
    await act(async () => knoepfe()[2].click());
    expect(knoepfe().map((k) => k.getAttribute("aria-pressed"))).toEqual(["true", "false", "false", "false", "false", "false", "false", null, null]);
    expect(ziel.querySelector(".brett-raum")!.getAttribute("data-werkzeug")).toBe("schieben");
  });

  it("has the view controls in the head top left, a row of button groups, not at the bottom (0.7, G3, test point 40)", async () => {
    const kopf = ziel.querySelector(".wb-kopf")!;
    // The empty plane has them too: "Ganzes Brett" is always at the same spot.
    expect(kopf.querySelector(".wb-kopf-ansicht [aria-label='Ansicht des Bretts']")).not.toBeNull();
    await act(async () => tutorBrett.setze(BRETT));
    await act(() => vi.waitFor(() => expect(ziel.querySelector(".brett-el")).not.toBeNull()));
    const namen = [...kopf.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent);
    // 4. 12.: the folder for files, then one plus for new/open, the name, the tools in the middle, the view at the right end.
    expect(namen).toEqual([
      "Dateien",
      "Neu oder öffnen",
      "Gauß",
      "Auswählen und schieben",
      "Zeigen",
      "Stift",
      "Text",
      "Formel (LaTeX)",
      "Verbinden",
      "Radierer",
      "Rückgängig",
      "Whiteboard leeren",
      "Verkleinern",
      "Vergrößern",
      "Ganzes Brett 0",
      "Zum Schritt Z",
    ]);
    expect(ziel.querySelector(".brett-unten .brett-steuerung")).toBeNull();
    expect(ziel.querySelectorAll(".brett-steuerung")).toHaveLength(1);
    // Still the board's own buttons: the zoom they show is its camera's.
    const zoom = () => kopf.querySelector(".brett-zoom")!.textContent;
    const vorher = zoom();
    await act(async () => kopf.querySelector<HTMLButtonElement>("[aria-label='Vergrößern']")!.click());
    expect(zoom()).not.toBe(vorher);
  });

  it("puts the tool down with Esc, but not while a field has the key (F30)", async () => {
    const esc = (ziel: EventTarget) => act(async () => ziel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await act(async () => werkzeug.setze("stift"));
    const feld = document.createElement("input");
    document.body.appendChild(feld);
    await esc(feld);
    expect(werkzeug.wahl()).toBe("stift");
    // Taken already (an active tile lets go first): one Esc does one thing.
    const schon = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    schon.preventDefault();
    await act(async () => ziel.dispatchEvent(schon));
    expect(werkzeug.wahl()).toBe("stift");
    await esc(ziel.querySelector(".brett-raum")!);
    expect(werkzeug.wahl()).toBe("schieben");
    feld.remove();
  });

  it("takes the last thing back through the board's log", async () => {
    await act(async () => tutorBrett.setze(BRETT));
    await act(async () => werkzeug.merke("B1", { zurueck: [{ art: "brett_weg", wer: "ich", id: "S" }] }));
    const zurueck = ziel.querySelector<HTMLButtonElement>('[aria-label="Rückgängig"]')!;
    expect(zurueck.disabled).toBe(false);
    await act(async () => zurueck.click());
    expect(invoke).toHaveBeenCalledWith("brett_anhaengen", { id: "B1", ereignis: { art: "brett_weg", wer: "ich", id: "S" } });
    expect(zurueck.disabled).toBe(true);
    // The mock knows no such command: what the core refuses is said.
    expect(ziel.querySelector('.tutor-whiteboard > [role="alert"]')?.textContent).toContain("brett_anhaengen");
  });

  it("empties the board with one event per tile, and one Rückgängig lays it all again (WB1)", async () => {
    await act(async () => tutorBrett.setze(BRETT));
    await act(() => vi.waitFor(() => expect(ziel.querySelector(".brett-el")).not.toBeNull()));
    vi.mocked(invoke).mockClear();
    const leeren = ziel.querySelector<HTMLButtonElement>('[aria-label="Whiteboard leeren"]')!;
    await act(async () => leeren.click());
    // The mock answers no append: the first one is refused, so nothing is taken back.
    expect(invoke).toHaveBeenCalledWith("brett_anhaengen", { id: "B1", ereignis: { art: "brett_weg", wer: "ich", id: "a" } });
    expect(ziel.querySelector('.tutor-whiteboard > [role="alert"]')?.textContent).toContain("brett_anhaengen");
    expect(werkzeug.tiefe("B1")).toBe(0);
  });

  it("says for a moment that emptying can be taken back (WB1)", async () => {
    const { invoke: i } = await import("@tauri-apps/api/core");
    const vorher = vi.mocked(i).getMockImplementation()!;
    vi.mocked(i).mockImplementation(async (befehl: string, a?: unknown) => {
      if (befehl === "brett_anhaengen") return null;
      if (befehl !== "brett_lesen") return vorher(befehl, a as never);
      return { id: "B1", titel: "Gauß", elemente: [{ art: "text", id: "a", text: "Fluss", schritt: 1, wer: "tutor", x: 0, y: 0 }], fremde: [], verbindungen: [], gemeldet: [], schritte: [{ nr: 1 }] };
    });
    await act(async () => tutorBrett.setze(BRETT));
    await act(() => vi.waitFor(() => expect(ziel.querySelector(".brett-el")).not.toBeNull()));
    await act(async () => ziel.querySelector<HTMLButtonElement>('[aria-label="Whiteboard leeren"]')!.click());
    expect(ziel.querySelector('[role="status"].brett-hinweis')?.textContent).toContain("Rückgängig mit Strg+Z, solange die App offen ist");
    expect(werkzeug.tiefe("B1")).toBe(1);
    vi.mocked(i).mockImplementation(vorher);
  });

  it("shows the board the tutor sent, live, and reports it while it is on screen", async () => {
    await act(async () => tutorBrett.setze(BRETT));
    await act(() => vi.waitFor(() => expect(ziel.querySelector(".brett-el")?.textContent).toContain("Fluss")));
    expect(invoke).toHaveBeenCalledWith("brett_wache", { id: "B1" });
    expect(appZustand()).toMatchObject({ buehne: BRETT, brett: { id: "B1", schritt: 1, schritte: 1 } });
    // A window over the page hides the board: what the window shows counts.
    const pdf = { art: "pdf", datei: "optik.pdf", seite: 3 } as const;
    meldeBuehne(pdf);
    expect(appZustand()).toMatchObject({ buehne: pdf, brett: null });
    meldeBuehne(null);
    act(() => root.unmount());
    expect(appZustand().buehne).toBeNull();
    root = createRoot(ziel);
  });
  it("plays a preview for a new whiteboard in place of the open one while the tutor writes (0.8, N3)", async () => {
    const laeuft = vi.spyOn(freiSteuerung, "laeuft").mockReturnValue(true);
    // The open board has a block of its own, confirmed.
    const sonst = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation(async (befehl, args) =>
      befehl === "wb_verlauf"
        ? [
            { art: "wb_block", brett: "B1", block: "BL1", kacheln: ["a"], schritte: [{ kachel: "a", satz: "Alt." }] },
            { art: "wb_weiter", brett: "B1", block: "BL1" },
          ]
        : sonst(befehl, args),
    );
    await act(async () => tutorBrett.setze(BRETT));
    await act(() => vi.waitFor(() => expect(ziel.querySelector('[data-id="a"]')).not.toBeNull()));
    const p = { art: "text", id: "P1", text: "Neu", schritt: 1, wer: "tutor", x: 0, y: 0 };
    await act(async () =>
      vorschau.setze({ stand: { id: "", titel: "", elemente: [p], fremde: [], verbindungen: [], gemeldet: [], schritte: [] } as never, block: { id: "V1", kacheln: ["P1"], schritte: [{ kachel: "P1", satz: "Erst." }] } as never }),
    );
    expect(ziel.querySelector('[data-id="P1"]')).not.toBeNull();
    expect(ziel.querySelector('[data-id="a"]')).toBeNull();
    // The round ends without the block (refused, he answered in words): the open board is back, and
    // the preview goes, so the old board never takes it up (review of 6c9ab46, finding 2).
    laeuft.mockReturnValue(false);
    await act(async () => (freiSteuerung as unknown as { setze(t: object): void }).setze({}));
    await act(() => vi.waitFor(() => expect(ziel.querySelector('[data-id="a"]')).not.toBeNull()));
    expect(vorschau.zustand()).toBeNull();
    expect(ziel.querySelector('[data-id="P1"]')).toBeNull();
    laeuft.mockRestore();
    vi.mocked(invoke).mockImplementation(sonst);
  });
  it("stays stopped over a change of view until he starts it again (0.8.11, B6, #1026)", async () => {
    tempo.setze(2);
    const sonst = vi.mocked(invoke).getMockImplementation()!;
    // A block of two steps, not confirmed: it plays step by step.
    vi.mocked(invoke).mockImplementation(async (befehl, args) =>
      befehl === "wb_verlauf"
        ? [{ art: "wb_block", brett: "B1", block: "BL1", kacheln: ["a", "b"], schritte: [{ kachel: "a", satz: "Eins." }, { kachel: "b", satz: "Zwei." }] }]
        : befehl === "brett_lesen"
          ? {
              id: "B1",
              titel: "Gauß",
              elemente: ["a", "b"].map((id, i) => ({ art: "text", id, text: id, schritt: i + 1, wer: "tutor", x: 0, y: 0 })),
              fremde: [],
              verbindungen: [],
              gemeldet: [],
              schritte: [{ nr: 1 }, { nr: 2 }],
            }
          : sonst(befehl, args),
    );
    await act(async () => tutorBrett.setze(BRETT));
    await act(() => vi.waitFor(() => expect(ziel.querySelector('[data-id="a"]')).not.toBeNull()));
    expect(ziel.querySelector('[data-id="b"]')).toBeNull();
    // His stop, as the button in Hans' bar sets it.
    freiSteuerung.gestoppt = freiSteuerung.runde();
    await act(async () => chat.setze({ angehalten: true }));
    // Off to another view (Cortex) and back: the page unmounts and mounts again.
    act(() => root.unmount());
    root = createRoot(ziel);
    await act(async () => root.render(<TutorSeite />));
    await act(() => vi.waitFor(() => expect(ziel.querySelector('[data-id="a"]')).not.toBeNull()));
    await act(() => new Promise((r) => setTimeout(r, 1200)));
    expect(chat.zustand().angehalten).toBe(true);
    expect(ziel.querySelector('[data-id="b"]')).toBeNull();
    // He starts it again himself: it plays on.
    await act(async () => chat.setze({ angehalten: false }));
    await act(() => new Promise((r) => setTimeout(r, 1200)));
    expect(ziel.querySelector('[data-id="b"]')).not.toBeNull();
    vi.mocked(invoke).mockImplementation(sonst);
    tempo.setze(1);
  });
  it("does not stay stopped when he asked something meanwhile: that started it again (0.8.11, B6)", async () => {
    await act(async () => tutorBrett.setze(BRETT));
    await act(() => vi.waitFor(() => expect(ziel.querySelector(".brett-el")).not.toBeNull()));
    freiSteuerung.gestoppt = freiSteuerung.runde();
    await act(async () => chat.setze({ angehalten: true }));
    act(() => root.unmount());
    const runde = vi.spyOn(freiSteuerung, "runde").mockReturnValue(freiSteuerung.runde() + 1);
    root = createRoot(ziel);
    await act(async () => root.render(<TutorSeite />));
    expect(chat.zustand().angehalten).toBe(false);
    runde.mockRestore();
  });
  it("does not stop by itself after a pause of ours that ended while he was away (0.8.11, B6, review)", async () => {
    await act(async () => tutorBrett.setze(BRETT));
    await act(() => vi.waitFor(() => expect(ziel.querySelector(".brett-el")).not.toBeNull()));
    // A question into a running block halts it (freiSteuerung.frage), he goes to Cortex.
    await act(async () => chat.setze({ angehalten: true }));
    act(() => root.unmount());
    // The answer comes, the question lets go of its pause; he comes back.
    chat.setze({ angehalten: false });
    root = createRoot(ziel);
    await act(async () => root.render(<TutorSeite />));
    expect(chat.zustand().angehalten).toBe(false);
  });

  it("positions .brett > .brett-hinweis below .wb-kopf and keeps .brett-eigen clickable above the board layer (#1760)", () => {
    const tutorCss = readFileSync("src/tutor/tutor-seite.css", "utf8");
    const brettCss = readFileSync("src/brett/brett.css", "utf8");
    expect(tutorCss).toMatch(
      /\.tutor-whiteboard\s+\.brett\s*>\s*\.brett-hinweis[^{]*\{[^}]*top:\s*calc\(var\(--s3\)\s*\+\s*var\(--wb-kopf-h[^;]*;\s*transform:\s*translateX\(-50%\);[^}]*z-index:\s*var\(--z-leiste\);/s,
    );
    expect(brettCss).toMatch(/\.brett-eigen\s*\{[^}]*z-index:\s*var\(--z-leiste\);[^}]*user-select:\s*text;/s);
  });

  it("discards an open invalid formula draft and its alert when emptying the board (#1760)", async () => {
    const vorher = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation(async (befehl, args) =>
      befehl === "brett_lesen"
        ? { id: "B1", titel: "Gauß", elemente: [], fremde: [], verbindungen: [], gemeldet: [], schritte: [] }
        : vorher(befehl, args),
    );
    try {
      await act(async () => tutorBrett.setze(BRETT));
      await act(() => vi.waitFor(() => expect(ziel.querySelector(".brett-raum")).not.toBeNull()));
      await act(async () => ziel.querySelector<HTMLButtonElement>('[aria-label="Formel (LaTeX)"]')!.click());
      await act(async () => void ziel.querySelector(".brett-raum")!.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 40, clientY: 20 })));
      const feld = ziel.querySelector<HTMLInputElement>(".brett-eigen")!;
      feld.value = "\\frac{1";
      await act(async () => void feld.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter", cancelable: true })));
      expect(ziel.querySelector(".brett > [role='alert']")?.textContent).toContain("lässt sich nicht setzen");
      expect(ziel.querySelector<HTMLInputElement>(".brett-eigen")?.value).toBe("\\frac{1");

      await act(async () => ziel.querySelector<HTMLButtonElement>('[aria-label="Whiteboard leeren"]')!.click());
      expect(ziel.querySelector(".brett-eigen")).toBeNull();
      expect(ziel.querySelector(".brett > [role='alert']")).toBeNull();
    } finally {
      vi.mocked(invoke).mockImplementation(vorher);
    }
  });
});
