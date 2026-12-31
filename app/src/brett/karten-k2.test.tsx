// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrettFlaeche } from "./BrettFlaeche";
import { pdfLeiste } from "./pdf-leiste";
import type { BrettAntwort } from "../../../typen/BrettAntwort";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { BrettStand } from "../../../typen/BrettStand";

// The shell: answers graded by "the core" (index 0 is right), sources looked up like the core does.
const aufrufe: { befehl: string; args: Record<string, unknown> }[] = [];
let stand: BrettStand;
vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (p: string) => p,
  invoke: async (befehl: string, args: Record<string, unknown>) => {
    aufrufe.push({ befehl, args });
    if (befehl === "brett_anhaengen") {
      const e = args.ereignis as { id: string; gewaehlt: number };
      const a: BrettAntwort = { id: e.id, gewaehlt: e.gewaehlt, text: "", ist_richtig: e.gewaehlt === 0, t: "2026-11-12T10:00:00+01:00" };
      return { ...stand, antworten: [...(stand.antworten ?? []), a] };
    }
    if (befehl === "brett_ausschnitt_pdf") {
      if (args.quelle === "01SPERRE00000000000000000Q") throw "Das PDF gehört zu einer zurückgehaltenen Prüfung.";
      return args.quelle;
    }
    if (befehl === "wb_protokoll") return null;
    if (befehl === "pdf_lesen") {
      if (args.datei === "Fehlt.pdf") throw "Fehlt.pdf liegt nicht auf diesem Gerät.";
      return new ArrayBuffer(1);
    }
    throw new Error(befehl);
  },
}));
// pdf.js itself is tested in ansichten/; here only which page is drawn how wide.
const gezeichnet: [number, number, unknown][] = [];
let geschlossen = 0;
vi.mock("../ansichten/pdf-laden", () => ({
  ladePdf: async () => ({
    seiten: 5,
    zeichne: async (seite: number, _c: HTMLCanvasElement, breite: number, bereich?: unknown) => void gezeichnet.push([seite, breite, bereich]),
    stuecke: async () => [],
    schliesse: () => void geschlossen++,
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const frage: BrettLiegend = {
  art: "frage",
  id: "f",
  text: "Was gilt für $\\theta_B$?",
  optionen: [{ text: "tan", erklaerung: "Genau, $\\tan\\theta_B = n$." }, { text: "sin", erklaerung: "Das ist der Grenzwinkel." }, { text: "cos" }],
  richtig: [0],
  x: 0,
  y: 0,
  b: 40,
  h: 20,
  wer: "tutor",
};
const ausschnitt = (id: string, quelle: string): BrettLiegend => ({
  art: "ausschnitt",
  id,
  quelle,
  seite: 3,
  bereich: { x: 0.1, y: 0.2, b: 0.5, h: 0.25 },
  text: "Aufgabe 2 vom Blatt",
  x: 50,
  y: 0,
  b: 40,
  h: 20,
  wer: "tutor",
});
const brett = (elemente: BrettLiegend[], antworten?: BrettAntwort[]): BrettStand => ({
  id: "b1",
  titel: "Probe",
  elemente,
  fremde: [],
  verbindungen: [],
  schritte: [],
  gemeldet: [],
  antworten,
});

describe("Karten ausschnitt und frage", () => {
  let box: HTMLDivElement;
  let root: Root;
  // Stands in for the step player (B6) around the surface: it takes the Enter that reaches it.
  const weiter = vi.fn();
  beforeEach(() => {
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
    aufrufe.length = 0;
    gezeichnet.length = 0;
    geschlossen = 0;
    weiter.mockReset();
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
  });

  const zeige = async (s: BrettStand) => {
    stand = s;
    if (s.elemente.some((e) => e.art === "ausschnitt")) await import("./AusschnittKarte");
    await act(async () => {
      root.render(
        <div onKeyDown={(e) => e.key === "Enter" && weiter()}>
          <BrettFlaeche stand={s} />
        </div>,
      );
      await new Promise((r) => setTimeout(r, 0));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  };
  const k = (id: string) => box.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
  const knoepfe = () => [...k("f").querySelectorAll("button")];
  const taste = (ziel: Element, key: string) => act(async () => void ziel.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));

  it("sends a click to the core and shows its verdict with the explanation of the chosen answer", async () => {
    await zeige(brett([frage]));
    expect(k("f").textContent).toContain("Was gilt für");
    expect(knoepfe()).toHaveLength(3);
    await act(async () => knoepfe()[1].click());
    expect(aufrufe).toEqual([{ befehl: "brett_anhaengen", args: { id: "b1", ereignis: { art: "brett_antwort", id: "f", gewaehlt: 1, wer: "ich" } } }]);
    expect(k("f").textContent).toContain("Falsch.");
    expect(k("f").textContent).toContain("Das ist der Grenzwinkel.");
    expect(knoepfe()[1].className).toBe("falsch");
    expect(knoepfe().every((b) => b.disabled)).toBe(true);
  });

  it("shows the answer given before when the board is opened again", async () => {
    await zeige(brett([frage], [{ id: "f", gewaehlt: 0, text: "tan", ist_richtig: true, t: "2026-11-12T09:00:00+01:00" }]));
    expect(k("f").textContent).toContain("Richtig.");
    expect(k("f").textContent).toContain("Genau,");
    expect(knoepfe()[0].getAttribute("aria-pressed")).toBe("true");
    expect(knoepfe().every((b) => b.disabled)).toBe(true);
  });

  it("answers with 1–3 and moves with the arrows; an open question keeps Enter, an answered one lets it go", async () => {
    await zeige(brett([frage]));
    k("f").focus();
    await taste(k("f"), "Enter");
    expect(weiter).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(knoepfe()[0]);
    await taste(knoepfe()[0], "ArrowDown");
    expect(document.activeElement).toBe(knoepfe()[1]);
    await taste(knoepfe()[1], "ArrowUp");
    await taste(knoepfe()[0], "ArrowUp");
    expect(document.activeElement).toBe(knoepfe()[2]);
    expect(aufrufe).toEqual([]);
    await taste(k("f"), "9");
    expect(aufrufe).toEqual([]);
    await taste(k("f"), "1");
    expect(aufrufe).toHaveLength(1);
    expect(k("f").textContent).toContain("Richtig.");
    expect(document.activeElement).toBe(k("f"));
    await taste(k("f"), "Enter");
    expect(weiter).toHaveBeenCalledTimes(1);
  });

  it("draws only the cut-out of the page and closes the PDF right after (audit 0.6, finding 11)", async () => {
    await zeige(brett([ausschnitt("a", "Optik/Skript.pdf")]));
    expect(aufrufe.map((a) => a.befehl)).toEqual(["brett_ausschnitt_pdf", "pdf_lesen"]);
    // 40 units of 10 px for half the page width: the page is scaled to 800 px, the canvas holds the cut-out.
    expect(gezeichnet).toEqual([[3, 800, { x: 0.1, y: 0.2, b: 0.5, h: 0.25 }]]);
    // No pdf.js document and worker stays open per tile.
    expect(geschlossen).toBe(1);
    expect(k("a").textContent).toContain("Skript.pdf, S. 3");
    expect(k("a").textContent).not.toContain("Optik/Skript.pdf");
    // The file name itself is the link into the PDF; the full path stands in its title (3. 12.).
    const verweis = k("a").querySelector<HTMLButtonElement>(".brett-ausschnitt-quelle > button.verweis")!;
    expect(verweis.title).toBe("Optik/Skript.pdf: im PDF öffnen");
    expect(verweis.textContent).toBe("Skript.pdf, S. 3");
    expect([...k("a").querySelectorAll("button")].map((b) => b.getAttribute("aria-label"))).toEqual(["Im PDF öffnen"]);
  });

  it("jumps back in the sidebar beside the whiteboard instead of a dialog (0.6, A8)", async () => {
    await zeige(brett([ausschnitt("a", "Optik/Skript.pdf")]));
    pdfLeiste.melde(true);
    await act(async () => k("a").querySelector("button")!.click());
    expect(document.querySelector(".brett-ausschnitt-pdf")).toBeNull();
    expect(pdfLeiste.zustand()).toMatchObject({ offen: true, pdf: { datei: "Optik/Skript.pdf", seite: 3, markiere: { bereich: { x: 0.1, y: 0.2, b: 0.5, h: 0.25 } } } });
    // He jumped there himself.
    expect(aufrufe.filter((a) => a.befehl === "wb_protokoll").map((a) => a.args.ereignis)).toEqual([
      { art: "wb_pdf_geoeffnet", quelle: "Optik/Skript.pdf" },
      { art: "wb_pdf_seite", seite: 3, wer: "ich", quelle: "Optik/Skript.pdf" },
    ]);
    pdfLeiste.leere();
  });

  it("says honestly when the PDF is missing or kept back, with the element's text", async () => {
    await zeige(brett([ausschnitt("a", "Fehlt.pdf"), ausschnitt("g", "01SPERRE00000000000000000Q")]));
    expect(k("a").textContent).toContain("PDF fehlt");
    expect(k("a").textContent).toContain("Aufgabe 2 vom Blatt");
    expect(k("a").textContent).toContain("liegt nicht auf diesem Gerät");
    expect(k("g").textContent).toContain("PDF gesperrt");
    expect(k("g").textContent).toContain("Aufgabe 2 vom Blatt");
    expect(box.querySelectorAll("button").length).toBe(7); // only the surface's own
    expect(gezeichnet).toEqual([]);
  });

  it("never reports a 0×0 or blank transparent canvas as drawn and falls back to the text (#1998)", async () => {
    const { hatCanvasInhalt } = await import("./AusschnittKarte");

    const leer0 = document.createElement("canvas");
    leer0.width = 0;
    leer0.height = 0;
    expect(hatCanvasInhalt(leer0)).toBe(false);

    const blank = document.createElement("canvas");
    blank.width = 4;
    blank.height = 4;
    const blankPixels = new Uint8ClampedArray(4 * 4 * 4); // all alpha = 0
    vi.spyOn(blank, "getContext").mockReturnValue({
      getImageData: () => ({ data: blankPixels }),
    } as unknown as CanvasRenderingContext2D);
    expect(hatCanvasInhalt(blank)).toBe(false);

    const gemalt = document.createElement("canvas");
    gemalt.width = 4;
    gemalt.height = 4;
    const gemaltPixels = new Uint8ClampedArray(4 * 4 * 4);
    gemaltPixels[3] = 255;
    vi.spyOn(gemalt, "getContext").mockReturnValue({
      getImageData: () => ({ data: gemaltPixels }),
    } as unknown as CanvasRenderingContext2D);
    expect(hatCanvasInhalt(gemalt)).toBe(true);

    // End-to-end through AusschnittKarte: when the rendered canvas stays transparent, it falls back to text.
    const ctxSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      getImageData: () => ({ data: new Uint8ClampedArray(16) }),
    } as unknown as CanvasRenderingContext2D);
    try {
      await zeige(brett([ausschnitt("blank", "Optik/Skript.pdf")]));
      expect(k("blank").textContent).toContain("PDF fehlt");
      expect(k("blank").textContent).toContain("Aufgabe 2 vom Blatt");
      expect(k("blank").querySelector("canvas")!.hidden).toBe(true);
    } finally {
      ctxSpy.mockRestore();
    }
  });
});
