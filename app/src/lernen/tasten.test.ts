import { describe, expect, it } from "vitest";
import { istBedienelement, istTextfeld, spielerTaste, type TastenKontext } from "./tasten";

const kein = { ctrlKey: false, metaKey: false, shiftKey: false, altKey: false };
const imSchritt: TastenKontext = { phase: "schritt", imTextfeld: false, aufBedienelement: false, papier: false, pause: false, haengerZeile: false };

function taste(key: string, mehr: Partial<typeof kein & { repeat: boolean }> = {}) {
  return { key, ...kein, ...mehr };
}

describe("spielerTaste", () => {
  it("reveals with arrow right and space", () => {
    expect(spielerTaste(taste("ArrowRight"), imSchritt)).toEqual({ art: "weiter" });
    expect(spielerTaste(taste(" "), imSchritt)).toEqual({ art: "weiter" });
    expect(spielerTaste(taste(" "), { ...imSchritt, phase: "einleitung" })).toEqual({ art: "weiter" });
  });

  it("leaves space to a focused button and letters to a text field", () => {
    expect(spielerTaste(taste(" "), { ...imSchritt, aufBedienelement: true })).toBeNull();
    const feld = { ...imSchritt, imTextfeld: true };
    for (const k of ["h", "w", "p", " ", "ArrowRight", "1"]) expect(spielerTaste(taste(k), feld)).toBeNull();
    // In the field the same actions are on Alt.
    expect(spielerTaste(taste("h", { altKey: true }), feld)).toEqual({ art: "hinweis" });
    expect(spielerTaste(taste("W", { altKey: true }), feld)).toEqual({ art: "weiss_nicht" });
    expect(spielerTaste(taste("p", { altKey: true }), feld)).toEqual({ art: "papier" });
  });

  it("a slider and a select keep their keys like a text field, a summary keeps space", () => {
    const el = (tagName: string, type = "") => ({ tagName, type }) as unknown as Element;
    const kontext = (e: Element) => ({ ...imSchritt, imTextfeld: istTextfeld(e), aufBedienelement: istBedienelement(e) });
    for (const e of [el("INPUT", "range"), el("SELECT")]) {
      for (const k of ["ArrowRight", "h", "w", "p", " ", "1"]) expect(spielerTaste(taste(k), kontext(e))).toBeNull();
      expect(spielerTaste(taste("h", { altKey: true }), kontext(e))).toEqual({ art: "hinweis" });
    }
    expect(spielerTaste(taste(" "), kontext(el("SUMMARY")))).toBeNull();
    expect(spielerTaste(taste("ArrowRight"), kontext(el("SUMMARY")))).toEqual({ art: "weiter" });
    expect(istTextfeld(el("INPUT", "checkbox"))).toBe(false);
    expect(istBedienelement(el("INPUT", "checkbox"))).toBe(true);
  });

  it("H, W and P outside the field, digits choose options", () => {
    expect(spielerTaste(taste("H"), imSchritt)).toEqual({ art: "hinweis" });
    expect(spielerTaste(taste("w"), imSchritt)).toEqual({ art: "weiss_nicht" });
    expect(spielerTaste(taste("p"), imSchritt)).toEqual({ art: "papier" });
    expect(spielerTaste(taste("3"), imSchritt)).toEqual({ art: "option", nr: 2 });
  });

  it("Esc ends paper mode first, then leaves the step, outside a step it belongs to the shell", () => {
    expect(spielerTaste(taste("Escape"), { ...imSchritt, papier: true })).toEqual({ art: "papier" });
    expect(spielerTaste(taste("Escape"), imSchritt)).toEqual({ art: "ueberspringen" });
    // Also from inside the thinking field: Esc is always without penalty.
    expect(spielerTaste(taste("Escape"), { ...imSchritt, imTextfeld: true })).toEqual({ art: "ueberspringen" });
    expect(spielerTaste(taste("Escape"), { ...imSchritt, phase: "kernaussage" })).toBeNull();
  });

  it("paper mode and the break block every key except their way out", () => {
    const papier = { ...imSchritt, papier: true };
    const pause = { ...imSchritt, pause: true };
    const tasten = [
      taste(" "),
      taste("ArrowRight"),
      taste("h"),
      taste("w"),
      taste("2"),
      taste("h", { altKey: true }),
      taste("w", { altKey: true }),
      taste("1", { altKey: true }),
      taste("Enter", { ctrlKey: true }),
    ];
    for (const t of tasten) {
      expect(spielerTaste(t, papier)).toBeNull();
      expect(spielerTaste(t, pause)).toBeNull();
      expect(spielerTaste(t, { ...pause, haengerZeile: true })).toBeNull();
    }
    expect(spielerTaste(taste("p"), papier)).toEqual({ art: "papier" });
    expect(spielerTaste(taste("p", { altKey: true }), papier)).toEqual({ art: "papier" });
    expect(spielerTaste(taste("p"), pause)).toBeNull();
    expect(spielerTaste(taste("Escape"), pause)).toEqual({ art: "pause_ende" });
    expect(spielerTaste(taste("Escape", { ctrlKey: true }), pause)).toBeNull();
  });

  it("Alt+digit chooses in the Haenger line, also where `key` is no digit (Mac, AZERTY)", () => {
    const zeile = { ...imSchritt, haengerZeile: true };
    expect(spielerTaste(taste("1", { altKey: true }), zeile)).toEqual({ art: "haenger", wahl: "kleiner_machen" });
    const mac = { key: "¡", code: "Digit1", ...kein, altKey: true };
    expect(spielerTaste(mac, zeile)).toEqual({ art: "haenger", wahl: "kleiner_machen" });
    expect(spielerTaste({ ...mac, key: "&" }, zeile)).toEqual({ art: "haenger", wahl: "kleiner_machen" });
    // Without the line the same press does nothing.
    expect(spielerTaste(mac, imSchritt)).toBeNull();
  });

  it("ignores held keys and Ctrl shortcuts of the shell", () => {
    expect(spielerTaste(taste("ArrowRight", { repeat: true }), imSchritt)).toBeNull();
    expect(spielerTaste(taste("3", { ctrlKey: true }), imSchritt)).toBeNull();
    // Strg+Enter sends a choice; in a text field the field sends itself.
    expect(spielerTaste(taste("Enter", { ctrlKey: true }), imSchritt)).toEqual({ art: "abschicken" });
    expect(spielerTaste(taste("Enter", { ctrlKey: true }), { ...imSchritt, imTextfeld: true })).toBeNull();
    expect(spielerTaste(taste("Escape", { shiftKey: true }), imSchritt)).toBeNull();
  });

  it("never intercepts Windows AltGr (Ctrl+Alt) or AltGraph special characters (#2466)", () => {
    const zeile = { ...imSchritt, haengerZeile: true };
    for (const [key, code] of [
      ["@", "KeyQ"],
      ["€", "KeyE"],
      ["{", "Digit7"],
      ["[", "Digit8"],
      ["]", "Digit9"],
      ["}", "Digit0"],
      ["\\", "Minus"],
      ["~", "BracketRight"],
      ["|", "IntlBackslash"],
    ]) {
      expect(spielerTaste({ ...taste(key, { ctrlKey: true, altKey: true }), code }, zeile)).toBeNull();
      expect(
        spielerTaste(
          { ...taste(key), code, getModifierState: (m: string) => m === "AltGraph" },
          zeile,
        ),
      ).toBeNull();
    }
  });

  it("ignores IME composition events (#2683)", () => {
    const zeile = { ...imSchritt, haengerZeile: true };
    for (const ev of [
      { ...taste("h"), isComposing: true },
      { ...taste(" "), isComposing: true },
      { ...taste("ArrowRight"), isComposing: true },
      { ...taste("Escape"), isComposing: true },
      { ...taste("h", { altKey: true }), isComposing: true },
      { ...taste("Enter", { ctrlKey: true }), isComposing: true },
    ]) {
      expect(spielerTaste(ev, zeile)).toBeNull();
    }
  });
});
