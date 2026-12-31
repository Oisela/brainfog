// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { BrettStand } from "../../../typen/BrettStand";
import type { PlanStand } from "../../../typen/PlanStand";
import { Weg, bedeckt, skriptZeile, wegPunkte } from "./weg.platz";
import { abspiel, kachelFehler, plan } from "./lektion";

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));
const zeigeBlockQuelle = vi.hoisted(() => vi.fn(async (_q: unknown) => {}));
vi.mock("./pdf-leiste", async (orig) => ({
  ...(await orig<typeof import("./pdf-leiste")>()),
  zeigeBlockQuelle,
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const STAND: BrettStand = {
  id: "B",
  titel: "Gauß",
  elemente: [],
  fremde: [],
  verbindungen: [],
  schritte: [],
  gemeldet: [],
};
const KISTEN = new Map([
  ["K1", { x: 100, y: 0, b: 960, h: 540 }],
  ["K2", { x: 100, y: 580, b: 960, h: 540 }],
]);

const PLAN: PlanStand = {
  plan: "P",
  ablauf: "lektion",
  fertig: false,
  selbst: true,
  schritte: [
    {
      titel: "Fluss",
      stand: "aktuell",
      teile: [],
      weg: {
        nummer: "1",
        hauptkachel: "K1",
        zustand: "aktuell",
        nebenkacheln: [],
        platz: [10, 0, 96, 54],
        quelle: { datei: "D", seite: 41 },
      },
    },
    {
      titel: "Gesetz",
      stand: "kommend",
      teile: [],
      weg: {
        nummer: "2",
        hauptkachel: "K2",
        zustand: "war_dran",
        nebenkacheln: [],
        platz: [10, 58, 96, 54],
      },
    },
    {
      titel: "Beispiel Kugel",
      stand: "kommend",
      teile: [],
      weg: {
        nummer: "3",
        zustand: "kommt",
        nebenkacheln: [],
        platz: [10, 116, 96, 54],
      },
    },
  ],
};

let box: HTMLDivElement;
let root: Root;
beforeEach(() => {
  box = document.createElement("div");
  document.body.append(box);
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  plan.leere();
});

const zeige = async (p: PlanStand, kisten = KISTEN) => {
  vi.mocked(invoke).mockImplementation(async (befehl: string) =>
    befehl === "tutor_lektion_stand" ? p : null,
  );
  await act(async () => root.render(<Weg stand={STAND} kisten={kisten} />));
  await act(async () => {});
};

describe("Weg der Lektion (KW2)", () => {
  it("numbers each main tile and joins them with a line, the one to come dashed", async () => {
    await zeige(PLAN);
    const nummern = [...box.querySelectorAll(".weg-nummer")].map(
      (n) => n.textContent,
    );
    expect(nummern).toEqual(["1", "2", "3"]);
    const linien = box.querySelectorAll(".weg-linien line");
    expect(linien).toHaveLength(2);
    // From the bottom of tile 1 to the top of tile 2.
    expect(linien[0].getAttribute("y1")).toBe("540");
    expect(linien[0].getAttribute("y2")).toBe("580");
    expect(linien[0].hasAttribute("data-kommt")).toBe(false);
    expect(linien[1].hasAttribute("data-kommt")).toBe(true);
  });

  it("puts number and title of a laid tile in one row above it, a tile to come only its number (UI1)", async () => {
    await zeige(PLAN);
    const koepfe = [...box.querySelectorAll<HTMLElement>(".weg-kopf")];
    expect(koepfe.map((k) => k.textContent)).toEqual(["1Fluss", "2Gesetz", "3"]);
    // Anchored at the tile's top left corner; the stylesheet lifts the row above it.
    expect(koepfe[1].style.left).toBe("100px");
    expect(koepfe[1].style.top).toBe("580px");
    expect(koepfe[0].querySelector(".weg-nummer")).not.toBeNull();
  });

  it("shows a step to come as a dashed placeholder with its title at the room the core keeps", async () => {
    await zeige(PLAN);
    const h = box.querySelectorAll<HTMLElement>(".weg-platzhalter");
    expect(h).toHaveLength(1);
    expect(h[0].textContent).toBe("Beispiel Kugel");
    expect(h[0].style.top).toBe("1160px");
    expect(h[0].style.width).toBe("960px");
  });

  it("draws no placeholder where a laid tile already covers its room (T6l)", async () => {
    await zeige(PLAN);
    expect(box.querySelectorAll(".weg-platzhalter")).toHaveLength(1);
    const kisten = new Map([...KISTEN, ["K9", { x: 100, y: 1180, b: 960, h: 540 }]]);
    await act(async () => root.render(<Weg stand={STAND} kisten={kisten} />));
    expect(box.querySelectorAll(".weg-platzhalter")).toHaveLength(0);
    // Its number stays, so the way still reads 1, 2, 3.
    expect([...box.querySelectorAll(".weg-nummer")].map((n) => n.textContent)).toEqual(["1", "2", "3"]);
  });

  it("counts a placeholder as covered only from half its area on", () => {
    const k = { x: 0, y: 0, b: 100, h: 100 };
    expect(bedeckt(k, [{ x: 0, y: 50, b: 100, h: 100 }])).toBe(true);
    expect(bedeckt(k, [{ x: 0, y: 60, b: 100, h: 100 }])).toBe(false);
    expect(bedeckt(k, [{ x: 200, y: 0, b: 100, h: 100 }])).toBe(false);
    expect(bedeckt(k, [])).toBe(false);
  });

  it("makes a tile that was there before paler, with its mark", async () => {
    await zeige(PLAN);
    expect(box.querySelectorAll(".weg-blass")).toHaveLength(1);
    expect(box.querySelector<HTMLElement>(".weg-blass")!.style.top).toBe(
      "580px",
    );
    expect(box.textContent).toContain("war schon dran");
  });

  it("puts the place in the script in the menu row beside „Von hier weiter“ and opens the PDF on a click (T6l)", async () => {
    await zeige(PLAN);
    const knopf = box.querySelector<HTMLButtonElement>(".weg-menue .weg-skript")!;
    expect(knopf.textContent).toBe("Skriptum S. 41");
    // Not below the tile's left corner, where the next tile's number and title sit.
    const menue = knopf.closest(".weg-menue")!;
    expect(menue).not.toBeNull();
    expect([...menue.children].map((k) => k.textContent).slice(0, 2)).toEqual(["Von hier weiter", "Skriptum S. 41"]);
    await act(async () => knopf.click());
    expect(zeigeBlockQuelle).toHaveBeenCalledWith({ datei: "D", seite: 41 }, true);
  });

  it("marks a main tile „prüfungsrelevant“ only when the core counts it so", async () => {
    await zeige(PLAN);
    expect(box.textContent).not.toContain("prüfungsrelevant");
    act(() => root.unmount());
    root = createRoot(box);
    plan.leere();
    const relevant = {
      ...PLAN,
      schritte: PLAN.schritte.map((s) => ({
        ...s,
        weg: { ...s.weg!, pruefungsrelevant: true },
      })),
    };
    await zeige(relevant);
    // Only on the two tiles that lie, not on the placeholder.
    expect(box.querySelectorAll(".weg-pruefung")).toHaveLength(2);
  });

  it("KW3: each big tile that lies has its menu; „Von hier weiter“ moves the lesson in the core", async () => {
    await zeige(PLAN);
    const menues = box.querySelectorAll(".weg-menue");
    expect(menues).toHaveLength(2);
    const knoepfe = [...menues[1].querySelectorAll("button")].map((b) => b.textContent);
    expect(knoepfe).toEqual(["Von hier weiter", "Überarbeiten"]);
    await act(async () => menues[1].querySelector("button")!.click());
    expect(invoke).toHaveBeenCalledWith("wb_ab_punkt", { brett: "B", nummer: 2, nochmal: true });
  });

  it("KW3: „Frage dazu“ with a tile on the board, „Rest neu bauen“ only where sections still play", async () => {
    const mitKachel = { ...STAND, elemente: [{ art: "tafel", id: "K1", ziel: "T", x: 10, y: 0, b: 96, h: 54, wer: "tutor" }] } as BrettStand;
    vi.mocked(invoke).mockImplementation(async (befehl: string) => (befehl === "tutor_lektion_stand" ? { ...PLAN, abschnitte: "A", abspiel_bis: 1 } : null));
    await act(async () => root.render(<Weg stand={mitKachel} kisten={KISTEN} />));
    await act(async () => {});
    const [eins, zwei] = [...box.querySelectorAll(".weg-menue")].map((m) => [...m.querySelectorAll("button")].map((b) => b.textContent));
    expect(eins).toEqual(["Von hier weiter", "Skriptum S. 41", "Überarbeiten", "Frage dazu", "Rest neu bauen"]);
    expect(zwei).toEqual(["Von hier weiter", "Überarbeiten"]);
  });

  it("shows a lesson on chapters as columns of sections numbered 2.1, with no line between columns (KW5b)", async () => {
    const abschnitt = (
      nummer: string,
      titel: string,
      x: number,
      y: number,
      kachel?: string,
    ) => ({
      titel,
      stand: "kommend" as const,
      teile: [],
      weg: {
        nummer,
        ...(kachel ? { hauptkachel: kachel } : {}),
        zustand: "kommt" as const,
        nebenkacheln: [],
        platz: [x, y, 96, 54] as [number, number, number, number],
      },
    });
    const kapitel = (
      nr: string,
      titel: string,
      teile: ReturnType<typeof abschnitt>[],
    ) => ({
      titel,
      stand: "kommend" as const,
      teile,
      weg: { ...teile[0].weg, nummer: nr },
    });
    const stand: PlanStand = {
      ...PLAN,
      schritte: [
        kapitel("1", "Elektrostatik", [
          abschnitt("1.1", "Ladung", 10, 0, "K1"),
          abschnitt("1.2", "Feld", 10, 58, "K2"),
        ]),
        kapitel("2", "Magnetostatik", [abschnitt("2.1", "Strom", 110, 0)]),
      ],
    };
    await zeige(stand);
    const nummern = [...box.querySelectorAll(".weg-nummer")].map(
      (n) => n.textContent,
    );
    expect(nummern).toEqual(["1.1", "1.2", "2.1"]);
    // One line inside the first column, none to the next column.
    expect(box.querySelectorAll(".weg-linien line")).toHaveLength(1);
    // The section to come stands in its own column to the right, titled by its section.
    const h = box.querySelectorAll<HTMLElement>(".weg-platzhalter");
    expect(h).toHaveLength(1);
    expect(h[0].textContent).toBe("Strom");
    expect(h[0].style.left).toBe("1100px");
  });

  it("KW5c: „Von hier weiter“ at section 2.1 names chapter 2 and section 1 for the core", async () => {
    const abschnitt = (nummer: string, titel: string, y: number, kachel: string) => ({
      titel,
      stand: "kommend" as const,
      teile: [],
      weg: { nummer, hauptkachel: kachel, zustand: "kommt" as const, nebenkacheln: [], platz: [110, y, 96, 54] as [number, number, number, number] },
    });
    const teile = [abschnitt("2.1", "Strom", 0, "K1"), abschnitt("2.2", "Feld", 58, "K2")];
    const stand: PlanStand = { ...PLAN, schritte: [{ titel: "Magnetostatik", stand: "kommend", teile, weg: { ...teile[0].weg, nummer: "2" } }] };
    const mitKacheln = {
      ...STAND,
      elemente: [
        { art: "tafel", id: "K1", ziel: "T", x: 110, y: 0, b: 96, h: 54, wer: "tutor" },
        { art: "tafel", id: "K2", ziel: "T", x: 110, y: 58, b: 96, h: 54, wer: "tutor" },
      ],
    } as BrettStand;
    vi.mocked(invoke).mockImplementation(async (befehl: string) => (befehl === "tutor_lektion_stand" ? stand : null));
    await act(async () => root.render(<Weg stand={mitKacheln} kisten={new Map([["K1", { x: 110, y: 0, b: 96, h: 54 }], ["K2", { x: 110, y: 58, b: 96, h: 54 }]])} />));
    await act(async () => {});
    const menues = box.querySelectorAll(".weg-menue");
    await act(async () => menues[0].querySelector("button")!.click());
    expect(invoke).toHaveBeenCalledWith("wb_ab_punkt", { brett: "B", nummer: 2, nochmal: true, abschnitt: 1 });
  });

  it("shows nothing outside a lesson", async () => {
    await zeige({ ...PLAN, ablauf: "uebung" });
    expect(box.innerHTML).toBe("");
  });

  it("names the place in the script by page, else in words", () => {
    expect(skriptZeile({ seite: 12 })).toBe("Skriptum S. 12");
    expect(skriptZeile({ abschnitt: "Kapitel 2" })).toBe("Skriptum: Kapitel 2");
    expect(skriptZeile({ datei: "D" })).toBeNull();
  });
});

describe("Weg der Theorie in der Übung (KW7b)", () => {
  const UEBUNG: PlanStand = {
    plan: "P",
    ablauf: "uebung",
    fertig: false,
    selbst: false,
    schritte: [{ titel: "Aufgabe 1", stand: "aktuell", teile: [] }],
    theorie: [
      {
        titel: "a1",
        stand: "aktuell",
        teile: [],
        weg: {
          nummer: "a1",
          hauptkachel: "K1",
          zustand: "aktuell",
          nebenkacheln: [],
          platz: [10, 0, 96, 54],
          quelle: { datei: "D", seite: 41 },
        },
      },
      {
        titel: "a2",
        stand: "kommend",
        teile: [],
        weg: { nummer: "a2", zustand: "kommt", nebenkacheln: [], platz: [10, 58, 96, 54] },
      },
    ],
  };

  it("shows the theory tiles as a way: line, the one to come dashed with its number, the script line", async () => {
    // Only the theory tile lies; the room of a2 is free (T6l: a covered room shows no placeholder).
    await zeige(UEBUNG, new Map([["K1", KISTEN.get("K1")!]]));
    // The laid tile wears „a1“ from its side-tile head; only the one to come carries a number here.
    const nummern = [...box.querySelectorAll(".weg-nummer")].map((n) => n.textContent);
    expect(nummern).toEqual(["a2"]);
    const platzhalter = box.querySelector(".weg-platzhalter");
    expect(platzhalter?.textContent).toBe("a2");
    const linien = box.querySelectorAll(".weg-linien line");
    expect(linien).toHaveLength(1);
    expect(linien[0].hasAttribute("data-kommt")).toBe(true);
    expect(box.querySelector(".weg-skript")?.textContent).toBe("Skriptum S. 41");
    // The menu of a lesson's tile („Von hier weiter“) is not for the exercise.
    expect(box.textContent).not.toContain("Von hier weiter");
  });

  it("draws nothing in an exercise without theory", async () => {
    await zeige({ ...UEBUNG, theorie: undefined });
    expect(box.querySelector(".weg-linien")).toBeNull();
  });
});

describe("Eingefügter Schritt (LK5)", () => {
  const MIT: PlanStand = {
    ...PLAN,
    zwischen: [
      {
        nach: 1,
        titel: "Zwischenrechnung",
        weg: {
          nummer: "1+1",
          zustand: "kommt",
          nebenkacheln: [],
          platz: [10, 58, 96, 54],
        },
      },
    ],
  };

  it("stands in the column after the step it follows, as a placeholder until its tile lies", async () => {
    // The core moved tile 2 down to make room for the step put in.
    await zeige(MIT, new Map([...KISTEN, ["K2", { x: 100, y: 2000, b: 960, h: 540 }]]));
    const nummern = [...box.querySelectorAll(".weg-nummer")].map(
      (n) => n.textContent,
    );
    expect(nummern).toEqual(["1", "1+1", "2", "3"]);
    const h = [...box.querySelectorAll<HTMLElement>(".weg-platzhalter")];
    expect(h.map((p) => p.textContent)).toEqual([
      "Zwischenrechnung",
      "Beispiel Kugel",
    ]);
    expect(h[0].style.top).toBe("580px");
    // The plan's own numbers and lines are still there: four tiles, three connections (one routed around 3).
    expect(box.querySelectorAll(".weg-linien line, .weg-linien polyline")).toHaveLength(3);
  });

  it("puts a chapter insertion immediately after its own section", () => {
    const anker = MIT.zwischen![0];
    const weg = (nummer: string) => ({ ...anker.weg, nummer });
    const kapitel = {
      ...PLAN.schritte[0],
      teile: [
        { titel: "Eins", stand: "aktuell" as const, teile: [], weg: weg("1.1") },
        { titel: "Zwei", stand: "kommend" as const, teile: [], weg: weg("1.2") },
      ],
    };
    const punkte = wegPunkte([kapitel], KISTEN, [
      { ...anker, abschnitt: 1, weg: weg("1.1+1") },
    ]);
    expect(punkte.map((p) => p.nummer)).toEqual(["1.1", "1.1+1", "1.2"]);
    expect(punkte.map((p) => p.kapitel)).toEqual([0, 0, 0]);
  });

  it("marks the laid tile as put in and offers no way to go on from it", async () => {
    const mit: PlanStand = {
      ...MIT,
      zwischen: [
        {
          ...MIT.zwischen![0],
          weg: {
            ...MIT.zwischen![0].weg,
            hauptkachel: "K3",
            zustand: "fertig",
          },
        },
      ],
    };
    const kisten = new Map(KISTEN).set("K3", {
      x: 100,
      y: 290,
      b: 960,
      h: 270,
    });
    vi.mocked(invoke).mockImplementation(async (befehl: string) =>
      befehl === "tutor_lektion_stand" ? mit : null,
    );
    await act(async () => root.render(<Weg stand={STAND} kisten={kisten} />));
    await act(async () => {});
    expect(box.querySelector(".weg-eingefuegt")?.textContent).toBe("eingefügt");
    const menues = [...box.querySelectorAll(".weg-menue")];
    const knoepfe = menues.map((m) =>
      [...m.querySelectorAll("button")].map((b) => b.textContent),
    );
    // Tiles 1, the put-in one and 2 lie; the put-in one has no „Von hier weiter“.
    expect(knoepfe).toHaveLength(3);
    expect(knoepfe[1]).not.toContain("Von hier weiter");
    expect(knoepfe[0]).toContain("Von hier weiter");
  });

  it("connects horizontal 2D Matrix-Raster neighbors side-to-side instead of bottom-to-top", async () => {
    const matrixPlan: PlanStand = {
      ...PLAN,
      schritte: [
        {
          titel: "Einstieg",
          stand: "aktuell",
          teile: [],
          weg: {
            nummer: "1",
            hauptkachel: "K1",
            zustand: "aktuell",
            nebenkacheln: [],
            platz: [3, 3, 116, 44],
          },
        },
        {
          titel: "Bild",
          stand: "kommend",
          teile: [],
          weg: {
            nummer: "2",
            hauptkachel: "K2",
            zustand: "kommt",
            nebenkacheln: [],
            platz: [123, 3, 116, 92],
          },
        },
      ],
    };
    const kisten = new Map([
      ["K1", { x: 30, y: 30, b: 1160, h: 440 }],
      ["K2", { x: 1230, y: 30, b: 1160, h: 920 }],
    ]);
    await zeige(matrixPlan, kisten);
    const linien = box.querySelectorAll(".weg-linien line");
    expect(linien).toHaveLength(1);
    expect(linien[0].getAttribute("x1")).toBe("1190");
    expect(linien[0].getAttribute("y1")).toBe("250");
    expect(linien[0].getAttribute("x2")).toBe("1230");
    expect(linien[0].getAttribute("y2")).toBe("490");
  });

  it("routes connecting line around intervening tile 4 in the 5-step matrix layout", async () => {
    const rects = [
      { id: "K1", platz: [3, 3, 116, 44] as [number, number, number, number], liegt: true },
      { id: "K2", platz: [123, 3, 116, 92] as [number, number, number, number], liegt: true },
      { id: "K3", platz: [3, 51, 56, 92] as [number, number, number, number], liegt: true },
      { id: "K4", platz: [63, 51, 56, 44] as [number, number, number, number], liegt: false },
      { id: "K5", platz: [63, 99, 116, 92] as [number, number, number, number], liegt: false },
    ];
    const matrixPlan: PlanStand = {
      ...PLAN,
      schritte: rects.map((r, i) => ({
        titel: `Schritt ${i + 1}`,
        stand: r.liegt ? ("aktuell" as const) : ("kommend" as const),
        teile: [],
        weg: {
          nummer: String(i + 1),
          ...(r.liegt ? { hauptkachel: r.id } : {}),
          zustand: r.liegt ? ("aktuell" as const) : ("kommt" as const),
          nebenkacheln: [],
          platz: r.platz,
        },
      })),
    };
    const kisten = new Map(
      rects
        .filter((r) => r.liegt)
        .map((r) => [r.id, { x: r.platz[0] * 10, y: r.platz[1] * 10, b: r.platz[2] * 10, h: r.platz[3] * 10 }]),
    );
    await zeige(matrixPlan, kisten);
    const poly = box.querySelectorAll(".weg-linien polyline");
    expect(poly).toHaveLength(1);
    const shapes = [...box.querySelectorAll(".weg-linien line, .weg-linien polyline")];
    expect(shapes).toHaveLength(4);
    const segmente: [number, number, number, number][] = [];
    for (const el of shapes) {
      if (el.tagName.toLowerCase() === "line") {
        segmente.push([
          Number(el.getAttribute("x1")),
          Number(el.getAttribute("y1")),
          Number(el.getAttribute("x2")),
          Number(el.getAttribute("y2")),
        ]);
      } else {
        const pts = (el.getAttribute("points") ?? "")
          .trim()
          .split(/\s+/)
          .map((s) => s.split(",").map(Number));
        for (let i = 1; i < pts.length; i++) {
          segmente.push([pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]]);
        }
      }
    }
    const trifft = (x1: number, y1: number, x2: number, y2: number, [x, y, b, h]: number[]) => {
      const [px, py, pb, ph] = [x * 10, y * 10, b * 10, h * 10];
      const steps = 40;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const sx = x1 + (x2 - x1) * t;
        const sy = y1 + (y2 - y1) * t;
        if (sx > px + 2 && sx < px + pb - 2 && sy > py + 2 && sy < py + ph - 2) return true;
      }
      return false;
    };
    for (const seg of segmente) {
      for (const r of rects) {
        expect(trifft(...seg, r.platz), `${seg} schneidet ${r.id}`).toBe(false);
      }
    }
  });

  it("shows a visible error and Wiederholen button inside the placeholder when laying failed (Karte 3478)", async () => {
    const fehlerPlan: PlanStand = {
      plan: "P-FEHLER",
      ablauf: "lektion",
      fertig: false,
      selbst: false,
      abschnitte: "AB1",
      schritte: [
        {
          titel: "Quantenlicht",
          stand: "aktuell",
          teile: [],
          weg: { nummer: "1", zustand: "aktuell", nebenkacheln: [], platz: [10, 0, 96, 54] },
        },
      ],
    };
    const mock = vi.mocked(invoke);
    mock.mockImplementation(async (cmd) => {
      if (cmd === "tutor_lektion_stand") return fehlerPlan;
      if (cmd === "erklaer_abschnitte") return [{ punkt: 0, tafel: "T1", fragen: [], formeln: [], drehbuch: [{ satz: "Offen.", befehle: [] }] }];
      if (cmd === "erklaer_stand") return { plan: "AB1", geplant: 1, bereit: 1, abschnitte: [{ punkt: 0, bereit: true, spielbar: true }] };
      if (cmd === "tutor_lektion_abschnitt") return 0;
      if (cmd === "brett_lesen") return STAND;
      if (cmd === "brett_anhaengen") throw "Platte voll";
      return null;
    });
    abspiel.leere();
    plan.leere();
    await plan.lies("B");
    const { planWeiter } = await import("./lektion");
    await expect(planWeiter("B")).rejects.toBe("Platte voll");
    expect(kachelFehler.stand("B")?.punkt).toBe(0);

    await zeige(fehlerPlan, new Map());
    const platzhalter = box.querySelector<HTMLElement>(".weg-platzhalter[data-fehler]");
    expect(platzhalter).not.toBeNull();
    expect(platzhalter?.querySelector('[role="alert"]')?.textContent).toContain("Platte voll");
    const knopf = platzhalter?.querySelector<HTMLButtonElement>("button");
    expect(knopf?.textContent).toBe("Wiederholen");

    // Clicking Wiederholen succeeds once brett_anhaengen works again.
    let retryGelegt = false;
    mock.mockImplementation(async (cmd) => {
      if (cmd === "tutor_lektion_stand") {
        return {
          ...fehlerPlan,
          schritte: [
            {
              ...fehlerPlan.schritte[0],
              weg: { ...fehlerPlan.schritte[0].weg!, ...(retryGelegt ? { hauptkachel: "K1" } : {}) },
            },
          ],
        };
      }
      if (cmd === "brett_lesen") return STAND;
      if (cmd === "brett_anhaengen") {
        retryGelegt = true;
        return { ...STAND, elemente: [{ art: "tafel", id: "K1", ziel: "T1", x: 10, y: 0, b: 96, h: 54 }] };
      }
      return null;
    });
    await act(async () => knopf!.click());
    expect(kachelFehler.stand("B")).toBeNull();
    expect(retryGelegt).toBe(true);
    abspiel.leere();
  });
});
