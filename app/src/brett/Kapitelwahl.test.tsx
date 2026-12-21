// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import * as pdfLadenMod from "../ansichten/pdf-laden";
import { bereicheAus, Kapitelwahl, Vorschau, type KapitelWahl } from "./Kapitelwahl";
import type { LektionGliederung } from "../../../typen/LektionGliederung";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const G: LektionGliederung = {
  quelle: "T3/Skript.pdf",
  herkunft: "lesezeichen",
  seiten: 6,
  kapitel: [
    { titel: "Kapitel 1", ebene: 1, von: 1, bis: 3 },
    { titel: "1.1 Ladung", ebene: 2, von: 2, bis: 3 },
    { titel: "Kapitel 2", ebene: 1, von: 4, bis: 5 },
    { titel: "Kapitel 3", ebene: 1, von: 6, bis: 6 },
  ],
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it("a ticked chapter covers its sections, typed pages come after", () => {
  const k = G.kapitel;
  expect(bereicheAus(k, new Set(), "", "", 6)).toEqual([]);
  expect(bereicheAus(k, new Set([0, 1, 2]), "", "", 6)).toEqual([
    { von: 1, bis: 3 },
    { von: 4, bis: 5 },
  ]);
  expect(bereicheAus(k, new Set([1]), "6", "", 6)).toEqual([
    { von: 2, bis: 3 },
    { von: 6, bis: 6 },
  ]);
  // Beyond the PDF or half typed: nothing yet.
  expect(bereicheAus([], new Set(), "5", "9", 6)).toEqual([]);
  expect(bereicheAus([], new Set(), "", "4", 6)).toEqual([]);
  expect(bereicheAus([], new Set(), "5", "2", 6)).toEqual([{ von: 2, bis: 5 }]);
});

it("ticking chapters shows what the window holds and reports the ranges", async () => {
  let wahl: KapitelWahl | undefined;
  const zeige = async () =>
    act(async () =>
      root.render(
        <Kapitelwahl datei="D" wahl={wahl} onWahl={(w) => (wahl = w)} laden={async () => G} />,
      ),
    );
  await zeige();
  const boxen = () => [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
  // Top-level chapters start collapsed; clicking the arrow reveals subchapters.
  expect(boxen().map((b) => b.parentElement!.textContent)).toEqual([
    "Kapitel 1S. 1–3",
    "Kapitel 2S. 4–5",
    "Kapitel 3S. 6",
  ]);
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="Kapitel 1 aufklappen"]')!.click());
  expect(boxen().map((b) => b.parentElement!.textContent)).toEqual([
    "Kapitel 1S. 1–3",
    "1.1 LadungS. 2–3",
    "Kapitel 2S. 4–5",
    "Kapitel 3S. 6",
  ]);
  act(() => boxen()[0].click());
  expect(wahl!.bereiche).toEqual([{ von: 1, bis: 3 }]);
  await zeige();
  // The section inside is shown ticked and can be unticked individually (#2015).
  expect(boxen()[1].checked).toBe(true);
  expect(boxen()[1].disabled).toBe(false);
  act(() => boxen()[3].click());
  expect(wahl!.bereiche).toEqual([
    { von: 1, bis: 3 },
    { von: 6, bis: 6 },
  ]);
  // Mounted anew with the same choice (Weiter, Zurück): top-level chapters show ticked again.
  act(() => root.unmount());
  root = createRoot(host);
  await zeige();
  expect(boxen().map((b) => b.checked)).toEqual([true, false, true]);
});

it("LV2015: unticking subchapters after parent pick keeps remaining ones and sets parent indeterminate", async () => {
  const tief: LektionGliederung = {
    quelle: "Optik.pdf",
    herkunft: "lesezeichen",
    seiten: 50,
    kapitel: [
      { titel: "4.4 Huygens Principle", ebene: 1, von: 10, bis: 27 },
      { titel: "4.4.1 Grundlagen", ebene: 2, von: 10, bis: 12 },
      { titel: "4.4.2 Elementarwellen", ebene: 2, von: 13, bis: 15 },
      { titel: "4.4.3 Brechung", ebene: 2, von: 16, bis: 18 },
      { titel: "4.4.4 Beugung", ebene: 2, von: 19, bis: 21 },
      { titel: "4.4.5 Interferenz", ebene: 2, von: 22, bis: 24 },
      { titel: "4.4.6 Zusammenfassung", ebene: 2, von: 25, bis: 27 },
    ],
  };
  let wahl: KapitelWahl | undefined;
  const zeige = async () =>
    act(async () =>
      root.render(
        <Kapitelwahl datei="D" wahl={wahl} onWahl={(w) => (wahl = w)} laden={async () => tief} />,
      ),
    );
  await zeige();
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="4.4 Huygens Principle aufklappen"]')!.click());
  const boxen = () => [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];

  // Tick parent -> parent and all 6 subchapters are checked, none disabled.
  act(() => boxen()[0].click());
  await zeige();
  expect(boxen().map((b) => b.checked)).toEqual([true, true, true, true, true, true, true]);
  expect(boxen().every((b) => !b.disabled)).toBe(true);
  expect(boxen()[0].indeterminate).toBe(false);
  expect(wahl!.bereiche).toEqual([{ von: 10, bis: 27 }]);

  // Untick 4.4.2, 4.4.3, 4.4.6 -> keep only 4.4.1, 4.4.4, 4.4.5; parent becomes indeterminate.
  act(() => boxen()[2].click());
  await zeige();
  act(() => boxen()[3].click());
  await zeige();
  act(() => boxen()[6].click());
  await zeige();
  expect(boxen().map((b) => b.checked)).toEqual([false, true, false, false, true, true, false]);
  expect(boxen()[0].indeterminate).toBe(true);
  expect(wahl!.titel).toEqual(["4.4.1 Grundlagen", "4.4.4 Beugung", "4.4.5 Interferenz"]);
  expect(wahl!.bereiche).toEqual([
    { von: 10, bis: 12 },
    { von: 19, bis: 21 },
    { von: 22, bis: 24 },
  ]);

  // Clicking the indeterminate parent selects all subchapters again cleanly.
  act(() => boxen()[0].click());
  await zeige();
  expect(boxen().map((b) => b.checked)).toEqual([true, true, true, true, true, true, true]);
  expect(boxen()[0].indeterminate).toBe(false);
  expect(wahl!.titel).toEqual(["4.4 Huygens Principle"]);
  expect(wahl!.bereiche).toEqual([{ von: 10, bis: 27 }]);

  // Unticking all subchapters one by one leaves parent fully unticked (not indeterminate).
  for (let idx = 1; idx <= 6; idx++) {
    act(() => boxen()[idx].click());
    await zeige();
  }
  expect(boxen().map((b) => b.checked)).toEqual([false, false, false, false, false, false, false]);
  expect(boxen()[0].indeterminate).toBe(false);
  expect(wahl!.haken).toEqual([]);
  expect(wahl!.titel).toEqual([]);
  expect(wahl!.bereiche).toEqual([]);
});

