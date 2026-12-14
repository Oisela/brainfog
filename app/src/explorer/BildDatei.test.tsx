// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Datei } from "../../../typen/Datei";
import { BildDatei, istBildEndung, istVisionBildEndung } from "./BildDatei";

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).buffer;
const GIF_BYTES = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]).buffer;
const SVG_BYTES = new TextEncoder().encode('<svg width="40" height="20"><rect width="40" height="20"/></svg>').buffer;

let root: Root | null = null;
let wurzel: HTMLElement | null = null;

afterEach(() => {
  if (root) {
    act(() => root?.unmount());
    root = null;
  }
  wurzel?.remove();
  wurzel = null;
});

function datei(pfad: string): Datei {
  return { kennung: "01TEST", pfad, art: null, cortex: "04-Optik", herkunft: null, da: true };
}

function mount(node: React.ReactElement) {
  wurzel = document.createElement("div");
  document.body.append(wurzel);
  root = createRoot(wurzel);
  act(() => root?.render(node));
  return wurzel;
}

async function warte() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("BildDatei", () => {
  it("erkennt alle unterstützten Bild-Endungen", () => {
    for (const ext of ["png", "jpg", "jpeg", "webp", "gif", "svg"]) {
      expect(istBildEndung(ext)).toBe(true);
    }
    expect(istBildEndung("pdf")).toBe(false);
    expect(istBildEndung("md")).toBe(false);
    expect(istVisionBildEndung("png")).toBe(true);
    expect(istVisionBildEndung("webp")).toBe(true);
    expect(istVisionBildEndung("svg")).toBe(false);
    expect(istVisionBildEndung("gif")).toBe(false);
  });

  it("lädt PNG-Bytes, zeigt das Bild, bietet Zoom und rendert Kopf-Aktionen", async () => {
    const lesen = vi.fn().mockResolvedValue(PNG_BYTES);
    const onLektion = vi.fn();
    const el = mount(
      <BildDatei
        api={{ lesen }}
        vault="v1"
        datei={datei("04-Optik/Uebungen/Bildschirmfoto.png")}
        kopf={
          <button type="button" onClick={onLektion}>
            Lektion
          </button>
        }
      />,
    );
    await warte();

    const img = el.querySelector("img");
    expect(img).not.toBeNull();
    expect(img?.getAttribute("alt")).toBe("Bildschirmfoto.png");
    expect(img?.getAttribute("src")).toMatch(/^data:image\/png;base64,/);
    expect(lesen).toHaveBeenCalledWith("v1", "01TEST");

    const plus = el.querySelector<HTMLButtonElement>('button[aria-label="Vergrößern"]');
    const reset = el.querySelector<HTMLButtonElement>('button[aria-label="Größe zurücksetzen"]');
    expect(reset?.textContent).toBe("Einpassen");
    act(() => plus?.click());
    expect(reset?.textContent).toBe("125%");
    expect(img?.className).toContain("explorer-bild-gezoomt");
    act(() => reset?.click());
    expect(reset?.textContent).toBe("Einpassen");

    const lektion = Array.from(el.querySelectorAll("button")).find((b) => b.textContent === "Lektion");
    act(() => lektion?.click());
    expect(onLektion).toHaveBeenCalledOnce();
  });

  it("unterstützt GIF und SVG sicher als data-URL", async () => {
    const el = mount(<BildDatei api={{ lesen: vi.fn().mockResolvedValue(GIF_BYTES) }} vault="v1" datei={datei("a/anim.gif")} />);
    await warte();
    expect(el.querySelector("img")?.getAttribute("src")).toMatch(/^data:image\/gif;base64,/);
    act(() => root?.unmount());
    root = null;
    wurzel?.remove();

    const el2 = mount(<BildDatei api={{ lesen: vi.fn().mockResolvedValue(SVG_BYTES) }} vault="v1" datei={datei("a/skizze.svg")} />);
    await warte();
    const src = el2.querySelector("img")?.getAttribute("src") ?? "";
    expect(src).toMatch(/^data:image\/svg\+xml;charset=utf-8,/);
    expect(decodeURIComponent(src)).toContain('viewBox="0 0 40 20"');
  });

  it("meldet Ladefehler als Alert", async () => {
    const lesen = vi.fn().mockRejectedValue(new Error("Datei fehlt"));
    const el = mount(<BildDatei api={{ lesen }} vault="v1" datei={datei("a/kaputt.png")} />);
    await warte();
    expect(el.querySelector('[role="alert"]')?.textContent).toContain("Datei fehlt");
  });
});
