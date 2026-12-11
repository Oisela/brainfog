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

  it("behält Striche, Pfeile, Notizen und Kachelpositionen beim Moduswechsel über Unmount/Remount (#1693)", async () => {
    const items = [
      { id: "sp-1", titel: "Spalte 1", gruppe: "spalte" as const, x: 40, y: 40, breite: 490, inhalt: <div>1</div> },
      { id: "sp-2", titel: "Spalte 2", gruppe: "spalte" as const, x: 670, y: 40, breite: 490, inhalt: <div>2</div> },
    ];
    const renderWb = async (modus: "mindmap" | "uebung_mindmap" = "mindmap") => {
      await act(async () => {
        root.render(
          <UebersichtsWhiteboard
            titel="Whiteboard Persistenz"
            untertitel="Test"
            modus={modus}
            brettId={null}
            items={items}
            kopfRechts={null}
          />,
        );
      });
    };

    await renderWb("mindmap");
    const flaeche = () => host.querySelector<HTMLDivElement>('[data-testid="wb-unendlich-flaeche"]')!;

    // Draw stroke
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Stift"]')!.click());
    await act(async () => {
      flaeche().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 100, clientY: 100 }));
    });
    await act(async () => {
      flaeche().dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 180, clientY: 150 }));
    });
    await act(async () => {
      flaeche().dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    });

    // Draw arrow
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Verbinden"]')!.click());
    await act(async () => {
      flaeche().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 60, clientY: 60 }));
    });
    await act(async () => {
      flaeche().dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 220, clientY: 180 }));
    });
    await act(async () => {
      flaeche().dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    });

    // Add and edit text note
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Text"]')!.click());
    await act(async () => {
      flaeche().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 140, clientY: 140 }));
    });
    const feld = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Whiteboard-Notiz"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(feld, "Lektion - Testnotiz 4540");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
      feld.dispatchEvent(new Event("change", { bubbles: true }));
    });

    // Simulate "← Zurück in Lektion" (unmounts UebersichtsWhiteboard) + reload from sessionStorage
    await act(async () => {
      root.render(<div>In Lektion zurück</div>);
    });
    strukturBus.neuLaden();

    // Reopen "Übersichts-Whiteboard →"
    await renderWb("mindmap");
    expect(host.querySelectorAll(".sf-wb-spur-stift")).toHaveLength(1);
    expect(host.querySelectorAll(".sf-wb-pfeil")).toHaveLength(1);
    expect(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Whiteboard-Notiz"]')?.value).toBe(
      "Lektion - Testnotiz 4540",
    );

    // Other board mode stays isolated
    await renderWb("uebung_mindmap");
    expect(host.querySelectorAll(".sf-wb-spur-stift")).toHaveLength(0);
    expect(host.querySelectorAll(".sf-wb-notiz")).toHaveLength(0);

    // Closing the structured workspace clears saved drawings cleanly
    strukturBus.schliesse();
    await act(async () => {
      root.render(<div />);
    });
    await renderWb("mindmap");
    expect(host.querySelectorAll(".sf-wb-spur-stift")).toHaveLength(0);
  });

  it("passt Auto-Fit an echte Kachelhöhe (~1600 px) oberhalb der Hinweis-Leiste an und platziert Kantenlabels mittig in die Lücke (#1695)", async () => {
    const items = [
      { id: "wb-spalte-links", titel: "Links", gruppe: "links" as const, x: 40, y: 40, breite: 490, inhalt: <div>L</div> },
      { id: "wb-spalte-mitte", titel: "Mitte", gruppe: "mitte" as const, x: 690, y: 40, breite: 600, inhalt: <div>M</div> },
      { id: "wb-spalte-rechts", titel: "Rechts", gruppe: "rechts" as const, x: 1450, y: 40, breite: 490, inhalt: <div>R</div> },
    ];
    const kanten = [
      { id: "uk-l-m", von: "wb-spalte-links", nach: "wb-spalte-mitte", label: "Theorie → Lösung" },
      { id: "uk-r-m", von: "wb-spalte-rechts", nach: "wb-spalte-mitte", label: "Tafel-Graphen" },
    ];

    const origRect = HTMLElement.prototype.getBoundingClientRect;
    const origOffsetH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.dataset?.testid === "wb-unendlich-flaeche") {
        return { x: 0, y: 0, left: 0, top: 0, right: 980, bottom: 700, width: 980, height: 700, toJSON: () => ({}) } as DOMRect;
      }
      return origRect.call(this);
    });
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      get(this: HTMLElement) {
        if (this.classList?.contains("sf-wb-echt-kachel")) return 1600;
        if (this.classList?.contains("sf-wb-echt-hinweis")) return 36;
        return 0;
      },
    });

    try {
      await act(async () => {
        root.render(
          <UebersichtsWhiteboard
            titel="Übungs-Whiteboard"
            untertitel="Test"
            modus="uebung_mindmap"
            items={items}
            kanten={kanten}
            kopfRechts={null}
          />,
        );
      });
      await act(async () => {
        host.querySelector<HTMLButtonElement>('button[title="Alle Kacheln komplett ins Bild einpassen"]')!.click();
      });

      const welt = host.querySelector<HTMLDivElement>(".sf-wb-welt")!;
      const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)\s*scale\(([-\d.]+)\)/.exec(welt.style.transform);
      expect(m).not.toBeNull();
      const camY = Number(m![2]);
      const zoom = Number(m![3]);
      const topScreen = camY + 40 * zoom;
      const bottomScreen = camY + (40 + 1600) * zoom;
      expect(topScreen).toBeGreaterThanOrEqual(16);
      expect(topScreen).toBeLessThanOrEqual(40);
      expect(bottomScreen).toBeLessThanOrEqual(700 - 36);

      // Edge labels sit cleanly in the 160 px gaps between columns (530..690 and 1290..1450), outside tiles.
      const lblLM = host.querySelector<HTMLElement>('[data-testid="wb-kante-label-uk-l-m"]')!;
      const lblRM = host.querySelector<HTMLElement>('[data-testid="wb-kante-label-uk-r-m"]')!;
      expect(lblLM.textContent).toBe("Theorie → Lösung");
      expect(lblLM.style.left).toBe("610px");
      expect(lblRM.textContent).toBe("Tafel-Graphen");
      expect(lblRM.style.left).toBe("1370px");

      // Edge paths connect facing card borders rather than card centers.
      const pfade = [...host.querySelectorAll<SVGPathElement>(".sf-wb-welt-kante")].map((p) => p.getAttribute("d") ?? "");
      expect(pfade[0]).toMatch(/^M 530 /);
      expect(pfade[0]).toMatch(/L 690 /);
      expect(pfade[1]).toMatch(/^M 1450 /);
      expect(pfade[1]).toMatch(/L 1290 /);
    } finally {
      vi.restoreAllMocks();
      if (origOffsetH) Object.defineProperty(HTMLElement.prototype, "offsetHeight", origOffsetH);
      else delete (HTMLElement.prototype as { offsetHeight?: number }).offsetHeight;
    }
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
