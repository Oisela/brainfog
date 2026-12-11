// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Gestrichen, Maus, ovale, striche, Zeichen } from "./Zeichen";
import { fuehrung, reglerZug } from "./fuehrung";
import { abspiel } from "./lektion";
import { registriereDreid } from "./kacheln/dreid-orte";
import { graphPunkt } from "./kacheln/Graph";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { Zeiger } from "../../../typen/Zeiger";
import type { BrettEreignis } from "./api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const GRAPH: Extract<BrettLiegend, { art: "graph" }> = {
  art: "graph",
  id: "01GRAPHZEICHEN000000000000",
  x: 0,
  y: 0,
  b: 40,
  h: 30,
  funktionen: [{ ausdruck: "x" }],
  x_achse: { von: 0, bis: 4, name: "$r$", einheit: "m" },
  y_achse: { von: 0, bis: 4, name: "$E$", einheit: "N/C" },
  wer: "tutor",
};

const DREID: Extract<BrettLiegend, { art: "dreid" }> = {
  art: "dreid",
  id: "01DREIDZEICHEN000000000000",
  x: 0,
  y: 0,
  b: 40,
  h: 30,
  feld: { x: "x", y: "y", z: "z" },
  wer: "tutor",
};

describe("Zeichen auf Graph und 3D", () => {
  let welt: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    welt = document.createElement("div");
    welt.getBoundingClientRect = () => new DOMRect(0, 0, 800, 600);
    document.body.appendChild(welt);
  });

  afterEach(async () => {
    await act(async () => root?.unmount());
    welt.remove();
  });

  it("sets the circle on a graph point inside the axes, also at 130 %, and falls back to the tile outside", async () => {
    const kisten = new Map([[GRAPH.id, { x: 0, y: 0, b: 400, h: 300 }]]);
    const host = document.createElement("div");
    welt.appendChild(host);
    root = createRoot(host);

    // The surface zooms to 130 %: on screen the tile is 520 × 390. `getScreenCTM` is not asked, WebKit
    // leaves that zoom out of it (overall view 0.6, finding 3).
    const kachelBox = (el: HTMLDivElement | null) => {
      if (el) el.getBoundingClientRect = () => new DOMRect(0, 0, 520, 390);
    };
    // A box taller than the viewBox: "meet" scales by 1.3 and centers (65 px above and below).
    const svgBox = (el: SVGSVGElement | null) => {
      if (el) {
        el.getBoundingClientRect = () => new DOMRect(10, 20, 520, 390);
        el.getScreenCTM = () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }) as DOMMatrix;
      }
    };

    await act(async () =>
      root.render(
        <>
          <div data-id={GRAPH.id} ref={kachelBox}>
            <svg className="brett-graph-svg" viewBox="0 0 400 200" ref={svgBox} />
          </div>
          <Zeichen
            zeiger={[
              { art: "kreis", stelle: { kachel: GRAPH.id, punkt: [3, 3] }, farbe: "accent" },
              { art: "kreis", stelle: { kachel: GRAPH.id, punkt: [9, 3] }, farbe: "rot" },
            ]}
            kisten={kisten}
            elemente={[GRAPH]}
            dauer={1500}
          />
        </>,
      ),
    );

    const kreise = host.querySelectorAll("svg.brett-zeichen ellipse");
    expect(kreise).toHaveLength(2);
    const rxInnen = Number(kreise[0].getAttribute("rx"));
    const cxInnen = Number(kreise[0].getAttribute("cx"));
    const cyInnen = Number(kreise[0].getAttribute("cy"));
    const ort = graphPunkt(GRAPH, [3, 3])!;
    expect(rxInnen).toBeLessThan(40);
    // Back in world pixels: screen divided by 1.3.
    expect(cxInnen).toBeCloseTo((10 + 1.3 * ort.x) / 1.3);
    expect(cyInnen).toBeCloseTo((20 + 65 + 1.3 * ort.y) / 1.3);

    // Outside x_achse -> falls back to the whole tile.
    expect(Number(kreise[1].getAttribute("rx"))).toBeGreaterThan(200);
  });

  it("uses the 3D registry for punkt on dreid and falls back when null", async () => {
    const frei = registriereDreid(DREID.id, (p) => (p[0] > 5 ? null : new DOMRect(280, 70, 24, 24)));
    const kisten = new Map([[DREID.id, { x: 0, y: 0, b: 400, h: 300 }]]);
    const host = document.createElement("div");
    welt.appendChild(host);
    root = createRoot(host);

    const kachelBox = (el: HTMLDivElement | null) => {
      if (el) el.getBoundingClientRect = () => new DOMRect(0, 0, 400, 300);
    };

    try {
      await act(async () =>
        root.render(
          <>
            <div data-id={DREID.id} ref={kachelBox} />
            <Zeichen
              zeiger={[
                { art: "kreis", stelle: { kachel: DREID.id, punkt: [1, 2, 0] }, farbe: "accent" },
                { art: "kreis", stelle: { kachel: DREID.id, punkt: [9, 2, 0] }, farbe: "rot" },
              ]}
              kisten={kisten}
              elemente={[DREID]}
              dauer={1500}
            />
          </>,
        ),
      );
      const kreise = host.querySelectorAll("svg.brett-zeichen ellipse");
      expect(kreise).toHaveLength(2);
      expect(Number(kreise[0].getAttribute("rx"))).toBeLessThan(40);
      expect(Number(kreise[0].getAttribute("cx"))).toBeCloseTo(292, 0);
      expect(Number(kreise[0].getAttribute("cy"))).toBeCloseTo(82, 0);
      expect(Number(kreise[1].getAttribute("rx"))).toBeGreaterThan(200);
    } finally {
      frei();
    }
  });
});

