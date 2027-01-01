// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import type { BrettStand } from "../../../../typen/BrettStand";
import { setzeAppSprache } from "../../einstellungen/appSprache";
import { BrettKontext } from "../karten";
import { AbfrageInhalt, AbfrageKachel } from "./Abfrage";
import { parseAusdruck } from "./ausdruck";
import { BildKachel } from "./Bild";
import { DreidKachel } from "./DreiD";
import { GraphKachel } from "./Graph";
import { einstiegZusammenfassung, kachelPopup, KachelPopup } from "./KachelPopup";
import { AnwendungKachel, KachelRahmen, KopieKachel } from "./KachelRahmen";
import { LektionKachel } from "./Lektion";
import { BlattInhalt, LoesungsblattKachel, type Loesungsblatt } from "./Loesungsblatt";
import NotizKachel from "./Notiz";
import { PdfKachel } from "./Pdf";
import { TabelleKachel } from "./Tabelle";
import { leereWebCache, WebAusschnittKarte, WebKachel } from "./Web";
import WhiteboardKachel, { Miniatur } from "./Whiteboard";

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => false,
  convertFileSrc: (p: string) => p,
  invoke: async (befehl: string) => {
    if (befehl === "wb_protokoll") return;
    if (befehl === "brett_verlauf") return [];
    if (befehl === "brett_kachel_datei") return null;
    if (befehl === "brett_lektion") throw new Error("missing");
    if (befehl === "loesungsblatt_lesen") throw new Error("missing");
    if (befehl === "wb_abschluss_vorschlag") return null;
    if (befehl === "wb_feynman_offen") return [];
    if (befehl === "brett_web_laden") return { url: "https://example.org", domain: "example.org", titel: "Example", absaetze: [] };
    if (befehl === "brett_lesen") return { id: "wb-sub", titel: "Sub-Board", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
    return null;
  },
}));

