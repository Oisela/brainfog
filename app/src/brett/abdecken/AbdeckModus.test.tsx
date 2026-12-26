// @vitest-environment happy-dom
import { act, StrictMode, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import { AbdeckEbene, AbdeckLeiste, useAbdeckModus, type AbdeckSteuerung } from "./AbdeckModus";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const kachel = (id: string): BrettLiegend => ({ art: "formel", id, wer: "tutor", x: 2, y: 2, formel: "$a$" });
const TITEL: BrettLiegend = { art: "text", id: "titel", wer: "tutor", x: 0, y: 0, text: "Titel", groesse: "gross" };
const A = kachel("a");
const B = kachel("b");
const C = kachel("c");

/** Wired like `BrettFlaeche`: ratings reach the components only through the context lookup. */
function Probe({
  brettId,
  elemente,
  beiCommit,
  dazwischen,
}: {
  brettId: string;
  elemente: BrettLiegend[];
  beiCommit?: (s: AbdeckSteuerung) => void;
  /** Rendered after the hook but before the cover components read their context. */
  dazwischen?: React.ReactNode;
}) {
  const s = useAbdeckModus(brettId, elemente);
  useLayoutEffect(() => void beiCommit?.(s));
  return (
    <section data-probe={brettId}>
      <button type="button" data-testid="schalter" onClick={s.startenOderBeenden} />
      {s.aktiv && (
        <>
          {dazwischen}
          <AbdeckEbene
            elemente={s.abdeckbare}
            kisten={new Map()}
            aufgedeckt={s.aufgedeckt}
            onUmschalten={s.umschalten}
          />
          <AbdeckLeiste
            aufgedeckt={s.anzahlAufgedeckt}
            gesamt={s.gesamt}
            onAlleAbdecken={s.alleAbdecken}
            onAlleAufdecken={s.alleAufdecken}
            onBeenden={s.beenden}
          />
        </>
      )}
    </section>
  );
}

let kasten: HTMLElement;
let wurzel: Root;

beforeEach(() => {
  kasten = document.body.appendChild(document.createElement("div"));
  wurzel = createRoot(kasten);
});

afterEach(() => {
  act(() => wurzel.unmount());
  kasten.remove();
});

const zeige = (knoten: React.ReactNode) => act(() => wurzel.render(knoten));

/** With `brettId`: only the controls of that probe, not those of one nested in it. */
function bedienung(brettId?: string) {
  const alle = (wahl: string) =>
    [...kasten.querySelectorAll<HTMLButtonElement>(wahl)].filter(
      (k) => !brettId || k.closest<HTMLElement>("[data-probe]")!.dataset.probe === brettId,
    );
  const knopf = (wahl: string) => alle(wahl)[0] ?? null;
  const test = (id: string) => knopf(`[data-testid="${id}"]`);
  const deckel = (id: string) => knopf(`[data-abdeckung-fuer="${id}"]`);
  const urteil = (id: string, wert: string) => knopf(`[data-bewerten-fuer="${id}"][data-bewertung="${wert}"]`);
  return {
    test,
    deckel,
    urteil,
    klick: (k: HTMLButtonElement) => act(() => k.click()),
    offen: () => alle('[data-aufgedeckt="true"]').map((k) => k.dataset.abdeckungFuer),
    zaehler: () => test("brett-abdeck-zaehler").textContent,
    bewertung: () => test("brett-abdeck-bewertung-zaehler").textContent,
  };
}

/** Returns whether the key was consumed. */
function taste(ziel: HTMLElement, key: string, mehr: KeyboardEventInit = {}): boolean {
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...mehr });
  act(() => void ziel.dispatchEvent(e));
  return e.defaultPrevented;
}

