// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tutorBrett } from "../brett/seite";
import { strukturBus } from "./strukturBus";
import { UebersichtsWhiteboard } from "./UebersichtsWhiteboard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  strukturBus.schliesse();
  tutorBrett.setze(null);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  host.remove();
  strukturBus.schliesse();
  tutorBrett.setze(null);
});

describe("UebersichtsWhiteboard — Persistenz via brett_anhaengen (CW-L1)", () => {
  it("schreibt eigene Text-Notiz, Stift-Strich und Pfeil ins Brett-Log wenn brettId gesetzt ist", async () => {
    const anhaengen = vi.fn().mockResolvedValue({
      id: "B-WB",
      titel: "Whiteboard",
      elemente: [],
      fremde: [],
      verbindungen: [],
      schritte: [],
      gemeldet: [],
    });

    await act(async () => {
      root.render(
        <UebersichtsWhiteboard
          titel="Whiteboard Test"
          untertitel="Test"
          modus="mindmap"
          brettId="B-WB"
          api={{ anhaengen }}
          items={[{ id: "k1", titel: "Kachel 1", gruppe: "spalte", x: 40, y: 40, breite: 300, inhalt: <div>Inhalt</div> }]}
          kopfRechts={null}
        />,
      );
    });

    const flaeche = host.querySelector<HTMLDivElement>('[data-testid="wb-unendlich-flaeche"]')!;

    // 1. Text-Notiz ablegen
    const textBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Text"]')!;
    await act(async () => {
      textBtn.click();
    });
    await act(async () => {
      flaeche.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 120, clientY: 140 }));
    });
    expect(anhaengen).toHaveBeenCalledWith(
      "B-WB",
      expect.objectContaining({
        art: "brett_lege",
        wer: "ich",
        element: expect.objectContaining({ art: "text", text: "Eigene Notiz …" }),
      }),
    );

    // 2. Stift-Strich zeichnen
    const stiftBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Stift"]')!;
    await act(async () => {
      stiftBtn.click();
    });
    await act(async () => {
      flaeche.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 100, clientY: 100 }));
    });
    await act(async () => {
      flaeche.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 160, clientY: 150 }));
    });
    await act(async () => {
      flaeche.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    });
    expect(
      anhaengen.mock.calls.some(
        ([id, ev]) => id === "B-WB" && ev.art === "brett_lege" && ev.element?.art === "strich",
      ),
    ).toBe(true);

    // 3. Pfeil ziehen
    const pfeilBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Verbinden"]')!;
    await act(async () => {
      pfeilBtn.click();
    });
    await act(async () => {
      flaeche.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 50, clientY: 50 }));
    });
    await act(async () => {
      flaeche.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 200, clientY: 180 }));
    });
    await act(async () => {
      flaeche.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    });
    expect(
      anhaengen.mock.calls.some(
        ([id, ev]) => id === "B-WB" && ev.art === "brett_lege" && ev.element?.art === "pfeil",
      ),
    ).toBe(true);
  });

  it("arbeitet ohne brettId sauber als Best-Effort-Fallback ohne Backend-Aufrufe", async () => {
    const anhaengen = vi.fn();
    await act(async () => {
      root.render(
        <UebersichtsWhiteboard
          titel="Whiteboard ohne Brett"
          untertitel="Fallback"
          modus="mindmap"
          brettId={null}
          api={{ anhaengen }}
          items={[]}
          kopfRechts={null}
        />,
      );
    });
    const flaeche = host.querySelector<HTMLDivElement>('[data-testid="wb-unendlich-flaeche"]')!;
    const textBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Text"]')!;
    await act(async () => {
      textBtn.click();
    });
    await act(async () => {
      flaeche.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 80, clientY: 90 }));
    });
    expect(anhaengen).not.toHaveBeenCalled();
  });

  it("fängt werfendes setPointerCapture beim Schieben, Zeichnen und Verbinden ab (#1675)", async () => {
    const anhaengen = vi.fn().mockResolvedValue({
      id: "B-WB",
      titel: "Whiteboard",
      elemente: [],
      fremde: [],
      verbindungen: [],
      schritte: [],
      gemeldet: [],
    });

    await act(async () => {
      root.render(
        <UebersichtsWhiteboard
          titel="Whiteboard Capture Test"
          untertitel="Test"
          modus="mindmap"
          brettId="B-WB"
          api={{ anhaengen }}
          items={[]}
          kopfRechts={null}
        />,
      );
    });

    const flaeche = host.querySelector<HTMLDivElement>('[data-testid="wb-unendlich-flaeche"]')!;
    const zeigerFehler = vi.fn(() => {
      throw new DOMException("No active pointer with the given id", "NotFoundError");
    });
    flaeche.setPointerCapture = zeigerFehler;

    // 1. Panning continues even when setPointerCapture throws.
    await act(async () => {
      flaeche.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: 50, clientY: 50 }));
    });
    await act(async () => {
      flaeche.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: 90, clientY: 80 }));
    });
    await act(async () => {
      flaeche.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1 }));
    });
    expect(flaeche.style.backgroundPosition).toBe("72px 58px");

    // 2. Pen draws despite throwing setPointerCapture.
    const stiftBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Stift"]')!;
    await act(async () => {
      stiftBtn.click();
    });
    await act(async () => {
      flaeche.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 2, clientX: 100, clientY: 100 }));
    });
    await act(async () => {
      flaeche.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 2, clientX: 160, clientY: 150 }));
    });
    await act(async () => {
      flaeche.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 2 }));
    });

    // 3. Connect arrow draws despite throwing setPointerCapture.
    const pfeilBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Verbinden"]')!;
    await act(async () => {
      pfeilBtn.click();
    });
    await act(async () => {
      flaeche.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 3, clientX: 50, clientY: 50 }));
    });
    await act(async () => {
      flaeche.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 3, clientX: 200, clientY: 180 }));
    });
    await act(async () => {
      flaeche.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 3 }));
    });

    expect(zeigerFehler).toHaveBeenCalledTimes(3);
    expect(anhaengen).toHaveBeenCalledWith(
      "B-WB",
      expect.objectContaining({ art: "brett_lege", element: expect.objectContaining({ art: "strich" }) }),
    );
    expect(anhaengen).toHaveBeenCalledWith(
      "B-WB",
      expect.objectContaining({ art: "brett_lege", element: expect.objectContaining({ art: "pfeil" }) }),
    );
  });
});

