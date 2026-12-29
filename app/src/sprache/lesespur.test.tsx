// @vitest-environment happy-dom
import { invoke } from "@tauri-apps/api/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LESESPUR_TICK_MS,
  STIMME_TON_EREIGNIS,
  aktivesWortBei,
  aktivesWortIndexBei,
  byteZuUtf16,
  useLesespur,
  type WortMarke,
} from "./lesespur";
import { LesespurText, LesespurZeile } from "./LesespurText";

const tauriEvents = vi.hoisted(() => ({
  handlers: new Map<string, (ev: { payload: unknown }) => void>(),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => null),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (event: string, cb: (ev: { payload: unknown }) => void) => {
    tauriEvents.handlers.set(event, cb);
    return () => {
      tauriEvents.handlers.delete(event);
    };
  }),
}));

const emitTon = (verzugMs?: number) => tauriEvents.handlers.get(STIMME_TON_EREIGNIS)?.({ payload: verzugMs });

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LUECKEN_MARKEN: WortMarke[] = [
  { text: "Hallo", byte_start: 0, byte_ende: 5, satz_idx: 0, start_ms: 100, ende_ms: 400, ist_formel: false },
  { text: "Welt.", byte_start: 6, byte_ende: 11, satz_idx: 0, start_ms: 500, ende_ms: 900, ist_formel: false },
  { text: "Weiter!", byte_start: 12, byte_ende: 19, satz_idx: 1, start_ms: 1100, ende_ms: 1500, ist_formel: false },
];

describe("aktivesWortIndexBei and aktivesWortBei", () => {
  it("handles empty marks, start, gaps between words, exact end, after end, and invalid times", () => {
    expect(aktivesWortIndexBei([], 0)).toBe(-1);
    expect(aktivesWortBei([], 500)).toBeNull();

    // Before first mark
    expect(aktivesWortIndexBei(LUECKEN_MARKEN, 0)).toBe(-1);
    expect(aktivesWortIndexBei(LUECKEN_MARKEN, 99)).toBe(-1);
    // Exact start and middle of first word
    expect(aktivesWortBei(LUECKEN_MARKEN, 100)?.text).toBe("Hallo");
    expect(aktivesWortBei(LUECKEN_MARKEN, 250)?.text).toBe("Hallo");
    // Gap between words [400, 500) and [900, 1100)
    expect(aktivesWortIndexBei(LUECKEN_MARKEN, 400)).toBe(-1);
    expect(aktivesWortIndexBei(LUECKEN_MARKEN, 450)).toBe(-1);
    expect(aktivesWortIndexBei(LUECKEN_MARKEN, 950)).toBe(-1);
    // Exact word boundaries on word 1 and word 2
    expect(aktivesWortBei(LUECKEN_MARKEN, 500)?.satz_idx).toBe(0);
    expect(aktivesWortBei(LUECKEN_MARKEN, 1100)?.text).toBe("Weiter!");
    // Exact end of the final word stays active; past it returns null
    expect(aktivesWortBei(LUECKEN_MARKEN, 1500)?.text).toBe("Weiter!");
    expect(aktivesWortIndexBei(LUECKEN_MARKEN, 1501)).toBe(-1);
    // Invalid numeric inputs
    expect(aktivesWortIndexBei(LUECKEN_MARKEN, -50)).toBe(-1);
    expect(aktivesWortIndexBei(LUECKEN_MARKEN, Number.NaN)).toBe(-1);
  });

  it("handles zero-duration word marks at 0 ms", () => {
    const nullMarken: WortMarke[] = [
      { text: "Hallo", byte_start: 0, byte_ende: 5, satz_idx: 0, start_ms: 0, ende_ms: 0, ist_formel: false },
      { text: "Welt.", byte_start: 6, byte_ende: 11, satz_idx: 0, start_ms: 0, ende_ms: 0, ist_formel: false },
    ];
    expect(aktivesWortBei(nullMarken, 0)?.text).toBe("Welt.");
    expect(aktivesWortIndexBei(nullMarken, 1)).toBe(-1);
  });
});

