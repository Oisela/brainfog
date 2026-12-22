// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  behalteNurRichtigeLuecken,
  extrahiereLuecken,
  loeseLuecke,
  mischeBausteine,
  naechsteFreieLuecke,
  setzeEin,
  stabilerAufgabenSchluessel,
  werteLueckentextAus,
  type LueckentextBaustein,
  type LueckentextErgebnis,
  type LueckentextSegment,
} from "./lueckentext";
import { LueckentextUebung, type LueckentextUebungProps } from "./LueckentextUebung";

const SEGMENTE: LueckentextSegment[] = [
  { typ: "text", text: "Nach dem 2. Newtonschen Gesetz gilt " },
  { typ: "luecke", id: "l1", richtigId: "b-kraft", hinweis: "Größe" },
  { typ: "text", text: " = " },
  { typ: "luecke", id: "l2", richtigId: "b-masse" },
  { typ: "text", text: " · " },
  { typ: "luecke", id: "l3", richtigId: "b-beschl" },
  { typ: "text", text: "." },
];

const BAUSTEINE: LueckentextBaustein[] = [
  { id: "b-kraft", inhalt: "$F$" },
  { id: "b-masse", inhalt: "$m$" },
  { id: "b-beschl", inhalt: "$a$" },
  { id: "b-distraktor", inhalt: "$v$" },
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

async function zeige(props: Partial<LueckentextUebungProps> = {}) {
  wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  root = createRoot(wurzel);
  const standard: LueckentextUebungProps = {
    segmente: SEGMENTE,
    bausteine: BAUSTEINE,
    bausteinReihenfolge: ["b-distraktor", "b-kraft", "b-beschl", "b-masse"],
    markdown: false,
    ...props,
  };
  await act(async () => {
    root!.render(<LueckentextUebung {...standard} />);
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

describe("lueckentext pure logic", () => {
  it("shuffles blocks deterministically by seed and avoids identity order", () => {
    const a = mischeBausteine(BAUSTEINE, { seed: 42 }).map((b) => b.id);
    const b = mischeBausteine(BAUSTEINE, { seed: 42 }).map((b) => b.id);
    expect(a).toEqual(b);
    expect(a).not.toEqual(BAUSTEINE.map((x) => x.id));

    const zwei = BAUSTEINE.slice(0, 2);
    expect(mischeBausteine(zwei, { seed: "fix" }).map((x) => x.id)).toEqual(["b-masse", "b-kraft"]);
  });

  it("respects explicit bausteinReihenfolge and appends omitted blocks", () => {
    const geordnet = mischeBausteine(BAUSTEINE, {
      bausteinReihenfolge: ["b-beschl", "unbekannt", "b-distraktor"],
    });
    expect(geordnet.map((b) => b.id)).toEqual(["b-beschl", "b-distraktor", "b-kraft", "b-masse"]);
  });

  it("places and releases blocks with strict 1:1 semantics", () => {
    const luecken = extrahiereLuecken(SEGMENTE);
    expect(naechsteFreieLuecke(luecken, {})).toBe("l1");

    let stand = setzeEin({}, "l1", "b-kraft");
    expect(naechsteFreieLuecke(luecken, stand)).toBe("l2");

    // Moving the same block to l2 detaches it from l1.
    stand = setzeEin(stand, "l2", "b-kraft");
    expect(stand).toEqual({ l2: "b-kraft" });

    stand = loeseLuecke(stand, "l2");
    expect(stand).toEqual({});
  });

  it("evaluates gaps with richtigProLuecke and treats duplicate identical blocks as interchangeable", () => {
    const luecken = extrahiereLuecken(SEGMENTE);
    const ergebnis = werteLueckentextAus(luecken, BAUSTEINE, { l1: "b-kraft", l2: "b-distraktor" }, 1);
    expect(ergebnis).toEqual({
      gesamt: 3,
      richtig: 1,
      falsch: 1,
      offen: 1,
      alleRichtig: false,
      versuch: 1,
      richtigProLuecke: { l1: true, l2: false, l3: false },
      luecken: [
        { lueckeId: "l1", gewaehltBausteinId: "b-kraft", richtig: true },
        { lueckeId: "l2", gewaehltBausteinId: "b-distraktor", richtig: false },
        { lueckeId: "l3", gewaehltBausteinId: null, richtig: false },
      ],
    });
    expect(behalteNurRichtigeLuecken(luecken, BAUSTEINE, { l1: "b-kraft", l2: "b-distraktor" })).toEqual({
      l1: "b-kraft",
    });

    // Two distinct blocks with identical content "+" are accepted in either gap.
    const dupSeg: LueckentextSegment[] = [
      { typ: "luecke", id: "g1", richtigId: "plus-1" },
      { typ: "luecke", id: "g2", richtigId: "plus-2" },
    ];
    const dupBausteine: LueckentextBaustein[] = [
      { id: "plus-1", inhalt: "+" },
      { id: "plus-2", inhalt: "+" },
    ];
    const dupErgebnis = werteLueckentextAus(
      extrahiereLuecken(dupSeg),
      dupBausteine,
      { g1: "plus-2", g2: "plus-1" },
      1,
    );
    expect(dupErgebnis.alleRichtig).toBe(true);
  });

  it("produces a stable key independent of array reference identity", () => {
    const k1 = stabilerAufgabenSchluessel(SEGMENTE, BAUSTEINE);
    const k2 = stabilerAufgabenSchluessel([...SEGMENTE], [...BAUSTEINE]);
    expect(k1).toBe(k2);
  });
});

describe("LueckentextUebung", () => {
  it("shows a calm empty state when no gaps are provided", async () => {
    const c = await zeige({ segmente: [{ typ: "text", text: "Nur Text." }] });
    expect(c.textContent).toContain("Keine Lücken zum Ausfüllen vorhanden.");
  });

  it("inserts blocks into selected or next free gap and releases on clicking filled gap", async () => {
    const c = await zeige();

    // Clicking a block fills the first free gap (l1)
    await klick(knopf(c, "lueckentext-baustein-b-kraft"));
    expect(knopf(c, "lueckentext-luecke-l1").dataset.gefuellt).toBe("true");
    expect(knopf(c, "lueckentext-luecke-l1").textContent).toContain("$F$");
    expect(knopf(c, "lueckentext-baustein-b-kraft").disabled).toBe(true);
    expect(knopf(c, "lueckentext-baustein-b-kraft").dataset.verwendet).toBe("true");

    // Selecting gap l3 explicitly directs the next block into l3 (skipping l2)
    await klick(knopf(c, "lueckentext-luecke-l3"));
    expect(knopf(c, "lueckentext-luecke-l3").getAttribute("aria-pressed")).toBe("true");
    await klick(knopf(c, "lueckentext-baustein-b-beschl"));
    expect(knopf(c, "lueckentext-luecke-l3").dataset.gefuellt).toBe("true");
    expect(knopf(c, "lueckentext-luecke-l2").dataset.gefuellt).toBe("false");

    // Clicking filled gap l1 releases it and frees the block in the bank
    await klick(knopf(c, "lueckentext-luecke-l1"));
    expect(knopf(c, "lueckentext-luecke-l1").dataset.gefuellt).toBe("false");
    expect(knopf(c, "lueckentext-baustein-b-kraft").disabled).toBe(false);
    expect(knopf(c, "lueckentext-baustein-b-kraft").dataset.verwendet).toBe("false");
  });

  it("evaluates partial/wrong/all-correct answers, fires onErgebnis, and supports 'Falsche lösen' & reset", async () => {
    const onErgebnis = vi.fn<(e: LueckentextErgebnis) => void>();
    const c = await zeige({ onErgebnis });

    expect(knopf(c, "lueckentext-pruefen").disabled).toBe(true);

    // Fill l1 correctly, l2 with distractor, leave l3 open
    await klick(knopf(c, "lueckentext-baustein-b-kraft"));
    await klick(knopf(c, "lueckentext-baustein-b-distraktor"));
    await klick(knopf(c, "lueckentext-pruefen"));

    expect(onErgebnis).toHaveBeenCalledTimes(1);
    expect(onErgebnis.mock.calls[0][0]).toMatchObject({
      gesamt: 3,
      richtig: 1,
      falsch: 1,
      offen: 1,
      alleRichtig: false,
      versuch: 1,
      richtigProLuecke: { l1: true, l2: false, l3: false },
    });

    // Accessible status: symbol + text + data-status (not color alone)
    expect(knopf(c, "lueckentext-luecke-l1").dataset.status).toBe("richtig");
    expect(knopf(c, "lueckentext-luecke-l1").textContent).toContain("✓");
    expect(knopf(c, "lueckentext-luecke-l1").textContent).toContain("Richtig");
    expect(knopf(c, "lueckentext-luecke-l2").dataset.status).toBe("falsch");
    expect(knopf(c, "lueckentext-luecke-l2").textContent).toContain("✕");
    expect(knopf(c, "lueckentext-luecke-l2").textContent).toContain("Falsch");
    expect(knopf(c, "lueckentext-luecke-l3").dataset.status).toBe("offen");
    expect(knopf(c, "lueckentext-luecke-l3").textContent).toContain("○");
    expect(knopf(c, "lueckentext-luecke-l3").textContent).toContain("Offen");
    expect(c.querySelector('[data-testid="lueckentext-ergebnis"]')?.textContent).toContain("1 von 3");

    // "Falsche lösen" clears only l2, keeps l1
    await klick(knopf(c, "lueckentext-falsche-loesen"));
    expect(knopf(c, "lueckentext-luecke-l1").dataset.gefuellt).toBe("true");
    expect(knopf(c, "lueckentext-luecke-l2").dataset.gefuellt).toBe("false");
    expect(knopf(c, "lueckentext-baustein-b-distraktor").disabled).toBe(false);

    // Fill l2 and l3 correctly and re-check
    await klick(knopf(c, "lueckentext-baustein-b-masse"));
    await klick(knopf(c, "lueckentext-baustein-b-beschl"));
    await klick(knopf(c, "lueckentext-pruefen"));

    expect(onErgebnis).toHaveBeenCalledTimes(2);
    expect(onErgebnis.mock.calls[1][0]).toMatchObject({
      gesamt: 3,
      richtig: 3,
      falsch: 0,
      offen: 0,
      alleRichtig: true,
      versuch: 2,
      richtigProLuecke: { l1: true, l2: true, l3: true },
    });
    expect(c.querySelector('[data-testid="lueckentext-ergebnis"]')?.textContent).toContain("Alle 3 Lücken richtig");

    // Full reset clears everything and resets attempt counter
    await klick(knopf(c, "lueckentext-reset"));
    expect(knopf(c, "lueckentext-luecke-l1").dataset.gefuellt).toBe("false");
    expect(knopf(c, "lueckentext-pruefen").disabled).toBe(true);
    expect(c.querySelector('[data-testid="lueckentext-ergebnis"]')).toBeNull();
  });

  it("allows direct correction of a wrong gap without clicking 'Falsche lösen' first", async () => {
    const c = await zeige();

    await klick(knopf(c, "lueckentext-baustein-b-distraktor"));
    await klick(knopf(c, "lueckentext-pruefen"));
    expect(knopf(c, "lueckentext-luecke-l1").dataset.status).toBe("falsch");

    // Directly click wrong gap to release, then insert correct block and re-check
    await klick(knopf(c, "lueckentext-luecke-l1"));
    await klick(knopf(c, "lueckentext-baustein-b-kraft"));
    expect(knopf(c, "lueckentext-pruefen").disabled).toBe(false);
    await klick(knopf(c, "lueckentext-pruefen"));
    expect(knopf(c, "lueckentext-luecke-l1").dataset.status).toBe("richtig");
  });

  it("supports keyboard navigation (arrows, Enter/Space, Esc to deselect, Backspace/Delete to release)", async () => {
    const c = await zeige();
    const l1 = knopf(c, "lueckentext-luecke-l1");
    const l2 = knopf(c, "lueckentext-luecke-l2");
    const l3 = knopf(c, "lueckentext-luecke-l3");
    const bKraft = knopf(c, "lueckentext-baustein-b-kraft");
    const bBeschl = knopf(c, "lueckentext-baustein-b-beschl");

    // Arrow keys wrap across gaps
    l1.focus();
    await taste(l1, "ArrowRight");
    expect(document.activeElement).toBe(l2);
    await taste(l2, "ArrowLeft");
    expect(document.activeElement).toBe(l1);
    await taste(l1, "ArrowUp");
    expect(document.activeElement).toBe(l3);
    await taste(l3, "ArrowDown");
    expect(document.activeElement).toBe(l1);

    // Select gap with Enter, then Esc deselects without leaking Escape to parent
    await taste(l1, "Enter");
    expect(l1.getAttribute("aria-pressed")).toBe("true");
    const elternEsc = vi.fn();
    c.addEventListener("keydown", (e) => {
      if (e.key === "Escape") elternEsc();
    });
    await taste(l1, "Escape");
    expect(l1.getAttribute("aria-pressed")).toBe("false");
    expect(elternEsc).not.toHaveBeenCalled();

    // Select l2 with Space, navigate block bank with ArrowRight, insert with Space
    await taste(l2, " ");
    expect(l2.getAttribute("aria-pressed")).toBe("true");
    bKraft.focus();
    await taste(bKraft, "ArrowRight");
    expect(document.activeElement).toBe(bBeschl);
    await taste(bBeschl, "ArrowLeft");
    expect(document.activeElement).toBe(bKraft);
    await taste(bKraft, " ");
    expect(l2.dataset.gefuellt).toBe("true");

    // Backspace on filled gap releases it
    l2.focus();
    await taste(l2, "Backspace");
    expect(l2.dataset.gefuellt).toBe("false");
    expect(bKraft.disabled).toBe(false);

    // Delete also releases a filled gap
    await taste(bKraft, "Enter");
    expect(l1.dataset.gefuellt).toBe("true");
    l1.focus();
    await taste(l1, "Delete");
    expect(l1.dataset.gefuellt).toBe("false");
  });

  it("resets cleanly when exercise IDs change, but preserves state on identical-ID rerender", async () => {
    const c = await zeige();
    await klick(knopf(c, "lueckentext-baustein-b-kraft"));
    expect(knopf(c, "lueckentext-luecke-l1").dataset.gefuellt).toBe("true");

    // Re-render with fresh array references but identical IDs -> state preserved
    await act(async () => {
      root!.render(
        <LueckentextUebung
          segmente={[...SEGMENTE]}
          bausteine={[...BAUSTEINE]}
          bausteinReihenfolge={["b-distraktor", "b-kraft", "b-beschl", "b-masse"]}
          markdown={false}
        />,
      );
    });
    expect(knopf(c, "lueckentext-luecke-l1").dataset.gefuellt).toBe("true");

    // Re-render with a new exercise (different gap/block IDs) -> clean reset
    const neuSeg: LueckentextSegment[] = [
      { typ: "text", text: "Energie: " },
      { typ: "luecke", id: "e1", richtigId: "b-e" },
    ];
    const neuBausteine: LueckentextBaustein[] = [
      { id: "b-e", inhalt: "$E = mc^2$" },
      { id: "b-p", inhalt: "$p = mv$" },
    ];
    await act(async () => {
      root!.render(<LueckentextUebung segmente={neuSeg} bausteine={neuBausteine} markdown={false} />);
    });
    expect(knopf(c, "lueckentext-luecke-e1").dataset.gefuellt).toBe("false");
    expect(knopf(c, "lueckentext-pruefen").disabled).toBe(true);
  });

  it("provides non-empty title and aria-label on every rendered button (tooltip guard)", async () => {
    const c = await zeige();
    // Fill one wrong and check so all conditional buttons ("Falsche lösen", "Prüfen", "Zurücksetzen") render
    await klick(knopf(c, "lueckentext-baustein-b-distraktor"));
    await klick(knopf(c, "lueckentext-pruefen"));

    const buttons = Array.from(c.querySelectorAll("button"));
    expect(buttons.length).toBeGreaterThanOrEqual(10);
    for (const b of buttons) {
      expect(
        b.getAttribute("title")?.trim().length,
        `Missing title on ${b.dataset.testid ?? b.textContent}`,
      ).toBeGreaterThan(0);
      expect(
        b.getAttribute("aria-label")?.trim().length,
        `Missing aria-label on ${b.dataset.testid ?? b.textContent}`,
      ).toBeGreaterThan(0);
    }
  });
});
