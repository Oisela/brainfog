// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { lektionFenster } from "../brett/lektion";
import { pdfLeiste } from "../brett/pdf-leiste";
import { tutorBrett } from "../brett/seite";
import { meldePdf } from "../buehne/zustand";
import { hoereTutorAnfragen, setzeTutorAnfragenZurueck, type TutorAnfrage } from "./anfrage";
import { begleitKontext, fragZurStelle, frageText, lektionAusStelle, oeffneBegleitBoard } from "./begleit";
import { oeffneGespeichertesBrett } from "./einstieg";
import { tutorFund } from "./frei/tutorFund";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));
vi.mock("./einstieg", () => ({ oeffneGespeichertesBrett: vi.fn() }));

const PDF = "T3/Skriptum.pdf";
const NOTIZ = { vault: "V1", datei: { kennung: "N1", pfad: "T3/Gauß.md", art: null, cortex: "T3", herkunft: null, da: true } };
const BEREICH = { x: 0.1, y: 0.2, b: 0.4, h: 0.1 };

describe("Lernen neben einer Datei (0.9, WBB3)", () => {
  let gefragt: TutorAnfrage[];
  beforeEach(() => {
    localStorage.clear();
    tutorBrett.setze(null);
    pdfLeiste.leere();
    pdfLeiste.melde(true);
    meldePdf(null);
    setzeTutorAnfragenZurueck();
    gefragt = [];
    vi.mocked(invoke).mockReset().mockImplementation(async (b) => (b === "begleit_brett" ? { id: "BG", titel: "PDF-Board · Skriptum", cortex: "T3" } : b === "whiteboards_liste" ? [] : null));
    vi.mocked(oeffneGespeichertesBrett).mockReset().mockImplementation(async (b) => tutorBrett.setze({ art: "brett", brett: b.id, titel: b.titel }));
  });

  it("opens the companion board with the PDF beside it, and a second time leaves both as they are", async () => {
    // The PDF of another board closes with that board; the wanted one must still be open afterwards.
    tutorBrett.setze({ art: "brett", brett: "B1", titel: "Gauß" });
    pdfLeiste.zeige("Optik/Blatt.pdf", 3, "ich");
    const geheZu = vi.fn();
    await oeffneBegleitBoard({ pfad: PDF, kennung: "P1", cortex: "T3" }, geheZu);
    expect(invoke).toHaveBeenCalledWith("begleit_brett", { datei: "P1" });
    expect(pdfLeiste.zustand()).toMatchObject({ offen: true, pdf: { datei: PDF, seite: 1, kennung: "P1" } });
    pdfLeiste.zeige(PDF, 12, "ich");
    await oeffneBegleitBoard({ pfad: PDF, kennung: "P1", cortex: "T3" }, geheZu);
    expect(oeffneGespeichertesBrett).toHaveBeenCalledTimes(1);
    expect(geheZu).toHaveBeenCalledTimes(1);
    expect(pdfLeiste.zustand().pdf?.seite).toBe(12);
  });

  it("opens a note beside its board and hands on what the core refuses", async () => {
    await oeffneBegleitBoard({ pfad: NOTIZ.datei.pfad, kennung: "N1", notiz: NOTIZ });
    expect(pdfLeiste.zustand().notiz?.datei.kennung).toBe("N1");
    vi.mocked(invoke).mockRejectedValueOnce("zurückgehalten");
    await expect(oeffneBegleitBoard({ pfad: PDF })).rejects.toBe("zurückgehalten");
  });

  it("tells the tutor the file, the page he reads and the place, until he turns the page", () => {
    expect(begleitKontext()).toBeUndefined();
    pdfLeiste.zeige(PDF, 3, "ich", undefined, { kennung: "P1" });
    expect(begleitKontext()).toEqual({ datei: PDF, kennung: "P1", seite: 3 });
    pdfLeiste.merkeStelle({ text: "Fluss", seite: 3, bereich: BEREICH });
    expect(begleitKontext()).toEqual({ datei: PDF, kennung: "P1", seite: 3, text: "Fluss", bereich: BEREICH });
    meldePdf({ datei: PDF, seite: 4 });
    expect(begleitKontext()).toEqual({ datei: PDF, kennung: "P1", seite: 4 });
    pdfLeiste.oeffnePicker();
    expect(begleitKontext()).toBeUndefined();
  });

  it("asks at once about the marked place, frames it and says what was read", async () => {
    hoereTutorAnfragen((a) => gefragt.push(a));
    tutorBrett.setze({ art: "brett", brett: "B1", titel: "Gauß" });
    pdfLeiste.zeige(PDF, 3, "ich", undefined, { kennung: "P1" });
    await fragZurStelle({ text: "Fluss durch die Fläche", seite: 3, bereich: BEREICH });
    expect(gefragt).toEqual([{ aktion: "weiter", text: "Erklär mir diese Stelle auf Seite 3.\n\n„Fluss durch die Fläche“", bild: undefined }]);
    expect(pdfLeiste.zustand()).toMatchObject({ offen: true, pdf: { datei: PDF, seite: 3, markiere: { bereich: BEREICH } } });
    expect(tutorFund.zustand()).toMatchObject({ punkte: [{ kurz: "PDF erkannt" }, { kurz: "Markierte Stelle" }] });
    // A scan: no text, the picture goes along and the note says so.
    const bild = { medientyp: "image/jpeg", daten: "data:image/jpeg;base64,AA" };
    await fragZurStelle({ text: "", seite: 3, bereich: BEREICH, bild }, "Was ist das?");
    expect(gefragt[1]).toEqual({ aktion: "weiter", text: "Was ist das?", bild });
    expect(tutorFund.zustand()).toMatchObject({ punkte: [{}, { detail: "Bild-Ausschnitt gelesen (kein Textlayer)" }] });
  });

  it("quotes a long place shortened and names the section of a note", () => {
    expect(frageText({ text: "x".repeat(700), abschnitt: "Gauß" })).toBe(`Erklär mir diese Stelle im Abschnitt „Gauß“.\n\n„${"x".repeat(600)} …“`);
  });

  it("hands the place to the lesson window, which starts nothing by itself", () => {
    const oeffne = vi.spyOn(lektionFenster, "oeffne").mockReturnValue("");
    pdfLeiste.zeige(PDF, 3, "ich", undefined, { kennung: "P1", cortex: "T3" });
    lektionAusStelle({ text: "Fluss", seite: 3, bereich: BEREICH });
    expect(oeffne).toHaveBeenCalledWith({ datei: "P1", cortex: "T3", was: "Skriptum.pdf, Seite 3: Fluss" });
    oeffne.mockRestore();
  });
});
