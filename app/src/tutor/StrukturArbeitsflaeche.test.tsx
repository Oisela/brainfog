// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import * as ausschnittKarte from "../brett/AusschnittKarte";
import { chat } from "../brett/chat";
import { zeichnungVon } from "../brett/karten";
import { abspiel, lektionFenster, plan as brettPlan } from "../brett/lektion";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import { Bruecke } from "../applet/bruecke";
import { tutorBrett } from "../brett/seite";
import { pdfLeiste } from "../brett/pdf-leiste";
import { UebungLesen } from "../brett/uebung.platz";
import { abschlussBus } from "../gehirn/abschlussBus";
import { beiBuehnePdfSeite } from "../buehne/lokal";
import { Statusleiste } from "../layout/Statusleiste";
import { NavigationKontext, type Navigation } from "../layout/navigation";
import { BlattInhalt, type Loesungsblatt } from "../brett/kacheln/Loesungsblatt";
import { seitenAlsJpeg } from "../brett/kacheln/loesungsblatt-pdf";
import { hoereTutorOeffnen, setzeTutorAnfragenZurueck } from "./anfrage";
import { freiSteuerung } from "./frei/steuerung";
import { HansKachelBuehne } from "./frei/HansKachelBuehne";
import { hansKachelBus } from "./frei/hansKachelBus";
import { StrukturArbeitsflaeche } from "./StrukturArbeitsflaeche";
import { oeffneStrukturFuerPlan, strukturBus, strukturKontextText } from "./strukturBus";

const eventLauscher = new Map<string, Set<(ev: { payload: unknown }) => void>>();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  Channel: class {
    onmessage: ((m: unknown) => void) | null = null;
  },
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, fn: (ev: { payload: unknown }) => void) => {
    let set = eventLauscher.get(name);
    if (!set) eventLauscher.set(name, (set = new Set()));
    set.add(fn);
    return () => {
      set?.delete(fn);
    };
  }),
}));

