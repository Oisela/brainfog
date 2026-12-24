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

describe("PdfOrdner Fortschritt, Neu-Scan & Ordner-Filter (#2811)", () => {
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

  function mockStand(initial: ReturnType<typeof textAbgleich.stand>) {
    let aktuell = initial;
    const hoerer = new Set<() => void>();
    vi.spyOn(textAbgleich, "stand").mockImplementation(() => aktuell);
    vi.spyOn(textAbgleich, "abonniere").mockImplementation((h) => {
      hoerer.add(h);
      return () => hoerer.delete(h);
    });
    return {
      setze(neu: ReturnType<typeof textAbgleich.stand>) {
        aktuell = neu;
        hoerer.forEach((h) => h());
      },
    };
  }

  function setInputValue(input: HTMLInputElement, value: string) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }

  it("shows progressbar with fertig / gesamt and percent while running, and stops on click", async () => {
    listeMock.mockResolvedValue(["/uni/optik"]);
    const s = mockStand({ laeuft: true, fertig: 3, gesamt: 12, fehler: null });
    const stoppe = vi.spyOn(textAbgleich, "stoppe").mockImplementation(() => {});

    await act(async () => root.render(<PdfOrdner />));

    const bar = el.querySelector<HTMLElement>('[role="progressbar"]');
    expect(bar).not.toBeNull();
    expect(bar?.getAttribute("aria-valuemin")).toBe("0");
    expect(bar?.getAttribute("aria-valuemax")).toBe("12");
    expect(bar?.getAttribute("aria-valuenow")).toBe("3");
    expect(el.textContent).toContain("3 / 12");
    expect(el.textContent).toContain("25 %");

    const stopBtn = [...el.querySelectorAll("button")].find((b) => b.textContent === "Anhalten");
    expect(stopBtn).toBeDefined();
    await act(async () => stopBtn!.click());
    expect(stoppe).toHaveBeenCalledTimes(1);

    await act(async () => s.setze({ laeuft: true, fertig: 6, gesamt: 12, fehler: null }));
    expect(el.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("6");
    expect(el.textContent).toContain("6 / 12");
    expect(el.textContent).toContain("50 %");
  });

  it("shows searching status without progressbar when running with gesamt === 0", async () => {
    listeMock.mockResolvedValue([]);
    mockStand({ laeuft: true, fertig: 0, gesamt: 0, fehler: null });

    await act(async () => root.render(<PdfOrdner />));

    expect(el.textContent).toContain("Sucht neue PDFs …");
    expect(el.querySelector('[role="progressbar"]')).toBeNull();
  });

  it("keeps progressbar visible when paused and starts again via 'Neu einlesen'", async () => {
    listeMock.mockResolvedValue(["/uni/optik"]);
    mockStand({ laeuft: false, fertig: 2, gesamt: 5, fehler: null });
    const starte = vi.spyOn(textAbgleich, "starte").mockResolvedValue();

    await act(async () => root.render(<PdfOrdner />));

    const bar = el.querySelector('[role="progressbar"]');
    expect(bar).not.toBeNull();
    expect(bar?.getAttribute("aria-valuenow")).toBe("2");
    expect(bar?.getAttribute("aria-valuemax")).toBe("5");
    expect(el.textContent).toContain("2 / 5");
    expect(el.textContent).toContain("40 %");

    const btn = [...el.querySelectorAll("button")].find((b) => b.textContent === "Neu einlesen");
    expect(btn).toBeDefined();
    await act(async () => btn!.click());
    expect(starte).toHaveBeenCalledTimes(1);
  });

  it("shows 'Jetzt prüfen' when all PDFs are read and 'Neu einlesen' on error", async () => {
    listeMock.mockResolvedValue([]);
    const s = mockStand({ laeuft: false, fertig: 4, gesamt: 4, fehler: null });
    const starte = vi.spyOn(textAbgleich, "starte").mockResolvedValue();

    await act(async () => root.render(<PdfOrdner />));

    expect(el.querySelector('[role="progressbar"]')).toBeNull();
    const pruefenBtn = [...el.querySelectorAll("button")].find((b) => b.textContent === "Jetzt prüfen");
    expect(pruefenBtn).toBeDefined();
    await act(async () => pruefenBtn!.click());
    expect(starte).toHaveBeenCalledTimes(1);

    await act(async () => s.setze({ laeuft: false, fertig: 1, gesamt: 4, fehler: "Lesefehler" }));
    expect(el.textContent).toContain("Lesefehler");
    expect(el.querySelector('[role="progressbar"]')).not.toBeNull();
    const neuBtn = [...el.querySelectorAll("button")].find((b) => b.textContent === "Neu einlesen");
    expect(neuBtn).toBeDefined();
  });

  it("does not render the search input when fewer than 4 folders exist", async () => {
    listeMock.mockResolvedValue(["/uni/a", "/uni/b", "/uni/c"]);
    mockStand({ laeuft: false, fertig: 0, gesamt: 0, fehler: null });

    await act(async () => root.render(<PdfOrdner />));

    expect(el.querySelector('input[type="search"]')).toBeNull();
    expect(el.querySelectorAll(".pdf-ordner-liste li")).toHaveLength(3);
  });

  it("filters case-insensitively when >= 4 folders exist, clears via × and Esc, and shows empty state", async () => {
    listeMock.mockResolvedValue([
      "/uni/Optik",
      "/uni/Mechanik",
      "/uni/Elektrodynamik",
      "/uni/Quantenmechanik",
    ]);
    mockStand({ laeuft: false, fertig: 0, gesamt: 0, fehler: null });

    await act(async () => root.render(<PdfOrdner />));

    const suche = el.querySelector<HTMLInputElement>('input[type="search"]')!;
    expect(suche).not.toBeNull();

    // Filter case-insensitively
    await act(async () => setInputValue(suche, "mechanik"));
    const treffer = [...el.querySelectorAll(".pdf-ordner-liste li .pfad")].map((n) => n.textContent);
    expect(treffer).toEqual(["/uni/Mechanik", "/uni/Quantenmechanik"]);
    expect(el.textContent).toContain("2 von 4");

    // Clear with × button restores focus
    const clearBtn = el.querySelector<HTMLButtonElement>('button[aria-label="Filter leeren"]')!;
    expect(clearBtn).not.toBeNull();
    expect(clearBtn.getAttribute("title")).toBe("Filter leeren");
    await act(async () => clearBtn.click());
    expect(suche.value).toBe("");
    expect(document.activeElement).toBe(suche);
    expect(el.querySelectorAll(".pdf-ordner-liste li")).toHaveLength(4);

    // Clear with Esc stops propagation when query is non-empty
    await act(async () => setInputValue(suche, "optik"));
    expect(el.querySelectorAll(".pdf-ordner-liste li")).toHaveLength(1);
    const parentEsc = vi.fn();
    document.body.addEventListener("keydown", parentEsc);
    await act(async () => {
      suche.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(suche.value).toBe("");
    expect(parentEsc).not.toHaveBeenCalled();

    // Esc with empty query propagates normally
    await act(async () => {
      suche.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(parentEsc).toHaveBeenCalledTimes(1);
    document.body.removeEventListener("keydown", parentEsc);

    // Empty state + reset button
    await act(async () => setInputValue(suche, "biologie"));
    expect(el.querySelector(".pdf-ordner-liste")).toBeNull();
    expect(el.textContent).toContain("biologie");
    const resetBtn = [...el.querySelectorAll("button")].find((b) => b.textContent === "Filter leeren")!;
    expect(resetBtn).toBeDefined();
    await act(async () => resetBtn.click());
    expect(suche.value).toBe("");
    expect(document.activeElement).toBe(suche);
    expect(el.querySelectorAll(".pdf-ordner-liste li")).toHaveLength(4);
  });

  it("keeps Escape from native window listeners only while clearing, and ignores it during an IME composition", async () => {
    listeMock.mockResolvedValue(["/uni/Optik", "/uni/Mechanik", "/uni/Elektrodynamik", "/uni/Quantenmechanik"]);
    mockStand({ laeuft: false, fertig: 0, gesamt: 0, fehler: null });
    await act(async () => root.render(<PdfOrdner />));
    const suche = el.querySelector<HTMLInputElement>('input[type="search"]')!;
    const druecke = async (ime: KeyboardEventInit = {}) => {
      const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...ime });
      await act(async () => {
        suche.dispatchEvent(esc);
      });
      return esc;
    };

    await act(async () => setInputValue(suche, "optik"));
    const fensterEsc = vi.fn();
    window.addEventListener("keydown", fensterEsc);
    try {
      for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
        expect((await druecke(ime)).defaultPrevented).toBe(false);
        expect(suche.value).toBe("optik");
      }
      expect(fensterEsc).not.toHaveBeenCalled();
      // Other keys of the composition still travel on.
      await druecke({ key: "Enter", isComposing: true });
      expect(fensterEsc).toHaveBeenCalledTimes(1);
      fensterEsc.mockClear();

      expect((await druecke()).defaultPrevented).toBe(true);
      expect(suche.value).toBe("");
      expect(fensterEsc).not.toHaveBeenCalled();

      expect((await druecke()).defaultPrevented).toBe(false);
      expect(fensterEsc).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("keydown", fensterEsc);
    }
  });

  it("finds umlauts and ß however they are typed", async () => {
    // The third path has a decomposed "ä", as macOS writes it.
    const ordner = ["/uni/Übungen", "/uni/Größen", "/uni/Wa\u0308rme", "/uni/Aktuelles"];
    listeMock.mockResolvedValue(ordner);
    mockStand({ laeuft: false, fertig: 0, gesamt: 0, fehler: null });

    await act(async () => root.render(<PdfOrdner />));
    const suche = el.querySelector<HTMLInputElement>('input[type="search"]')!;
    const treffer = async (text: string) => {
      await act(async () => setInputValue(suche, text));
      return [...el.querySelectorAll(".pdf-ordner-liste li .pfad")].map((n) => n.textContent);
    };

    for (const text of ["Übung", "ubung", "uebung"]) expect(await treffer(text), text).toEqual([ordner[0]]);
    for (const text of ["größe", "grosse", "groesse"]) expect(await treffer(text), text).toEqual([ordner[1]]);
    for (const text of ["wärme", "warme", "waerme"]) expect(await treffer(text), text).toEqual([ordner[2]]);
    expect(await treffer("aktuell")).toEqual([ordner[3]]);
    expect(await treffer("   ")).toEqual(ordner);
  });

  it("stops filtering if removing a folder brings the list below 4", async () => {
    listeMock
      .mockResolvedValueOnce(["/uni/a", "/uni/b", "/uni/c", "/uni/d"])
      .mockResolvedValueOnce(["/uni/b", "/uni/c", "/uni/d"]);
    entfernenMock.mockResolvedValue();
    mockStand({ laeuft: false, fertig: 0, gesamt: 0, fehler: null });
    vi.spyOn(textAbgleich, "starte").mockResolvedValue();

    await act(async () => root.render(<PdfOrdner />));

    const suche = el.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => setInputValue(suche, "/uni/a"));
    expect(el.querySelectorAll(".pdf-ordner-liste li")).toHaveLength(1);

    const removeBtn = el.querySelector<HTMLButtonElement>(".pdf-ordner-liste button")!;
    await act(async () => removeBtn.click());

    expect(el.querySelector('input[type="search"]')).toBeNull();
    expect(el.querySelectorAll(".pdf-ordner-liste li")).toHaveLength(3);
  });
});
