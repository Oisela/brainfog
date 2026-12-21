// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  behalteNurRichtige,
  loeseLinks,
  loeseRechts,
  mischeRechts,
  verknuepfe,
  werteAus,
  type ZuordnenErgebnis,
  type ZuordnenPaar,
} from "./zuordnen";
import { ZuordnenUebung, type ZuordnenUebungProps } from "./ZuordnenUebung";

const PAARE: ZuordnenPaar[] = [
  { id: "kraft", links: "Kraft", rechts: "$F = m \\cdot a$" },
  { id: "arbeit", links: "Arbeit", rechts: "$W = F \\cdot s$" },
  { id: "leistung", links: "Leistung", rechts: "$P = W / t$" },
];

let root: Root | null = null;
let wurzel: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  wurzel?.remove();
  wurzel = null;
});

async function zeige(props: Partial<ZuordnenUebungProps> = {}) {
  wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  root = createRoot(wurzel);
  const standard: ZuordnenUebungProps = {
    paare: PAARE,
    rechtsReihenfolge: ["leistung", "kraft", "arbeit"],
    markdown: false,
    ...props,
  };
  await act(async () => {
    root!.render(<ZuordnenUebung {...standard} />);
  });
  return wurzel;
}

function knopf(container: HTMLElement, testId: string): HTMLButtonElement {
  const el = container.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`);
  if (!el) throw new Error(`Button not found: ${testId}`);
  return el;
}

async function klick(el: HTMLElement) {
  await act(async () => {
    el.click();
  });
}

async function taste(ziel: HTMLElement, key: string) {
  await act(async () => {
    ziel.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
}

describe("zuordnen pure logic", () => {
  it("shuffles the right column deterministically by seed and avoids trivial identity order", () => {
    const a = mischeRechts(PAARE, { seed: 42 }).map((p) => p.id);
    const b = mischeRechts(PAARE, { seed: 42 }).map((p) => p.id);
    expect(a).toEqual(b);
    expect(a).not.toEqual(PAARE.map((p) => p.id));

    const zwei = PAARE.slice(0, 2);
    const gemischtZwei = mischeRechts(zwei, { seed: "konstant" }).map((p) => p.id);
    expect(gemischtZwei).toEqual(["arbeit", "kraft"]);
  });

  it("respects an explicit rechtsReihenfolge and appends any omitted ids", () => {
    const geordnet = mischeRechts(PAARE, { rechtsReihenfolge: ["arbeit", "unbekannt", "leistung"] });
    expect(geordnet.map((p) => p.id)).toEqual(["arbeit", "leistung", "kraft"]);
  });

  it("enforces strict 1:1 pairing when linking and reassigning", () => {
    let stand = verknuepfe({}, "kraft", "kraft");
    expect(stand).toEqual({ kraft: "kraft" });

    // Reassigning the same left item replaces its previous right partner.
    stand = verknuepfe(stand, "kraft", "arbeit");
    expect(stand).toEqual({ kraft: "arbeit" });

    // Reassigning an already-used right item detaches the old left item.
    stand = verknuepfe(stand, "leistung", "arbeit");
    expect(stand).toEqual({ leistung: "arbeit" });

    expect(loeseLinks(stand, "leistung")).toEqual({});
    expect(loeseRechts({ kraft: "arbeit", arbeit: "kraft" }, "kraft")).toEqual({ kraft: "arbeit" });
  });

  it("evaluates pairs and keeps only correct ones on partial reset", () => {
    const stand = { kraft: "kraft", arbeit: "leistung" };
    const ergebnis = werteAus(PAARE, stand, 1);
    expect(ergebnis).toEqual({
      gesamt: 3,
      richtig: 1,
      falsch: 1,
      offen: 1,
      alleRichtig: false,
      versuch: 1,
      paare: [
        { paarId: "kraft", gewaehltRechtsId: "kraft", richtig: true },
        { paarId: "arbeit", gewaehltRechtsId: "leistung", richtig: false },
        { paarId: "leistung", gewaehltRechtsId: null, richtig: false },
      ],
    });
    expect(behalteNurRichtige(stand)).toEqual({ kraft: "kraft" });
  });
});

describe("ZuordnenUebung", () => {
  it("shows a calm empty state when no pairs are provided", async () => {
    const c = await zeige({ paare: [] });
    expect(c.textContent).toContain("Keine Paare zum Zuordnen vorhanden.");
  });

  it("pairs left and right items by click, supports reassigning (Umhängen) and unlinking (Lösen)", async () => {
    const c = await zeige();

    // Pair left -> right
    await klick(knopf(c, "zuordnen-links-kraft"));
    expect(knopf(c, "zuordnen-links-kraft").getAttribute("aria-pressed")).toBe("true");
    await klick(knopf(c, "zuordnen-rechts-kraft"));
    expect(knopf(c, "zuordnen-links-kraft").dataset.verbunden).toBe("true");
    expect(knopf(c, "zuordnen-rechts-kraft").dataset.verbunden).toBe("true");

    // Pair right -> left
    await klick(knopf(c, "zuordnen-rechts-arbeit"));
    await klick(knopf(c, "zuordnen-links-arbeit"));
    expect(knopf(c, "zuordnen-links-arbeit").dataset.verbunden).toBe("true");

    // Reassign (Umhängen): link "leistung" to "kraft" (right) -> detaches "kraft" (left)
    await klick(knopf(c, "zuordnen-links-leistung"));
    await klick(knopf(c, "zuordnen-rechts-kraft"));
    expect(knopf(c, "zuordnen-links-kraft").dataset.verbunden).toBe("false");
    expect(knopf(c, "zuordnen-links-leistung").dataset.verbunden).toBe("true");

    // Unlink by clicking the paired item and its current partner again
    await klick(knopf(c, "zuordnen-links-leistung"));
    await klick(knopf(c, "zuordnen-rechts-kraft"));
    expect(knopf(c, "zuordnen-links-leistung").dataset.verbunden).toBe("false");
    expect(knopf(c, "zuordnen-rechts-kraft").dataset.verbunden).toBe("false");

    // Unlink via dedicated unlink button on a paired row
    await klick(knopf(c, "zuordnen-loesen-arbeit"));
    expect(knopf(c, "zuordnen-links-arbeit").dataset.verbunden).toBe("false");
    expect(knopf(c, "zuordnen-rechts-arbeit").dataset.verbunden).toBe("false");
  });

  it("evaluates pairs with accessible status markers, calls onErgebnis, allows direct correction and reset", async () => {
    const onErgebnis = vi.fn<(e: ZuordnenErgebnis) => void>();
    const c = await zeige({ onErgebnis });

    // Check button disabled before any pairing
    expect(knopf(c, "zuordnen-pruefen").disabled).toBe(true);

    // Pair 1 right, 2 wrong (swapped)
    await klick(knopf(c, "zuordnen-links-kraft"));
    await klick(knopf(c, "zuordnen-rechts-kraft"));
    await klick(knopf(c, "zuordnen-links-arbeit"));
    await klick(knopf(c, "zuordnen-rechts-leistung"));
    await klick(knopf(c, "zuordnen-links-leistung"));
    await klick(knopf(c, "zuordnen-rechts-arbeit"));

    await klick(knopf(c, "zuordnen-pruefen"));

    expect(onErgebnis).toHaveBeenCalledTimes(1);
    expect(onErgebnis.mock.calls[0][0]).toMatchObject({
      gesamt: 3,
      richtig: 1,
      falsch: 2,
      offen: 0,
      alleRichtig: false,
      versuch: 1,
    });

    // Accessible status (not color alone): data-status + visible symbol/text
    expect(knopf(c, "zuordnen-links-kraft").dataset.status).toBe("richtig");
    expect(knopf(c, "zuordnen-links-kraft").textContent).toContain("✓");
    expect(knopf(c, "zuordnen-links-arbeit").dataset.status).toBe("falsch");
    expect(knopf(c, "zuordnen-links-arbeit").textContent).toContain("✕");
    expect(c.querySelector('[data-testid="zuordnen-ergebnis"]')?.textContent).toContain("1 von 3");

    // "Falsche lösen" clears only the wrong pairs, keeping the correct one
    await klick(knopf(c, "zuordnen-falsche-loesen"));
    expect(knopf(c, "zuordnen-links-kraft").dataset.verbunden).toBe("true");
    expect(knopf(c, "zuordnen-links-arbeit").dataset.verbunden).toBe("false");
    expect(knopf(c, "zuordnen-links-leistung").dataset.verbunden).toBe("false");

    // Correct the remaining two pairs and re-check
    await klick(knopf(c, "zuordnen-links-arbeit"));
    await klick(knopf(c, "zuordnen-rechts-arbeit"));
    await klick(knopf(c, "zuordnen-links-leistung"));
    await klick(knopf(c, "zuordnen-rechts-leistung"));
    await klick(knopf(c, "zuordnen-pruefen"));

    expect(onErgebnis).toHaveBeenCalledTimes(2);
    expect(onErgebnis.mock.calls[1][0]).toMatchObject({
      gesamt: 3,
      richtig: 3,
      falsch: 0,
      offen: 0,
      alleRichtig: true,
      versuch: 2,
    });
    expect(c.querySelector('[data-testid="zuordnen-ergebnis"]')?.textContent).toContain("Alle 3 Paare richtig");

    // Full reset clears everything and resets attempt counter
    await klick(knopf(c, "zuordnen-reset"));
    expect(knopf(c, "zuordnen-links-kraft").dataset.verbunden).toBe("false");
    expect(knopf(c, "zuordnen-pruefen").disabled).toBe(true);
    expect(c.querySelector('[data-testid="zuordnen-ergebnis"]')).toBeNull();
  });

  it("allows direct correction of a wrong pair without clicking 'Falsche lösen' first", async () => {
    const onErgebnis = vi.fn<(e: ZuordnenErgebnis) => void>();
    const c = await zeige({ onErgebnis });

    await klick(knopf(c, "zuordnen-links-kraft"));
    await klick(knopf(c, "zuordnen-rechts-arbeit"));
    await klick(knopf(c, "zuordnen-pruefen"));
    expect(knopf(c, "zuordnen-links-kraft").dataset.status).toBe("falsch");

    // Directly re-link "kraft" to "kraft" -> clears stale status & enables "Prüfen" again
    await klick(knopf(c, "zuordnen-links-kraft"));
    await klick(knopf(c, "zuordnen-rechts-kraft"));
    expect(knopf(c, "zuordnen-pruefen").disabled).toBe(false);
    await klick(knopf(c, "zuordnen-pruefen"));
    expect(knopf(c, "zuordnen-links-kraft").dataset.status).toBe("richtig");
  });

  it("supports keyboard navigation (arrows, Enter/Space, Esc to deselect, Backspace to unlink)", async () => {
    const c = await zeige();
    const links0 = knopf(c, "zuordnen-links-kraft");
    const links1 = knopf(c, "zuordnen-links-arbeit");
    const links2 = knopf(c, "zuordnen-links-leistung");
    const rechts1 = knopf(c, "zuordnen-rechts-kraft");

    links0.focus();
    expect(document.activeElement).toBe(links0);

    // ArrowDown moves within left column, ArrowUp wraps back
    await taste(links0, "ArrowDown");
    expect(document.activeElement).toBe(links1);
    await taste(links1, "ArrowUp");
    expect(document.activeElement).toBe(links0);
    await taste(links0, "ArrowUp");
    expect(document.activeElement).toBe(links2);
    await taste(links2, "ArrowDown");
    expect(document.activeElement).toBe(links0);

    // Select with Enter, then Esc deselects without leaking Escape to parent
    await taste(links0, "Enter");
    expect(links0.getAttribute("aria-pressed")).toBe("true");
    const elternEsc = vi.fn();
    c.addEventListener("keydown", (e) => {
      if (e.key === "Escape") elternEsc();
    });
    await taste(links0, "Escape");
    expect(links0.getAttribute("aria-pressed")).toBe("false");
    expect(elternEsc).not.toHaveBeenCalled();

    // Select with Space, move to right column with ArrowRight, move down to "kraft", link with Space
    await taste(links0, " ");
    expect(links0.getAttribute("aria-pressed")).toBe("true");
    await taste(links0, "ArrowRight");
    // Row 0 on the right is "leistung", ArrowDown moves to row 1 ("kraft")
    await taste(document.activeElement as HTMLElement, "ArrowDown");
    expect(document.activeElement).toBe(rechts1);
    await taste(rechts1, " ");
    expect(links0.dataset.verbunden).toBe("true");
    expect(rechts1.dataset.verbunden).toBe("true");

    // ArrowLeft returns to left column; Backspace unlinks the focused paired item
    await taste(rechts1, "ArrowLeft");
    expect(document.activeElement).toBe(links1);
    await taste(links1, "ArrowUp");
    expect(document.activeElement).toBe(links0);
    await taste(links0, "Backspace");
    expect(links0.dataset.verbunden).toBe("false");
    expect(rechts1.dataset.verbunden).toBe("false");
  });

  it("provides non-empty title and aria-label on every rendered button (tooltip guard)", async () => {
    const c = await zeige();
    // Create a pair and check so all conditional buttons ("Lösen", "Falsche lösen", "Prüfen", "Zurücksetzen") render
    await klick(knopf(c, "zuordnen-links-kraft"));
    await klick(knopf(c, "zuordnen-rechts-arbeit"));
    await klick(knopf(c, "zuordnen-pruefen"));

    const buttons = Array.from(c.querySelectorAll("button"));
    expect(buttons.length).toBeGreaterThanOrEqual(9);
    for (const b of buttons) {
      expect(b.getAttribute("title")?.trim().length, `Missing title on ${b.dataset.testid ?? b.textContent}`).toBeGreaterThan(0);
      expect(b.getAttribute("aria-label")?.trim().length, `Missing aria-label on ${b.dataset.testid ?? b.textContent}`).toBeGreaterThan(0);
    }
  });
});
