// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { aufgeraeumt, blattVon, letzteRechnung, letzterAbschluss, mindmap, raeumeAuf, schoeneLoesung, wegStationen } from "./abschluss";
import { AufraeumenKnopf, LoesungSpeichern, MerktLoesung, WasHaengenBlieb } from "./abschluss.platz";
import type { BrettApi, BrettEreignis } from "./api";
import { teileDerKacheln } from "./block";
import { BrettFenster } from "./BrettFenster";
import { Karte, RahmenKontext, rahmenTitel } from "./karten";
import { kachelPopup } from "./kacheln/KachelPopup";
import { pdfLeiste } from "./pdf-leiste";
import { tutorBrett } from "./seite";
import { gezeigtesBrett, meldeBuehne } from "../buehne/zustand";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { BrettStand } from "../../../typen/BrettStand";
import type { Mindmap } from "../../../typen/Mindmap";
import type { Vorschlag } from "../../../typen/AbschlussVorschlag";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ruf = vi.mocked(invoke);
let befehle: Record<string, (a: Record<string, unknown>) => unknown>;
const aufrufe = (cmd: string) => ruf.mock.calls.filter((c) => c[0] === cmd).map((c) => c[1]);

// A text, the clean solution, a discarded text, his scribble and an arrow of the tutor between tiles.
const LOESUNG = { art: "rechnung", id: "R", titel: "Aufgabe 2", zeilen: [{ links: "$a$", rechts: "$b$" }], wer: "tutor", x: 0, y: 10 } as BrettLiegend;
const STAND: BrettStand = {
  id: "B1",
  titel: "Maxwell-Relation",
  elemente: [
    { art: "text", id: "T", text: "Aufgabe", wer: "tutor", x: 0, y: 0 },
    LOESUNG,
    { art: "text", id: "ALT", text: "Start mit U", wer: "tutor", x: 60, y: 0 },
    { art: "strich", id: "KRITZEL", punkte: [[0, 0], [5, 0]], wer: "ich" },
    { art: "pfeil", id: "PFEIL", von: [0, 0], nach: [9, 9], wer: "tutor" },
  ],
  fremde: [],
  gemeldet: [],
  schritte: [],
  verbindungen: [{ id: "V", von: "T", nach: "PFEIL", wer: "tutor" }],
} as BrettStand;
const KARTE: Mindmap = {
  mitte: "Maxwell-Relation",
  kiste: [40, 40, 20, 6],
  aeste: [
    { ids: ["T"], verschiebung: [10, 20], kiste: [10, 20, 12, 4], handschrift: false },
    { ids: ["R"], verschiebung: [70, 0], kiste: [70, 10, 40, 7], handschrift: false },
    { ids: ["ALT"], verschiebung: [0, 70], kiste: [60, 70, 14, 4], handschrift: false },
  ],
  ausgeblendet: ["KRITZEL", "PFEIL"],
  eingeklappt: ["ALT"],
};
const BLOCK: BrettEreignis = { art: "wb_block", brett: "B1", block: "BL", kacheln: ["R"], schritte: [], quelle: { datei: "BLATT5" } };
const ABSCHLUSS: BrettEreignis = {
  art: "wb_abschluss",
  brett: "B1",
  t: "2026-11-19T10:00:00+01:00",
  allein: ["Satz von Schwarz"],
  mit_hilfe: ["Das richtige Potential ist $F$"],
  offen: [],
  gedankenbild: "Ein Tausch pro Kante",
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  ruf.mockReset();
  befehle = { brett_aufraeumen: () => KARTE, wb_verlauf: () => [BLOCK] };
  ruf.mockImplementation(async (cmd: string, args?: unknown) => befehle[cmd]?.((args ?? {}) as Record<string, unknown>));
  mindmap.setze(null);
  tutorBrett.setze(null);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const knopf = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(text)) as HTMLButtonElement | undefined;
const klick = (b: Element | undefined) => act(async () => void (b as HTMLElement).click());

