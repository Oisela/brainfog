// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WEB_ABWURF, type WebAbwurf } from "../flaeche";
import { leereWebCache, WebKachel } from "./Web";
import type { BrettElement } from "../../../../typen/BrettElement";

const tauri = vi.hoisted(() => ({ da: true, invoke: vi.fn(async (_cmd: string, _args?: unknown): Promise<unknown> => null) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke, isTauri: () => tauri.da }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type WebEl = Extract<BrettElement, { art: "web" }>;
const A: WebEl = { art: "web", id: "A", url: "https://example.org", x: 0, y: 0, b: 40, h: 30 };
const B: WebEl = { ...A, id: "B", url: "https://example.org/b" };
const STIL = { left: 0, top: 0, width: 400, height: 300 };
const LEER = { url: "https://example.org/", titel: "Live", auswahl: "", hinweis: null };

describe("WebKachel: real page (#3123)", () => {
  let box: HTMLDivElement;
  let root: Root;
  let nr: number;
  let stand: object;
  let oeffnen: () => Promise<unknown>;
  let lage: { left: number; top: number; breite: number };
  let darueber: Element | null;

  beforeEach(() => {
    vi.useFakeTimers();
    leereWebCache();
    tauri.da = true;
    nr = 0;
    stand = LEER;
    oeffnen = async () => `mini-browser-${nr++}`;
    lage = { left: 10, top: 20, breite: 400 };
    darueber = null;
    tauri.invoke.mockReset().mockImplementation(async (cmd) => {
      if (cmd === "web_kachel_laden") return { url: A.url, domain: "example.org", titel: "Leser", absaetze: [{ art: "absatz", text: "Lesetext" }], lesetext: "Lesetext" };
      if (cmd === "mini_browser_oeffnen") return oeffnen();
      if (cmd === "mini_browser_stand") return stand;
      return null;
    });
    // happy-dom has no layout: the live box lies where `lage` says, and `darueber` may cover it.
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(() => lage.breite);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => new DOMRect(lage.left, lage.top, 400, 200));
    document.elementFromPoint = () => darueber ?? box.querySelector(".brett-web-live");
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    await warte(0);
    box.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const warte = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  const zeige = (...els: WebEl[]) => act(async () => root.render(<div>{els.map((el) => <WebKachel key={el.id} el={el} style={STIL} />)}</div>));
  const kachel = (id: string) => box.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
  const knopf = (id: string, name: string) => [...kachel(id).querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name);
  const klick = async (id: string, name: string) => {
    await act(async () => knopf(id, name)!.click());
    await warte(0);
  };
  const aufrufe = (cmd: string) => tauri.invoke.mock.calls.filter(([c]) => c === cmd).map(([, a]) => a as Record<string, unknown>);
  const sendeAdresse = async (text: string) => {
    const feld = kachel("A").querySelector<HTMLInputElement>(".brett-web-adresse")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, text);
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => void kachel("A").querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await warte(0);
  };

  it("offers only the reader without the desktop shell", async () => {
    tauri.da = false;
    await zeige(A);
    expect(knopf("A", "Echte Seite")).toBeUndefined();
    expect(kachel("A").textContent).toContain("Lesetext");
  });

  it("starts in the reader, shows the page once the tile lies still, and switches back", async () => {
    await zeige(A);
    expect(kachel("A").textContent).toContain("Lesetext");
    expect(aufrufe("mini_browser_oeffnen")).toEqual([]);

    await klick("A", "Echte Seite");
    expect(aufrufe("mini_browser_oeffnen")).toEqual([{ url: A.url, lage: { x: 10, y: 20, b: 400, h: 200, zoom: 1 } }]);
    expect(aufrufe("mini_browser_lage")).toEqual([]);
    await warte(400);
    expect(aufrufe("mini_browser_lage")).toEqual([{ label: "mini-browser-0", lage: { x: 10, y: 20, b: 400, h: 200, zoom: 1 } }]);

    await klick("A", "Leseansicht");
    expect(aufrufe("mini_browser_schliessen")).toEqual([{ label: "mini-browser-0" }]);
    expect(kachel("A").textContent).toContain("Lesetext");
  });

  it("hides the page while the tile moves, is cut off or covered, but not for its own grips", async () => {
    await zeige(A);
    await klick("A", "Echte Seite");
    await warte(400);
    const letzte = () => aufrufe("mini_browser_lage").at(-1)!.lage;

    lage = { ...lage, left: 50 };
    await warte(60);
    expect(letzte()).toBeNull();
    await warte(300);
    expect(letzte()).toMatchObject({ x: 50 });

    darueber = document.createElement("dialog");
    await warte(60);
    expect(letzte()).toBeNull();
    darueber.className = "kachel-griff";
    await warte(300);
    expect(letzte()).toMatchObject({ x: 50 });

    lage = { ...lage, left: -5 };
    await warte(400);
    expect(letzte()).toBeNull();
  });

  it("keeps one real page: a second tile sends the first back to its reader", async () => {
    await zeige(A, B);
    await klick("A", "Echte Seite");
    await klick("B", "Echte Seite");
    expect(knopf("A", "Echte Seite")).toBeDefined();
    expect(knopf("B", "Leseansicht")).toBeDefined();
    const reihe = tauri.invoke.mock.calls.filter(([c]) => /oeffnen|schliessen/.test(c)).map(([c, a]) => [c, (a as { label?: string }).label]);
    expect(reihe).toEqual([
      ["mini_browser_oeffnen", undefined],
      ["mini_browser_schliessen", "mini-browser-0"],
      ["mini_browser_oeffnen", undefined],
    ]);
  });

  it("closes the page when the tile goes, even one still opening, and when its board is hidden", async () => {
    await zeige(A);
    let fertig = (_: string) => {};
    oeffnen = () => new Promise((r) => (fertig = r));
    await klick("A", "Echte Seite");
    await zeige();
    expect(aufrufe("mini_browser_schliessen")).toEqual([]);
    await act(async () => fertig("mini-browser-7"));
    await warte(0);
    expect(aufrufe("mini_browser_schliessen")).toEqual([{ label: "mini-browser-7" }]);

    oeffnen = async () => "mini-browser-8";
    await zeige(A);
    await klick("A", "Echte Seite");
    lage = { ...lage, breite: 0 };
    await warte(60);
    expect(aufrufe("mini_browser_schliessen").at(-1)).toEqual({ label: "mini-browser-8" });
    expect(knopf("A", "Echte Seite")).toBeDefined();
  });

  it("falls back to the reader with the reason when the page cannot open", async () => {
    await zeige(A);
    oeffnen = async () => Promise.reject("Die Adresse konnte nicht aufgelöst werden.");
    await klick("A", "Echte Seite");
    expect(kachel("A").querySelector('[role="alert"]')?.textContent).toBe("Die Adresse konnte nicht aufgelöst werden.");
    expect(kachel("A").textContent).toContain("Lesetext");
    expect(aufrufe("mini_browser_schliessen")).toEqual([]);
  });

  it("sends address, search, back, forward and reload to the real page", async () => {
    await zeige(A);
    await klick("A", "Echte Seite");
    await klick("A", "Zurück");
    await klick("A", "Vorwärts");
    await klick("A", "Neu laden");
    expect(aufrufe("mini_browser_schritt").map((a) => a.art)).toEqual(["zurueck", "vor", "neu"]);
    await sendeAdresse("https://example.org/neu");
    await sendeAdresse("brewster winkel");
    expect(aufrufe("mini_browser_laden").map((a) => a.url)).toEqual(["https://example.org/neu", "https://duckduckgo.com/?q=brewster%20winkel"]);
    expect(aufrufe("buehne_link_oeffnen")).toEqual([]);
    await sendeAdresse("http://127.0.0.1/");
    expect(aufrufe("mini_browser_laden")).toHaveLength(2);
  });

  it("follows the page and places marked text as a cut-out with its address", async () => {
    await zeige(A);
    await klick("A", "Echte Seite");
    stand = { url: "https://example.org/zwei", titel: "Zwei", auswahl: "<b>Licht</b>", hinweis: null };
    await warte(1300);
    expect(kachel("A").querySelector<HTMLInputElement>(".brett-web-adresse")!.value).toBe("https://example.org/zwei");
    const ab: WebAbwurf[] = [];
    box.addEventListener(WEB_ABWURF, (e) => ab.push((e as CustomEvent<WebAbwurf>).detail));
    await klick("A", "Aufs Whiteboard ziehen");
    expect(ab).toEqual([{ von: "A", url: "https://example.org/zwei", titel: "Zwei", auszug: "<b>Licht</b>", stelle: 0 }]);
    expect(box.querySelector("b")).toBeNull();
    // The mark stays in the page, the button waits for the next one.
    await warte(700);
    expect(knopf("A", "Aufs Whiteboard ziehen")).toBeUndefined();

    stand = { ...LEER, url: "https://example.org/zwei", hinweis: "download" };
    await warte(700);
    expect(kachel("A").querySelector('[role="alert"]')?.textContent).toContain("Downloads");

    await klick("A", "Leseansicht");
    expect(aufrufe("web_kachel_laden").at(-1)).toEqual({ url: "https://example.org/zwei" });
  });
});
