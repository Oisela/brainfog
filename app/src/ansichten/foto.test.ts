// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { fotoAlsBase64 } from "./foto";

describe("fotoAlsBase64", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("caps oversized images, closes the ImageBitmap, and releases the temporary canvas", async () => {
    const close = vi.fn();
    vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 3136, height: 1568, close })));

    const erzeugte: HTMLCanvasElement[] = [];
    const origCreate = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation(((tag: string, opt?: ElementCreationOptions) => {
      const el = origCreate(tag, opt);
      if (tag === "canvas") {
        const c = el as HTMLCanvasElement;
        erzeugte.push(c);
        c.getContext = (() => ({ drawImage: vi.fn() })) as unknown as typeof c.getContext;
        c.toDataURL = () => {
          expect(c.width).toBe(1568);
          expect(c.height).toBe(784);
          return "data:image/jpeg;base64,Rk9UTw==";
        };
      }
      return el;
    }) as typeof document.createElement);

    const b64 = await fotoAlsBase64(new Blob(["img"], { type: "image/jpeg" }));
    expect(b64).toBe("Rk9UTw==");
    expect(close).toHaveBeenCalledTimes(1);
    expect(erzeugte).toHaveLength(1);
    expect(erzeugte[0].width).toBe(0);
    expect(erzeugte[0].height).toBe(0);
  });

  it("still closes the ImageBitmap and releases the canvas when toDataURL throws", async () => {
    const close = vi.fn();
    vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 800, height: 600, close })));

    const erzeugte: HTMLCanvasElement[] = [];
    const origCreate = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation(((tag: string, opt?: ElementCreationOptions) => {
      const el = origCreate(tag, opt);
      if (tag === "canvas") {
        const c = el as HTMLCanvasElement;
        erzeugte.push(c);
        c.getContext = (() => ({ drawImage: vi.fn() })) as unknown as typeof c.getContext;
        c.toDataURL = () => {
          throw new Error("canvas failed");
        };
      }
      return el;
    }) as typeof document.createElement);

    await expect(fotoAlsBase64(new Blob(["img"], { type: "image/jpeg" }))).rejects.toThrow("canvas failed");
    expect(close).toHaveBeenCalledTimes(1);
    expect(erzeugte).toHaveLength(1);
    expect(erzeugte[0].width).toBe(0);
    expect(erzeugte[0].height).toBe(0);
  });
});
