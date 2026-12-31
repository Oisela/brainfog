// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { feedbackBildLesen, feedbackBildPruefen } from "../api";
import {
  ANHAENGE_MAX,
  ANHANG_BREITE_MAX,
  ANHANG_BYTES_MAX,
  bildAusZwischenablage,
  bilderAusAblage,
  dataUrlZuDatei,
  holeAnhaenge,
  passendGemacht,
  rgbaZuDataUrl,
  tauriBildLesen,
} from "./bilder";
import { alsBild, ladeBild } from "./screenshot";

vi.mock("../api", () => ({
  feedbackBildLesen: vi.fn(async () => "data:image/png;base64,QUJD"),
  feedbackBildPruefen: vi.fn(async () => undefined),
}));

vi.mock("./screenshot", async (original) => ({
  ...(await original<typeof import("./screenshot")>()),
  ladeBild: vi.fn(),
  alsBild: vi.fn(),
}));

const bildVon = (naturalWidth: number, naturalHeight = 600) => ({ naturalWidth, naturalHeight }) as HTMLImageElement;
const datei = (name: string, typ: string, inhalt = "ABC") => new File([inhalt], name, { type: typ });
/** A data URL of about `n` bytes behind its Base64. */
const urlMit = (n: number, typ = "image/png") => `data:${typ};base64,${"A".repeat(Math.ceil((n * 4) / 3))}`;

beforeEach(() => {
  vi.mocked(ladeBild).mockReset().mockResolvedValue(bildVon(800));
  vi.mocked(alsBild).mockReset();
  vi.mocked(feedbackBildLesen).mockClear();
  vi.mocked(feedbackBildPruefen).mockReset().mockResolvedValue(undefined);
});

describe("passendGemacht", () => {
  it("keeps the bytes of a picture within the limits", async () => {
    const url = urlMit(1000);
    expect(await passendGemacht(url)).toBe(url);
    expect(alsBild).not.toHaveBeenCalled();
  });

  it("scales a wide picture to the limit, in its own format", async () => {
    const bild = bildVon(ANHANG_BREITE_MAX * 2);
    vi.mocked(ladeBild).mockResolvedValue(bild);
    vi.mocked(alsBild).mockResolvedValue({ dataUrl: "data:image/jpeg;base64,S0xFSU4=", skala: 0.5 });
    expect(await passendGemacht(urlMit(1000, "image/jpeg"))).toBe("data:image/jpeg;base64,S0xFSU4=");
    expect(alsBild).toHaveBeenCalledWith(bild, ANHANG_BREITE_MAX * 2, 600, 0.5, undefined, {
      typ: "image/jpeg",
      bytes: ANHANG_BYTES_MAX,
    });
  });

  it("redraws a narrow but heavy picture at full size", async () => {
    vi.mocked(alsBild).mockResolvedValue({ dataUrl: "data:image/png;base64,QQ==", skala: 0.75 });
    await passendGemacht(urlMit(ANHANG_BYTES_MAX + 1000));
    expect(vi.mocked(alsBild).mock.calls[0][3]).toBe(1);
  });

  it("says so when even the smallest try is too large or the picture is unreadable", async () => {
    vi.mocked(ladeBild).mockResolvedValue(bildVon(4000));
    vi.mocked(alsBild).mockResolvedValue(null);
    await expect(passendGemacht(urlMit(1000))).rejects.toThrow("zu groß, auch verkleinert");
    vi.mocked(ladeBild).mockRejectedValue(new Error("decode"));
    await expect(passendGemacht(urlMit(1000))).rejects.toThrow("Bild nicht lesbar");
  });
});

