// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Datei } from "../../../typen/Datei";
import { LektionDatei } from "./LektionDatei";
import type { ExplorerApi } from "./api";

let root: Root;
let wurzel: HTMLElement;

afterEach(() => {
  act(() => root.unmount());
  wurzel.remove();
});

const LEKTION: Datei = {
  kennung: "l-1",
  pfad: "09-TP3/Lektionen/Gaußsches Gesetz.md",
  art: "lektion",
  cortex: "09-TP3",
  herkunft: null,
  da: true,
};

const BILD: Datei = {
  kennung: "img-1",
  pfad: "anhang/gauss-kugel.svg",
  art: "sonstiges",
  cortex: null,
  herkunft: null,
  da: true,
};

function lektionApi(
  lektion: ExplorerApi["lektion"],
  lesen: ExplorerApi["lesen"] = vi.fn(async () => new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>").buffer),
): ExplorerApi {
  return { lektion, lesen } as unknown as ExplorerApi;
}

async function warte() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("LektionDatei", () => {
  it("shows title, prepared lesson Markdown, and loads vault images", async () => {
    const api = lektionApi(
      vi.fn(async () => ({
        id: "01M7FC1Z788ZHBFX87S7E5DDQB",
        titel: "Gaußsches Gesetz",
        text: "## Kugel\n\n![](anhang/gauss-kugel.svg)\n\n- bleibt gleich\n\nKernaussage hier.",
      })),
    );
    const onFehltKopf = vi.fn();
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => {
      root.render(
        <LektionDatei api={api} vault="v1" datei={LEKTION} dateien={[LEKTION, BILD]} onFehltKopf={onFehltKopf} />,
      );
    });
    await warte();

    expect(onFehltKopf).not.toHaveBeenCalled();
    expect(wurzel.querySelector("h2")?.textContent).toBe("Gaußsches Gesetz");
    expect(wurzel.textContent).toContain("bleibt gleich");
    expect(wurzel.textContent).toContain("Kernaussage hier.");
    expect(api.lesen).toHaveBeenCalledWith("v1", "img-1");
    expect(wurzel.querySelector("img")?.getAttribute("src")).toMatch(/^data:image\/svg\+xml/);
  });

  it("refuses held-back exam lessons without falling back to the raw editor", async () => {
    const api = lektionApi(
      vi.fn(async () => {
        throw new Error("Die Lektion gehört zu einer zurückgehaltenen Prüfung und wird nicht gezeigt.");
      }),
    );
    const onFehltKopf = vi.fn();
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => {
      root.render(<LektionDatei api={api} vault="v1" datei={LEKTION} onFehltKopf={onFehltKopf} />);
    });
    await warte();

    expect(onFehltKopf).not.toHaveBeenCalled();
    expect(wurzel.querySelector("[role='alert']")?.textContent).toContain("zurückgehaltenen Prüfung");
  });
});