describe("byteZuUtf16", () => {
  it("maps UTF-8 byte offsets accurately across umlauts, math symbols, and surrogate pairs", () => {
    const text = "äΦ😀x";
    // ä: 2 UTF-8 / 1 UTF-16, Φ: 2 / 1, 😀: 4 / 2, x: 1 / 1 => total 9 UTF-8 bytes, 5 UTF-16 units
    const map = byteZuUtf16(text);
    expect(text.slice(map[0], map[2])).toBe("ä");
    expect(text.slice(map[2], map[4])).toBe("Φ");
    expect(text.slice(map[4], map[8])).toBe("😀");
    expect(text.slice(map[8], map[9])).toBe("x");
  });
});

describe("LesespurText", () => {
  let root: Root;
  let box: HTMLDivElement;

  beforeEach(() => {
    box = document.createElement("div");
    document.body.append(box);
    root = createRoot(box);
  });

  afterEach(() => {
    act(() => root.unmount());
    box.remove();
  });

  const render = (node: React.ReactNode) => act(() => root.render(node));

  it("renders untouched fallback when idle, empty, in a gap, or after the end", () => {
    const text = "Hallo Welt. Weiter!";
    render(<LesespurText text={text} marken={LUECKEN_MARKEN} posMs={null} fallback={<span className="idle">{text}</span>} />);
    expect(box.querySelector(".idle")?.textContent).toBe(text);
    expect(box.querySelector(".lesespur-wort")).toBeNull();
    expect(box.querySelector(".lesespur-satz-aktiv")).toBeNull();

    render(<LesespurText text={text} marken={[]} posMs={200} />);
    expect(box.textContent).toBe(text);
    expect(box.querySelector(".lesespur-wort-aktiv")).toBeNull();

    // Gap between words -> no highlight
    render(<LesespurText text={text} marken={LUECKEN_MARKEN} posMs={450} />);
    expect(box.querySelector(".lesespur-wort-aktiv")).toBeNull();
    expect(box.querySelector(".lesespur-satz-aktiv")).toBeNull();

    // After end -> no highlight
    render(<LesespurText text={text} marken={LUECKEN_MARKEN} posMs={1600} />);
    expect(box.querySelector(".lesespur-wort-aktiv")).toBeNull();
    expect(box.querySelector(".lesespur-satz-aktiv")).toBeNull();
  });

  it("highlights exactly the active word and its full sentence as posMs advances", () => {
    const text = "Hallo Welt. Weiter!";
    render(<LesespurText text={text} marken={LUECKEN_MARKEN} posMs={200} />);
    expect(box.querySelector(".lesespur-satz-aktiv")?.textContent).toBe("Hallo Welt.");
    expect(box.querySelector(".lesespur-wort-aktiv")?.textContent).toBe("Hallo");
    expect(box.querySelector(".lesespur-wort-aktiv")?.getAttribute("aria-current")).toBe("true");
    expect(box.textContent).toBe(text);

    render(<LesespurText text={text} marken={LUECKEN_MARKEN} posMs={1200} />);
    expect(box.querySelector(".lesespur-satz-aktiv")?.textContent).toBe("Weiter!");
    expect(box.querySelector(".lesespur-wort-aktiv")?.textContent).toBe("Weiter!");
    expect(box.querySelectorAll(".lesespur-wort-aktiv")).toHaveLength(1);
    expect(box.textContent).toBe(text);
  });

  it("preserves UTF-8 umlauts, inline formulas, multi-word bold, and skipped sentences", () => {
    // Byte lengths: "Größe " = 8, "**große " = 9, "Kraft** " = 8, "$F=ma$." = 7, " Skip." = 6
    const enc = new TextEncoder();
    const text = "Größe **große Kraft** $F=ma$. Skip. Ende.";
    const byteOf = (needle: string) => {
      const idx = text.indexOf(needle);
      return [enc.encode(text.slice(0, idx)).length, enc.encode(text.slice(0, idx + needle.length)).length] as const;
    };
    const [g0, g1] = byteOf("Größe");
    const [b0, b1] = byteOf("**große");
    const [k0, k1] = byteOf("Kraft**");
    const [f0, f1] = byteOf("$F=ma$.");
    const [e0, e1] = byteOf("Ende.");
    const marken: WortMarke[] = [
      { text: "Größe", byte_start: g0, byte_ende: g1, satz_idx: 0, start_ms: 0, ende_ms: 300, ist_formel: false },
      { text: "**große", byte_start: b0, byte_ende: b1, satz_idx: 0, start_ms: 300, ende_ms: 600, ist_formel: false },
      { text: "Kraft**", byte_start: k0, byte_ende: k1, satz_idx: 0, start_ms: 600, ende_ms: 900, ist_formel: false },
      { text: "$F=ma$", byte_start: f0, byte_ende: f1 - 1, satz_idx: 0, start_ms: 900, ende_ms: 1400, ist_formel: true },
      // "Skip." intentionally omitted (mirrors FS2 skipping an unsayable formula sentence).
      { text: "Ende.", byte_start: e0, byte_ende: e1, satz_idx: 1, start_ms: 1400, ende_ms: 1800, ist_formel: false },
    ];

    render(<LesespurText text={text} marken={marken} posMs={400} />);
    expect(box.querySelector(".lesespur-wort-aktiv")?.textContent).toBe("große");
    expect(box.querySelector(".lesespur-wort-aktiv strong")?.textContent).toBe("große");
    expect(box.textContent).not.toContain("**");
    expect(box.textContent).toContain("Skip.");
    expect(box.textContent).toContain("Ende.");
  });
});

