// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { lektionFenster } from "../brett/lektion";
import { tutorBrett } from "../brett/seite";
import { werkzeug } from "../brett/werkzeug";
import { appZustand, meldeBuehne } from "../buehne/zustand";
import { vorschau } from "../brett/vorschau";
import { chat } from "../brett/chat";
import { tempo } from "../brett/tempo";
import { setzeAppSprache } from "../einstellungen/appSprache";
import { freiSteuerung } from "./frei/steuerung";
import { strukturBus } from "./strukturBus";
import { TutorSeite } from "./TutorSeite";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (befehl: string) => {
    if (befehl === "brett_wache") return null;
    if (befehl === "whiteboards_liste") return [];
    if (befehl === "plan_aenderungen")
      return { hinweis: false, gruende: [], schritte: [], letzter_abgleich: null, snooze_bis: null, gesnoozt: false };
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
    strukturBus.schliesse();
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
    strukturBus.schliesse();
    tutorBrett.setze(null);
    lektionFenster.leere();
    werkzeug.leere();
    freiSteuerung.gestoppt = null;
  });

  it("is an empty whiteboard over the whole page with a floating toolbar", () => {
    const seite = ziel.querySelector(".tutor-whiteboard")!;
    expect(seite.querySelector(".wb-kopf")).not.toBeNull();
    expect(seite.querySelector(".brett-raum")).not.toBeNull();
    expect(seite.querySelectorAll(".brett-el")).toHaveLength(0);
    const leiste = seite.querySelector('[role="toolbar"][aria-label="Werkzeuge"]')!;
    expect(leiste.querySelector('[aria-pressed="true"]')?.getAttribute("aria-label")).toBe("Auswählen und schieben");
    expect(invoke).not.toHaveBeenCalledWith("brett_wache", expect.anything());
    expect(invoke).not.toHaveBeenCalledWith("brett_lesen", expect.anything());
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
    // Folder for files, then one plus for new/open (incl. Verlauf), the name, the tools in the middle, the view at the right end.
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
      "Abdecken",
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
    // The mock knows no such command: what the core refuses is said, and the undo entry stays on the stack.
    expect(zurueck.disabled).toBe(false);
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

  it("opens real Vault exercises directly in StrukturArbeitsflaeche instead of BrettFenster and returns cleanly on close (UE1806)", async () => {
    const vorher = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation(async (befehl, args) => {
      if (befehl === "tutor_lektion_stand") {
        return {
          plan: "P-QM-1",
          ablauf: "uebung",
          fertig: false,
          selbst: true,
          schritte: [
            { titel: "Aufgabe 1: Potentialtopf", stand: "aktuell", teile: [{ titel: "a) Eigenwerte", stand: "aktuell", teile: [] }] },
            { titel: "Aufgabe 2: Tunneleffekt", stand: "kommend", teile: [] },
          ],
        };
      }
      if (befehl === "brett_lesen") {
        return {
          id: "B-QM",
          titel: "Quantenmechanik Blatt 3",
          cortex: "Quantenmechanik",
          elemente: [],
          fremde: [],
          verbindungen: [],
          schritte: [],
          gemeldet: [],
        };
      }
      return vorher(befehl, args);
    });
    try {
      await act(async () =>
        tutorBrett.setze(
          { art: "brett", brett: "B-QM", titel: "Quantenmechanik Blatt 3" },
          { ablauf: "uebung", cortex: "Quantenmechanik", theorieZuerst: false },
        ),
      );
      await act(() =>
        vi.waitFor(() =>
          expect(ziel.querySelector('[data-testid="struktur-flaeche"][data-modus="uebung"]')).not.toBeNull(),
        ),
      );
      expect(ziel.querySelector(".brett-raum")).toBeNull();
      expect(ziel.textContent).toContain("Quantenmechanik Blatt 3");
      expect(ziel.textContent).toContain("Aufgabe 1: Potentialtopf");
      expect(ziel.textContent).not.toContain("Brewster-Winkel");

      // Switching to Übersichts-Whiteboard stays reachable
      const wbBtn = [...ziel.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
        /Übersichts-Whiteboard/.test(b.textContent ?? ""),
      )!;
      await act(async () => wbBtn.click());
      expect(ziel.querySelector('[data-testid="struktur-flaeche"][data-modus="uebung_mindmap"]')).not.toBeNull();

      // Closing returns to Tutor start card and clears tutorBrett
      const schliessenBtn = [...ziel.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
        /Zurück ins Lösungsblatt/.test(b.textContent ?? ""),
      )!;
      await act(async () => schliessenBtn.click());
      const uebZu = ziel.querySelector<HTMLButtonElement>('button[aria-label="Übung schließen"]')!;
      expect(uebZu).not.toBeNull();
      await act(async () => uebZu.click());
      expect(tutorBrett.zustand()).toBeNull();
      expect(strukturBus.stand().modus).toBeNull();
      expect(ziel.querySelector('[data-testid="tutor-start-karte"]')).not.toBeNull();
    } finally {
      vi.mocked(invoke).mockImplementation(vorher);
    }
  });

  it("opens real Vault lessons via tutor_lektion_stand directly in StrukturArbeitsflaeche and keeps free whiteboards in BrettFenster (UE1806)", async () => {
    const vorher = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation(async (befehl, args) => {
      if (befehl === "tutor_lektion_stand") {
        const b = (args as { brett?: string } | undefined)?.brett;
        if (b === "B-ANA") {
          return {
            plan: "P-ANA",
            ablauf: "lektion",
            fertig: false,
            selbst: false,
            schritte: [
              { titel: "Residuensatz Einführung", stand: "aktuell", teile: [] },
              { titel: "Kurvenintegrale", stand: "kommend", teile: [] },
            ],
          };
        }
        return null;
      }
      if (befehl === "brett_lesen") {
        const id = (args as { id?: string } | undefined)?.id;
        if (id === "B-ANA") {
          return { id: "B-ANA", titel: "Residuensatz", cortex: "Analysis III", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
        }
      }
      return vorher(befehl, args);
    });
    try {
      // Opened without explicit meta (e.g. from Statusleiste / ReiterLinks / Blaetter): plan alone routes to StrukturArbeitsflaeche
      await act(async () => tutorBrett.setze({ art: "brett", brett: "B-ANA", titel: "Residuensatz" }));
      await act(() =>
        vi.waitFor(() =>
          expect(ziel.querySelector('[data-testid="struktur-flaeche"][data-modus="lektion"]')).not.toBeNull(),
        ),
      );
      expect(ziel.textContent).toContain("Residuensatz");
      expect(ziel.textContent).toContain("Residuensatz Einführung");
      expect(ziel.textContent).not.toContain("Brewster-Winkel");

      // Opening a free whiteboard (even without explicit meta, e.g. from ReiterLinks) exits StrukturArbeitsflaeche and renders BrettFenster
      await act(async () => tutorBrett.setze(BRETT));
      await act(() => vi.waitFor(() => expect(ziel.querySelector(".brett-el")).not.toBeNull()));
      expect(ziel.querySelector('[data-testid="struktur-flaeche"]')).toBeNull();
      expect(ziel.querySelector(".brett-raum")).not.toBeNull();
    } finally {
      vi.mocked(invoke).mockImplementation(vorher);
    }
  });

  it("never shows hardcoded Optik demos on the Tutor start card and opens real dialogs or Vault boards (#1877)", async () => {
    const startKarte = ziel.querySelector('[data-testid="tutor-start-karte"]')!;
    expect(startKarte).not.toBeNull();
    expect(startKarte.textContent).not.toContain("Optik · Brewster-Winkel");

    // Clicking "Übung + Theorie" opens the real exercise dialog instead of the Optik Blatt 9 demo.
    const uebungBtn = [...startKarte.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      /Übung \+ Theorie/.test(b.textContent ?? ""),
    )!;
    await act(async () => uebungBtn.click());
    expect(strukturBus.stand().modus).toBeNull();
    expect(lektionFenster.zustand()).toMatchObject({ uebung: true });
    lektionFenster.leere();

    // Without an open Vault lesson, clicking the primary CTA opens the real Lektion dialog.
    const startenBtn = [...startKarte.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      /Diesen Punkt starten/.test(b.textContent ?? ""),
    )!;
    await act(async () => startenBtn.click());
    expect(strukturBus.stand().modus).toBeNull();
    expect(lektionFenster.zustand()).toEqual({});
    lektionFenster.leere();

    // With a real open Vault lesson, the start card proposes it and opens it in StrukturArbeitsflaeche.
    const vorher = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation(async (befehl, args) => {
      if (befehl === "whiteboards_liste") {
        return [{ id: "B-QM-OPEN", titel: "Potentialtopf", zuletzt: "2026-12-12T10:00:00Z", cortex: "Quantenmechanik" }];
      }
      if (befehl === "whiteboard_oeffnen") {
        return { id: "B-QM-OPEN", titel: "Potentialtopf", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
      }
      if (befehl === "tutor_lektion_stand") {
        return {
          plan: "P-QM-OPEN",
          ablauf: "lektion",
          fertig: false,
          selbst: false,
          schritte: [{ titel: "Randbedingungen", stand: "aktuell", teile: [] }],
        };
      }
      if (befehl === "brett_lesen") {
        return { id: "B-QM-OPEN", titel: "Potentialtopf", cortex: "Quantenmechanik", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
      }
      return vorher(befehl, args);
    });
    try {
      act(() => root.unmount());
      root = createRoot(ziel);
      await act(async () => root.render(<TutorSeite />));
      await act(() =>
        vi.waitFor(() =>
          expect(ziel.querySelector('[data-testid="tutor-start-karte"]')?.textContent).toContain("Quantenmechanik · Potentialtopf"),
        ),
      );
      const vorschlagBtn = [...ziel.querySelectorAll<HTMLButtonElement>('[data-testid="tutor-start-karte"] button')].find((b) =>
        /Diesen Punkt starten/.test(b.textContent ?? ""),
      )!;
      await act(async () => vorschlagBtn.click());
      await act(() =>
        vi.waitFor(() =>
          expect(ziel.querySelector('[data-testid="struktur-flaeche"][data-modus="lektion"]')).not.toBeNull(),
        ),
      );
      expect(ziel.textContent).toContain("Potentialtopf");
      expect(ziel.textContent).not.toContain("Brewster-Winkel");
    } finally {
      vi.mocked(invoke).mockImplementation(vorher);
    }
  });

  it("mounts PdfLeiste beside StrukturArbeitsflaeche for exercises and lessons so zeige_pdf opens in the sidebar (#1953)", async () => {
    const { pdfLeiste } = await import("../brett/pdf-leiste");
    try {
      await act(async () => {
        strukturBus.oeffne("uebung", { brettId: "B-UEB-1953", titel: "10-Quantenmechanik" });
      });
      await act(() =>
        vi.waitFor(() =>
          expect(ziel.querySelector('[data-testid="struktur-flaeche"][data-modus="uebung"]')).not.toBeNull(),
        ),
      );
      expect(pdfLeiste.da()).toBe(true);
      await act(async () => {
        pdfLeiste.zeige("10-Quantenmechanik/Skriptum.pdf", 14, "tutor");
      });
      expect(ziel.querySelector(".tutor-whiteboard.pdf-offen")).not.toBeNull();
      expect(ziel.querySelector("aside.wb-pdf")).not.toBeNull();

      // Same for Lektion in StrukturArbeitsflaeche
      await act(async () => {
        pdfLeiste.schliesse();
        strukturBus.oeffne("lektion", { brettId: "B-LEK-1953", titel: "Potentialtopf" });
      });
      expect(pdfLeiste.da()).toBe(true);
      await act(async () => {
        pdfLeiste.zeige("10-Quantenmechanik/Skriptum.pdf", 21, "tutor");
      });
      expect(ziel.querySelector("aside.wb-pdf")).not.toBeNull();
    } finally {
      await act(async () => {
        pdfLeiste.schliesse();
        strukturBus.schliesse();
      });
    }
  });

  it("opens the Whiteboard-Liste dialog directly when clicking Open whiteboard in English and does not reopen it after returning from StrukturArbeitsflaeche (#2092, #2465)", async () => {
    setzeAppSprache("en");
    try {
      await act(async () => {});
      const openBtn = [...ziel.querySelectorAll<HTMLButtonElement>('[data-testid="tutor-start-karte"] button')].find(
        (b) => b.textContent?.trim() === "Open whiteboard",
      );
      expect(openBtn).toBeTruthy();
      await act(async () => openBtn!.click());
      expect(ziel.querySelector('[data-testid="tutor-start-karte"]')).toBeNull();
      expect(ziel.querySelector('.wb-kopf-menue[role="menu"]')).toBeNull();
      expect(ziel.querySelector('dialog.wb-uebersicht, .wb-uebersicht[role="dialog"]')).not.toBeNull();

      // Switch to StrukturArbeitsflaeche (unmounts WhiteboardKopf) and return: dialog must stay closed.
      await act(async () => {
        strukturBus.oeffne("lektion", { brettId: "B-2092", titel: "Optik" });
      });
      expect(ziel.querySelector(".wb-kopf")).toBeNull();
      await act(async () => {
        strukturBus.schliesse();
      });
      expect(ziel.querySelector(".wb-kopf")).not.toBeNull();
      expect(ziel.querySelector('dialog.wb-uebersicht, .wb-uebersicht[role="dialog"]')).toBeNull();
      expect(ziel.querySelector('.wb-kopf-menue[role="menu"]')).toBeNull();
    } finally {
      await act(async () => {
        strukturBus.schliesse();
      });
      setzeAppSprache("de");
    }
  });

  it("closes an inherited PDF on entering a lesson, toggles it on demand via the Skript button, and keeps the lesson full-width (#2023)", async () => {
    const { pdfLeiste } = await import("../brett/pdf-leiste");
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    try {
      await act(async () => {
        pdfLeiste.zeige("10-Quantenmechanik/Skriptum.pdf", 14, "ich");
      });
      expect(ziel.querySelector("aside.wb-pdf")).not.toBeNull();

      // Entering a lesson closes the inherited PDF sidebar automatically.
      await act(async () => {
        strukturBus.oeffne("lektion", { brettId: "B-LEK-2023", titel: "Potentialtopf" });
      });
      expect(ziel.querySelector("aside.wb-pdf")).toBeNull();
      expect(pdfLeiste.zustand().offen).toBe(false);

      // Tutor remembering a page updates the Skript button without opening the PDF.
      await act(async () => {
        pdfLeiste.merke("10-Quantenmechanik/Skriptum.pdf", 21);
      });
      expect(ziel.querySelector("aside.wb-pdf")).toBeNull();
      const skriptBtn = [...ziel.querySelectorAll<HTMLButtonElement>(".sf-kopf-rechts button")].find((b) =>
        b.textContent?.includes("Skript S. 21"),
      );
      expect(skriptBtn).toBeTruthy();

      // Clicking the Skript button opens the PDF overlay on demand; clicking again closes it.
      await act(async () => skriptBtn!.click());
      expect(ziel.querySelector("aside.wb-pdf")).not.toBeNull();
      expect(skriptBtn!.getAttribute("aria-pressed")).toBe("true");
      await act(async () => skriptBtn!.click());
      expect(ziel.querySelector("aside.wb-pdf")).toBeNull();

      // CSS must never inset .sf-seite[data-modus="lektion"] when .pdf-offen is active.
      const css = readFileSync(resolve(__dirname, "./tutor-seite.css"), "utf8");
      expect(css).toContain('.sf-seite:not([data-modus="lektion"])');
    } finally {
      await act(async () => {
        pdfLeiste.leere();
        strukturBus.schliesse();
      });
    }
  });

  it("prefers the lesson chapter source over a stale global PDF, closes on Escape and on column switch (#2202)", async () => {
    const { pdfLeiste } = await import("../brett/pdf-leiste");
    const { plan } = await import("../brett/lektion");
    const alt = vi.mocked(invoke).getMockImplementation();
    vi.mocked(invoke).mockImplementation(async (befehl: string, args?: unknown) => {
      if (befehl === "tutor_lektion_stand") {
        return {
          plan: "P-2202",
          ablauf: "lektion",
          fertig: false,
          schritte: [
            { titel: "Kapitel 1 · Brewster", stand: "aktuell", teile: [], kacheln: [], weg: { quelle: { pdf: "Optik/Brewster.pdf", seite: 7, abschnitt: "Brewster-Winkel" } } },
            { titel: "Kapitel 2 · Fresnel", stand: "offen", teile: [], kacheln: [], weg: { quelle: { pdf: "Optik/Brewster.pdf", seite: 11, abschnitt: "Fresnel" } } },
          ],
        };
      }
      if (befehl === "brett_lesen") {
        return { id: "B-LEK-2202", titel: "Brewster", elemente: [], fremde: [], verbindungen: [], gemeldet: [], schritte: [] };
      }
      if (befehl === "brett_verlauf") return [];
      if (befehl === "wb_protokoll") return null;
      return alt ? alt(befehl, args as never) : null;
    });
    try {
      // Stale global PDF left over from a prior lesson.
      await act(async () => {
        pdfLeiste.merke("Alt-Mechanik/Fremd.pdf", 99);
        tutorBrett.setze({ art: "brett", brett: "B-LEK-2202", titel: "Brewster" }, { ablauf: "lektion" });
        await plan.lies("B-LEK-2202");
        strukturBus.oeffne("lektion", { brettId: "B-LEK-2202", titel: "Brewster", kapitelIdx: 0 });
      });
      await act(() =>
        vi.waitFor(() => {
          const btn = [...ziel.querySelectorAll<HTMLButtonElement>(".sf-kopf-rechts button")].find((b) =>
            b.textContent?.includes("Skript S. 7"),
          );
          expect(btn).toBeTruthy();
        }),
      );

      // Clicking Skript opens the current lesson's chapter PDF (page 7), never the stale foreign PDF (page 99).
      const skriptBtn = () =>
        [...ziel.querySelectorAll<HTMLButtonElement>(".sf-kopf-rechts button")].find((b) =>
          b.textContent?.includes("Skript"),
        )!;
      await act(async () => skriptBtn().click());
      expect(ziel.querySelector("aside.wb-pdf")).not.toBeNull();
      expect(pdfLeiste.zustand()).toMatchObject({
        offen: true,
        pdf: { datei: "Optik/Brewster.pdf", seite: 7 },
      });

      // First Escape inside "Anderes PDF" returns to the still-open PDF; second Escape closes the sidebar (Alessio 16. 12.).
      const anderesPdfBtn = ziel.querySelector<HTMLButtonElement>('aside.wb-pdf button[aria-label="Anderes PDF"]');
      expect(anderesPdfBtn).not.toBeNull();
      await act(async () => anderesPdfBtn!.click());
      const sucheFeld = ziel.querySelector<HTMLInputElement>("aside.wb-pdf .wb-pdf-suche");
      expect(sucheFeld).not.toBeNull();
      sucheFeld!.focus();
      await act(async () => {
        sucheFeld!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(ziel.querySelector("aside.wb-pdf .wb-pdf-liste")).toBeNull();
      expect(pdfLeiste.zustand().offen).toBe(true);
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(pdfLeiste.zustand().offen).toBe(false);
      expect(ziel.querySelector("aside.wb-pdf")).toBeNull();

      // Remembering a new page of the SAME lesson PDF updates the Skript button to S. 23 and opens S. 23.
      await act(async () => {
        pdfLeiste.merke("Optik/Brewster.pdf", 23);
      });
      expect(skriptBtn().textContent).toContain("Skript S. 23");
      await act(async () => skriptBtn().click());
      expect(pdfLeiste.zustand()).toMatchObject({
        offen: true,
        pdf: { datei: "Optik/Brewster.pdf", seite: 23 },
      });

      // Switch to column 2 -> overlay closes instead of sticking and button updates to S. 11.
      const tab2 = [...ziel.querySelectorAll<HTMLButtonElement>(".sf-spalten-leiste button")][1]!;
      await act(async () => tab2.click());
      expect(pdfLeiste.zustand().offen).toBe(false);
      expect(ziel.querySelector("aside.wb-pdf")).toBeNull();
      expect(skriptBtn().textContent).toContain("Skript S. 11");

      // Clicking Skript on column 2 opens page 11 of the current lesson's PDF.
      await act(async () => skriptBtn().click());
      expect(pdfLeiste.zustand()).toMatchObject({
        offen: true,
        pdf: { datei: "Optik/Brewster.pdf", seite: 11 },
      });
    } finally {
      if (alt) vi.mocked(invoke).mockImplementation(alt);
      await act(async () => {
        plan.leere();
        pdfLeiste.leere();
        strukturBus.schliesse();
        tutorBrett.setze(null);
      });
    }
  });

  it("shows recently used whiteboards on the Tutor start card, opens one on click, and jumps directly to the Whiteboard list with empty-without-cortex action (#2465)", async () => {
    const vorher = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation(async (befehl, args) => {
      if (befehl === "whiteboards_liste") {
        return [
          { id: "B-ALT", titel: "Lorentzkraft", zuletzt: "2026-12-01T09:00:00Z", cortex: "Elektrodynamik" },
          { id: "B-NEU", titel: "Harmonischer Oszillator", zuletzt: "2026-12-15T14:30:00Z", cortex: "Quantenmechanik" },
          { id: "B-FREI", titel: "Skizze", zuletzt: "2026-12-10T11:00:00Z", cortex: "" },
          { id: "B-NIE", titel: "Nie geöffnet", zuletzt: "", cortex: "Optik" },
          { id: "B-VIER", titel: "Älteres Brett", zuletzt: "2026-11-20T08:00:00Z", cortex: "Mechanik" },
        ];
      }
      if (befehl === "dateien_cortexe") return ["Elektrodynamik", "Quantenmechanik"];
      if (befehl === "tutor_lektion_stand") return null;
      if (befehl === "whiteboard_oeffnen") {
        const id = (args as { id?: string } | undefined)?.id ?? "";
        return { id, titel: id === "B-NEU" ? "Harmonischer Oszillator" : "Skizze", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
      }
      if (befehl === "whiteboard_anlegen") {
        return { id: "B-OHNE", titel: "Leeres Whiteboard", cortex: "" };
      }
      if (befehl === "brett_lesen") {
        const id = (args as { id?: string } | undefined)?.id ?? "B-NEU";
        return { id, titel: "Harmonischer Oszillator", elemente: [{ art: "text", id: "t1", text: "H = T + V", schritt: 1, wer: "tutor", x: 0, y: 0 }], fremde: [], verbindungen: [], schritte: [{ nr: 1 }], gemeldet: [] };
      }
      if (befehl === "tutor_frei_zustand") return { stand: null, frage: null, live: null, zeile: null, hinweis: false, blatt: null, meldung: null };
      return vorher(befehl, args);
    });
    try {
      act(() => root.unmount());
      root = createRoot(ziel);
      await act(async () => root.render(<TutorSeite />));

      // Recently used whiteboards appear on the start card, sorted newest first, max 3, excluding unopened ones.
      await act(() =>
        vi.waitFor(() =>
          expect(ziel.querySelectorAll('[data-testid="tutor-start-zuletzt"] button').length).toBe(3),
        ),
      );
      const zuletztBtns = [...ziel.querySelectorAll<HTMLButtonElement>('[data-testid="tutor-start-zuletzt"] button')];
      expect(zuletztBtns.map((b) => b.querySelector(".wb-kachel-titel")?.textContent)).toEqual([
        "Harmonischer Oszillator",
        "Skizze",
        "Lorentzkraft",
      ]);
      expect(zuletztBtns[0].textContent).toContain("Quantenmechanik · 15. 12. 2026");
      expect(zuletztBtns[1].textContent).toContain("10. 12. 2026");
      expect(ziel.querySelector('[data-testid="tutor-start-zuletzt"]')?.textContent).not.toContain("Nie geöffnet");
      expect(invoke).not.toHaveBeenCalledWith("wb_ueberarbeitung", expect.anything());

      // One click opens the board directly.
      await act(async () => zuletztBtns[0].click());
      await act(() => vi.waitFor(() => expect(ziel.querySelector(".brett-el")).not.toBeNull()));
      expect(invoke).toHaveBeenCalledWith("whiteboard_oeffnen", { id: "B-NEU" });
      expect(ziel.querySelector('[data-testid="tutor-start-karte"]')).toBeNull();

      // Returning to start card and clicking "Whiteboard öffnen" jumps directly to the Whiteboard list dialog
      // where "Leeres Whiteboard ohne Cortex erstellen" creates a free whiteboard.
      await act(async () => tutorBrett.setze(null));
      await act(() => vi.waitFor(() => expect(ziel.querySelector('[data-testid="tutor-start-karte"]')).not.toBeNull()));
      const oeffnenBtn = [...ziel.querySelectorAll<HTMLButtonElement>('[data-testid="tutor-start-karte"] button')].find(
        (b) => b.textContent?.trim() === "Whiteboard öffnen",
      )!;
      expect(oeffnenBtn).toBeTruthy();
      await act(async () => oeffnenBtn.click());
      const dlg = ziel.querySelector('dialog.wb-uebersicht, .wb-uebersicht[role="dialog"]')!;
      expect(dlg).not.toBeNull();
      expect(ziel.querySelector('.wb-kopf-menue[role="menu"]')).toBeNull();

      await act(() => vi.waitFor(() => expect(dlg.querySelector(".wb-neu-ohne")).not.toBeNull()));
      const ohneBtn = dlg.querySelector<HTMLButtonElement>(".wb-neu-ohne")!;
      expect(ohneBtn.textContent?.trim()).toBe("Leeres Whiteboard ohne Cortex erstellen");
      await act(async () => ohneBtn.click());
      expect(invoke).toHaveBeenCalledWith("whiteboard_anlegen", { cortex: "" });
      expect(tutorBrett.zustand()).toEqual({ art: "brett", brett: "B-OHNE", titel: "Leeres Whiteboard" });
    } finally {
      vi.mocked(invoke).mockImplementation(vorher);
    }
  });

  it("clears stale lektion when switching to a free board and skips fallback on manual view switch", async () => {
    const { arbeitsort, ARBEITSORT_RUECKFALL_EVENT } = await import("../arbeitsort/arbeitsort");
    const rueckfall = vi.fn();
    window.addEventListener(ARBEITSORT_RUECKFALL_EVENT, rueckfall);
    try {
      arbeitsort.loesche();
      arbeitsort.setzeVault("/v");
      // 1. Switching from lesson wb-1 to free board wb-2 clears lektion.
      arbeitsort.aktualisiere({
        ansicht: "tutor",
        whiteboard: { id: "wb-1", x: 0, y: 0, k: 1 },
        lektion: { id: "wb-1", modus: "lektion", schritt: 2 },
      });
      arbeitsort.sofortSpeichern();
      await act(async () => tutorBrett.setze({ art: "brett", brett: "wb-2", titel: "Freies Board" }));
      arbeitsort.sofortSpeichern();
      expect(arbeitsort.lese()?.whiteboard?.id).toBe("wb-2");
      expect(arbeitsort.lese()?.lektion).toBeNull();

      // 2. Starting on Home and later clicking Tutor with a deleted board does not redirect back to Home.
      arbeitsort.loesche();
      arbeitsort.setzeVault("/v");
      arbeitsort.aktualisiere({
        ansicht: "heute",
        whiteboard: { id: "geloescht", x: 0, y: 0, k: 1 },
      });
      arbeitsort.sofortSpeichern();
      expect(arbeitsort.startAnsicht("heute")).toBe("heute");
      act(() => root.unmount());
      await act(async () => tutorBrett.setze(null));
      root = createRoot(ziel);
      await act(async () => root.render(<TutorSeite />));
      await act(() => vi.waitFor(() => expect(arbeitsort.lese()?.whiteboard).toBeNull()));
      expect(rueckfall).not.toHaveBeenCalled();

      // 3. Restoring a saved lesson applies its step even though oeffneGespeichertesBrett sets tutorBrett synchronously.
      const vorher = vi.mocked(invoke).getMockImplementation()!;
      const kapitelSpy = vi.spyOn(strukturBus, "setzeKapitel");
      vi.mocked(invoke).mockImplementation(async (befehl, args) => {
        if (befehl === "whiteboards_liste") {
          return [{ id: "wb-lek", titel: "Optik", cortex: "Physik", zuletzt: "2026-12-18T12:00:00Z", offen: true }];
        }
        if (befehl === "whiteboard_oeffnen") return { id: "wb-lek", titel: "Optik", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
        if (befehl === "tutor_frei_zustand") return { stand: null, frage: null, live: null, zeile: null, hinweis: false, blatt: null, meldung: null };
        if (befehl === "tutor_lektion_stand") {
          return {
            plan: "P1",
            ablauf: "lektion",
            schritte: [
              { titel: "S1", stand: "erledigt", teile: [] },
              { titel: "S2", stand: "aktuell", teile: [] },
              { titel: "S3", stand: "offen", teile: [] },
            ],
            fertig: false,
            abspiel_bis: 0,
          };
        }
        return vorher(befehl, args);
      });
      try {
        arbeitsort.loesche();
        arbeitsort.setzeVault("/v");
        arbeitsort.aktualisiere({
          ansicht: "tutor",
          whiteboard: { id: "wb-lek", x: 0, y: 0, k: 1 },
          lektion: { id: "wb-lek", modus: "lektion", schritt: 2 },
        });
        arbeitsort.sofortSpeichern();
        act(() => root.unmount());
        root = createRoot(ziel);
        await act(async () => root.render(<TutorSeite />));
        await act(() => vi.waitFor(() => expect(kapitelSpy).toHaveBeenCalledWith(2)));
      } finally {
        kapitelSpy.mockRestore();
        vi.mocked(invoke).mockImplementation(vorher);
      }
    } finally {
      window.removeEventListener(ARBEITSORT_RUECKFALL_EVENT, rueckfall);
      arbeitsort.loesche();
    }
  });

  it("forwards ausblend_stufe from tutor_lektion_stand into StrukturArbeitsflaeche for real Vault sheets (#2123)", async () => {
    const vorher = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation(async (befehl, args) => {
      if (befehl === "tutor_lektion_stand") {
        return {
          plan: "P-FADE-1",
          ablauf: "uebung",
          fertig: false,
          selbst: true,
          ausblend_stufe: "letzter_schritt_fehlt",
          schritte: [{ titel: "Aufgabe 1", stand: "aktuell", teile: [] }],
        };
      }
      if (befehl === "brett_lesen") {
        return {
          id: "B-FADE-1",
          titel: "Übung Fading",
          cortex: "Physik",
          elemente: [{ art: "loesungsblatt", id: "K-1", ziel: "LB-1", aufgabe: "1", wer: "tutor", x: 0, y: 0, b: 40, h: 40 }],
          fremde: [],
          verbindungen: [],
          schritte: [],
          gemeldet: [],
        };
      }
      if (befehl === "loesungsblatt_lesen") {
        return {
          id: "LB-1",
          titel: "Aufgabe 1",
          sprache: "de",
          fassung: 1,
          abschnitte: [
            {
              id: "s1",
              art: "schritt",
              aufgabe: "1",
              titel: "Ansatz",
              zeilen: [
                { id: "z1", art: "formel", formel: "$F = ma$", herkunft: "vorbereitet", schicht: "ansatz" },
                { id: "z2", art: "ergebnis", formel: "$a = F/m$", stufe: "schluss", herkunft: "vorbereitet", schicht: "ergebnis", verdeckt: true },
              ],
            },
          ],
        };
      }
      if (befehl === "brett_verlauf") return [];
      if (befehl === "tutor_frei_stand") return { bereit: true, grund: null, budget: null, laeuft: false, verlauf: [] };
      return vorher(befehl, args);
    });
    try {
      await act(async () =>
        tutorBrett.setze(
          { art: "brett", brett: "B-FADE-1", titel: "Übung Fading" },
          { ablauf: "uebung", cortex: "Physik", theorieZuerst: false },
        ),
      );
      await act(() =>
        vi.waitFor(() =>
          expect(ziel.querySelector('[data-testid="uebung-loesungsblatt-1"] .lb-ausblend-stufe')?.textContent).toBe(
            "Letzter Schritt verdeckt",
          ),
        ),
      );
      expect(ziel.querySelectorAll('[data-testid="uebung-loesungsblatt-1"] button.lb-verdeckt')).toHaveLength(1);
    } finally {
      vi.mocked(invoke).mockImplementation(vorher);
    }
  });

  it("marks tutor workspace restored only after whiteboardsListe() resolves while mounted (#2623)", async () => {
    const { arbeitsort } = await import("../arbeitsort/arbeitsort");
    const vorher = vi.mocked(invoke).getMockImplementation()!;
    let loeseListe!: (v: unknown[]) => void;
    vi.mocked(invoke).mockImplementation((befehl: string, args?: unknown) => {
      if (befehl === "whiteboards_liste") return new Promise((r) => (loeseListe = r));
      return vorher(befehl, args as never);
    });
    try {
      act(() => root.unmount());
      arbeitsort.loesche();
      arbeitsort.setzeVault("/v-restore");
      arbeitsort.aktualisiere({
        ansicht: "tutor",
        whiteboard: { id: "B-RESTORE", x: 0, y: 0, k: 1 },
      });
      arbeitsort.sofortSpeichern();
      expect(arbeitsort.sollWiederherstellen("tutor")).toBe(true);

      root = createRoot(ziel);
      await act(async () => root.render(<TutorSeite />));
      // Unmount while whiteboardsListe() is still pending: must NOT mark tutor as restored yet.
      expect(arbeitsort.sollWiederherstellen("tutor")).toBe(true);
      act(() => root.unmount());
      await act(async () => loeseListe([]));
      expect(arbeitsort.sollWiederherstellen("tutor")).toBe(true);

      // Mount again and let whiteboardsListe() resolve while mounted: now it marks restored.
      root = createRoot(ziel);
      await act(async () => root.render(<TutorSeite />));
      await act(async () => loeseListe([]));
      expect(arbeitsort.sollWiederherstellen("tutor")).toBe(false);
    } finally {
      arbeitsort.loesche();
      vi.mocked(invoke).mockImplementation(vorher);
    }
  });
});
