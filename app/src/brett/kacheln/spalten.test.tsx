// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BrettKontext } from "../karten";
import { halten } from "../halten";
import { HaltenRahmen } from "../halten.platz";
import { aktuelleAufgabeNr, plan } from "../lektion";
import { pdfLeiste } from "../pdf-leiste";
import { abschnitteFuerAufgabe, BlattInhalt, LoesungsblattKachel, type Loesungsblatt, type LoesungsblattEl } from "./Loesungsblatt";
import { id } from "./loesungsblatt.beispiel";

const { invokeMock } = vi.hoisted(() => ({
  invokeMock: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => null),
}));

vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (p: string) => p, invoke: invokeMock }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// NO9c: two tasks on one prepared sheet, each rendered in its own LoesungsblattKachel.
const zweiAufgaben = (): Loesungsblatt => ({
  id: id(0),
  titel: "Blatt 7",
  sprache: "de",
  fassung: 1,
  abschnitte: [
    {
      id: id(1),
      art: "gegeben",
      aufgabe: "3",
      teil: "a",
      zeilen: [{ id: id(2), art: "formel", formel: "$n = 1{,}5$", herkunft: "vorbereitet", skript: { quelle: "Optik/Skript.pdf", seite: 212 } }],
    },
    { id: id(3), art: "schritt", aufgabe: "3", teil: "a", titel: "Snellius", zeilen: [{ id: id(4), art: "formel", formel: "$x$", herkunft: "vorbereitet", verdeckt: true, schicht: "ansatz" }] },
    { id: id(5), art: "schritt", aufgabe: "4", titel: "Fresnel", zeilen: [{ id: id(6), art: "formel", formel: "$y$", herkunft: "vorbereitet", verdeckt: true, schicht: "ergebnis" }] },
  ],
});

const BRETT_STAND = { id: "B1", titel: "Blatt 7", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };

const kachelEl = (aufgabe: string, titel: string, angabe: string): LoesungsblattEl => ({
  art: "loesungsblatt",
  id: `k-${aufgabe}`,
  ziel: id(0),
  aufgabe,
  titel,
  angabe,
  x: 0,
  y: 0,
  b: 60,
  h: 85,
});

afterEach(() => {
  invokeMock.mockReset();
  halten.leere();
  plan.leere();
  pdfLeiste.leere();
  document.body.innerHTML = "";
});