describe("LesespurZeile", () => {
  let root: Root;
  let box: HTMLDivElement;
  const invokeMock = vi.mocked(invoke);

  beforeEach(() => {
    vi.useFakeTimers();
    invokeMock.mockReset();
    box = document.createElement("div");
    document.body.append(box);
    root = createRoot(box);
  });

  afterEach(() => {
    act(() => root.unmount());
    box.remove();
    vi.useRealTimers();
  });

  it("does not invoke backend while idle, advances and pauses while active, and clears on stop", async () => {
    const text = "Erster Satz. Zweiter Satz.";
    const marken: WortMarke[] = [
      { text: "Erster", byte_start: 0, byte_ende: 6, satz_idx: 0, start_ms: 0, ende_ms: 250, ist_formel: false },
      { text: "Satz.", byte_start: 7, byte_ende: 12, satz_idx: 0, start_ms: 250, ende_ms: 500, ist_formel: false },
      { text: "Zweiter", byte_start: 13, byte_ende: 20, satz_idx: 1, start_ms: 500, ende_ms: 750, ist_formel: false },
      { text: "Satz.", byte_start: 21, byte_ende: 26, satz_idx: 1, start_ms: 750, ende_ms: 1000, ist_formel: false },
    ];
    invokeMock.mockImplementation(async (cmd) => {
      if (cmd === "geschaetzte_dauer_ms") return 1000;
      if (cmd === "lesespur_berechnen") return marken;
      return null;
    });

    await act(async () => {
      root.render(<LesespurZeile text={text} aktiv={false} pausiert={false} tempo={1} />);
    });
    expect(invokeMock).not.toHaveBeenCalled();
    expect(box.querySelector(".lesespur-wort-aktiv")).toBeNull();

    // Start read-aloud -> loads marks, stays unhighlighted until the first audio chunk arrives
    await act(async () => {
      root.render(<LesespurZeile text={text} aktiv={true} pausiert={false} tempo={1.25} />);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(invokeMock).toHaveBeenCalledWith("geschaetzte_dauer_ms", { text, tempo: 1.25 });
    expect(invokeMock).toHaveBeenCalledWith("lesespur_berechnen", { text, gesamtDauerMs: 1000, providerMarken: null });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(box.querySelector(".lesespur-wort-aktiv")).toBeNull();
    expect(box.querySelector(".lesespur-satz-aktiv")).toBeNull();

    // First audio event starts the clock at 0 ms
    await act(async () => {
      emitTon();
    });
    expect(box.querySelector(".lesespur-wort-aktiv")?.textContent).toBe("Erster");
    expect(box.querySelector(".lesespur-satz-aktiv")?.textContent).toBe("Erster Satz.");

    // Advance into sentence 2
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(box.querySelector(".lesespur-wort-aktiv")?.textContent).toBe("Zweiter");
    expect(box.querySelector(".lesespur-satz-aktiv")?.textContent).toBe("Zweiter Satz.");

    // Pause -> freezes highlight even as time passes
    await act(async () => {
      root.render(<LesespurZeile text={text} aktiv={true} pausiert={true} tempo={1.25} />);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(box.querySelector(".lesespur-wort-aktiv")?.textContent).toBe("Zweiter");

    // Resume -> advances to end of sentence 2
    await act(async () => {
      root.render(<LesespurZeile text={text} aktiv={true} pausiert={false} tempo={1.25} />);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(box.querySelector(".lesespur-wort-aktiv")?.textContent).toBe("Satz.");
    expect(box.querySelector(".lesespur-satz-aktiv")?.textContent).toBe("Zweiter Satz.");

    // Stop -> clears highlights immediately
    await act(async () => {
      root.render(<LesespurZeile text={text} aktiv={false} pausiert={false} tempo={1.25} />);
    });
    expect(box.querySelector(".lesespur-wort-aktiv")).toBeNull();
    expect(box.querySelector(".lesespur-satz-aktiv")).toBeNull();
  });

  it("ignores stale backend responses when text changes and falls back gracefully on errors", async () => {
    let resolveOld!: (v: WortMarke[]) => void;
    invokeMock.mockImplementation(async (cmd, args) => {
      const a = args as { text: string };
      if (cmd === "geschaetzte_dauer_ms") {
        if (a.text === "Fehler") throw new Error("backend down");
        return 500;
      }
      if (cmd === "lesespur_berechnen" && a.text === "Alt") {
        return new Promise<WortMarke[]>((r) => {
          resolveOld = r;
        });
      }
      return [{ text: "Neu", byte_start: 0, byte_ende: 3, satz_idx: 0, start_ms: 0, ende_ms: 500, ist_formel: false }];
    });

    await act(async () => {
      root.render(<LesespurZeile text="Alt" aktiv={true} pausiert={false} />);
      await Promise.resolve();
    });
    await act(async () => {
      root.render(<LesespurZeile text="Neu" aktiv={true} pausiert={false} />);
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => {
      emitTon();
    });
    expect(box.querySelector(".lesespur-wort-aktiv")?.textContent).toBe("Neu");

    await act(async () => {
      resolveOld([{ text: "Alt", byte_start: 0, byte_ende: 3, satz_idx: 0, start_ms: 0, ende_ms: 500, ist_formel: false }]);
      await Promise.resolve();
    });
    expect(box.querySelector(".lesespur-wort-aktiv")?.textContent).toBe("Neu");

    await act(async () => {
      root.render(<LesespurZeile text="Fehler" aktiv={true} pausiert={false} />);
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => {
      emitTon();
    });
    expect(box.textContent).toBe("Fehler");
    expect(box.querySelector(".lesespur-wort-aktiv")).toBeNull();
  });

  it("handles stimme-ton arriving before marks finish loading", async () => {
    let resolveMarken!: (v: WortMarke[]) => void;
    const marken: WortMarke[] = [
      { text: "Eins", byte_start: 0, byte_ende: 4, satz_idx: 0, start_ms: 0, ende_ms: 200, ist_formel: false },
      { text: "Zwei", byte_start: 5, byte_ende: 9, satz_idx: 0, start_ms: 200, ende_ms: 500, ist_formel: false },
    ];
    invokeMock.mockImplementation(async (cmd) => {
      if (cmd === "geschaetzte_dauer_ms") return 500;
      if (cmd === "lesespur_berechnen") {
        return new Promise<WortMarke[]>((r) => {
          resolveMarken = r;
        });
      }
      return null;
    });

    await act(async () => {
      root.render(<LesespurZeile text="Eins Zwei" aktiv={true} pausiert={false} />);
      await Promise.resolve();
    });
    await act(async () => {
      emitTon();
    });
    expect(box.querySelector(".lesespur-wort-aktiv")).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
      resolveMarken(marken);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(box.querySelector(".lesespur-wort-aktiv")?.textContent).toBe("Zwei");
  });

  it("delays highlighting by the queued audio payload from stimme-ton and shifts on pause", async () => {
    const text = "Erster Satz. Zweiter Satz.";
    const marken: WortMarke[] = [
      { text: "Erster", byte_start: 0, byte_ende: 6, satz_idx: 0, start_ms: 0, ende_ms: 250, ist_formel: false },
      { text: "Satz.", byte_start: 7, byte_ende: 12, satz_idx: 0, start_ms: 250, ende_ms: 500, ist_formel: false },
      { text: "Zweiter", byte_start: 13, byte_ende: 20, satz_idx: 1, start_ms: 500, ende_ms: 750, ist_formel: false },
      { text: "Satz.", byte_start: 21, byte_ende: 26, satz_idx: 1, start_ms: 750, ende_ms: 1000, ist_formel: false },
    ];
    invokeMock.mockImplementation(async (cmd) => {
      if (cmd === "geschaetzte_dauer_ms") return 1000;
      if (cmd === "lesespur_berechnen") return marken;
      return null;
    });

    await act(async () => {
      root.render(<LesespurZeile text={text} aktiv={true} pausiert={false} />);
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => {
      emitTon(700);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(box.querySelector(".lesespur-wort-aktiv")).toBeNull();
    expect(box.querySelector(".lesespur-satz-aktiv")).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(box.querySelector(".lesespur-wort-aktiv")?.textContent).toBe("Erster");
    expect(box.querySelector(".lesespur-satz-aktiv")?.textContent).toBe("Erster Satz.");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(box.querySelector(".lesespur-wort-aktiv")?.textContent).toBe("Zweiter");

    // Pause during queued delay shifts start without highlighting early
    await act(async () => {
      root.render(<LesespurZeile text={text} aktiv={false} pausiert={false} />);
    });
    await act(async () => {
      root.render(<LesespurZeile text={text} aktiv={true} pausiert={false} />);
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => {
      emitTon(700);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    await act(async () => {
      root.render(<LesespurZeile text={text} aktiv={true} pausiert={true} />);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(box.querySelector(".lesespur-wort-aktiv")).toBeNull();

    await act(async () => {
      root.render(<LesespurZeile text={text} aktiv={true} pausiert={false} />);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(box.querySelector(".lesespur-wort-aktiv")).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(box.querySelector(".lesespur-wort-aktiv")?.textContent).toBe("Erster");
  });
});

describe("useLesespur render throttling", () => {
  let root: Root;
  let box: HTMLDivElement;
  const invokeMock = vi.mocked(invoke);

  beforeEach(() => {
    vi.useFakeTimers();
    invokeMock.mockReset();
    box = document.createElement("div");
    document.body.append(box);
    root = createRoot(box);
  });

  afterEach(() => {
    act(() => root.unmount());
    box.remove();
    vi.useRealTimers();
  });

  it("updates state at most 7 times across 50 ticks for 5 words of 500 ms and stops after dauerMs", async () => {
    const text = "Eins Zwei Drei Vier Fuenf";
    const marken: WortMarke[] = [
      { text: "Eins", byte_start: 0, byte_ende: 4, satz_idx: 0, start_ms: 0, ende_ms: 500, ist_formel: false },
      { text: "Zwei", byte_start: 5, byte_ende: 9, satz_idx: 0, start_ms: 500, ende_ms: 1000, ist_formel: false },
      { text: "Drei", byte_start: 10, byte_ende: 14, satz_idx: 0, start_ms: 1000, ende_ms: 1500, ist_formel: false },
      { text: "Vier", byte_start: 15, byte_ende: 19, satz_idx: 0, start_ms: 1500, ende_ms: 2000, ist_formel: false },
      { text: "Fuenf", byte_start: 20, byte_ende: 25, satz_idx: 0, start_ms: 2000, ende_ms: 2500, ist_formel: false },
    ];
    invokeMock.mockImplementation(async (cmd) => {
      if (cmd === "geschaetzte_dauer_ms") return 2500;
      if (cmd === "lesespur_berechnen") return marken;
      return null;
    });

    let renders = 0;
    let latestPos: number | null = null;
    function Probe({ aktiv, pausiert }: { aktiv: boolean; pausiert: boolean }) {
      const { posMs } = useLesespur(text, aktiv, pausiert, 1);
      renders++;
      latestPos = posMs;
      return null;
    }

    await act(async () => {
      root.render(<Probe aktiv={true} pausiert={false} />);
      await Promise.resolve();
      await Promise.resolve();
    });

    renders = 0;
    await act(async () => {
      emitTon();
    });
    expect(latestPos).toBe(0);
    expect(aktivesWortIndexBei(marken, latestPos!)).toBe(0);

    for (let tick = 1; tick <= 50; tick++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(LESESPUR_TICK_MS);
      });
      const expectedMs = tick * LESESPUR_TICK_MS;
      expect(latestPos).not.toBeNull();
      expect(aktivesWortIndexBei(marken, latestPos!)).toBe(aktivesWortIndexBei(marken, expectedMs));
    }
    const rendersAtEnd = renders;
    expect(rendersAtEnd).toBeLessThanOrEqual(7);
    expect(latestPos).toBe(2500);

    // Further ticks past dauerMs must not trigger any additional state updates.
    for (let extra = 0; extra < 10; extra++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(LESESPUR_TICK_MS);
      });
    }
    expect(renders).toBe(rendersAtEnd);
  });

  it("tracks gap transitions (-1 <-> word) accurately and resets cleanly on pause/resume and text change", async () => {
    const textA = "Hallo Welt. Weiter!";
    const textB = "Neu Text";
    const markenB: WortMarke[] = [
      { text: "Neu", byte_start: 0, byte_ende: 3, satz_idx: 0, start_ms: 0, ende_ms: 300, ist_formel: false },
      { text: "Text", byte_start: 4, byte_ende: 8, satz_idx: 0, start_ms: 300, ende_ms: 600, ist_formel: false },
    ];
    invokeMock.mockImplementation(async (cmd, args) => {
      const t = (args as { text: string }).text;
      if (cmd === "geschaetzte_dauer_ms") return t === textA ? 1500 : 600;
      if (cmd === "lesespur_berechnen") return t === textA ? LUECKEN_MARKEN : markenB;
      return null;
    });

    let renders = 0;
    let latestPos: number | null = null;
    function Probe({ text, aktiv, pausiert }: { text: string; aktiv: boolean; pausiert: boolean }) {
      const { posMs } = useLesespur(text, aktiv, pausiert, 1);
      renders++;
      latestPos = posMs;
      return null;
    }

    await act(async () => {
      root.render(<Probe text={textA} aktiv={true} pausiert={false} />);
      await Promise.resolve();
      await Promise.resolve();
    });

    renders = 0;
    await act(async () => {
      emitTon();
    });
    expect(aktivesWortIndexBei(LUECKEN_MARKEN, latestPos!)).toBe(-1);

    // Step through 0 -> 550 ms: -1 (0..99) -> 0 (100..399) -> -1 (400..499) -> 1 (500..550)
    for (let tick = 1; tick <= 11; tick++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(LESESPUR_TICK_MS);
      });
      const expectedMs = tick * LESESPUR_TICK_MS;
      expect(aktivesWortIndexBei(LUECKEN_MARKEN, latestPos!)).toBe(aktivesWortIndexBei(LUECKEN_MARKEN, expectedMs));
    }
    expect(renders).toBeLessThanOrEqual(5);

    // Pause at 550 ms (word 1), wait, then resume and verify gap at 900 ms and word 2 at 1100 ms.
    await act(async () => {
      root.render(<Probe text={textA} aktiv={true} pausiert={true} />);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(aktivesWortIndexBei(LUECKEN_MARKEN, latestPos!)).toBe(1);

    await act(async () => {
      root.render(<Probe text={textA} aktiv={true} pausiert={false} />);
    });
    renders = 0;
    // Advance 350 ms (550 -> 900 ms: still word 1 until 900 ms gap)
    for (let tick = 1; tick <= 7; tick++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(LESESPUR_TICK_MS);
      });
      const expectedMs = 550 + tick * LESESPUR_TICK_MS;
      expect(aktivesWortIndexBei(LUECKEN_MARKEN, latestPos!)).toBe(aktivesWortIndexBei(LUECKEN_MARKEN, expectedMs));
    }
    // Only the transition into the gap at 900 ms should have re-rendered.
    expect(renders).toBe(1);

    // Switch text -> resets state and starts cleanly at word 0 of textB.
    await act(async () => {
      root.render(<Probe text={textB} aktiv={true} pausiert={false} />);
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => {
      emitTon();
    });
    expect(latestPos).toBe(0);
    expect(aktivesWortIndexBei(markenB, latestPos!)).toBe(0);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(aktivesWortIndexBei(markenB, latestPos!)).toBe(1);
  });
});