describe("holeAnhaenge", () => {
  it("hands every picture to the core and keeps it as a data URL for the CSP", async () => {
    const { bilder, fehler } = await holeAnhaenge([datei("a.png", "image/png"), datei("b.webp", "image/webp")], 4);
    expect(fehler).toBeNull();
    expect(bilder.map((b) => b.name)).toEqual(["a.png", "b.webp"]);
    expect(bilder[0].dataUrl.startsWith("data:image/png;base64,")).toBe(true);
    expect(new Set(bilder.map((b) => b.schluessel)).size).toBe(2);
    expect(feedbackBildPruefen).toHaveBeenCalledTimes(2);
    expect(feedbackBildPruefen).toHaveBeenCalledWith("QUJD");
  });

  it("reads a dragged file through the shell and names it without its folder", async () => {
    const { bilder } = await holeAnhaenge(["C:\\Bilder\\vorbild.png"], 4);
    expect(feedbackBildLesen).toHaveBeenCalledWith("C:\\Bilder\\vorbild.png");
    expect(bilder[0].name).toBe("vorbild.png");
  });

  it("refuses other kinds before any canvas could turn them into a PNG, and goes on", async () => {
    const { bilder, fehler } = await holeAnhaenge([datei("x.gif", "image/gif"), datei("gut.png", "image/png")], 4);
    expect(fehler).toBe("x.gif: nur PNG, JPG oder WebP.");
    expect(bilder.map((b) => b.name)).toEqual(["gut.png"]);
    expect(ladeBild).toHaveBeenCalledTimes(1);
  });

  it("shows the reason of the core, a plain string from Tauri", async () => {
    vi.mocked(feedbackBildPruefen).mockRejectedValue("Bild ist beschädigt");
    const { bilder, fehler } = await holeAnhaenge([datei("kaputt.jpg", "image/jpeg")], 4);
    expect(bilder).toEqual([]);
    expect(fehler).toBe("kaputt.jpg: Bild ist beschädigt.");
  });

  it("refuses a huge file without reading it", async () => {
    const riesig = datei("riesig.png", "image/png");
    Object.defineProperty(riesig, "size", { value: 33 * 1024 * 1024 });
    const { fehler } = await holeAnhaenge([riesig], 4);
    expect(fehler).toBe("riesig.png: zu groß (höchstens 32 MB).");
    expect(ladeBild).not.toHaveBeenCalled();
  });

  it("stops at the free places and says why", async () => {
    const drei = ["a.png", "b.png", "c.png"].map((n) => datei(n, "image/png"));
    const { bilder, fehler } = await holeAnhaenge(drei, 2);
    expect(bilder).toHaveLength(2);
    expect(fehler).toBe(`Höchstens ${ANHAENGE_MAX} Bilder.`);
    const voll = await holeAnhaenge(drei, 0);
    expect(voll.bilder).toEqual([]);
  });
});

describe("bilderAusAblage", () => {
  const ablage = (text: string, dateien: File[]) =>
    ({
      getData: () => text,
      items: dateien.map((d) => ({ kind: "file", getAsFile: () => d })).concat({ kind: "string", getAsFile: () => null as unknown as File }),
    }) as unknown as DataTransfer;

  it("takes the files of a pasted screenshot", () => {
    const d = datei("image.png", "image/png");
    expect(bilderAusAblage(ablage("", [d]))).toEqual([d]);
  });

  it("leaves text to the text field, even with a picture of it", () => {
    expect(bilderAusAblage(ablage("Zelle A1", [datei("image.png", "image/png")]))).toEqual([]);
    expect(bilderAusAblage(null)).toEqual([]);
  });
});

describe("bildAusZwischenablage", () => {
  const eintrag = (typen: Record<string, string>) => ({
    types: Object.keys(typen),
    getType: async (t: string) => new Blob([typen[t]], { type: t }),
  });

  it("takes the first allowed picture as a file of its kind", async () => {
    const d = await bildAusZwischenablage(async () => [eintrag({ "text/html": "<img>", "image/webp": "WEBP" })]);
    expect(d?.type).toBe("image/webp");
    expect(await d?.text()).toBe("WEBP");
  });

  it("gives null for text only, other kinds, or when reading is refused", async () => {
    expect(await bildAusZwischenablage(async () => [eintrag({ "text/plain": "Hallo", "image/gif": "GIF" })])).toBeNull();
    expect(
      await bildAusZwischenablage(async () => {
        throw new DOMException("nein", "NotAllowedError");
      }),
    ).toBeNull();
  });
});

