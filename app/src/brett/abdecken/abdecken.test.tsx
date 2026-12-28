// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import type { BrettStand } from "../../../../typen/BrettStand";
import type { BrettEreignis } from "../api";
import { BrettFlaeche } from "../BrettFlaeche";
import {
  abdeckBox,
  abdeckbareElemente,
  istAbdeckbar,
  kachelBezeichnung,
  wiederholeNochmal,
  zaehleAufgedeckt,
  zaehleBewertungen,
  type SelbstBewertung,
} from "./abdecken";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function machBrett(id: string, elemente: BrettLiegend[]): BrettStand {
  return {
    id,
    titel: "Mechanik",
    elemente,
    fremde: [],
    verbindungen: [],
    schritte: [],
    gemeldet: [],
  };
}

const UEBERSCHRIFT: BrettLiegend = {
  art: "text",
  id: "titel-1",
  wer: "tutor",
  x: 2,
  y: 2,
  text: "Impulserhaltung",
  groesse: "gross",
};

const FORMEL: BrettLiegend = {
  art: "formel",
  id: "formel-1",
  wer: "tutor",
  x: 2,
  y: 12,
  formel: "$p = m \\cdot v$",
};

const MERKSATZ: BrettLiegend = {
  art: "text",
  id: "text-1",
  wer: "tutor",
  x: 2,
  y: 24,
  text: "In einem abgeschlossenen System bleibt der Gesamtimpuls konstant.",
  groesse: "normal",
};

const KASTEN: BrettLiegend = {
  art: "kasten",
  id: "kasten-1",
  wer: "tutor",
  titel: "Grundlagen",
  x: 0,
  y: 0,
  b: 50,
  h: 40,
};

const GRUPPE: BrettLiegend = {
  art: "gruppe",
  id: "gruppe-1",
  wer: "ich",
  titel: "Kapitel 1",
  x: 0,
  y: 0,
  b: 60,
  h: 50,
};

const PFEIL: BrettLiegend = {
  art: "pfeil",
  id: "pfeil-1",
  wer: "tutor",
  von: [10, 15],
  nach: [10, 22],
};

const STRICH: BrettLiegend = {
  art: "strich",
  id: "strich-1",
  wer: "ich",
  punkte: [
    [1, 1],
    [4, 4],
  ],
};

const RECHNUNG: BrettLiegend = {
  art: "rechnung",
  id: "rechnung-1",
  wer: "tutor",
  x: 34,
  y: 12,
  titel: "Beispiel",
  zeilen: [{ links: "$p$", rechts: "$2 \\cdot 3 = 6$" }],
};