describe("strukturBus — Rücksprung-Anker & Persistenz (CW-L1)", () => {
  it("persistiert pausierten Anker in sessionStorage und stellt Brett + Stand bei Rücksprung wieder her", () => {
    tutorBrett.setze({ art: "brett", brett: "B-UEB-7", titel: "Blatt 7" });
    strukturBus.oeffne("uebung", { aufgabeIdx: 2 });
    strukturBus.setzeKontext({ brettId: "B-UEB-7", titel: "Blatt 7", aufgabeKurz: "2b" });
    strukturBus.wechsleMitRuecksprung("lektion", { kapitelIdx: 1 });

    // Anderes Brett während eingeschobener Lektion aktiv
    tutorBrett.setze({ art: "brett", brett: "B-LEK-1", titel: "Theorie" });

    // Simuliert Reload aus sessionStorage
    strukturBus.neuLaden();
    expect(strukturBus.stand().modus).toBe("lektion");
    expect(strukturBus.stand().pausiert?.brettId).toBe("B-UEB-7");

    strukturBus.zurueckZumPausierten();
    expect(strukturBus.stand().modus).toBe("uebung");
    expect(strukturBus.stand().aufgabeIdx).toBe(2);
    expect(strukturBus.stand().pausiert).toBeNull();
    expect(tutorBrett.zustand()?.brett).toBe("B-UEB-7");
  });
});
