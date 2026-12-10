// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { StrukturArbeitsflaeche } from "./StrukturArbeitsflaeche";
import { strukturBus } from "./strukturBus";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  strukturBus.schliesse();
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  host.remove();
  strukturBus.schliesse();
});

describe("StrukturArbeitsflaeche — Übung mit 2 Spalten (Theorie + Lösungsblatt)", () => {
  it("zeigt Spalte 1 als normale Theorie-Spalte und Spalte 2 als echtes Lösungsblatt mit stufenweisem Aufdecken", async () => {
    await act(async () => {
      root.render(
        <StrukturArbeitsflaeche
          stand={{ modus: "uebung", kapitelIdx: 0, aufgabeIdx: 0, pdfOffen: false, pausiert: null, uebernommen: {} }}
        />,
      );
    });

    expect(host.textContent).toContain("1 · Theorie");
    expect(host.textContent).toContain("2 · Lösungsblatt");
    expect(host.textContent).toContain("1.1 Snellius & Strahlengang");
    expect(host.textContent).toContain("1.2 Brewster-Geometrie");

    // Wechsel auf Spalte 2 · Lösungsblatt (Aufgabe 1a–2 starten verdeckt)
    await act(async () => {
      root.render(
        <StrukturArbeitsflaeche
          stand={{ modus: "uebung", kapitelIdx: 0, aufgabeIdx: 1, pdfOffen: false, pausiert: null, uebernommen: {} }}
        />,
      );
    });

    const blatt1a = host.querySelector('[data-testid="uebung-loesungsblatt-1a"]')!;
    expect(blatt1a).toBeTruthy();
    const verdecktVorher = blatt1a.querySelectorAll(".lb-verdeckt").length;
    expect(verdecktVorher).toBeGreaterThanOrEqual(4);

    // Stufe 1 (Ansatz) aufdecken
    const aufdecken = Array.from(blatt1a.querySelectorAll("button")).find((b) =>
      /Nächste Stufe aufdecken \(Ansatz\)/.test(b.textContent ?? ""),
    )!;
    expect(aufdecken).toBeTruthy();
    await act(async () => {
      aufdecken.click();
    });

    const verdecktNachAnsatz = blatt1a.querySelectorAll(".lb-verdeckt").length;
    expect(verdecktNachAnsatz).toBeLessThan(verdecktVorher);
    expect(blatt1a.textContent).toContain("Nächste Stufe aufdecken (Zwischenschritt)");

    // Zeitdruck deckt den Rest der Aufgabe sofort auf
    const zeitdruck = Array.from(blatt1a.querySelectorAll("button")).find((b) =>
      /^Zeitdruck$/.test(b.textContent?.trim() ?? ""),
    )!;
    await act(async () => {
      zeitdruck.click();
    });
    expect(blatt1a.querySelectorAll(".lb-verdeckt").length).toBe(0);
    expect(blatt1a.textContent).toContain("✓ Aufgedeckt");
  });

  it("merkt sich beim Wechsel Übung → Lektion den Rücksprung-Anker und zeigt das Übungs-Whiteboard vor dem Gehirn", async () => {
    strukturBus.oeffne("uebung", { aufgabeIdx: 2 });
    strukturBus.wechsleMitRuecksprung("lektion", { kapitelIdx: 0 });
    expect(strukturBus.stand().modus).toBe("lektion");
    expect(strukturBus.stand().pausiert?.titel).toContain("Aufg. 1b");

    strukturBus.zurueckZumPausierten();
    expect(strukturBus.stand().modus).toBe("uebung");
    expect(strukturBus.stand().aufgabeIdx).toBe(2);
    expect(strukturBus.stand().pausiert).toBeNull();

    await act(async () => {
      root.render(
        <StrukturArbeitsflaeche
          stand={{ modus: "uebung_mindmap", kapitelIdx: 0, aufgabeIdx: 1, pdfOffen: false, pausiert: null, uebernommen: {} }}
        />,
      );
    });
    expect(host.textContent).toContain("Übungs-Whiteboard · Optik Blatt 9");
    expect(host.querySelector('[data-testid="wb-werkzeuge"]')).toBeTruthy();
    expect(host.querySelector('[data-testid="wb-unendlich-flaeche"]')).toBeTruthy();
    expect(host.querySelector('[data-testid="wb-spalte-links"]')).toBeTruthy();
    expect(host.querySelector('[data-testid="wb-spalte-mitte"]')?.textContent).toContain("Übergang 1a → 1b");
    expect(host.querySelector('[data-testid="wb-spalte-rechts"]')?.textContent).toContain("Merksätze");
    expect(host.textContent).toContain("Fertiges Lösungsblatt (PDF)");

    // Lektions-Whiteboard nutzt ebenfalls das echte unendliche Whiteboard mit denselben Werkzeugen
    await act(async () => {
      root.render(
        <StrukturArbeitsflaeche
          stand={{ modus: "mindmap", kapitelIdx: 0, aufgabeIdx: 0, pdfOffen: false, pausiert: null, uebernommen: {} }}
        />,
      );
    });
    expect(host.textContent).toContain("Whiteboard · Lektion Optik");
    expect(host.querySelector('[data-testid="wb-werkzeuge"]')).toBeTruthy();
    expect(host.querySelector('[data-testid="wb-karte-lek-sp-1"]')).toBeTruthy();
  });
});
