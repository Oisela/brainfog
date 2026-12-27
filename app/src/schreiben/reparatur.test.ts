// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import type { SchreibMarke } from "../../../typen/SchreibMarke";
import {
  KLASSE,
  STANDARD_TASTE,
  bestaetigtMit,
  bestaetigungOk,
  heimNach,
  hinweisFuer,
  hinweisStufe,
  inReparatur,
  istSprung,
  merkeHinweisStufe,
  merkeSchweizerSs,
  merkeSprungTaste,
  neueReparatur,
  reparaturErgebnis,
  reparaturText,
  schweizerSs,
  sprungTaste,
  tasteErlaubt,
} from "./reparatur";

// The draft's tests (docs/entwurf/v0.8.30/schreib-coach/logic.test.mjs, "repair"), same cases.
const marke = (m: Partial<SchreibMarke> & { start: number; end: number }): SchreibMarke => ({
  word: "",
  art: "wort",
  frage: "",
  right: "",
  ...m,
});

describe("repair", () => {
  it("right on the first try, cursor back with length change", () => {
    const t = "Die Zeit mit der Stopuhr gemessen. Danach";
    const rep = neueReparatur(marke({ word: "Stopuhr", right: "Stoppuhr", start: 17, end: 24 }), t.length, t.length);
    expect(hinweisFuer(rep)).toBeNull();
    expect(reparaturErgebnis(rep, "Stopp")).toBeNull();
    expect(reparaturErgebnis(rep, "Stoppuhr")).toEqual({ done: true, home: t.length + 1, withHint: false });
  });

  it("a wrong confirm is a miss, the solution only after it, then solved with it", () => {
    const rep = neueReparatur(marke({ word: "gemesen", right: "gemessen", start: 36, end: 43 }), 44, 44);
    const miss = reparaturErgebnis(rep, "gemeßen", false)!;
    expect(miss.done).toBe(false);
    if (miss.done) return;
    expect(hinweisFuer(miss.rep)).toEqual({ text: "gemessen", frage: false });
    expect(miss.rep.typed).toBe(false);
    expect(reparaturErgebnis(miss.rep, "gemessen")).toEqual({ done: true, home: 45, withHint: true });
  });

  it("another correct word counts as done", () => {
    const rep = neueReparatur(marke({ word: "dan", right: "dann", start: 4, end: 7 }), 20, 20);
    expect(reparaturErgebnis(rep, "denn", true)).toEqual({ done: true, home: 21, withHint: false });
  });

  it("home before the word does not move", () => {
    const m = marke({ word: "dan", right: "dann", start: 10, end: 13 });
    expect(heimNach(neueReparatur(m, 2, 20), 4)).toBe(2);
    expect(heimNach(neueReparatur(m, 13, 20), 4)).toBe(14);
  });

  it("jump on after a miss: home is corrected by the left word's length change", () => {
    const r1 = reparaturErgebnis(neueReparatur(marke({ word: "gemesen", right: "gemessen", start: 36, end: 43 }), 48, 48), "gemesn", false)!;
    if (r1.done) throw new Error("no miss");
    const r2 = neueReparatur(marke({ word: "Stopuhr", right: "Stoppuhr", start: 28, end: 35 }), heimNach(r1.rep, "gemesn".length), 47);
    expect(reparaturErgebnis(r2, "Stoppuhr")).toMatchObject({ home: 48 });
  });

  it("a mark without a solution shows none, even after a miss", () => {
    const rep = neueReparatur(marke({ word: "Xyzq", right: "", start: 0, end: 4 }), 4, 4);
    expect(reparaturErgebnis(rep, "")).toBeNull();
    const miss = reparaturErgebnis(rep, "Xyz", false)!;
    expect(miss.done).toBe(false);
    if (!miss.done) expect(hinweisFuer(miss.rep)).toBeNull();
  });
});