describe("Aufräumen (0.7, A6, Testpunkt 9)", () => {
  it("moves each branch, hides scribble, folds what was discarded, and deletes nothing", () => {
    const vorher = structuredClone(STAND);
    const neu = aufgeraeumt(STAND, KARTE, []);
    expect(neu.elemente.map((e) => e.id)).toEqual(["T", "R"]);
    expect(neu.elemente[0]).toMatchObject({ x: 10, y: 20 });
    expect(neu.elemente[1]).toMatchObject({ x: 70, y: 10 });
    // Opened, the discarded tile shows at its place in the map.
    expect(aufgeraeumt(STAND, KARTE, ["ALT"]).elemente.find((e) => e.id === "ALT")).toMatchObject({ x: 60, y: 70 });
    expect(STAND).toEqual(vorher);
  });

  it("the button tidies up in the core, and \"Alte Anordnung\" takes it back there; no board, no button", async () => {
    await act(async () => root.render(<AufraeumenKnopf brett="B1" />));
    await klick(knopf("Aufräumen"));
    expect(aufrufe("brett_aufraeumen")).toEqual([{ brett: "B1" }]);
    expect(mindmap.zustand()).toMatchObject({ brett: "B1", karte: KARTE });
    expect(knopf("Alte Anordnung")?.getAttribute("aria-pressed")).toBe("true");
    await klick(knopf("Alte Anordnung"));
    expect(aufrufe("brett_alte_anordnung")).toEqual([{ brett: "B1" }]);
    expect(mindmap.zustand()).toBeNull();
    expect(knopf("Aufräumen")?.getAttribute("aria-pressed")).toBe("false");
    await act(async () => root.render(<AufraeumenKnopf brett={null} />));
    expect(host.querySelector("button")).toBeNull();
  });

  // A second press while the core still works would log a tidying that moved nothing, and "Alte
  // Anordnung" would then take nothing back (Prüfer #635, Muss 1).
  it("takes no second click while the core is still at work, either way", async () => {
    let fertig = () => {};
    befehle.brett_aufraeumen = () => new Promise((ok) => (fertig = () => ok(KARTE)));
    await act(async () => root.render(<AufraeumenKnopf brett="B1" />));
    await klick(knopf("Aufräumen"));
    expect(knopf("Aufräumen")?.disabled).toBe(true);
    await klick(knopf("Aufräumen"));
    expect(aufrufe("brett_aufraeumen")).toHaveLength(1);
    await act(async () => fertig());
    befehle.brett_alte_anordnung = () => new Promise((ok) => (fertig = () => ok(undefined)));
    await klick(knopf("Alte Anordnung"));
    await klick(knopf("Aufräumen"));
    expect(aufrufe("brett_aufraeumen")).toHaveLength(1);
    await act(async () => fertig());
    expect(knopf("Aufräumen")?.disabled).toBe(false);
  });

  it("says what the core refused and stays as it was", async () => {
    befehle.brett_aufraeumen = () => Promise.reject("Brett unbekannt");
    await act(async () => root.render(<AufraeumenKnopf brett="B1" />));
    await klick(knopf("Aufräumen"));
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Brett unbekannt");
    expect(mindmap.zustand()).toBeNull();
  });

  it("a late refresh does not switch the map back on after he turned it off", async () => {
    let freigeben = () => {};
    befehle.brett_mindmap = () => new Promise((ok) => (freigeben = () => ok(KARTE)));
    mindmap.setze({ brett: "B1", karte: KARTE, auf: [] });
    const laeuft = raeumeAuf("B1", true);
    mindmap.setze(null);
    freigeben();
    await laeuft;
    expect(mindmap.zustand()).toBeNull();
  });

  it("an older refresh arriving last does not overwrite the newer map", async () => {
    const NEU: Mindmap = { ...KARTE, mitte: "neu" };
    const offen: (() => void)[] = [];
    befehle.brett_mindmap = () => {
      const karte = offen.length ? NEU : KARTE;
      return new Promise((ok) => offen.push(() => ok(karte)));
    };
    mindmap.setze({ brett: "B1", karte: KARTE, auf: [] });
    const alt = raeumeAuf("B1", true);
    const neu = raeumeAuf("B1", true);
    await Promise.resolve();
    offen[1]();
    await neu;
    offen[0]();
    await alt;
    expect(mindmap.zustand()?.karte.mitte).toBe("neu");
  });

  // K5b: a press on a board already tidy moves nothing (logged with empty `aeste` or not at all); the core's map
  // moves nothing, and "Alte Anordnung" after it goes to the core like any other and ends the map.
  it("on a board already tidy the map moves nothing, and \"Alte Anordnung\" ends it without an error", async () => {
    const RUHIG: Mindmap = { ...KARTE, aeste: KARTE.aeste.map((a) => ({ ...a, verschiebung: [0, 0] })), ausgeblendet: [], eingeklappt: [] };
    befehle.brett_aufraeumen = () => RUHIG;
    await act(async () => root.render(<AufraeumenKnopf brett="B1" />));
    await klick(knopf("Aufräumen"));
    expect(aufgeraeumt(STAND, RUHIG, []).elemente).toEqual(STAND.elemente);
    await klick(knopf("Alte Anordnung"));
    expect(aufrufe("brett_alte_anordnung")).toEqual([{ brett: "B1" }]);
    expect(mindmap.zustand()).toBeNull();
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  describe("auf dem Whiteboard", () => {
    const anhaengen = vi.fn(async () => STAND);
    const api: BrettApi = {
      liste: async () => [],
      lesen: async () => STAND,
      anlegen: async () => ({ id: "B1", titel: "x" }) as never,
      anhaengen,
      wache: async () => {},
      bei: async () => () => {},
      verlauf: async () => [],
      beiVerlauf: async () => () => {},
    };
    const da = () => [...host.querySelectorAll<HTMLElement>(".brett-welt > [data-id]")].map((n) => n.dataset.id);
    const ort = (id: string) => {
      const n = host.querySelector<HTMLElement>(`.brett-welt > [data-id="${id}"]`)!;
      return [n.style.left, n.style.top];
    };

    it("shows the map around the title, read only, and the old arrangement again", async () => {
      meldeBuehne({ art: "brett", brett: "B1", titel: "x" });
      await act(async () => root.render(<BrettFenster id="B1" api={api} />));
      expect(da()).toEqual(["T", "R", "ALT", "KRITZEL", "PFEIL"]);
      const kisten = gezeigtesBrett()?.kisten;
      expect(kisten).toHaveProperty("T");
      expect(host.querySelector(".mindmap-mitte")).toBeNull();
      expect(host.querySelector(".brett-raum")!.classList.contains("schreibbar")).toBe(true);

      await act(async () => mindmap.setze({ brett: "B1", karte: KARTE, auf: [] }));
      expect(da()).toEqual(["T", "R"]);
      expect(ort("T")).toEqual(["100px", "200px"]);
      expect(host.querySelector(".mindmap-mitte")?.textContent).toBe("Maxwell-Relation");
      // A line to every open branch, none to the folded one.
      expect(host.querySelectorAll(".mindmap-linien line").length).toBe(2);
      // A view: dragging a tile here would write its place in the map into the log.
      expect(host.querySelector(".brett-raum")!.classList.contains("schreibbar")).toBe(false);

      await klick(knopf("Verworfen"));
      expect(da()).toEqual(["T", "R", "ALT"]);
      expect(ort("ALT")).toEqual(["600px", "700px"]);
      expect(host.querySelectorAll(".mindmap-linien line").length).toBe(3);
      await klick(knopf("Verworfen"));
      expect(da()).toEqual(["T", "R"]);

      await act(async () => mindmap.setze(null));
      expect(da()).toEqual(["T", "R", "ALT", "KRITZEL", "PFEIL"]);
      expect(ort("T")).toEqual(["0px", "0px"]);
      expect(gezeigtesBrett()?.kisten).not.toBe(kisten);
      expect(anhaengen).not.toHaveBeenCalled();
      meldeBuehne(null);
    });

    it("the map of another board does not show, and leaving the board drops it", async () => {
      await act(async () => mindmap.setze({ brett: "B2", karte: KARTE, auf: [] }));
      await act(async () => root.render(<BrettFenster id="B1" api={api} />));
      expect(da()).toEqual(["T", "R", "ALT", "KRITZEL", "PFEIL"]);
      await act(async () => mindmap.setze({ brett: "B1", karte: KARTE, auf: [] }));
      await act(async () => root.render(<div />));
      expect(mindmap.zustand()).toBeNull();
    });

    it("leaving a board keeps the map of another board", async () => {
      await act(async () => root.render(<BrettFenster id="B1" api={api} />));
      await act(async () => mindmap.setze({ brett: "B2", karte: KARTE, auf: [] }));
      await act(async () => root.render(<div />));
      expect(mindmap.zustand()?.brett).toBe("B2");
    });

    it("a new state with the map on only computes the map again; nothing is written (K5b)", async () => {
      // happy-dom has no layout: every tile measures 300 × 200 px at its style's place.
      const zahl = (n: HTMLElement, k: "left" | "top") => parseFloat(n.style[k]) || 0;
      const eigenschaften = { offsetLeft: (n: HTMLElement) => zahl(n, "left"), offsetTop: (n: HTMLElement) => zahl(n, "top"), offsetWidth: () => 300, offsetHeight: () => 200 };
      const vorher = Object.keys(eigenschaften).map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const);
      for (const [k, f] of Object.entries(eigenschaften)) {
        Object.defineProperty(HTMLElement.prototype, k, {
          configurable: true,
          get(this: HTMLElement) {
            return f(this);
          },
        });
      }
      try {
        befehle.brett_mindmap = () => KARTE;
        let neuerStand = (_s: BrettStand) => {};
        const lebt: BrettApi = { ...api, bei: async (f) => ((neuerStand = f), () => {}) };
        meldeBuehne({ art: "brett", brett: "B1", titel: "x" });
        await act(async () => root.render(<BrettFenster id="B1" api={lebt} />));
        const gemessen = gezeigtesBrett()?.kisten?.ALT;
        expect(gemessen).toBeDefined();
        await act(async () => mindmap.setze({ brett: "B1", karte: KARTE, auf: [] }));
        const NEU = { art: "text", id: "NEU", text: "neu", wer: "tutor", x: 200, y: 200 } as BrettLiegend;
        await act(async () => neuerStand({ ...STAND, elemente: [...STAND.elemente, NEU] }));
        expect(aufrufe("brett_mindmap")).toEqual([{ brett: "B1" }]);
        expect(aufrufe("brett_aufraeumen")).toEqual([]);
        expect(anhaengen).not.toHaveBeenCalled();
        // The tutor places by where the tiles lie in the log: also what he laid while the map is
        // shown, and a branch the map shows moved where it lies, not where it is drawn.
        expect(ort("T")).toEqual(["100px", "200px"]);
        const kisten = gezeigtesBrett()?.kisten;
        expect(kisten?.NEU.slice(0, 2)).toEqual([200, 200]);
        expect(kisten?.T.slice(0, 2)).toEqual([0, 0]);
        // A folded tile is not drawn, but the core keeps its measured size, not a guess (Prüfer #635, Soll 2).
        expect(kisten?.ALT).toEqual(gemessen);
      } finally {
        meldeBuehne(null);
        for (const [k, d] of vorher) {
          if (d) Object.defineProperty(HTMLElement.prototype, k, d);
          else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
        }
      }
    });

    it("renders and frames only branches of visible steps when tidying a step board (#1761)", async () => {
      const SCHRITT_STAND: BrettStand = {
        id: "B-SCHRITT",
        titel: "Gauß",
        elemente: [
          { art: "text", id: "S1", text: "Schritt 1", wer: "tutor", x: 0, y: 0, schritt: 1 },
          { art: "text", id: "S2", text: "Schritt 2", wer: "tutor", x: 30, y: 0, schritt: 2 },
          { art: "text", id: "S3", text: "Schritt 3", wer: "tutor", x: 60, y: 0, schritt: 3 },
        ],
        fremde: [],
        gemeldet: [],
        schritte: [
          { nr: 1, satz: "Eins" },
          { nr: 2, satz: "Zwei" },
          { nr: 3, satz: "Drei" },
        ],
        verbindungen: [],
      };
      const SCHRITT_KARTE: Mindmap = {
        mitte: "Gauß",
        kiste: [40, 40, 20, 6],
        aeste: [
          { ids: ["S1"], verschiebung: [0, 0], kiste: [0, 0, 12, 4], handschrift: false },
          { ids: ["S2"], verschiebung: [0, 0], kiste: [200, 0, 12, 4], handschrift: false },
          { ids: ["S3"], verschiebung: [0, 0], kiste: [400, 0, 12, 4], handschrift: false },
        ],
        ausgeblendet: [],
        eingeklappt: [],
      };
      const schrittApi: BrettApi = { ...api, lesen: async () => SCHRITT_STAND };
      await act(async () => root.render(<BrettFenster id="B-SCHRITT" api={schrittApi} />));
      await act(async () => mindmap.setze({ brett: "B-SCHRITT", karte: SCHRITT_KARTE, auf: [] }));
      expect(host.querySelectorAll('[data-id]')).toHaveLength(1);
      expect(host.querySelectorAll(".mindmap-linien line")).toHaveLength(1);
      // Camera does not zoom out to invisible future branch S3 (x = 4000 px) while viewing step 1.
      const scale = Number(/scale\(([\d.]+)\)/.exec(host.querySelector<HTMLElement>(".brett-welt")!.style.transform)?.[1] ?? NaN);
      expect(scale).toBeGreaterThan(0.5);
    });
  });
});

describe("Schöne Lösung speichern (0.7, A6, Testpunkt 30)", () => {
  beforeEach(() => {
    befehle.loesung_speichern = () => "T3/Übungen/Aufgabe 2 Lösung.md";
    schoeneLoesung.setze("B1", "R");
  });

  it("finds the sheet: the source of the tile's block, else the PDF beside the board", () => {
    expect(blattVon([BLOCK], "R", "PDF")).toBe("BLATT5");
    expect(blattVon([BLOCK], "ANDERE", "PDF")).toBe("PDF");
    expect(blattVon([{ ...BLOCK, quelle: { seite: 2 } }], "R", undefined)).toBeNull();
    // The block that showed the tile last counts.
    expect(blattVon([BLOCK, { ...BLOCK, quelle: { datei: "BLATT6" } }], "R", undefined)).toBe("BLATT6");
  });

  it("saves the calculation next to its sheet and says where", async () => {
    await act(async () => root.render(<LoesungSpeichern el={LOESUNG} brett="B1" />));
    await klick(knopf("Markdown"));
    expect(aufrufe("loesung_speichern")).toEqual([{ brett: "B1", kachel: "R", blatt: "BLATT5" }]);
    expect(host.querySelector('[role="status"]')?.textContent).toBe("Gespeichert: Aufgabe 2 Lösung.md");
    expect(host.querySelector('[role="status"]')?.getAttribute("title")).toBe("T3/Übungen/Aufgabe 2 Lösung.md");
    // Once: a second click would lay "… Lösung 2.md" beside it.
    expect(knopf("Markdown")).toBeUndefined();
  });

  it("the PDF stays reachable after the Markdown and goes to the same sheet", async () => {
    befehle.loesung_pdf_speichern = () => "T3/Übungen/Aufgabe 2 Lösung.pdf";
    await act(async () => root.render(<LoesungSpeichern el={LOESUNG} brett="B1" />));
    await klick(knopf("Markdown"));
    await klick(knopf("PDF"));
    expect(aufrufe("loesung_pdf_speichern")).toEqual([{ brett: "B1", kachel: "R", blatt: "BLATT5" }]);
    expect(host.querySelector('[role="status"]')?.textContent).toBe("Gespeichert: Aufgabe 2 Lösung.pdf");
    expect(knopf("PDF")).toBeUndefined();
  });

  // K5f (Nachtest Z2): in an exercise nothing lies beside the board; the core knows its sheet.
  it("without a sheet beside it the core looks for the sheet, and says when there is none", async () => {
    befehle.wb_verlauf = () => [];
    vi.spyOn(pdfLeiste, "zustand").mockReturnValue({ pdf: null, offen: false, waehlen: false, stelle: null, fehlt: null, rand: "rechts", fehler: null });
    await act(async () => root.render(<LoesungSpeichern el={LOESUNG} brett="B1" />));
    await klick(knopf("Markdown"));
    expect(aufrufe("loesung_speichern")).toEqual([{ brett: "B1", kachel: "R", blatt: null }]);
    expect(host.querySelector('[role="status"]')?.textContent).toBe("Gespeichert: Aufgabe 2 Lösung.md");
    befehle.loesung_pdf_speichern = () => {
      throw "Öffne zuerst das Blatt daneben.";
    };
    await klick(knopf("PDF"));
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Öffne zuerst das Blatt daneben.");
    vi.restoreAllMocks();
  });

  // K5f (Nachtest Z2): the buttons stood at every calculation; a calculation in `zusammenfassen` does not steal them.
  it("only the clean solution, the board's last calculation outside zusammenfassen, has the buttons", async () => {
    const ERSTE = { ...LOESUNG, id: "R0", titel: "Teil a" } as BrettLiegend;
    const FORMELN = { ...LOESUNG, id: "RF", titel: "Formeln" } as BrettLiegend;
    const stand = { ...STAND, elemente: [ERSTE, ...STAND.elemente, FORMELN] };
    const zf: BrettEreignis = { ...BLOCK, erklaerart: "zusammenfassen", kacheln: ["RF"] };
    expect(letzteRechnung(stand, [BLOCK, zf])).toBe("R");
    expect(letzteRechnung({ ...STAND, elemente: [STAND.elemente[0]] })).toBeNull();
    befehle.wb_verlauf = () => [BLOCK, zf];
    schoeneLoesung.setze("B1", null);
    const zeige = (el: BrettLiegend) =>
      act(async () =>
        root.render(
          <>
            <MerktLoesung stand={stand} kisten={new Map()} />
            <LoesungSpeichern el={el} brett="B1" />
          </>,
        ),
      );
    await zeige(ERSTE);
    expect(host.querySelector("button")).toBeNull();
    await zeige(FORMELN);
    expect(host.querySelector("button")).toBeNull();
    await zeige(LOESUNG);
    expect(knopf("Markdown")).toBeDefined();
    expect(knopf("PDF")).toBeDefined();
  });

  it("only a calculation has the button", async () => {
    await act(async () => root.render(<LoesungSpeichern el={STAND.elemente[0]} brett="B1" />));
    expect(host.querySelector("button")).toBeNull();
  });

  it("shows no save buttons on ordinary calculations before the close (0.7, Z3-A)", () => {
    // Mid-lesson or free mode: no wb_plan_ende, wb_abschluss or zusammenfassen yet -> no clean solution.
    expect(letzteRechnung(STAND, [BLOCK])).toBeNull();
    expect(letzteRechnung(STAND, [])).toBeNull();
    // After wb_plan_ende the clean solution laid afterwards gets the buttons, not an earlier calculation.
    const FRUEH = { ...LOESUNG, id: "R0" } as BrettLiegend;
    const stand = { ...STAND, elemente: [FRUEH, ...STAND.elemente] };
    const bFrueh: BrettEreignis = { ...BLOCK, block: "B0", kacheln: ["R0"] };
    const ende: BrettEreignis = { art: "wb_plan_ende", brett: "B1", plan: "P1" };
    expect(letzteRechnung(stand, [bFrueh, ende, BLOCK])).toBe("R");
    // After wb_plan_ende before the tutor laid the clean solution: still none on the old calculation.
    expect(letzteRechnung({ ...STAND, elemente: [FRUEH] }, [bFrueh, ende])).toBeNull();
    // A new plan started after an earlier wb_plan_ende resets the close until it finishes too.
    const neuPlan: BrettEreignis = { art: "wb_plan", brett: "B1", plan: "P2" };
    expect(letzteRechnung(stand, [bFrueh, ende, neuPlan, BLOCK])).toBeNull();
  });
});

describe("Zusammenfassen im Tutor-Fenster (0.7, A6, Testpunkt 9)", () => {
  it("takes the last closing, until the tutor goes on or the board is opened anew", () => {
    expect(letzterAbschluss([BLOCK, ABSCHLUSS, { art: "wb_weiter", brett: "B1", block: "BL" }])).toBe(ABSCHLUSS);
    expect(letzterAbschluss([ABSCHLUSS, BLOCK])).toBeNull();
    expect(letzterAbschluss([ABSCHLUSS, { art: "wb_geoeffnet", brett: "B1" }])).toBeNull();
    expect(letzterAbschluss([BLOCK])).toBeNull();
  });

  it("shows the three lists and the picture that helped, and closes", async () => {
    befehle.wb_verlauf = () => [BLOCK, ABSCHLUSS];
    tutorBrett.setze({ art: "brett", brett: "B1", titel: "Maxwell-Relation" });
    await act(async () => root.render(<WasHaengenBlieb ansicht="tutor" />));
    const text = host.querySelector('[data-testid="abschluss"]')!.textContent!;
    expect(text).toContain("Allein gewusst");
    expect(text).toContain("Satz von Schwarz");
    expect(text).toContain("Mit Hilfe");
    expect(text).toContain("Noch offen");
    expect(text).toContain("Ein Tausch pro Kante");
    // A formula in a point is set, not shown as source.
    expect(host.querySelector('[data-testid="abschluss"] .katex')).not.toBeNull();
    // The mind map takes its room; back on the board it is there again.
    await act(async () => mindmap.setze({ brett: "B1", karte: KARTE, auf: [] }));
    expect(host.querySelector('[data-testid="abschluss"]')).toBeNull();
    await act(async () => mindmap.setze(null));
    expect(host.querySelector('[data-testid="abschluss"]')).not.toBeNull();
    await klick(host.querySelector('[aria-label="Schließen"]')!);
    expect(host.querySelector('[data-testid="abschluss"]')).toBeNull();
  });

  it("stays away on other pages and without a closing", async () => {
    befehle.wb_verlauf = () => [BLOCK, ABSCHLUSS];
    tutorBrett.setze({ art: "brett", brett: "B1", titel: "x" });
    await act(async () => root.render(<WasHaengenBlieb ansicht="heute" />));
    expect(host.querySelector('[data-testid="abschluss"]')).toBeNull();
    befehle.wb_verlauf = () => [BLOCK];
    await act(async () => root.render(<WasHaengenBlieb ansicht="tutor" />));
    expect(host.querySelector('[data-testid="abschluss"]')).toBeNull();
  });
});

describe("Vorschläge im Abschluss (0.8.9, H8, Testpunkt 10)", () => {
  const plan = { art: "wb_plan", brett: "B1", plan: "P1", ablauf: "lektion" };
  const ende = { art: "wb_plan_ende", brett: "B1", plan: "P1" };
  const karte = { art: "formel", thema: "T1", frage: "Wie lautet die Formel?", loesung: "$E=mc^2$", warum: "Sie verbindet Masse und Energie." };
  const vorschlag: Vorschlag = {
    plan: "P1",
    merken: ["Masse und Energie hängen zusammen.", "Zweiter Merksatz."],
    karten: [karte, { ...karte, frage: "Was bedeutet c?" }],
    formeln: [{ formel: "$E=mc^2$", herkunft: "hergeleitet", marke: "hergeleitet", warum: "Wir haben sie hergeleitet." }],
    entschieden: false,
  };
  const event = { ...vorschlag, art: "wb_abschluss_vorschlag", brett: "B1", t: "2026-11-30T12:30:00+01:00" };

  async function zeige(verlauf: BrettEreignis[] = [plan, ende, event]) {
    befehle.wb_verlauf = () => verlauf;
    befehle.abschluss_vorschlag = () => vorschlag;
    tutorBrett.setze({ art: "brett", brett: "B1", titel: "Energie" });
    await act(async () => root.render(<WasHaengenBlieb ansicht="tutor" />));
  }

  it("shows neither a proposal nor formula marks during a new lesson on the same board", async () => {
    await zeige([plan, ende, event, { ...plan, plan: "P2" }]);
    expect(knopf("Weiter")).toBeUndefined();
    expect(host.textContent).not.toContain("Formelblatt");
    expect(aufrufe("abschluss_vorschlag")).toEqual([]);
  });

  it("keeps ClosingProposal edits when the mindmap opens and closes", async () => {
    await zeige();
    const feld = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Merkpunkt 1"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(feld, "Eigene Formulierung");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => mindmap.setze({ brett: "B1", karte: KARTE, auf: [] }));
    await act(async () => mindmap.setze(null));
    expect(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Merkpunkt 1"]')!.value).toBe("Eigene Formulierung");
  });

  it("shows and edits the points, then sends the kept cards and changed formula mark only on confirmation", async () => {
    await zeige();
    expect(aufrufe("abschluss_vorschlag")).toEqual([{ brett: "B1" }]);
    expect(host.textContent).toContain(vorschlag.formeln[0].warum);
    expect(host.querySelector(".katex")).not.toBeNull();
    const aendere = (name: string, text: string) => {
      const feld = host.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${name}"]`)!;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(feld, text);
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    };
    await act(async () => aendere("Merkpunkt 1", "Energie und Masse sind äquivalent."));
    await klick(host.querySelector('[aria-label="Merkpunkt 2 behalten"]')!);
    // The back of a card shows on a click at its text; there it can be changed.
    expect(host.querySelector('textarea[aria-label="Frage der Karte 1"]')).toBeNull();
    await klick(host.querySelector<HTMLElement>(".ende-karte-text")!);
    expect(host.textContent).toContain(karte.warum);
    await act(async () => aendere("Frage der Karte 1", "Wie hängen Energie und Masse zusammen?"));
    await klick(host.querySelector('[aria-label="Karte 1 behalten"]')!);
    const marke = host.querySelector("select")!;
    await act(async () => {
      marke.value = "auswendig";
      marke.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(aufrufe("abschluss_entscheiden")).toEqual([]);

    let fertig!: (ids: string[]) => void;
    befehle.abschluss_entscheiden = () => new Promise<string[]>((resolve) => (fertig = resolve));
    await klick(knopf("Weiter"));
    expect(knopf("Weiter")?.disabled).toBe(true);
    await klick(knopf("Weiter"));
    expect(aufrufe("abschluss_entscheiden")).toEqual([{
      brett: "B1",
      plan: "P1",
      entscheidung: {
        merken: ["Energie und Masse sind äquivalent."],
        karten: [{ ...karte, frage: "Wie hängen Energie und Masse zusammen?" }],
        formeln: [{ formel: "$E=mc^2$", marke: "auswendig" }],
      },
    }]);
    await act(async () => fertig(["K1"]));
    expect(host.querySelector('[role="status"]')?.textContent).toBe("Abschluss gespeichert.");
  });

  it("makes no card he did not tick, and ticks all or none at once (NO3)", async () => {
    await zeige();
    const haken = () => [...host.querySelectorAll<HTMLButtonElement>('.ende-karten [aria-label^="Karte"]')].map((h) => h.getAttribute("aria-checked"));
    expect(haken()).toEqual(["false", "false"]);
    expect(host.textContent).toContain("0 gewählt");
    await klick(knopf("Alle auswählen"));
    expect(haken()).toEqual(["true", "true"]);
    await klick(knopf("Keine auswählen"));
    await klick(host.querySelector('[aria-label="Karte 2 behalten"]')!);
    expect(host.textContent).toContain("1 gewählt");
    befehle.abschluss_entscheiden = () => ["K2"];
    await klick(knopf("Weiter"));
    expect((aufrufe("abschluss_entscheiden")[0] as { entscheidung: { karten: unknown[] } }).entscheidung.karten).toEqual([{ ...karte, frage: "Was bedeutet c?" }]);
  });

  it("closes without deciding, and its look back shows what sat as tiles", async () => {
    await zeige([plan, ende, BLOCK, ABSCHLUSS, event]);
    expect(host.querySelector(".ende-marke")?.textContent).toMatch(/^\d+\/\d+ sitzen$/);
    expect(host.querySelectorAll(".ende-kachel[data-gut]").length).toBeGreaterThan(0);
    await klick(host.querySelector('[aria-label="Schließen"]')!);
    expect(knopf("Weiter")).toBeUndefined();
    expect(aufrufe("abschluss_entscheiden")).toEqual([]);
    // WBB1P: the undecided closing stays in reach through the pop-up.
    await klick(knopf("Was willst du lernen?"));
    expect(kachelPopup.zustand()).toBe("abschluss");
    kachelPopup.schliesse();
  });

  it("NO9b: shows the Feynman points the core counts as not named, and none without them", async () => {
    befehle.abschluss_feynman_offen = () => [{ aufgabe: "Aufgabe 1: Gas", punkte: ["Q = -W", "dU = 0"] }];
    await zeige();
    expect(aufrufe("abschluss_feynman_offen")).toEqual([{ brett: "B1" }]);
    const teil = host.querySelector('[data-testid="ende-feynman"]');
    expect([...(teil?.querySelectorAll("strong") ?? [])].map((k) => k.textContent)).toEqual(["Q = -W", "dU = 0"]);
    expect(teil?.textContent).toContain("Aufgabe 1: Gas");
    act(() => root.unmount());
    root = createRoot(host);
    befehle.abschluss_feynman_offen = () => [];
    await zeige();
    expect(host.querySelector('[data-testid="ende-feynman"]')).toBeNull();
  });

  it("keeps decisions editable when the core rejects them", async () => {
    await zeige();
    befehle.abschluss_entscheiden = () => Promise.reject("In diesem Fach ist kein Formelblatt erlaubt.");
    await klick(knopf("Weiter"));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("kein Formelblatt");
    expect(knopf("Weiter")?.disabled).toBe(false);
  });

  it("offers no confirmation after a decision from an earlier visit", async () => {
    await zeige([plan, ende, event, { art: "wb_abschluss_entschieden", brett: "B1", plan: "P1" }]);
    expect(knopf("Weiter")).toBeUndefined();
  });
});

describe("Zusammenfassen wie im Entwurf (0.7, Z2a-S, Z-E7)", () => {
  // The five parts of a summary as the tutor lays them: each its tile, the way as a line of stations.
  const TEILE: BrettLiegend[] = [
    { art: "text", id: "W", text: "Aufgabe → ✗ Start mit U → richtiges Potential F → Satz von Schwarz → gezeigt", wer: "tutor", x: 0, y: 0 },
    { art: "formel", id: "F", formel: "$dF=-S\\,dT-p\\,dV$", wer: "tutor", x: 0, y: 10 },
    { art: "text", id: "E", text: "Was festgehalten wird, wählt das Potential.", wer: "tutor", x: 30, y: 10 },
    { art: "text", id: "X", text: "Mit U angefangen.", wer: "tutor", x: 0, y: 20 },
    { art: "text", id: "G", text: "Das Quadrat der Potentiale.", wer: "tutor", x: 60, y: 10 },
  ];
  const VERLAUF = [
    { art: "wb_block", block: "Z", brett: "B1", kacheln: ["W", "F", "E", "X", "G"], erklaerart: "zusammenfassen", schritte: ["weg", "formeln", "erkenntnisse", "falsch", "gedankenbild"].map((teil, i) => ({ kachel: TEILE[i].id, teil })) },
  ] as unknown as BrettEreignis[];

  it("names every part as the design does, the formula too, not „Merksatz“ and „Formel“ (Vortest Z2)", () => {
    expect([...rahmenTitel(TEILE, teileDerKacheln(VERLAUF))]).toEqual([
      ["W", "Der Weg heute"],
      ["F", "Formeln zum Mitnehmen"],
      ["E", "Erkenntnisse"],
      ["X", "Das lief falsch"],
      ["G", "Gedankenbild, das geholfen hat"],
    ]);
  });

  it("reads the way as stations, the dead end with ✗; a way without arrows is no line", () => {
    expect(wegStationen(TEILE[0].art === "text" ? TEILE[0].text : "")).toEqual([
      { text: "Aufgabe", sackgasse: false },
      { text: "Start mit U", sackgasse: true },
      { text: "richtiges Potential F", sackgasse: false },
      { text: "Satz von Schwarz", sackgasse: false },
      { text: "gezeigt", sackgasse: false },
    ]);
    expect(wegStationen("Erst F, dann Schwarz.")).toBeNull();
    expect(wegStationen("→ allein")).toBeNull();
    expect(wegStationen("$\\vec E → 0$")).toBeNull();
    expect(wegStationen("Ansatz → $\\vec E → 0$ → ✗ $r → 0$ → Ergebnis")).toEqual([
      { text: "Ansatz", sackgasse: false },
      { text: "$\\vec E → 0$", sackgasse: false },
      { text: "$r → 0$", sackgasse: true },
      { text: "Ergebnis", sackgasse: false },
    ]);
    expect(wegStationen("Ansatz → ✗ → Ergebnis")).toEqual([
      { text: "Ansatz", sackgasse: false },
      { text: "Ergebnis", sackgasse: false },
    ]);
    expect(wegStationen("Ansatz → ✗   ")).toBeNull();
  });

  it("draws the way as a line, the last station reached, the dead end apart", () => {
    const titel = rahmenTitel(TEILE, teileDerKacheln(VERLAUF));
    act(() =>
      root.render(
        <RahmenKontext.Provider value={titel}>
          {TEILE.map((el) => (
            <Karte key={el.id} el={el} />
          ))}
        </RahmenKontext.Provider>,
      ),
    );
    const weg = host.querySelector('[data-id="W"]')!;
    expect(weg.getAttribute("data-titel")).toBe("Der Weg heute");
    const stationen = [...weg.querySelectorAll(".weg-station")];
    expect(stationen.map((s) => s.textContent)).toEqual(["Aufgabe", "Start mit U", "richtiges Potential F", "Satz von Schwarz", "gezeigt"]);
    expect(stationen.map((s) => s.className)).toEqual(["weg-station", "weg-station sackgasse", "weg-station", "weg-station", "weg-station ziel"]);
    // Another part stays a plain note.
    expect(host.querySelector('[data-id="E"] .weg-station')).toBeNull();
    // Ticked off as a whole, the title carries „ ✓“ and the way stays a line.
    act(() =>
      root.render(
        <RahmenKontext.Provider value={new Map([...titel, ["W", "Der Weg heute ✓"]])}>
          <Karte el={{ ...TEILE[0], b: 40 } as BrettLiegend} />
        </RahmenKontext.Provider>,
      ),
    );
    expect(host.querySelectorAll('[data-id="W"] .weg-station')).toHaveLength(5);
    // Uses minWidth instead of fixed width so long station lists are not clipped on the right (0.7, Z4-A).
    const wegEl = host.querySelector<HTMLElement>('[data-id="W"]')!;
    expect(wegEl.style.width).toBe("");
    expect(wegEl.style.minWidth).toBe("400px");
  });
});