describe("NO9c: Übung-Whiteboard mit eigener Lösungsblatt-Kachel je Aufgabe", () => {
  it("filters sections per task and never squeezes multiple tasks into internal columns", () => {
    const blatt = zweiAufgaben();
    expect(abschnitteFuerAufgabe(blatt.abschnitte, "3").map((a) => a.id)).toEqual([id(1), id(3)]);
    expect(abschnitteFuerAufgabe(blatt.abschnitte, "4").map((a) => a.id)).toEqual([id(5)]);

    const box = document.createElement("div");
    document.body.append(box);
    act(() => createRoot(box).render(<BlattInhalt blatt={blatt} oeffne={() => {}} />));
    expect(box.querySelector(".lb-spalten")).toBeNull();
    expect(box.querySelector(".lb-spalte")).toBeNull();
  });

  it("renders statement on top of each task tile and uncovers per task", async () => {
    const blatt = zweiAufgaben();
    invokeMock.mockImplementation(async (cmd) => {
      if (cmd === "loesungsblatt_lesen") return blatt;
      if (cmd === "loesungsblatt_naechste_stufe") return [id(6)];
      if (cmd === "loesungsblatt_aufdecken") return blatt;
      return null;
    });

    const box = document.createElement("div");
    document.body.append(box);
    const root = createRoot(box);
    await act(async () => {
      root.render(
        <BrettKontext.Provider value={BRETT_STAND}>
          <LoesungsblattKachel el={kachelEl("3", "Aufgabe 3: Snellius", "a) Winkel berechnen")} style={{ width: 600 }} />
          <LoesungsblattKachel el={kachelEl("4", "Aufgabe 4: Fresnel", "Reflexionsgrad bestimmen")} style={{ width: 600 }} />
        </BrettKontext.Provider>,
      );
    });

    const kacheln = [...box.querySelectorAll<HTMLElement>(".brett-loesungsblatt")];
    expect(kacheln).toHaveLength(2);
    expect(kacheln[0].dataset.aufgabe).toBe("3");
    expect(kacheln[0].querySelector(".lb-angabe")?.textContent).toContain("a) Winkel berechnen");
    expect(kacheln[0].textContent).not.toContain("Fresnel");
    expect(kacheln[1].dataset.aufgabe).toBe("4");
    expect(kacheln[1].querySelector(".lb-angabe")?.textContent).toContain("Reflexionsgrad bestimmen");
    expect(kacheln[1].textContent).not.toContain("Snellius");

    const knopf4 = kacheln[1].querySelector<HTMLButtonElement>(".lb-aufdecken")!;
    expect(knopf4).not.toBeNull();
    await act(async () => knopf4.click());
    expect(invokeMock).toHaveBeenCalledWith("loesungsblatt_aufdecken", { id: id(0), aufgabe: "4" });
  });

  it("opens the script PDF as a whiteboard column instead of in the right sidebar", async () => {
    const blatt = zweiAufgaben();
    invokeMock.mockImplementation(async (cmd) => {
      if (cmd === "loesungsblatt_lesen") return blatt;
      if (cmd === "loesungsblatt_naechste_stufe") return [];
      if (cmd === "brett_ausschnitt_pdf") return "Optik/Skript.pdf";
      if (cmd === "uebung_skriptum_spalte") return true;
      return null;
    });
    pdfLeiste.melde(true);

    const box = document.createElement("div");
    document.body.append(box);
    await act(async () => {
      createRoot(box).render(
        <BrettKontext.Provider value={BRETT_STAND}>
          <LoesungsblattKachel el={kachelEl("3", "Aufgabe 3", "Angabe")} style={{ width: 600 }} />
        </BrettKontext.Provider>,
      );
    });

    const punkt = box.querySelector<HTMLButtonElement>(".lb-punkt")!;
    expect(punkt).not.toBeNull();
    await act(async () => punkt.click());
    expect(invokeMock).toHaveBeenCalledWith("uebung_skriptum_spalte", {
      brett: "B1",
      quelle: "Optik/Skript.pdf",
      seite: 212,
      markiere: null,
    });
    expect(pdfLeiste.zustand().offen).toBe(false);
  });

  it("never renders the old 'Nächste Kachel · Start' box on an exercise board", async () => {
    invokeMock.mockImplementation(async (cmd) => {
      if (cmd === "tutor_lektion_stand") return { plan: "P1", ablauf: "uebung", schritte: [{ titel: "Aufgabe 1", stand: "aktuell", teile: [] }], fertig: false, selbst: true };
      return null;
    });
    await plan.lies("B1");
    vi.useFakeTimers();
    try {
      halten.gross("B1");
      halten.beginne(1, "B1", () => {});
      vi.advanceTimersByTime(10_000);
      halten.ende(1);
    } finally {
      vi.useRealTimers();
    }

    const box = document.createElement("div");
    document.body.append(box);
    await act(async () => {
      createRoot(box).render(
        <HaltenRahmen
          stand={{ id: "B1", titel: "Blatt 7", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] }}
          kisten={new Map()}
        />,
      );
    });
    expect(box.querySelector('[data-testid="halten-rahmen"]')).toBeNull();
  });

  it("derives the active task number from the step title or falls back to 1-based index", () => {
    const mit = (titel: string) => ({ plan: "P1", ablauf: "uebung", schritte: [{ titel: "Aufgabe 1", stand: "fertig" }, { titel, stand: "aktuell" }], fertig: false }) as never;
    expect(aktuelleAufgabeNr(mit("Aufgabe 4: Fresnel"))).toBe("4");
    expect(aktuelleAufgabeNr(mit("Reflexionsgrad"))).toBe("2");
    expect(aktuelleAufgabeNr(null)).toBeUndefined();
  });
});
