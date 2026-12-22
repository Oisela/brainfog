// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import * as htmlToImage from "html-to-image";
import { FEEDBACK_UI, type Markierung } from "./markierung";
import {
  BREITE_MAX,
  SCROLL_ATTR,
  alsBild,
  base64Bytes,
  lageSchluessel,
  merkeScroll,
  nimmBildschirm,
  nimmMit,
  ohnePrefix,
  skalaFuer,
  wendeScrollAn,
  zeichneMarkierungen,
  type Zeichenflaeche,
} from "./screenshot";

describe("what the screenshot leaves out", () => {
  it("skips every element of the feedback UI (dialog, round button, marking layer)", () => {
    document.body.innerHTML = `<main><p>Lektion</p></main><button class="feedback-symbol" ${FEEDBACK_UI}></button>`;
    expect(nimmMit(document.querySelector("main")!)).toBe(true);
    expect(nimmMit(document.querySelector("p")!.firstChild!)).toBe(true);
    expect(nimmMit(document.querySelector(".feedback-symbol")!)).toBe(false);
  });

  it("skips PDF and tile frames, broken images, external sources and blob URLs", () => {
    const el = document.createElement("main");
    el.innerHTML = `
      <iframe src="blob:https://example.invalid/pdf"></iframe><iframe srcdoc="<p>Kachel</p>"></iframe>
      <object type="application/pdf"></object><embed type="application/pdf">
      <img id="kaputt" src="/fehlt.png"><img id="extern" src="https://example.invalid/bild.png">
      <img id="blob" src="blob:https://example.invalid/bild"><img id="lokal" src="/bild.png">
      <svg><image id="svg-extern" href="https://example.invalid/bild.png"/></svg>`;
    for (const id of ["kaputt", "extern", "blob", "lokal"]) {
      Object.defineProperties(el.querySelector(`#${id}`)!, {
        complete: { value: true },
        naturalWidth: { value: id === "kaputt" ? 0 : 20 },
      });
    }
    const ausgelassen = el.querySelectorAll("iframe, object, embed, #kaputt, #extern, #blob, #svg-extern");
    expect([...ausgelassen].map(nimmMit)).toEqual(Array(ausgelassen.length).fill(false));
    expect(nimmMit(el.querySelector("#lokal")!)).toBe(true);
  });
});

describe("size", () => {
  it("is sharp on HiDPI screens but never wider than 1600 px", () => {
    expect(skalaFuer(1280, 1)).toBe(1);
    expect(skalaFuer(1280, 1.5)).toBe(BREITE_MAX / 1280);
    expect(skalaFuer(800, 1.5)).toBe(1.5);
    expect(skalaFuer(2560, 1)).toBe(0.5);
    expect(skalaFuer(1000, 0.5)).toBe(1);
  });

  it("counts the bytes of a base64 data URL and strips the prefix", () => {
    expect(base64Bytes("data:image/png;base64,QUJD")).toBe(3);
    expect(base64Bytes("data:image/png;base64,QUI=")).toBe(2);
    expect(base64Bytes("data:image/png;base64,QQ==")).toBe(1);
    expect(ohnePrefix("data:image/png;base64,QQ==")).toBe("QQ==");
  });
});

