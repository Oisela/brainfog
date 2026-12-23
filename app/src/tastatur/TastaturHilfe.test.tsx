// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Dialog } from "../design/Dialog";
import kuerzelDaten from "../layout/kuerzel.json";
import { findeKuerzelKonflikte, type KuerzelEintrag } from "./kuerzelSchutz";
import { istHilfeTaste, TASTATUR_GRUPPEN, TastaturHilfe } from "./TastaturHilfe";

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
    expect(alleTasten).toContain("Strg+Umschalt+M");
    expect(alleTasten).toContain("S / M / R / V / L");
  });
});
