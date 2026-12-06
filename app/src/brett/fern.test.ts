// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { beobachteWeg, FERN_AB, istFern } from "./fern";

describe("light boxes for tiles far out or out of view (#580)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is far only below FERN_AB", () => {
    expect(istFern(FERN_AB - 0.01)).toBe(true);
    expect(istFern(FERN_AB)).toBe(false);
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
    expect([...gemeldet.keys()]).toEqual([a]);
    gemeldet.get(a)!(false);
    expect(a.hasAttribute("data-weg")).toBe(true);
    gemeldet.get(a)!(true);
    expect(a.hasAttribute("data-weg")).toBe(false);
    stopp();
    expect(aus).toBe(true);
  });

  it("draws everything without IntersectionObserver", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    const welt = document.createElement("div");
    welt.innerHTML = '<div class="brett-el"></div>';
    expect(() => beobachteWeg(welt, document.createElement("div"))()).not.toThrow();
    expect(welt.querySelector("[data-weg]")).toBeNull();
  });
});
