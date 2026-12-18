// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { beobachteWeg, FERN_AB, istFern } from "./fern";

describe("light boxes for tiles far out or out of view (#580)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is far only below FERN_AB (0.14), keeping 20-30% overview readable (0.9, WBA1)", () => {
    expect(FERN_AB).toBe(0.14);
    expect(istFern(FERN_AB - 0.01)).toBe(true);
    expect(istFern(FERN_AB)).toBe(false);
    expect(istFern(0.2)).toBe(false);
    expect(istFern(0.3)).toBe(false);
    expect(istFern(1)).toBe(false);
  });

  it("marks tiles out of view on the DOM, leaves applet frames alone and stops on cleanup", () => {
    const gemeldet = new Map<Element, (ja: boolean) => void>();
    let optionen: IntersectionObserverInit | undefined;
    let aus = false;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(
          private melde: (e: { target: Element; isIntersecting: boolean }[]) => void,
          o: IntersectionObserverInit,
        ) {
          optionen = o;
        }
        observe(el: Element) {
          gemeldet.set(el, (ja) => this.melde([{ target: el, isIntersecting: ja }]));
        }
        disconnect() {
          aus = true;
        }
      },
    );
    const raum = document.createElement("div");
    const welt = document.createElement("div");
    welt.innerHTML = '<div class="brett-el" data-id="a"></div><div class="brett-el brett-karte" data-id="b"></div>';
    raum.appendChild(welt);
    const stopp = beobachteWeg(welt, raum);
    const a = welt.querySelector('[data-id="a"]')!;
    expect(optionen?.root).toBe(raum);
    expect(optionen?.rootMargin).toBe("100%");
    expect([...gemeldet.keys()]).toEqual([a]);
    gemeldet.get(a)!(false);
    expect(a.hasAttribute("data-weg")).toBe(true);
    gemeldet.get(a)!(true);
    expect(a.hasAttribute("data-weg")).toBe(false);
    stopp();
    expect(aus).toBe(true);
  });

  it("keeps loading tiles (aria-busy=true) visible when scrolled out of view (AB1)", () => {
    const gemeldet = new Map<Element, (ja: boolean) => void>();
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(private melde: (e: { target: Element; isIntersecting: boolean }[]) => void) {}
        observe(el: Element) {
          gemeldet.set(el, (ja) => this.melde([{ target: el, isIntersecting: ja }]));
        }
        disconnect() {}
      },
    );
    const raum = document.createElement("div");
    const welt = document.createElement("div");
    welt.innerHTML = '<div class="brett-el" data-id="laedt" aria-busy="true"></div><div class="brett-el" data-id="fertig"></div>';
    raum.appendChild(welt);
    const stopp = beobachteWeg(welt, raum);
    const laedt = welt.querySelector('[data-id="laedt"]')!;
    const fertig = welt.querySelector('[data-id="fertig"]')!;
    gemeldet.get(laedt)!(false);
    gemeldet.get(fertig)!(false);
    expect(laedt.hasAttribute("data-weg")).toBe(false);
    expect(fertig.hasAttribute("data-weg")).toBe(true);
    stopp();
  });

  it("draws everything without IntersectionObserver", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    const welt = document.createElement("div");
    welt.innerHTML = '<div class="brett-el"></div>';
    expect(() => beobachteWeg(welt, document.createElement("div"))()).not.toThrow();
    expect(welt.querySelector("[data-weg]")).toBeNull();
  });
});

describe("Überblick (UI1)", () => {
  it("is an overview below UEBERBLICK_AB, where the small board font is too small to read", async () => {
    const { istUeberblick, UEBERBLICK_AB } = await import("./fern");
    expect(istUeberblick(UEBERBLICK_AB - 0.01)).toBe(true);
    expect(istUeberblick(UEBERBLICK_AB)).toBe(false);
    expect(istUeberblick(1)).toBe(false);
  });

  it("reads the rooms a lesson keeps for tiles to come from their inline place", async () => {
    const { wegPlaetze } = await import("./fern");
    const welt = document.createElement("div");
    welt.innerHTML =
      '<div class="weg-platzhalter" style="left: 1000px; top: 580px; width: 960px; height: 540px"></div>' +
      '<div class="weg-platzhalter"></div><div class="brett-el" style="left: 0px; top: 0px; width: 10px; height: 10px"></div>';
    expect(wegPlaetze(welt)).toEqual([{ x: 1000, y: 580, b: 960, h: 540 }]);
    expect(wegPlaetze(null)).toEqual([]);
  });
});