it("without bookmarks only the pages", async () => {
  await act(async () =>
    root.render(
      <Kapitelwahl datei="D" onWahl={() => {}} laden={async () => ({ quelle: "a.pdf", herkunft: "keine", seiten: 3, kapitel: [] })} />,
    ),
  );
  expect(host.querySelectorAll('input[type="checkbox"]').length).toBe(0);
  expect(host.textContent).toContain("Nur diese Seiten");
  expect(host.textContent).toContain("von 3");
  expect(host.textContent).toContain("Keine Kapitel gefunden");
});

it("QE1: the preview starts on the first ticked page and flips", async () => {
  const gezeichnet: number[] = [];
  const oeffnen = vi.fn(async () => ({
    seiten: 6,
    zeichne: async (s: number) => void gezeichnet.push(s),
    stuecke: async () => [],
    schliesse: () => {},
  }));
  const wahl: KapitelWahl = { haken: [2], titel: ["Kapitel 2"], von: "", bis: "", bereiche: [{ von: 4, bis: 5 }] };
  await act(async () =>
    root.render(<Kapitelwahl datei="D" wahl={wahl} onWahl={() => {}} laden={async () => G} oeffnen={oeffnen} />),
  );
  expect(host.textContent).toContain("Seite 4 von 6");
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Seite vor"]')!.click());
  expect(host.textContent).toContain("Seite 5 von 6");
  expect(gezeichnet).toEqual([4, 5]);
  // Opened once for the PDF, not once per page.
  expect(oeffnen).toHaveBeenCalledTimes(1);
  expect(oeffnen).toHaveBeenCalledWith("T3/Skript.pdf");
});

