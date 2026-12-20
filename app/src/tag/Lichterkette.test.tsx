// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { Dialog } from "../design/Dialog";
import { Lichterkette, klemmeKarte, nummer, ort, radius, type Licht } from "./Lichterkette";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const licht = (id: string, mehr: Partial<Licht> = {}): Licht => ({ id, titel: id, fertig: false, gewicht: 0.2, ...mehr });

it("more effort is a bigger light, within bounds", () => {
  expect(radius(0.5, 4)).toBeGreaterThan(radius(0.1, 4));
  expect(radius(0, 4)).toBe(12);
  expect(radius(1, 10)).toBeLessThanOrEqual(26);
});

it("starts grey, colours what is done, shows a fixed date as a star; a click shows what a point is and ticks it off", async () => {
  const box = document.body.appendChild(document.createElement("div"));
  const root = createRoot(box);
  const onOeffne = vi.fn();
  const onAbhaken = vi.fn();
  await act(async () =>
    root.render(<Lichterkette lichter={[licht("a", { fertig: true }), licht("b"), licht("f", { fest: "Fr 12.", gewicht: 0 })]} onOeffne={onOeffne} onAbhaken={onAbhaken} />),
  );
  expect(box.querySelectorAll(".lk-licht")).toHaveLength(3);
  expect(box.querySelectorAll(".lk-licht[data-an]")).toHaveLength(1);
  expect(box.querySelector(".lk-licht[data-fest] .lk-datum")?.textContent).toBe("Fr 12.");
  // The star is no task: it does not count among those to light.
  expect(box.querySelector("figure")?.getAttribute("aria-label")).toBe("Deine Woche: 1 von 2 geschafft");
  act(() => box.querySelectorAll<SVGGElement>(".lk-licht")[1].dispatchEvent(new MouseEvent("click", { bubbles: true })));
  const karte = box.querySelector(".lk-karte")!;
  expect(karte.textContent).toContain("b");
  act(() => [...karte.querySelectorAll("button")].find((k) => k.textContent === "Abhaken")!.click());
  expect(onAbhaken).toHaveBeenCalledWith("b");
  expect(box.querySelector(".lk-karte")).toBeNull();
  expect(onOeffne).not.toHaveBeenCalled();
  act(() => root.unmount());
  box.remove();
});

it("winds like a snake: the second row runs back from the right", () => {
  expect(ort(4).x).toBe(ort(5).x);
  expect(ort(5).y).toBeGreaterThan(ort(4).y);
  expect(ort(6).x).toBeLessThan(ort(5).x);
});

it("gives the ISO calendar week of a day", async () => {
  const { kwNr } = await import("./Home");
  expect(kwNr("2026-12-07")).toBe(50);
  expect(kwNr("2026-12-28")).toBe(53);
  expect(kwNr("2027-01-04")).toBe(1);
});

