// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { PdfAusschnitt, PdfSprung } from "../ansichten/PdfFenster";
import { pdfLeiste, RAND_KEY, zeigeBlockQuelle } from "../brett/pdf-leiste";
import { tutorBrett } from "../brett/seite";
import { appZustand } from "../buehne/zustand";
import { hoereVorlagen, setzeTutorAnfragenZurueck } from "./anfrage";
import { TutorSeite } from "./TutorSeite";

const STAND = { id: "B1", titel: "Gauß", elemente: [], fremde: [], verbindungen: [], gemeldet: [], schritte: [] };
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (befehl: string, args?: Record<string, unknown>) => {
    if (befehl === "brett_wache" || befehl === "wb_protokoll") return null;
    if (befehl === "whiteboards_liste") return [{ id: "B1", titel: "Gauß", cortex: "09-Theoretische Physik III", zuletzt: "" }];
    if (befehl === "wb_verlauf") return [];
    if (befehl === "dateien_vaults") return [{ id: "V1", name: "Drive", pfad: "/drive" }, { id: "V2", name: "Laptop", pfad: null }];
    if (befehl === "dateien_baum") return { dateien: DATEIEN, ordner: [], cortex: [], verschieben: [] };
    if (befehl === "quelle_ort") {
      const d = DATEIEN.find((x) => x.kennung === (neu.get(args?.datei as string) ?? args?.datei));
      return { pfad: d?.pfad ?? "", vault: d && "V1", datei: d, da: !!d?.da };
    }
    if (befehl === "datei_neu_zuordnen") return void neu.set(args?.von as string, args?.datei as string);
    if (befehl === "begleit_brett") return { id: "BG", titel: "PDF-Board · Blatt 1", cortex: "Optik" };
    if (befehl === "dateien_text_lesen") return "# Gaußsches Gesetz\n\nFluss durch eine geschlossene Fläche.";
    if (befehl === "brett_lesen" || befehl === "brett_anhaengen") return STAND;
    throw `unbekannter Befehl ${befehl}`;
  }),
}));
const neu = new Map<string, string>();
const datei = (pfad: string, cortex: string | null, da = true) => ({ kennung: `K:${pfad}`, pfad, art: null, cortex, herkunft: null, da });
const DATEIEN = [
  datei("T3/Skriptum.pdf", "09-Theoretische Physik III"),
  datei("T3/Notiz.md", "09-Theoretische Physik III"),
  datei("T3/Kommt noch.pdf", "09-Theoretische Physik III", false),
  datei("Optik/Blatt 1.PDF", "Optik"),
];
// pdf.js is tested in ansichten/; here only what the sidebar hands the PDF and takes from it.
let lege: ((s: PdfAusschnitt, p: { x: number; y: number } | null) => void) | undefined;
let fenster: Record<string, unknown> = {};
vi.mock("../ansichten/PdfFenster", () => ({
  PdfFenster: ({ datei, seite, sprung, onAusschnitt, kennung, cortex, brett, kopf }: { datei: string; seite: number; sprung?: PdfSprung | null; onAusschnitt?: typeof lege; kennung?: string; cortex?: string; brett?: string; kopf?: ReactNode }) => {
    lege = onAusschnitt;
    fenster = { kennung, cortex, brett };
    return (
      <>
        <p data-testid="pdf" data-rahmen={JSON.stringify(sprung?.markiere?.bereich ?? null)}>
          {datei} S. {sprung?.seite ?? seite}
        </p>
        {kopf}
      </>
    );
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SKRIPT = "T3/Skriptum.pdf";
const log = () =>
  vi
    .mocked(invoke)
    .mock.calls.filter((c) => c[0] === "wb_protokoll")
    .map((c) => (c[1] as { ereignis: Record<string, unknown> }).ereignis)
    // What he did can be taken back later (`wb_zug`, WB1b); this test is about the PDF lines.
    .filter((e) => e.art !== "wb_zug");

describe("PDF-Seitenleiste der Seite Tutor (0.6, A8)", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  async function aufbauen() {
    root = createRoot(ziel);
    await act(async () => root.render(<TutorSeite />));
  }
  beforeEach(async () => {
    localStorage.clear();
    pdfLeiste.leere();
    tutorBrett.setze(null);
    vi.mocked(invoke).mockClear();
    lege = undefined;
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    await aufbauen();
  });
  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
    tutorBrett.setze(null);
    setzeTutorAnfragenZurueck();
  });

  const seite = () => ziel.querySelector(".tutor-whiteboard")!;
  const knopf = (text: string) => [...ziel.querySelectorAll<HTMLButtonElement>(".wb-pdf button")].find((b) => b.textContent === text || b.getAttribute("aria-label") === text)!;
  // No tab at the edge any more (3. 12.): the folder beside the plus in the head opens and closes the bar.
  const reiter = () => ziel.querySelector<HTMLButtonElement>('.wb-kopf button[aria-label="Dateien"]')!;
  const pdf = () => ziel.querySelector("[data-testid=pdf]");

  it("opens the only PDF of the cortex at once when he clicks the tab (point 10)", async () => {
    await act(async () => tutorBrett.setze({ art: "brett", brett: "B1", titel: "Gauß" }));
    await act(async () => reiter().click());
    await act(() => vi.waitFor(() => expect(pdf()!.textContent).toBe("T3/Skriptum.pdf S. 1")));
    expect(ziel.querySelector(".wb-pdf-wahl")).toBeNull();
    // Reading in the bar is no work: it does not hold back the tutor (`vorrang.ts`).
    expect(ziel.querySelector(".wb-pdf")!.hasAttribute("data-ruhig")).toBe(true);
  });

  it("is nothing until he opens it with the folder in the head, and offers his PDFs when none was shown yet (point 10)", async () => {
    expect(ziel.querySelector(".wb-pdf")).toBeNull();
    expect(seite().classList.contains("pdf-offen")).toBe(false);
    expect(reiter().getAttribute("aria-pressed")).toBe("false");
    expect(pdfLeiste.da()).toBe(true);
    await act(async () => reiter().click());
    expect(reiter().getAttribute("aria-pressed")).toBe("true");
    expect(seite().classList.contains("pdf-offen")).toBe(true);
    // No whiteboard, no cortex: every PDF that is on this device, of the vaults that are here.
    const wahl = () => [...ziel.querySelectorAll<HTMLButtonElement>(".wb-pdf-wahl button")];
    await act(() => vi.waitFor(() => expect(wahl().map((b) => b.textContent)).toEqual(["T3/Skriptum.pdf", "T3/Notiz.md", "Optik/Blatt 1.PDF"])));
    expect(vi.mocked(invoke).mock.calls.filter((c) => c[0] === "dateien_baum")).toEqual([["dateien_baum", { vault: "V1" }]]);
    expect(log()).toEqual([]);
    await act(async () => wahl()[2].click());
    expect(pdf()!.textContent).toBe("Optik/Blatt 1.PDF S. 1");
    // A PDF of his Dateien has a fixed ID: `datei`, not `quelle`; without a whiteboard the cortex of the file.
    const blatt = { datei: "K:Optik/Blatt 1.PDF", cortex: "Optik" };
    expect(log()).toEqual([
      { art: "wb_pdf_geoeffnet", ...blatt },
      { art: "wb_pdf_seite", seite: 1, wer: "ich", ...blatt },
    ]);
    // On the empty page the file brings its own board (WBB3), and lies beside it.
    await act(() => vi.waitFor(() => expect(fenster).toEqual({ kennung: "K:Optik/Blatt 1.PDF", cortex: "Optik", brett: "BG" })));
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("begleit_brett", { datei: "K:Optik/Blatt 1.PDF" });
    // Beside a whiteboard "Anderes PDF" offers the PDFs of its cortex.
    await act(async () => tutorBrett.setze({ art: "brett", brett: "B1", titel: "Gauß" }));
    // The PDF belongs to the board it was opened beside, so it closes; the folder brings it back.
    await act(async () => reiter().click());
    const vorher = log().length;
    await act(async () => knopf("Anderes PDF").click());
    await act(() => vi.waitFor(() => expect(wahl().map((b) => b.textContent)).toEqual(["T3/Skriptum.pdf", "T3/Notiz.md"])));
    await act(async () => wahl()[0].click());
    expect(pdf()!.textContent).toBe("T3/Skriptum.pdf S. 1");
    expect(wahl()).toEqual([]);
    // Beside the whiteboard every line carries it (point 34), also what he draws into the PDF.
    const skript = { datei: "K:T3/Skriptum.pdf", brett: "B1", cortex: "09-Theoretische Physik III" };
    expect(log().slice(vorher)).toEqual([
      { art: "wb_pdf_geoeffnet", ...skript },
      { art: "wb_pdf_seite", seite: 1, wer: "ich", ...skript },
    ]);
    await act(() => vi.waitFor(() => expect(fenster).toEqual({ kennung: "K:T3/Skriptum.pdf", cortex: "09-Theoretische Physik III", brett: "B1" })));
    // Shown again by its path alone (the tutor, a tile), it keeps its fixed ID; so does the tab after a restart.
    await act(async () => pdfLeiste.zeige("T3/Skriptum.pdf", 7, "tutor"));
    expect(log().at(-1)).toEqual({ art: "wb_pdf_seite", seite: 7, wer: "tutor", ...skript });
    pdfLeiste.leere();
    expect(pdfLeiste.zustand().pdf).toMatchObject({ kennung: "K:T3/Skriptum.pdf", cortex: "09-Theoretische Physik III" });
    act(() => root.unmount());
    expect(pdfLeiste.da()).toBe(false);
    root = createRoot(ziel);
  });

  it("opens at the page the tutor shows, and the tab brings the PDF back, also after a restart (point 28)", async () => {
    await act(async () => pdfLeiste.zeige(SKRIPT, 42, "tutor"));
    expect(pdf()!.textContent).toBe(`${SKRIPT} S. 42`);
    // One row (F46): the sidebar's switches end the PDF's bar, its name is their tooltip.
    expect(ziel.querySelector(".wb-pdf-kopf")).toBeNull();
    expect(knopf("Anderes PDF").title).toBe("Anderes PDF (offen: Skriptum.pdf)");
    // Where he reads goes out with the board; here the PDF is mocked, so only the log.
    expect(appZustand().ansicht).not.toBe("tutor");
    expect(log()).toEqual([
      { art: "wb_pdf_geoeffnet", quelle: SKRIPT },
      { art: "wb_pdf_seite", seite: 42, wer: "tutor", quelle: SKRIPT },
    ]);
    // The same PDF at another page is no new opening.
    await act(async () => pdfLeiste.zeige(SKRIPT, 43, "tutor"));
    expect(pdf()!.textContent).toBe(`${SKRIPT} S. 43`);
    expect(log().filter((e) => e.art === "wb_pdf_geoeffnet")).toHaveLength(1);

    await act(async () => knopf("Schließen").click());
    expect(pdf()).toBeNull();
    await act(async () => reiter().click());
    expect(pdf()!.textContent).toBe(`${SKRIPT} S. 43`);
    expect(log().filter((e) => e.art === "wb_pdf_geoeffnet")).toHaveLength(2);

    act(() => root.unmount());
    pdfLeiste.leere();
    await aufbauen();
    expect(pdf()).toBeNull();
    await act(async () => reiter().click());
    expect(pdf()!.textContent).toBe(`${SKRIPT} S. 43`);
  });

  it("moves from right to left and stays there (point 27)", async () => {
    await act(async () => reiter().click());
    expect(seite().classList.contains("pdf-rechts")).toBe(true);
    await act(async () => knopf("Nach links").click());
    expect(seite().classList.contains("pdf-links")).toBe(true);
    expect(localStorage.getItem(RAND_KEY)).toBe("links");
    act(() => root.unmount());
    pdfLeiste.leere();
    await aufbauen();
    expect(seite().classList.contains("pdf-links")).toBe(true);
    await act(async () => reiter().click());
    expect(knopf("Nach rechts")).toBeDefined();
  });

  it("lays a framed place on the whiteboard as a tile and logs it with board and cortex (point 10)", async () => {
    await act(async () => pdfLeiste.zeige(SKRIPT, 42, "tutor"));
    // Without a whiteboard there is nothing to lay it on.
    expect(lege).toBeUndefined();
    await act(async () => tutorBrett.setze({ art: "brett", brett: "B1", titel: "Gauß" }));
    // A PDF the tutor showed by its path has no fixed ID; what he draws into it still names board and cortex.
    await act(() => vi.waitFor(() => expect(fenster).toEqual({ kennung: undefined, cortex: "09-Theoretische Physik III", brett: "B1" })));
    await act(() => vi.waitFor(() => expect(ziel.querySelector(".brett-raum.schreibbar")).not.toBeNull()));
    vi.mocked(invoke).mockClear();
    const vorgelegt: [string, string | undefined][] = [];
    hoereVorlagen((t, k) => vorgelegt.push([t, k]));
    await act(async () => lege!({ seite: 42, bereich: { x: 0.1, y: 0.2, b: 0.5, h: 0.25 }, text: "Gauß", format: Math.SQRT2 }, null));
    await act(() => vi.waitFor(() => expect(log()).toHaveLength(1)));
    const gelegt = vi.mocked(invoke).mock.calls.find((c) => c[0] === "brett_anhaengen")![1] as { id: string; ereignis: { element: Record<string, unknown> } };
    expect(gelegt.id).toBe("B1");
    expect(gelegt.ereignis).toMatchObject({ art: "brett_lege", wer: "ich", element: { art: "ausschnitt", quelle: SKRIPT, seite: 42, bereich: { x: 0.1, y: 0.2, b: 0.5, h: 0.25 }, text: "Gauß" } });
    expect(log()).toEqual([{ art: "wb_pdf_ausschnitt", seite: 42, kachel: gelegt.ereignis.element.id, quelle: SKRIPT, brett: "B1", cortex: "09-Theoretische Physik III" }]);
    // Prepares a question about the dragged paragraph/cut-out right away (0.7, I5).
    expect(vorgelegt).toEqual([["Zu „Gauß“: ", gelegt.ereignis.element.id as string]]);
  });

  it("shows the PDF again after choosing a Markdown file when the tutor calls pdfLeiste.zeige (0.7, I3)", async () => {
    await act(async () => tutorBrett.setze({ art: "brett", brett: "B1", titel: "Gauß" }));
    await act(async () => pdfLeiste.zeige(SKRIPT, 1, "tutor"));
    expect(pdf()!.textContent).toBe(`${SKRIPT} S. 1`);
    const vorherLog = log().length;

    await act(async () => knopf("Anderes PDF").click());
    const feld = ziel.querySelector<HTMLInputElement>('input[type="search"]')!;
    expect(feld).not.toBeNull();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(feld, "notiz");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const wahl = () => [...ziel.querySelectorAll<HTMLButtonElement>(".wb-pdf-wahl button")];
    await act(() => vi.waitFor(() => expect(wahl().map((b) => b.textContent)).toEqual(["T3/Notiz.md"])));
    await act(async () => wahl()[0].click());

    await act(() => vi.waitFor(() => expect(ziel.querySelector(".wb-pdf-md")?.textContent).toContain("Fluss durch eine geschlossene Fläche.")));
    expect(ziel.querySelector(".wb-pdf-name")?.textContent).toBe("Notiz.md");
    expect(ziel.querySelector(".wb-pdf-blatt")?.hasAttribute("hidden")).toBe(true);
    expect(log()).toHaveLength(vorherLog);

    // "Anderes PDF" returns from Markdown back to the search.
    await act(async () => knopf("Anderes PDF").click());
    expect(ziel.querySelector('input[type="search"]')).not.toBeNull();
    expect(ziel.querySelector(".wb-pdf-md")).toBeNull();

    // Choosing the Markdown file again, then the tutor shows a PDF page: the PDF returns.
    const feld2 = ziel.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(feld2, "notiz");
      feld2.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(() => vi.waitFor(() => expect(wahl().map((b) => b.textContent)).toEqual(["T3/Notiz.md"])));
    await act(async () => wahl()[0].click());
    await act(() => vi.waitFor(() => expect(ziel.querySelector(".wb-pdf-md")).not.toBeNull()));

    await act(async () => pdfLeiste.zeige(SKRIPT, 7, "tutor"));
    expect(ziel.querySelector(".wb-pdf-md")).toBeNull();
    expect(ziel.querySelector(".wb-pdf-blatt")?.hasAttribute("hidden")).toBe(false);
    expect(pdf()!.textContent).toBe(`${SKRIPT} S. 7`);
  });

  it("closes the script of one whiteboard when another opens, not when the first board comes (test Z2, Z-E7)", async () => {
    // Opened on the empty page, the PDF stays when his question makes a board.
    await act(async () => pdfLeiste.zeige(SKRIPT, 3, "ich"));
    await act(async () => tutorBrett.setze({ art: "brett", brett: "B1", titel: "Gauß" }));
    expect(pdf()!.textContent).toBe(`${SKRIPT} S. 3`);
    // The same board again (renamed): still there.
    await act(async () => tutorBrett.setze({ art: "brett", brett: "B1", titel: "Gauß neu" }));
    expect(pdf()).not.toBeNull();
    // Another whiteboard, after a lesson or from the overview: the old script is not its own.
    await act(async () => tutorBrett.setze({ art: "brett", brett: "B2", titel: "Wellen" }));
    expect(pdf()).toBeNull();
    expect(reiter().getAttribute("aria-pressed")).toBe("false");
  });

  it("is a narrow column as in the design, not a third of the whiteboard (test Z2, Z-E7)", () => {
    const css = readFileSync("src/tutor/tutor-seite.css", "utf8");
    const m = /--wb-pdf:\s*clamp\((\d+)px,\s*([\d.]+)vw,\s*(\d+)px\)/.exec(css);
    expect(m).not.toBeNull();
    const breite = (fenster: number) => Math.min(Math.max(Number(m![1]), (Number(m![2]) / 100) * fenster), Number(m![3]));
    // The design: 204 of 760 px, a good quarter. The tester saw 720 px.
    for (const fenster of [1280, 1600, 1920]) expect(breite(fenster) / fenster).toBeLessThanOrEqual(0.28);
    // At 800 × 600 the board keeps most of the window.
    expect(800 - breite(800)).toBeGreaterThanOrEqual(520);
  });

  it("follows a block's PDF page and section, and opens a Markdown note framed on the right (0.7, Z3-A, point 4)", async () => {
    await act(async () => tutorBrett.setze({ art: "brett", brett: "B1", titel: "Gauß" }));
    // Sidebar stood on page 21 without a frame; block names page 24 and a section -> jumps and frames.
    await act(async () => pdfLeiste.zeige(SKRIPT, 21, "tutor"));
    expect(pdf()!.textContent).toBe(`${SKRIPT} S. 21`);
    const vorherLog = log().length;
    await act(async () => void (await zeigeBlockQuelle({ datei: "K:T3/Skriptum.pdf", seite: 24, abschnitt: "Gaußsches Gesetz" })));
    expect(pdf()!.textContent).toBe(`${SKRIPT} S. 24`);
    expect(pdfLeiste.zustand().pdf?.markiere?.text).toBe("Gaußsches Gesetz");
    // Syncing from a block's source does not log a fake tutor page-turn.
    expect(log()).toHaveLength(vorherLog);
    // Already on page 24 with a core line frame: block source keeps that finer mark.
    await act(async () => pdfLeiste.zeige(SKRIPT, 24, "tutor", { text: "Exakte Zeile aus dem Skriptum" }, { kennung: "K:T3/Skriptum.pdf", cortex: "09-Theoretische Physik III" }));
    await act(async () => void (await zeigeBlockQuelle({ datei: "K:T3/Skriptum.pdf", seite: 24, abschnitt: "Gaußsches Gesetz" })));
    expect(pdfLeiste.zustand().pdf?.markiere?.text).toBe("Exakte Zeile aus dem Skriptum");
    // A Markdown note as source opens on the right and frames the matching section.
    await act(async () => void (await zeigeBlockQuelle({ datei: "K:T3/Notiz.md", abschnitt: "Gaußsches Gesetz" })));
    await act(() => vi.waitFor(() => expect(ziel.querySelector(".wb-pdf-md")?.textContent).toContain("Fluss durch eine geschlossene Fläche.")));
    expect(ziel.querySelector(".wb-pdf-name")?.textContent).toBe("Notiz.md");
    expect(ziel.querySelector(".wb-notiz-marke")?.textContent).toContain("Gaußsches Gesetz");
  });

  it("returns to the open PDF on first Escape inside 'Anderes PDF' and closes only on second Escape (Alessio 16. 12.)", async () => {
    await act(async () => pdfLeiste.zeige(SKRIPT, 2, "ich"));
    expect(pdf()).not.toBeNull();
    const wechseln = ziel.querySelector<HTMLButtonElement>('button[aria-label="Anderes PDF"]')!;
    await act(async () => wechseln.click());
    expect(ziel.querySelector(".wb-pdf-liste")).not.toBeNull();

    // First Escape closes only the "Anderes PDF" picker; the open PDF stays visible!
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(ziel.querySelector(".wb-pdf-liste")).toBeNull();
    expect(pdf()).not.toBeNull();
    expect(pdfLeiste.zustand().offen).toBe(true);

    // Second Escape closes the PDF sidebar.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(pdfLeiste.zustand().offen).toBe(false);
  });

  it("does not close the PDF sidebar on Escape while pin selection mode (.pdf-pin-hinweis) is active (0.8.89, #3122)", async () => {
    await act(async () => pdfLeiste.zeige(SKRIPT, 2, "ich"));
    const blatt = ziel.querySelector(".wb-pdf-blatt")!;
    const hinweis = document.createElement("div");
    hinweis.className = "pdf-pin-hinweis";
    blatt.append(hinweis);

    // First Escape yields to the PDF viewer's pin selection mode instead of closing the sidebar.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(pdfLeiste.zustand().offen).toBe(true);

    // Once pin mode ends, Escape closes the sidebar normally.
    hinweis.remove();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(pdfLeiste.zustand().offen).toBe(false);
  });

  it("frames the exact rectangle of a formula, also over a coarser mark (WBB3)", async () => {
    await act(async () => tutorBrett.setze({ art: "brett", brett: "B1", titel: "Gauß" }));
    await act(async () => pdfLeiste.zeige(SKRIPT, 24, "tutor", { text: "Zeile" }, { kennung: "K:T3/Skriptum.pdf" }));
    const bereich = { x: 0.1, y: 0.2, b: 0.5, h: 0.05 };
    await act(async () => void (await zeigeBlockQuelle({ datei: "K:T3/Skriptum.pdf", seite: 24, bereich }, true)));
    expect(pdf()!.getAttribute("data-rahmen")).toBe(JSON.stringify(bereich));
  });

  it("says so when the file of a formula is gone, and assigns it anew once (WBB3)", async () => {
    await act(async () => tutorBrett.setze({ art: "brett", brett: "B1", titel: "Gauß" }));
    const quelle = { datei: "K:T3/Kommt noch.pdf", seite: 9 };
    // A block that only plays along stays quiet; a click says what is missing.
    await act(async () => zeigeBlockQuelle(quelle));
    expect(ziel.querySelector(".wb-pdf")).toBeNull();
    await act(async () => zeigeBlockQuelle(quelle, true));
    expect(ziel.querySelector(".wb-pdf-fehlt")?.textContent).toContain("Kommt noch.pdf");
    await act(async () => ziel.querySelector<HTMLButtonElement>(".wb-pdf-fehlt button")!.click());
    const wahl = () => [...ziel.querySelectorAll<HTMLButtonElement>(".wb-pdf-wahl button")];
    await act(() => vi.waitFor(() => expect(wahl().length).toBeGreaterThan(0)));
    await act(async () => wahl()[0].click());
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("datei_neu_zuordnen", { von: "K:T3/Kommt noch.pdf", datei: "K:T3/Skriptum.pdf" });
    await act(() => vi.waitFor(() => expect(pdf()?.textContent).toBe("T3/Skriptum.pdf S. 9")));
    expect(pdfLeiste.zustand().fehlt).toBeNull();
  });

  it("keeps the open PDF and its place when the picker opens from anywhere (WBB3)", async () => {
    await act(async () => pdfLeiste.zeige(SKRIPT, 7, "ich"));
    await act(async () => pdfLeiste.oeffnePicker());
    expect(ziel.querySelector(".wb-pdf-liste")).not.toBeNull();
    expect(pdfLeiste.zustand().pdf).toMatchObject({ datei: SKRIPT, seite: 7 });
    await act(async () => pdfLeiste.schliessePicker());
    expect(ziel.querySelector(".wb-pdf-liste")).toBeNull();
    expect(pdf()!.textContent).toBe(`${SKRIPT} S. 7`);
  });
});