vi.mock("../brett/kacheln/loesungsblatt-pdf", () => ({
  seitenAlsJpeg: vi.fn(async () => ["SEITE1"]),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    strukturBus.schliesse();
    hansKachelBus.zuruecksetzen();
    tutorBrett.setze(null);
    brettPlan.leere();
    chat.setze({ weiter: null, satz: null });
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockResolvedValue(null);
    vi.mocked(seitenAlsJpeg).mockClear();
    vi.mocked(listen).mockClear();
    eventLauscher.clear();
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    strukturBus.schliesse();
    hansKachelBus.zuruecksetzen();
    tutorBrett.setze(null);
    brettPlan.leere();
    chat.setze({ weiter: null, satz: null });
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

  it("zeigt Backward-Fading-Stufe und Backend-`verdeckt`-Stand auf echten Vault-Blättern ohne lokale Umrechnung (#2123)", async () => {
    const vaultBlatt: Loesungsblatt = {
      id: "LB-FADE-1",
      titel: "Aufgabe 1a · Maxwell",
      sprache: "de",
      fassung: 1,
      abschnitte: [
        {
          id: "s1",
          art: "schritt",
          aufgabe: "1",
          teil: "a",
          titel: "Rechnung",
          zeilen: [
            { id: "z1", art: "formel", formel: "$a = 1$", herkunft: "vorbereitet", schicht: "ansatz" },
            { id: "z2", art: "ergebnis", formel: "$b = 2$", stufe: "schluss", herkunft: "vorbereitet", schicht: "ergebnis", verdeckt: true },
          ],
        },
      ],
    };
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === "tutor_lektion_stand") {
        return {
          plan: "P-FADE",
          ablauf: "uebung",
          fertig: false,
          selbst: true,
          ausblend_stufe: "letzter_schritt_fehlt",
          schritte: [{ titel: "Aufgabe 1", stand: "aktuell", teile: [{ titel: "a)", stand: "aktuell", teile: [] }] }],
        };
      }
      if (cmd === "brett_lesen") {
        return {
          id: "B-FADE",
          titel: "Übung Fading",
          cortex: "Physik",
          elemente: [{ art: "loesungsblatt", id: "K-LB-F", ziel: "LB-FADE-1", aufgabe: "1", wer: "tutor", x: 0, y: 0, b: 40, h: 40 }],
          fremde: [],
          verbindungen: [],
          schritte: [],
          gemeldet: [],
        };
      }
      if (cmd === "loesungsblatt_lesen") return vaultBlatt;
      if (cmd === "loesungsblatt_aufdecken") {
        return {
          ...vaultBlatt,
          abschnitte: vaultBlatt.abschnitte.map((a) => ({
            ...a,
            zeilen: a.zeilen.map((z) => ({ ...z, verdeckt: false })),
          })),
        };
      }
      return null;
    });

    tutorBrett.setze({ art: "brett", brett: "B-FADE", titel: "Übung Fading" });
    await act(async () => {
      root.render(
        <StrukturArbeitsflaeche
          stand={{ modus: "uebung", kapitelIdx: 0, aufgabeIdx: 1, pdfOffen: false, pausiert: null, uebernommen: {} }}
          ausblendStufe="letzter_schritt_fehlt"
        />,
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const karte = host.querySelector('[data-testid="uebung-loesungsblatt-1"]')!;
    expect(karte.querySelector(".lb-ausblend-stufe")?.textContent).toBe("Letzter Schritt verdeckt");
    const balken = [...karte.querySelectorAll<HTMLButtonElement>("button.lb-verdeckt")];
    expect(balken).toHaveLength(1);

    await act(async () => balken[0].click());
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("loesungsblatt_aufdecken", { id: "LB-FADE-1", aufgabe: "1" });
    expect(karte.querySelectorAll("button.lb-verdeckt")).toHaveLength(0);

    // Vollständiges Beispiel zeigt kein irreführendes „✓ Aufgedeckt“.
    await act(async () => {
      root.render(
        <StrukturArbeitsflaeche
          stand={{ modus: "uebung", kapitelIdx: 0, aufgabeIdx: 1, pdfOffen: false, pausiert: null, uebernommen: {} }}
          ausblendStufe="voll_beispiel"
        />,
      );
    });
    const voll = host.querySelector('[data-testid="uebung-loesungsblatt-1"]')!;
    expect(voll.querySelector(".lb-ausblend-stufe")?.textContent).toBe("Vollständiges Beispiel");
    expect(voll.textContent).not.toContain("✓ Aufgedeckt");
  });

  it("lässt Demo-/Platzhalter-Blätter ohne Vault-Lösungsblatt unberührt von `ausblendStufe` (#2123)", async () => {
    await act(async () => {
      root.render(
        <StrukturArbeitsflaeche
          stand={{ modus: "uebung", kapitelIdx: 0, aufgabeIdx: 1, pdfOffen: false, pausiert: null, uebernommen: {} }}
          ausblendStufe="letzte_zwei_fehlen"
        />,
      );
    });
    const blatt1a = host.querySelector('[data-testid="uebung-loesungsblatt-1a"]')!;
    expect(blatt1a.querySelector(".lb-ausblend-stufe")).toBeNull();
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

  it("bindet echte Vault-Lektionsdaten aus tutor_lektion_stand statt statischem Beispiel ein (CW-L1)", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "tutor_lektion_stand") {
        return {
          plan: "P-LIVE",
          ablauf: "lektion",
          fertig: false,
          selbst: false,
          schritte: [
            {
              titel: "Gauss-Satz Grundlagen",
              stand: "aktuell",
              teile: [{ titel: "Flussintegral verstehen", stand: "aktuell", teile: [] }],
            },
            { titel: "Anwendung Kugel", stand: "kommend", teile: [] },
          ],
        };
      }
      if (cmd === "brett_lesen") {
        return { id: "B-EDYN", titel: "Elektrodynamik", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
      }
      return null;
    });

    tutorBrett.setze({ art: "brett", brett: "B-EDYN", titel: "Elektrodynamik" });
    strukturBus.oeffne("lektion", { kapitelIdx: 0 });

    await act(async () => {
      root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(host.textContent).toContain("Lektion · Elektrodynamik");
    expect(host.textContent).toContain("Spalte 1: Gauss-Satz Grundlagen");
    expect(host.textContent).toContain("1.1 Flussintegral verstehen");
    expect(strukturKontextText(strukturBus.stand())).toBe("Lektion · Elektrodynamik · Spalte 1/2");
  });

  it("bindet echtes Vault-Loesungsblatt, PDF-Export und tutor_uebung_* Befehle ein (CW-L1)", async () => {
    const vaultBlatt: Loesungsblatt = {
      id: "LB-VAULT-1",
      titel: "Aufgabe 3a · Kondensator-Kapazität",
      sprache: "de",
      fassung: 1,
      abschnitte: [
        {
          id: "g1",
          art: "gegeben",
          zeilen: [{ id: "z1", art: "satz", text: "Plattenfläche $A$ und Abstand $d$.", herkunft: "blatt" }],
        },
        {
          id: "s1",
          art: "schritt",
          titel: "1. Ansatz",
          zeilen: [{ id: "z2", art: "formel", formel: "$C = \\varepsilon_0 \\frac{A}{d}$", herkunft: "angesagt", schicht: "ansatz", verdeckt: true }],
        },
      ],
    };

    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "tutor_lektion_stand") {
        return {
          plan: "P-UEB",
          ablauf: "uebung",
          fertig: false,
          selbst: true,
          schritte: [{ titel: "Aufgabe 3a", stand: "aktuell", teile: [] }],
          theorie: [{ titel: "Plattenkondensator-Feld", stand: "besucht", teile: [] }],
        };
      }
      if (cmd === "brett_lesen") {
        return {
          id: "B-UEB",
          titel: "Übung Blatt 4",
          elemente: [{ art: "loesungsblatt", id: "K-LB1", ziel: "LB-VAULT-1", aufgabe: "3a", wer: "tutor", x: 0, y: 0, b: 40, h: 40 }],
          fremde: [],
          verbindungen: [],
          schritte: [],
          gemeldet: [],
        };
      }
      if (cmd === "loesungsblatt_lesen") return vaultBlatt;
      if (cmd === "loesungsblatt_aufdecken") {
        return {
          ...vaultBlatt,
          abschnitte: vaultBlatt.abschnitte.map((a) => ({
            ...a,
            zeilen: a.zeilen.map((z) => ({ ...z, verdeckt: false })),
          })),
        };
      }
      if (cmd === "loesungsblatt_pdf_speichern") return "Elektrodynamik/Aufgabe 3a Lösung.pdf";
      if (cmd === "tutor_frei_stand") return { bereit: true, grund: null, budget: null, laeuft: false, verlauf: [] };
      if (cmd === "tutor_uebung_hilfe_waehlen") {
        return { text: "Schau dir zuerst die Geometrie an.", karten: [], vorhaben: [], warnungen: [], abgelehnt: false, meldung: null };
      }
      return null;
    });

    await freiSteuerung.lade();
    tutorBrett.setze({ art: "brett", brett: "B-UEB", titel: "Übung Blatt 4" });
    await act(async () => {
      root.render(
        <StrukturArbeitsflaeche
          stand={{ modus: "uebung", kapitelIdx: 0, aufgabeIdx: 1, pdfOffen: false, pausiert: null, uebernommen: {} }}
        />,
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const karte = host.querySelector('[data-testid="uebung-loesungsblatt-3a"]')!;
    expect(karte).toBeTruthy();
    expect(karte.textContent).toContain("Aufgabe 3a · Kondensator-Kapazität");

    // PDF-Export ruft echtes loesungsblatt_pdf_speichern auf und markiert erst nach Erfolg
    const pdfBtn = Array.from(karte.querySelectorAll("button")).find((b) => /PDF/.test(b.textContent ?? ""))!;
    expect(pdfBtn.textContent?.trim()).toBe("↓ PDF");
    await act(async () => {
      pdfBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("loesungsblatt_pdf_speichern", {
      id: "LB-VAULT-1",
      seiten: ["SEITE1"],
      blatt: null,
    });
    expect(pdfBtn.textContent?.trim()).toBe("✓ PDF");

    // Hilfe läuft über uebungFrage -> tutor_uebung_hilfe_waehlen
    const hilfeBtn = Array.from(karte.querySelectorAll("button")).find((b) => /^Hilfe/.test(b.textContent?.trim() ?? ""))!;
    await act(async () => {
      hilfeBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(vi.mocked(invoke).mock.calls.some(([cmd]) => cmd === "tutor_uebung_hilfe_waehlen")).toBe(true);

    // Aufdecken ruft loesungsblatt_aufdecken auf
    const aufdeckenBtn = Array.from(karte.querySelectorAll("button")).find((b) =>
      /Nächste Stufe aufdecken/.test(b.textContent ?? ""),
    )!;
    await act(async () => {
      aufdeckenBtn.click();
    });
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("loesungsblatt_aufdecken", { id: "LB-VAULT-1", aufgabe: "3a" });
  });

  it("markiert Vault-PDF-Export bei Fehler nicht als exportiert (CW-L1)", async () => {
    const vaultBlatt: Loesungsblatt = {
      id: "LB-VAULT-ERR",
      titel: "Aufgabe 4 · Fehlerfall",
      sprache: "de",
      fassung: 1,
      abschnitte: [{ id: "g1", art: "gegeben", zeilen: [{ id: "z1", art: "satz", text: "Test.", herkunft: "blatt" }] }],
    };

    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "brett_lesen") {
        return {
          id: "B-ERR",
          titel: "Übung Fehler",
          elemente: [{ art: "loesungsblatt", id: "K-ERR", ziel: "LB-VAULT-ERR", aufgabe: "4", wer: "tutor", x: 0, y: 0, b: 40, h: 40 }],
          fremde: [],
          verbindungen: [],
          schritte: [],
          gemeldet: [],
        };
      }
      if (cmd === "loesungsblatt_lesen") return vaultBlatt;
      if (cmd === "loesungsblatt_pdf_speichern") throw new Error("Speichern fehlgeschlagen");
      return null;
    });

    tutorBrett.setze({ art: "brett", brett: "B-ERR", titel: "Übung Fehler" });
    await act(async () => {
      root.render(
        <StrukturArbeitsflaeche
          stand={{ modus: "uebung", kapitelIdx: 0, aufgabeIdx: 1, pdfOffen: false, pausiert: null, uebernommen: {} }}
        />,
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const karte = host.querySelector('[data-testid="uebung-loesungsblatt-4"]')!;
    const pdfBtn = Array.from(karte.querySelectorAll("button")).find((b) => /PDF/.test(b.textContent ?? ""))!;
    await act(async () => {
      pdfBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("loesungsblatt_pdf_speichern", {
      id: "LB-VAULT-ERR",
      seiten: ["SEITE1"],
      blatt: null,
    });
    expect(pdfBtn.textContent?.trim()).toBe("↓ PDF");
  });

  it("schneidet die erste Textzeile des PDF-Ausschnitts für Aufgabe 1a in blatt-optik.pdf oben nicht ab", async () => {
    const spy = vi.spyOn(ausschnittKarte, "usePdfAusschnitt");
    try {
      await act(async () => {
        root.render(
          <StrukturArbeitsflaeche
            stand={{ modus: "uebung", kapitelIdx: 0, aufgabeIdx: 1, pdfOffen: false, pausiert: null, uebernommen: {} }}
          />,
        );
      });
      const aufruf1a = spy.mock.calls.find(([quelle, seite]) => quelle === "blatt-optik.pdf" && seite === 1);
      expect(aufruf1a).toBeTruthy();
      const bereich = aufruf1a![2];
      // In blatt-optik.pdf (A4, 842 pt): title ends at y_top≈0.078, line 1a starts at y_top≈0.099,
      // second line ("Unter welchem Winkel...") ends at y_top≈0.148, line 1b starts at y_top≈0.170.
      expect(bereich.y).toBeGreaterThan(0.078);
      expect(bereich.y).toBeLessThanOrEqual(0.095);
      expect(bereich.y + bereich.h).toBeGreaterThanOrEqual(0.155);
      expect(bereich.y + bereich.h).toBeLessThanOrEqual(0.168);
    } finally {
      spy.mockRestore();
    }
  });

  it("lädt cortex-werkstatt.css am Tutor- und Kachel-Einstieg für Direktstart ohne CortexWerkstatt (AT1667)", () => {
    const kachelVorschau = readFileSync(resolve(__dirname, "../gehirn/werkstatt/EchteKachelVorschau.tsx"), "utf8");
    const arbeitsflaeche = readFileSync(resolve(__dirname, "./StrukturArbeitsflaeche.tsx"), "utf8");
    const werkstattCss = readFileSync(resolve(__dirname, "../gehirn/werkstatt/cortex-werkstatt.css"), "utf8");

    expect(kachelVorschau).toMatch(/import\s+["']\.\/cortex-werkstatt\.css["']/);
    expect(arbeitsflaeche).toMatch(/import\s+["']\.\.\/gehirn\/werkstatt\/cortex-werkstatt\.css["']/);

    const cwPos = arbeitsflaeche.search(/import\s+["']\.\.\/gehirn\/werkstatt\/cortex-werkstatt\.css["']/);
    const sfPos = arbeitsflaeche.search(/import\s+["']\.\/struktur-flaeche\.css["']/);
    expect(cwPos).toBeGreaterThanOrEqual(0);
    expect(sfPos).toBeGreaterThan(cwPos);

    expect(werkstattCss).toMatch(/\.brett-el\.brett-rechnung\.cw-rechnung-wrap\s*\{[^}]*position:\s*relative/);
  });

  it("hält verstecktes PDF-<canvas hidden> im Lösungsblatt komplett auf display: none (#1694)", () => {
    const strukturCss = readFileSync(resolve(__dirname, "./struktur-flaeche.css"), "utf8");
    const loesungsblattCss = readFileSync(resolve(__dirname, "../brett/kacheln/loesungsblatt.css"), "utf8");
    const style = document.createElement("style");
    style.textContent = `[hidden] { display: none; } ${loesungsblattCss} ${strukturCss}`;
    document.head.appendChild(style);
    try {
      const box = document.createElement("div");
      box.className = "lb-angabe-bild sf-lb-ausschnitt";
      const hiddenCanvas = document.createElement("canvas");
      hiddenCanvas.hidden = true;
      const visibleCanvas = document.createElement("canvas");
      box.append(hiddenCanvas, visibleCanvas);
      host.appendChild(box);

      expect(getComputedStyle(hiddenCanvas).display).toBe("none");
      expect(getComputedStyle(visibleCanvas).display).toBe("block");
    } finally {
      style.remove();
    }
  });

  it("zentriert den Original-PDF-Ausschnitt horizontal im Container (#2252)", () => {
    const strukturCss = readFileSync(resolve(__dirname, "./struktur-flaeche.css"), "utf8");
    const loesungsblattCss = readFileSync(resolve(__dirname, "../brett/kacheln/loesungsblatt.css"), "utf8");
    const style = document.createElement("style");
    style.textContent = `${loesungsblattCss} ${strukturCss}`;
    document.head.appendChild(style);
    try {
      const box = document.createElement("div");
      box.className = "lb-angabe-bild sf-lb-ausschnitt";
      const canvas = document.createElement("canvas");
      box.append(canvas);

      const brettBox = document.createElement("div");
      brettBox.className = "lb-angabe-bild";
      const brettCanvas = document.createElement("canvas");
      brettBox.append(brettCanvas);

      host.append(box, brettBox);

      expect(getComputedStyle(box).alignItems).toBe("center");
      expect(getComputedStyle(canvas).marginLeft).toBe("auto");
      expect(getComputedStyle(canvas).marginRight).toBe("auto");
      expect(getComputedStyle(brettCanvas).marginLeft).toBe("auto");
      expect(getComputedStyle(brettCanvas).marginRight).toBe("auto");
    } finally {
      style.remove();
    }
  });

  it("spoilert das Ergebnis von Aufgabe 1a nicht in der sichtbaren Schritt-3-Überschrift (#1695)", async () => {
    await act(async () => {
      root.render(
        <StrukturArbeitsflaeche
          stand={{ modus: "uebung", kapitelIdx: 0, aufgabeIdx: 1, pdfOffen: false, pausiert: null, uebernommen: {} }}
        />,
      );
    });
    const karte = host.querySelector('[data-testid="uebung-loesungsblatt-1a"]')!;
    const ueberschriften = [...karte.querySelectorAll(".lb-ueberschrift")].map((el) => el.textContent ?? "");
    expect(ueberschriften.some((t) => t === "3. Ergebnis")).toBe(true);
    expect(ueberschriften.join(" ")).not.toMatch(/56[,.][37]|33[,.][37]|Probe:/);
    expect(karte.textContent).toContain("1,50");
    expect(karte.textContent).not.toContain("1,52");
  });

  it("übernimmt Sinus-Kachel samt Reglerwert und MC-Kachel originalgetreu und zeigt sie auf dem Übersichts-Whiteboard (#1705)", async () => {
    strukturBus.oeffne("lektion", { kapitelIdx: 0 });
    hansKachelBus.oeffne(0, { kontext: "tutor" });

    const renderBeides = () =>
      act(async () => {
        root.render(
          <>
            <StrukturArbeitsflaeche stand={strukturBus.stand()} />
            <HansKachelBuehne stand={hansKachelBus.standFuer("tutor")} kontext="tutor" />
          </>,
        );
      });

    await renderBeides();

    // 1. Kachel 1/5 (Sinus): Amplitude auf 2.2 stellen -> ↓ In Lektion
    const buehne = () => host.querySelector<HTMLElement>('[data-testid="hans-kachel-buehne"]')!;
    const ampRegler = buehne().querySelectorAll<HTMLInputElement>('input[type="range"]')[0];
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(ampRegler, "2.2");
      ampRegler.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const inLektionBtn = () =>
      [...buehne().querySelectorAll<HTMLButtonElement>("button")].find((b) => /In Lektion/.test(b.textContent ?? ""))!;
    await act(async () => {
      inLektionBtn().click();
    });

    // 2. Kachel 5/5 (MC) -> ↓ In Lektion
    await act(async () => {
      hansKachelBus.waehle(4, "tutor");
    });
    await renderBeides();
    await act(async () => {
      inLektionBtn().click();
    });
    await renderBeides();

    const karten = [...host.querySelectorAll<HTMLElement>(".sf-karte-uebernommen")];
    expect(karten).toHaveLength(2);

    // Sinus-Kachel bleibt Sinus (keine gedämpfte Schwingung) und behält A = 2.2
    expect(karten[0].textContent).toContain("Brechung & Verlauf interaktiv");
    expect(karten[0].textContent).toContain("2.2");
    expect(karten[0].textContent).not.toContain("e^{-0,22");
    expect(karten[0].querySelectorAll<HTMLInputElement>('input[type="range"]')[0].value).toBe("2.2");

    // MC-Kachel zeigt echte MC-Frage statt Brewster-Geometrie
    expect(karten[1].textContent).toContain("Nachfrage · Warum fällt R_p auf 0 %?");
    expect(karten[1].querySelector('[data-testid="hans-kachel-mc"]')).not.toBeNull();
    expect(karten[1].textContent).toContain("Warum verschwindet beim Brewster-Winkel nur der p-polarisierte Anteil?");
    expect(karten[1].textContent).not.toContain("56.3");

    // 3. Übersichts-Whiteboard zählt übernommene Kacheln mit und listet sie als Chips
    const wbBtn = [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      /Übersichts-Whiteboard/.test(b.textContent ?? ""),
    )!;
    await act(async () => {
      wbBtn.click();
    });
    await renderBeides();

    const spalte1 = host.querySelector<HTMLElement>('[data-testid="wb-karte-lek-sp-1"]')!;
    expect(spalte1).not.toBeNull();
    expect(spalte1.textContent).toContain("6 echte Kacheln · Spalte 1 / 5");
    expect(spalte1.textContent).toContain("(6 Kacheln)");
    expect(spalte1.textContent).toContain("Brechung & Verlauf interaktiv");
    expect(spalte1.textContent).toContain("Nachfrage · Warum fällt R_p auf 0 %?");
  });

  it("zeigt in Brewster-Winkel Kachel 1.1 eine Grenzflächen-Visualisierung Luft → Glas statt Sammellinse (#1707)", async () => {
    for (const stand of [
      { modus: "lektion" as const, kapitelIdx: 0, aufgabeIdx: 0, pdfOffen: false, pausiert: null, uebernommen: {} },
      { modus: "uebung" as const, kapitelIdx: 0, aufgabeIdx: 0, pdfOffen: false, pausiert: null, uebernommen: {} },
      { modus: "mindmap" as const, kapitelIdx: 0, aufgabeIdx: 0, pdfOffen: false, pausiert: null, uebernommen: {} },
    ]) {
      await act(async () => {
        root.render(<StrukturArbeitsflaeche stand={stand} />);
      });
      const erste = host.querySelector<HTMLElement>(
        stand.modus === "lektion"
          ? "#sf-kachel-k1-1"
          : stand.modus === "uebung"
            ? "#sf-ueb-ut-1"
            : '[data-testid="wb-karte-lek-sp-1"]',
      )!;
      expect(erste).not.toBeNull();
      expect(erste.querySelector('[data-testid="kachel-grenzflaeche-snellius"]')).not.toBeNull();
      expect(erste.textContent).toContain("Luft");
      expect(erste.textContent).toContain("Glas");
      expect(erste.textContent).not.toContain("Sammellinse");
      expect(erste.textContent).not.toContain("Brennpunkt");

      const winkelRegler = erste.querySelector<HTMLInputElement>('input[type="range"]')!;
      expect(winkelRegler.value).toBe("40");
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(winkelRegler, "50");
        winkelRegler.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(erste.textContent).toContain("θ₁ = 50°");
    }
  });

  it("behält nachträgliche MC-Antwort und Reglerwerte in übernommenen Kacheln nach Spaltenwechsel, Whiteboard und Reload (#1733)", async () => {
    strukturBus.oeffne("lektion", { kapitelIdx: 0 });
    hansKachelBus.oeffne(0, { kontext: "tutor" });

    const renderBeides = () =>
      act(async () => {
        root.render(
          <>
            <StrukturArbeitsflaeche stand={strukturBus.stand()} />
            <HansKachelBuehne stand={hansKachelBus.standFuer("tutor")} kontext="tutor" />
          </>,
        );
      });

    await renderBeides();

    const buehne = () => host.querySelector<HTMLElement>('[data-testid="hans-kachel-buehne"]')!;
    const inLektionBtn = () =>
      [...buehne().querySelectorAll<HTMLButtonElement>("button")].find((b) => /In Lektion/.test(b.textContent ?? ""))!;

    // Sinus-Kachel (Amplitude 2.2) übernehmen
    const ampVor = buehne().querySelectorAll<HTMLInputElement>('input[type="range"]')[0];
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(ampVor, "2.2");
      ampVor.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      inLektionBtn().click();
    });

    // MC-Kachel wechseln -> in der temporären Tafel steht weiterhin "Temporär · Tafel-Kachel" -> übernehmen
    await act(async () => {
      hansKachelBus.waehle(4, "tutor");
    });
    await renderBeides();
    expect(buehne().textContent).toContain("Temporär · Tafel-Kachel");
    await act(async () => {
      inLektionBtn().click();
    });
    await renderBeides();

    const karten = () => [...host.querySelectorAll<HTMLElement>(".sf-karte-uebernommen")];
    expect(karten()).toHaveLength(2);
    // Doppelter Hinweis "Temporär · Tafel-Kachel" ist in der übernommenen Kachel ausgeblendet
    expect(karten()[1].textContent).toContain("Von temporärer Tafel übernommen");
    expect(karten()[1].textContent).not.toContain("Temporär · Tafel-Kachel");

    // Nachträglich in der übernommenen Sinus-Kachel Amplitude 2.2 -> 1.6 ändern (max=2.4)
    const ampUebernommen = karten()[0].querySelectorAll<HTMLInputElement>('input[type="range"]')[0];
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(ampUebernommen, "1.6");
      ampUebernommen.dispatchEvent(new Event("input", { bubbles: true }));
    });

    // Nachträglich in der übernommenen MC-Kachel Antwort B wählen
    const optB = [...karten()[1].querySelectorAll<HTMLButtonElement>(".hans-kachel-mc-opt")][1];
    await act(async () => {
      optB.click();
    });
    expect(strukturBus.stand().uebernommen[0]?.[0]?.tafel?.regler?.[0]).toBe(1.6);
    expect(strukturBus.stand().uebernommen[0]?.[1]?.tafel?.mcWahl).toBe("b");

    // 1. Spaltenwechsel: Spalte 2 -> zurück nach Spalte 1
    await act(async () => {
      strukturBus.setzeKapitel(1);
    });
    await renderBeides();
    expect(karten()).toHaveLength(0);

    await act(async () => {
      strukturBus.setzeKapitel(0);
    });
    await renderBeides();
    expect(karten()[0].querySelectorAll<HTMLInputElement>('input[type="range"]')[0].value).toBe("1.6");
    expect(karten()[0].textContent).toContain("1.6");
    expect(karten()[1].querySelectorAll<HTMLButtonElement>(".hans-kachel-mc-opt")[1].className).toContain("aktiv richtig");

    // 2. Übersichts-Whiteboard -> zurück in Lektion
    await act(async () => {
      strukturBus.oeffne("mindmap", { kapitelIdx: 0 });
    });
    await renderBeides();
    await act(async () => {
      strukturBus.oeffne("lektion", { kapitelIdx: 0 });
    });
    await renderBeides();
    expect(karten()[0].querySelectorAll<HTMLInputElement>('input[type="range"]')[0].value).toBe("1.6");
    expect(karten()[1].querySelectorAll<HTMLButtonElement>(".hans-kachel-mc-opt")[1].className).toContain("aktiv richtig");

    // 3. Reload (aus sessionStorage)
    await act(async () => {
      strukturBus.neuLaden();
    });
    await renderBeides();
    expect(karten()[0].querySelectorAll<HTMLInputElement>('input[type="range"]')[0].value).toBe("1.6");
    expect(karten()[1].querySelectorAll<HTMLButtonElement>(".hans-kachel-mc-opt")[1].className).toContain("aktiv richtig");
  });

  it("zeigt bei echter Vault-Übung ohne Loesungsblatt die echten Plan-Aufgaben statt Brewster-Winkel-Demo und leert tutorBrett beim Schließen (UE1806)", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "tutor_lektion_stand") {
        return {
          plan: "P-THEO",
          ablauf: "uebung",
          fertig: false,
          selbst: true,
          schritte: [
            { titel: "Aufgabe 1: Lagrange-Dichte", stand: "aktuell", teile: [{ titel: "a) Euler-Lagrange", stand: "aktuell", teile: [] }] },
            { titel: "Aufgabe 2: Noether-Strom", stand: "kommend", teile: [] },
          ],
        };
      }
      if (cmd === "brett_lesen") {
        return {
          id: "B-THEO",
          titel: "Theoretische Physik Blatt 2",
          cortex: "Theorie II",
          elemente: [],
          fremde: [],
          verbindungen: [],
          schritte: [],
          gemeldet: [],
        };
      }
      return null;
    });

    tutorBrett.setze({ art: "brett", brett: "B-THEO", titel: "Theoretische Physik Blatt 2" });
    strukturBus.oeffne("uebung", { brettId: "B-THEO", titel: "Theoretische Physik Blatt 2", cortex: "Theorie II", aufgabeIdx: 1 });

    await act(async () => {
      root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(host.textContent).toContain("Theorie II");
    expect(host.textContent).toContain("Theoretische Physik Blatt 2");
    expect(host.textContent).toContain("Aufgabe 1: Lagrange-Dichte");
    expect(host.textContent).toContain("a) Euler-Lagrange");
    expect(host.textContent).toContain("Aufgabe 2: Noether-Strom");
    expect(host.textContent).not.toContain("Brewster-Winkel");
    expect(host.textContent).not.toContain("Luft → Glas");

    // Spalte 1 (Theorie) zeigt ebenfalls keinen Brewster-Winkel-Fallback
    await act(async () => {
      strukturBus.setzeAufgabe(0);
      root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
    });
    expect(host.textContent).not.toContain("Snellius");
    expect(host.textContent).not.toContain("Brewster-Geometrie");

    // Schließen leert strukturBus und tutorBrett
    const zuBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Übung schließen"]')!;
    expect(zuBtn).not.toBeNull();
    await act(async () => zuBtn.click());
    expect(strukturBus.stand().modus).toBeNull();
    expect(tutorBrett.zustand()).toBeNull();
  });

  it("deckt im Ersatz-Lösungsblatt nur lokal auf und schiebt den Plan nicht weiter (UE1806, Nachbesserung)", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "tutor_lektion_stand") {
        return {
          plan: "P-THEO",
          ablauf: "uebung",
          fertig: false,
          selbst: true,
          schritte: [
            { titel: "Aufgabe 1: Lagrange-Dichte", stand: "aktuell", teile: [{ titel: "a) Euler-Lagrange", stand: "aktuell", teile: [] }] },
            { titel: "Aufgabe 2: Noether-Strom", stand: "kommend", teile: [] },
          ],
        };
      }
      return null;
    });
    tutorBrett.setze({ art: "brett", brett: "B-THEO", titel: "Theoretische Physik Blatt 2" });
    strukturBus.oeffne("uebung", { brettId: "B-THEO", titel: "Theoretische Physik Blatt 2", aufgabeIdx: 1 });
    await act(async () => {
      root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const aufdecken = () =>
      [...host.querySelectorAll<HTMLButtonElement>("button")].filter((b) => /Nächste Stufe aufdecken/.test(b.textContent ?? ""));
    const vorher = aufdecken().length;
    expect(vorher).toBeGreaterThan(0);
    const label = aufdecken()[0].textContent;
    await act(async () => aufdecken()[0].click());

    expect(vi.mocked(invoke).mock.calls.some(([cmd]) => cmd === "tutor_lektion_weiter")).toBe(false);
    // Die Stufe ist lokal aufgedeckt: der erste Knopf zeigt eine spätere Stufe oder ist verschwunden.
    expect(aufdecken().length < vorher || aufdecken()[0].textContent !== label).toBe(true);
  });

  it("bindet chat.weiter für echte Lektionen an planWeiter an, folgt dem Plan-Schritt und räumt beim Unmount auf (UE1806)", async () => {
    let schritt = 0;
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "tutor_frei_stand") return { bereit: true, grund: null, budget: null, laeuft: false, verlauf: [] };
      if (cmd === "tutor_lektion_stand") {
        return {
          plan: "P-LEK-W",
          ablauf: "lektion",
          fertig: false,
          selbst: false,
          schritte: [
            { titel: "Punkt 1", stand: schritt === 0 ? "aktuell" : "besucht", teile: [] },
            { titel: "Punkt 2", stand: schritt === 1 ? "aktuell" : "kommend", teile: [] },
          ],
        };
      }
      if (cmd === "tutor_lektion_weiter") {
        schritt = 1;
        return { text: "Weiter zu Punkt 2.", karten: [], vorhaben: [], warnungen: [], abgelehnt: false, meldung: null };
      }
      if (cmd === "brett_lesen") {
        return { id: "B-LEK-W", titel: "Elektrodynamik", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
      }
      if (cmd === "wb_verlauf") return [];
      return null;
    });

    await freiSteuerung.lade();
    tutorBrett.setze({ art: "brett", brett: "B-LEK-W", titel: "Elektrodynamik" });
    strukturBus.oeffne("lektion", { brettId: "B-LEK-W", titel: "Elektrodynamik", kapitelIdx: 0 });
    await act(async () => {
      root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const weiter = chat.zustand().weiter;
    expect(weiter).not.toBeNull();
    expect(weiter!.frei).toBe(true);

    await act(async () => {
      weiter!.los();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(vi.mocked(invoke).mock.calls.some(([cmd, args]) => cmd === "tutor_lektion_weiter" && (args as { brett?: string })?.brett === "B-LEK-W")).toBe(true);
    expect(strukturBus.stand().kapitelIdx).toBe(1);

    await act(async () => {
      root.unmount();
    });
    expect(chat.zustand().weiter).toBeNull();
    root = createRoot(host);
  });

  it("sperrt chat.weiter und tutor_lektion_weiter bei offenem Ansatz (Wie fängst du an?) (UE1806)", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "tutor_frei_stand") return { bereit: true, grund: null, budget: null, laeuft: false, verlauf: [] };
      if (cmd === "tutor_lektion_stand") {
        return {
          plan: "P-ANSATZ",
          ablauf: "uebung",
          fertig: false,
          selbst: true,
          schritte: [
            { titel: "Aufgabe 1a", stand: "aktuell", teile: [] },
            { titel: "Aufgabe 2", stand: "kommend", teile: [] },
          ],
        };
      }
      if (cmd === "brett_lesen") {
        return { id: "B-ANSATZ", titel: "Übung Blatt 5", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
      }
      if (cmd === "wb_verlauf") {
        return [
          { art: "wb_schritt", plan: "P-ANSATZ", schritt: 0, teil: 0 },
          { art: "wb_uebung", plan: "P-ANSATZ", tat: "gelesen" },
        ];
      }
      return null;
    });

    await freiSteuerung.lade();
    tutorBrett.setze({ art: "brett", brett: "B-ANSATZ", titel: "Übung Blatt 5" });
    strukturBus.oeffne("uebung", { brettId: "B-ANSATZ", titel: "Übung Blatt 5", aufgabeIdx: 1 });
    await act(async () => {
      root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    // Offener Ansatz sperrt chat.weiter
    expect(chat.zustand().weiter).toBeNull();

    // Klick auf „Nächste Stufe aufdecken“ (auch auf Karte 2) ruft tutor_lektion_weiter nicht auf
    const aufdeckenKnoepfe = [...host.querySelectorAll<HTMLButtonElement>("button")].filter((b) =>
      /Nächste Stufe aufdecken/.test(b.textContent ?? ""),
    );
    expect(aufdeckenKnoepfe.length).toBeGreaterThanOrEqual(2);
    await act(async () => {
      aufdeckenKnoepfe[0].click();
      aufdeckenKnoepfe[1].click();
    });
    expect(vi.mocked(invoke).mock.calls.some(([cmd]) => cmd === "tutor_lektion_weiter")).toBe(false);
  });

  it("rendert bei echter Vault-Lektion echte Erklär-Kacheln statt Optik-Demos (Sammellinse/Brewster) und leitet wb_befehl weiter (KT1830)", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string, rawArgs?: unknown) => {
      const args = rawArgs as Record<string, unknown> | undefined;
      if (cmd === "tutor_lektion_stand") {
        return {
          plan: "P-QM",
          ablauf: "lektion",
          fertig: false,
          selbst: false,
          abschnitte: "ABS-QM",
          schritte: [
            { titel: "Wellenfunktion", stand: "aktuell", teile: [], kacheln: ["el-qm-1"] },
            { titel: "Operatoren", stand: "kommend", teile: [] },
          ],
        };
      }
      if (cmd === "brett_lesen") {
        return {
          id: "B-QM",
          titel: "Quantenmechanik I",
          cortex: "QM",
          elemente: [
            { id: "el-qm-1", art: "tafel", ziel: "TAFEL-QM-1", x: 0, y: 0, b: 96, h: 54 },
          ],
          fremde: [],
          verbindungen: [],
          schritte: [],
          gemeldet: [],
        };
      }
      if (cmd === "tafel_quelle" && args?.id === "TAFEL-QM-1") {
        return {
          tafel: { id: "TAFEL-QM-1", titel: "Wellenfunktion ψ(x)", geruest: 1 },
          html: "<div data-schritt='1' data-teil='psi'>Wellenfunktion</div>",
          dateien: {},
        };
      }
      if (cmd === "wb_verlauf") {
        return [
          {
            art: "wb_befehl",
            plan: "ABS-QM",
            tafel: "TAFEL-QM-1",
            punkt: 0,
            zeile: 0,
            befehle: [{ schritt: 1 }, { zeige: { art: "zeiger", teil: "psi" } }],
            t: "2026-12-12T14:00:00+01:00",
          },
        ];
      }
      if (cmd === "erklaer_proben_offen") return [];
      return null;
    });

    const ziel = { postMessage: vi.fn() };
    abspiel.leere();
    abspiel.kachel("TAFEL-QM-1", new Bruecke(ziel as never), "el-qm-1");
    ziel.postMessage.mockClear();

    tutorBrett.setze({ art: "brett", brett: "B-QM", titel: "Quantenmechanik I" });
    strukturBus.oeffne("lektion", { brettId: "B-QM", titel: "Quantenmechanik I", cortex: "QM", kapitelIdx: 0 });
    await act(async () => {
      root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    // Keine Optik-Demo-Widgets (Sammellinse / Brewster / Snellius)
    expect(host.textContent).not.toContain("Sammellinse");
    expect(host.textContent).not.toContain("Brewster");
    expect(host.textContent).not.toContain("Snellius");
    // Echte Erklaer-Kachel wird gerendert
    expect(host.querySelector('.brett-erklaer[data-id="el-qm-1"]')).not.toBeNull();
    // Drehbuch-Zeiger / Befehle aus wb_befehl werden an die Kachel gesendet
    expect(ziel.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ typ: "befehl", befehl: { zeige: { art: "zeiger", teil: "psi" } } }),
      "*",
    );

    // Auch Spalte 2 ohne fertige Kachel zeigt keine Optik-Demo
    await act(async () => {
      strukturBus.setzeKapitel(1);
      root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
    });
    expect(host.textContent).not.toContain("Sammellinse");
    expect(host.textContent).not.toContain("Brewster");
    expect(host.textContent).not.toContain("Snellius");
    abspiel.leere();
  });

  it("rendert bei echter Vault-Übung echte Theorie-Kacheln statt Optik-Demos, startet bei Erst-Theorie mit Aufgabe 1 und bedient wb_probe_bitte (KT1830)", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string, rawArgs?: unknown) => {
      const args = rawArgs as Record<string, unknown> | undefined;
      if (cmd === "tutor_lektion_stand") {
        return {
          plan: "P-TH-ECHT",
          ablauf: "uebung",
          fertig: false,
          selbst: true,
          theorie: [{ titel: "Lagrange-Formalismus", stand: "kommend", teile: [] }],
          schritte: [
            { titel: "Aufgabe 1: Freies Teilchen", stand: "aktuell", teile: [] },
          ],
        };
      }
      if (cmd === "brett_lesen") {
        return {
          id: "B-TH-ECHT",
          titel: "Mechanik Blatt 4",
          cortex: "Mechanik",
          elemente: [
            { id: "el-th-1", art: "tafel", ziel: "TAFEL-TH-1", x: 0, y: 0, b: 96, h: 54 },
          ],
          fremde: [],
          verbindungen: [],
          schritte: [],
          gemeldet: [],
        };
      }
      if (cmd === "wb_verlauf") {
        return [
          { art: "wb_nebenkachel", plan: "P-TH-ECHT", schritt: 0, kachel: "el-th-1", sorte: "vertiefung", nummer: "A1" },
        ];
      }
      if (cmd === "tafel_quelle" && (args?.id === "TAFEL-TH-1" || args?.id === "TAFEL-PROBE-1")) {
        return {
          tafel: { id: String(args.id), titel: "Lagrange-Gleichung", geruest: 1 },
          html: "<div data-schritt='1'>Lagrange</div>",
          dateien: {},
        };
      }
      if (cmd === "erklaer_proben_offen") {
        return [{ plan: "P-TH-ECHT", tafel: "TAFEL-PROBE-1", breite: 960, hoehe: 540, t: "2026-12-12T14:01:00+01:00" }];
      }
      return null;
    });

    // Erst-Theorie öffnet zuerst die echte Aufgabe 1 (Spalte 2, aufgabeIdx = 1) statt einer leeren Demo-Theorie
    oeffneStrukturFuerPlan(
      "B-TH-ECHT",
      "Mechanik Blatt 4",
      {
        ablauf: "uebung",
        schritte: [{ titel: "Aufgabe 1: Freies Teilchen", stand: "aktuell", teile: [] }],
        theorie: [{ titel: "Lagrange-Formalismus", stand: "kommend", teile: [] }],
      },
      "Mechanik",
      { ablauf: "uebung", theorieZuerst: true },
    );
    expect(strukturBus.stand().aufgabeIdx).toBe(1);

    tutorBrett.setze({ art: "brett", brett: "B-TH-ECHT", titel: "Mechanik Blatt 4" });
    strukturBus.setzeAufgabe(0);
    await act(async () => {
      root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 15));
    });

    // Keine Optik-Demo in der Theorie-Spalte
    expect(host.textContent).not.toContain("Sammellinse");
    expect(host.textContent).not.toContain("Brewster");
    expect(host.textContent).not.toContain("Snellius");
    // Echte Erklaer-Kachel aus brettStand.elemente / wb_nebenkachel wird gerendert
    expect(host.querySelector('.brett-erklaer[data-id="el-th-1"]')).not.toBeNull();
    // wb_probe_bitte wird auch bei aktiver StrukturArbeitsflaeche aktiv bedient
    expect(vi.mocked(invoke).mock.calls.some(([cmd]) => cmd === "erklaer_proben_offen")).toBe(true);
    expect(
      vi.mocked(invoke).mock.calls.some(([cmd, a]) => cmd === "tafel_quelle" && (a as { id?: string })?.id === "TAFEL-PROBE-1"),
    ).toBe(true);
  });

  it("filtert geteilte Lösungsblatt-JSON sauber je Aufgabe in Spalte 2 und im Übersichts-Whiteboard (#1849)", async () => {
    const geteiltesBlatt: Loesungsblatt = {
      id: "LB-MULTI",
      titel: "Blatt 5",
      sprache: "de",
      fassung: 1,
      abschnitte: [
        {
          id: "a1-g",
          art: "gegeben",
          aufgabe: "1",
          zeilen: [{ id: "z1", art: "satz", text: "Inhalt exklusiv Aufgabe Eins", herkunft: "blatt" }],
        },
        {
          id: "a2-g",
          art: "gegeben",
          aufgabe: "2",
          zeilen: [{ id: "z2", art: "satz", text: "Inhalt exklusiv Aufgabe Zwei", herkunft: "blatt" }],
        },
        {
          id: "a3-g",
          art: "gegeben",
          aufgabe: "3",
          zeilen: [{ id: "z3", art: "satz", text: "Inhalt exklusiv Aufgabe Drei", herkunft: "blatt" }],
        },
        {
          id: "a4-g",
          art: "gegeben",
          aufgabe: "4",
          zeilen: [{ id: "z4", art: "satz", text: "Inhalt exklusiv Aufgabe Vier", herkunft: "blatt" }],
        },
      ],
    };

    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "tutor_lektion_stand") {
        return {
          plan: "P-MULTI",
          ablauf: "uebung",
          fertig: false,
          selbst: true,
          schritte: ["1", "2", "3", "4"].map((nr, i) => ({
            titel: `Aufgabe ${nr}`,
            stand: i === 0 ? "aktuell" : "kommend",
            teile: [],
          })),
        };
      }
      if (cmd === "brett_lesen") {
        return {
          id: "B-MULTI",
          titel: "Blatt 5",
          elemente: ["1", "2", "3", "4"].map((nr, i) => ({
            art: "loesungsblatt",
            id: `K-${nr}`,
            ziel: "LB-MULTI",
            aufgabe: nr,
            titel: `Aufgabe ${nr}`,
            wer: "tutor",
            x: i * 50,
            y: 0,
            b: 40,
            h: 40,
          })),
          fremde: [],
          verbindungen: [],
          schritte: [],
          gemeldet: [],
        };
      }
      if (cmd === "loesungsblatt_lesen") return geteiltesBlatt;
      return null;
    });

    tutorBrett.setze({ art: "brett", brett: "B-MULTI", titel: "Blatt 5" });
    strukturBus.oeffne("uebung", { brettId: "B-MULTI", titel: "Blatt 5", aufgabeIdx: 1 });
    await act(async () => {
      root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const k1 = host.querySelector('[data-testid="uebung-loesungsblatt-1"]')!;
    const k2 = host.querySelector('[data-testid="uebung-loesungsblatt-2"]')!;
    expect(k1.textContent).toContain("Inhalt exklusiv Aufgabe Eins");
    expect(k1.textContent).not.toContain("Inhalt exklusiv Aufgabe Zwei");
    expect(k1.textContent).not.toContain("Inhalt exklusiv Aufgabe Drei");
    expect(k2.textContent).toContain("Inhalt exklusiv Aufgabe Zwei");
    expect(k2.textContent).not.toContain("Inhalt exklusiv Aufgabe Eins");
    expect(k2.textContent).not.toContain("Inhalt exklusiv Aufgabe Vier");

    // Auch im Übersichts-Whiteboard taucht jede Aufgabe nur genau einmal auf
    await act(async () => {
      strukturBus.oeffne("uebung_mindmap", { brettId: "B-MULTI", aufgabeIdx: 1 });
      root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
    });
    const mitteText = host.querySelector('[data-testid="wb-spalte-mitte"]')?.textContent ?? "";
    expect(mitteText.match(/Inhalt exklusiv Aufgabe Eins/g)).toHaveLength(1);
    expect(mitteText.match(/Inhalt exklusiv Aufgabe Zwei/g)).toHaveLength(1);
    expect(mitteText.match(/Inhalt exklusiv Aufgabe Drei/g)).toHaveLength(1);
    expect(mitteText.match(/Inhalt exklusiv Aufgabe Vier/g)).toHaveLength(1);
  });

  it("respektiert bei echten Vault-Blättern strikt den Vault-verdeckt-Stand bei Aufdecken und Zeitdruck (#1850)", async () => {
    let blattStand: Loesungsblatt = {
      id: "LB-SUB",
      titel: "Aufgabe 1",
      sprache: "de",
      fassung: 1,
      abschnitte: [
        {
          id: "s-a",
          art: "schritt",
          aufgabe: "1",
          teil: "a",
          titel: "Teil a",
          zeilen: [
            { id: "za-1", art: "satz", text: "Ansatz Teil a", herkunft: "vorbereitet", schicht: "ansatz", verdeckt: true },
          ],
        },
        {
          id: "s-b",
          art: "schritt",
          aufgabe: "1",
          teil: "b",
          titel: "Teil b",
          zeilen: [
            { id: "zb-1", art: "satz", text: "Ansatz Teil b", herkunft: "vorbereitet", schicht: "ansatz", verdeckt: true },
          ],
        },
        {
          id: "s-c",
          art: "schritt",
          aufgabe: "1",
          teil: "c",
          titel: "Teil c",
          zeilen: [
            { id: "zc-1", art: "satz", text: "Ergebnis Teil c", herkunft: "vorbereitet", schicht: "ergebnis", verdeckt: true },
          ],
        },
      ],
    };

    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "tutor_frei_stand") return { bereit: true, grund: null, budget: null, laeuft: false, verlauf: [] };
      if (cmd === "tutor_lektion_stand") {
        return {
          plan: "P-SUB",
          ablauf: "uebung",
          fertig: false,
          selbst: true,
          schritte: [{ titel: "Aufgabe 1", stand: "aktuell", teile: [{ titel: "a", stand: "aktuell", teile: [] }, { titel: "b", stand: "kommend", teile: [] }] }],
        };
      }
      if (cmd === "brett_lesen") {
        return {
          id: "B-SUB",
          titel: "Blatt 6",
          elemente: [{ art: "loesungsblatt", id: "K-1", ziel: "LB-SUB", aufgabe: "1", titel: "Aufgabe 1", wer: "tutor", x: 0, y: 0, b: 40, h: 40 }],
          fremde: [],
          verbindungen: [],
          schritte: [],
          gemeldet: [],
        };
      }
      if (cmd === "loesungsblatt_lesen") return blattStand;
      if (cmd === "loesungsblatt_aufdecken") {
        // Backend deckt nur Teilaufgabe a auf; Teil b und c bleiben verdeckt!
        blattStand = {
          ...blattStand,
          abschnitte: blattStand.abschnitte.map((a) =>
            a.id === "s-a" ? { ...a, zeilen: a.zeilen.map((z) => ({ ...z, verdeckt: false })) } : a,
          ),
        };
        return blattStand;
      }
      if (cmd === "tutor_uebung_zeitdruck") {
        // Backend deckt alle verbleibenden Zeilen im Vault auf
        blattStand = {
          ...blattStand,
          abschnitte: blattStand.abschnitte.map((a) => ({
            ...a,
            zeilen: a.zeilen.map((z) => ({ ...z, verdeckt: false })),
          })),
        };
        return { text: "Alles aufgedeckt.", karten: [], vorhaben: [], warnungen: [], abgelehnt: false, meldung: null };
      }
      return null;
    });

    await freiSteuerung.lade();
    tutorBrett.setze({ art: "brett", brett: "B-SUB", titel: "Blatt 6" });
    strukturBus.oeffne("uebung", { brettId: "B-SUB", titel: "Blatt 6", aufgabeIdx: 1 });
    await act(async () => {
      root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const karte = () => host.querySelector('[data-testid="uebung-loesungsblatt-1"]')!;
    expect(karte().querySelectorAll(".lb-verdeckt")).toHaveLength(3);

    // Klick auf „Nächste Stufe aufdecken“ deckt NUR Teil a auf, NICHT Teil b (trotz gleicher Schicht ansatz)
    const aufdeckenBtn = [...karte().querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      /Nächste Stufe aufdecken/.test(b.textContent ?? ""),
    )!;
    await act(async () => {
      aufdeckenBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(karte().querySelectorAll(".lb-verdeckt")).toHaveLength(2);

    // Klick auf „Zeitdruck“ synchronisiert mit Backend (tutor_uebung_zeitdruck + loesungsblatt_lesen)
    const zeitdruckBtn = [...karte().querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      /^Zeitdruck$/.test(b.textContent?.trim() ?? ""),
    )!;
    await act(async () => {
      zeitdruckBtn.click();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(vi.mocked(invoke).mock.calls.some(([cmd]) => cmd === "tutor_uebung_zeitdruck")).toBe(true);
    expect(karte().querySelectorAll(".lb-verdeckt")).toHaveLength(0);
  });

  it("hängt bei „Lektion einschieben“ während echter Übung nicht im laden-Platzhalter fest (#1876)", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "tutor_lektion_stand") {
        return {
          plan: "P-UEB-EINSCHUB",
          ablauf: "uebung",
          fertig: false,
          selbst: true,
          schritte: [{ titel: "Aufgabe 1", stand: "aktuell", teile: [] }],
          theorie: [{ titel: "Coulomb-Gesetz", stand: "kommend", teile: [] }],
        };
      }
      if (cmd === "brett_lesen") {
        return {
          id: "B-UEB-EINSCHUB",
          titel: "Blatt 1",
          cortex: "Elektrodynamik",
          elemente: [{ art: "loesungsblatt", id: "K-LB", ziel: "LB-1", aufgabe: "1", wer: "tutor", x: 0, y: 0, b: 40, h: 40 }],
          fremde: [],
          verbindungen: [],
          schritte: [],
          gemeldet: [],
        };
      }
      if (cmd === "loesungsblatt_lesen") {
        return { id: "LB-1", titel: "Aufgabe 1", sprache: "de", fassung: 1, abschnitte: [] };
      }
      return null;
    });

    lektionFenster.leere();
    tutorBrett.setze({ art: "brett", brett: "B-UEB-EINSCHUB", titel: "Blatt 1" });
    strukturBus.oeffne("uebung", { brettId: "B-UEB-EINSCHUB", titel: "Blatt 1", cortex: "Elektrodynamik", aufgabeIdx: 1 });
    await act(async () => {
      root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const einschieben = [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      /Lektion einschieben/.test(b.textContent ?? ""),
    )!;
    await act(async () => {
      einschieben.click();
    });
    await act(async () => {
      root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
    });

    expect(host.textContent).not.toContain("Lektions-Schritte werden aus dem Vault geladen");
    expect(host.textContent).toContain("Coulomb-Gesetz");
    const ruecksprung = host.querySelector<HTMLButtonElement>(".sf-btn.sf-ruecksprung");
    expect(ruecksprung?.textContent).toContain("Zurück:");
    expect(ruecksprung?.getAttribute("title")).toContain(strukturBus.stand().pausiert!.titel);

    // Lektion erstellen öffnet den echten Lektions-Start-Flow
    const erstellenBtn = [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      /Lektion.*erstellen/.test(b.textContent ?? ""),
    )!;
    expect(erstellenBtn).toBeTruthy();
    await act(async () => {
      erstellenBtn.click();
    });
    expect(lektionFenster.gezeigt()).not.toBeNull();
    lektionFenster.leere();
  });

  it("rendert LaTeX mit KaTeX, entfernt interne Plan-Tags ([kern]/[einstieg]) und vermeidet doppelte Titel (#1878)", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "tutor_lektion_stand") {
        return {
          plan: "P-LATEX",
          ablauf: "lektion",
          fertig: false,
          selbst: false,
          schritte: [
            {
              titel: "[einstieg] Feldabfall $1/r^2$ im Raum",
              stand: "aktuell",
              teile: [{ titel: "[kern] Gauß-Gesetz $\\nabla \\cdot \\vec{E} = \\rho/\\varepsilon_0$", stand: "aktuell", teile: [] }],
            },
            { titel: "[vertiefung] Multipolentwicklung", stand: "kommend", teile: [] },
          ],
        };
      }
      if (cmd === "brett_lesen") {
        return { id: "B-LATEX", titel: "Elektrostatik", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
      }
      return null;
    });

    tutorBrett.setze({ art: "brett", brett: "B-LATEX", titel: "Elektrostatik" });
    strukturBus.oeffne("lektion", { brettId: "B-LATEX", titel: "Elektrostatik", kapitelIdx: 0 });
    await act(async () => {
      root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const text = host.textContent ?? "";
    expect(text).not.toContain("[einstieg]");
    expect(text).not.toContain("[kern]");
    expect(text).not.toContain("[vertiefung]");
    expect(text).not.toContain("$1/r^2$");
    expect(host.querySelectorAll(".katex").length).toBeGreaterThan(0);

    // Titel wird nicht direkt darunter als sf-text wiederholt
    const ersteKarte = host.querySelector<HTMLElement>(".sf-karte")!;
    expect(ersteKarte.querySelector(".sf-text")).toBeNull();
  });

  it("synchronisiert bei Spaltenwechsel per Fuß-Button die PDF-Seite sowie Statusleiste (Lektion X von Y) und schützt Fuß-Buttons gegen Kollision (#1898)", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "tutor_lektion_stand") {
        return {
          plan: "P-SYNC",
          ablauf: "lektion",
          fertig: false,
          selbst: false,
          schritte: [
            {
              titel: "Kapitel 1 · Sehr langer Kapitelname für schmale Nebeneinander-Ansicht",
              stand: "aktuell",
              teile: [],
              weg: { nummer: "1", zustand: "aktuell", nebenkacheln: [], platz: [0, 0, 96, 54], quelle: { pdf: "skript.pdf", seite: 12, abschnitt: "Einstieg" } },
            },
            {
              titel: "Kapitel 2 · Zweiter sehr langer Kapitelname für Umbruchtest",
              stand: "kommend",
              teile: [],
              weg: { nummer: "2", zustand: "kommend", nebenkacheln: [], platz: [100, 0, 96, 54], quelle: { pdf: "skript.pdf", seite: 18, abschnitt: "Feldlinien" } },
            },
            {
              titel: "Kapitel 3 · Schluss",
              stand: "kommend",
              teile: [],
              weg: { nummer: "3", zustand: "kommend", nebenkacheln: [], platz: [200, 0, 96, 54], quelle: { pdf: "skript.pdf", seite: 25 } },
            },
          ],
        };
      }
      if (cmd === "brett_lesen") {
        return { id: "B-SYNC", titel: "Elektrodynamik", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
      }
      return null;
    });

    const pdfSyncSpy = vi.fn();
    const wegSync = beiBuehnePdfSeite(pdfSyncSpy);
    pdfLeiste.leere();
    pdfLeiste.melde(true);
    pdfLeiste.zeige("skript.pdf", 12, null);

    try {
      tutorBrett.setze({ art: "brett", brett: "B-SYNC", titel: "Elektrodynamik" });
      strukturBus.oeffne("lektion", { brettId: "B-SYNC", titel: "Elektrodynamik", kapitelIdx: 0 });
      const renderBeides = () =>
        act(async () => {
          root.render(
            <>
              <Statusleiste onWaehle={() => {}} />
              <StrukturArbeitsflaeche stand={strukturBus.stand()} />
            </>,
          );
        });
      await renderBeides();
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(host.querySelector(".kopf-offen")?.textContent).toBe("Lektion 1 von 3");

      const weiterFuss = [...host.querySelectorAll<HTMLButtonElement>(".sf-kapitel-fuss button")].find((b) =>
        /Weiter nach rechts/.test(b.textContent ?? ""),
      )!;
      await act(async () => {
        weiterFuss.click();
      });
      await renderBeides();

      expect(strukturBus.stand().kapitelIdx).toBe(1);
      expect(host.querySelector(".kopf-offen")?.textContent).toBe("Lektion 2 von 3");
      expect(pdfSyncSpy).toHaveBeenCalledWith(expect.objectContaining({ seite: 18 }));
      expect(pdfLeiste.zustand().pdf?.seite).toBe(18);

      const css = readFileSync(resolve(__dirname, "./struktur-flaeche.css"), "utf8");
      expect(css).toMatch(/\.sf-kapitel-fuss\s*\{[^}]*flex-wrap:\s*wrap;/s);
      expect(css).toMatch(/\.sf-kapitel-fuss\s*>\s*\.sf-btn\s*\{[^}]*min-width:\s*0;[^}]*overflow:\s*hidden;[^}]*text-overflow:\s*ellipsis;/s);
    } finally {
      wegSync();
      pdfLeiste.leere();
    }
  });

  it("lädt Lösungsblatt live nach bei Tutor-Zeilenaufdeckung via brett_wache/VERLAUF_EREIGNIS und nach Chat-Antwort (#1903)", async () => {
    let blattStand: Loesungsblatt = {
      id: "LB-LIVE-1903",
      titel: "Aufgabe 1 · Energie",
      sprache: "de",
      fassung: 1,
      abschnitte: [
        {
          id: "s1",
          art: "schritt",
          aufgabe: "1",
          teil: "a",
          titel: "Ansatz",
          zeilen: [
            { id: "z1", art: "formel", formel: "$E = \\frac{1}{2} m v^2$", herkunft: "vorbereitet", schicht: "ansatz", verdeckt: true },
            { id: "z2", art: "formel", formel: "$v = \\sqrt{2gh}$", herkunft: "vorbereitet", schicht: "zwischen", verdeckt: true },
          ],
        },
      ],
    };
    let chatVerlauf: Array<{ frage: string; antwort: string }> = [];

    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "brett_wache") return null;
      if (cmd === "tutor_frei_stand") return { bereit: true, grund: null, budget: null, laeuft: false, verlauf: chatVerlauf };
      if (cmd === "tutor_lektion_stand") {
        return {
          plan: "P-1903",
          ablauf: "uebung",
          fertig: false,
          selbst: true,
          schritte: [{ titel: "Aufgabe 1", stand: "aktuell", teile: [] }],
        };
      }
      if (cmd === "brett_lesen") {
        return {
          id: "B-1903",
          titel: "Blatt 2",
          elemente: [{ art: "loesungsblatt", id: "K-1903", ziel: "LB-LIVE-1903", aufgabe: "1", titel: "Aufgabe 1", wer: "tutor", x: 0, y: 0, b: 40, h: 40 }],
          fremde: [],
          verbindungen: [],
          schritte: [],
          gemeldet: [],
        };
      }
      if (cmd === "loesungsblatt_lesen") return structuredClone(blattStand);
      if (cmd === "wb_verlauf") return [];
      return null;
    });

    await freiSteuerung.lade();
    tutorBrett.setze({ art: "brett", brett: "B-1903", titel: "Blatt 2" });
    strukturBus.oeffne("uebung", { brettId: "B-1903", titel: "Blatt 2", aufgabeIdx: 1 });
    await act(async () => {
      root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    // brett_wache muss aktiviert sein, damit Backend-Events (VERLAUF_EREIGNIS) überhaupt eintreffen
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("brett_wache", { id: "B-1903" });

    const karte = () => host.querySelector('[data-testid="uebung-loesungsblatt-1"]')!;
    expect(karte().querySelectorAll(".lb-verdeckt")).toHaveLength(2);

    // 1) Tutor deckt über Backend-Tool (zeile_angesagt) Zeile 1 auf -> VERLAUF_EREIGNIS ("wb") feuert
    blattStand = {
      ...blattStand,
      abschnitte: blattStand.abschnitte.map((a) => ({
        ...a,
        zeilen: a.zeilen.map((z) => (z.id === "z1" ? { ...z, verdeckt: false } : z)),
      })),
    };
    await act(async () => {
      for (const fn of eventLauscher.get("wb") ?? []) fn({ payload: null });
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(karte().querySelectorAll(".lb-verdeckt")).toHaveLength(1);

    // 2) Tutor antwortet im Chat und deckt Zeile 2 auf (selbst ohne separates wb-Event) -> Reload nach Chat-Update
    blattStand = {
      ...blattStand,
      abschnitte: blattStand.abschnitte.map((a) => ({
        ...a,
        zeilen: a.zeilen.map((z) => ({ ...z, verdeckt: false })),
      })),
    };
    chatVerlauf = [{ frage: "v = sqrt(2gh)", antwort: "Auf dem Blatt stehen jetzt alle Zeilen." }];
    await act(async () => {
      await freiSteuerung.lade();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(karte().querySelectorAll(".lb-verdeckt")).toHaveLength(0);
  });

  it("verhindert Fake-✓ PDF ohne vaultBlattId, druckt keine leeren Skelett-Überschriften mit a)/b)/c)-Markern und exportiert im Übersichts-Whiteboard aufgedeckt (#1900)", async () => {
    // Bug 2a: BlattInhalt im Druckmodus unterdrückt Abschnitte, deren Zeilen alle verdeckt sind, und zeigt a)/b)/c)-Marker
    const teilBlatt: Loesungsblatt = {
      id: "LB-DRUCK-1900",
      titel: "Blatt 3",
      sprache: "de",
      fassung: 1,
      abschnitte: [
        {
          id: "a-geg",
          art: "gegeben",
          aufgabe: "1",
          teil: "a",
          zeilen: [{ id: "z-a1", art: "satz", text: "Masse m = 2 kg", herkunft: "blatt" }],
        },
        {
          id: "b-verdeckt",
          art: "schritt",
          aufgabe: "1",
          teil: "b",
          titel: "Verdeckter Schritt",
          zeilen: [{ id: "z-b1", art: "formel", formel: "$F = m a$", herkunft: "vorbereitet", schicht: "ansatz", verdeckt: true }],
        },
        {
          id: "c-offen",
          art: "schritt",
          aufgabe: "1",
          teil: "c",
          titel: "Ergebnis",
          zeilen: [{ id: "z-c1", art: "ergebnis", formel: "$F = 10\\,\\mathrm{N}$", stufe: "schluss", herkunft: "angesagt" }],
        },
      ],
    };
    const druckBox = document.createElement("div");
    document.body.appendChild(druckBox);
    const druckRoot = createRoot(druckBox);
    try {
      await act(async () => {
        druckRoot.render(<BlattInhalt blatt={teilBlatt} oeffne={() => {}} druck />);
      });
      const ueberschriften = [...druckBox.querySelectorAll(".lb-ueberschrift")].map((h) => h.textContent?.trim());
      expect(ueberschriften).toEqual(["a) Gegeben", "c) Ergebnis"]);
      expect(druckBox.textContent).not.toContain("Verdeckter Schritt");
    } finally {
      await act(async () => druckRoot.unmount());
      druckBox.remove();
    }

    // Bug 2b: Ohne vaultBlattId niemals Fake-„✓ PDF“ anzeigen, sondern echte Fehlermeldung
    await act(async () => {
      root.render(
        <StrukturArbeitsflaeche
          stand={{ modus: "uebung", kapitelIdx: 0, aufgabeIdx: 1, pdfOffen: false, pausiert: null, uebernommen: {} }}
        />,
      );
    });
    const demoKarte = host.querySelector('[data-testid="uebung-loesungsblatt-1a"]')!;
    const demoPdfBtn = [...demoKarte.querySelectorAll<HTMLButtonElement>("button")].find((b) => /PDF/.test(b.textContent ?? ""))!;
    await act(async () => {
      demoPdfBtn.click();
      await Promise.resolve();
    });
    expect(demoPdfBtn.textContent?.trim()).toBe("↓ PDF");
    expect(demoKarte.querySelector('[role="alert"]')?.textContent).toMatch(/PDF|Lösungsblatt/);

    // GR4-04: Übersichts-Whiteboard-Export („↓ Fertiges Lösungsblatt (PDF)“) deckt verdeckte Zeilen nicht ungefragt auf
    const vaultVerdeckt: Loesungsblatt = {
      id: "LB-WB-1900",
      titel: "Blatt 4",
      sprache: "de",
      fassung: 1,
      abschnitte: [
        {
          id: "s-a",
          art: "schritt",
          aufgabe: "1",
          teil: "a",
          titel: "Ansatz",
          zeilen: [{ id: "z1", art: "formel", formel: "$p = m v$", herkunft: "vorbereitet", schicht: "ansatz", verdeckt: false }],
        },
        {
          id: "s-b",
          art: "schritt",
          aufgabe: "1",
          teil: "b",
          titel: "Ergebnis",
          zeilen: [{ id: "z2", art: "ergebnis", formel: "$p = 4$", stufe: "schluss", herkunft: "vorbereitet", schicht: "ergebnis", verdeckt: true }],
        },
      ],
    };
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "brett_wache") return null;
      if (cmd === "brett_lesen") {
        return {
          id: "B-WB-1900",
          titel: "Blatt 4",
          elemente: [{ art: "loesungsblatt", id: "K-WB", ziel: "LB-WB-1900", aufgabe: "1", titel: "Aufgabe 1", wer: "tutor", x: 0, y: 0, b: 40, h: 40 }],
          fremde: [],
          verbindungen: [],
          schritte: [],
          gemeldet: [],
        };
      }
      if (cmd === "loesungsblatt_lesen") return structuredClone(vaultVerdeckt);
      if (cmd === "loesungsblatt_pdf_speichern") return "Blatt 4 Lösung.pdf";
      if (cmd === "wb_verlauf") return [];
      return null;
    });
    tutorBrett.setze({ art: "brett", brett: "B-WB-1900", titel: "Blatt 4" });
    strukturBus.oeffne("uebung_mindmap", { brettId: "B-WB-1900", titel: "Blatt 4", aufgabeIdx: 1 });
    await act(async () => {
      root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const gesamtPdfBtn = [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      /Fertiges Lösungsblatt \(PDF\)/.test(b.textContent ?? ""),
    )!;
    expect(gesamtPdfBtn).toBeTruthy();
    await act(async () => {
      gesamtPdfBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(vi.mocked(seitenAlsJpeg)).toHaveBeenCalledTimes(1);
    const exportiertesBlatt = vi.mocked(seitenAlsJpeg).mock.calls[0][0];
    const exportZeilen = exportiertesBlatt.abschnitte.flatMap((a) => a.zeilen);
    expect(exportZeilen.find((z) => z.id === "z1")?.verdeckt).toBe(false);
    expect(exportZeilen.find((z) => z.id === "z2")?.verdeckt).toBe(true);
  });

  it("zeigt „Lies die Aufgabe durch, dann Weiter“ nicht in Spalte 1 Theorie, nach Chat-Runden, nach Aufdecken oder im Übersichts-Whiteboard (#1904)", async () => {
    const planStand = {
      plan: "P-1904",
      ablauf: "uebung" as const,
      fertig: false,
      selbst: true,
      schritte: [{ titel: "Aufgabe 1", stand: "aktuell" as const, teile: [] }],
    };
    let verlauf: Array<Record<string, unknown>> = [{ art: "wb_schritt", plan: "P-1904", schritt: 0, teil: 0 }];
    let chatVerlauf: Array<{ frage: string; antwort: string }> = [];
    let blattStand: Loesungsblatt = {
      id: "LB-1904",
      titel: "Aufgabe 1",
      sprache: "de",
      fassung: 1,
      abschnitte: [
        {
          id: "s1",
          art: "schritt",
          aufgabe: "1",
          titel: "Ansatz",
          zeilen: [{ id: "z1", art: "formel", formel: "$F = m a$", herkunft: "vorbereitet", schicht: "ansatz", verdeckt: true }],
        },
      ],
    };

    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "brett_wache") return null;
      if (cmd === "tutor_lektion_stand") return planStand;
      if (cmd === "wb_verlauf") return verlauf;
      if (cmd === "tutor_frei_stand") return { bereit: true, grund: null, budget: null, laeuft: false, verlauf: chatVerlauf };
      if (cmd === "brett_lesen") {
        return {
          id: "B-1904",
          titel: "Blatt 5",
          elemente: [{ art: "loesungsblatt", id: "K-1904", ziel: "LB-1904", aufgabe: "1", titel: "Aufgabe 1", wer: "tutor", x: 0, y: 0, b: 40, h: 40 }],
          fremde: [],
          verbindungen: [],
          schritte: [],
          gemeldet: [],
        };
      }
      if (cmd === "loesungsblatt_lesen") return structuredClone(blattStand);
      return null;
    });

    await freiSteuerung.lade();
    tutorBrett.setze({ art: "brett", brett: "B-1904", titel: "Blatt 5" }, { ablauf: "uebung", theorieZuerst: true });
    await brettPlan.lies("B-1904");
    chat.setze({ weiter: { frei: true, titel: "Weiter", los: () => {} } });

    const renderBeides = async () => {
      await act(async () => {
        root.render(
          <>
            <StrukturArbeitsflaeche stand={strukturBus.stand()} />
            <UebungLesen ansicht="tutor" />
          </>,
        );
      });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
    };

    // 1) Spalte 1 · Theorie -> NICHT anzeigen
    strukturBus.oeffne("uebung", { brettId: "B-1904", titel: "Blatt 5", aufgabeIdx: 0 });
    await renderBeides();
    expect(host.querySelector('[data-testid="uebung-lesen"]')).toBeNull();

    // 2) Spalte 2 · Lösungsblatt am frischen Aufgaben-Einstieg mit Weiter-Knopf -> anzeigen
    strukturBus.setzeAufgabe(1);
    chat.setze({ weiter: { frei: true, titel: "Weiter", los: () => {} } });
    await renderBeides();
    expect(host.querySelector('[data-testid="uebung-lesen"]')).not.toBeNull();

    // 3) Übersichts-Whiteboard (kein Weiter-Knopf) -> NICHT anzeigen
    strukturBus.oeffne("uebung_mindmap", { brettId: "B-1904", titel: "Blatt 5", aufgabeIdx: 1 });
    await renderBeides();
    expect(host.querySelector('[data-testid="uebung-lesen"]')).toBeNull();

    // 4) Zurück in Spalte 2, aber alle Stufen sind aufgedeckt -> NICHT anzeigen
    blattStand = {
      ...blattStand,
      abschnitte: blattStand.abschnitte.map((a) => ({ ...a, zeilen: a.zeilen.map((z) => ({ ...z, verdeckt: false })) })),
    };
    strukturBus.oeffne("uebung", { brettId: "B-1904", titel: "Blatt 5", aufgabeIdx: 1 });
    chat.setze({ weiter: { frei: true, titel: "Weiter", los: () => {} } });
    await renderBeides();
    await act(async () => {
      for (const fn of eventLauscher.get("wb") ?? []) fn({ payload: null });
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(host.querySelector('[data-testid="uebung-lesen"]')).toBeNull();

    // 5) Wieder verdeckt, aber nach echter Chat-Runde -> NICHT anzeigen
    blattStand = {
      ...blattStand,
      abschnitte: blattStand.abschnitte.map((a) => ({ ...a, zeilen: a.zeilen.map((z) => ({ ...z, verdeckt: true })) })),
    };
    await act(async () => {
      for (const fn of eventLauscher.get("wb") ?? []) fn({ payload: null });
      await Promise.resolve();
      await Promise.resolve();
    });
    chatVerlauf = [{ frage: "Wie fange ich an?", antwort: "Schau auf die Kräfte." }];
    await freiSteuerung.lade();
    await renderBeides();
    expect(host.querySelector('[data-testid="uebung-lesen"]')).toBeNull();

    // 6) Ohne Chat-Runden, aber nach wb_blatt_aufgedeckt im Verlauf -> NICHT anzeigen
    chatVerlauf = [];
    await freiSteuerung.lade();
    verlauf = [
      { art: "wb_schritt", plan: "P-1904", schritt: 0, teil: 0 },
      { art: "wb_blatt_aufgedeckt", plan: "P-1904" },
    ];
    await act(async () => {
      for (const fn of eventLauscher.get("wb") ?? []) fn({ payload: null });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(host.querySelector('[data-testid="uebung-lesen"]')).toBeNull();
  });

  it("zählt nur Chat-Fragen der aktuellen Aufgabe und meldet nach Hilfe mit „Ansatz sagen“ weiter gelesen (#1904, Prüfung)", async () => {
    const planStand = {
      plan: "P-1904B",
      ablauf: "uebung" as const,
      fertig: false,
      selbst: true,
      schritte: [
        { titel: "Aufgabe 1", stand: "aktuell" as const, teile: [] },
        { titel: "Aufgabe 2", stand: "offen" as const, teile: [] },
      ],
    };
    let verlauf: Array<Record<string, unknown>> = [{ art: "wb_schritt", plan: "P-1904B", schritt: 0, teil: 0 }];
    let chatVerlauf: Array<{ frage: string; antwort: string }> = [];
    const blattStand: Loesungsblatt = {
      id: "LB-1904B",
      titel: "Aufgabe 1",
      sprache: "de",
      fassung: 1,
      abschnitte: [
        {
          id: "s1",
          art: "schritt",
          aufgabe: "1",
          titel: "Ansatz",
          zeilen: [{ id: "z1", art: "formel", formel: "$F = m a$", herkunft: "vorbereitet", schicht: "ansatz", verdeckt: true }],
        },
      ],
    };
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "brett_wache") return null;
      if (cmd === "tutor_lektion_stand") return planStand;
      if (cmd === "wb_verlauf") return verlauf;
      if (cmd === "tutor_frei_stand") return { bereit: true, grund: null, budget: null, laeuft: false, verlauf: chatVerlauf };
      if (cmd === "brett_lesen") {
        return {
          id: "B-1904B",
          titel: "Blatt 5",
          elemente: [{ art: "loesungsblatt", id: "K-1904B", ziel: "LB-1904B", aufgabe: "1", titel: "Aufgabe 1", wer: "tutor", x: 0, y: 0, b: 40, h: 40 }],
          fremde: [],
          verbindungen: [],
          schritte: [],
          gemeldet: [],
        };
      }
      if (cmd === "loesungsblatt_lesen") return structuredClone(blattStand);
      return null;
    });
    await freiSteuerung.lade();
    tutorBrett.setze({ art: "brett", brett: "B-1904B", titel: "Blatt 5" });
    await brettPlan.lies("B-1904B");
    strukturBus.oeffne("uebung", { brettId: "B-1904B", titel: "Blatt 5", aufgabeIdx: 1 });
    chat.setze({ weiter: { frei: true, titel: "Weiter", los: () => {} } });
    const render = async () => {
      await act(async () => {
        root.render(
          <>
            <StrukturArbeitsflaeche stand={strukturBus.stand()} />
            <UebungLesen ansicht="tutor" />
          </>,
        );
      });
      await act(async () => {
        for (const fn of eventLauscher.get("wb") ?? []) fn({ payload: null });
        await Promise.resolve();
        await Promise.resolve();
      });
    };
    const hinweis = () => host.querySelector('[data-testid="uebung-lesen"]');

    await render();
    expect(hinweis()).not.toBeNull();

    // Chat-Frage in Aufgabe 1 -> Hinweis weg.
    chatVerlauf = [{ frage: "Wie fange ich an?", antwort: "Schau auf die Kräfte." }];
    await freiSteuerung.lade();
    await render();
    expect(hinweis()).toBeNull();

    // Aufgabe 2 beginnt, der Sitzungs-Chat bleibt -> Hinweis wieder da.
    verlauf = [...verlauf, { art: "wb_uebung", plan: "P-1904B", schritt: 0, teil: 0, tat: "weiter" }, { art: "wb_schritt", plan: "P-1904B", schritt: 1, teil: 0 }];
    await render();
    expect(hinweis()).not.toBeNull();

    // Hilfe in Aufgabe 2: Hinweis weg, aber „Ansatz sagen“ meldet weiter gelesen (Core liest noch).
    verlauf = [...verlauf, { art: "wb_uebung", plan: "P-1904B", schritt: 1, teil: 0, tat: "hilfe" }];
    await render();
    expect(hinweis()).toBeNull();
    const vorher = vi.mocked(invoke).mock.calls.length;
    const ansatzSagen = [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Ansatz sagen")!;
    expect(ansatzSagen).toBeTruthy();
    await act(async () => {
      ansatzSagen.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(vi.mocked(invoke).mock.calls.length).toBeGreaterThan(vorher);
  });

  it("verhindert Doppelpfeil „⇒ =“ in Ketten, schützt Kontext-Leiste vor Einklapp-Pfeil und schneidet PDF-Ausschnitte nicht ab (#1904)", async () => {
    const ketteBlatt: Loesungsblatt = {
      id: "LB-KETTE-1904",
      titel: "Kette",
      sprache: "de",
      fassung: 1,
      abschnitte: [
        {
          id: "s1",
          art: "schritt",
          titel: "Rechnung",
          zeilen: [
            {
              id: "z1",
              art: "kette",
              formeln: [
                "$F = m a$",
                "$= 2\\,\\mathrm{kg} \\cdot 5\\,\\mathrm{m/s^2}$",
                "$\\Rightarrow F = 10\\,\\mathrm{N}$",
                "$a = 5\\,\\mathrm{m/s^2}$",
              ],
              herkunft: "angesagt",
            },
          ],
        },
      ],
    };
    await act(async () => {
      root.render(<BlattInhalt blatt={ketteBlatt} oeffne={() => {}} />);
    });
    const glieder = [...host.querySelectorAll(".lb-kette .lb-glied")];
    expect(glieder).toHaveLength(4);
    expect(glieder.map((g) => g.querySelector(".lb-pfeil")?.textContent ?? "")).toEqual(["", "", "", "⇒"]);

    // Bug 3b: Kontext-Leiste hält links Platz für den Einklapp-Knopf und bricht mit min-width: 0 um
    const hansCss = readFileSync(resolve(__dirname, "./frei/hans-leiste.css"), "utf8");
    expect(hansCss).toMatch(/\.hans-kontext-leiste\s*\{[^}]*padding-left:\s*calc\(var\(--s2\)\s*\+\s*var\(--knopf-h-klein\)\s*\+\s*var\(--s2\)\)/s);
    expect(hansCss).toMatch(/\.hans-kontext-ort\s*\{[^}]*min-width:\s*0;/s);

    // Bug 3d: PDF-Ausschnitte nutzen object-fit: contain ohne hartes overflow: hidden
    const sfCss = readFileSync(resolve(__dirname, "./struktur-flaeche.css"), "utf8");
    const lbCss = readFileSync(resolve(__dirname, "../brett/kacheln/loesungsblatt.css"), "utf8");
    expect(sfCss).toMatch(/\.sf-lb-ausschnitt\s+canvas:not\(\[hidden\]\)\s*\{[^}]*object-fit:\s*contain;/s);
    expect(lbCss).toMatch(/\.lb-angabe-bild\s+canvas:not\(\[hidden\]\)\s*\{[^}]*object-fit:\s*contain;/s);
    expect(lbCss).not.toMatch(/\.lb-angabe-bild\s*\{[^}]*overflow:\s*hidden;/s);
  });

  it("verwendet nutzerfreundliche Gehirn-Begriffe statt G5-Codenamen und übergibt echte Lektion beim Abschließen ans Gehirn (#1896)", async () => {
    abschlussBus.leere();
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "tutor_lektion_stand") {
        return {
          plan: "P-QM",
          ablauf: "lektion",
          fertig: false,
          selbst: false,
          schritte: [{ titel: "Potentialtopf", stand: "aktuell", teile: [] }],
        };
      }
      if (cmd === "brett_lesen") {
        return {
          id: "B-QM",
          titel: "Potentialtopf",
          cortex: "Quantenmechanik",
          elemente: [],
          fremde: [],
          verbindungen: [],
          schritte: [],
          gemeldet: [],
        };
      }
      return null;
    });

    tutorBrett.setze({ art: "brett", brett: "B-QM", titel: "Potentialtopf" });
    strukturBus.oeffne("lektion", { brettId: "B-QM", titel: "Potentialtopf", cortex: "Quantenmechanik", kapitelIdx: 0 });
    await act(async () => {
      root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(host.textContent).not.toContain("G5-Verknüpfung");
    expect(host.textContent).not.toContain("G5-Gehirn");
    expect(host.textContent).not.toContain("Mit G5 verknüpfen");
    expect(host.textContent).toContain("Im Gehirn verknüpfen");

    strukturBus.oeffne("mindmap", { brettId: "B-QM", titel: "Potentialtopf", cortex: "Quantenmechanik", kapitelIdx: 0 });
    await act(async () => {
      root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
    });
    const abschlussBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      /Abschließen → Gehirn/.test(b.textContent ?? ""),
    )!;
    expect(abschlussBtn).toBeTruthy();
    await act(async () => abschlussBtn.click());

    expect(abschlussBus.liste()).toHaveLength(1);
    expect(abschlussBus.liste()[0]).toMatchObject({
      brettId: "B-QM",
      titel: "Quantenmechanik · Potentialtopf",
      art: "lektion",
      status: "offen",
    });
    abschlussBus.leere();
  });

  it("rendert alle brett_block-Elemente (rechnung, formel, kasten, graph inkl. Regler) in 1 · Theorie und im Übersichts-Whiteboard (#1921)", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "tutor_lektion_stand") {
        return {
          plan: "P-1921",
          ablauf: "uebung",
          fertig: false,
          selbst: true,
          theorie: [{ titel: "Oszillator-Grundlagen", stand: "kommend", teile: [] }],
          schritte: [{ titel: "Aufgabe 1", stand: "aktuell", teile: [] }],
        };
      }
      if (cmd === "brett_lesen") {
        return {
          id: "B-1921",
          titel: "Mechanik Blatt 7",
          cortex: "Mechanik",
          elemente: [
            {
              id: "el-r1",
              art: "rechnung",
              wer: "tutor",
              x: 0,
              y: 0,
              b: 40,
              titel: "Bewegungsgleichung",
              zeilen: [
                { links: "$m \\ddot{x}$", zeichen: "=", rechts: "$-k x$", warum: "Hooke" },
                { links: "$\\omega_0$", zeichen: "=", rechts: "$\\sqrt{k/m}$" },
              ],
            },
            {
              id: "el-f1",
              art: "formel",
              wer: "tutor",
              x: 0,
              y: 12,
              formel: "$E = \\frac{1}{2} k A^2$",
            },
            {
              id: "el-k1",
              art: "kasten",
              wer: "tutor",
              x: 0,
              y: 20,
              b: 30,
              h: 10,
              titel: "Energieerhaltung",
            },
            {
              id: "el-k1-txt",
              art: "text",
              wer: "tutor",
              x: 2,
              y: 23,
              text: "Summe aus kinetischer und potentieller Energie bleibt konstant.",
            },
            {
              id: "el-g1",
              art: "graph",
              wer: "tutor",
              x: 0,
              y: 34,
              b: 40,
              h: 24,
              titel: "Auslenkung x(t)",
              variable: "t",
              x_achse: { von: 0, bis: 10, name: "t", einheit: "s" },
              y_achse: { von: -2, bis: 2, name: "x", einheit: "m" },
              funktionen: [{ ausdruck: "A * cos(t)", name: "x(t)" }],
              regler: [{ name: "A", von: 0.5, bis: 2, wert: 1, schritt: 0.1 }],
            },
          ],
          fremde: [],
          verbindungen: [],
          schritte: [],
          gemeldet: [],
        };
      }
      if (cmd === "wb_verlauf") return [];
      return null;
    });

    tutorBrett.setze({ art: "brett", brett: "B-1921", titel: "Mechanik Blatt 7" });
    strukturBus.oeffne("uebung", { brettId: "B-1921", titel: "Mechanik Blatt 7", aufgabeIdx: 0 });
    await act(async () => {
      root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(host.textContent).toContain("Bewegungsgleichung");
    expect(host.textContent).toContain("Hooke");
    expect(host.textContent).toContain("Energieerhaltung");
    expect(host.textContent).toContain("Summe aus kinetischer und potentieller Energie");
    expect(host.textContent).toContain("Auslenkung x(t)");
    expect(host.querySelector('[data-id="el-f1"]')).not.toBeNull();
    expect(host.querySelector('[data-id="el-g1"] input[type="range"]')).not.toBeNull();
    expect(host.textContent).not.toContain("Auf Abruf");

    // Auch im Übersichts-Whiteboard (Spalte Links) sichtbar
    await act(async () => {
      strukturBus.oeffne("uebung_mindmap", { brettId: "B-1921", aufgabeIdx: 0 });
      root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
    });
    const links = host.querySelector('[data-testid="wb-spalte-links"]')!;
    expect(links.textContent).toContain("Bewegungsgleichung");
    expect(links.textContent).toContain("Energieerhaltung");
    expect(links.textContent).toContain("Auslenkung x(t)");
    expect(links.querySelector('[data-id="el-g1"] input[type="range"]')).not.toBeNull();
  });

  it("lädt neue erklaer_bauen-Kachel bei wb_nebenkachel/brett_lege-Race live nach ohne auf [Auf Abruf] hängen zu bleiben (#1922)", async () => {
    vi.useFakeTimers();
    try {
      let brettLesenAufrufe = 0;
      let verlauf: Record<string, unknown>[] = [];
      let elemente: Record<string, unknown>[] = [];

      vi.mocked(invoke).mockImplementation(async (cmd: string, rawArgs?: unknown) => {
        const args = rawArgs as Record<string, unknown> | undefined;
        if (cmd === "tutor_lektion_stand") {
          return {
            plan: "P-1922",
            ablauf: "uebung",
            fertig: false,
            selbst: true,
            theorie: [{ titel: "Hamilton-Funktion", stand: "kommend", teile: [] }],
            schritte: [{ titel: "Aufgabe 1", stand: "aktuell", teile: [] }],
          };
        }
        if (cmd === "wb_verlauf") return verlauf;
        if (cmd === "brett_lesen") {
          brettLesenAufrufe++;
          return {
            id: "B-1922",
            titel: "Mechanik Blatt 8",
            elemente,
            fremde: [],
            verbindungen: [],
            schritte: [],
            gemeldet: [],
          };
        }
        if (cmd === "tafel_quelle" && args?.id === "TAFEL-LIVE-1922") {
          return {
            tafel: { id: "TAFEL-LIVE-1922", titel: "Hamilton-Formalismus", geruest: 1 },
            html: "<div data-schritt='1'>H = T + V</div>",
            dateien: {},
          };
        }
        if (cmd === "erklaer_proben_offen") return [];
        return null;
      });

      tutorBrett.setze({ art: "brett", brett: "B-1922", titel: "Mechanik Blatt 8" });
      strukturBus.oeffne("uebung", { brettId: "B-1922", titel: "Mechanik Blatt 8", aufgabeIdx: 0 });
      await act(async () => {
        root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(host.textContent).toContain("Auf Abruf");

      // Race: wb_nebenkachel landet zuerst im Verlauf, während brett_lesen beim ersten Lesen noch alt (leer) ist!
      verlauf = [
        { art: "wb_nebenkachel", plan: "P-1922", schritt: 0, kachel: "el-live-1", sorte: "vertiefung", nummer: "a1" },
      ];
      await act(async () => {
        for (const fn of eventLauscher.get("wb") ?? []) fn({ payload: null });
        await Promise.resolve();
        await Promise.resolve();
      });

      // Kurz darauf ist brett_lege im Board-Stand angekommen — Nachladen muss die Kachel automatisch live anzeigen!
      elemente = [{ id: "el-live-1", art: "tafel", wer: "tutor", ziel: "TAFEL-LIVE-1922", x: 0, y: 0, b: 96, h: 54 }];
      await act(async () => {
        await vi.advanceTimersByTimeAsync(900);
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(brettLesenAufrufe).toBeGreaterThanOrEqual(3);
      expect(host.querySelector('.brett-erklaer[data-id="el-live-1"]')).not.toBeNull();
      expect(host.textContent).not.toContain("Auf Abruf");
    } finally {
      vi.useRealTimers();
    }
  });

  it("stimmt Live-Iframe-Höhe in StrukturArbeitsflaeche auf die 540-px-Probe-Nutzfläche ab (#1923)", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string, rawArgs?: unknown) => {
      const args = rawArgs as Record<string, unknown> | undefined;
      if (cmd === "tutor_lektion_stand") {
        return {
          plan: "P-1923",
          ablauf: "uebung",
          fertig: false,
          selbst: true,
          schritte: [{ titel: "Aufgabe 1", stand: "aktuell", teile: [] }],
        };
      }
      if (cmd === "brett_lesen") {
        return {
          id: "B-1923",
          titel: "Optik",
          elemente: [{ id: "el-p1", art: "tafel", wer: "tutor", ziel: "TAFEL-P1", x: 0, y: 0, b: 96, h: 54 }],
          fremde: [],
          verbindungen: [],
          schritte: [],
          gemeldet: [],
        };
      }
      if (cmd === "wb_verlauf") return [];
      if (cmd === "tafel_quelle" && args?.id === "TAFEL-P1") {
        return {
          tafel: { id: "TAFEL-P1", titel: "Wellenpaket", geruest: 1 },
          html: "<div data-schritt='1'>Welle</div>",
          dateien: {},
        };
      }
      if (cmd === "erklaer_proben_offen") return [];
      return null;
    });

    tutorBrett.setze({ art: "brett", brett: "B-1923", titel: "Optik" });
    strukturBus.oeffne("uebung", { brettId: "B-1923", titel: "Optik", aufgabeIdx: 0 });
    await act(async () => {
      root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 15));
    });

    const kachelEl = host.querySelector<HTMLElement>('.brett-erklaer[data-id="el-p1"]')!;
    expect(kachelEl).not.toBeNull();
    // 540 px innere Nutzfläche + 2 px Rahmen = mind. 542 px statt 460 px (458 px Nutzhöhe)
    expect(Number.parseInt(kachelEl.style.height, 10)).toBeGreaterThanOrEqual(542);

    const sfCss = readFileSync(resolve(__dirname, "./struktur-flaeche.css"), "utf8");
    expect(sfCss).toMatch(/\.sf-kachel-box\s+\.brett-el\.brett-karte\s*\{[^}]*height:\s*54[2-9]px;/s);
  });

  it("verhindert Demo-Folien in manueller Tafel bei echter Übung, bereinigt a1/[a1]/a1-Köpfe und dedupliziert Fertig:-Blasen (#1925)", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string, rawArgs?: unknown) => {
      const args = rawArgs as Record<string, unknown> | undefined;
      if (cmd === "tutor_lektion_stand") {
        return {
          plan: "P-1925",
          ablauf: "uebung",
          fertig: false,
          selbst: true,
          theorie: [{ titel: "a1", stand: "kommend", teile: [] }],
          schritte: [{ titel: "Aufgabe 1", stand: "aktuell", teile: [] }],
        };
      }
      if (cmd === "brett_lesen") {
        return {
          id: "B-1925",
          titel: "Thermodynamik Blatt 2",
          elemente: [{ id: "el-a1", art: "tafel", wer: "tutor", ziel: "TAFEL-A1", x: 0, y: 0, b: 96, h: 54 }],
          fremde: [],
          verbindungen: [],
          schritte: [],
          gemeldet: [],
        };
      }
      if (cmd === "wb_verlauf") {
        return [{ art: "wb_nebenkachel", plan: "P-1925", schritt: 0, kachel: "el-a1", sorte: "vertiefung", nummer: "a1", text: "a1" }];
      }
      if (cmd === "tafel_quelle" && args?.id === "TAFEL-A1") {
        return {
          tafel: { id: "TAFEL-A1", titel: "Carnot-Kreisprozess", geruest: 1 },
          html: "<div data-schritt='1'>Wirkungsgrad</div>",
          dateien: {},
        };
      }
      if (cmd === "erklaer_proben_offen") return [];
      return null;
    });

    // 1. Manuelle Tafel zeigt bei offenem echtem tutorBrett (auch ohne strukturBus.brettId) NIE Brewster-Demos
    tutorBrett.setze({ art: "brett", brett: "B-1925", titel: "Thermodynamik Blatt 2" });
    hansKachelBus.oeffne(0, { kontext: "tutor" });
    await act(async () => {
      root.render(<HansKachelBuehne stand={hansKachelBus.standFuer("tutor")} kontext="tutor" />);
    });
    expect(host.textContent).not.toContain("Brewster");
    expect(host.textContent).not.toContain("Brechung & Verlauf");
    expect(host.querySelector('[data-testid="hans-kachel-leer"]')).not.toBeNull();

    // 2. Erklärkachel-Kopf zeigt echten Titel ("Carnot-Kreisprozess") statt redundantem a1 / [a1] / a1
    strukturBus.oeffne("uebung", { brettId: "B-1925", titel: "Thermodynamik Blatt 2", aufgabeIdx: 0 });
    await act(async () => {
      root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    const kopf = host.querySelector("#sf-ueb-el-a1 .sf-karte-kopf")!;
    expect(kopf.textContent).toContain("Carnot-Kreisprozess");
    expect(kopf.textContent).not.toMatch(/\ba1\b.*\ba1\b/i);
  });

  it("setzt den ↩ Zurück-Rücksprung-Anker beim Wechsel auf eine andere Lektion/Übung aus VERLAUF sauber zurück (#1927)", async () => {
    strukturBus.oeffne("uebung", { brettId: "B-UEB-ALT", titel: "Mechanik Blatt 1", aufgabeIdx: 1 });
    strukturBus.wechsleMitRuecksprung("lektion", { kapitelIdx: 0 });
    expect(strukturBus.stand().pausiert).not.toBeNull();
    expect(strukturBus.stand().pausiert?.brettId).toBe("B-UEB-ALT");

    // Wechsel aus VERLAUF auf ein anderes Brett setzt pausiert zurück
    strukturBus.oeffne("lektion", { brettId: "B-LEK-NEU", titel: "Elektrodynamik", kapitelIdx: 0 });
    expect(strukturBus.stand().pausiert).toBeNull();
  });

  it("rendert Bild und daran angelegte Formel-Beschriftung je genau einmal und dupliziert Kasten-Kinder nicht (#1921)", async () => {
    const elemente: BrettLiegend[] = [
      { id: "el-bild1", art: "bild", wer: "tutor", pfad: "anhang/skizze.svg", text: "Strahlengang", x: 0, y: 0, b: 20, h: 10 },
      { id: "el-bild-f1", art: "formel", wer: "tutor", x: 21, y: 4, formel: "$n_1 \\sin\\alpha_1 = n_2 \\sin\\alpha_2$" },
      { id: "el-kasten1", art: "kasten", wer: "tutor", x: 0, y: 20, b: 30, h: 10, titel: "Merksatz-Kasten" },
      { id: "el-kasten-txt", art: "text", wer: "tutor", x: 2, y: 23, text: "Nur im Kasten gerendert." },
    ];
    expect(zeichnungVon(elemente[1], elemente)?.id).toBe("el-bild1");
    expect(zeichnungVon(elemente[3], elemente)?.id).toBe("el-kasten1");

    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "tutor_lektion_stand") {
        return {
          plan: "P-BILD",
          ablauf: "uebung",
          fertig: false,
          selbst: true,
          theorie: [{ titel: "Optik-Skizze", stand: "kommend", teile: [] }],
          schritte: [{ titel: "Aufgabe 1", stand: "aktuell", teile: [] }],
        };
      }
      if (cmd === "brett_lesen") {
        return {
          id: "B-BILD",
          titel: "Optik Blatt 3",
          elemente,
          fremde: [],
          verbindungen: [],
          schritte: [],
          gemeldet: [],
        };
      }
      if (cmd === "wb_verlauf") return [];
      return null;
    });

    tutorBrett.setze({ art: "brett", brett: "B-BILD", titel: "Optik Blatt 3" });
    strukturBus.oeffne("uebung", { brettId: "B-BILD", titel: "Optik Blatt 3", aufgabeIdx: 0 });
    await act(async () => {
      root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(host.querySelectorAll('[data-id="el-bild1"]')).toHaveLength(1);
    expect(host.querySelectorAll('[data-id="el-bild-f1"]')).toHaveLength(1);
    expect(host.querySelector('[data-id="el-bild-f1"]')?.textContent).toContain("sin");
    expect(host.querySelectorAll('[data-id="el-kasten1"]')).toHaveLength(1);
    expect(host.querySelectorAll('[data-id="el-kasten-txt"]')).toHaveLength(1);
    expect(host.querySelector('[data-id="el-kasten1"] [data-id="el-kasten-txt"]')).not.toBeNull();
  });

  it("erlaubt horizontales Scrollen breiter KaTeX-Matrizen im Given/Lösungsblatt ohne Abschneiden (#1909)", () => {
    const sfCss = readFileSync(resolve(__dirname, "./struktur-flaeche.css"), "utf8");
    const lbCss = readFileSync(resolve(__dirname, "../brett/kacheln/loesungsblatt.css"), "utf8");
    expect(sfCss).toMatch(/\.sf-lb-kachel\s+\.lb-zeile\s*\{[^}]*minmax\(0,\s*max-content\)/s);
    expect(sfCss).toMatch(/\.sf-lb-kachel\s+\.lb-scroll[\s\S]*?\.sf-lb-kachel\s+\.lb-satz[\s\S]*?\{[^}]*max-width:\s*100%;[^}]*overflow-x:\s*auto;/s);
    expect(lbCss).toMatch(/\.lb-satz\s*\{[^}]*max-width:\s*100%;[^}]*overflow-x:\s*auto;/s);
  });

  it("behält chat.weiter beim direkten Brett-Wechsel bei gleichem Plan-Zustand und leert chat.satz (#1907)", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string, rawArgs?: unknown) => {
      const args = rawArgs as Record<string, unknown> | undefined;
      if (cmd === "tutor_frei_stand") return { bereit: true, grund: null, budget: null, laeuft: false, verlauf: [] };
      if (cmd === "tutor_lektion_stand") {
        const brett = String(args?.brett ?? "");
        return {
          plan: `P-${brett}`,
          ablauf: "lektion",
          fertig: false,
          selbst: false,
          schritte: [{ titel: `Schritt ${brett}`, stand: "aktuell", teile: [] }],
        };
      }
      if (cmd === "tutor_lektion_weiter") {
        return { text: "Weiter.", karten: [], vorhaben: [], warnungen: [], abgelehnt: false, meldung: null };
      }
      if (cmd === "brett_lesen") {
        const id = String(args?.id ?? "");
        return { id, titel: `Lektion ${id}`, elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
      }
      if (cmd === "wb_verlauf") return [];
      return null;
    });

    await freiSteuerung.lade();
    await brettPlan.lies("B-WECHSEL-A");
    await brettPlan.lies("B-WECHSEL-B");

    tutorBrett.setze({ art: "brett", brett: "B-WECHSEL-A", titel: "Lektion A" });
    strukturBus.oeffne("lektion", { brettId: "B-WECHSEL-A", titel: "Lektion A", kapitelIdx: 0 });
    await act(async () => {
      root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(chat.zustand().weiter).not.toBeNull();
    chat.setze({ satz: "Alter Text aus Lektion A" });
    expect(chat.zustand().satz).toBe("Alter Text aus Lektion A");

    // Direkter Wechsel auf Brett B mit identischem Plan-Zustand (planDa=true, laeuft=false)
    await act(async () => {
      tutorBrett.setze({ art: "brett", brett: "B-WECHSEL-B", titel: "Lektion B" });
      strukturBus.oeffne("lektion", { brettId: "B-WECHSEL-B", titel: "Lektion B", kapitelIdx: 0 });
      root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
    });

    expect(chat.zustand().satz).toBeNull();
    expect(chat.zustand().weiter).not.toBeNull();
    expect(chat.zustand().weiter!.frei).toBe(true);

    await act(async () => {
      chat.zustand().weiter!.los();
      await Promise.resolve();
    });
    expect(
      vi.mocked(invoke).mock.calls.some(
        ([cmd, args]) => cmd === "tutor_lektion_weiter" && (args as { brett?: string })?.brett === "B-WECHSEL-B",
      ),
    ).toBe(true);

    await act(async () => {
      root.unmount();
    });
    expect(chat.zustand().weiter).toBeNull();
    root = createRoot(host);
  });

  it("zeigt beim Mindmap-PDF-Export eine lesbare Fehlermeldung statt rohem [object Event] (#1960)", async () => {
    const vaultBlatt: Loesungsblatt = {
      id: "LB-1960-ERR",
      titel: "Gauß: Vollkugel",
      sprache: "de",
      fassung: 1,
      abschnitte: [
        {
          id: "s1",
          art: "schritt",
          aufgabe: "1",
          titel: "Ansatz",
          zeilen: [{ id: "z1", art: "formel", formel: "$E = Q / r^2$", herkunft: "vorbereitet", schicht: "ansatz" }],
        },
      ],
    };
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "brett_wache") return null;
      if (cmd === "brett_lesen") {
        return {
          id: "B-1960-ERR",
          titel: "Gauß: Vollkugel",
          elemente: [{ art: "loesungsblatt", id: "K-1960", ziel: "LB-1960-ERR", aufgabe: "1", titel: "Aufgabe 1", wer: "tutor", x: 0, y: 0, b: 40, h: 40 }],
          fremde: [],
          verbindungen: [],
          schritte: [],
          gemeldet: [],
        };
      }
      if (cmd === "loesungsblatt_lesen") return structuredClone(vaultBlatt);
      if (cmd === "wb_verlauf") return [];
      return null;
    });
    vi.mocked(seitenAlsJpeg).mockRejectedValueOnce(new Event("error"));

    tutorBrett.setze({ art: "brett", brett: "B-1960-ERR", titel: "Gauß: Vollkugel" });
    strukturBus.oeffne("uebung_mindmap", { brettId: "B-1960-ERR", titel: "Gauß: Vollkugel", aufgabeIdx: 1 });
    await act(async () => {
      root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const btn = [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      /Fertiges Lösungsblatt \(PDF\)/.test(b.textContent ?? ""),
    )!;
    expect(btn).toBeTruthy();
    await act(async () => {
      btn.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    const alert = host.querySelector('[role="alert"]');
    expect(alert?.textContent).toBeTruthy();
    expect(alert?.textContent).not.toContain("[object Event]");
    expect(alert?.textContent).toMatch(/PDF-Export fehlgeschlagen/i);
  });

  it("blendet Tab 1 · Theorie und Spalten-Pfeile ohne Theorie aus und zeigt sie bei nachträglicher Theorie-Kachel oder theorie_zuerst (#1985)", async () => {
    const vaultBlatt: Loesungsblatt = {
      id: "LB-1985",
      titel: "Blatt 4",
      sprache: "de",
      fassung: 1,
      abschnitte: [
        {
          id: "s1",
          art: "schritt",
          aufgabe: "1",
          titel: "Ansatz",
          zeilen: [{ id: "z1", art: "satz", text: "Energieerhaltung ansetzen.", herkunft: "vorbereitet", schicht: "ansatz", verdeckt: true }],
        },
      ],
    };
    let elemente: Array<Record<string, unknown>> = [
      { art: "loesungsblatt", id: "K-1985-LB", ziel: "LB-1985", aufgabe: "1", titel: "Aufgabe 1", wer: "tutor", x: 0, y: 0, b: 40, h: 40 },
    ];
    let verlauf: Array<Record<string, unknown>> = [
      { art: "wb_plan", plan: "P-1985", ablauf: "uebung", theorie_zuerst: false, selbst: true },
    ];
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "brett_wache") return null;
      if (cmd === "brett_lesen") {
        return {
          id: "B-1985",
          titel: "Mechanik Blatt 4",
          elemente,
          fremde: [],
          verbindungen: [],
          schritte: [],
          gemeldet: [],
        };
      }
      if (cmd === "loesungsblatt_lesen") return structuredClone(vaultBlatt);
      if (cmd === "wb_verlauf") return verlauf;
      return null;
    });

    // 1) Reine Übung ohne Theorie (theorie_zuerst: false, keine Theorie-Kacheln) — auch bei aufgabeIdx: 0 landet Ansicht sauber auf Lösungsblatt
    tutorBrett.setze({ art: "brett", brett: "B-1985", titel: "Mechanik Blatt 4" }, { ablauf: "uebung", theorieZuerst: false });
    strukturBus.oeffne("uebung", { brettId: "B-1985", titel: "Mechanik Blatt 4", aufgabeIdx: 0 });
    await act(async () => {
      root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const navOhne = host.querySelector('nav[aria-label="Übungs-Spalten"]')!;
    expect(navOhne).toBeTruthy();
    expect(navOhne.textContent).not.toContain("1 · Theorie");
    expect(navOhne.querySelector('button[aria-label="Vorherige Spalte"]')).toBeNull();
    expect(navOhne.querySelector('button[aria-label="Nächste Spalte"]')).toBeNull();
    expect(navOhne.querySelector('button[aria-current="step"]')?.textContent).toContain("Lösungsblatt");
    expect(host.querySelector('[data-testid^="uebung-loesungsblatt-"]')).not.toBeNull();
    expect(strukturBus.stand().aufgabeIdx).toBe(1);

    // 2) Tutor legt später während der Übung doch eine Theorie-Kachel an -> Tab 1 · Theorie + Pfeile erscheinen automatisch
    elemente = [
      ...elemente,
      { art: "brett_block", id: "K-1985-TH", block: "formel", titel: "Energieerhaltung", text: "$E = T + V$", wer: "tutor", x: 0, y: 0, b: 40, h: 40 },
    ];
    await act(async () => {
      for (const fn of eventLauscher.get("wb") ?? []) fn({ payload: null });
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    const navMitKachel = host.querySelector('nav[aria-label="Übungs-Spalten"]')!;
    expect(navMitKachel.textContent).toContain("1 · Theorie");
    expect(navMitKachel.textContent).toContain("2 · Lösungsblatt");
    expect(navMitKachel.querySelector('button[aria-label="Vorherige Spalte"]')).toBeNull();
    expect(navMitKachel.querySelector('button[aria-label="Nächste Spalte"]')).toBeNull();

    // 3) Übung mit theorie_zuerst: true (noch ohne gelegte Kachel) -> Tab 1 · Theorie sofort sichtbar (ohne Pfeile, #1993)
    elemente = [
      { art: "loesungsblatt", id: "K-1985-LB", ziel: "LB-1985", aufgabe: "1", titel: "Aufgabe 1", wer: "tutor", x: 0, y: 0, b: 40, h: 40 },
    ];
    verlauf = [
      { art: "wb_plan", plan: "P-1985", ablauf: "uebung", theorie_zuerst: true, selbst: true },
    ];
    tutorBrett.setze({ art: "brett", brett: "B-1985", titel: "Mechanik Blatt 4" }, { ablauf: "uebung", theorieZuerst: true });
    await act(async () => {
      for (const fn of eventLauscher.get("wb") ?? []) fn({ payload: null });
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    const navMitZuerst = host.querySelector('nav[aria-label="Übungs-Spalten"]')!;
    expect(navMitZuerst.textContent).toContain("1 · Theorie");
    expect(navMitZuerst.querySelector('button[aria-label="Vorherige Spalte"]')).toBeNull();
    expect(navMitZuerst.querySelector('button[aria-label="Nächste Spalte"]')).toBeNull();
  });

  it("wechselt bei neuer Theorie-Kachel (brett_block) automatisch auf 1 · Theorie, scrollt hin und hebt kurz hervor (#1991)", async () => {
    const { useSyncExternalStore } = await import("react");
    function LiveArbeitsflaeche() {
      const stand = useSyncExternalStore(strukturBus.abonniere, strukturBus.stand);
      return <StrukturArbeitsflaeche stand={stand} />;
    }

    const vaultBlatt: Loesungsblatt = {
      id: "LB-1991-A",
      titel: "Blatt 5",
      sprache: "de",
      fassung: 1,
      abschnitte: [
        {
          id: "s1",
          art: "schritt",
          aufgabe: "1",
          titel: "Ansatz",
          zeilen: [{ id: "z1", art: "satz", text: "Impulserhaltung ansetzen.", herkunft: "vorbereitet", schicht: "ansatz", verdeckt: true }],
        },
      ],
    };
    let elemente: Array<Record<string, unknown>> = [
      { art: "loesungsblatt", id: "K-1991-LB", ziel: "LB-1991-A", aufgabe: "1", titel: "Aufgabe 1", wer: "tutor", x: 0, y: 0, b: 40, h: 40 },
    ];
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "brett_wache") return null;
      if (cmd === "brett_lesen") {
        return {
          id: "B-1991-A",
          titel: "Mechanik Blatt 5",
          elemente,
          fremde: [],
          verbindungen: [],
          schritte: [],
          gemeldet: [],
        };
      }
      if (cmd === "loesungsblatt_lesen") return structuredClone(vaultBlatt);
      if (cmd === "wb_verlauf") {
        return [{ art: "wb_plan", plan: "P-1991-A", ablauf: "uebung", theorie_zuerst: false, selbst: true }];
      }
      return null;
    });

    const scrollSpy = vi.fn();
    const origScroll = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scrollSpy;
    try {
      tutorBrett.setze({ art: "brett", brett: "B-1991-A", titel: "Mechanik Blatt 5" }, { ablauf: "uebung", theorieZuerst: false });
      strukturBus.oeffne("uebung", { brettId: "B-1991-A", titel: "Mechanik Blatt 5", aufgabeIdx: 1 });
      await act(async () => {
        root.render(<LiveArbeitsflaeche />);
      });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(strukturBus.stand().aufgabeIdx).toBe(1);
      expect(host.querySelector('nav[aria-label="Übungs-Spalten"]')?.textContent).not.toContain("1 · Theorie");
      expect(scrollSpy).not.toHaveBeenCalled();

      // Tutor schreibt einen neuen brett_block in die Theorie-Spalte
      elemente = [
        ...elemente,
        { art: "formel", id: "K-1991-BLK", formel: "$p = m \\cdot v$", wer: "tutor", x: 0, y: 0, b: 40, h: 40 },
      ];
      await act(async () => {
        for (const fn of eventLauscher.get("wb") ?? []) fn({ payload: null });
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(strukturBus.stand().aufgabeIdx).toBe(0);
      const aktiverTab = host.querySelector('nav[aria-label="Übungs-Spalten"] button[aria-current="step"]');
      expect(aktiverTab?.textContent).toContain("1 · Theorie");
      const kachel = host.querySelector<HTMLElement>("#sf-ueb-K-1991-BLK");
      expect(kachel).not.toBeNull();
      expect(kachel?.classList.contains("aktuell")).toBe(true);
      expect(kachel?.classList.contains("hervorgehoben")).toBe(true);
      expect(scrollSpy).toHaveBeenCalledTimes(1);
    } finally {
      HTMLElement.prototype.scrollIntoView = origScroll;
    }
  });

  it("springt beim initialen Laden mit vorhandener Theorie nicht weg, wechselt aber bei neuem Theorie-Block oder Kasten-Kind auf 1 · Theorie (#1991)", async () => {
    const { useSyncExternalStore } = await import("react");
    function LiveArbeitsflaeche() {
      const stand = useSyncExternalStore(strukturBus.abonniere, strukturBus.stand);
      return <StrukturArbeitsflaeche stand={stand} />;
    }

    const vaultBlatt: Loesungsblatt = {
      id: "LB-1991-B",
      titel: "Blatt 6",
      sprache: "de",
      fassung: 1,
      abschnitte: [
        {
          id: "s1",
          art: "schritt",
          aufgabe: "1",
          titel: "Ansatz",
          zeilen: [{ id: "z1", art: "satz", text: "Drehimpuls ansetzen.", herkunft: "vorbereitet", schicht: "ansatz", verdeckt: true }],
        },
      ],
    };
    let elemente: Array<Record<string, unknown>> = [
      { art: "loesungsblatt", id: "K-1991-LB2", ziel: "LB-1991-B", aufgabe: "1", titel: "Aufgabe 1", wer: "tutor", x: 0, y: 0, b: 40, h: 40 },
      { art: "kasten", id: "K-1991-KASTEN", titel: "Vorhandene Theorie", wer: "tutor", x: 0, y: 0, b: 60, h: 40 },
    ];
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "brett_wache") return null;
      if (cmd === "brett_lesen") {
        return {
          id: "B-1991-B",
          titel: "Mechanik Blatt 6",
          elemente,
          fremde: [],
          verbindungen: [],
          schritte: [],
          gemeldet: [],
        };
      }
      if (cmd === "loesungsblatt_lesen") return structuredClone(vaultBlatt);
      if (cmd === "wb_verlauf") {
        return [{ art: "wb_plan", plan: "P-1991-B", ablauf: "uebung", theorie_zuerst: false, selbst: true }];
      }
      return null;
    });

    const scrollSpy = vi.fn();
    const origScroll = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scrollSpy;
    try {
      tutorBrett.setze({ art: "brett", brett: "B-1991-B", titel: "Mechanik Blatt 6" }, { ablauf: "uebung", theorieZuerst: false });
      strukturBus.oeffne("uebung", { brettId: "B-1991-B", titel: "Mechanik Blatt 6", aufgabeIdx: 1 });
      await act(async () => {
        root.render(<LiveArbeitsflaeche />);
      });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      // Initial-Load mit bereits vorhandener Theorie-Kachel bleibt auf 2 · Lösungsblatt
      expect(strukturBus.stand().aufgabeIdx).toBe(1);
      expect(host.querySelector('nav[aria-label="Übungs-Spalten"] button[aria-current="step"]')?.textContent).toContain("2 · Lösungsblatt");
      expect(scrollSpy).not.toHaveBeenCalled();

      // 1) Neue Theorie-Kachel (tafel / brett_lege) kommt dazu -> Wechsel auf 1 · Theorie + Scroll + Highlight auf 2. Kachel
      elemente = [
        ...elemente,
        { art: "tafel", id: "K-1991-TAFEL", ziel: "T-1991", wer: "tutor", x: 0, y: 60, b: 60, h: 40 },
      ];
      await act(async () => {
        for (const fn of eventLauscher.get("wb") ?? []) fn({ payload: null });
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(strukturBus.stand().aufgabeIdx).toBe(0);
      expect(host.querySelector('nav[aria-label="Übungs-Spalten"] button[aria-current="step"]')?.textContent).toContain("1 · Theorie");
      const neueKachel = host.querySelector<HTMLElement>("#sf-ueb-K-1991-TAFEL");
      expect(neueKachel).not.toBeNull();
      expect(neueKachel?.classList.contains("aktuell")).toBe(true);
      expect(neueKachel?.classList.contains("hervorgehoben")).toBe(true);
      expect(scrollSpy).toHaveBeenCalledTimes(1);

      // Nutzer geht zurück aufs Lösungsblatt
      await act(async () => {
        strukturBus.setzeAufgabe(1);
      });
      expect(strukturBus.stand().aufgabeIdx).toBe(1);

      // 2) Neuer Block innerhalb des bestehenden Theorie-Kastens kommt dazu -> wieder Wechsel auf 1 · Theorie + Scroll zum Kasten
      elemente = [
        ...elemente,
        { art: "formel", id: "K-1991-KIND", formel: "$L = r \\times p$", auf: "K-1991-KASTEN", wer: "tutor", x: 5, y: 10, b: 30, h: 12 },
      ];
      await act(async () => {
        for (const fn of eventLauscher.get("wb") ?? []) fn({ payload: null });
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(strukturBus.stand().aufgabeIdx).toBe(0);
      const kastenKachel = host.querySelector<HTMLElement>("#sf-ueb-K-1991-KASTEN");
      expect(kastenKachel?.classList.contains("hervorgehoben")).toBe(true);
      expect(scrollSpy).toHaveBeenCalledTimes(2);
    } finally {
      HTMLElement.prototype.scrollIntoView = origScroll;
    }
  });

  it("navigiert im Fokus-Modus (ohne Kopfzeile/ReiterLinks im DOM) per useNavigation().geheZu zu Dateien und Gehirn (#2092)", async () => {
    const geheZu = vi.fn();
    const nav = { geheZu } as unknown as Navigation;

    // 1) Chat-Startansicht -> "PDF aus Dateien holen →" ruft geheZu("dateien") auf
    await act(async () => {
      root.render(
        <NavigationKontext.Provider value={nav}>
          <StrukturArbeitsflaeche stand={{ ...strukturBus.stand(), modus: "chat" }} />
        </NavigationKontext.Provider>,
      );
    });
    const dateienBtn = [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      b.textContent?.includes("PDF aus Dateien holen"),
    );
    expect(dateienBtn).toBeTruthy();
    await act(async () => dateienBtn!.click());
    expect(geheZu).toHaveBeenCalledWith("dateien");

    // 2) Lektion-Mindmap -> "✓ Abschließen → Gehirn" ruft geheZu("gehirn") auf
    geheZu.mockClear();
    await act(async () => {
      root.render(
        <NavigationKontext.Provider value={nav}>
          <StrukturArbeitsflaeche stand={{ ...strukturBus.stand(), modus: "mindmap" }} />
        </NavigationKontext.Provider>,
      );
    });
    const gehirnBtn = [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      b.textContent?.includes("Abschließen → Gehirn"),
    );
    expect(gehirnBtn).toBeTruthy();
    await act(async () => gehirnBtn!.click());
    expect(geheZu).toHaveBeenCalledWith("gehirn");
  });

  it("hält die Kopfzeile in Übung und Lektion auf 1 ruhige Zeile ohne doppeltes Label, Pfeile und Extra-Zoom-Leiste (#1993)", async () => {
    // 1) Übung
    strukturBus.oeffne("uebung", { aufgabeIdx: 1 });
    await act(async () => {
      root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
    });

    const uebKopf = host.querySelector<HTMLElement>("header.sf-kopf")!;
    expect(uebKopf).not.toBeNull();
    expect(uebKopf.querySelector(".sf-kopf-titel")?.textContent).toContain("Übung ·");
    expect(uebKopf.querySelector(".sf-pille")).toBeNull();
    expect(uebKopf.querySelector(".sf-kapitel-name")).toBeNull();
    expect(uebKopf.querySelector('button[aria-label="Vorherige Spalte"]')).toBeNull();
    expect(uebKopf.querySelector('button[aria-label="Nächste Spalte"]')).toBeNull();
    expect(host.querySelector(".sf-zoom-leiste")).toBeNull();

    const wbBtnUeb = [...uebKopf.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      /Übersichts-Whiteboard/.test(b.textContent ?? ""),
    )!;
    expect(wbBtnUeb).toBeTruthy();
    expect(wbBtnUeb.classList.contains("primaer")).toBe(false);

    const zuUeb = uebKopf.querySelector<HTMLButtonElement>('button[aria-label="Übung schließen"]')!;
    expect(zuUeb).not.toBeNull();
    expect(zuUeb.classList.contains("sf-icon-btn")).toBe(true);
    expect(zuUeb.textContent?.trim()).toBe("×");

    // Zoom über ⋯-Menü steuerbar
    const mehrBtn = uebKopf.querySelector<HTMLButtonElement>('button[aria-label="Zoom und weitere Aktionen"]')!;
    expect(mehrBtn).not.toBeNull();
    await act(async () => mehrBtn.click());
    const plusBtn = uebKopf.querySelector<HTMLButtonElement>('button[aria-label="Vergrößern"]')!;
    expect(plusBtn).not.toBeNull();
    await act(async () => plusBtn.click());
    expect(host.querySelector<HTMLElement>(".sf-kapitel-fokus")?.style.zoom).toBe("110%");

    // Zoom über Strg + Scroll auf dem Inhalt
    const koerper = host.querySelector<HTMLElement>(".sf-koerper")!;
    const rad = new WheelEvent("wheel", { deltaY: 100, ctrlKey: true, bubbles: true, cancelable: true });
    // happy-dom's WheelEvent drops ctrlKey from its init.
    Object.defineProperty(rad, "ctrlKey", { value: true });
    await act(async () => {
      koerper.dispatchEvent(rad);
    });
    expect(host.querySelector<HTMLElement>(".sf-kapitel-fokus")?.style.zoom).toBe("100%");

    // 2) Lektion
    strukturBus.oeffne("lektion", { kapitelIdx: 0 });
    await act(async () => {
      root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
    });

    const lekKopf = host.querySelector<HTMLElement>("header.sf-kopf")!;
    expect(lekKopf.querySelector(".sf-kopf-titel")?.textContent).toContain("Lektion ·");
    expect(lekKopf.querySelector(".sf-pille")).toBeNull();
    expect(lekKopf.querySelector(".sf-kapitel-name")).toBeNull();
    expect(lekKopf.querySelector('button[aria-label="Vorherige Spalte"]')).toBeNull();
    expect(lekKopf.querySelector('button[aria-label="Nächste Spalte"]')).toBeNull();
    expect(host.querySelector(".sf-zoom-leiste")).toBeNull();

    const wbBtnLek = [...lekKopf.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      /Übersichts-Whiteboard/.test(b.textContent ?? ""),
    )!;
    expect(wbBtnLek).toBeTruthy();
    expect(wbBtnLek.classList.contains("primaer")).toBe(false);

    const zuLek = lekKopf.querySelector<HTMLButtonElement>('button[aria-label="Lektion schließen"]')!;
    expect(zuLek).not.toBeNull();
    expect(zuLek.classList.contains("sf-icon-btn")).toBe(true);
  });

  it("zeigt Aufgabenstellung primär als nativen Text mit aufklappbarem Original-PDF-Knopf (#1998)", async () => {
    const spy = vi.spyOn(ausschnittKarte, "usePdfAusschnitt");
    try {
      await act(async () => {
        root.render(
          <StrukturArbeitsflaeche
            stand={{ modus: "uebung", kapitelIdx: 0, aufgabeIdx: 1, pdfOffen: false, pausiert: null, uebernommen: {} }}
          />,
        );
      });

      const karte = host.querySelector<HTMLElement>('[data-testid="uebung-loesungsblatt-1a"]')!;
      expect(karte).not.toBeNull();

      // Primary task statement is immediately readable as native Markdown/LaTeX text, no blank PDF canvas box.
      const angabeText = karte.querySelector(".lb-angabe .lb-angabe-text");
      expect(angabeText?.textContent).toContain("Brewster-Winkel");
      expect(karte.querySelector(".sf-lb-ausschnitt")).toBeNull();

      // Initial usePdfAusschnitt call passes aktiv=false so no PDF canvas is loaded until requested.
      const initAufruf = spy.mock.calls.find(([quelle, seite]) => quelle === "blatt-optik.pdf" && seite === 1);
      expect(initAufruf?.[4]).toBe(false);

      // Compact "Original-PDF" button expands the PDF cut-out while keeping the native task text visible.
      const pdfKnopf = karte.querySelector<HTMLButtonElement>(".sf-lb-pdf-knopf")!;
      expect(pdfKnopf).not.toBeNull();
      expect(pdfKnopf.textContent?.trim()).toBe("Original-PDF");
      expect(pdfKnopf.getAttribute("aria-expanded")).toBe("false");

      await act(async () => {
        pdfKnopf.click();
      });

      expect(pdfKnopf.getAttribute("aria-expanded")).toBe("true");
      expect(pdfKnopf.textContent?.trim()).toBe("Original-PDF ausblenden");
      expect(karte.querySelector(".sf-lb-ausschnitt")).not.toBeNull();
      expect(karte.querySelector(".lb-angabe .lb-angabe-text")?.textContent).toContain("Brewster-Winkel");
      expect(spy.mock.calls.some(([quelle, seite, , , aktiv]) => quelle === "blatt-optik.pdf" && seite === 1 && aktiv === true)).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });

  it("synchronisiert Scroll-Punkte beim Scrollen, springt ohne Smooth-Animation und legt die Leiste als Overlay an den Rand (#1999)", async () => {
    const scrollSpy = vi.fn();
    const origScroll = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scrollSpy;
    try {
      // 1) Lektion: Klick auf Punkt springt mit behavior: "auto" (nie "smooth")
      strukturBus.oeffne("lektion", { kapitelIdx: 0 });
      await act(async () => {
        root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
      });

      const punkteLek = [...host.querySelectorAll<HTMLButtonElement>(".sf-kachel-rail .sf-kachel-dot")];
      expect(punkteLek.length).toBeGreaterThanOrEqual(2);
      expect(punkteLek[0].getAttribute("aria-current")).toBe("step");

      await act(async () => {
        punkteLek[1].click();
      });
      expect(scrollSpy).toHaveBeenCalledWith({ behavior: "auto", block: "center" });
      expect(host.querySelectorAll<HTMLButtonElement>(".sf-kachel-rail .sf-kachel-dot")[1].getAttribute("aria-current")).toBe("step");

      // Scroll-Spy in Lektion: Scrollen aktualisiert aktiven Punkt und aktive Kachel
      const koerperLek = host.querySelector<HTMLElement>(".sf-koerper")!;
      const kachelnLek = [...host.querySelectorAll<HTMLElement>(".sf-kacheln-vertikal > article.sf-karte")];
      expect(kachelnLek.length).toBeGreaterThanOrEqual(2);

      Object.defineProperty(koerperLek, "scrollHeight", { configurable: true, value: 1400 });
      Object.defineProperty(koerperLek, "clientHeight", { configurable: true, value: 500 });
      Object.defineProperty(koerperLek, "scrollTop", { configurable: true, writable: true, value: 300 });
      koerperLek.getBoundingClientRect = () =>
        ({ top: 0, bottom: 500, height: 500, left: 0, right: 800, width: 800, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
      kachelnLek.forEach((el, idx) => {
        // Kachel 0 liegt über dem Viewport, Kachel 1 liegt in der Mitte (ankerY = 200)
        const top = idx === 0 ? -350 : idx === 1 ? 50 : 600 + idx * 300;
        el.getBoundingClientRect = () =>
          ({ top, bottom: top + 300, height: 300, left: 0, right: 800, width: 800, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
      });

      await act(async () => {
        koerperLek.dispatchEvent(new Event("scroll"));
      });
      expect(host.querySelectorAll<HTMLButtonElement>(".sf-kachel-rail .sf-kachel-dot")[1].getAttribute("aria-current")).toBe("step");
      expect(kachelnLek[1].classList.contains("aktuell")).toBe(true);

      // Ganz nach oben -> erster Punkt aktiv
      koerperLek.scrollTop = 0;
      await act(async () => {
        koerperLek.dispatchEvent(new Event("scroll"));
      });
      expect(host.querySelectorAll<HTMLButtonElement>(".sf-kachel-rail .sf-kachel-dot")[0].getAttribute("aria-current")).toBe("step");

      // Ganz nach unten -> letzter Punkt aktiv
      koerperLek.scrollTop = 900;
      await act(async () => {
        koerperLek.dispatchEvent(new Event("scroll"));
      });
      const letzterIdx = kachelnLek.length - 1;
      expect(host.querySelectorAll<HTMLButtonElement>(".sf-kachel-rail .sf-kachel-dot")[letzterIdx].getAttribute("aria-current")).toBe(
        "step",
      );

      // 2) Übung: Klick auf Punkt springt mit behavior: "auto" und Scroll-Spy folgt auch hier
      scrollSpy.mockClear();
      strukturBus.oeffne("uebung", { aufgabeIdx: 0 });
      await act(async () => {
        root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
      });

      const punkteUeb = [...host.querySelectorAll<HTMLButtonElement>(".sf-kachel-rail .sf-kachel-dot")];
      expect(punkteUeb.length).toBeGreaterThanOrEqual(2);
      await act(async () => {
        punkteUeb[1].click();
      });
      expect(scrollSpy).toHaveBeenCalledWith({ behavior: "auto", block: "center" });

      const koerperUeb = host.querySelector<HTMLElement>(".sf-koerper")!;
      Object.defineProperty(koerperUeb, "scrollHeight", { configurable: true, value: 1200 });
      Object.defineProperty(koerperUeb, "clientHeight", { configurable: true, value: 500 });
      Object.defineProperty(koerperUeb, "scrollTop", { configurable: true, writable: true, value: 0 });
      await act(async () => {
        koerperUeb.dispatchEvent(new Event("scroll"));
      });
      expect(host.querySelectorAll<HTMLButtonElement>(".sf-kachel-rail .sf-kachel-dot")[0].getAttribute("aria-current")).toBe("step");

      // 3) CSS: .sf-kachel-rail schwebt als absolutes Overlay über .sf-lektion-buehne statt Kachelbreite zu nehmen
      const { readFileSync } = await import("node:fs");
      const { resolve } = await import("node:path");
      const css = readFileSync(resolve(process.cwd(), "src/tutor/struktur-flaeche.css"), "utf8");
      expect(css).toMatch(/\.sf-lektion-buehne\s*\{[^}]*position:\s*relative;/s);
      expect(css).toMatch(/\.sf-kachel-rail\s*\{[^}]*position:\s*absolute;[^}]*z-index:\s*var\(--z-leiste\);/s);
    } finally {
      HTMLElement.prototype.scrollIntoView = origScroll;
    }
  });

  it("öffnet die Tafel bei Lektion + Vorlesen AN direkt unter der aktiven Kachel und blendet sie bei Vorlesen AUS sowie Übung inline aus (#2026)", async () => {
    const { leiste } = await import("../sprache/LeisteKnoepfe");
    hansKachelBus.zuruecksetzen();
    localStorage.removeItem("lern.tutorSeite.lektionVorlesen");
    const warVorlesen = leiste.zustand().vorlesen;

    try {
      if (!leiste.zustand().vorlesen) leiste.schalteVorlesen();
      strukturBus.oeffne("lektion", { kapitelIdx: 0 });
      await act(async () => {
        root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
      });

      // Ohne offene Tafel kein Inline-Tafel-Element
      expect(host.querySelector('[data-testid="sf-inline-tafel"]')).toBeNull();

      // Tafel öffnen -> erscheint inline direkt nach Kachel 1 (zwischen Kachel 1 und Kachel 2)
      await act(async () => {
        hansKachelBus.oeffne(4, { kontext: "tutor" });
      });
      const liste = host.querySelector<HTMLElement>(".sf-kacheln-vertikal")!;
      const kinder1 = [...liste.children];
      expect(kinder1[0].id).toBe("sf-kachel-k1-1");
      expect(kinder1[1].getAttribute("data-testid")).toBe("sf-inline-tafel");
      expect(kinder1[2].id).toBe("sf-kachel-k1-2");
      expect(kinder1[1].querySelector(".hans-kachel-buehne.inline")).not.toBeNull();
      expect(kinder1[1].querySelector(".hans-kachel-trenner")).toBeNull();

      // Klick auf Kachel 2 -> Inline-Tafel wandert direkt unter Kachel 2
      await act(async () => {
        host.querySelector<HTMLElement>("#sf-kachel-k1-2")!.click();
      });
      const kinder2 = [...liste.children];
      expect(kinder2[0].id).toBe("sf-kachel-k1-1");
      expect(kinder2[1].id).toBe("sf-kachel-k1-2");
      expect(kinder2[2].getAttribute("data-testid")).toBe("sf-inline-tafel");
      expect(kinder2[3].id).toBe("sf-kachel-k1-3");

      // Vorlesen AUS -> keine Inline-Tafel mehr (gehört wieder in die rechte Tutor-Spalte)
      await act(async () => {
        leiste.schalteVorlesen();
      });
      expect(host.querySelector('[data-testid="sf-inline-tafel"]')).toBeNull();

      // Übung + Vorlesen AN -> ebenfalls keine Inline-Tafel (bleibt fest rechts oben im Tutor)
      await act(async () => {
        leiste.schalteVorlesen();
        strukturBus.oeffne("uebung", { aufgabeIdx: 1 });
        root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
      });
      expect(host.querySelector('[data-testid="sf-inline-tafel"]')).toBeNull();
    } finally {
      if (leiste.zustand().vorlesen !== warVorlesen) leiste.schalteVorlesen();
      hansKachelBus.zuruecksetzen();
      strukturBus.schliesse();
      localStorage.removeItem("lern.tutorSeite.lektionVorlesen");
    }
  });

  it("scrollt eine neu geöffnete Inline-Tafel in einer Lektion automatisch ins Blickfeld (#2205)", async () => {
    const { leiste } = await import("../sprache/LeisteKnoepfe");
    hansKachelBus.zuruecksetzen();
    localStorage.removeItem("lern.tutorSeite.lektionVorlesen");
    const warVorlesen = leiste.zustand().vorlesen;
    const origScroll = HTMLElement.prototype.scrollIntoView;
    const scrollCalls: string[] = [];
    HTMLElement.prototype.scrollIntoView = function () {
      scrollCalls.push(this.getAttribute("data-testid") || this.id || this.className);
    };

    try {
      if (!leiste.zustand().vorlesen) leiste.schalteVorlesen();
      strukturBus.oeffne("lektion", { kapitelIdx: 0 });
      await act(async () => {
        root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
      });

      await act(async () => {
        hansKachelBus.setzeKacheln(
          [
            {
              id: "T-2205",
              kurz: "Dipol-Skizze",
              titel: "Dipol-Skizze",
              art: "html",
              html: "<p>Skizze</p>",
            },
          ],
          0,
          "tutor",
        );
      });

      const inlineTafel = host.querySelector<HTMLElement>('[data-testid="sf-inline-tafel"]');
      expect(inlineTafel).not.toBeNull();
      expect(inlineTafel?.querySelector('[data-testid="hans-kachel-buehne"]')).not.toBeNull();
      expect(scrollCalls).toContain("sf-inline-tafel");
    } finally {
      HTMLElement.prototype.scrollIntoView = origScroll;
      if (leiste.zustand().vorlesen !== warVorlesen) leiste.schalteVorlesen();
      hansKachelBus.zuruecksetzen();
      strukturBus.schliesse();
      localStorage.removeItem("lern.tutorSeite.lektionVorlesen");
    }
  });

  it("zeigt den Erklär-Auftrag vor Kachel 1 und im Abschluss-Feynman-Check (FL7a #2119)", async () => {
    const auftrag = "Am Ende erklärst du mir in 90 Sekunden, warum R_p am Brewster-Winkel verschwindet.";
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "tutor_lektion_stand") {
        return {
          plan: "P-FL7A",
          ablauf: "lektion",
          fertig: false,
          selbst: false,
          ziel: "Brewster-Winkel herleiten",
          erklaer_auftrag: auftrag,
          schritte: [{ titel: "Polarisation an Grenzflächen", stand: "aktuell", teile: [] }],
        };
      }
      if (cmd === "brett_lesen") {
        return { id: "B-FL7A", titel: "Brewster-Winkel", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
      }
      return null;
    });

    tutorBrett.setze({ art: "brett", brett: "B-FL7A", titel: "Brewster-Winkel" });
    strukturBus.oeffne("lektion", { kapitelIdx: 0 });

    await act(async () => {
      root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
    });
    await act(async () => {
      await Promise.resolve();
    });

    const vorKachel1 = host.querySelector('[data-testid="sf-erklaer-auftrag"]');
    expect(vorKachel1).not.toBeNull();
    expect(vorKachel1?.textContent).toContain(auftrag);
    const kacheln = host.querySelector(".sf-kacheln-vertikal");
    expect(vorKachel1 && kacheln && !!(vorKachel1.compareDocumentPosition(kacheln) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);

    const abschluss = host.querySelector('[data-testid="sf-feynman-abschluss"]');
    expect(abschluss).not.toBeNull();
    expect(abschluss?.textContent).toContain(auftrag);
  });

  it("Ansatz sagen öffnet eingeklappten Tutor, fokussiert frei-feld und zeigt Fallback-Hinweis wenn kein Feld erreichbar ist (#2246)", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "brett_wache") return null;
      if (cmd === "tutor_lektion_stand") {
        return {
          plan: "P-2246",
          ablauf: "uebung",
          fertig: false,
          selbst: true,
          schritte: [{ titel: "Aufgabe 1", stand: "aktuell", teile: [] }],
        };
      }
      if (cmd === "wb_verlauf") return [{ art: "wb_schritt", plan: "P-2246", schritt: 0, teil: 0 }];
      if (cmd === "brett_lesen") {
        return {
          id: "B-2246",
          titel: "Blatt 2246",
          elemente: [{ art: "loesungsblatt", id: "K-2246", ziel: "LB-2246", aufgabe: "1", titel: "Aufgabe 1", wer: "tutor", x: 0, y: 0, b: 40, h: 40 }],
          fremde: [],
          verbindungen: [],
          schritte: [],
          gemeldet: [],
        };
      }
      if (cmd === "loesungsblatt_lesen") {
        return {
          id: "LB-2246",
          titel: "Aufgabe 1",
          sprache: "de",
          fassung: 1,
          abschnitte: [
            {
              id: "s1",
              art: "schritt",
              aufgabe: "1",
              titel: "Ansatz",
              zeilen: [{ id: "z1", art: "formel", formel: "$F = m a$", herkunft: "vorbereitet", schicht: "ansatz", verdeckt: true }],
            },
          ],
        } satisfies Loesungsblatt;
      }
      return null;
    });

    tutorBrett.setze({ art: "brett", brett: "B-2246", titel: "Blatt 2246" });
    await brettPlan.lies("B-2246");
    strukturBus.oeffne("uebung", { brettId: "B-2246", titel: "Blatt 2246", aufgabeIdx: 1 });

    await act(async () => {
      root.render(<StrukturArbeitsflaeche stand={strukturBus.stand()} />);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const ansatzSagen = [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Ansatz sagen")!;
    expect(ansatzSagen).toBeTruthy();

    // 1) Kein frei-feld im DOM -> Klick darf nicht still verpuffen, zeigt Fallback-Hinweis.
    const oeffneSpy = vi.fn();
    const weg1 = hoereTutorOeffnen(oeffneSpy);
    try {
      await act(async () => {
        ansatzSagen.click();
      });
      expect(oeffneSpy).toHaveBeenCalledTimes(1);
      expect(host.querySelector('[data-testid="ansatz-hinweis"]')?.textContent).toContain("Alt+T");
    } finally {
      weg1();
    }

    // 2) Tutor-Leiste öffnet erst beim Klick und stellt frei-feld bereit -> wird fokussiert, Hinweis verschwindet.
    let feld: HTMLTextAreaElement | null = null;
    const weg2 = hoereTutorOeffnen(() => {
      if (!feld) {
        feld = document.createElement("textarea");
        feld.dataset.testid = "frei-feld";
        host.append(feld);
      }
    });
    try {
      await act(async () => {
        ansatzSagen.click();
      });
      expect(feld).not.toBeNull();
      expect(document.activeElement).toBe(feld);
      expect(host.querySelector('[data-testid="ansatz-hinweis"]')).toBeNull();
    } finally {
      weg2();
      setzeTutorAnfragenZurueck();
    }
  });

  it("wechselt nach Theorie-Ende (theorie_ende) und beim nächsten Aufgabenschritt automatisch zum Lösungsblatt (#2242)", async () => {
    let aktuellerSchritt = 0;
    let verlauf: Array<Record<string, unknown>> = [
      { art: "wb_plan", plan: "P-2242", theorie_zuerst: true },
      { art: "wb_schritt", plan: "P-2242", schritt: 0, teil: 0 },
      { art: "wb_uebung", plan: "P-2242", schritt: 0, teil: 0, tat: "gelesen" },
      { art: "wb_uebung", plan: "P-2242", schritt: 0, teil: 0, tat: "theorie_lektion" },
    ];
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "brett_wache") return null;
      if (cmd === "tutor_lektion_stand") {
        return {
          plan: "P-2242",
          ablauf: "uebung",
          fertig: false,
          selbst: true,
          schritte: [
            { titel: "Aufgabe 1", stand: aktuellerSchritt === 0 ? "aktuell" : "fertig", teile: [] },
            { titel: "Aufgabe 2", stand: aktuellerSchritt === 1 ? "aktuell" : "offen", teile: [] },
          ],
        };
      }
      if (cmd === "wb_verlauf") return verlauf;
      if (cmd === "brett_lesen") {
        return {
          id: "B-2242",
          titel: "Blatt 2242",
          elemente: [
            { art: "tafel", id: "TH-1", ziel: "T-2242", titel: "Theorie 1", wer: "tutor", x: 0, y: 0, b: 40, h: 30 },
            { art: "loesungsblatt", id: "K-1", ziel: "LB-1", aufgabe: "1", titel: "Aufgabe 1", wer: "tutor", x: 50, y: 0, b: 40, h: 40 },
            { art: "loesungsblatt", id: "K-2", ziel: "LB-2", aufgabe: "2", titel: "Aufgabe 2", wer: "tutor", x: 100, y: 0, b: 40, h: 40 },
          ],
          fremde: [],
          verbindungen: [],
          schritte: [],
          gemeldet: [],
        };
      }
      if (cmd === "loesungsblatt_lesen") {
        return {
          id: "LB-1",
          titel: "Aufgabe",
          sprache: "de",
          fassung: 1,
          abschnitte: [
            {
              id: "s1",
              art: "schritt",
              titel: "Ansatz",
              zeilen: [{ id: "z1", art: "formel", formel: "$F = m a$", herkunft: "vorbereitet", schicht: "ansatz", verdeckt: true }],
            },
          ],
        } satisfies Loesungsblatt;
      }
      return null;
    });

    function LiveStruktur() {
      const stand = useSyncExternalStore(strukturBus.abonniere, strukturBus.stand, strukturBus.stand);
      return <StrukturArbeitsflaeche stand={stand} />;
    }

    tutorBrett.setze({ art: "brett", brett: "B-2242", titel: "Blatt 2242" });
    await brettPlan.lies("B-2242");
    strukturBus.oeffne("uebung", { brettId: "B-2242", titel: "Blatt 2242", aufgabeIdx: 0 });

    await act(async () => {
      root.render(<LiveStruktur />);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    // Initial load on Theorie stays on Theorie (baseline does not override view).
    expect(strukturBus.stand().aufgabeIdx).toBe(0);

    // 1) Tutor finishes theory (`theorie_ende`): switches automatically from Theorie (0) to Aufgabe 1 (1).
    verlauf = [...verlauf, { art: "wb_uebung", plan: "P-2242", schritt: 0, teil: 0, tat: "theorie_ende" }];
    await act(async () => {
      for (const fn of eventLauscher.get("wb") ?? []) fn({ payload: null });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(strukturBus.stand().aufgabeIdx).toBe(1);

    // 2) Manual switch back to Theorie is preserved while no new task event arrives.
    await act(async () => {
      strukturBus.setzeAufgabe(0);
    });
    expect(strukturBus.stand().aufgabeIdx).toBe(0);

    // 3) Advancing the exercise plan to Aufgabe 2 switches automatically to aufgabeIdx = 2.
    aktuellerSchritt = 1;
    verlauf = [...verlauf, { art: "wb_schritt", plan: "P-2242", schritt: 1, teil: 0 }];
    await act(async () => {
      await brettPlan.lies("B-2242");
      for (const fn of eventLauscher.get("wb") ?? []) fn({ payload: null });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(strukturBus.stand().aufgabeIdx).toBe(2);
  });
});