describe("punctuation and grammar", () => {
  const t = "Ich glaube das ist gut. ";
  const komma = marke({ start: 4, end: 14, word: "glaube das", art: "komma", frage: "Hier fehlt ein Satzzeichen.", right: "glaube, das" });

  it("three kinds of marks", () => {
    const arten = ["wort", "komma", "zeichen", "gross", "grammatik", "satz"] as const;
    expect(arten.map((a) => KLASSE[a])).toEqual(["falsch", "zeichen", "zeichen", "grammatik", "grammatik", "grammatik"]);
  });

  it("show the hint at once as set, never the solution; spelling shows nothing first", () => {
    const rep = neueReparatur(komma, 24, 24);
    expect(hinweisFuer(rep)).toEqual({ text: "Satzzeichen", frage: true });
    expect(hinweisFuer(rep, "genau")).toEqual({ text: "Komma", frage: true });
    expect(hinweisFuer(rep, "frage")).toEqual({ text: "Hier fehlt ein Satzzeichen.", frage: true });
    expect(hinweisFuer(rep, "aus")).toBeNull();
    expect(hinweisFuer(neueReparatur(marke({ start: 0, end: 3, word: "dan", right: "dann" }), 9, 9))).toBeNull();
  });

  it("the spot grows with typing, space and comma type, only Enter confirms", () => {
    const rep = neueReparatur(komma, t.length, t.length);
    expect(bestaetigtMit(rep, " ") || bestaetigtMit(rep, ",") || bestaetigtMit(rep, ".")).toBe(false);
    expect(bestaetigtMit(rep, "Enter")).toBe(true);
    expect(bestaetigtMit(neueReparatur(marke({ start: 0, end: 3 }), 3, 3), " ")).toBe(true);
    const t2 = "Ich glaube, das ist gut. ";
    expect(reparaturText(rep, t2)).toBe("glaube, das");
    expect(reparaturText(rep, "Ich gl ist gut. ")).toBe("gl");
    expect(inReparatur(rep, t2, 11, 11)).toBe(true);
    expect(inReparatur(rep, t2, 20, 20)).toBe(false);
    expect(reparaturErgebnis(rep, reparaturText(rep, t2))).toEqual({ done: true, home: t2.length, withHint: false });
  });

  it("confirm: no mark of the same kind left at the spot is done, else a miss with the solution", () => {
    const rep = neueReparatur(komma, t.length, t.length);
    const at = (start: number, end: number, art: SchreibMarke["art"]) => marke({ start, end, art });
    expect(bestaetigungOk(rep, [at(4, 14, "zeichen")], t)).toBe(false);
    expect(bestaetigungOk(rep, [at(4, 10, "wort"), at(19, 22, "komma")], t)).toBe(true);
    const miss = reparaturErgebnis(rep, "glaube das", false)!;
    if (!miss.done) expect(hinweisFuer(miss.rep)).toEqual({ text: "glaube, das", frage: false });
    expect(reparaturErgebnis(rep, "glaube; das", true)?.done).toBe(true);
    expect(reparaturErgebnis(rep, "", true)?.done).toBe(false);
  });

  it("typing outside the spot ends the repair", () => {
    const rep = neueReparatur(marke({ start: 8, end: 13, word: "gut .", art: "zeichen", right: "gut." }), 13, 13);
    expect(inReparatur(rep, "XDas ist gut .", 1, 1)).toBe(false);
    expect(inReparatur(rep, "Das ist gutt .", 12, 12)).toBe(true);
  });
});

describe("settings", () => {
  beforeEach(() => localStorage.clear());

  it("jump key: the key left of 1 by default, keys that type or move are refused", () => {
    expect(sprungTaste()).toEqual(STANDARD_TASTE);
    expect(tasteErlaubt("Backquote") && tasteErlaubt("F2")).toBe(true);
    for (const c of ["Tab", "Enter", "Space", "Backspace", "ArrowLeft", "KeyA", "Digit1", "ShiftLeft", "Escape"]) {
      expect(tasteErlaubt(c), c).toBe(false);
    }
    // Letters and punctuation on other codes (German and Swiss layouts) are refused by the char.
    for (const [c, k] of [["BracketLeft", "ü"], ["Minus", "ß"], ["Period", "."], ["Comma", ","]]) {
      expect(tasteErlaubt(c, k), k).toBe(false);
    }
    for (const [c, k] of [["Backquote", "§"], ["Backquote", "^"], ["IntlBackslash", "<"], ["Backslash", "#"], ["F2", "F2"]]) {
      expect(tasteErlaubt(c, k), k).toBe(true);
    }
    // A stored key that types a letter is the default again.
    localStorage.setItem("lern.schreiben.sprungtaste", JSON.stringify({ code: "BracketLeft", label: "ü" }));
    expect(sprungTaste()).toEqual(STANDARD_TASTE);
    merkeSprungTaste({ code: "F2", label: "F2" });
    expect(sprungTaste()).toEqual({ code: "F2", label: "F2" });
    localStorage.setItem("lern.schreiben.sprungtaste", "kaputt");
    expect(sprungTaste()).toEqual(STANDARD_TASTE);
  });

  it("the jump key by code or by the typed char, never with Ctrl, Alt, Meta or AltGr (#2466)", () => {
    const k = (code: string, key: string, ctrlKey = false) => ({ code, key, ctrlKey, metaKey: false, altKey: false });
    expect(istSprung(k("Backquote", "^"), STANDARD_TASTE)).toBe(true);
    expect(istSprung(k("IntlBackslash", "§"), STANDARD_TASTE)).toBe(true);
    expect(istSprung(k("Backquote", "§", true), STANDARD_TASTE)).toBe(false);
    expect(istSprung({ code: "IntlBackslash", key: "|", ctrlKey: true, metaKey: false, altKey: true }, { code: "IntlBackslash", label: "<" })).toBe(false);
    expect(
      istSprung(
        { code: "IntlBackslash", key: "|", ctrlKey: false, metaKey: false, altKey: false, getModifierState: (m: string) => m === "AltGraph" },
        { code: "IntlBackslash", label: "<" },
      ),
    ).toBe(false);
    expect(istSprung(k("KeyA", "a"), STANDARD_TASTE)).toBe(false);
  });

  it("normalizes dead-key labels and never matches unrelated dead keys in istSprung (#3024)", () => {
    localStorage.setItem("lern.schreiben.sprungtaste", JSON.stringify({ code: "Backquote", label: "Dead" }));
    expect(sprungTaste()).toEqual({ code: "Backquote", label: "^" });
    expect(istSprung({ code: "Equal", key: "Dead", ctrlKey: false, metaKey: false, altKey: false }, { code: "Backquote", label: "Dead" })).toBe(false);
    expect(istSprung({ code: "Backquote", key: "Dead", ctrlKey: false, metaKey: false, altKey: false }, { code: "Backquote", label: "^" })).toBe(true);
  });

  it("hint level and spelling", () => {
    expect(hinweisStufe()).toBe("grob");
    merkeHinweisStufe("frage");
    expect(hinweisStufe()).toBe("frage");
    expect(schweizerSs()).toBe(false);
    merkeSchweizerSs(true);
    expect(schweizerSs()).toBe(true);
  });
});
