// @vitest-environment happy-dom
// A shown tafel takes the focus once and hands Esc and Alt+T back to the app (WHITEBOARD-1, point 8).
import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppletRahmen, type AppletHandle, BEREIT_FRIST_MS, PULS_FRIST_MS } from "./AppletRahmen";
import { Dialog } from "../design/Dialog";
import type { AppletQuelle } from "./rahmen";
import { imVerstecktenRahmen } from "./selbsttest";
import { acquireWebglSlot, WEBGL_LIMIT } from "./webgl";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const tafel: AppletQuelle = {
  meta: { key: "01JC8Z5Q6V3T9X0M2K4N7R8S1A", titel: "T", version: 1, protokoll: 1, parameter: {}, presets: {}, messgroessen: {} },
  codeUrl: "",
  html: "<p>x</p>",
  daten: null,
};

describe("AppletRahmen mit einer Tafel", () => {
  let ziel: HTMLDivElement;
  let root: Root;
  let tasten: KeyboardEvent[];
  const merke = (e: KeyboardEvent) => void tasten.push(e);

  // happy-dom loads no iframe page: a stand-in window the bridge can post to and accept from.
  const rahmenFenster = { postMessage() {} } as unknown as Window;
  const echt = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "contentWindow");
  beforeEach(async () => {
    Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", { configurable: true, get: () => rahmenFenster });
    tasten = [];
    window.addEventListener("keydown", merke);
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
    await act(async () => root.render(<AppletRahmen applet={tafel} farbschema="hell" />));
  });

  afterEach(() => {
    if (echt) Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", echt);
    else delete (HTMLIFrameElement.prototype as { contentWindow?: unknown }).contentWindow;
    window.removeEventListener("keydown", merke);
    act(() => root.unmount());
    ziel.remove();
  });

  const iframe = () => ziel.querySelector("iframe")!;
  const vomRahmen = (data: object) =>
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", { origin: "null", source: rahmenFenster as MessageEventSource, data: { protokoll: 1, ...data } }),
      );
    });
  const bereit = () => vomRahmen({ typ: "bereit", key: tafel.meta.key, version: 1, parameter: [], presets: [], messgroessen: [] });

  it("limits permissions across mounted frames and returns them when the frames close", () => {
    const tiles = Array.from({ length: WEBGL_LIMIT + 2 }, (_, index) => (
      <AppletRahmen key={index} applet={tafel} farbschema="hell" />
    ));
    for (let round = 0; round < 3; round++) {
      act(() => root.render(tiles));
      const frames = [...ziel.querySelectorAll("iframe")];
      expect(frames).toHaveLength(tiles.length);
      const permits = frames.filter((frame) => JSON.parse(decodeURIComponent(new URL(frame.src).hash.slice(1))).webgl);
      expect(permits).toHaveLength(WEBGL_LIMIT);
      act(() => root.render(null));
      expect(ziel.querySelector("iframe")).toBeNull();
    }
  });

  it("shares the same WebGL limit with the applet self-test and frees its slot on failure", async () => {
    const occupied = Array.from({ length: WEBGL_LIMIT - 2 }, acquireWebglSlot);
    try {
      const result = imVerstecktenRahmen(tafel, async () => { throw new Error("test"); });
      const frame = document.querySelector<HTMLIFrameElement>('iframe[aria-hidden="true"]')!;
      const permit = JSON.parse(decodeURIComponent(new URL(frame.src).hash.slice(1))).webgl;
      const extra = acquireWebglSlot();
      extra?.();
      frame.dispatchEvent(new Event("load"));
      await expect(result).rejects.toThrow("test");
      expect(permit).toBe(true);
      expect(extra).toBeNull();
      expect(frame.isConnected).toBe(false);
      const available = Array.from({ length: 2 }, acquireWebglSlot);
      available.forEach((release) => release?.());
      expect(available.filter(Boolean)).toHaveLength(1);
    } finally {
      occupied.forEach((release) => release?.());
    }
  });

  it("nimmt beim ersten bereit den Fokus, beim wiederholten (Farbschema) nicht", () => {
    bereit();
    expect(document.activeElement).toBe(iframe());
    iframe().blur();
    bereit();
    expect(document.activeElement).not.toBe(iframe());
  });

  it("gibt Esc und Alt+T als Taste in der App weiter, sonst nichts", () => {
    vomRahmen({ typ: "taste", taste: "Escape" });
    vomRahmen({ typ: "taste", taste: "Alt+T" });
    vomRahmen({ typ: "taste", taste: "Enter" });
    expect(tasten.map((e) => [e.key, e.altKey])).toEqual([
      ["Escape", false],
      ["t", true],
    ]);
    // From inside the frame, so the window's Esc closes the side the tafel is in.
    expect(ziel.contains(tasten[0].target as Node)).toBe(true);
  });

  it("nimmt keine Taste von einem fremden Fenster an", () => {
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { origin: "null", source: window, data: { protokoll: 1, typ: "taste", taste: "Escape" } }));
    });
    expect(tasten).toHaveLength(0);
  });

  it("wiederholt init nach load bis bereit kommt und zeigt sonst den Fehler sichtbar (0.7, Z5-A)", async () => {
    vi.useFakeTimers();
    const post = vi.spyOn(rahmenFenster, "postMessage");
    try {
      await act(async () => root.render(<AppletRahmen applet={{ ...tafel, meta: { ...tafel.meta, key: "T3" } }} farbschema="hell" />));
      act(() => {
        iframe().dispatchEvent(new Event("load"));
      });
      const erste = post.mock.calls.length;
      expect(erste).toBeGreaterThanOrEqual(1);
      // A late script listener that missed the first init gets a retry before timeout.
      act(() => {
        vi.advanceTimersByTime(600);
      });
      expect(post.mock.calls.length).toBeGreaterThan(erste);
      bereit();
      const nachBereit = post.mock.calls.length;
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(post.mock.calls.length).toBe(nachBereit);
      expect(ziel.querySelector(".applet-rahmen")?.getAttribute("data-zustand")).toBe("bereit");
    } finally {
      post.mockRestore();
      vi.useRealTimers();
    }
  });

  it("meldet nach Fristablauf data-zustand=fehlt mit Hinweistext für Tafeln", async () => {
    vi.useFakeTimers();
    try {
      await act(async () => root.render(<AppletRahmen applet={{ ...tafel, meta: { ...tafel.meta, key: "T2" } }} farbschema="hell" />));
      act(() => {
        vi.advanceTimersByTime(BEREIT_FRIST_MS + 10);
      });
      expect(ziel.querySelector(".applet-rahmen")?.getAttribute("data-zustand")).toBe("fehlt");
      expect(ziel.querySelector(".applet-rahmen-hinweis")?.textContent).toContain("antwortet nicht");
    } finally {
      vi.useRealTimers();
    }
  });
  // Test point 8 (0.8.9, H2): a tile that stops pulsing is taken out; the app goes on.
  it("nimmt eine Erklärkachel heraus, deren Puls ausbleibt, und startet sie auf Wunsch neu", async () => {
    vi.useFakeTimers();
    try {
      await act(async () => root.render(<AppletRahmen applet={{ ...tafel, geruest: true }} farbschema="hell" />));
      bereit();
      const rahmen = () => ziel.querySelector(".applet-rahmen")!;
      for (let i = 0; i < 10; i++) {
        vomRahmen({ typ: "puls" });
        act(() => void vi.advanceTimersByTime(500));
      }
      expect(rahmen().getAttribute("data-zustand")).toBe("bereit");
      act(() => void vi.advanceTimersByTime(PULS_FRIST_MS + 600));
      expect(rahmen().getAttribute("data-zustand")).toBe("angehalten");
      expect(ziel.querySelector("iframe")).toBeNull();
      expect(rahmen().textContent).toContain("Diese Kachel rechnet zu lange und ist angehalten");
      const knopf = [...ziel.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Neu starten")!;
      expect(knopf.title).toContain("Kachel");
      act(() => knopf.click());
      expect(ziel.querySelector("iframe")).not.toBeNull();
      expect(rahmen().getAttribute("data-zustand")).toBe("laedt");
      // The restarted tile gets a fresh bridge: its bereit is heard again.
      bereit();
      expect(rahmen().getAttribute("data-zustand")).toBe("bereit");
    } finally {
      vi.useRealTimers();
    }
  });

  it("lässt eine Kachel angehalten, die vor bereit hängt, statt sie nach der Frist neu einzuhängen", async () => {
    vi.useFakeTimers();
    try {
      const keinApplet = vi.fn();
      await act(async () =>
        root.render(<AppletRahmen applet={{ ...tafel, meta: { ...tafel.meta, key: "T5" }, geruest: true }} farbschema="hell" onKeinApplet={keinApplet} />),
      );
      vomRahmen({ typ: "puls" });
      act(() => void vi.advanceTimersByTime(BEREIT_FRIST_MS + 10));
      expect(ziel.querySelector(".applet-rahmen")?.getAttribute("data-zustand")).toBe("angehalten");
      expect(ziel.querySelector("iframe")).toBeNull();
      expect(keinApplet).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("wacht nicht über eine Tafel, die nie pulst", async () => {
    vi.useFakeTimers();
    try {
      await act(async () => root.render(<AppletRahmen applet={{ ...tafel, meta: { ...tafel.meta, key: "T4" } }} farbschema="hell" />));
      bereit();
      act(() => void vi.advanceTimersByTime(PULS_FRIST_MS * 3));
      expect(ziel.querySelector(".applet-rahmen")?.getAttribute("data-zustand")).toBe("bereit");
    } finally {
      vi.useRealTimers();
    }
  });

  it("sagt dem bereiten Rahmen, ob die Kachel zu sehen ist (AP1)", async () => {
    let melde: (e: { isIntersecting: boolean }[]) => void = () => {};
    const trenne = vi.fn();
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(cb: typeof melde) {
          melde = cb;
        }
        observe() {}
        disconnect = trenne;
      },
    );
    const post = vi.spyOn(rahmenFenster, "postMessage");
    try {
      await act(async () => root.render(<AppletRahmen applet={{ ...tafel, meta: { ...tafel.meta, key: "T6" } }} farbschema="hell" />));
      bereit();
      act(() => melde([{ isIntersecting: false }]));
      act(() => melde([{ isIntersecting: true }]));
      const sichtbar = post.mock.calls.map(([n]) => n as { typ: string; aktiv?: boolean }).filter((n) => n.typ === "sichtbar");
      expect(sichtbar.map((n) => n.aktiv)).toEqual([false, true]);
      act(() => root.render(<p />));
      expect(trenne).toHaveBeenCalled();
    } finally {
      post.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("re-dispatches iframe Escape so an outer Dialog (AppletBuehne) closes without leaking to shell (#1765)", async () => {
    const schliessen = vi.fn();
    await act(async () =>
      root.render(
        <Dialog label="Applet-Bühne" schleier={false} onSchliessen={schliessen}>
          <AppletRahmen applet={{ ...tafel, html: undefined }} farbschema="hell" />
        </Dialog>,
      ),
    );
    tasten = [];
    vomRahmen({ typ: "taste", taste: "Escape" });
    expect(schliessen).toHaveBeenCalledTimes(1);
    expect(tasten).toEqual([]);
  });

  it("resets to laedt and invisible immediately on applet change and fires onBereit for the new applet", async () => {
    const onBereit = vi.fn();
    const post = vi.spyOn(rahmenFenster, "postMessage");
    try {
      await act(async () => root.render(<AppletRahmen applet={tafel} farbschema="hell" sperre onBereit={onBereit} />));
      bereit();
      expect(onBereit).toHaveBeenCalledTimes(1);
      post.mockClear();

      const zweite = { ...tafel, meta: { ...tafel.meta, key: "T-NEU" }, html: "<p>neu</p>" };
      await act(async () => root.render(<AppletRahmen applet={zweite} farbschema="hell" sperre onBereit={onBereit} />));
      expect(ziel.querySelector(".applet-rahmen")?.getAttribute("data-zustand")).toBe("laedt");
      expect(ziel.querySelector(".applet-rahmen")?.getAttribute("data-sichtbar")).toBe("0");
      expect(post.mock.calls.some(([n]) => (n as { typ?: string }).typ === "sperre")).toBe(false);

      vomRahmen({ typ: "bereit", key: "T-NEU", version: 1, parameter: [], presets: [], messgroessen: [] });
      expect(onBereit).toHaveBeenCalledTimes(2);
    } finally {
      post.mockRestore();
    }
  });

  it("hält eine laufende, interaktive Kachel auch nach Neu starten nicht fälschlich an (#2243)", async () => {
    vi.useFakeTimers();
    try {
      await act(async () => root.render(<AppletRahmen applet={{ ...tafel, meta: { ...tafel.meta, key: "T-FB2243-1" }, geruest: true }} farbschema="hell" />));
      bereit();
      vomRahmen({ typ: "puls" });
      const rahmen = () => ziel.querySelector(".applet-rahmen")!;

      // Active interaction messages (e.g. slider/height updates) prove the tile is alive even if puls is delayed.
      for (let i = 0; i < 8; i++) {
        act(() => void vi.advanceTimersByTime(1000));
        vomRahmen({ typ: "hoehe", hoehe: 300 + i });
      }
      expect(rahmen().getAttribute("data-zustand")).toBe("bereit");

      // A real hang (no messages at all) is still caught.
      act(() => void vi.advanceTimersByTime(PULS_FRIST_MS + 600));
      expect(rahmen().getAttribute("data-zustand")).toBe("angehalten");

      // After "Neu starten", ongoing interaction and pulses keep the tile running.
      const knopf = [...ziel.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Neu starten")!;
      expect(knopf.title).toContain("Kachel");
      act(() => knopf.click());
      bereit();
      vomRahmen({ typ: "puls" });
      for (let i = 0; i < 8; i++) {
        act(() => void vi.advanceTimersByTime(1000));
        vomRahmen({ typ: "hoehe", hoehe: 320 + i });
      }
      expect(rahmen().getAttribute("data-zustand")).toBe("bereit");
    } finally {
      vi.useRealTimers();
    }
  });

  it("hält eine außerhalb des Sichtfelds pausierte Kachel nicht fälschlich an, fängt aber echte Hänger nach Rückkehr (#2243)", async () => {
    vi.useFakeTimers();
    let melde: (e: { isIntersecting: boolean }[]) => void = () => {};
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(cb: typeof melde) {
          melde = cb;
        }
        observe() {}
        disconnect() {}
      },
    );
    try {
      await act(async () => root.render(<AppletRahmen applet={{ ...tafel, meta: { ...tafel.meta, key: "T-FB2243-2" }, geruest: true }} farbschema="hell" />));
      bereit();
      vomRahmen({ typ: "puls" });
      const rahmen = () => ziel.querySelector(".applet-rahmen")!;

      act(() => melde([{ isIntersecting: false }]));
      act(() => void vi.advanceTimersByTime(PULS_FRIST_MS * 3));
      expect(rahmen().getAttribute("data-zustand")).toBe("bereit");

      // Back in view: gets a fresh grace period, then still catches a real hang.
      act(() => melde([{ isIntersecting: true }]));
      act(() => void vi.advanceTimersByTime(1000));
      expect(rahmen().getAttribute("data-zustand")).toBe("bereit");
      act(() => void vi.advanceTimersByTime(PULS_FRIST_MS));
      expect(rahmen().getAttribute("data-zustand")).toBe("angehalten");
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it("pausiert die Wache bei verstecktem Tab, fängt aber einen langen Haupt-Thread-Block ab (#2243)", async () => {
    vi.useFakeTimers();
    const verstecktAlt = Object.getOwnPropertyDescriptor(document, "hidden");
    let hidden = false;
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
    let extraMs = 0;
    const echtNow = performance.now.bind(performance);
    const nowSpy = vi.spyOn(performance, "now").mockImplementation(() => echtNow() + extraMs);
    try {
      await act(async () => root.render(<AppletRahmen applet={{ ...tafel, meta: { ...tafel.meta, key: "T-FB2243-3" }, geruest: true }} farbschema="hell" />));
      bereit();
      vomRahmen({ typ: "puls" });
      const rahmen = () => ziel.querySelector(".applet-rahmen")!;

      // Tab hidden and timers throttled, then tab becomes visible right before the next watchdog tick.
      hidden = true;
      extraMs += PULS_FRIST_MS * 2;
      hidden = false;
      act(() => void document.dispatchEvent(new Event("visibilitychange")));
      act(() => void vi.advanceTimersByTime(500));
      expect(rahmen().getAttribute("data-zustand")).toBe("bereit");

      // A blocking tile on the shared main thread delays the watchdog interval itself by > PULS_FRIST_MS: must still stop.
      extraMs += PULS_FRIST_MS + 1000;
      act(() => void vi.advanceTimersByTime(500));
      expect(rahmen().getAttribute("data-zustand")).toBe("angehalten");
    } finally {
      nowSpy.mockRestore();
      if (verstecktAlt) Object.defineProperty(document, "hidden", verstecktAlt);
      else delete (document as { hidden?: unknown }).hidden;
      vi.useRealTimers();
    }
  });

  describe("Neu laden", () => {
    const rahmen = () => ziel.querySelector(".applet-rahmen")!;
    const knopf = () => ziel.querySelector<HTMLButtonElement>(".applet-rahmen-hinweis button")!;
    const status = () => ziel.querySelector(".applet-rahmen-hinweis p")!;
    /** Every iframe gets a window of its own, so old and new instance can be told apart. */
    let fenster: Map<HTMLIFrameElement, { postMessage: ReturnType<typeof vi.fn> }>;
    beforeEach(() => {
      vi.useFakeTimers();
      fenster = new Map();
      Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", {
        configurable: true,
        get(this: HTMLIFrameElement) {
          if (!fenster.has(this)) fenster.set(this, { postMessage: vi.fn() });
          return fenster.get(this);
        },
      });
    });
    afterEach(() => void vi.useRealTimers());

    const applet = { ...tafel, html: undefined, codeUrl: "/a.js", meta: { ...tafel.meta, key: "NEU", titel: "Pendel" } };
    const von = (f: object, data: object) =>
      act(() => {
        window.dispatchEvent(new MessageEvent("message", { origin: "null", source: f as MessageEventSource, data: { protokoll: 1, ...data } }));
      });
    const meldeBereit = (f: object) => von(f, { typ: "bereit", key: "NEU", version: 1, parameter: [], presets: [], messgroessen: [] });
    const jetziges = () => iframe().contentWindow as unknown as { postMessage: ReturnType<typeof vi.fn> };
    const gesendet = (f: { postMessage: ReturnType<typeof vi.fn> }, ...typen: string[]) =>
      f.postMessage.mock.calls.map(([n]) => n as { typ: string }).filter((n) => typen.includes(n.typ));

    it("nennt jeden Zustand und hat in jedem genau einen Knopf", async () => {
      await act(async () => root.render(<AppletRahmen applet={applet} farbschema="hell" />));
      expect([status().getAttribute("role"), status().textContent]).toEqual(["status", "Applet lädt …"]);
      expect(knopf().getAttribute("aria-label")).toBe("Applet neu laden");
      expect(knopf().getAttribute("aria-disabled")).toBe("true");
      // Slow, but within the time: still loading, not an error.
      act(() => void vi.advanceTimersByTime(BEREIT_FRIST_MS - 100));
      expect(status().textContent).toBe("Applet lädt …");
      act(() => void vi.advanceTimersByTime(200));
      expect([status().getAttribute("role"), status().textContent]).toEqual(["alert", "Das Applet antwortet nicht."]);
      act(() => knopf().click());
      expect(status().textContent).toBe("Applet lädt …");
      meldeBereit(jetziges());
      expect([status().getAttribute("role"), status().textContent]).toEqual(["status", "Applet bereit"]);
      // Ready and silent ever after is no error.
      act(() => void vi.advanceTimersByTime(BEREIT_FRIST_MS * 4));
      expect(status().textContent).toBe("Applet bereit");
      expect(ziel.querySelectorAll("button")).toHaveLength(1);
    });

    it("startet ein neues iframe in derselben Sandbox und hört die alte Instanz nicht mehr", async () => {
      const onBereit = vi.fn();
      const onNachricht = vi.fn();
      await act(async () => root.render(<AppletRahmen applet={applet} farbschema="hell" onBereit={onBereit} onNachricht={onNachricht} />));
      const alt = iframe();
      const altesFenster = jetziges();
      meldeBereit(altesFenster);
      onNachricht.mockClear();
      act(() => knopf().click());
      expect(iframe()).not.toBe(alt);
      expect([iframe().getAttribute("sandbox"), iframe().src]).toEqual(["allow-scripts", alt.src]);
      expect(rahmen().getAttribute("data-sichtbar")).toBe("0");

      von(altesFenster, { typ: "wert", name: "T", wert: 1, nr: 1 });
      meldeBereit(altesFenster);
      expect(onNachricht).not.toHaveBeenCalled();
      expect(rahmen().getAttribute("data-zustand")).toBe("laedt");
      meldeBereit(jetziges());
      expect(onBereit).toHaveBeenCalledTimes(2);
    });

    it("startet bei mehreren schnellen Klicks nur einmal, mit voller Frist und ohne alte Zeitgeber", async () => {
      const keinApplet = vi.fn();
      await act(async () => root.render(<AppletRahmen applet={applet} farbschema="hell" onKeinApplet={keinApplet} />));
      act(() => void vi.advanceTimersByTime(BEREIT_FRIST_MS - 1000));
      meldeBereit(jetziges());
      const zeitgeber = vi.getTimerCount();
      act(() => {
        knopf().click();
        knopf().click();
      });
      const neu = iframe();
      act(() => knopf().click());
      expect(iframe()).toBe(neu);
      act(() => void vi.advanceTimersByTime(BEREIT_FRIST_MS - 100));
      expect(keinApplet).not.toHaveBeenCalled();
      act(() => void vi.advanceTimersByTime(200));
      expect(keinApplet).toHaveBeenCalledTimes(1);
      act(() => knopf().click());
      meldeBereit(jetziges());
      expect(vi.getTimerCount()).toBeLessThanOrEqual(zeitgeber);
    });

    it("bringt Szene, Preset und Sperre der Lektion mit ihrer nr zurück, auch was beim Laden kam", async () => {
      const ref = createRef<AppletHandle>();
      const reihenfolge: string[] = [];
      await act(async () =>
        root.render(<AppletRahmen ref={ref} applet={applet} farbschema="hell" sperre onBereit={() => reihenfolge.push(String(gesendet(jetziges(), "szene", "preset").length))} />),
      );
      meldeBereit(jetziges());
      const alteBruecke = ref.current!.bruecke()!;
      alteBruecke.szene({ fest: ["m"], parameter: { m: 2 } }, 7);
      act(() => knopf().click());
      // The lesson still holds the old bridge until the next `bereit`.
      alteBruecke.preset("schwer", 8);
      const neu = jetziges();
      expect(gesendet(neu, "szene", "preset")).toEqual([]);
      meldeBereit(neu);
      expect(gesendet(neu, "szene", "preset")).toEqual([
        { protokoll: 1, typ: "szene", nr: 7, fest: ["m"], parameter: { m: 2 } },
        { protokoll: 1, typ: "preset", nr: 8, name: "schwer" },
      ]);
      expect(gesendet(neu, "sperre")).toEqual([{ protokoll: 1, typ: "sperre", aktiv: true }]);
      expect(reihenfolge).toEqual(["0", "2"]);
      // A repeated `bereit` (theme switch) keeps the state: nothing is sent twice.
      meldeBereit(neu);
      expect(gesendet(neu, "szene", "preset")).toHaveLength(2);

      // Another applet starts without the scenes of the first.
      await act(async () => root.render(<AppletRahmen ref={ref} applet={{ ...applet, codeUrl: "/b.js" }} farbschema="hell" />));
      meldeBereit(jetziges());
      expect(gesendet(jetziges(), "szene", "preset")).toEqual([]);
    });

    it("renders English status and reload labels and sends sprache on init and language switch", async () => {
      const { setzeAppSprache } = await import("../einstellungen/appSprache");
      act(() => setzeAppSprache("en"));
      try {
        await act(async () => root.render(<AppletRahmen applet={applet} farbschema="hell" />));
        expect(ziel.querySelector(".applet-rahmen-hinweis p")?.textContent).toBe("Applet loading …");
        expect(knopf().textContent?.trim()).toBe("Reload");
        expect(knopf().getAttribute("aria-label")).toBe("Reload applet");
        expect(knopf().title).toBe("Reload applet tile");

        const f = jetziges();
        act(() => {
          iframe().dispatchEvent(new Event("load"));
        });
        expect(gesendet(f, "init").map((m) => (m as { sprache?: string }).sprache)).toEqual(["en"]);
        meldeBereit(f);

        // Switching language while mounted re-sends init with the updated language.
        act(() => setzeAppSprache("de"));
        expect(gesendet(f, "init").map((m) => (m as { sprache?: string }).sprache)).toEqual(["en", "de"]);
        expect(ziel.querySelector(".applet-rahmen-hinweis p")?.textContent).toBe("Applet bereit");
      } finally {
        act(() => setzeAppSprache("de"));
      }
    });
  });
});
