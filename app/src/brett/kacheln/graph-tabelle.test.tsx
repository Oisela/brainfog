// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrettKontext, Karte } from "../karten";
import { graphPunkt } from "./Graph";
import { leereAuswahl } from "./auswahl";
import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import type { BrettStand } from "../../../../typen/BrettStand";

const aufrufe: { befehl: string; args: Record<string, unknown> }[] = [];
vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (p: string) => p,
  invoke: async (befehl: string, args: Record<string, unknown>) => {
    aufrufe.push({ befehl, args });
    if (befehl === "wb_protokoll") return;
    throw new Error(befehl);
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const brettMit = (elemente: BrettLiegend[]): BrettStand => ({
  id: "01BRETT0000000000000000000",
  titel: "Physik",
  elemente,
  fremde: [],
  verbindungen: [],
  schritte: [],
  gemeldet: [],
});

const graphBasis: Extract<BrettLiegend, { art: "graph" }> = {
  art: "graph",
  id: "01GRAPH0000000000000000000",
  x: 0,
  y: 0,
  b: 40,
  h: 30,
  titel: "Feldstärke",
  variable: "r",
  funktionen: [{ ausdruck: "Q / r^2", name: "E(r)" }],
  x_achse: { von: 0, bis: 4, name: "r", einheit: "m" },
  y_achse: { von: 0, bis: 4, name: "E", einheit: "N/C" },
  regler: [{ name: "Q", von: 0.5, bis: 4, wert: 1, schritt: 0.5 }],
  wer: "tutor",
};

const tabelleBasis: Extract<BrettLiegend, { art: "tabelle" }> = {
  art: "tabelle",
  id: "01TABELLE00000000000000000",
  x: 45,
  y: 0,
  b: 28,
  h: 24,
  titel: "Messwerte",
  graph: graphBasis.id,
  spalten: [
    { name: "r", einheit: "m" },
    { name: "Hinweis" },
  ],
  zeilen: [
    [1, "nah"],
    [2, "mittel"],
    [3.5, "fern"],
    ["unbekannt", "kein x"],
  ],
  wer: "tutor",
};

describe("Graph und Tabelle (I1)", () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
    aufrufe.length = 0;
    leereAuswahl();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
    leereAuswahl();
  });

  const zeige = (stand: BrettStand) =>
    act(async () =>
      root.render(
        <BrettKontext.Provider value={stand}>
          {stand.elemente.map((el) => (
            <Karte key={el.id} el={el} />
          ))}
        </BrettKontext.Provider>,
      ),
    );

  it("draws axes with German numbers, unit labels and one path per function, breaking at pole 1/r^2", async () => {
    const graph: BrettLiegend = {
      ...graphBasis,
      regler: undefined,
      funktionen: [
        { ausdruck: "1 / r^2", name: "E(r)" },
        { ausdruck: "0.5 * r", name: "linear", farbe: "gruen" },
      ],
      x_achse: { von: 0, bis: 3, name: "r", einheit: "m" },
      y_achse: { von: -1, bis: 4, name: "E", einheit: "N/C" },
    };
    await zeige(brettMit([graph]));
    const g = box.querySelector<HTMLElement>(`[data-id="${graph.id}"]`)!;
    expect(g.textContent).toContain("r in m");
    expect(g.textContent).toContain("E in N/C");
    // Step 0.5 produces German decimal comma in ticks.
    expect(g.textContent).toContain("0,5");
    // Legend appears when there is more than one function.
    expect(g.querySelector(".brett-graph-legende")?.textContent).toContain("E(r)");
    expect(g.querySelector(".brett-graph-legende")?.textContent).toContain("linear");
    // Thin zero line when 0 lies inside y_achse (-1..4).
    expect(g.querySelector(".brett-graph-null")).not.toBeNull();

    const pfade = g.querySelectorAll<SVGPathElement>("path.brett-graph-kurve");
    expect(pfade).toHaveLength(2);
    const polPfad = pfade[0].getAttribute("d")!;
    expect(polPfad).toMatch(/^M/);
    expect(polPfad).not.toContain("NaN");
    expect(polPfad).not.toContain("Infinity");
    // Pole at r = 0 starts only once curve enters visible y range, no vertical line from x = 0.
    const ersterPunktX = Number(polPfad.slice(1).split(/[\s,]+/)[0]);
    const yAchseX = Number(g.querySelector(".brett-graph-achse")!.getAttribute("x1"));
    expect(ersterPunktX).toBeGreaterThan(yAchseX);
  });

  it("breaks a pole jumping across the plot (1/(x-1)) instead of drawing a vertical line", async () => {
    const pol: BrettLiegend = {
      ...graphBasis,
      regler: undefined,
      variable: undefined,
      funktionen: [{ ausdruck: "1 / (x - 1)" }],
      x_achse: { von: 0, bis: 2 },
      y_achse: { von: -5, bis: 5 },
    };
    await zeige(brettMit([pol]));
    const d = box.querySelector(`[data-id="${pol.id}"] path.brett-graph-kurve`)!.getAttribute("d")!;
    // Two separate subpaths (`M ...` twice): one left of x=1, one right of x=1.
    expect(d.match(/M/g)?.length).toBe(2);
  });

  it("updates curve on slider move, keeps old curve dashed, and resets on log update", async () => {
    await zeige(brettMit([graphBasis]));
    const g = box.querySelector<HTMLElement>(`[data-id="${graphBasis.id}"]`)!;
    const pfadVorher = g.querySelector("path.brett-graph-kurve")!.getAttribute("d");
    expect(g.querySelectorAll("path.brett-graph-alt")).toHaveLength(0);

    const schieber = g.querySelector<HTMLInputElement>('input[type="range"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(schieber, "2");
      schieber.dispatchEvent(new Event("input", { bubbles: true }));
      schieber.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const pfadNachher = g.querySelector("path.brett-graph-kurve")!.getAttribute("d");
    expect(pfadNachher).not.toBe(pfadVorher);
    const alt = g.querySelectorAll("path.brett-graph-alt");
    expect(alt).toHaveLength(1);
    expect(alt[0].getAttribute("d")).toBe(pfadVorher);

    // Log updates the slider value -> slider adopts the new value, dashed curve disappears.
    await zeige(brettMit([{ ...graphBasis, regler: [{ name: "Q", von: 0.5, bis: 4, wert: 3, schritt: 0.5 }] }]));
    expect(schieber.value).toBe("3");
    expect(g.querySelectorAll("path.brett-graph-alt")).toHaveLength(0);
  });

  it("shows error message for broken expressions without crashing", async () => {
    const kaputt: BrettLiegend = {
      ...graphBasis,
      regler: undefined,
      funktionen: [{ ausdruck: "1 / unbekannt" }],
    };
    await zeige(brettMit([kaputt]));
    const g = box.querySelector<HTMLElement>(`[data-id="${kaputt.id}"]`)!;
    expect(g.querySelectorAll("path.brett-graph-kurve")).toHaveLength(0);
    expect(g.textContent).toContain("unbekannt");
  });

  it("moves the graph point on row click and Enter, and logs wb_gezeigt", async () => {
    await zeige(brettMit([graphBasis, tabelleBasis]));
    const g = box.querySelector<HTMLElement>(`[data-id="${graphBasis.id}"]`)!;
    const t = box.querySelector<HTMLElement>(`[data-id="${tabelleBasis.id}"]`)!;

    expect(t.textContent).toContain("r in m");
    expect(t.textContent).toContain("3,5");
    expect(g.querySelector("circle.brett-graph-punkt")).toBeNull();

    const zeilen = t.querySelectorAll<HTMLTableRowElement>("tbody tr");
    // Row 0: r = 1, Q = 1 -> y = 1.
    await act(async () => zeilen[0].click());
    expect(zeilen[0].classList.contains("gewaehlt")).toBe(true);
    const p1 = g.querySelector("circle.brett-graph-punkt");
    expect(p1).not.toBeNull();
    const x1 = Number(p1!.getAttribute("cx"));
    const y1 = Number(p1!.getAttribute("cy"));
    expect(aufrufe).toEqual([
      {
        befehl: "wb_protokoll",
        args: {
          ereignis: {
            art: "wb_gezeigt",
            brett: "01BRETT0000000000000000000",
            wer: "ich",
            stelle: { kachel: tabelleBasis.id, zeile: 0 },
          },
        },
      },
    ]);

    // Row 1 via Enter: r = 2, Q = 1 -> y = 0.25 (moved right and down, so cx larger, cy larger in SVG).
    await act(async () => zeilen[1].dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(zeilen[1].classList.contains("gewaehlt")).toBe(true);
    const p2 = g.querySelector("circle.brett-graph-punkt")!;
    expect(Number(p2.getAttribute("cx"))).toBeGreaterThan(x1);
    expect(Number(p2.getAttribute("cy"))).toBeGreaterThan(y1);
    expect(aufrufe).toHaveLength(2);

    // Row 3 has non-numeric x -> no point in graph.
    await act(async () => zeilen[3].click());
    expect(g.querySelector("circle.brett-graph-punkt")).toBeNull();

    // Spacebar also selects row 2 and shows its point.
    await act(async () => zeilen[2].dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true })));
    expect(zeilen[2].classList.contains("gewaehlt")).toBe(true);
    expect(g.querySelector("circle.brett-graph-punkt")).not.toBeNull();
  });

  it("uses numeric 2nd column as y and hides point when outside axes", async () => {
    const messTab: BrettLiegend = {
      ...tabelleBasis,
      spalten: [{ name: "r" }, { name: "E" }],
      zeilen: [
        [2, 3],
        [2, 10],
      ],
    };
    await zeige(brettMit([graphBasis, messTab]));
    const g = box.querySelector<HTMLElement>(`[data-id="${graphBasis.id}"]`)!;
    const zeilen = box.querySelectorAll<HTMLTableRowElement>(`[data-id="${messTab.id}"] tbody tr`);
    await act(async () => zeilen[0].click());
    expect(g.querySelector("circle.brett-graph-punkt")).not.toBeNull();
    // Row 1 has y = 10 > y_achse.bis (4) -> outside axes, no point.
    await act(async () => zeilen[1].click());
    expect(g.querySelector("circle.brett-graph-punkt")).toBeNull();
  });

  it("handles a table without a graph without a point or crash", async () => {
    const allein: BrettLiegend = { ...tabelleBasis, graph: undefined };
    await zeige(brettMit([allein]));
    const t = box.querySelector<HTMLElement>(`[data-id="${allein.id}"]`)!;
    const zeilen = t.querySelectorAll<HTMLTableRowElement>("tbody tr");
    await act(async () => zeilen[0].click());
    expect(zeilen[0].classList.contains("gewaehlt")).toBe(true);
    expect(box.querySelector("circle.brett-graph-punkt")).toBeNull();
  });

  it("renders axis formulas with KaTeX outside SVG and sets groesse class", async () => {
    const mitFormeln = {
      ...graphBasis,
      x_achse: { von: 0, bis: 4, name: "$r$", einheit: "m" },
      y_achse: { von: 0, bis: 4, name: "$E$", einheit: "N/C" },
      groesse: "gross",
    } as BrettLiegend;
    await zeige(brettMit([mitFormeln]));
    const g = box.querySelector<HTMLElement>(`[data-id="${graphBasis.id}"]`)!;
    expect(g.querySelectorAll("svg text.brett-graph-beschriftung")).toHaveLength(0);
    expect(g.querySelector(".brett-graph-y .katex")).not.toBeNull();
    expect(g.querySelector(".brett-graph-x .katex")).not.toBeNull();
    expect(g.textContent).not.toContain("$");
    expect(g.classList.contains("brett-graph-gross")).toBe(true);
  });

  it("maps axis points to SVG coordinates inside axes and returns null outside", () => {
    const mitte = graphPunkt(graphBasis, [2, 2]);
    expect(mitte).not.toBeNull();
    expect(mitte!.x).toBeGreaterThan(0);
    expect(mitte!.x).toBeLessThan(mitte!.svgW);
    expect(mitte!.y).toBeGreaterThan(0);
    expect(mitte!.y).toBeLessThan(mitte!.svgH);
    expect(graphPunkt(graphBasis, [-1, 2])).toBeNull();
    expect(graphPunkt(graphBasis, [2, 5])).toBeNull();
  });

  it("handles zero or inverted axis spans without NaN or Infinity in SVG (#2623)", async () => {
    const flach: Extract<BrettLiegend, { art: "graph" }> = {
      ...graphBasis,
      x_achse: { von: 2, bis: 2, name: "x" },
      y_achse: { von: 2, bis: 2, name: "y" },
    };
    const tab: BrettLiegend = { ...tabelleBasis, zeilen: [[2, 2]] };
    expect(graphPunkt(flach, [2, 2])).toBeNull();
    await zeige(brettMit([flach, tab]));
    const t = box.querySelector<HTMLElement>(`[data-id="${tab.id}"]`)!;
    await act(async () => t.querySelector<HTMLTableRowElement>("tbody tr")!.click());
    const svg = box.querySelector<SVGSVGElement>(`[data-id="${flach.id}"] svg`)!;
    expect(svg.innerHTML).not.toMatch(/NaN|Infinity/);
    expect(svg.querySelector("circle.brett-graph-punkt")).toBeNull();
  });

  it("renders display fractions with square-root denominators in table cells without clipping rules (#2888)", async () => {
    const fock = String.raw`$|n\rangle=\dfrac{(\hat a^\dagger)^n}{\sqrt{n!}}|0\rangle$`;
    const tab: BrettLiegend = {
      ...tabelleBasis,
      graph: undefined,
      spalten: [{ name: "Zustand" }, { name: "Formel" }],
      zeilen: [["Fock", fock]],
    };
    await zeige(brettMit([tab]));
    const td = box.querySelector<HTMLTableCellElement>(`[data-id="${tab.id}"] tbody tr td:nth-child(2)`)!;
    expect(td.querySelector(".katex .mfrac .sqrt")).not.toBeNull();
    expect(td.querySelector(".katex-error, .brett-formel-kaputt")).toBeNull();
    expect(td.textContent).not.toContain("$");

    const css = readFileSync(resolve(__dirname, "./graph-tabelle.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const katexRegel = /\.brett-tabelle\s+th\s+\.katex,\s*\.brett-tabelle\s+td\s+\.katex\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(katexRegel).toMatch(/display:\s*inline-block/);
    expect(katexRegel).toMatch(/vertical-align:\s*baseline/);
    expect(katexRegel).toMatch(/padding-block:\s*0?\.\d+em/);
    expect(katexRegel).toMatch(/line-height:\s*1\.2/);
    expect(katexRegel).not.toMatch(/overflow(-[xy])?:\s*(hidden|auto|scroll|clip)/);

    const tdRegel = /\.brett-tabelle\s+td\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(tdRegel).not.toMatch(/overflow(-[xy])?:\s*(hidden|auto|scroll|clip)/);
    expect(tdRegel).not.toMatch(/(^|[;\s])height:/);
  });
});