vi.mock("html-to-image", () => ({
  toCanvas: vi.fn().mockRejectedValue(new Error("boom")),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Whiteboard-Kacheln i18n (EN)", () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    setzeAppSprache("en");
    leereWebCache();
    kachelPopup.schliesse();
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
  });

  afterEach(async () => {
    kachelPopup.schliesse();
    await act(async () => root.unmount());
    box.remove();
    setzeAppSprache("de");
  });

  it("localizes KachelRahmen, AnwendungKachel, and KopieKachel in EN", async () => {
    await act(async () =>
      root.render(
        <>
          <KachelRahmen art="Tile" titel="Demo" zurueck={() => {}} onNeu={() => {}} onGross={() => {}} onFrag={() => {}} onLoeschen={() => {}} laedt>
            <p>Body</p>
          </KachelRahmen>
          <AnwendungKachel el={{ id: "an1", text: "Solar cell" }} style={{}} />
          <KopieKachel el={{ id: "kp1", popup: "einstieg" }} style={{}} />
          <KopieKachel el={{ id: "kp2", popup: "abschluss" }} style={{}} />
        </>,
      ),
    );
    expect(box.textContent).toContain("Reset");
    expect(box.textContent).toContain("Loading …");
    expect(box.querySelector('button[aria-label="Reload"]')).not.toBeNull();
    expect(box.querySelector('button[aria-label="Expand"]')).not.toBeNull();
    const mehr = box.querySelector<HTMLButtonElement>('button[aria-label="More"]')!;
    await act(async () => mehr.click());
    expect(box.textContent).toContain("Ask the tutor about this");
    expect(box.textContent).toContain("Delete");

    expect(box.textContent).toContain("Application · Real-world example");
    expect(box.textContent).toContain("Copy · Warm-up · Quick check");
    expect(box.textContent).toContain("Open quick check");
    expect(box.textContent).toContain("Copy · Wrap-up · Brain update");
    expect(box.textContent).toContain("Open selection");
    expect(box.textContent).toContain("Choose what to memorize, only understand, or skip.");
  });

  it("localizes KachelPopup (Einstieg & Abschluss) and einstiegZusammenfassung in EN", async () => {
    expect(
      einstiegZusammenfassung({ plan: null, fragen: [], abgeschlossen: true, uebersprungen: true, vorwissenSatz: null }, "en"),
    ).toBe("Warm-up skipped for this lesson.");
    expect(
      einstiegZusammenfassung(
        {
          plan: null,
          fragen: [{ id: "f1", text: "Q?", optionen: [{ text: "A", erklaerung: "" }], richtig: 0, antwort: null }],
          abgeschlossen: false,
          uebersprungen: false,
          vorwissenSatz: null,
        },
        "en",
      ),
    ).toBe('1 question open — click "Open quick check".');

    await act(async () => root.render(<KachelPopup brett="wb-1" />));
    await act(async () => kachelPopup.oeffne("einstieg"));
    expect(document.body.textContent).toContain("Warm-up · Quick check");
    expect(document.body.textContent).toContain("There is no warm-up quick check for this whiteboard.");

    await act(async () => kachelPopup.oeffne("abschluss"));
    expect(document.body.textContent).toContain("Wrap-up · What do you want to learn?");
    expect(document.body.textContent).toContain("Back to overview");
    expect(document.body.textContent).toContain("Close");
  });

  it("localizes Abfrage tiles in EN", async () => {
    await act(async () =>
      root.render(
        <>
          <AbfrageInhalt
            d={{ art: "luecke", titel: "Ohm's Law", vor: "$U =$", loesungen: ["R \\cdot I"], warum: "Linear resistor." }}
          />
          <AbfrageInhalt
            d={{
              art: "mc",
              titel: "Wave",
              frage: "Which quantity stays constant?",
              antworten: [
                { text: "Frequency", warum: "Set by the source." },
                { text: "Wavelength", warum: "Changes with medium." },
              ],
              richtig: 0,
            }}
          />
          <AbfrageKachel el={{ id: "ab-bad", abfrage: "luecke" }} style={{}} />
        </>,
      ),
    );
    expect(box.textContent).toContain("Fill in the blank · Ohm's Law");
    expect(box.textContent).toContain("What goes in the blue dots?");
    expect(box.textContent).toContain("Reveal");
    expect(box.textContent).toContain("I don't know");
    expect(box.textContent).toContain("Multiple choice · Wave");
    expect(box.textContent).toContain("How sure?");
    expect(box.textContent).toContain("Sure");
    expect(box.textContent).toContain("Unsure");
    expect(box.textContent).toContain("Guessed");
    expect(box.textContent).toContain("Quiz · luecke");
    expect(box.textContent).toContain("Quiz data is missing or incomplete.");
  });

  it("formats Graph and Tabelle numbers with US decimal point and EN labels", async () => {
    const graphEl: Extract<BrettLiegend, { art: "graph" }> = {
      art: "graph",
      id: "g1",
      x: 0,
      y: 0,
      b: 40,
      h: 30,
      variable: "r",
      funktionen: [{ ausdruck: "1 / r^2", name: "E(r)" }],
      x_achse: { von: 0, bis: 3, name: "r", einheit: "m" },
      y_achse: { von: 0, bis: 4, name: "E", einheit: "N/C" },
      regler: [{ name: "Q", von: 0.5, bis: 4, wert: 1.5, schritt: 0.5 }],
      wer: "tutor",
    };
    const tabEl: Extract<BrettLiegend, { art: "tabelle" }> = {
      art: "tabelle",
      id: "t1",
      x: 42,
      y: 0,
      b: 28,
      h: 24,
      graph: "g1",
      spalten: [
        { name: "r", einheit: "m" },
        { name: "Note" },
      ],
      zeilen: [[3.5, "far"]],
      wer: "tutor",
    };
    const stand: BrettStand = {
      id: "wb-1",
      titel: "Physics",
      elemente: [graphEl, tabEl],
      fremde: [],
      verbindungen: [],
      schritte: [],
      gemeldet: [],
    };
    await act(async () =>
      root.render(
        <BrettKontext.Provider value={stand}>
          <GraphKachel el={graphEl} style={{}} />
          <TabelleKachel el={tabEl} style={{}} />
        </BrettKontext.Provider>,
      ),
    );
    const g = box.querySelector('[data-id="g1"]')!;
    const t = box.querySelector('[data-id="t1"]')!;
    expect(g.textContent).toContain("0.5");
    expect(g.textContent).toContain("1.5");
    expect(g.textContent).not.toContain("0,5");
    expect(t.textContent).toContain("Table");
    expect(t.textContent).toContain("3.5");
    expect(t.textContent).not.toContain("3,5");
  });

  it("localizes ausdruck.ts and loesungsblatt-pdf.tsx error messages in EN", async () => {
    expect(parseAusdruck("", ["x"], "en")).toBe("Expression is empty.");
    expect(parseAusdruck("1,5 * x", ["x"], "en")).toBe("Use a decimal point instead of a comma.");
    expect(parseAusdruck("foo + 1", ["x"], "en")).toBe('Unknown name "foo".');
    expect(parseAusdruck("(x + 1", ["x"], "en")).toBe('Missing closing parenthesis ")".');
    expect(parseAusdruck("sin x", ["x"], "en")).toBe('Expected "(" after "sin".');
    // Also respects active app language when no explicit sprache argument is passed.
    expect(parseAusdruck("1..2")).toBe("Expected digits after the decimal point.");

    const { seitenAlsJpeg } = await import("./loesungsblatt-pdf");
    const blatt: Loesungsblatt = { id: "lb1", titel: "Sheet", sprache: "en", fassung: 1, abschnitte: [] };
    await expect(seitenAlsJpeg(blatt, "standard", "en")).rejects.toThrow("Could not render PDF page: boom");
  });

  it("localizes Loesungsblatt, Bild, DreiD, Lektion, Notiz, Pdf, Web, and Whiteboard tiles in EN", async () => {
    const blatt: Loesungsblatt = {
      id: "lb1",
      titel: "Energy",
      sprache: "en",
      fassung: 1,
      abschnitte: [
        {
          id: "a1",
          art: "gegeben",
          zeilen: [{ id: "z1", art: "formel", formel: "$m = 2\\,\\text{kg}$", herkunft: "tutor", skript: { quelle: "script.pdf", seite: 12 } }],
        },
      ],
    };
    const bildEl: Extract<BrettLiegend, { art: "bild" }> = { art: "bild", id: "b1", pfad: "anhang/demo.png", x: 0, y: 0, b: 20, h: 15, wer: "tutor" };
    const dreidEl: Extract<BrettLiegend, { art: "dreid" }> = { art: "dreid", id: "d1", x: 0, y: 0, b: 30, h: 25, wer: "tutor" };
    const lektionEl: Extract<BrettLiegend, { art: "lektion" }> = { art: "lektion", id: "l1", ziel: "lec-1", x: 0, y: 0, b: 30, h: 25, wer: "tutor" };
    const notizEl: Extract<BrettLiegend, { art: "notiz" }> = { art: "notiz", id: "n1", ziel: "", x: 0, y: 0, b: 30, h: 25, wer: "ich" };
    const webEl: Extract<BrettLiegend, { art: "web" }> = { art: "web", id: "w1", url: "https://example.org", x: 0, y: 0, b: 40, h: 30, wer: "ich" };
    const webCutEl: Extract<BrettLiegend, { art: "web" }> = {
      art: "web",
      id: "w2",
      url: "https://example.org",
      titel: "Example",
      auszug: "Excerpt text",
      abgerufen: "2026-12-29",
      x: 0,
      y: 0,
      b: 30,
      h: 20,
      wer: "ich",
    };

    await act(async () =>
      root.render(
        <>
          <BlattInhalt blatt={blatt} oeffne={() => {}} notiz={{ neu: async () => {}, aendern: async () => {} }} />
          <LoesungsblattKachel el={{ art: "loesungsblatt", id: "lbk", ziel: "lb1", x: 0, y: 0, b: 40, h: 40 }} style={{}} />
          <BildKachel el={bildEl} style={{}} />
          <DreidKachel el={dreidEl} style={{}} />
          <LektionKachel el={lektionEl} style={{}} />
          <NotizKachel el={notizEl} />
          <PdfKachel el={{ art: "pdf", id: "p1", ziel: "pdf-1", x: 0, y: 0, b: 30, h: 40 }} style={{}} />
          <WebKachel el={webEl} style={{}} />
          <WebAusschnittKarte el={webCutEl} style={{}} />
          <Miniatur stand={{ id: "empty", titel: "Empty", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] }} />
          <WhiteboardKachel el={{ art: "brett", id: "wb1", ziel: "wb-sub", x: 0, y: 0, b: 30, h: 20 }} />
        </>,
      ),
    );

    expect(box.querySelector('button[aria-label="Add note to this line"]')).not.toBeNull();
    expect(box.querySelector('button[title="script.pdf, p. 12"]')).not.toBeNull();
    expect(box.querySelector('[aria-label="Solution sheet"]')).not.toBeNull();
    expect(box.textContent).toContain("Reset");
    expect(box.textContent).toContain("Lesson missing");
    expect(box.textContent).toContain("Loading note …");
    expect(box.textContent).toContain("File missing");
    expect(box.textContent).toContain("Open original");
    expect(box.textContent).toContain("Go");
    expect(box.textContent).toContain("retrieved");
    expect(box.textContent).toContain("This whiteboard is empty.");
    expect(box.querySelector('[aria-label="Open whiteboard: Sub-Board"]')).not.toBeNull();
  });
});