describe("Zeichen an Zeile, Term und Kachel", () => {
  let host: HTMLDivElement;
  let root: Root;
  const box = (x: number, y: number, b: number, h: number) => (el: Element | null) => {
    if (el) el.getBoundingClientRect = () => new DOMRect(x, y, b, h);
  };
  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  const kisten = new Map([["R", { x: 0, y: 0, b: 650, h: 200 }], ["T", { x: 0, y: 300, b: 300, h: 120 }], ["L", { x: 0, y: 500, b: 600, h: 200 }]]);
  const zeige = (zeiger: Zeiger[]) =>
    act(async () =>
      root.render(
        <>
          <div data-id="R" ref={box(0, 0, 650, 200)}>
            <div data-zeile="1" ref={box(0, 60, 618, 50)}>
              <span className="t-e" ref={box(300, 70, 40, 30)} />
            </div>
          </div>
          <div data-id="T" ref={box(0, 300, 300, 120)}>
            <table>
              <tbody>
                <tr data-zeile="0" ref={box(0, 340, 300, 30)} />
              </tbody>
            </table>
          </div>
          <div data-id="L" ref={box(0, 500, 600, 200)}>
            <div className="lb-zeile" data-zeile="Z-a" ref={box(0, 520, 600, 40)} />
            <div className="lb-zeile lb-verdeckt" data-zeile="Z-b" ref={box(0, 580, 600, 40)} />
          </div>
          <Zeichen zeiger={zeiger} kisten={kisten} elemente={[]} dauer={1500} />
        </>,
      ),
    );

  it("circles a term closely, not the whole line; the whole tile gets a frame (overall view 0.6, finding 3)", async () => {
    await zeige([
      { art: "kreis", stelle: { kachel: "R", zeile: 1, marke: "t-e" } },
      { art: "kreis", stelle: { kachel: "R" } },
    ]);
    const kreis = host.querySelector("svg.brett-zeichen ellipse")!;
    expect([kreis.getAttribute("cx"), kreis.getAttribute("cy"), kreis.getAttribute("rx"), kreis.getAttribute("ry")].map(Number)).toEqual([320, 85, 32, 23]);
    const rahmen = host.querySelector("svg.brett-zeichen rect.rahmen")!;
    expect(Number(rahmen.getAttribute("width"))).toBe(662);
    expect(host.querySelectorAll("svg.brett-zeichen ellipse")).toHaveLength(1);
  });

  it("finds line n of the solution sheet top to bottom, though its lines carry IDs (T6n, Zeitdruck)", async () => {
    await zeige([{ art: "farbe", stelle: { kachel: "L", zeile: 1 } }]);
    const f = host.querySelector("svg.brett-zeichen rect")!;
    expect([f.getAttribute("y"), f.getAttribute("height")].map(Number)).toEqual([578, 44]);
  });

  it("colors only the row of a table it names", async () => {
    await zeige([{ art: "farbe", stelle: { kachel: "T", zeile: 0 } }]);
    const f = host.querySelector("svg.brett-zeichen rect")!;
    expect([f.getAttribute("y"), f.getAttribute("height")].map(Number)).toEqual([338, 34]);
  });

  it("bends an arrow beside the formulas, from the right of one to below the other", async () => {
    await zeige([{ art: "pfeil", stelle: { kachel: "R", zeile: 1 }, nach: { kachel: "T", zeile: 0 } }]);
    expect(host.querySelector("svg.brett-zeichen path")!.getAttribute("d")).toBe("M630,85 C690,85 150,468 150,378");
  });

  it("comes only after its wait, once the line it points into stands", async () => {
    vi.useFakeTimers();
    try {
      await act(async () => root.render(<Zeichen zeiger={[{ art: "kreis", stelle: { kachel: "R", zeile: 1 } }]} kisten={kisten} elemente={[]} dauer={1500} ab={2000} />));
      expect(host.querySelector("svg.brett-zeichen")).toBeNull();
      await act(async () => vi.advanceTimersByTime(2000));
      expect(host.querySelector("svg.brett-zeichen")).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves a placeholder while it waits, so the step before already steps back (rule 3, F15)", async () => {
    vi.useFakeTimers();
    try {
      const kreis: Zeiger[] = [{ art: "kreis", stelle: { kachel: "R", zeile: 1 } }];
      await act(async () =>
        root.render(
          <>
            <Zeichen key="1" zeiger={kreis} kisten={kisten} elemente={[]} dauer={1500} />
            <Zeichen key="2" zeiger={kreis} kisten={kisten} elemente={[]} dauer={1500} ab={2000} />
          </>,
        ),
      );
      // What the rule in brett.css (`:has(~ …)`) looks for.
      expect(host.querySelector("svg.brett-zeichen ~ .brett-zeichen-bald")).not.toBeNull();
      expect(host.querySelectorAll("svg.brett-zeichen")).toHaveLength(1);
      await act(async () => vi.advanceTimersByTime(2000));
      expect(host.querySelector(".brett-zeichen-bald")).toBeNull();
      expect(host.querySelectorAll("svg.brett-zeichen")).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("finds the term from the layer above the tiles, where the board draws its signs (0.7, G3)", async () => {
    await act(async () =>
      root.render(
        <div className="brett-welt">
          <div data-id="R" ref={box(0, 0, 650, 200)}>
            <div data-zeile="1" ref={box(0, 60, 618, 50)}>
              <span className="t-e" ref={box(300, 70, 40, 30)} />
            </div>
          </div>
          <div className="brett-ebene">
            <Zeichen zeiger={[{ art: "kreis", stelle: { kachel: "R", zeile: 1, marke: "t-e" } }]} kisten={kisten} elemente={[]} dauer={1500} />
          </div>
        </div>,
      ),
    );
    const kreis = host.querySelector("svg.brett-zeichen ellipse")!;
    expect([kreis.getAttribute("cx"), kreis.getAttribute("rx")].map(Number)).toEqual([320, 32]);
  });

  it("strikes a term through", async () => {
    await zeige([{ art: "streichen", stelle: { kachel: "R", zeile: 1, marke: "t-e" } }]);
    // Not among the signs that fade out after `dauer`: a struck term stays struck while the voice
    // talks on or the board pauses (test point 5), until `Gestrichen` takes it over.
    expect(host.querySelector("svg.brett-zeichen line.streich")).toBeNull();
    const strich = host.querySelector("svg.brett-gestrichen.brett-streicht line.streich")!;
    expect(["x1", "y1", "x2", "y2"].map((a) => Number(strich.getAttribute(a)))).toEqual([296, 70 + 30 * 0.62, 344, 70 + 30 * 0.38]);
    // The mouse is not among the signs that fade (UZ1).
    expect(host.querySelector("svg.brett-zeichen .brett-maus")).toBeNull();
  });

  it("does not let two circles side by side in one step cover each other (UZ1)", async () => {
    await act(async () =>
      root.render(
        <>
          <div data-id="R" ref={box(0, 0, 650, 200)}>
            <div data-zeile="1" ref={box(0, 60, 618, 50)}>
              <span className="t-a" ref={box(300, 70, 40, 30)} />
              <span className="t-b" ref={box(345, 70, 40, 30)} />
            </div>
          </div>
          <Zeichen
            zeiger={[
              { art: "kreis", stelle: { kachel: "R", zeile: 1, marke: "t-a" } },
              { art: "kreis", stelle: { kachel: "R", zeile: 1, marke: "t-b" } },
            ]}
            kisten={kisten}
            elemente={[]}
            dauer={1500}
          />
        </>,
      ),
    );
    const [a, b] = [...host.querySelectorAll("svg.brett-zeichen ellipse")].map((e) => ["cx", "rx"].map((n) => Number(e.getAttribute(n))));
    expect(a[0] + a[1]).toBeLessThanOrEqual(b[0] - b[1]);
  });

  it("the tutor's mouse points at the place of each step, gliding from where it pointed before, and stays where it was when the place is not drawn (UZ1)", async () => {
    const lege = (stelle: { kachel: string; zeile?: number; marke?: string }) =>
      act(async () =>
        root.render(
          <>
            <div data-id="R" ref={box(0, 0, 650, 200)}>
              <div data-zeile="1" ref={box(0, 60, 618, 50)}>
                <span className="t-e" ref={box(300, 70, 40, 30)} />
              </div>
            </div>
            <Maus stelle={stelle} kisten={kisten} elemente={[]} />
          </>,
        ),
      );
    await lege({ kachel: "R", zeile: 1, marke: "t-e" });
    const maus = () => host.querySelector<SVGGElement>("svg.brett-mausbahn .brett-maus")!;
    // The tip at the lower part of the term, as in the design (erklaeren); it glides there.
    expect(maus().style.transform).toBe("translate(316px, 94px)");
    expect(maus().style.transition).toContain("transform");
    // A step without signs: the line it talks about.
    await lege({ kachel: "R", zeile: 1 });
    expect(maus().style.transform).toBe("translate(60px, 104px)");
    // A tile not drawn (yet): it stays visible where it was.
    await lege({ kachel: "X" });
    expect(maus().style.transform).toBe("translate(60px, 104px)");
  });

  it("rests below right of the tile when a step points nowhere, and follows an engine that leads it, carrying and lighting up (E1)", async () => {
    let neben: HTMLElement | null = null;
    const lege = (ruht: boolean) =>
      act(async () =>
        root.render(
          <>
            <div data-id="R" ref={box(0, 0, 650, 200)}>
              <div data-zeile="1" ref={box(0, 60, 618, 50)} />
            </div>
            <div data-id="T" ref={box(0, 300, 300, 120)}>
              <span ref={(e) => { box(20, 320, 100, 30)(e); neben = e; }} />
            </div>
            <Maus stelle={{ kachel: "R", zeile: 1 }} kisten={kisten} elemente={[]} ruht={ruht} />
          </>,
        ),
      );
    await lege(true);
    const maus = () => host.querySelector<SVGGElement>("svg.brett-mausbahn .brett-maus")!;
    expect(maus().style.transform).toBe("translate(664px, 210px)");
    // An engine takes the lead: it glides from where it rests to the side formula, which lights up.
    await act(async () => fuehrung.setze({ nach: { kachel: "T", el: neben! }, ms: 900, leuchten: [{ kachel: "T", el: neben! }] }));
    expect(maus().style.transform).toBe("translate(60px, 344px)");
    expect(maus().style.transition).toContain("900ms");
    expect(host.querySelectorAll(".brett-leuchtet").length).toBe(1);
    await act(async () => fuehrung.setze({ nach: { kachel: "T", el: neben! }, ms: 300, traegt: "<b>4πr²</b>" }));
    expect(maus().querySelector(".brett-traegt")!.textContent).toBe("4πr²");
    // Given back: it rests again, carrying nothing.
    await act(async () => fuehrung.setze(null));
    expect(maus().style.transform).toBe("translate(664px, 210px)");
    expect(maus().querySelector(".brett-traegt")).toBeNull();
    expect(host.querySelector(".brett-leuchtet")).toBeNull();
  });

  it("hands over to a tafel's own mouse: out of the way and faded, one pointer to follow (E5)", async () => {
    const uebergabe = vi.spyOn(abspiel, "mausAn").mockImplementation(() => {});
    await act(async () =>
      root.render(
        <>
          <div data-id="T" ref={box(0, 300, 300, 120)} />
          <Maus stelle={{ kachel: "T", punkt: [0.5, 0.5] }} kisten={kisten} elemente={[{ art: "tafel", id: "T", x: 0, y: 30, b: 30, h: 12, ziel: "x", wer: "tutor" } as unknown as BrettLiegend]} />
        </>,
      ),
    );
    const maus = host.querySelector<SVGGElement>("svg.brett-mausbahn .brett-maus")!;
    expect(maus.classList.contains("drin")).toBe(true);
    // Told where it was, as shares of the tile, so the tile's mouse goes on from there.
    expect(uebergabe).toHaveBeenCalledTimes(1);
    expect(uebergabe.mock.calls[0][0]).toBe("T");
    expect(uebergabe.mock.calls[0][1].every((v: number) => v >= 0 && v <= 1)).toBe(true);
    uebergabe.mockRestore();
    expect(maus.style.transform).toBe("translate(314px, 430px)");
  });

  it("shows a term lit in its colour together with the slider of its name (E3), and moves a slider with the pointer (E4)", async () => {
    vi.useFakeTimers();
    try {
      const flaeche = (zeiger: Zeiger[]) =>
        act(async () =>
          root.render(
            <>
              <div data-id="R" ref={box(0, 0, 650, 200)}>
                <div data-zeile="1" ref={box(0, 60, 618, 50)}>
                  <span className="t-e" ref={box(300, 70, 40, 30)} />
                </div>
              </div>
              <div data-id="G" ref={box(0, 300, 300, 120)}>
                <div className="brett-graph-regler">
                  <label ref={box(10, 380, 200, 20)}>
                    <input type="range" aria-label="e" min={0} max={4} defaultValue={1} ref={box(30, 382, 160, 16)} />
                  </label>
                </div>
              </div>
              <Zeichen key={zeiger[0].art} zeiger={zeiger} kisten={new Map([...kisten, ["G", { x: 0, y: 300, b: 300, h: 120 }]])} elemente={[]} dauer={3000} />
            </>,
          ),
        );
      await flaeche([{ art: "zeigen", stelle: { kachel: "R", zeile: 1, marke: "t-e" }, farbe: "gruen" }]);
      const lit = [...host.querySelectorAll<SVGRectElement>("svg.brett-zeichen rect.gefuellt")];
      expect(lit.length).toBe(2);
      // The slider in the colour of its term.
      expect(lit[1].style.color).toBe(lit[0].style.color);
      expect(lit[1].style.color).not.toBe("");
      const zuege: unknown[] = [];
      const weg = reglerZug.abonniere(() => zuege.push(reglerZug.wert()));
      const wege: string[] = [];
      const weg2 = fuehrung.abonniere(() => wege.push(fuehrung.wert() ? (fuehrung.wert()!.nach.anteil?.[0].toFixed(2) ?? "?") : "-"));
      await flaeche([{ art: "regler", stelle: { kachel: "G" }, regler: "e", wert: 3 }]);
      await act(async () => vi.advanceTimersByTime(3000));
      weg();
      weg2();
      // To the thumb where it stands, then along to 3 of 0 to 4 while the graph follows, then let go.
      expect(wege).toEqual(["0.25", "0.75", "-"]);
      expect(zuege).toEqual([{ kachel: "G", regler: "e", wert: 3, ms: 1200 }]);
      // Cut off before it took the slider (E7): the slider stands at its new value at once, the pointer is free.
      const z2: unknown[] = [];
      const weg3 = reglerZug.abonniere(() => z2.push(reglerZug.wert()));
      await flaeche([{ art: "zeigen", stelle: { kachel: "R" } }]);
      await flaeche([{ art: "regler", stelle: { kachel: "G" }, regler: "e", wert: 2 }]);
      await act(async () => vi.advanceTimersByTime(300));
      await act(async () => root.render(<></>));
      weg3();
      expect(z2).toEqual([{ kachel: "G", regler: "e", wert: 2, ms: 0 }]);
      expect(fuehrung.wert()).toBeNull();
      // "Weniger Bewegung" (E8): no pointer, the value just stands.
      vi.spyOn(window, "matchMedia").mockReturnValue({ matches: true } as MediaQueryList);
      const z3: unknown[] = [];
      const weg4 = reglerZug.abonniere(() => z3.push(reglerZug.wert()));
      await flaeche([{ art: "regler", stelle: { kachel: "G" }, regler: "e", wert: 1 }]);
      weg4();
      expect(z3).toEqual([{ kachel: "G", regler: "e", wert: 1, ms: 0 }]);
      expect(fuehrung.wert()).toBeNull();
      vi.restoreAllMocks();
    } finally {
      vi.useRealTimers();
    }
  });

  it("narrows only ellipses that would cover each other, along the axis the terms lie apart on (UZ1)", () => {
    const [a, b, c] = ovale([
      { x: 0, y: 0, b: 40, h: 30 },
      { x: 45, y: 0, b: 40, h: 30 },
      { x: 0, y: 200, b: 40, h: 30 },
    ]);
    expect(a.rx + b.rx).toBeLessThanOrEqual(b.cx - a.cx);
    expect(a.ry).toBe(23);
    expect(c).toEqual({ cx: 20, cy: 215, rx: 32, ry: 23 });
    // One above the other: the heights give way.
    const [o, u] = ovale([{ x: 0, y: 0, b: 40, h: 30 }, { x: 0, y: 32, b: 40, h: 30 }]);
    expect(o.ry + u.ry).toBeLessThanOrEqual(u.cy - o.cy);
    expect(o.rx).toBe(32);
  });

  it("keeps struck places of every played step, also from older blocks, but only where the line lies", async () => {
    const block = (id: string, ...schritte: { kachel: string; zeiger?: Zeiger[] }[]) => ({ art: "wb_block", brett: "B", block: id, kacheln: ["R"], schritte });
    const weg = (marke: string): Zeiger => ({ art: "streichen", stelle: { kachel: "R", zeile: 1, marke } });
    const verlauf: BrettEreignis[] = [block("A", { kachel: "R", zeiger: [weg("t-a")] }), block("B", { kachel: "R", zeiger: [weg("t-b")] }, { kachel: "R", zeiger: [weg("t-c"), { art: "kreis", stelle: { kachel: "R" } }] })];
    const marken = (g: Map<string, { n: number; ruht: boolean }>, v = verlauf) => striche(v, g).map((z) => z.stelle.marke);
    // The last block has not begun: none of its own yet.
    expect(marken(new Map())).toEqual(["t-a"]);
    // Its second step plays: the first one's stays, the playing one is drawn by its step.
    expect(marken(new Map([["B", { n: 2, ruht: false }]]))).toEqual(["t-a", "t-b"]);
    expect(marken(new Map([["B", { n: 2, ruht: true }]]))).toEqual(["t-a", "t-b", "t-c"]);
    expect(marken(new Map(), [...verlauf, { art: "wb_weiter", brett: "B", block: "B" }])).toEqual(["t-a", "t-b", "t-c"]);
    // A strike that stays is orange in a block with a kind, like while it played (A3, rule 6).
    const gekuerzt = { ...block("K", { kachel: "R", zeiger: [{ ...weg("t-k"), farbe: "pink" }] }), erklaerart: "rechnen", schritte: [{ kachel: "R", teil: "kuerzen", zeiger: [{ ...weg("t-k"), farbe: "pink" }] }] };
    expect(striche([gekuerzt, { art: "wb_weiter", brett: "B", block: "K" }], new Map()).map((z) => z.farbe)).toEqual(["orange"]);

    // A line that is not there (yet) gets no stroke over the whole tile.
    await act(async () =>
      root.render(
        <div className="brett-welt">
          <div data-id="R" ref={box(0, 0, 650, 200)}>
            <div data-zeile="1" ref={box(0, 60, 618, 50)}>
              <span className="t-e" ref={box(300, 70, 40, 30)} />
            </div>
          </div>
          <div className="brett-ebene">
            <Gestrichen zeiger={[weg("t-e"), { art: "streichen", stelle: { kachel: "R", zeile: 4 } }]} kisten={kisten} elemente={[]} />
          </div>
        </div>,
      ),
    );
    expect(host.querySelectorAll("svg.brett-gestrichen line")).toHaveLength(1);
  });
});