describe("rgbaZuDataUrl und dataUrlZuDatei", () => {
  it("converts a dataUrl to a File with binary contents and mime type", () => {
    const f = dataUrlZuDatei("data:image/png;base64,QUJD", "test.png");
    expect(f.name).toBe("test.png");
    expect(f.type).toBe("image/png");
    expect(f.size).toBe(3);
  });

  it("turns RGBA into a data URL when canvas 2d context is available", () => {
    const origCreate = document.createElement.bind(document);
    document.createElement = ((tag: string, options?: ElementCreationOptions) => {
      const el = origCreate(tag, options);
      if (tag === "canvas") {
        (el as unknown as HTMLCanvasElement).getContext = (() => ({
          createImageData: () => ({ data: new Uint8ClampedArray(4) }),
          putImageData: () => {},
        })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
        (el as unknown as HTMLCanvasElement).toDataURL = () => "data:image/png;base64,QUJD";
      }
      return el;
    }) as typeof document.createElement;

    try {
      const url = rgbaZuDataUrl(new Uint8Array(4), 1, 1);
      expect(url).toBe("data:image/png;base64,QUJD");
    } finally {
      document.createElement = origCreate;
    }
  });

  it("returns null if canvas getContext is unavailable", () => {
    expect(rgbaZuDataUrl(new Uint8Array(4), 1, 1)).toBeNull();
  });
});

describe("tauriBildLesen", () => {
  const mockImage = (width = 2, height = 2) => {
    const close = vi.fn(async () => {});
    return {
      size: async () => ({ width, height }),
      rgba: vi.fn(async () => new Uint8Array(width * height * 4)),
      close,
    };
  };

  it("prefers text in Tauri clipboard and returns null", async () => {
    const img = mockImage();
    const datei = await tauriBildLesen({
      readText: async () => "Einfacher Text",
      readImage: async () => img as unknown as import("@tauri-apps/api/image").Image,
    });
    expect(datei).toBeNull();
    expect(img.close).not.toHaveBeenCalled();
  });

  it("returns null when readImage throws", async () => {
    const datei = await tauriBildLesen({
      readText: async () => "",
      readImage: async () => {
        throw new Error("Kein Bild");
      },
    });
    expect(datei).toBeNull();
  });

  it("returns null if the raw image exceeds ROH_BYTES_MAX without loading rgba", async () => {
    const riesig = {
      size: async () => ({ width: 10000, height: 10000 }),
      rgba: vi.fn(),
      close: vi.fn(async () => {}),
    };
    const datei = await tauriBildLesen({
      readText: async () => "",
      readImage: async () => riesig as unknown as import("@tauri-apps/api/image").Image,
    });
    expect(datei).toBeNull();
    expect(riesig.rgba).not.toHaveBeenCalled();
    expect(riesig.close).toHaveBeenCalled();
  });

  it("reads image from Tauri clipboard and converts to file", async () => {
    const img = mockImage(1, 1);
    const origCreate = document.createElement.bind(document);
    document.createElement = ((tag: string, options?: ElementCreationOptions) => {
      const el = origCreate(tag, options);
      if (tag === "canvas") {
        (el as unknown as HTMLCanvasElement).getContext = (() => ({
          createImageData: () => ({ data: new Uint8ClampedArray(4) }),
          putImageData: () => {},
        })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
        (el as unknown as HTMLCanvasElement).toDataURL = () => "data:image/png;base64,QUJD";
      }
      return el;
    }) as typeof document.createElement;

    try {
      const datei = await tauriBildLesen({
        readText: async () => "",
        readImage: async () => img as unknown as import("@tauri-apps/api/image").Image,
      });
      expect(datei).not.toBeNull();
      expect(datei?.name).toBe("zwischenablage.png");
      expect(datei?.type).toBe("image/png");
      expect(img.close).toHaveBeenCalled();
    } finally {
      document.createElement = origCreate;
    }
  });
});
