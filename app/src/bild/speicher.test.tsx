// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  begrenzeBildMasse,
  freigebenCanvas,
  MAX_BILD_KANTE,
  useObjectUrl,
} from "./speicher";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("freigebenCanvas", () => {
  it("resets width and height to 0 and ignores nullish inputs", () => {
    const canvas = document.createElement("canvas");
    canvas.width = 1200;
    canvas.height = 800;
    freigebenCanvas(canvas);
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
    expect(() => freigebenCanvas(null)).not.toThrow();
    expect(() => freigebenCanvas(undefined)).not.toThrow();
  });
});

describe("begrenzeBildMasse", () => {
  it("keeps valid dimensions within limits without enlarging", () => {
    expect(begrenzeBildMasse(800, 600)).toEqual({ breite: 800, hoehe: 600 });
    expect(begrenzeBildMasse(MAX_BILD_KANTE, 1000)).toEqual({ breite: MAX_BILD_KANTE, hoehe: 1000 });
  });

  it("caps oversized dimensions proportionally by max edge and max pixel count", () => {
    expect(begrenzeBildMasse(8192, 4096)).toEqual({ breite: 4096, hoehe: 2048 });
    expect(begrenzeBildMasse(2000, 2000, { maxKante: 4000, maxPixel: 1_000_000 })).toEqual({
      breite: 1000,
      hoehe: 1000,
    });
  });

  it("rejects non-positive or non-finite inputs", () => {
    expect(begrenzeBildMasse(0, 100)).toBeNull();
    expect(begrenzeBildMasse(100, -5)).toBeNull();
    expect(begrenzeBildMasse(Number.NaN, 100)).toBeNull();
    expect(begrenzeBildMasse(Number.POSITIVE_INFINITY, 100)).toBeNull();
  });
});

describe("useObjectUrl", () => {
  let host: HTMLDivElement;
  let root: Root;
  let createSpy: ReturnType<typeof vi.spyOn>;
  let revokeSpy: ReturnType<typeof vi.spyOn>;
  let zaehler = 0;

  beforeEach(() => {
    zaehler = 0;
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    createSpy = vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:test-${++zaehler}`);
    revokeSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    createSpy.mockRestore();
    revokeSpy.mockRestore();
  });

  function Probe({
    schluessel,
    lader,
  }: {
    schluessel: string | null;
    lader: (k: string) => Promise<Blob | null>;
  }) {
    const { url, fehler } = useObjectUrl(schluessel, lader);
    return (
      <div
        data-url={url ?? ""}
        data-fehler={fehler ? String(fehler) : ""}
      />
    );
  }

  async function flush() {
    await act(async () => {
      for (let i = 0; i < 4; i++) await Promise.resolve();
    });
  }

  it("revokes the previous ObjectURL on source change, error, and unmount", async () => {
    const lader = vi.fn(async (k: string) => {
      if (k === "kaputt") throw new Error("Ladefehler");
      return new Blob([k], { type: "image/png" });
    });

    await act(async () => root.render(<Probe schluessel="eins" lader={lader} />));
    await flush();
    expect(host.firstElementChild?.getAttribute("data-url")).toBe("blob:test-1");
    expect(revokeSpy).not.toHaveBeenCalled();

    // Source switch revokes the first URL and creates the second.
    await act(async () => root.render(<Probe schluessel="zwei" lader={lader} />));
    await flush();
    expect(revokeSpy).toHaveBeenCalledWith("blob:test-1");
    expect(host.firstElementChild?.getAttribute("data-url")).toBe("blob:test-2");

    // Switching to an errored source revokes the second URL and exposes the error.
    await act(async () => root.render(<Probe schluessel="kaputt" lader={lader} />));
    await flush();
    expect(revokeSpy).toHaveBeenCalledWith("blob:test-2");
    expect(host.firstElementChild?.getAttribute("data-url")).toBe("");
    expect(host.firstElementChild?.getAttribute("data-fehler")).toContain("Ladefehler");

    // Load a third source and unmount -> third URL is revoked.
    await act(async () => root.render(<Probe schluessel="drei" lader={lader} />));
    await flush();
    expect(host.firstElementChild?.getAttribute("data-url")).toBe("blob:test-3");

    act(() => root.unmount());
    expect(revokeSpy).toHaveBeenCalledWith("blob:test-3");
    expect(revokeSpy).toHaveBeenCalledTimes(3);
  });

  it("does not leak an ObjectURL when an async load resolves after unmount (race case)", async () => {
    let loese!: (b: Blob) => void;
    const lader = vi.fn(() => new Promise<Blob>((resolve) => {
      loese = resolve;
    }));

    await act(async () => root.render(<Probe schluessel="langsam" lader={lader} />));
    expect(createSpy).not.toHaveBeenCalled();

    // Unmount while the async load is still in flight.
    act(() => root.unmount());

    // Async load settles after unmount: must never create a leaked ObjectURL.
    loese(new Blob(["spaet"], { type: "image/png" }));
    await flush();
    expect(createSpy).not.toHaveBeenCalled();
    expect(revokeSpy).not.toHaveBeenCalled();
  });

  it("ignores a stale async load that resolves after switching to a newer source", async () => {
    const offen = new Map<string, (b: Blob) => void>();
    const lader = vi.fn((k: string) => new Promise<Blob>((resolve) => {
      offen.set(k, resolve);
    }));

    await act(async () => root.render(<Probe schluessel="alt" lader={lader} />));
    await act(async () => root.render(<Probe schluessel="neu" lader={lader} />));

    // Newer load finishes first, then the older one settles late.
    offen.get("neu")!(new Blob(["neu"], { type: "image/png" }));
    await flush();
    expect(host.firstElementChild?.getAttribute("data-url")).toBe("blob:test-1");

    offen.get("alt")!(new Blob(["alt"], { type: "image/png" }));
    await flush();
    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(host.firstElementChild?.getAttribute("data-url")).toBe("blob:test-1");
  });
});