describe("abdecken logik (#2639)", () => {
  it("excludes headings (groesse: gross) and structural/decorative elements, keeps content tiles", () => {
    const alle: BrettLiegend[] = [UEBERSCHRIFT, FORMEL, MERKSATZ, KASTEN, GRUPPE, PFEIL, STRICH, RECHNUNG];
    expect(istAbdeckbar(UEBERSCHRIFT)).toBe(false);
    expect(istAbdeckbar(KASTEN)).toBe(false);
    expect(istAbdeckbar(GRUPPE)).toBe(false);
    expect(istAbdeckbar(PFEIL)).toBe(false);
    expect(istAbdeckbar(STRICH)).toBe(false);

    expect(istAbdeckbar(FORMEL)).toBe(true);
    expect(istAbdeckbar(MERKSATZ)).toBe(true);
    expect(istAbdeckbar(RECHNUNG)).toBe(true);

    expect(abdeckbareElemente(alle).map((e) => e.id)).toEqual(["formel-1", "text-1", "rechnung-1"]);
  });

  it("counts revealed tiles against current coverable elements only", () => {
    const elemente = [UEBERSCHRIFT, FORMEL, MERKSATZ, RECHNUNG];
    expect(zaehleAufgedeckt(elemente, new Set())).toEqual({ aufgedeckt: 0, gesamt: 3 });
    expect(zaehleAufgedeckt(elemente, new Set(["formel-1", "veraltet-id", "titel-1"]))).toEqual({
      aufgedeckt: 1,
      gesamt: 3,
    });
    expect(zaehleAufgedeckt(elemente, new Set(["formel-1", "text-1", "rechnung-1"]))).toEqual({
      aufgedeckt: 3,
      gesamt: 3,
    });
  });

  it("uses measured boxes when non-empty and falls back to board coordinates otherwise", () => {
    expect(abdeckBox(FORMEL, { x: 25, y: 125, b: 180, h: 64 })).toEqual({ x: 25, y: 125, b: 180, h: 64 });
    const fallback = abdeckBox(FORMEL, { x: 20, y: 120, b: 0, h: 0 });
    expect(fallback.x).toBe(20);
    expect(fallback.y).toBe(120);
    expect(fallback.b).toBeGreaterThan(0);
    expect(fallback.h).toBeGreaterThan(0);
    expect(kachelBezeichnung(FORMEL)).toBe("Formel");
    expect(kachelBezeichnung(RECHNUNG)).toBe("Rechnung");
  });

  it("counts self-assessments for current coverable elements only (#2651)", () => {
    const elemente = [UEBERSCHRIFT, FORMEL, MERKSATZ, RECHNUNG];
    const bewertungen = new Map<string, SelbstBewertung>([
      ["formel-1", "gewusst"],
      ["text-1", "nochmal"],
      ["titel-1", "gewusst"],
      ["veraltet-id", "nochmal"],
    ]);
    expect(zaehleBewertungen(elemente, bewertungen)).toEqual({ gewusst: 1, nochmal: 1 });
    expect(zaehleBewertungen(elemente, new Map())).toEqual({ gewusst: 0, nochmal: 0 });
  });

  it("re-covers only Nochmal tiles and resets their ratings while keeping Gewusst tiles open (#2651)", () => {
    const aufgedeckt = new Set(["formel-1", "text-1", "rechnung-1"]);
    const bewertungen = new Map<string, SelbstBewertung>([
      ["formel-1", "gewusst"],
      ["text-1", "nochmal"],
    ]);
    const naechste = wiederholeNochmal(aufgedeckt, bewertungen);
    expect([...naechste.aufgedeckt].sort()).toEqual(["formel-1", "rechnung-1"]);
    expect(naechste.bewertungen.get("formel-1")).toBe("gewusst");
    expect(naechste.bewertungen.has("text-1")).toBe(false);
  });
});