describe("AbdeckModus", () => {
  it("starts with every content tile covered, toggles single tiles and forgets everything on end", () => {
    const { test, deckel, klick, offen, zaehler } = bedienung();
    zeige(<Probe brettId="1" elemente={[TITEL, A, B]} />);
    expect(test("brett-abdeck-leiste")).toBeNull();

    klick(test("schalter"));
    expect(zaehler()).toBe("0 / 2 aufgedeckt");
    expect(deckel("titel")).toBeNull();
    expect(test("brett-abdeck-alle-zu").disabled).toBe(true);

    klick(deckel("a"));
    expect(offen()).toEqual(["a"]);
    expect(zaehler()).toBe("1 / 2 aufgedeckt");
    klick(deckel("a"));
    expect(offen()).toEqual([]);

    klick(test("brett-abdeck-alle-auf"));
    expect(offen()).toEqual(["a", "b"]);
    expect(test("brett-abdeck-alle-auf").disabled).toBe(true);
    klick(test("brett-abdeck-alle-zu"));
    expect(offen()).toEqual([]);

    klick(deckel("b"));
    klick(test("brett-abdeck-beenden"));
    expect(test("brett-abdeck-leiste")).toBeNull();
    klick(test("schalter"));
    expect(zaehler()).toBe("0 / 2 aufgedeckt");
  });

  it("rates revealed tiles, switches and withdraws a rating, and drops it when covering again", () => {
    const { test, deckel, urteil, klick, bewertung } = bedienung();
    zeige(<Probe brettId="1" elemente={[A, B]} />);
    klick(test("schalter"));
    expect(urteil("a", "gewusst")).toBeNull();

    klick(deckel("a"));
    klick(urteil("a", "gewusst"));
    expect(bewertung()).toBe("Gewusst: 1 · Nochmal: 0");
    expect(urteil("a", "gewusst").getAttribute("aria-pressed")).toBe("true");
    klick(urteil("a", "nochmal"));
    expect(bewertung()).toBe("Gewusst: 0 · Nochmal: 1");
    klick(urteil("a", "nochmal"));
    expect(bewertung()).toBe("Gewusst: 0 · Nochmal: 0");

    klick(urteil("a", "gewusst"));
    klick(deckel("a"));
    klick(deckel("a"));
    expect(bewertung()).toBe("Gewusst: 0 · Nochmal: 0");
  });

  it("covers only the tiles marked Nochmal, and nothing when there are none", () => {
    let s!: AbdeckSteuerung;
    const { test, urteil, klick, offen, bewertung } = bedienung();
    zeige(<Probe brettId="1" elemente={[A, B, C]} beiCommit={(neu) => (s = neu)} />);
    klick(test("schalter"));
    klick(test("brett-abdeck-alle-auf"));
    klick(urteil("a", "gewusst"));

    expect(test("brett-abdeck-nur-nochmal").disabled).toBe(true);
    act(() => s.nurNochmalAbdecken());
    expect(offen()).toEqual(["a", "b", "c"]);
    expect(bewertung()).toBe("Gewusst: 1 · Nochmal: 0");

    klick(urteil("b", "nochmal"));
    klick(test("brett-abdeck-nur-nochmal"));
    expect(offen()).toEqual(["a", "c"]);
    expect(bewertung()).toBe("Gewusst: 1 · Nochmal: 0");
    expect(test("brett-abdeck-nur-nochmal").disabled).toBe(true);
  });

  it("never commits the old board's state on a new board, even with equal tile ids", () => {
    const commits: { aktiv: boolean; aufgedeckt: number; nochmal: number }[] = [];
    const merke = (s: AbdeckSteuerung) =>
      commits.push({ aktiv: s.aktiv, aufgedeckt: s.anzahlAufgedeckt, nochmal: s.anzahlNochmal });
    const { test, deckel, urteil, klick, zaehler, bewertung } = bedienung();
    zeige(<Probe brettId="1" elemente={[A, B]} beiCommit={merke} />);
    klick(test("schalter"));
    klick(deckel("a"));
    klick(urteil("a", "nochmal"));

    commits.length = 0;
    zeige(<Probe brettId="2" elemente={[A]} beiCommit={merke} />);
    expect(commits.length).toBeGreaterThan(0);
    for (const c of commits) expect(c).toEqual({ aktiv: false, aufgedeckt: 0, nochmal: 0 });

    klick(test("schalter"));
    expect(zaehler()).toBe("0 / 1 aufgedeckt");
    expect(bewertung()).toBe("Gewusst: 0 · Nochmal: 0");
    zeige(<Probe brettId="1" elemente={[A, B]} beiCommit={merke} />);
    expect(test("brett-abdeck-leiste")).toBeNull();
  });

  it("keeps the mode when only the tiles of the same board change", () => {
    const { test, deckel, klick, offen, zaehler } = bedienung();
    zeige(<Probe brettId="1" elemente={[A]} />);
    klick(test("schalter"));
    klick(deckel("a"));
    zeige(<Probe brettId="1" elemente={[A, B]} />);
    expect(offen()).toEqual(["a"]);
    expect(zaehler()).toBe("1 / 2 aufgedeckt");
  });

  it("isolates two boards with equal tile ids, even when one renders inside the other or is replaced", () => {
    const aussen = bedienung("1");
    const innen = bedienung("2");
    // The inner hook runs between the outer hook and the outer bar, so a shared context would mix them up.
    const beide = (schluessel: string) => (
      <StrictMode>
        <Probe brettId="1" elemente={[A, B]} dazwischen={<Probe key={schluessel} brettId="2" elemente={[A, B]} />} />
      </StrictMode>
    );
    zeige(beide("alt"));
    for (const seite of [aussen, innen]) {
      seite.klick(seite.test("schalter"));
      seite.klick(seite.deckel("a"));
    }
    aussen.klick(aussen.urteil("a", "nochmal"));
    innen.klick(innen.urteil("a", "gewusst"));
    zeige(beide("alt"));
    expect(aussen.bewertung()).toBe("Gewusst: 0 · Nochmal: 1");
    expect(aussen.urteil("a", "nochmal").getAttribute("aria-pressed")).toBe("true");
    expect(innen.bewertung()).toBe("Gewusst: 1 · Nochmal: 0");

    zeige(beide("neu"));
    expect(innen.test("brett-abdeck-leiste")).toBeNull();
    innen.klick(innen.test("schalter"));
    expect(innen.bewertung()).toBe("Gewusst: 0 · Nochmal: 0");
    expect(aussen.bewertung()).toBe("Gewusst: 0 · Nochmal: 1");
    innen.klick(innen.deckel("a"));
    aussen.klick(aussen.test("brett-abdeck-nur-nochmal"));
    expect(aussen.offen()).toEqual([]);
    expect(innen.offen()).toEqual(["a"]);
  });

  it("handles boards without coverable tiles", () => {
    const { test, klick, zaehler } = bedienung();
    for (const elemente of [[], [TITEL]]) {
      zeige(<Probe key={elemente.length} brettId="1" elemente={elemente} />);
      klick(test("schalter"));
      expect(zaehler()).toBe("0 / 0 aufgedeckt");
      for (const id of ["brett-abdeck-nur-nochmal", "brett-abdeck-alle-zu", "brett-abdeck-alle-auf"])
        expect(test(id).disabled).toBe(true);
      expect(kasten.querySelector("[data-abdeckung-fuer]")).toBeNull();
      klick(test("brett-abdeck-beenden"));
      expect(test("brett-abdeck-leiste")).toBeNull();
    }
  });

  it("stops counting a removed tile, down to an empty board", () => {
    const { test, urteil, klick, zaehler, bewertung } = bedienung();
    zeige(<Probe brettId="1" elemente={[A, B]} />);
    klick(test("schalter"));
    klick(test("brett-abdeck-alle-auf"));
    klick(urteil("a", "nochmal"));

    zeige(<Probe brettId="1" elemente={[B]} />);
    expect(zaehler()).toBe("1 / 1 aufgedeckt");
    expect(bewertung()).toBe("Gewusst: 0 · Nochmal: 0");
    expect(test("brett-abdeck-nur-nochmal").disabled).toBe(true);

    zeige(<Probe brettId="1" elemente={[]} />);
    expect(zaehler()).toBe("0 / 0 aufgedeckt");
    klick(test("brett-abdeck-beenden"));
    expect(test("brett-abdeck-leiste")).toBeNull();
  });

  it("never leaves a rating on a covered tile when a removed tile returns after Alle aufdecken", () => {
    const { test, deckel, urteil, klick, offen, bewertung } = bedienung();
    zeige(<Probe brettId="1" elemente={[A, B]} />);
    klick(test("schalter"));
    klick(deckel("a"));
    klick(urteil("a", "nochmal"));

    zeige(<Probe brettId="1" elemente={[B]} />);
    klick(test("brett-abdeck-alle-auf"));
    zeige(<Probe brettId="1" elemente={[A, B]} />); // undo brings the tile back
    expect(bewertung()).toBe("Gewusst: 0 · Nochmal: 1");
    expect(offen()).toEqual(["a", "b"]);
  });

  it("lets the controls of an open tile grow from its lower edge towards the middle of the board", () => {
    const kisten = new Map([
      ["a", { x: 0, y: 10, b: 100, h: 50 }],
      ["b", { x: 700, y: 10, b: 100, h: 50 }],
    ]);
    zeige(
      <AbdeckEbene elemente={[A, B]} kisten={kisten} aufgedeckt={new Set(["a", "b"])} onUmschalten={() => {}} />,
    );
    const lage = [...kasten.querySelectorAll<HTMLElement>(".brett-abdeckung-gruppe")].map((g) => [
      g.classList.contains("rechts"),
      g.style.left,
      g.style.top,
    ]);
    expect(lage).toEqual([
      [false, "0px", "60px"],
      [true, "800px", "60px"],
    ]);
  });

  it("is operable by keyboard: Enter/Space reveal and rate, g/n rate, shortcuts with modifiers pass through", () => {
    const { test, deckel, urteil, klick, offen, bewertung } = bedienung();
    zeige(<Probe brettId="1" elemente={[A, B]} />);
    klick(test("schalter"));

    expect(taste(deckel("a"), "g")).toBe(false); // covered: nothing to rate
    expect(taste(deckel("a"), "Enter")).toBe(true);
    expect(taste(deckel("b"), " ")).toBe(true);
    expect(offen()).toEqual(["a", "b"]);

    expect(taste(deckel("a"), "G")).toBe(true);
    expect(taste(deckel("b"), "n")).toBe(true);
    expect(bewertung()).toBe("Gewusst: 1 · Nochmal: 1");
    for (const mod of ["ctrlKey", "metaKey", "altKey"]) expect(taste(deckel("a"), "n", { [mod]: true })).toBe(false);
    expect(taste(deckel("a"), "x")).toBe(false);
    expect(bewertung()).toBe("Gewusst: 1 · Nochmal: 1");

    taste(urteil("a", "nochmal"), "Enter");
    taste(urteil("b", "gewusst"), " ");
    expect(urteil("a", "nochmal").getAttribute("aria-pressed")).toBe("true");
    expect(urteil("b", "gewusst").getAttribute("aria-pressed")).toBe("true");
    taste(deckel("a"), "Enter");
    expect(offen()).toEqual(["b"]);
  });
});
