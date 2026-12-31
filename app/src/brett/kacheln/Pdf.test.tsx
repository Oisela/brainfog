// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrettFlaeche } from "../BrettFlaeche";
import { leereDateienCache } from "../flaeche";
import { findeTexZuPdf } from "./Pdf";
import { DATEIEN_GEAENDERT } from "../../explorer/api";
import { DATEI_OEFFNEN } from "../../explorer/oeffnen";
import { NavigationKontext, type Navigation } from "../../layout/navigation";
import type { Gliederung, PdfLink } from "../../ansichten/pdf-laden";
import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import type { BrettStand } from "../../../../typen/BrettStand";
import type { Datei } from "../../../../typen/Datei";
import type { DateiVault } from "../../../../typen/DateiVault";

const vaults = vi.hoisted(() => ({
  liste: [] as DateiVault[],
  dateien: {} as Record<string, Datei[]>,
  fehler: null as string | null,
  dateiLesen: vi.fn(),
  notizenLesen: vi.fn(),
  latexPdfLesen: vi.fn(),
  latexExport: vi.fn(),
  kachelDateiAufrufe: vi.fn(),
  brettDateienAufrufe: vi.fn(),
  dateienBaumAufrufe: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({
  // The writing side of the PDF view asks whether it runs in the app.
  isTauri: () => false,
  Channel: class {},
  invoke: async (befehl: string, args: Record<string, unknown> = {}) => {
    if (befehl === "brett_kachel_datei") {
      vaults.kachelDateiAufrufe(args);
      for (const v of vaults.liste) {
        if (!v.pfad) continue;
        const d = (vaults.dateien[v.id] ?? []).find((x) => x.kennung === args.ziel);
        if (d) return [v.id, d];
      }
      return null;
    }
    if (befehl === "brett_dateien") {
      vaults.brettDateienAufrufe(args);
      const vId = args.vault as string | null | undefined;
      const art = args.art as string | null | undefined;
      const liste: [string, Datei][] = [];
      for (const [id, dateien] of Object.entries(vaults.dateien)) {
        if (vId && id !== vId) continue;
        for (const d of dateien) {
          if (art === "tex" && (!d.da || !/\.tex$/i.test(d.pfad))) continue;
          liste.push([id, d]);
        }
      }
      return liste;
    }
    if (befehl === "dateien_vaults") return vaults.liste;
    if (befehl === "dateien_baum") {
      vaults.dateienBaumAufrufe(args);
      return { dateien: vaults.dateien[args.vault as string] ?? [], ordner: [], cortex: [], verschieben: [] };
    }
    if (befehl === "dateien_lesen") {
      vaults.dateiLesen(args);
      if (vaults.fehler) throw vaults.fehler;
      return new ArrayBuffer(1);
    }
    // The tile reads the file's sticky notes, as Dateien does.
    if (befehl === "dateien_pdf_notizen") {
      vaults.notizenLesen(args);
      return [];
    }
    if (befehl === "latex_pdf_lesen") {
      vaults.latexPdfLesen(args);
      return new ArrayBuffer(2);
    }
    if (befehl === "latex_pdf_exportieren") {
      vaults.latexExport(args);
      return { pfad: args.zielPfad, bytes: 2 };
    }
    if (befehl === "dateien_einlesen") return null;
    if (befehl === "wb_protokoll") return null;
    throw new Error(befehl);
  },
}));

const pdfCacheUngueltig = vi.hoisted(() => vi.fn());
const dokument = vi.hoisted(() => ({
  seiten: 251,
  zeichne: vi.fn(async (_s: number, c: HTMLCanvasElement, b: number) => {
    c.width = b;
    c.height = b * 1.4;
  }),
  stuecke: vi.fn(async () => []),
  gliederung: vi.fn(async (): Promise<Gliederung[]> => [{ titel: "1 Einleitung", seite: 3, unter: [] }]),
  links: vi.fn(async (s: number): Promise<PdfLink[]> => (s === 1 ? [{ seite: 12, bereich: { x: 0.1, y: 0.2, b: 0.5, h: 0.04 } }] : [])),
  seiteEntfernen: vi.fn(),
  schliesse: vi.fn(),
}));
vi.mock("../../ansichten/pdf-laden", () => ({ ladePdf: vi.fn(async () => dokument), pdfCacheUngueltig }));
const latexCallbacks = vi.hoisted(() => ({
  onDateienNeu: undefined as (() => void) | undefined,
  onPdfNeu: undefined as ((haupt: string | null) => void) | undefined,
}));
vi.mock("../../schreiben/latex/LatexArbeitsflaeche", () => ({
  LatexArbeitsflaeche: ({
    pfad,
    startAnsicht,
    kopfAktionen,
    onDateienNeu,
    onPdfNeu,
  }: {
    pfad: string;
    startAnsicht?: string;
    kopfAktionen?: React.ReactNode;
    onDateienNeu?: () => void;
    onPdfNeu?: (haupt: string | null) => void;
  }) => {
    latexCallbacks.onDateienNeu = onDateienNeu;
    latexCallbacks.onPdfNeu = onPdfNeu;
    return (
      <div data-testid="latex-arbeitsflaeche" data-pfad={pfad} data-ansicht={startAnsicht ?? "split"}>
        <div className="cm-content" contentEditable suppressContentEditableWarning />
        {kopfAktionen}
      </div>
    );
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const datei = (kennung: string, pfad: string, da = true): Datei => ({
  kennung,
  pfad,
  da,
  art: "skript",
  cortex: "Optik",
  herkunft: null,
});

const pdfKachel = (id: string, ziel: string) =>
  ({ art: "pdf", id, ziel, x: 10, y: 10, b: 50, h: 60, wer: "ich" }) as unknown as BrettLiegend;

const brett = (elemente: BrettLiegend[]): BrettStand => ({
  id: "b1",
  titel: "Übersicht",
  elemente,
  fremde: [],
  verbindungen: [],
  schritte: [],
  gemeldet: [],
});

describe("PDF-Kachel (0.8.9, A3, Punkte 14–18)", () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
    leereDateienCache();
    vaults.liste = [{ id: "v1", name: "Uni", pfad: "/uni" }];
    vaults.dateien = { v1: [datei("01PDF000000000000000000001", "Optik/Skriptum Optik.pdf")] };
    vaults.fehler = null;
    dokument.zeichne.mockClear();
    dokument.schliesse.mockClear();
    pdfCacheUngueltig.mockClear();
    vaults.dateiLesen.mockClear();
    vaults.notizenLesen.mockClear();
    vaults.latexPdfLesen.mockClear();
    vaults.latexExport.mockReset();
    vaults.kachelDateiAufrufe.mockClear();
    vaults.brettDateienAufrufe.mockClear();
    vaults.dateienBaumAufrufe.mockClear();
    latexCallbacks.onDateienNeu = undefined;
    latexCallbacks.onPdfNeu = undefined;
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(500);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
    vi.restoreAllMocks();
  });

  const zeige = (elemente: BrettLiegend[]) =>
    act(async () => root.render(<BrettFlaeche stand={brett(elemente)} aendern={async () => brett(elemente)} />));
  const k = (id: string) => box.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
  // The board captures the pointer on the press (`setPointerCapture` on `.brett-raum`), so the
  // browser sends the release to `.brett-raum`, not to the element pressed; jsdom does not, so the test does.
  const klicke = async (ziel: Element) => {
    const raum = box.querySelector<HTMLElement>(".brett-raum")!;
    await act(async () => void ziel.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: 20, clientY: 20 })));
    await act(async () => void raum.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1, clientX: 20, clientY: 20 })));
  };
  // The grey name lies beside the tile like A1's names, not inside it where the tile could clip it.
  const name = (id: string) => {
    const n = box.querySelector<HTMLElement>(`.kachel-datei[data-fuer="${id}"]`);
    expect(k(id).contains(n)).toBe(false);
    return n?.textContent;
  };

  it("renders a real PDF viewer with outline, zoom, page count and grey filename above (points 6, 14)", async () => {
    await zeige([pdfKachel("p1", "01PDF000000000000000000001")]);
    expect(name("p1")).toBe("Skriptum Optik.pdf");
    expect(k("p1").querySelector(".pdf-fenster")).not.toBeNull();
    expect(k("p1").querySelector("[aria-label='Inhaltsverzeichnis']")).not.toBeNull();
    expect(k("p1").querySelector("[aria-label='Kleiner']")).not.toBeNull();
    expect(k("p1").querySelector("[aria-label='Größer']")).not.toBeNull();
    expect(k("p1").querySelector<HTMLInputElement>("input[aria-label='Seite']")?.value).toBe("1");
    expect(k("p1").querySelector(".pdf-leiste")?.textContent).toContain("/ 251");
    // NO4: opens at 100 % and the number leads back there; the bar of Dateien with its pen.
    const zurueck = k("p1").querySelector<HTMLButtonElement>("[aria-label='Zurück auf 100 %']")!;
    expect(zurueck.textContent).toBe("100 %");
    await act(async () => k("p1").querySelector<HTMLButtonElement>("[aria-label='Größer']")!.click());
    expect(zurueck.textContent).toBe("125 %");
    await act(async () => zurueck.click());
    expect(zurueck.textContent).toBe("100 %");
    expect(k("p1").querySelector("[aria-label='Textmarker']")).not.toBeNull();
  });

  it("frames the paragraph the tutor means on its page (NA1)", async () => {
    dokument.stuecke.mockResolvedValue([{ str: "Isotherme Expansion", x: 0.2, y: 0.3, b: 0.4, h: 0.02 }] as never);
    const kachel = { ...pdfKachel("p1", "01PDF000000000000000000001"), seite: 2, markiere: "Isotherme Expansion" } as unknown as BrettLiegend;
    await zeige([kachel]);
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    expect(dokument.stuecke).toHaveBeenCalledWith(2);
    expect(k("p1").querySelector(".pdf-marke.pdf-rahmen")).not.toBeNull();
    dokument.stuecke.mockResolvedValue([]);
  });

  it("gives the wheel to the PDF only while active, and back to the board on a click outside (point 15)", async () => {
    await zeige([pdfKachel("p1", "01PDF000000000000000000001")]);
    const welt = box.querySelector<HTMLElement>(".brett-welt")!;
    const raum = box.querySelector<HTMLElement>(".brett-raum")!;
    const pdfFlaeche = k("p1").querySelector<HTMLElement>(".pdf-flaeche")!;

    // Inactive: wheel pans the board.
    const vorher = welt.style.transform;
    const rad1 = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 120 });
    await act(async () => void pdfFlaeche.dispatchEvent(rad1));
    expect(rad1.defaultPrevented).toBe(true);
    expect(welt.style.transform).not.toBe(vorher);

    // Click inside activates the tile: wheel stays in the PDF, board transform does not move.
    await klicke(pdfFlaeche);
    expect(k("p1").classList.contains("aktiv")).toBe(true);
    const nachKlick = welt.style.transform;
    const rad2 = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 120 });
    await act(async () => void pdfFlaeche.dispatchEvent(rad2));
    expect(rad2.defaultPrevented).toBe(false);
    expect(welt.style.transform).toBe(nachKlick);

    // Click on the empty board deactivates it: wheel pans the board again.
    await klicke(raum);
    expect(k("p1").classList.contains("aktiv")).toBe(false);
    const rad3 = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 120 });
    await act(async () => void pdfFlaeche.dispatchEvent(rad3));
    expect(rad3.defaultPrevented).toBe(true);
    expect(welt.style.transform).not.toBe(nachKlick);
  });

  it("jumps to a typed page number and on internal PDF links within the tile (points 16, 17)", async () => {
    await zeige([pdfKachel("p1", "01PDF000000000000000000001")]);
    const flaeche = k("p1").querySelector<HTMLElement>(".pdf-flaeche")!;
    const scrollTo = vi.fn();
    flaeche.scrollTo = scrollTo;

    // Internal link on page 1 jumps to page 12.
    await act(async () => k("p1").querySelector<HTMLButtonElement>(".pdf-link")!.click());
    expect(k("p1").querySelector<HTMLInputElement>("input[aria-label='Seite']")?.value).toBe("12");
    expect(scrollTo).toHaveBeenCalled();

    // Typing a page number and pressing Enter jumps to page 42.
    const feld = k("p1").querySelector<HTMLInputElement>("input[aria-label='Seite']")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, "42");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => void feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(feld.value).toBe("42");
  });

  it("shows calm placeholders when missing, pending from Drive, or kept back for an exam (point 18)", async () => {
    vaults.dateien = {
      v1: [
        datei("01DRIVE0000000000000000001", "Optik/Blatt3.pdf", false),
        datei("01SPERR0000000000000000001", "Optik/Pruefung.pdf", true),
      ],
    };
    vaults.fehler = "Das PDF gehört zu einer zurückgehaltenen Prüfung.";
    await zeige([
      pdfKachel("fehlt", "01FEHLT0000000000000000001"),
      pdfKachel("drive", "01DRIVE0000000000000000001"),
      pdfKachel("sperr", "01SPERR0000000000000000001"),
    ]);
    expect(k("fehlt").textContent).toContain("Datei fehlt");
    expect(k("drive").textContent).toContain("Kommt noch");
    expect(name("drive")).toBe("Blatt3.pdf");
    // Unavailable file stays a plain span, not a broken open button (#2595).
    expect(box.querySelector('.kachel-datei[data-fuer="drive"]')?.tagName).toBe("SPAN");
    expect(k("sperr").textContent).toContain("PDF gesperrt");
  });

  it("opens the PDF in Dateien when clicking its .kachel-datei button without dragging the board (#2595)", async () => {
    const geheZu = vi.fn();
    const nav: Navigation = {
      lernpfad: vi.fn(),
      lernZiel: null,
      alleLektionen: vi.fn(),
      oeffneFach: vi.fn(),
      fachZiel: null,
      oeffneKnoten: vi.fn(),
      knotenZiel: null,
      geheZu,
      leistenKlick: 0,
    };
    const geoeffnet: Array<{ vault: string; kennung: string }> = [];
    const beimOeffnen = (e: Event) => geoeffnet.push((e as CustomEvent<{ vault: string; kennung: string }>).detail);
    window.addEventListener(DATEI_OEFFNEN, beimOeffnen);
    try {
      await act(async () =>
        root.render(
          <NavigationKontext.Provider value={nav}>
            <BrettFlaeche stand={brett([pdfKachel("p1", "01PDF000000000000000000001")])} aendern={async () => brett([])} />
          </NavigationKontext.Provider>,
        ),
      );
      const titel = box.querySelector<HTMLButtonElement>('button.kachel-datei[data-fuer="p1"]');
      expect(titel).not.toBeNull();
      expect(titel!.getAttribute("aria-label")).toBe("Datei öffnen: Skriptum Optik.pdf");
      // Pointer down on the filename button must not start a board drag or activate the tile.
      const runter = new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: 20, clientY: 20 });
      const gestoppt = vi.spyOn(runter, "stopPropagation");
      await act(async () => void titel!.dispatchEvent(runter));
      expect(gestoppt).toHaveBeenCalled();
      expect(k("p1").classList.contains("aktiv")).toBe(false);

      await act(async () => titel!.click());
      expect(geoeffnet).toEqual([{ vault: "v1", kennung: "01PDF000000000000000000001" }]);
      expect(geheZu).toHaveBeenCalledWith("dateien");
    } finally {
      window.removeEventListener(DATEI_OEFFNEN, beimOeffnen);
    }
  });

  it("propagates whiteboard camera zoom to PdfFenster for sharp re-rendering (#2600)", async () => {
    const altIo = globalThis.IntersectionObserver;
    let meldeNahe: ((eintraege: Array<{ target: Element; isIntersecting: boolean }>) => void) | null = null;
    globalThis.IntersectionObserver = class {
      constructor(cb: (eintraege: Array<{ target: Element; isIntersecting: boolean }>) => void) {
        meldeNahe = cb;
      }
      observe() {}
      disconnect() {}
    } as unknown as typeof IntersectionObserver;
    try {
      await zeige([pdfKachel("p1", "01PDF000000000000000000001")]);
      const blatt1 = k("p1").querySelector(".pdf-blatt")!;
      await act(async () => meldeNahe?.([{ target: blatt1, isIntersecting: true }]));
      const vorZoom = dokument.zeichne.mock.calls.length;
      expect(vorZoom).toBeGreaterThanOrEqual(1);

      // Zoom in on the whiteboard via '+' twice (+25 % each) so kam.k > 1.25 -> debounced sharp re-render with aussenSkala > 1.
      const raum = box.querySelector<HTMLElement>(".brett-raum")!;
      await act(async () => void raum.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true })));
      await act(async () => void raum.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true })));
      await act(async () => new Promise((r) => setTimeout(r, 220)));

      expect(dokument.zeichne.mock.calls.length).toBeGreaterThan(vorZoom);
      const letzterAufruf = dokument.zeichne.mock.calls.at(-1) as unknown[];
      expect(letzterAufruf[4]).toBeGreaterThan(1);
    } finally {
      globalThis.IntersectionObserver = altIo;
    }
  });

  it("shows 'LaTeX öffnen' with 1·2 switch only when a matching .tex source exists and opens overlays on the board", async () => {
    const tex = datei("01TEX0000000000000000000001", "Optik/blatt-1.tex");
    const pdf = datei("01PDFTEX0000000000000000001", "Optik/blatt-1.pdf");
    const main = datei("01MAIN000000000000000000001", "Sub/main.tex");
    expect(findeTexZuPdf([tex, pdf], "Optik/blatt-1.pdf")?.kennung).toBe(tex.kennung);
    expect(findeTexZuPdf([main], "Sub/main.pdf")?.kennung).toBe(main.kennung);
    expect(findeTexZuPdf([main], "Sub/abgabe.pdf")).toBeNull();
    expect(findeTexZuPdf([datei("01ROOT000000000000000000001", "main.tex")], "einzeln.pdf")).toBeNull();

    // Without sibling .tex: no button.
    await zeige([pdfKachel("p1", "01PDF0000000000000000000001")]);
    expect(box.querySelector(".latex-oeffnen")).toBeNull();

    // With sibling .tex: mode 1 opens floating over the board without leaving it; mode 2 unfolds left of the tile.
    vaults.dateien = { v1: [pdf, tex] };
    window.dispatchEvent(new Event(DATEIEN_GEAENDERT));
    const geheZu = vi.fn();
    const nav: Navigation = {
      lernpfad: vi.fn(),
      lernZiel: null,
      alleLektionen: vi.fn(),
      oeffneFach: vi.fn(),
      fachZiel: null,
      oeffneKnoten: vi.fn(),
      knotenZiel: null,
      geheZu,
      leistenKlick: 0,
    };
    const geoeffnet: Array<{ vault: string; kennung: string }> = [];
    const beimOeffnen = (e: Event) => geoeffnet.push((e as CustomEvent<{ vault: string; kennung: string }>).detail);
    window.addEventListener(DATEI_OEFFNEN, beimOeffnen);
    try {
      await act(async () =>
        root.render(
          <NavigationKontext.Provider value={nav}>
            <BrettFlaeche stand={brett([pdfKachel("pt", pdf.kennung)])} aendern={async () => brett([])} />
          </NavigationKontext.Provider>,
        ),
      );
      await act(async () => new Promise((r) => setTimeout(r, 0)));
      const knopf = box.querySelector<HTMLButtonElement>(".latex-oeffnen > button")!;
      expect(knopf).not.toBeNull();
      expect(knopf.textContent).toBe("LaTeX öffnen");
      const modi = [...box.querySelectorAll<HTMLButtonElement>(".latex-oeffnen .auswahl button")];
      expect(modi.map((b) => b.textContent)).toEqual(["1", "2"]);
      expect(modi[0].getAttribute("aria-pressed")).toBe("true");
      expect(modi[1].getAttribute("aria-pressed")).toBe("false");

      const runter = new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: 20, clientY: 20 });
      const gestoppt = vi.spyOn(runter, "stopPropagation");
      await act(async () => void knopf.dispatchEvent(runter));
      expect(gestoppt).toHaveBeenCalled();
      expect(k("pt").classList.contains("aktiv")).toBe(false);

      // Mode 1: opens floating over the board with margin, "Zoom ran" and "Aufs Board".
      await act(async () => knopf.click());
      expect(geheZu).not.toHaveBeenCalled();
      expect(geoeffnet).toEqual([]);
      const huelle = document.body.querySelector<HTMLElement>(".latex-huelle")!;
      expect(huelle).not.toBeNull();
      expect(huelle.style.left).toBe("28px");
      const flaeche1 = huelle.querySelector<HTMLElement>("[data-testid='latex-arbeitsflaeche']")!;
      expect(flaeche1.getAttribute("data-pfad")).toBe("/uni/Optik/blatt-1.tex");
      expect(flaeche1.getAttribute("data-ansicht")).toBe("split");

      const zoomBtn = [...huelle.querySelectorAll("button")].find((b) => b.textContent === "Zoom ran")!;
      await act(async () => zoomBtn.click());
      expect(huelle.style.left).toBe("0px");
      const zuBtn = [...huelle.querySelectorAll("button")].find((b) => b.textContent === "Aufs Board")!;
      await act(async () => zuBtn.click());
      expect(document.body.querySelector(".latex-huelle")).toBeNull();

      // Mode 2: switch to 2, unfolds directly left of the PDF tile inside the board world.
      const m2 = [...box.querySelectorAll<HTMLButtonElement>(".latex-oeffnen .auswahl button")][1];
      await act(async () => m2.click());
      expect(m2.getAttribute("aria-pressed")).toBe("true");
      await act(async () => box.querySelector<HTMLButtonElement>(".latex-oeffnen > button")!.click());
      expect(geheZu).not.toHaveBeenCalled();
      const aufgeklappt = box.querySelector<HTMLElement>(".latex-aufgeklappt")!;
      expect(aufgeklappt).not.toBeNull();
      const flaeche2 = aufgeklappt.querySelector<HTMLElement>("[data-testid='latex-arbeitsflaeche']")!;
      expect(flaeche2.getAttribute("data-pfad")).toBe("/uni/Optik/blatt-1.tex");
      expect(flaeche2.getAttribute("data-ansicht")).toBe("editor");
      expect(aufgeklappt.style.width).toBe(k("pt").style.width);
      expect(parseFloat(aufgeklappt.style.left)).toBe(parseFloat(k("pt").style.left) - parseFloat(k("pt").style.width));
      const latexZu = [...aufgeklappt.querySelectorAll("button")].find((b) => b.textContent === "LaTeX zu")!;
      await act(async () => latexZu.click());
      expect(box.querySelector(".latex-aufgeklappt")).toBeNull();
    } finally {
      window.removeEventListener(DATEI_OEFFNEN, beimOeffnen);
    }
  });

  /** Opens the workspace of a tile `id` in `modus` and returns its overlay. */
  const oeffne = async (modus: 1 | 2, id: string, weitere: BrettLiegend[] = []) => {
    const tex = datei(`01TEX${id}`, "Optik/blatt.tex");
    const pdf = datei(`01PDF${id}`, "Optik/blatt.pdf");
    vaults.dateien = { v1: [pdf, tex] };
    await zeige([pdfKachel(id, pdf.kennung), ...weitere]);
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    await act(async () => box.querySelectorAll<HTMLButtonElement>(".latex-oeffnen .auswahl button")[modus - 1].click());
    await act(async () => box.querySelector<HTMLButtonElement>(".latex-oeffnen > button")!.click());
    return document.body.querySelector<HTMLElement>(modus === 1 ? ".latex-huelle" : ".latex-aufgeklappt")!;
  };
  const schliesse = async (huelle: HTMLElement, modus: 1 | 2) => {
    const knopf = [...huelle.querySelectorAll("button")].find((b) => b.textContent === (modus === 1 ? "Aufs Board" : "LaTeX zu"))!;
    await act(async () => knopf.click());
    await act(async () => new Promise((r) => setTimeout(r, 0)));
  };

  it.each([1, 2] as const)("keeps keys, clicks and the context menu of the editor from the board (mode %i)", async (modus) => {
    const huelle = await oeffne(modus, "tasten");
    const editor = huelle.querySelector<HTMLElement>(".cm-content")!;
    const welt = box.querySelector<HTMLElement>(".brett-welt")!;
    const vorher = welt.style.transform;
    for (const t of [{ key: "z" }, { key: "-" }, { key: "+" }, { key: "=" }, { key: "0" }, { key: "ArrowLeft" }, { key: "Delete" }, { key: "z", ctrlKey: true }]) {
      const ev = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...t });
      await act(async () => void editor.dispatchEvent(ev));
      expect(ev.defaultPrevented, t.key).toBe(false);
    }
    expect(welt.style.transform).toBe(vorher);
    const rechts = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    await act(async () => void huelle.querySelector("[data-testid='latex-arbeitsflaeche']")!.dispatchEvent(rechts));
    expect(rechts.defaultPrevented).toBe(false);

    const abgefangen = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    abgefangen.preventDefault();
    await act(async () => void document.dispatchEvent(abgefangen));
    expect(huelle.isConnected).toBe(true);
    // Escape on a control of the workspace still closes it.
    await act(async () => void huelle.querySelector("button")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(huelle.isConnected).toBe(false);
  });

  it.each([1, 2] as const)("puts the last green build into the tile's PDF on closing, and only that (mode %i)", async (modus) => {
    // Without a green build nothing is written.
    await schliesse(await oeffne(modus, "zu"), modus);
    expect(vaults.latexExport).not.toHaveBeenCalled();

    // Built from another main file: not this PDF's content.
    let huelle = await oeffne(modus, "zu");
    await act(async () => latexCallbacks.onPdfNeu?.("anderes.tex"));
    await schliesse(huelle, modus);
    expect(vaults.latexExport).not.toHaveBeenCalled();

    huelle = await oeffne(modus, "zu");
    await act(async () => latexCallbacks.onPdfNeu?.("blatt.tex"));
    const gelesen = vaults.dateiLesen.mock.calls.length;
    await schliesse(huelle, modus);
    expect(vaults.latexExport).toHaveBeenCalledExactlyOnceWith({ pfad: "/uni/Optik/blatt.tex", hauptdatei: "blatt.tex", zielPfad: "/uni/Optik/blatt.pdf" });
    expect(pdfCacheUngueltig).toHaveBeenCalledWith("datei:v1:01PDFzu");
    expect(vaults.dateiLesen.mock.calls.length).toBe(gelesen + 1);

    // A failed write is said, not swallowed.
    vaults.latexExport.mockImplementation(() => {
      throw new Error("Platte voll");
    });
    huelle = await oeffne(modus, "zu");
    await act(async () => latexCallbacks.onPdfNeu?.("blatt.tex"));
    await schliesse(huelle, modus);
    expect(k("zu").querySelector("[role=alert]")?.textContent).toContain("Platte voll");
  });

  it("moves neighbours out of the unfolded editor in mode 2 and back when it closes", async () => {
    const px = (n: HTMLElement, s: "left" | "top" | "width" | "height") => parseFloat(n.style[s]) || 0;
    for (const [name, s] of [["offsetLeft", "left"], ["offsetTop", "top"], ["offsetWidth", "width"], ["offsetHeight", "height"]] as const) {
      vi.spyOn(HTMLElement.prototype, name, "get").mockImplementation(function (this: HTMLElement) {
        return px(this, s);
      });
    }
    // Left of the tile (100…600 px): one in the editor's room, one far away.
    const nachbar = (id: string, x: number) => ({ ...pdfKachel(id, `01PDF${id}`), x, b: 30, h: 30 }) as BrettLiegend;
    const huelle = await oeffne(2, "mitte", [nachbar("nah", -30), nachbar("fern", -200)]);
    const kiste = (n: HTMLElement) => ({ l: px(n, "left"), o: px(n, "top"), r: px(n, "left") + px(n, "width"), u: px(n, "top") + px(n, "height") });
    const [a, b] = [kiste(k("nah")), kiste(huelle)];
    expect(a.r <= b.l || b.r <= a.l || a.u <= b.o || b.u <= a.o).toBe(true);
    expect(px(k("mitte"), "left")).toBe(100);
    expect(px(k("fern"), "left")).toBe(-2000);
    await schliesse(huelle, 2);
    expect(px(k("nah"), "left")).toBe(-300);
    expect(px(k("nah"), "top")).toBe(100);
  });

  it("refreshes the PDF tile on mode 2 build preview and invalidates cache on export", async () => {
    const tex = datei("01TEX0000000000000000000003", "Optik/blatt-3.tex");
    const pdf = datei("01PDFTEX0000000000000000003", "Optik/blatt-3.pdf");
    vaults.dateien = { v1: [pdf, tex] };
    await zeige([pdfKachel("pt3", pdf.kennung)]);
    await act(async () => new Promise((r) => setTimeout(r, 0)));

    expect(vaults.dateiLesen).toHaveBeenCalledTimes(1);
    expect(vaults.notizenLesen).toHaveBeenCalledTimes(1);

    const m2 = [...box.querySelectorAll<HTMLButtonElement>(".latex-oeffnen .auswahl button")][1];
    await act(async () => m2.click());
    await act(async () => box.querySelector<HTMLButtonElement>(".latex-oeffnen > button")!.click());

    // Live build preview in mode 2 switches tile to latex_pdf_lesen without vault note writes.
    await act(async () => latexCallbacks.onPdfNeu?.("blatt-3.tex"));
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    expect(vaults.latexPdfLesen).toHaveBeenCalledWith({ pfad: "/uni/Optik/blatt-3.tex", hauptdatei: "blatt-3.tex" });
    expect(vaults.notizenLesen).toHaveBeenCalledTimes(1);

    // Export invalidates the vault PDF cache and reloads the vault PDF with notes enabled again.
    await act(async () => latexCallbacks.onDateienNeu?.());
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    expect(pdfCacheUngueltig).toHaveBeenCalledWith(`datei:v1:${pdf.kennung}`);
    expect(vaults.dateiLesen).toHaveBeenCalledTimes(2);
    expect(vaults.notizenLesen).toHaveBeenCalledTimes(2);
  });

  it("caches kachelDatei and .tex lookup across 5 PDF tiles, culling remounts and DATEIEN_GEAENDERT (Karte 3302)", async () => {
    const pdfs = [1, 2, 3, 4, 5].map((i) => datei(`01PDFBATCH000000000000000${i}`, `Optik/blatt-${i}.pdf`));
    const tex1 = datei("01TEXBATCH0000000000000001", "Optik/blatt-1.tex");
    vaults.dateien = { v1: [...pdfs, tex1] };
    const kacheln = pdfs.map((d, i) => ({ ...pdfKachel(`bp${i + 1}`, d.kennung), x: 10 + i * 2 }));

    // Initial parallel mount of 5 PDF tiles: 0 dateien_baum calls, 1 deduplicated brett_dateien("tex") call.
    await zeige(kacheln);
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    expect(vaults.dateienBaumAufrufe).toHaveBeenCalledTimes(0);
    expect(vaults.brettDateienAufrufe).toHaveBeenCalledTimes(1);
    expect(vaults.brettDateienAufrufe).toHaveBeenCalledWith({ vault: "v1", cortex: null, art: "tex" });
    expect(vaults.kachelDateiAufrufe).toHaveBeenCalledTimes(5);
    expect(box.querySelectorAll(".latex-oeffnen")).toHaveLength(1);
    expect(box.querySelector('.latex-oeffnen[data-fuer="bp1"]')).not.toBeNull();

    // Viewport-culling unmount and remount: 0 additional brett_dateien and brett_kachel_datei calls.
    await zeige([]);
    await zeige(kacheln);
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    expect(vaults.dateienBaumAufrufe).toHaveBeenCalledTimes(0);
    expect(vaults.brettDateienAufrufe).toHaveBeenCalledTimes(1);
    expect(vaults.kachelDateiAufrufe).toHaveBeenCalledTimes(5);
    expect(box.querySelector('.latex-oeffnen[data-fuer="bp1"]')).not.toBeNull();

    // DATEIEN_GEAENDERT invalidates both caches so the next remount picks up a newly synced .tex sibling.
    const tex2 = datei("01TEXBATCH0000000000000002", "Optik/blatt-2.tex");
    vaults.dateien = { v1: [...pdfs, tex1, tex2] };
    window.dispatchEvent(new Event(DATEIEN_GEAENDERT));
    await zeige([]);
    await zeige(kacheln);
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    expect(vaults.dateienBaumAufrufe).toHaveBeenCalledTimes(0);
    expect(vaults.brettDateienAufrufe).toHaveBeenCalledTimes(2);
    expect(vaults.kachelDateiAufrufe).toHaveBeenCalledTimes(10);
    expect(box.querySelectorAll(".latex-oeffnen")).toHaveLength(2);
    expect(box.querySelector('.latex-oeffnen[data-fuer="bp2"]')).not.toBeNull();
  });
});