describe("BrettFlaeche Abdeck-Modus (#2639)", () => {
  let host: HTMLDivElement | null = null;
  let root: Root | null = null;

  function renderBrett(stand: BrettStand, aendern?: (e: BrettEreignis) => Promise<unknown>) {
    if (!host) {
      host = document.createElement("div");
      document.body.appendChild(host);
      root = createRoot(host);
    }
    act(() => {
      root!.render(<BrettFlaeche stand={stand} aendern={aendern} />);
    });
    return host;
  }

  afterEach(() => {
    if (root) {
      act(() => root!.unmount());
      root = null;
    }
    host?.remove();
    host = null;
  });

  it("covers content tiles while leaving headings visible, toggles individually by click and keyboard, and updates the counter", () => {
    const aendern = vi.fn<(e: BrettEreignis) => Promise<unknown>>().mockResolvedValue(undefined);
    const stand = machBrett("b1", [UEBERSCHRIFT, FORMEL, MERKSATZ, RECHNUNG, KASTEN]);
    const vorher = JSON.stringify(stand);
    const el = renderBrett(stand, aendern);

    const schalter = el.querySelector<HTMLButtonElement>('[data-testid="brett-abdecken-schalter"]')!;
    expect(schalter).not.toBeNull();
    expect(schalter.getAttribute("aria-pressed")).toBe("false");
    expect(schalter.title.trim().length).toBeGreaterThan(0);

    // Activate cover mode
    act(() => schalter.click());
    expect(schalter.getAttribute("aria-pressed")).toBe("true");

    const zaehler = () => el.querySelector('[data-testid="brett-abdeck-zaehler"]')?.textContent?.trim();
    expect(zaehler()).toBe("0 / 3 offen");

    // Heading and frame are excluded; all 3 content tiles get covers
    expect(el.querySelector('[data-abdeckung-fuer="titel-1"]')).toBeNull();
    expect(el.querySelector('[data-abdeckung-fuer="kasten-1"]')).toBeNull();
    const deckFormel = el.querySelector<HTMLButtonElement>('[data-abdeckung-fuer="formel-1"]')!;
    const deckText = el.querySelector<HTMLButtonElement>('[data-abdeckung-fuer="text-1"]')!;
    const deckRechnung = el.querySelector<HTMLButtonElement>('[data-abdeckung-fuer="rechnung-1"]')!;
    expect(deckFormel).not.toBeNull();
    expect(deckText).not.toBeNull();
    expect(deckRechnung).not.toBeNull();
    expect(deckFormel.dataset.aufgedeckt).toBe("false");

    // Reveal first tile by click
    act(() => deckFormel.click());
    expect(deckFormel.dataset.aufgedeckt).toBe("true");
    expect(deckFormel.getAttribute("aria-pressed")).toBe("true");
    expect(zaehler()).toBe("1 / 3 offen");

    // Reveal second tile by keyboard Enter
    act(() => {
      deckText.focus();
      deckText.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(deckText.dataset.aufgedeckt).toBe("true");
    expect(zaehler()).toBe("2 / 3 offen");

    // Reveal third tile by keyboard Space
    act(() => {
      deckRechnung.focus();
      deckRechnung.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
    });
    expect(deckRechnung.dataset.aufgedeckt).toBe("true");
    expect(zaehler()).toBe("3 / 3 offen");

    // Re-cover first tile by clicking it again
    act(() => deckFormel.click());
    expect(deckFormel.dataset.aufgedeckt).toBe("false");
    expect(zaehler()).toBe("2 / 3 offen");

    // No persistence calls, board JSON untouched
    expect(aendern).not.toHaveBeenCalled();
    expect(JSON.stringify(stand)).toBe(vorher);
  });

  it("supports Alle aufdecken, Alle abdecken, Beenden, Escape, and resets cleanly on board change", () => {
    const standA = machBrett("b1", [UEBERSCHRIFT, FORMEL, MERKSATZ]);
    const standB = machBrett("b2", [FORMEL]);
    const el = renderBrett(standA);

    const schalter = el.querySelector<HTMLButtonElement>('[data-testid="brett-abdecken-schalter"]')!;
    act(() => schalter.click());

    const alleAuf = el.querySelector<HTMLButtonElement>('[data-testid="brett-abdeck-alle-auf"]')!;
    const alleZu = el.querySelector<HTMLButtonElement>('[data-testid="brett-abdeck-alle-zu"]')!;
    const beenden = el.querySelector<HTMLButtonElement>('[data-testid="brett-abdeck-beenden"]')!;
    const zaehler = () => el.querySelector('[data-testid="brett-abdeck-zaehler"]')?.textContent?.trim();

    expect(zaehler()).toBe("0 / 2 offen");
    expect(alleZu.disabled).toBe(true);
    expect(alleAuf.disabled).toBe(false);

    // Reveal all
    act(() => alleAuf.click());
    expect(zaehler()).toBe("2 / 2 offen");
    expect(alleAuf.disabled).toBe(true);
    expect(alleZu.disabled).toBe(false);

    // Cover all again
    act(() => alleZu.click());
    expect(zaehler()).toBe("0 / 2 offen");
    expect(alleZu.disabled).toBe(true);

    // Exit via button
    act(() => beenden.click());
    expect(el.querySelector('[data-testid="brett-abdeck-leiste"]')).toBeNull();
    expect(el.querySelector('[data-abdeckung-fuer]')).toBeNull();

    // Re-open and exit via Escape
    act(() => schalter.click());
    expect(el.querySelector('[data-testid="brett-abdeck-leiste"]')).not.toBeNull();
    act(() => {
      el.querySelector(".brett")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(el.querySelector('[data-testid="brett-abdeck-leiste"]')).toBeNull();

    // Re-open, reveal one, then switch boards -> cover mode resets cleanly
    act(() => schalter.click());
    act(() => el.querySelector<HTMLButtonElement>('[data-abdeckung-fuer="formel-1"]')!.click());
    expect(zaehler()).toBe("1 / 2 offen");

    renderBrett(standB);
    expect(el.querySelector('[data-testid="brett-abdeck-leiste"]')).toBeNull();
    expect(el.querySelector('[data-abdeckung-fuer]')).toBeNull();
  });

  it("disables the cover toggle when a board only has headings or no content tiles", () => {
    const el = renderBrett(machBrett("b-leer", [UEBERSCHRIFT, KASTEN]));
    const schalter = el.querySelector<HTMLButtonElement>('[data-testid="brett-abdecken-schalter"]')!;
    expect(schalter.disabled).toBe(true);
    expect(schalter.title.trim().length).toBeGreaterThan(0);
  });

  it("supports Gewusst/Nochmal marking, switching, toggling, counters, and targeted repeat round (#2651)", () => {
    const aendern = vi.fn<(e: BrettEreignis) => Promise<unknown>>().mockResolvedValue(undefined);
    const stand = machBrett("b-a2", [UEBERSCHRIFT, FORMEL, MERKSATZ, RECHNUNG]);
    const vorher = JSON.stringify(stand);
    const el = renderBrett(stand, aendern);

    act(() => el.querySelector<HTMLButtonElement>('[data-testid="brett-abdecken-schalter"]')!.click());

    const bewZaehler = () =>
      el.querySelector('[data-testid="brett-abdeck-bewertung-zaehler"]')?.textContent?.trim();
    const aufZaehler = () => el.querySelector('[data-testid="brett-abdeck-zaehler"]')?.textContent?.trim();
    const nurNochmal = () => el.querySelector<HTMLButtonElement>('[data-testid="brett-abdeck-nur-nochmal"]')!;

    expect(bewZaehler()).toBe("Gewusst: 0 · Nochmal: 0");
    expect(nurNochmal().disabled).toBe(true);
    // Covered tiles have no rating buttons
    expect(el.querySelector('[data-bewerten-fuer="formel-1"]')).toBeNull();

    // Reveal all three content tiles
    act(() => el.querySelector<HTMLButtonElement>('[data-testid="brett-abdeck-alle-auf"]')!.click());

    const gewusstFormel = () =>
      el.querySelector<HTMLButtonElement>('[data-bewerten-fuer="formel-1"][data-bewertung="gewusst"]')!;
    const nochmalFormel = () =>
      el.querySelector<HTMLButtonElement>('[data-bewerten-fuer="formel-1"][data-bewertung="nochmal"]')!;
    const nochmalText = () =>
      el.querySelector<HTMLButtonElement>('[data-bewerten-fuer="text-1"][data-bewertung="nochmal"]')!;

    expect(gewusstFormel()).not.toBeNull();
    expect(nochmalFormel()).not.toBeNull();
    expect(gewusstFormel().getAttribute("aria-pressed")).toBe("false");
    expect(nochmalFormel().getAttribute("aria-pressed")).toBe("false");

    // Mark formel-1 as Gewusst -> switch to Nochmal -> toggle off -> mark Gewusst
    act(() => gewusstFormel().click());
    expect(gewusstFormel().getAttribute("aria-pressed")).toBe("true");
    expect(nochmalFormel().getAttribute("aria-pressed")).toBe("false");
    expect(bewZaehler()).toBe("Gewusst: 1 · Nochmal: 0");
    expect(nurNochmal().disabled).toBe(true);

    act(() => nochmalFormel().click());
    expect(gewusstFormel().getAttribute("aria-pressed")).toBe("false");
    expect(nochmalFormel().getAttribute("aria-pressed")).toBe("true");
    expect(bewZaehler()).toBe("Gewusst: 0 · Nochmal: 1");
    expect(nurNochmal().disabled).toBe(false);

    act(() => nochmalFormel().click());
    expect(nochmalFormel().getAttribute("aria-pressed")).toBe("false");
    expect(bewZaehler()).toBe("Gewusst: 0 · Nochmal: 0");
    expect(nurNochmal().disabled).toBe(true);

    // Prepare repeat round: formel-1 = Gewusst, text-1 = Nochmal, rechnung-1 = unmarked
    act(() => gewusstFormel().click());
    act(() => nochmalText().click());
    expect(bewZaehler()).toBe("Gewusst: 1 · Nochmal: 1");
    expect(nurNochmal().disabled).toBe(false);

    // Trigger "Nur Nochmal abdecken"
    act(() => nurNochmal().click());
    expect(aufZaehler()).toBe("2 / 3 offen");
    expect(bewZaehler()).toBe("Gewusst: 1 · Nochmal: 0");
    expect(nurNochmal().disabled).toBe(true);

    // Only text-1 is covered again; formel-1 stays open + Gewusst; rechnung-1 stays open
    expect(el.querySelector<HTMLButtonElement>('[data-abdeckung-fuer="text-1"]')!.dataset.aufgedeckt).toBe("false");
    expect(el.querySelector('[data-bewerten-fuer="text-1"]')).toBeNull();
    expect(el.querySelector<HTMLButtonElement>('[data-abdeckung-fuer="formel-1"]')!.dataset.aufgedeckt).toBe("true");
    expect(gewusstFormel().getAttribute("aria-pressed")).toBe("true");
    expect(el.querySelector<HTMLButtonElement>('[data-abdeckung-fuer="rechnung-1"]')!.dataset.aufgedeckt).toBe("true");

    // Revealing text-1 again starts with a clean rating
    act(() => el.querySelector<HTMLButtonElement>('[data-abdeckung-fuer="text-1"]')!.click());
    expect(nochmalText().getAttribute("aria-pressed")).toBe("false");

    // Ephemeral: no persistence calls, board JSON unchanged
    expect(aendern).not.toHaveBeenCalled();
    expect(JSON.stringify(stand)).toBe(vorher);
  });

  it("supports keyboard rating (g/n, Enter/Space) and resets ratings on Alle abdecken, Beenden, and board switch (#2651)", () => {
    const standA = machBrett("b-kb-a", [FORMEL, MERKSATZ]);
    const standB = machBrett("b-kb-b", [FORMEL]);
    const el = renderBrett(standA);

    const schalter = () => el.querySelector<HTMLButtonElement>('[data-testid="brett-abdecken-schalter"]')!;
    const bewZaehler = () =>
      el.querySelector('[data-testid="brett-abdeck-bewertung-zaehler"]')?.textContent?.trim();

    act(() => schalter().click());

    // Pressing g/n on a covered tile does nothing
    const deckFormel = el.querySelector<HTMLButtonElement>('[data-abdeckung-fuer="formel-1"]')!;
    act(() => {
      deckFormel.focus();
      deckFormel.dispatchEvent(new KeyboardEvent("keydown", { key: "g", bubbles: true, cancelable: true }));
    });
    expect(bewZaehler()).toBe("Gewusst: 0 · Nochmal: 0");

    // Reveal formel-1, then use keyboard shortcuts g and n on the tile control
    act(() => deckFormel.click());
    act(() => {
      deckFormel.focus();
      deckFormel.dispatchEvent(new KeyboardEvent("keydown", { key: "g", bubbles: true, cancelable: true }));
    });
    expect(bewZaehler()).toBe("Gewusst: 1 · Nochmal: 0");

    act(() => {
      deckFormel.dispatchEvent(new KeyboardEvent("keydown", { key: "n", bubbles: true, cancelable: true }));
    });
    expect(bewZaehler()).toBe("Gewusst: 0 · Nochmal: 1");

    // Focus rating buttons and activate via Enter / Space
    const gewusstBtn = el.querySelector<HTMLButtonElement>(
      '[data-bewerten-fuer="formel-1"][data-bewertung="gewusst"]',
    )!;
    const nochmalBtn = el.querySelector<HTMLButtonElement>(
      '[data-bewerten-fuer="formel-1"][data-bewertung="nochmal"]',
    )!;
    act(() => {
      gewusstBtn.focus();
      gewusstBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(bewZaehler()).toBe("Gewusst: 1 · Nochmal: 0");

    act(() => {
      nochmalBtn.focus();
      nochmalBtn.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
    });
    expect(bewZaehler()).toBe("Gewusst: 0 · Nochmal: 1");

    // Reset on Alle abdecken
    act(() => el.querySelector<HTMLButtonElement>('[data-testid="brett-abdeck-alle-zu"]')!.click());
    expect(bewZaehler()).toBe("Gewusst: 0 · Nochmal: 0");

    // Mark again, then reset on Beenden
    act(() => el.querySelector<HTMLButtonElement>('[data-abdeckung-fuer="formel-1"]')!.click());
    act(() =>
      el.querySelector<HTMLButtonElement>('[data-bewerten-fuer="formel-1"][data-bewertung="gewusst"]')!.click(),
    );
    expect(bewZaehler()).toBe("Gewusst: 1 · Nochmal: 0");
    act(() => el.querySelector<HTMLButtonElement>('[data-testid="brett-abdeck-beenden"]')!.click());
    act(() => schalter().click());
    expect(bewZaehler()).toBe("Gewusst: 0 · Nochmal: 0");

    // Mark again, then switch boards -> resets cleanly
    act(() => el.querySelector<HTMLButtonElement>('[data-abdeckung-fuer="formel-1"]')!.click());
    act(() =>
      el.querySelector<HTMLButtonElement>('[data-bewerten-fuer="formel-1"][data-bewertung="nochmal"]')!.click(),
    );
    expect(bewZaehler()).toBe("Gewusst: 0 · Nochmal: 1");
    renderBrett(standB);
    expect(el.querySelector('[data-testid="brett-abdeck-leiste"]')).toBeNull();
    act(() => schalter().click());
    expect(bewZaehler()).toBe("Gewusst: 0 · Nochmal: 0");
  });

  it("gives every button in AbdeckModus a non-empty hover tooltip (title) and aria-label", () => {
    const src = readFileSync("src/brett/abdecken/AbdeckModus.tsx", "utf8");
    const buttons = src.match(/<button[\s\S]*?>/g) ?? [];
    expect(buttons.length).toBeGreaterThanOrEqual(7);
    for (const tag of buttons) {
      expect(tag).toMatch(/\btitle\s*=/);
      expect(tag).toMatch(/\baria-label\s*=/);
    }
  });

  it("explains cover mode on the toggle and via Hilfe in the board toolbar (not in AbdeckLeiste), and hides duplicate matrix veils while active (#3110)", () => {
    const matrixKachel = { ...FORMEL, id: "matrix-1", aufdecken: true } as BrettLiegend;
    const stand = machBrett("b-3110", [matrixKachel, MERKSATZ]);
    const el = renderBrett(stand);

    const schalter = el.querySelector<HTMLButtonElement>('[data-testid="brett-abdecken-schalter"]')!;
    expect(schalter.title).toContain("Selbstabfragen");
    expect(schalter.title).toContain("Gewusst/Nochmal");
    // Hilfe sits in the board toolbar next to the toggle (no transform containing block, no bar budget hit).
    const steuerung = schalter.closest<HTMLElement>(".brett-steuerung")!;
    const hilfeKnopf = steuerung.querySelector<HTMLButtonElement>("button.hilfe-zeichen")!;
    expect(hilfeKnopf).not.toBeNull();
    const tooltip = steuerung.querySelector<HTMLElement>('[role="tooltip"]')!;
    expect(tooltip.hidden).toBe(true);
    expect(tooltip.textContent).toContain("Gewusst");
    expect(tooltip.textContent).toContain("Nochmal");
    expect(tooltip.textContent).toContain("Esc");

    act(() => hilfeKnopf.click());
    expect(tooltip.hidden).toBe(false);

    // Before cover mode, the matrix tile has its own veil.
    expect(el.querySelectorAll(".brett-aufdecken-schleier")).toHaveLength(1);

    // Activate cover mode: toggle explains Esc exit, no duplicate matrix veil, and AbdeckLeiste stays compact without Hilfe.
    act(() => schalter.click());
    expect(schalter.title).toContain("Esc");
    expect(el.querySelectorAll(".brett-aufdecken-schleier")).toHaveLength(0);
    expect(el.querySelector('[data-abdeckung-fuer="matrix-1"]')).not.toBeNull();
    const leiste = el.querySelector<HTMLElement>('[data-testid="brett-abdeck-leiste"]')!;
    expect(leiste.querySelector("button.hilfe-zeichen")).toBeNull();

    // Leaving cover mode restores the matrix veil.
    act(() => el.querySelector<HTMLButtonElement>('[data-testid="brett-abdeck-beenden"]')!.click());
    expect(el.querySelectorAll(".brett-aufdecken-schleier")).toHaveLength(1);

    // `.wb-kopf` raises its stacking context when a Hilfe popover is open so sibling bars never cover it.
    const tutorCss = readFileSync("src/tutor/tutor-seite.css", "utf8");
    expect(tutorCss).toMatch(/\.wb-kopf:has\(\.hilfe-text:not\(\[hidden\]\)\)\s*\{[^}]*z-index:\s*var\(--z-schwebend\)/);
  });
});