it("does not pre-select or open the first or hier point on mount until clicked (FB2530)", async () => {
  const box = document.body.appendChild(document.createElement("div"));
  const root = createRoot(box);
  const info = vi.fn(async () => ({ was: "Details lesen" }));
  try {
    await act(async () =>
      root.render(
        <Lichterkette
          lichter={[licht("a"), licht("b")]}
          hier="a"
          info={info}
          onOeffne={vi.fn()}
        />,
      ),
    );
    expect(box.querySelector(".lk-karte")).toBeNull();
    expect(box.querySelectorAll(".lk-licht[data-offen]")).toHaveLength(0);
    expect(box.querySelectorAll(".lk-licht[data-hier]")).toHaveLength(1);
    expect(info).not.toHaveBeenCalled();

    await act(async () => box.querySelectorAll<SVGGElement>(".lk-licht")[0].dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(box.querySelector(".lk-karte")?.textContent).toContain("a");
    expect(box.querySelectorAll(".lk-licht[data-offen]")).toHaveLength(1);
    expect(info).toHaveBeenCalledWith("a");
  } finally {
    act(() => root.unmount());
    box.remove();
  }
});

it("places the popup card below the counter line in the year view (NO5b)", async () => {
  const box = document.body.appendChild(document.createElement("div"));
  const root = createRoot(box);
  const woche = licht("2026-11-30", { titel: "KW 49 · 30. 11. – 6. 12.", marke: "KW 49", stand: "0 von 10 geschafft", gewicht: 0.5 });
  await act(async () => root.render(<Lichterkette lichter={[woche]} hier={woche.id} onOeffne={vi.fn()} />));
  await act(async () => box.querySelector<SVGGElement>(".lk-licht")!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  const svg = box.querySelector("svg")!;
  const hoehe = Number(svg.getAttribute("viewBox")!.split(" ")[3]);
  const textY = Number(box.querySelector(".lk-marke")!.getAttribute("y"));
  const karte = box.querySelector<HTMLElement>(".lk-karte")!;
  const karteTopPx = (parseFloat(karte.style.top) / 100) * hoehe;
  // Counter line (0/10) sits ~15px below the KW baseline; card top must clear it plus the 8.5px tip.
  expect(karteTopPx).toBeGreaterThanOrEqual(textY + 30);
  act(() => root.unmount());
  box.remove();
});

it("extracts distinguishing task numbers from sheet titles instead of the sheet number (#1697)", async () => {
  expect(nummer("QM Blatt 1, 1.3")).toBe("1.3");
  expect(nummer("QM Blatt 1, 1.4")).toBe("1.4");
  expect(nummer("Übungsblatt 1 (Test) · 1.3")).toBe("1.3");
  expect(nummer("Jänner-Prüfung, Aufgabe 1 (aufgespart, nur ansehen)")).toBe("1");
  expect(nummer("Übungsblatt 3.1 rechnen")).toBe("3.1");
  expect(nummer("Blatt 2, 1a")).toBe("1a");

  const box = document.body.appendChild(document.createElement("div"));
  const root = createRoot(box);
  await act(async () =>
    root.render(
      <Lichterkette
        lichter={[
          licht("a", { fach: "QM", titel: "QM Blatt 1, 1.3" }),
          licht("b", { fach: "QM", titel: "QM Blatt 1, 1.4" }),
          licht("c", { fach: "QM", titel: "Jänner-Prüfung, Aufgabe 1 (aufgespart, nur ansehen)" }),
        ]}
        onOeffne={vi.fn()}
      />,
    ),
  );
  const marken = [...box.querySelectorAll(".lk-marke")].map((el) => el.textContent);
  expect(marken).toEqual(["QM · 1.3", "QM · 1.4", "QM · 1"]);
  act(() => root.unmount());
  box.remove();
});

it("clamps the popover card horizontally so the leftmost and rightmost nodes stay inside viewport margins (#1744)", async () => {
  expect(klemmeKarte(50, 290, 8, 800)).toBe(103);
  expect(klemmeKarte(760, 290, 8, 800)).toBe(-105);
  expect(klemmeKarte(400, 290, 8, 800)).toBe(0);

  const origBreite = window.innerWidth;
  Object.defineProperty(window, "innerWidth", { value: 800, configurable: true });
  const rect = (left: number, width: number) => ({ left, right: left + width, width, top: 0, bottom: 100, height: 100, x: left, y: 0, toJSON: () => {} }) as DOMRect;
  const origRect = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function (this: Element) {
    if (this.classList.contains("lichterkette")) return rect(0, 800);
    if (this.classList.contains("lk-flaeche")) return rect(0, 768);
    if (this.classList.contains("lk-karte")) return rect(-55, 290);
    return origRect.call(this);
  };
  const box = document.body.appendChild(document.createElement("div"));
  const root = createRoot(box);
  try {
    const acht = Array.from({ length: 8 }, (_, i) => licht(`l-${i}`));
    await act(async () => root.render(<Lichterkette lichter={acht} hier="l-0" onOeffne={vi.fn()} />));
    await act(async () => box.querySelectorAll<SVGGElement>(".lk-licht")[0].dispatchEvent(new MouseEvent("click", { bubbles: true })));
    const karteLinks = box.querySelector<HTMLElement>(".lk-karte")!;
    // First dot sits at x = 90 inside 768px width: unshifted card [-55..235] shifts by +63px -> [8..298].
    expect(parseFloat(karteLinks.style.getPropertyValue("--lk-schub"))).toBe(63);

    // Clicking the rightmost node clamps from the right edge cleanly.
    await act(async () => box.querySelectorAll<SVGGElement>(".lk-licht")[7].dispatchEvent(new MouseEvent("click", { bubbles: true })));
    const karteRechts = box.querySelector<HTMLElement>(".lk-karte")!;
    // Dot 7 sits at x = 90 + 7*84 = 678: unshifted card [533..823] shifts to stay <= 800 - 8 = 792 -> -31px.
    expect(parseFloat(karteRechts.style.getPropertyValue("--lk-schub"))).toBe(-31);

    const css = readFileSync("src/tag/lichterkette.css", "utf8");
    expect(css).toContain("calc(-50% + var(--lk-schub, 0px))");
    expect(css).toContain("clamp(12px, calc(50% - 7px - var(--lk-schub, 0px)), calc(100% - 24px))");
  } finally {
    Element.prototype.getBoundingClientRect = origRect;
    Object.defineProperty(window, "innerWidth", { value: origBreite, configurable: true });
    act(() => root.unmount());
    box.remove();
  }
});

it("clamps the right edge against the enclosing Home column container instead of leaking into the Tutor column (#1756)", async () => {
  const origBreite = window.innerWidth;
  Object.defineProperty(window, "innerWidth", { value: 960, configurable: true });
  const rect = (left: number, width: number) => ({ left, right: left + width, width, top: 0, bottom: 100, height: 100, x: left, y: 0, toJSON: () => {} }) as DOMRect;
  const origRect = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function (this: Element) {
    // 400 px Tutor column occupies [560..960], so Home's pane ends at x = 560.
    if (this.classList.contains("home-links")) return rect(172, 388);
    if (this.classList.contains("lichterkette")) return rect(172, 520);
    if (this.classList.contains("lk-flaeche")) return rect(172, 388);
    if (this.classList.contains("lk-karte")) return rect(400, 290);
    return origRect.call(this);
  };
  const homeLinks = document.body.appendChild(document.createElement("div"));
  homeLinks.className = "home-links";
  const root = createRoot(homeLinks);
  try {
    const fuenf = Array.from({ length: 5 }, (_, i) => licht(`w-${i}`));
    await act(async () => root.render(<Lichterkette lichter={fuenf} hier="w-4" onOeffne={vi.fn()} />));
    await act(async () => homeLinks.querySelectorAll<SVGGElement>(".lk-licht")[4].dispatchEvent(new MouseEvent("click", { bubbles: true })));
    const karte = homeLinks.querySelector<HTMLElement>(".lk-karte")!;
    // Point 4 (weite = 90*2 + 4*84 = 516, goX = 426) maps to punktX = 172 + (426/516)*388 = 492.3;
    // unshifted card right = 492.3 + 145 = 637.3 -> clamped against homeLinks.right - 8 = 552 -> ~ -85.3 px.
    const schub = parseFloat(karte.style.getPropertyValue("--lk-schub"));
    const geklemmtRechts = 172 + (426 / 516) * 388 + 145 + schub;
    expect(geklemmtRechts).toBeCloseTo(552, 1);
  } finally {
    Element.prototype.getBoundingClientRect = origRect;
    Object.defineProperty(window, "innerWidth", { value: origBreite, configurable: true });
    act(() => root.unmount());
    homeLinks.remove();
  }
});

it("renders centered non-stretched node symbols, distinct today/done/open/fixed states, and calm DESIGN.md styling (#2498)", async () => {
  const box = document.body.appendChild(document.createElement("div"));
  const root = createRoot(box);
  try {
    await act(async () =>
      root.render(
        <Lichterkette
          lichter={[
            licht("a", { titel: "Übungsblatt 3.1", fach: "QM", farbe: "var(--x1)", fertig: true, gewicht: 0.3, heute: true }),
            licht("b", { titel: "Vorlesung Kapitel 2", fach: "T3", farbe: "var(--x2)", fertig: false, gewicht: 0.3, heute: true }),
            licht("c", { titel: "Karten wiederholen", fach: "Optik", farbe: "var(--x3)", fertig: false, gewicht: 0.2 }),
            licht("d", { titel: "Nachdenken", fach: "T4", farbe: "var(--x4)", fertig: false, gewicht: 0.2 }),
            licht("f", { titel: "Klausur", fest: "Fr 12.", gewicht: 0 }),
          ]}
          hier="b"
          onOeffne={vi.fn()}
          onAbhaken={vi.fn()}
        />,
      ),
    );

    // Outer canvas SVG has its own class so CSS width:100% never stretches inner SymbolBild SVGs.
    const canvas = box.querySelector<SVGSVGElement>("svg.lk-svg");
    expect(canvas).not.toBeNull();
    expect(box.querySelectorAll("svg.lk-zeichen")).toHaveLength(0);
    const zeichen = [...box.querySelectorAll<SVGGElement>("g.lk-zeichen")];
    expect(zeichen).toHaveLength(2);
    for (const g of zeichen) {
      expect(g.getAttribute("transform")).toMatch(/^translate\(/);
      const sym = g.querySelector<SVGSVGElement>("svg.symbol");
      expect(sym).not.toBeNull();
      const w = Number(sym!.getAttribute("width"));
      expect(w).toBeGreaterThanOrEqual(12);
      expect(w).toBeLessThanOrEqual(18);
    }

    // Distinct state attributes: today only on open points, done keeps [data-an], fixed keeps [data-fest].
    const punkte = [...box.querySelectorAll<SVGGElement>(".lk-licht")];
    expect(punkte[0].hasAttribute("data-an")).toBe(true);
    expect(punkte[0].hasAttribute("data-heute")).toBe(false);
    expect(punkte[1].hasAttribute("data-heute")).toBe(true);
    expect(punkte[1].hasAttribute("data-hier")).toBe(true);
    expect(punkte[2].hasAttribute("data-heute")).toBe(false);
    expect(punkte[3].querySelector(".lk-kern")).not.toBeNull();
    expect(punkte[4].hasAttribute("data-fest")).toBe(true);
    expect(punkte[4].querySelector("polygon.lk-birne")).not.toBeNull();

    // "hier weiter" sits safely inside the top viewBox margin without clipping.
    const hierWort = box.querySelector<SVGTextElement>(".lk-hier-wort");
    expect(hierWort).not.toBeNull();
    expect(Number(hierWort!.getAttribute("y"))).toBeGreaterThanOrEqual(12);

    // Card starts closed even with `hier` set; opening it lets Escape close only the card while
    // consuming the key (D15, prevents closing focus mode simultaneously).
    expect(box.querySelector(".lk-karte")).toBeNull();
    act(() => punkte[1].dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(box.querySelector(".lk-karte")).not.toBeNull();
    const bereitsVerarbeitet = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    bereitsVerarbeitet.preventDefault();
    act(() => document.dispatchEvent(bereitsVerarbeitet));
    expect(box.querySelector(".lk-karte")).not.toBeNull();

    const eingabe = document.body.appendChild(document.createElement("input"));
    try {
      act(() => eingabe.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
      expect(box.querySelector(".lk-karte")).not.toBeNull();
    } finally {
      eingabe.remove();
    }

    const dialogBox = document.body.appendChild(document.createElement("div"));
    const dialogRoot = createRoot(dialogBox);
    try {
      await act(async () => dialogRoot.render(<Dialog label="Offener Dialog" schliessenBeiEsc={false} />));
      act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
      expect(box.querySelector(".lk-karte")).not.toBeNull();
    } finally {
      act(() => dialogRoot.unmount());
      dialogBox.remove();
    }

    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => document.dispatchEvent(esc));
    expect(esc.defaultPrevented).toBe(true);
    expect(box.querySelector(".lk-karte")).toBeNull();

    act(() => punkte[2].dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true })));
    expect(box.querySelector(".lk-karte")?.textContent).toContain("Karten wiederholen");

    // Info button uses SymbolBild and opens the legend including states and inner node symbols (FB2531).
    const infoKnopf = box.querySelector<HTMLButtonElement>(".lk-info")!;
    expect(infoKnopf.querySelector('svg.symbol[data-symbol="info"]')).not.toBeNull();
    act(() => infoKnopf.click());
    const legende = box.querySelector(".lk-legende")!;
    const eintraege = [...legende.querySelectorAll("li")];
    expect(legende.textContent).toContain("offen");
    expect(legende.textContent).toContain("heute");
    expect(legende.textContent).toContain("geschafft");
    expect(legende.textContent).toContain("groß = viel Aufwand");
    expect(legende.textContent).toContain("fixer Termin");

    const erwarteteSymbole: [string, string][] = [
      ["aufgaben", "Übung / Blatt / Aufgabe"],
      ["buch", "Vorlesung / Lektion / Kapitel / Skript"],
      ["kopieren", "Karte / Wiederholung"],
    ];
    for (const [symbol, beschriftung] of erwarteteSymbole) {
      const zeile = eintraege.find((li) => li.textContent?.trim() === beschriftung);
      expect(zeile).toBeDefined();
      const icon = zeile!.querySelector<SVGSVGElement>(`svg.symbol[data-symbol="${symbol}"]`);
      expect(icon).not.toBeNull();
      expect(icon!.getAttribute("width")).toBe("14");
      expect(icon!.getAttribute("height")).toBe("14");
    }
    const trenn = legende.querySelector("li.lk-l-trenn");
    expect(trenn?.textContent?.trim()).toBe("Übung / Blatt / Aufgabe");

    // CSS stays calm, token-only, without blanket svg width:100%, infinite loops, or neon/thick-dash clutter.
    const css = readFileSync("src/tag/lichterkette.css", "utf8");
    expect(css).not.toMatch(/\.lichterkette\s+svg\s*\{/);
    expect(css).not.toMatch(/infinite/);
    expect(css).not.toContain("--pdf-marke");
    expect(css).not.toMatch(/stroke-width:\s*7\b/);
    expect(css).not.toMatch(/box-shadow:\s*0\s+0/);
    expect(css).toMatch(/\.lk-legende\s*\{[^}]*box-sizing:\s*border-box;[^}]*max-width:\s*calc\(100%\s*-\s*var\(--s6\)\);/s);
    expect(css).toMatch(/\.lk-legende\s+\.lk-l-trenn\s*\{[^}]*border-top:\s*1px solid var\(--rule\);/s);
    expect(css).not.toMatch(/\.lk-legende\s+li\s*\{[^}]*white-space:\s*nowrap;/s);
  } finally {
    act(() => root.unmount());
    box.remove();
  }
});