it("UI2017: preview can be enlarged into a dialog, flips pages at larger width, and syncs back on close", async () => {
  const gezeichnet: Array<{ seite: number; breite: number }> = [];
  const oeffnen = vi.fn(async () => ({
    seiten: 6,
    zeichne: async (s: number, _c: HTMLCanvasElement, breite: number) => void gezeichnet.push({ seite: s, breite }),
    stuecke: async () => [],
    schliesse: () => {},
  }));
  const wahl: KapitelWahl = { haken: [2], titel: ["Kapitel 2"], von: "", bis: "", bereiche: [{ von: 4, bis: 5 }] };
  await act(async () =>
    root.render(<Kapitelwahl datei="D" wahl={wahl} onWahl={() => {}} laden={async () => G} oeffnen={oeffnen} />),
  );
  expect(gezeichnet).toEqual([{ seite: 4, breite: 220 }]);

  // Open enlarged preview via the zoom button.
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Vorschau vergrößern"]')!.click());
  const dialog = document.querySelector<HTMLElement>('[role="dialog"][aria-label="Vorschau Seite 4 von 6"]');
  expect(dialog).not.toBeNull();
  expect(gezeichnet[gezeichnet.length - 1].seite).toBe(4);
  expect(gezeichnet[gezeichnet.length - 1].breite).toBeGreaterThan(220);

  // Flip to the next page inside the enlarged preview.
  await act(async () => dialog!.querySelector<HTMLButtonElement>('[aria-label="Seite vor"]')!.click());
  expect(document.querySelector('[role="dialog"][aria-label="Vorschau Seite 5 von 6"]')).not.toBeNull();
  expect(gezeichnet[gezeichnet.length - 1].seite).toBe(5);
  expect(gezeichnet[gezeichnet.length - 1].breite).toBeGreaterThan(220);

  // Close the enlarged preview: small preview shows page 5 and redraws at 220.
  await act(async () => dialog!.querySelector<HTMLButtonElement>('[aria-label="Vorschau schließen"]')!.click());
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(host.textContent).toContain("Seite 5 von 6");
  expect(gezeichnet[gezeichnet.length - 1]).toEqual({ seite: 5, breite: 220 });

  // Clicking the small preview image itself also opens the enlarged preview; Escape closes it.
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Vorschau Seite 5 vergrößern"]')!.click());
  expect(document.querySelector('[role="dialog"][aria-label="Vorschau Seite 5 von 6"]')).not.toBeNull();
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  });
  expect(document.querySelector('[role="dialog"]')).toBeNull();

  // Still only opened the PDF once across all zoom toggles and page flips.
  expect(oeffnen).toHaveBeenCalledTimes(1);
});

it("QE2: without any outline a click lets the model read it, a failure shows its words", async () => {
  const leer: LektionGliederung = { quelle: "a.pdf", herkunft: "keine", seiten: 6, kapitel: [] };
  const erkennen = vi
    .fn<(d: string) => Promise<LektionGliederung>>()
    .mockRejectedValueOnce("Das Modell hat keine Gliederung erkannt.")
    .mockResolvedValueOnce({ ...G, herkunft: "modell" });
  await act(async () =>
    root.render(<Kapitelwahl datei="D" onWahl={() => {}} laden={async () => leer} erkennen={erkennen} />),
  );
  const knopf = () =>
    [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("vom Modell"))!;
  await act(async () => knopf().click());
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("keine Gliederung erkannt");
  await act(async () => knopf().click());
  expect(erkennen).toHaveBeenCalledWith("D");
  expect(host.querySelectorAll('input[type="checkbox"]').length).toBe(3);
  expect(host.textContent).toContain("vom Modell aus den ersten Seiten erkannt");
  // An outline is there: no second call to offer.
  expect([...host.querySelectorAll("button")].some((b) => b.textContent?.includes("vom Modell erkennen"))).toBe(false);
});

it("VB1: adds hierarchical chapter numbers to unnumbered bookmarks while skipping front/back matter", async () => {
  const ohneNummern: LektionGliederung = {
    quelle: "T3/Skript.pdf",
    herkunft: "lesezeichen",
    seiten: 30,
    kapitel: [
      { titel: "Vorwort", ebene: 1, von: 1, bis: 2 },
      { titel: "Elektrostatik", ebene: 1, von: 3, bis: 12 },
      { titel: "Coulomb-Gesetz", ebene: 2, von: 4, bis: 8 },
      { titel: "Gaußsches Gesetz", ebene: 2, von: 9, bis: 12 },
      { titel: "Magnetostatik", ebene: 1, von: 13, bis: 25 },
      { titel: "Literaturverzeichnis", ebene: 1, von: 26, bis: 30 },
    ],
  };
  await act(async () =>
    root.render(<Kapitelwahl datei="D" onWahl={() => {}} laden={async () => ohneNummern} />),
  );
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="1 Elektrostatik aufklappen"]')!.click());
  const eintraege = [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].map(
    (b) => b.parentElement!.textContent,
  );
  expect(eintraege).toEqual([
    "VorwortS. 1–2",
    "1 ElektrostatikS. 3–12",
    "1.1 Coulomb-GesetzS. 4–8",
    "1.2 Gaußsches GesetzS. 9–12",
    "2 MagnetostatikS. 13–25",
    "LiteraturverzeichnisS. 26–30",
  ]);
});