describe("scroll position", () => {
  it("notes scrolled elements and removes the note again", () => {
    document.body.innerHTML = `<main id="m"><div>a</div></main>`;
    const main = document.getElementById("m")!;
    Object.defineProperty(main, "scrollTop", { value: 120, configurable: true });
    const zurueck = merkeScroll(document.body);
    expect(main.getAttribute(SCROLL_ATTR)).toBe("0 120");
    zurueck();
    expect(main.hasAttribute(SCROLL_ATTR)).toBe(false);
  });

  it("moves the children of a scrolled element in the cloned SVG", () => {
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div xmlns="http://www.w3.org/1999/xhtml">` +
      `<main ${SCROLL_ATTR}="0 120" style="overflow: auto;"><div style="color: red">a</div><p>b</p></main>` +
      `</div></foreignObject></svg>`;
    const neu = wendeScrollAn(svg);
    expect(neu).not.toContain(SCROLL_ATTR);
    expect(neu).toContain("color: red;translate: 0px -120px;");
    expect(neu).toMatch(/<p[^>]*style="translate: 0px -120px;"/);
    expect(wendeScrollAn("<svg/>")).toBe("<svg/>");
  });
});

function aufzeichnen(): Zeichenflaeche & { aufrufe: string[] } {
  const aufrufe: string[] = [];
  return {
    aufrufe,
    lineWidth: 1,
    strokeStyle: "",
    fillStyle: "",
    font: "",
    textAlign: "start",
    textBaseline: "alphabetic",
    strokeRect: (x, y, w, h) => aufrufe.push(`rect ${x} ${y} ${w} ${h}`),
    beginPath: () => {},
    arc: (x, y, r) => aufrufe.push(`pin ${x} ${y} ${r}`),
    fill: () => {},
    stroke: () => {},
    fillText: (t, x, y) => aufrufe.push(`text ${t} ${x} ${y}`),
  };
}

describe("drawing marks", () => {
  const m = (nr: number, x: number, y: number, b: number, h: number): Markierung => ({
    nr,
    text: "",
    rahmen: { x, y, b, h },
  });

  it("draws a frame and a numbered pin per mark, in PNG pixels", () => {
    const ctx = aufzeichnen();
    zeichneMarkierungen(ctx, [m(1, 100, 50, 40, 20), m(2, 300, 200, 0, 0)], 1.25, 1600, 1000);
    // Frame twice (white halo, red line), scaled by 1.25.
    expect(ctx.aufrufe.filter((a) => a === "rect 125 62.5 50 25")).toHaveLength(2);
    expect(ctx.aufrufe).toContain("pin 125 62.5 14");
    expect(ctx.aufrufe).toContain("text 1 125 63.5");
    // A point without size gets only its pin.
    expect(ctx.aufrufe.filter((a) => a.startsWith("rect"))).toHaveLength(2);
    expect(ctx.aufrufe).toContain("pin 375 250 14");
    expect(ctx.aufrufe).toContain("text 2 375 251");
  });

  it("keeps pins inside the picture", () => {
    const ctx = aufzeichnen();
    zeichneMarkierungen(ctx, [m(1, -20, -5, 10, 10), m(2, 2000, 900, 10, 10)], 1, 800, 600);
    expect(ctx.aufrufe).toContain("pin 11 11 11");
    expect(ctx.aufrufe).toContain("pin 789 589 11");
  });
});

describe("lageSchluessel", () => {
  const k = { ansicht: "lernen", lektion: "L1", schritt: "s2" };

  it("changes with the view, the step and any scroll position", () => {
    document.body.innerHTML = `<main id="m"><div>a</div></main>`;
    const vorher = lageSchluessel(k);
    expect(lageSchluessel(k)).toBe(vorher);
    expect(lageSchluessel({ ...k, schritt: "s3" })).not.toBe(vorher);
    expect(lageSchluessel({ ...k, ansicht: "heute" })).not.toBe(vorher);
    Object.defineProperty(document.getElementById("m")!, "scrollTop", { value: 40, configurable: true });
    expect(lageSchluessel(k)).not.toBe(vorher);
  });
});

describe("nimmBildschirm", () => {
  it("serializes captures, skips fonts, and retries with no images after SVG decoding fails", async () => {
    let yieldsTurn = false;
    setTimeout(() => {
      yieldsTurn = true;
    }, 0);

    const mockSvg = "data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%2F%3E";
    let klonFertig!: () => void;
    const klonLaeuft = new Promise<void>((resolve) => { klonFertig = resolve; });
    const toSvgSpy = vi.spyOn(htmlToImage, "toSvg").mockResolvedValue(mockSvg)
      .mockImplementationOnce(async () => {
        await klonLaeuft;
        return mockSvg;
      });

    const decode = vi.spyOn(Image.prototype, "decode").mockResolvedValue(undefined)
      .mockRejectedValueOnce(new Error("Loading error."));

    const doc = document.implementation.createHTMLDocument();
    doc.head.innerHTML = `<base href="${document.baseURI}">`;
    doc.body.innerHTML = '<div>Inhalt</div><iframe srcdoc="<p>Kachel</p>"></iframe><img src="/bild.png">';
    const img = doc.querySelector("img")!;
    Object.defineProperties(img, { complete: { value: true }, naturalWidth: { value: 20 } });
    Object.defineProperty(doc.documentElement, "clientWidth", { value: 800 });
    Object.defineProperty(doc.documentElement, "clientHeight", { value: 600 });

    // Canvas on global document (alsBild uses global document)
    const origGlobalCreate = document.createElement.bind(document);
    document.createElement = ((tag: string, options?: ElementCreationOptions) => {
      const el = origGlobalCreate(tag, options);
      if (tag === "canvas") {
        (el as unknown as HTMLCanvasElement).getContext = (() => ({
          drawImage: () => {},
        })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
        (el as unknown as HTMLCanvasElement).toDataURL = () => "data:image/png;base64,QUJD";
      }
      return el;
    }) as typeof document.createElement;

    try {
      const bilder = Promise.allSettled([nimmBildschirm(doc), nimmBildschirm(doc)]);
      let aufrufe: number;
      try {
        expect(toSvgSpy).not.toHaveBeenCalled();
        await vi.waitFor(() => expect(toSvgSpy).toHaveBeenCalled());
        expect(yieldsTurn).toBe(true);
        aufrufe = toSvgSpy.mock.calls.length;
      } finally {
        klonFertig();
      }
      const resultate = await bilder;
      expect(aufrufe).toBe(1);
      const [fallback, normal] = resultate.map((resultat) => {
        if (resultat.status === "rejected") throw resultat.reason;
        return resultat.value;
      });
      expect(toSvgSpy).toHaveBeenCalledTimes(3);
      expect(toSvgSpy.mock.calls.every(([, options]) => options?.skipFonts)).toBe(true);
      expect(toSvgSpy.mock.calls.map(([, options]) => options?.filter?.(img))).toEqual([true, false, true]);
      expect(fallback.hinweis).toContain("Bilder der Seite fehlen");
      for (const bild of [fallback, normal]) {
        expect(bild.dataUrl).toMatch(/^data:image\/png;base64,/);
        expect(base64Bytes(bild.dataUrl)).toBeGreaterThan(0);
      }
    } finally {
      document.createElement = origGlobalCreate;
      toSvgSpy.mockRestore();
      decode.mockRestore();
    }
  });
});

describe("alsBild memory hygiene", () => {
  it("caps oversized dimensions and releases temporary canvases even on error", () => {
    const erzeugte: HTMLCanvasElement[] = [];
    let geseheneGroesse: [number, number] | null = null;
    const origCreate = document.createElement.bind(document);
    const spy = vi.spyOn(document, "createElement").mockImplementation(((tag: string, opt?: ElementCreationOptions) => {
      const el = origCreate(tag, opt);
      if (tag === "canvas") {
        const c = el as HTMLCanvasElement;
        erzeugte.push(c);
        c.getContext = (() => ({ drawImage: () => {} })) as unknown as typeof c.getContext;
        c.toDataURL = () => {
          geseheneGroesse = [c.width, c.height];
          return "data:image/png;base64,QUJD";
        };
      }
      return el;
    }) as typeof document.createElement);

    try {
      const bild = new Image();
      const res = alsBild(bild, 10000, 5000, 1);
      expect(res).not.toBeNull();
      expect(geseheneGroesse).toEqual([4096, 2048]);
      expect(erzeugte).toHaveLength(1);
      expect(erzeugte[0].width).toBe(0);
      expect(erzeugte[0].height).toBe(0);

      // Invalid dimensions are rejected cleanly without allocating a canvas.
      expect(alsBild(bild, 0, 500, 1)).toBeNull();
      expect(erzeugte).toHaveLength(1);

      // Throwing inside toDataURL still releases the canvas in finally.
      spy.mockImplementationOnce(((tag: string, opt?: ElementCreationOptions) => {
        const el = origCreate(tag, opt);
        if (tag === "canvas") {
          const c = el as HTMLCanvasElement;
          erzeugte.push(c);
          c.getContext = (() => ({ drawImage: () => {} })) as unknown as typeof c.getContext;
          c.toDataURL = () => {
            throw new Error("toDataURL boom");
          };
        }
        return el;
      }) as typeof document.createElement);
      expect(() => alsBild(bild, 800, 600, 1)).toThrow("toDataURL boom");
      expect(erzeugte[1].width).toBe(0);
      expect(erzeugte[1].height).toBe(0);
    } finally {
      spy.mockRestore();
    }
  });
});
