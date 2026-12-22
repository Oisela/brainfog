// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PdfOrdner } from "./PdfOrdner";
import { textAbgleich } from "./abgleich";

const { listeMock, entfernenMock } = vi.hoisted(() => ({
  listeMock: vi.fn<() => Promise<string[]>>(),
  entfernenMock: vi.fn<(pfad: string) => Promise<void>>(),
}));

vi.mock("../api", () => ({
  pdfOrdnerListe: listeMock,
  pdfOrdnerEntfernen: entfernenMock,
  pdfLesen: vi.fn(),
  pdfTextAblegen: vi.fn(),
  pdfTextOffen: vi.fn(),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("PdfOrdner (#2676)", () => {
  let el: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
    listeMock.mockReset();
    entfernenMock.mockReset();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    el.remove();
    vi.restoreAllMocks();
  });

  it("discards a slow earlier pdfOrdnerListe() response when a newer reload finishes first", async () => {
    let loeseAlt!: (l: string[]) => void;
    let loeseNeu!: (l: string[]) => void;
    let aufrufe = 0;
    listeMock.mockImplementation(() => {
      aufrufe++;
      if (aufrufe === 1) return Promise.resolve(["/uni/alt", "/uni/neu"]);
      if (aufrufe === 2) return new Promise<string[]>((r) => (loeseAlt = r));
      return new Promise<string[]>((r) => (loeseNeu = r));
    });
    entfernenMock.mockResolvedValue();
    const starte = vi.spyOn(textAbgleich, "starte").mockResolvedValue();

    await act(async () => root.render(<PdfOrdner />));
    expect(el.textContent).toContain("/uni/alt");
    expect(el.textContent).toContain("/uni/neu");

    const buttons = [...el.querySelectorAll<HTMLButtonElement>(".pdf-ordner-liste button")];
    // Start two overlapping removals so the first reload stays slower than the second.
    await act(async () => {
      buttons[0].click();
      buttons[1].click();
    });

    // Newer reload resolves first with empty list; older reload resolves afterwards with stale item.
    await act(async () => {
      loeseNeu([]);
    });
    expect(el.querySelectorAll(".pdf-ordner-liste li")).toHaveLength(0);

    await act(async () => {
      loeseAlt(["/uni/neu"]);
    });
    expect(el.querySelectorAll(".pdf-ordner-liste li")).toHaveLength(0);
    expect(starte).toHaveBeenCalled();
  });

  it("ignores in-flight list and removal completions after unmount", async () => {
    let loeseEntfernen!: () => void;
    listeMock.mockResolvedValue(["/uni/skripte"]);
    entfernenMock.mockImplementation(() => new Promise<void>((r) => (loeseEntfernen = r)));
    const starte = vi.spyOn(textAbgleich, "starte").mockResolvedValue();

    await act(async () => root.render(<PdfOrdner />));
    const knopf = el.querySelector<HTMLButtonElement>(".pdf-ordner-liste button")!;
    await act(async () => {
      knopf.click();
    });

    await act(async () => root.unmount());
    await act(async () => {
      loeseEntfernen();
    });

    expect(listeMock).toHaveBeenCalledTimes(1);
    expect(starte).not.toHaveBeenCalled();
  });
});