it("zooms inline and dialog PDF previews with -, reset, and + and resets zoom on source change (#2582)", async () => {
  const gezeichnet: Array<{ seite: number; breite: number }> = [];
  const oeffnen = vi.fn(async () => ({
    seiten: 6,
    zeichne: async (s: number, _c: HTMLCanvasElement, breite: number) => void gezeichnet.push({ seite: s, breite }),
    stuecke: async () => [],
    schliesse: () => {},
  }));

  await act(async () =>
    root.render(<Vorschau quelle="T3/Blatt 1.pdf" seiten={0} ab={1} breite={220} oeffnen={oeffnen} />),
  );
  // Real page count comes from pdf.js when seiten starts at 0 (#2577).
  expect(host.textContent).toContain("Seite 1 von 6");
  expect(host.textContent).not.toContain("von 0");
  expect(gezeichnet.at(-1)).toEqual({ seite: 1, breite: 220 });

  const rahmen = () => host.querySelector<HTMLElement>(".lektion-vorschau-rahmen")!;
  const kleiner = () => host.querySelector<HTMLButtonElement>('[aria-label="Vorschau verkleinern"]')!;
  const groesser = () => host.querySelector<HTMLButtonElement>('[aria-label="Vorschau heranzoomen"]')!;
  const reset = () => host.querySelector<HTMLButtonElement>('[aria-label="Zoom zurücksetzen auf 100 %"]')!;

  expect(reset().textContent?.trim()).toBe("100 %");
  expect(rahmen().hasAttribute("data-gezoomt")).toBe(false);

  await act(async () => groesser().click());
  expect(reset().textContent?.trim()).toBe("125 %");
  expect(rahmen().hasAttribute("data-gezoomt")).toBe(true);
  expect(gezeichnet.at(-1)).toEqual({ seite: 1, breite: 275 });

  await act(async () => reset().click());
  expect(reset().textContent?.trim()).toBe("100 %");
  expect(rahmen().hasAttribute("data-gezoomt")).toBe(false);
  expect(gezeichnet.at(-1)).toEqual({ seite: 1, breite: 220 });

  await act(async () => kleiner().click());
  await act(async () => kleiner().click());
  expect(reset().textContent?.trim()).toBe("50 %");
  expect(kleiner().disabled).toBe(true);
  expect(gezeichnet.at(-1)).toEqual({ seite: 1, breite: 110 });

  // Open enlarged preview dialog and verify independent zoom controls.
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Vorschau vergrößern"]')!.click());
  const dialog = document.querySelector<HTMLElement>(".lektion-vorschau-dialog")!;
  expect(gezeichnet.at(-1)).toEqual({ seite: 1, breite: 720 });
  const dialogGroesser = dialog.querySelector<HTMLButtonElement>('[aria-label="Vorschau heranzoomen"]')!;
  const dialogReset = dialog.querySelector<HTMLButtonElement>('[aria-label="Zoom zurücksetzen auf 100 %"]')!;
  await act(async () => dialogGroesser.click());
  expect(dialogReset.textContent?.trim()).toBe("125 %");
  expect(gezeichnet.at(-1)).toEqual({ seite: 1, breite: 900 });
  await act(async () => dialogReset.click());
  expect(dialogReset.textContent?.trim()).toBe("100 %");
  expect(gezeichnet.at(-1)).toEqual({ seite: 1, breite: 720 });
  await act(async () => dialog.querySelector<HTMLButtonElement>('[aria-label="Vorschau schließen"]')!.click());

  // Changing source resets inline zoom to 100 %.
  await act(async () =>
    root.render(<Vorschau quelle="T3/Blatt 2.pdf" seiten={3} ab={1} breite={220} oeffnen={oeffnen} />),
  );
  expect(reset().textContent?.trim()).toBe("100 %");
  expect(gezeichnet.at(-1)).toEqual({ seite: 1, breite: 220 });
});

it("uses oeffnePdfGecacht when opening preview PDFs (#2577)", async () => {
  const dok = {
    seiten: 2,
    zeichne: async () => {},
    stuecke: async () => [],
    schliesse: () => {},
  };
  const cacheSpy = vi.spyOn(pdfLadenMod, "oeffnePdfGecacht").mockResolvedValue({
    dokument: dok,
    stand: "s1",
    cacheHit: true,
  });
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "pdf_meta") return { mtimeMs: 1, groesse: 42 };
    if (cmd === "pdf_lesen") return new ArrayBuffer(42);
    return null;
  });

  try {
    await act(async () =>
      root.render(<Vorschau quelle="T3/Blatt 1.pdf" seiten={2} ab={1} breite={220} />),
    );
    expect(cacheSpy).toHaveBeenCalledWith(
      expect.objectContaining({ schluessel: "pdf:T3/Blatt 1.pdf" }),
    );
  } finally {
    cacheSpy.mockRestore();
    vi.mocked(invoke).mockReset();
  }
});
