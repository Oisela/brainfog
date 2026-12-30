// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Dialog } from "../design/Dialog";
import kuerzelDaten from "../layout/kuerzel.json";
import { findeKuerzelKonflikte, type KuerzelEintrag } from "./kuerzelSchutz";
import { setzeAppSprache } from "../einstellungen/appSprache";
import { istHilfeTaste, lokalisiereTaste, TASTATUR_GRUPPEN, tastaturGruppen, TastaturHilfe } from "./TastaturHilfe";

const tastaturCss = readFileSync("src/tastatur/TastaturHilfe.css", "utf8");
const tokensCss = readFileSync("src/design/tokens.css", "utf8");

function regelBlock(css: string, selektor: string): string {
  const escaped = selektor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const bloecke = [...css.matchAll(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`, "g"))].map((m) => m[1]);
  if (bloecke.length === 0) throw new Error(`Regel nicht gefunden: ${selektor}`);
  return bloecke.join("\n");
}

function tokenPx(block: string, name: string): number {
  const treffer = new RegExp(`${name}:\\s*([0-9.]+)px;`).exec(block);
  if (!treffer) throw new Error(`Token nicht gefunden: ${name}`);
  return Number(treffer[1]);
}

function berechneCssPx(ausdruck: string, vw: number, tokens: Record<string, number>): number {
  const ersetzt = ausdruck
    .replace(/var\((--[\w-]+)\)/g, (_, name: string) => {
      if (!(name in tokens)) throw new Error(`Unbekanntes Token: ${name}`);
      return `${tokens[name]}`;
    })
    .replace(/100vw/g, `${vw}`)
    .replace(/min\(/g, "Math.min(")
    .replace(/max\(/g, "Math.max(")
    .replace(/calc\(/g, "(")
    .replace(/px/g, "");
  return Function(`"use strict"; return (${ersetzt});`)() as number;
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("TastaturHilfe", () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
    document.body.innerHTML = "";
  });

  async function zeige(ui: React.ReactNode) {
    await act(async () => root.render(ui));
  }

  async function sendeTaste(
    ziel: EventTarget,
    key: string,
    init: KeyboardEventInit = {},
  ): Promise<KeyboardEvent> {
    const e = new KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
      composed: true,
      ...init,
    });
    await act(async () => {
      ziel.dispatchEvent(e);
    });
    return e;
  }

  const findeDialog = () => document.body.querySelector<HTMLElement>('[role="dialog"].tastatur-hilfe');

  it("opens on '?' (with Shift as on DE/EN layouts) with accessible dialog attributes and toggles closed on '?'", async () => {
    await zeige(<TastaturHilfe />);
    expect(findeDialog()).toBeNull();

    const e = await sendeTaste(window, "?", { shiftKey: true });
    expect(e.defaultPrevented).toBe(true);

    const dialog = findeDialog();
    expect(dialog).not.toBeNull();
    expect(dialog?.getAttribute("aria-modal")).toBe("true");
    const labelId = dialog?.getAttribute("aria-labelledby");
    expect(labelId).toBeTruthy();
    expect(document.getElementById(labelId!)?.textContent).toContain("Tastaturkürzel");

    await sendeTaste(window, "?", { shiftKey: true });
    expect(findeDialog()).toBeNull();
  });

  it("suppresses '?' inside input, textarea, select, contenteditable and CodeMirror (.cm-editor)", async () => {
    await zeige(
      <div>
        <input type="text" data-testid="inp" />
        <textarea data-testid="ta" />
        <select data-testid="sel">
          <option value="a">A</option>
        </select>
        <div contentEditable="true" data-testid="ce" />
        <div className="cm-editor">
          <div className="cm-content" data-testid="cm" />
        </div>
        <TastaturHilfe />
      </div>,
    );

    for (const id of ["inp", "ta", "sel", "ce", "cm"]) {
      const el = box.querySelector(`[data-testid="${id}"]`)!;
      const e = await sendeTaste(el, "?", { shiftKey: true });
      expect(e.defaultPrevented, `sollte in ${id} nicht abfangen`).toBe(false);
      expect(findeDialog(), `sollte in ${id} geschlossen bleiben`).toBeNull();
    }
  });

  it("ignores '?' with Ctrl, Meta, Alt, AltGr, repeat or IME composition", async () => {
    await zeige(<TastaturHilfe />);

    await sendeTaste(window, "?", { ctrlKey: true, shiftKey: true });
    await sendeTaste(window, "?", { metaKey: true, shiftKey: true });
    await sendeTaste(window, "?", { altKey: true, shiftKey: true });
    await sendeTaste(window, "?", { ctrlKey: true, altKey: true });
    await sendeTaste(window, "?", { shiftKey: true, repeat: true });
    await sendeTaste(window, "?", { shiftKey: true, isComposing: true });
    expect(findeDialog()).toBeNull();

    expect(
      istHilfeTaste({
        key: "?",
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        getModifierState: (m) => m === "AltGraph",
      }),
    ).toBe(false);
  });

  it("does not open when another modal dialog is already open", async () => {
    await zeige(
      <>
        <Dialog label="Anderer Dialog">
          <button type="button">OK</button>
        </Dialog>
        <TastaturHilfe />
      </>,
    );

    await sendeTaste(window, "?", { shiftKey: true });
    expect(findeDialog()).toBeNull();
  });

  it("closes on Esc and restores focus to the previously focused element", async () => {
    await zeige(
      <div>
        <button type="button" data-testid="ausloeser">
          Auslöser
        </button>
        <TastaturHilfe />
      </div>,
    );

    const knopf = box.querySelector<HTMLButtonElement>('[data-testid="ausloeser"]')!;
    knopf.focus();
    expect(document.activeElement).toBe(knopf);

    await sendeTaste(window, "?", { shiftKey: true });
    const dialog = findeDialog();
    expect(dialog).not.toBeNull();
    expect(dialog?.contains(document.activeElement)).toBe(true);

    await sendeTaste(window, "Escape");
    expect(findeDialog()).toBeNull();
    expect(document.activeElement).toBe(knopf);
  });

  it("closes via close button and via backdrop click", async () => {
    await zeige(<TastaturHilfe />);

    await sendeTaste(window, "?", { shiftKey: true });
    const zuKnopf = findeDialog()?.querySelector<HTMLButtonElement>('button[aria-label="Tastaturkürzel schließen"]');
    expect(zuKnopf).not.toBeNull();
    await act(async () => {
      zuKnopf!.click();
    });
    expect(findeDialog()).toBeNull();

    await sendeTaste(window, "?", { shiftKey: true });
    const schleier = document.body.querySelector<HTMLElement>('[data-testid="dialog-schleier"]');
    expect(schleier).not.toBeNull();
    await act(async () => {
      schleier!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    });
    expect(findeDialog()).toBeNull();
  });

  it("has no duplicate shortcuts within any group and no conflict for '?' with existing shortcuts", () => {
    for (const gruppe of TASTATUR_GRUPPEN) {
      const gesehen = new Set<string>();
      for (const eintrag of gruppe.eintraege) {
        const key = eintrag.taste.toLowerCase();
        expect(gesehen.has(key), `Doppeltes Kürzel ${eintrag.taste} in ${gruppe.id}`).toBe(false);
        gesehen.add(key);
      }
    }

    const registriert: KuerzelEintrag[] = [
      { id: "tastatur-hilfe", kontext: "global", taste: "?", beschreibung: "Tastaturkürzel-Übersicht" },
      ...kuerzelDaten.eintraege.map((e, i) => ({
        id: `k-${i}`,
        kontext: e.gruppe === "global" || e.gruppe === "navigation" ? "global" : e.gruppe,
        taste: e.taste,
        beschreibung: e.beschreibung,
      })),
    ];

    const fragezeichenKonflikte = findeKuerzelKonflikte(registriert).filter(
      (k) => k.erster.id === "tastatur-hilfe" || k.zweiter.id === "tastatur-hilfe",
    );
    expect(fragezeichenKonflikte).toEqual([]);

    const alleTasten = TASTATUR_GRUPPEN.flatMap((g) => g.eintraege.map((e) => e.taste));
    expect(alleTasten).toContain("?");
    expect(alleTasten).toContain("Alt+Z");
    expect(alleTasten).toContain("Alt+T");
    expect(alleTasten).toContain("Alt+D");
    expect(alleTasten).toContain("Alt+C");
    expect(alleTasten).toContain("Strg+Umschalt+M");
    expect(alleTasten).toContain("S / M / R / V / L");
    expect(alleTasten).toContain("Strg+Z");
    expect(alleTasten).toContain("Strg+Y / Strg+Umschalt+Z");
    expect(alleTasten).toContain("Strg+S");
    expect(alleTasten).toContain("Strg+Enter");
    expect(alleTasten).toContain("U / L");

    // Single source of truth: whiteboard and notizen groups are loaded from kuerzel.json (#3024).
    const wbJson = kuerzelDaten.eintraege.filter((e) => e.gruppe === "whiteboard").map((e) => e.taste);
    const notizJson = kuerzelDaten.eintraege.filter((e) => e.gruppe === "notizen").map((e) => e.taste);
    expect(wbJson.length).toBeGreaterThan(0);
    expect(notizJson.length).toBeGreaterThan(0);
    expect(TASTATUR_GRUPPEN.find((g) => g.id === "whiteboard")?.eintraege.map((e) => e.taste)).toEqual(wbJson);
    expect(TASTATUR_GRUPPEN.find((g) => g.id === "notizen")?.eintraege.map((e) => e.taste)).toEqual(notizJson);
  });

  it("keeps .tastatur-hilfe clear of the floating feedback button at 800x720, 1280x720 and 1920x1080 (#2819)", () => {
    const dialogRegel = regelBlock(tastaturCss, ".tastatur-hilfe");
    const widthExpr = /(?:^|\n)\s*width:\s*([^;]+);/.exec(dialogRegel)?.[1]?.trim();
    const maxWidthExpr = /(?:^|\n)\s*max-width:\s*([^;]+);/.exec(dialogRegel)?.[1]?.trim();
    expect(widthExpr).toBeTruthy();
    expect(maxWidthExpr).toBe(widthExpr);

    const rootBlock = regelBlock(tokensCss, ":root");
    const kompaktBlock = regelBlock(tokensCss, ':root[data-dichte="kompakt"]');
    const normalTokens = {
      "--s2": tokenPx(rootBlock, "--s2"),
      "--s4": tokenPx(rootBlock, "--s4"),
      "--knopf-h": tokenPx(rootBlock, "--knopf-h"),
    };
    const kompaktTokens = {
      "--s2": tokenPx(kompaktBlock, "--s2"),
      "--s4": tokenPx(kompaktBlock, "--s4"),
      "--knopf-h": tokenPx(kompaktBlock, "--knopf-h"),
    };

    for (const [dichte, tokens] of [
      ["normal", normalTokens],
      ["kompakt", kompaktTokens],
    ] as const) {
      for (const vw of [800, 1280, 1920]) {
        const breite = berechneCssPx(widthExpr!, vw, tokens);
        const dialogRechts = (vw + breite) / 2;
        const feedbackLinks = vw - tokens["--s4"] - tokens["--knopf-h"];
        expect(
          dialogRechts,
          `${dichte} @ ${vw}px: Dialog rechts (${dialogRechts}) überlappt Feedback-Symbol links (${feedbackLinks})`,
        ).toBeLessThanOrEqual(feedbackLinks - tokens["--s2"]);

        if (vw >= 1280) {
          expect(breite, `${dichte} @ ${vw}px sollte volle Breite behalten`).toBe(760);
        }
      }
    }
  });

  it("localizes dialog labels, groups, descriptions and key names in EN mode", async () => {
    expect(lokalisiereTaste("Strg+Umschalt+Eingabe", "en")).toBe("Ctrl+Shift+Enter");
    expect(lokalisiereTaste("Leertaste / Pfeiltasten / Entf", "en")).toBe("Space / Arrow keys / Del");
    const enGruppen = tastaturGruppen("en");
    expect(enGruppen.map((g) => g.titel)).toEqual([
      "General & Stage",
      "Navigation",
      "Tutor",
      "Whiteboard",
      "Notes",
      "Lesson",
      "Review",
    ]);
    // Every shortcut in EN mode must have no German modifier names left.
    for (const g of enGruppen) {
      for (const e of g.eintraege) {
        expect(e.taste).not.toMatch(/\b(Strg|Umschalt|Eingabe|Leertaste|Pfeiltasten|Entf)\b/);
      }
    }

    setzeAppSprache("en");
    try {
      await zeige(<TastaturHilfe initialOffen />);
      const dialog = findeDialog()!;
      expect(dialog.querySelector(".tastatur-hilfe-titel")?.textContent).toBe("Keyboard shortcuts");
      expect(dialog.querySelector(".tastatur-hilfe-hinweis")?.textContent).toBe("Close with ? or Esc");
      const zu = dialog.querySelector<HTMLButtonElement>(".tastatur-hilfe-zu")!;
      expect(zu.textContent).toBe("Close");
      expect(zu.getAttribute("aria-label")).toBe("Close keyboard shortcuts");
      const tasten = [...dialog.querySelectorAll(".tastatur-hilfe-taste kbd")].map((k) => k.textContent);
      expect(tasten).toContain("Ctrl+Shift+F");
      expect(tasten).toContain("Space / Enter");
      expect(tasten).toContain("Arrow keys");
      expect(tasten).toContain("Ctrl+D / Del");
      const texte = [...dialog.querySelectorAll(".tastatur-hilfe-text")].map((t) => t.textContent);
      expect(texte).toContain("Toggle focus mode");
      expect(texte).toContain("Open Settings");
    } finally {
      setzeAppSprache("de");
    }
  });
});
