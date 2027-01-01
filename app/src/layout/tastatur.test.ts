import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import ansichtenDaten from "./ansichten.json";
import kuerzelDaten from "./kuerzel.json";
import {
  aktionFuer,
  istAltGr,
  istImeKomposition,
  istLiveBlickMikroTaste,
  istLiveBlickSchauTaste,
  istLiveBlickStartTaste,
  istMarkeTaste,
  istTutorTaste,
  istZeigenTaste,
  verlaufSchritt,
  wendeAn,
  ZIFFERN,
  type ShellZustand,
  type Taste,
} from "./tastatur";

function taste(key: string, mods: Partial<Taste> = {}): Taste {
  return { key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods };
}

describe("istImeKomposition", () => {
  it("recognizes isComposing and the keyCode 229 fallback, on native and React events, and no normal key", () => {
    for (const [e, erwartet] of [
      [{ isComposing: true, keyCode: 13 }, true],
      [{ isComposing: false, keyCode: 229 }, true],
      [{ isComposing: false, keyCode: 13 }, false],
    ] as const) {
      expect(istImeKomposition(e)).toBe(erwartet);
      expect(istImeKomposition({ nativeEvent: e })).toBe(erwartet);
    }
  });
});

describe("aktionFuer", () => {
  it("recognizes Alt+K as the voice-feedback mark shortcut without using Alt+Shift (Windows layout switch) or conflicting with Alt+M / Ctrl+Shift+M (#2466)", () => {
    expect(istMarkeTaste(taste("k", { altKey: true }))).toBe(true);
    expect(istMarkeTaste(taste("K", { altKey: true }))).toBe(true);
    expect(istMarkeTaste({ ...taste("˚", { altKey: true }), code: "KeyK" })).toBe(true);
    expect(istMarkeTaste(taste("M", { altKey: true, shiftKey: true }))).toBe(false);
    expect(istMarkeTaste(taste("m", { altKey: true }))).toBe(false);
    expect(istMarkeTaste(taste("M", { ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(istMarkeTaste(taste("k", { altKey: true, ctrlKey: true }))).toBe(false);
    expect(istMarkeTaste(taste("k"))).toBe(false);
  });
  it("recognizes Ctrl+Alt+B, Ctrl+Alt+S, and Ctrl+Alt+M for Live-Blick without catching AltGraph special chars", () => {
    expect(istLiveBlickStartTaste(taste("b", { ctrlKey: true, altKey: true }))).toBe(true);
    expect(istLiveBlickStartTaste(taste("B", { ctrlKey: true, altKey: true }))).toBe(true);
    expect(istLiveBlickStartTaste(taste("b", { ctrlKey: true }))).toBe(false);
    expect(istLiveBlickStartTaste(taste("b", { ctrlKey: true, altKey: true, shiftKey: true }))).toBe(false);
    expect(istLiveBlickSchauTaste(taste("s", { ctrlKey: true, altKey: true }))).toBe(true);
    expect(istLiveBlickSchauTaste(taste("S", { ctrlKey: true, altKey: true }))).toBe(true);
    expect(istLiveBlickSchauTaste(taste("s", { altKey: true }))).toBe(false);
    expect(istLiveBlickSchauTaste(taste("ſ", { ctrlKey: true, altKey: true }))).toBe(false);
    expect(istLiveBlickSchauTaste(taste("@", { ctrlKey: true, altKey: true }))).toBe(false);
    expect(istLiveBlickMikroTaste(taste("m", { ctrlKey: true, altKey: true }))).toBe(true);
    expect(istLiveBlickMikroTaste(taste("M", { ctrlKey: true, altKey: true }))).toBe(true);
    expect(istLiveBlickMikroTaste(taste("m", { ctrlKey: true }))).toBe(false);
    expect(istLiveBlickMikroTaste(taste("µ", { ctrlKey: true, altKey: true }))).toBe(false);
    expect(
      istLiveBlickStartTaste({
        ...taste("b", { ctrlKey: true }),
        getModifierState: (m: string) => m === "AltGraph",
      }),
    ).toBe(false);
    expect(
      istLiveBlickSchauTaste({
        ...taste("s", { ctrlKey: true }),
        getModifierState: (m: string) => m === "AltGraph",
      }),
    ).toBe(false);
    expect(
      istLiveBlickMikroTaste({
        ...taste("m", { ctrlKey: true }),
        getModifierState: (m: string) => m === "AltGraph",
      }),
    ).toBe(false);
  });

  it("recognizes Alt+T as the tutor shortcut", () => {
    expect(istTutorTaste(taste("t", { altKey: true }))).toBe(true);
    expect(istTutorTaste(taste("T", { altKey: true }))).toBe(true);
    expect(istTutorTaste(taste("t"))).toBe(false);
    expect(istTutorTaste(taste("t", { altKey: true, ctrlKey: true }))).toBe(false);
  });
  it("knows the keys of the tutor window and respects QWERTZ layout", () => {
    expect(istZeigenTaste(taste("z", { altKey: true }))).toBe(true);
    expect(istZeigenTaste({ ...taste("Ω", { altKey: true }), code: "KeyZ" })).toBe(true);
    // On DE/AT/CH QWERTZ keyboards, physical KeyZ is the Y key: Alt+Y must not fire Alt+Z (#2466).
    expect(istZeigenTaste({ ...taste("y", { altKey: true }), code: "KeyZ" })).toBe(false);
    expect(istZeigenTaste(taste("z"))).toBe(false);
    expect(istZeigenTaste(taste("z", { altKey: true, ctrlKey: true }))).toBe(false);
    expect(verlaufSchritt(taste("ArrowUp", { altKey: true }))).toBe(-1);
    expect(verlaufSchritt(taste("ArrowDown", { altKey: true }))).toBe(1);
    expect(verlaufSchritt(taste("ArrowDown"))).toBeNull();
  });
  it("maps Ctrl+1..5 and Ctrl+9 to the places of the header", () => {
    expect(aktionFuer(taste("1", { ctrlKey: true }))).toEqual({ art: "ansicht", id: "heute" });
    expect(aktionFuer(taste("2", { ctrlKey: true }))).toEqual({ art: "ansicht", id: "tutor" });
    expect(aktionFuer(taste("3", { ctrlKey: true }))).toEqual({ art: "ansicht", id: "gehirn" });
    expect(aktionFuer(taste("4", { ctrlKey: true }))).toEqual({ art: "ansicht", id: "faecher" });
    expect(aktionFuer(taste("5", { ctrlKey: true }))).toEqual({ art: "ansicht", id: "dateien" });
    expect(aktionFuer(taste("9", { ctrlKey: true }))).toEqual({ art: "ansicht", id: "bau" });
  });

  it("leaves Ctrl+6/7/8 free", () => {
    expect(aktionFuer(taste("6", { ctrlKey: true }))).toBeNull();
    expect(aktionFuer(taste("7", { ctrlKey: true }))).toBeNull();
    expect(aktionFuer(taste("8", { ctrlKey: true }))).toBeNull();
  });

  it("leaves Alt+digit to the lesson (Hänger-Zeile)", () => {
    expect(aktionFuer(taste("1", { altKey: true }))).toBeNull();
  });

  it("opens settings with Ctrl+comma, also via Cmd", () => {
    expect(aktionFuer(taste(",", { metaKey: true }))).toEqual({ art: "ansicht", id: "einstellungen" });
  });

  it("toggles focus mode; Ctrl+B has no sidebar to fold any more", () => {
    expect(aktionFuer(taste("b", { ctrlKey: true }))).toBeNull();
    expect(aktionFuer(taste("F", { ctrlKey: true, shiftKey: true }))).toEqual({ art: "fokus" });
  });

  it("opens feedback with Ctrl+Shift+M, also via Cmd", () => {
    expect(aktionFuer(taste("M", { ctrlKey: true, shiftKey: true }))).toEqual({ art: "feedback" });
    expect(aktionFuer(taste("m", { metaKey: true, shiftKey: true }))).toEqual({ art: "feedback" });
    expect(aktionFuer(taste("m", { ctrlKey: true }))).toBeNull();
    expect(aktionFuer(taste("M", { ctrlKey: true, shiftKey: true, altKey: true }))).toBeNull();
  });

  it("opens the quick switcher of the notes with Ctrl+O, as in Obsidian", () => {
    expect(aktionFuer(taste("o", { ctrlKey: true }))).toEqual({ art: "wechsler" });
    expect(aktionFuer(taste("O", { metaKey: true }))).toEqual({ art: "wechsler" });
    expect(aktionFuer(taste("o", { ctrlKey: true, shiftKey: true }))).toBeNull();
  });

  it("opens the global command palette with Ctrl+K / Cmd+K without Shift or AltGr", () => {
    expect(aktionFuer(taste("k", { ctrlKey: true }))).toEqual({ art: "befehlspalette" });
    expect(aktionFuer(taste("K", { metaKey: true }))).toEqual({ art: "befehlspalette" });
    expect(aktionFuer(taste("k", { ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(aktionFuer(taste("k", { ctrlKey: true, altKey: true }))).toBeNull();
  });

  it("leaves focus mode with a bare Escape only", () => {
    expect(aktionFuer(taste("Escape"))).toEqual({ art: "fokusEnde" });
    expect(aktionFuer(taste("Escape", { shiftKey: true }))).toBeNull();
  });

  it("ignores plain typing and unknown combinations", () => {
    expect(aktionFuer(taste("1"))).toBeNull();
    expect(aktionFuer(taste("f", { ctrlKey: true }))).toBeNull();
    expect(aktionFuer(taste("1", { ctrlKey: true, altKey: true }))).toBeNull();
    expect(aktionFuer(taste("0", { ctrlKey: true }))).toBeNull();
  });

  it("detects Windows AltGr (Ctrl+Alt) and AltGraph and never intercepts DE/AT/CH special chars (#2466)", () => {
    const mitAltGraph = (key: string, mods: Partial<Taste> = {}): Taste => ({
      ...taste(key, mods),
      getModifierState: (m: string) => m === "AltGraph",
    });

    expect(istAltGr(taste("@", { ctrlKey: true, altKey: true }))).toBe(true);
    expect(istAltGr(mitAltGraph("@"))).toBe(true);
    expect(istAltGr(taste("AltGraph"))).toBe(true);
    expect(istAltGr(taste("o", { ctrlKey: true }))).toBe(false);
    expect(istAltGr(taste("t", { altKey: true }))).toBe(false);

    const sonderzeichen = ["@", "€", "{", "}", "[", "]", "\\", "~", "|", "µ"];
    for (const z of sonderzeichen) {
      const winAltGr = taste(z, { ctrlKey: true, altKey: true });
      const altGraph = mitAltGraph(z);
      for (const ev of [winAltGr, altGraph]) {
        expect(aktionFuer(ev)).toBeNull();
        expect(istTutorTaste(ev)).toBe(false);
        expect(istZeigenTaste(ev)).toBe(false);
        expect(istMarkeTaste(ev)).toBe(false);
        expect(verlaufSchritt(ev)).toBeNull();
      }
    }
    // Even if a browser reports AltGraph alongside a letter/digit key or Ctrl+Alt:
    expect(aktionFuer(mitAltGraph("1", { ctrlKey: true }))).toBeNull();
    expect(aktionFuer(mitAltGraph("o", { ctrlKey: true }))).toBeNull();
    expect(istTutorTaste(mitAltGraph("t", { ctrlKey: true, altKey: true }))).toBe(false);
    expect(istZeigenTaste(mitAltGraph("z", { ctrlKey: true, altKey: true }))).toBe(false);
    expect(istMarkeTaste(mitAltGraph("k", { ctrlKey: true, altKey: true }))).toBe(false);
  });
});

describe("wendeAn", () => {
  const basis: ShellZustand = { ansicht: "tutor", fokus: false, feedback: false };

  it("takes Ctrl+O from the browser without changing the shell, but not over an open feedback field", () => {
    expect(wendeAn({ art: "wechsler" }, basis)).toBe(basis);
    expect(wendeAn({ art: "wechsler" }, { ...basis, feedback: true })).toBeNull();
  });

  it("switches views and toggles focus", () => {
    expect(wendeAn({ art: "ansicht", id: "lernen" }, basis)?.ansicht).toBe("lernen");
    expect(wendeAn({ art: "fokus" }, { ...basis, fokus: true })?.fokus).toBe(false);
  });

  it("does not consume Escape outside focus mode", () => {
    expect(wendeAn({ art: "fokusEnde" }, basis)).toBeNull();
    expect(wendeAn({ art: "fokusEnde" }, { ...basis, fokus: true })).toEqual(basis);
  });

  it("opens feedback without touching the rest", () => {
    expect(wendeAn({ art: "feedback" }, basis)).toEqual({ ...basis, feedback: true });
    const fokus = { ...basis, fokus: true };
    expect(wendeAn({ art: "feedback" }, fokus)).toEqual({ ...fokus, feedback: true });
  });

  it("closes the open feedback with Esc and keeps focus mode", () => {
    const offen = { ...basis, fokus: true, feedback: true };
    expect(wendeAn({ art: "fokusEnde" }, offen)).toEqual({ ...offen, feedback: false });
  });

  it("lets the open feedback field own the keyboard", () => {
    const offen = { ...basis, fokus: true, feedback: true };
    expect(wendeAn({ art: "ansicht", id: "lernen" }, offen)).toBeNull();
    expect(wendeAn({ art: "fokus" }, offen)).toBeNull();
    expect(wendeAn({ art: "feedback" }, offen)).toBeNull();
  });
});

describe("App-Wissen Tastatur-Abgleich", () => {
  it("alle Kürzel aus ZIFFERN sind im App-Hilfe-Skill und Begleit-Prompt, kein unbelegtes Kürzel wie Strg+8", () => {
    const appHilfe = fs.readFileSync(
      path.resolve(__dirname, "../../../crates/lern-core/src/skills/app-hilfe.md"),
      "utf-8",
    );
    const tutorBegleitung = fs.readFileSync(
      path.resolve(__dirname, "../../../crates/lern-core/src/ki/tutor-begleitung.md"),
      "utf-8",
    );
    for (const [ziffer] of Object.entries(ZIFFERN)) {
      expect(appHilfe).toContain(`Strg+${ziffer}`);
    }
    expect(appHilfe).not.toContain("Strg+8");
    expect(appHilfe).not.toContain("Strg+B");
    for (const [ziffer] of Object.entries(ZIFFERN)) {
      expect(tutorBegleitung).toContain(`Strg+${ziffer}`);
    }
    expect(tutorBegleitung).not.toContain("Strg+8");
    expect(tutorBegleitung).not.toContain("Strg+B");
    expect(tutorBegleitung).toContain("Alt+T");
    expect(tutorBegleitung).toContain("Alt+D");
    expect(tutorBegleitung).toContain("Alt+G");
  });

  it("ansichten.json und kuerzel.json bleiben synchron mit ZIFFERN", () => {
    expect(ZIFFERN).toEqual(kuerzelDaten.ziffern);
    for (const [ziffer] of Object.entries(ZIFFERN)) {
      expect(kuerzelDaten.eintraege.some((e) => e.taste === `Strg+${ziffer}`)).toBe(true);
    }
    for (const ort of ansichtenDaten.orte) {
      if (ort.kuerzel) {
        expect(kuerzelDaten.eintraege.some((e) => e.taste === ort.kuerzel)).toBe(true);
      }
    }
  });
});
