// @vitest-environment happy-dom
import { EditorView } from "@codemirror/view";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BEISPIEL } from "../beispiel";
import "./Notiz";
import "../../notizen/SeitenEditor";
import { BrettAbspielen } from "../BrettAbspielen";
import { leereDateienCache } from "../flaeche";
import { DATEIEN_GEAENDERT } from "../../explorer/api";
import { dateiEditApi, sendeDateiEditEreignis } from "../../explorer/dateiEdit";
import { DATEI_OEFFNEN } from "../../explorer/oeffnen";
import { NavigationKontext, type Navigation } from "../../layout/navigation";
import { werkzeug } from "../werkzeug";
import type { BrettLiegend } from "../../../../typen/BrettLiegend";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri: () => false }));
vi.mock("../../ansichten/PdfFenster", () => ({
  PdfFenster: ({ datei, lesen }: { datei: string; lesen: () => Promise<ArrayBuffer> }) => (
    <button onClick={() => void lesen()}>{datei}</button>
  ),
}));

const NOTIZ = { kennung: "01JF0000000000000000000001", pfad: "Optik/Notiz.md", da: true };
const PDF = { kennung: "01JF0000000000000000000002", pfad: "Optik/blatt3.pdf", da: true };
const KARTE: BrettLiegend = { art: "notiz", id: "Karte", ziel: NOTIZ.kennung, x: 2, y: 2, b: 26, h: 14, wer: "ich" };
const STAND = { ...BEISPIEL, elemente: [KARTE] };
const aendern = async () => STAND;
const TEXT = "# Optik\n\n- Ein Versuch\n\n$x^2$\n\n[[blatt3.pdf]]";

let ort: HTMLDivElement;
let root: Root;
let text: string;
let notiz: typeof NOTIZ;
const karte = () => ort.querySelector<HTMLElement>('[data-id="Karte"]')!;
const editor = () => EditorView.findFromDOM(karte().querySelector(".cm-editor") as HTMLElement)!;
const raum = () => ort.querySelector(".brett-raum")!;
const rad = (ziel: Element) => {
  const e = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 50 });
  ziel.dispatchEvent(e);
  return e.defaultPrevented;
};
const waehle = () => act(async () => {
  for (const type of ["pointerdown", "pointerup"]) {
    karte().dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1 }));
  }
});

beforeEach(async () => {
  leereDateienCache();
  text = TEXT;
  notiz = { ...NOTIZ };
  invoke.mockReset().mockImplementation(async (befehl, args) => {
    if (befehl === "brett_kachel_datei") return ["vault", notiz];
    if (befehl === "brett_dateien") return [["vault", notiz], ["vault", PDF]];
    if (befehl === "dateien_text_lesen") return text;
    if (befehl === "brett_notiz_schreiben") {
      expect(args.vorher).toBe(text);
      text = args.text;
    }
    if (befehl === "dateien_verweis") return PDF.kennung;
    if (befehl === "dateien_verschieben") {
      notiz = { ...notiz, pfad: args.nach };
      return null;
    }
    return null;
  });
  werkzeug.leere();
  werkzeug.setze("schieben");
  ort = document.createElement("div");
  document.body.append(ort);
  root = createRoot(ort);
  await act(async () => root.render(<BrettAbspielen stand={STAND} aendern={aendern} />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  ort.remove();
});

it("setzt die Notiz, scrollt nach der Auswahl und speichert beim Verlassen des Editors", async () => {
  expect(ort.querySelector(".cm-h1")?.textContent).toBe("Optik");
  expect(karte().querySelector(".katex")).not.toBeNull();
  expect(karte().querySelector(".cm-listenpunkt")).not.toBeNull();
  expect(editor().state.readOnly).toBe(true);
  await act(async () => karte().querySelector(".cm-formel-bild")!.dispatchEvent(
    new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }),
  ));
  expect(karte().querySelector(".katex")).not.toBeNull();
  expect(karte().querySelector(".cm-quelle")).toBeNull();
  await act(async () => expect(rad(editor().contentDOM)).toBe(true));
  await waehle();
  await act(async () => expect(rad(editor().contentDOM)).toBe(false));

  await act(async () => ort.querySelector<HTMLButtonElement>('button[aria-label="Bearbeiten"]')!.click());
  expect(document.activeElement).toBe(editor().contentDOM);
  expect(editor().state.readOnly).toBe(false);
  await act(async () => editor().dispatch({ changes: { from: TEXT.length, insert: "\nEin neuer Satz." } }));
  await act(async () => raum().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 2 })));
  expect(editor().state.readOnly).toBe(true);
  expect(invoke).toHaveBeenCalledWith("brett_notiz_schreiben", {
    brett: STAND.id, kachel: KARTE.id, vorher: TEXT, text: TEXT + "\nEin neuer Satz.",
  });

  await act(async () => karte().dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
  expect(editor().state.readOnly).toBe(false);
  await act(async () => {
    const view = editor();
    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    // CodeMirror can consume Escape to clear a selection or close its completion menu.
    view.contentDOM.addEventListener("keydown", (e) => e.preventDefault(), { once: true });
    view.contentDOM.dispatchEvent(esc);
  });
  expect(editor().state.readOnly).toBe(true);
  expect(karte().querySelector(".cm-quelle")).toBeNull();
});

it("öffnet ein verlinktes PDF mit der Datei-Kennung aus demselben Vault", async () => {
  expect(karte().querySelector(".cm-verweis")?.textContent).toBe("blatt3.pdf");
  await act(async () => (karte().querySelector(".cm-verweis") as HTMLElement).click());
  const pdf = [...document.querySelectorAll("button")].find((el) => el.textContent === PDF.pfad)!;
  await act(async () => pdf.click());
  expect(invoke).toHaveBeenCalledWith("dateien_verweis", { vault: "vault", von: NOTIZ.kennung, ziel: "blatt3.pdf" });
  expect(invoke).toHaveBeenCalledWith("dateien_lesen", { vault: "vault", datei: PDF.kennung });
});

it("lädt ohne dateien_baum und benennt die Notiz-Kachel per Doppelklick auf den Namen um (#2403, #2404)", async () => {
  expect(invoke).not.toHaveBeenCalledWith("dateien_baum", expect.anything());
  const titel = () => karte().querySelector<HTMLElement>(".brett-notiz-name")!;
  expect(titel().textContent).toBe("Notiz.md");

  // Double-clicking the title opens inline rename input without unlocking the note editor.
  await act(async () => titel().dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
  expect(editor().state.readOnly).toBe(true);
  let feld = karte().querySelector<HTMLInputElement>('input[aria-label="Name der Notiz"]')!;
  expect(feld).not.toBeNull();
  expect(feld.value).toBe("Notiz");

  // Escape cancels without calling dateien_verschieben.
  await act(async () => {
    feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  });
  expect(karte().querySelector('input[aria-label="Name der Notiz"]')).toBeNull();
  expect(invoke).not.toHaveBeenCalledWith("dateien_verschieben", expect.anything());
  expect(titel().textContent).toBe("Notiz.md");

  // Enter saves with .md suffix in the same folder.
  await act(async () => titel().dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
  feld = karte().querySelector<HTMLInputElement>('input[aria-label="Name der Notiz"]')!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(feld, "Optik Grundlagen");
    feld.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  expect(invoke).toHaveBeenCalledWith("dateien_verschieben", {
    vault: "vault",
    datei: NOTIZ.kennung,
    nach: "Optik/Optik Grundlagen.md",
  });
  expect(titel().textContent).toBe("Optik Grundlagen.md");

  // Blur saves too when changed.
  await act(async () => titel().dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
  feld = karte().querySelector<HTMLInputElement>('input[aria-label="Name der Notiz"]')!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(feld, "Wellen.md");
    feld.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    feld.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
  expect(invoke).toHaveBeenCalledWith("dateien_verschieben", {
    vault: "vault",
    datei: NOTIZ.kennung,
    nach: "Optik/Wellen.md",
  });
  expect(titel().textContent).toBe("Wellen.md");
});

it("bricht Umbenennen mit Escape auch bei aktiver Bearbeitung ab und hält den Editor bei Fehler eingehängt", async () => {
  const titel = () => karte().querySelector<HTMLElement>(".brett-notiz-name")!;

  // Enter note edit mode (schreibt === true), then double-click the title to rename.
  await act(async () => karte().dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
  expect(editor().state.readOnly).toBe(false);

  await act(async () => titel().dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
  const feld = karte().querySelector<HTMLInputElement>('input[aria-label="Name der Notiz"]')!;
  expect(feld).not.toBeNull();
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(feld, "Falscher Entwurf");
    feld.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  });
  expect(karte().querySelector('input[aria-label="Name der Notiz"]')).toBeNull();
  expect(invoke).not.toHaveBeenCalledWith("dateien_verschieben", expect.anything());
  expect(titel().textContent).toBe("Notiz.md");

  // Failed rename reports an alert without unmounting MdDatei and clears on clicking the note.
  const altImpl = invoke.getMockImplementation()!;
  invoke.mockImplementation(async (befehl, args) => {
    if (befehl === "dateien_verschieben") throw "am Ziel liegt schon etwas";
    return altImpl(befehl, args);
  });
  await act(async () => titel().dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
  const feld2 = karte().querySelector<HTMLInputElement>('input[aria-label="Name der Notiz"]')!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(feld2, "Kollision");
    feld2.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    feld2.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  expect(karte().querySelector('[role="alert"]')?.textContent).toContain("am Ziel liegt schon etwas");
  expect(karte().querySelector(".cm-editor")).not.toBeNull();
  expect(karte().querySelector(".cm-h1")?.textContent).toBe("Optik");

  await act(async () => {
    karte().querySelector(".brett-notiz-scroll")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  });
  expect(karte().querySelector('[role="alert"]')).toBeNull();
});

it("schaltet den Schreib-Coach auf dem Whiteboard ein/aus und korrigiert direkt in Markdown-Kacheln (#2460)", async () => {
  localStorage.removeItem(`brett.coach.${STAND.id}`);
  vi.useFakeTimers();
  try {
    text = "# Optik\n\nEin Versuhc mit Licht.";
    const marke = { art: "wort", start: 13, end: 20, word: "Versuhc", right: "Versuch", reason: "Rechtschreibung", hint: "" };
    const altImpl = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (befehl, args) => {
      if (befehl === "schreiben_marken") {
        return { wortliste: true, fehler: null, marken: args.text.includes("Versuhc") ? [marke] : [] };
      }
      if (befehl === "schreiben_sprung") {
        return marke;
      }
      if (befehl === "schreiben_zaehlen") {
        return { words: 5, without_references: 5 };
      }
      return altImpl(befehl, args);
    });

    // Re-render with the misspelled text loaded in the tile.
    await act(async () => root.render(<BrettAbspielen key="coach" stand={STAND} aendern={aendern} />));
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });

    const schalter = () => ort.querySelector<HTMLButtonElement>('[data-testid="brett-coach-schalter"]')!;
    expect(schalter()).not.toBeNull();
    expect(schalter().getAttribute("aria-pressed")).toBe("false");
    expect(karte().querySelector('[data-testid="coach-zeile"]')).toBeNull();
    expect(invoke).not.toHaveBeenCalledWith("schreiben_marken", expect.anything());

    // Activate Schreib-Coach on the Whiteboard.
    await act(async () => schalter().click());
    expect(schalter().getAttribute("aria-pressed")).toBe("true");
    expect(localStorage.getItem(`brett.coach.${STAND.id}`)).toBe("an");
    expect(karte().querySelector('[data-testid="coach-zeile"]')).not.toBeNull();

    // Marks appear inside the tile's Markdown editor (`div[data-testid="notiz-editor"]`).
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    expect(invoke).toHaveBeenCalledWith("schreiben_marken", expect.objectContaining({ text }));
    const notizEditor = karte().querySelector<HTMLElement>('div[data-testid="notiz-editor"]')!;
    expect(notizEditor.querySelector(".schreib-falsch")?.textContent).toBe("Versuhc");

    // Clicking "Korrigieren" unlocks editing and jumps to the misspelled word.
    expect(editor().state.readOnly).toBe(true);
    const korrigieren = karte().querySelector<HTMLButtonElement>('[data-testid="coach-korrigieren"]')!;
    expect(korrigieren).not.toBeNull();
    await act(async () => korrigieren.click());
    expect(invoke).toHaveBeenCalledWith("schreiben_sprung", expect.objectContaining({ marken: [marke] }));
    expect(editor().state.readOnly).toBe(false);
    expect(notizEditor.querySelector(".schreib-dran")?.textContent).toBe("Versuhc");

    // Deactivate Schreib-Coach again: pointerdown outside leaves edit mode first, then click toggles off.
    await act(async () => {
      schalter().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    });
    await act(async () => schalter().click());
    expect(schalter().getAttribute("aria-pressed")).toBe("false");
    expect(localStorage.getItem(`brett.coach.${STAND.id}`)).toBe("aus");
    expect(karte().querySelector('[data-testid="coach-zeile"]')).toBeNull();
    expect(notizEditor.querySelector(".schreib-falsch")).toBeNull();
  } finally {
    vi.useRealTimers();
    localStorage.removeItem(`brett.coach.${STAND.id}`);
  }
});

it("fängt fehlende/leere Brett-ID beim Schreib-Coach-Schalter sauber ab (#2460)", async () => {
  localStorage.removeItem("brett.coach.");
  await act(async () => root.render(<BrettAbspielen key="ohne-id" stand={{ ...STAND, id: "" }} aendern={aendern} />));
  const schalter = ort.querySelector<HTMLButtonElement>('[data-testid="brett-coach-schalter"]')!;
  expect(schalter).not.toBeNull();
  expect(schalter.getAttribute("aria-pressed")).toBe("false");

  await act(async () => schalter.click());
  expect(schalter.getAttribute("aria-pressed")).toBe("true");
  expect(localStorage.getItem("brett.coach.")).toBeNull();
  expect(karte().querySelector('[data-testid="coach-zeile"]')).not.toBeNull();

  await act(async () => schalter.click());
  expect(schalter.getAttribute("aria-pressed")).toBe("false");
  expect(localStorage.getItem("brett.coach.")).toBeNull();
  expect(karte().querySelector('[data-testid="coach-zeile"]')).toBeNull();
});

it("mutiert und speichert schreibgeschützte Markdown-Kacheln in Stufe Schnell nicht (#2460)", async () => {
  localStorage.removeItem(`brett.coach.${STAND.id}`);
  vi.useFakeTimers();
  try {
    text = "# Optik\n\nEin Versuhc mit Licht.";
    const marke = { art: "wort", start: 13, end: 20, word: "Versuhc", right: "Versuch", reason: "Rechtschreibung", hint: "" };
    const altImpl = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (befehl, args) => {
      if (befehl === "schreiben_marken") return { wortliste: true, fehler: null, marken: args.text.includes("Versuhc") ? [marke] : [] };
      if (befehl === "schreiben_ki") return { gefragt: 0, kosten_usd: 0, fehler: null };
      if (befehl === "schreiben_zaehlen") return { words: 5, without_references: 5 };
      return altImpl(befehl, args);
    });

    await act(async () => root.render(<BrettAbspielen key="schnell-ro" stand={STAND} aendern={aendern} />));
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    await act(async () => ort.querySelector<HTMLButtonElement>('[data-testid="brett-coach-schalter"]')!.click());
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    expect(editor().state.readOnly).toBe(true);

    await act(async () => karte().querySelector<HTMLButtonElement>('[data-testid="coach-stufe-schnell"]')!.click());
    await act(async () => { await vi.advanceTimersByTimeAsync(3500); });
    expect(editor().state.doc.toString()).toBe(text);
    expect(invoke).not.toHaveBeenCalledWith("brett_notiz_schreiben", expect.anything());
  } finally {
    vi.useRealTimers();
    localStorage.removeItem(`brett.coach.${STAND.id}`);
  }
});

it("blendet Korrigieren/Schnell ohne aendern oder mit anderem Werkzeug aus und lässt keinen Reparatur-Hinweis stehen (#2460)", async () => {
  localStorage.removeItem(`brett.coach.${STAND.id}`);
  vi.useFakeTimers();
  try {
    text = "# Optik\n\nEin Versuhc mit Licht.";
    const marke = { art: "wort", start: 13, end: 20, word: "Versuhc", right: "Versuch", reason: "Rechtschreibung", hint: "" };
    const altImpl = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (befehl, args) => {
      if (befehl === "schreiben_marken") return { wortliste: true, fehler: null, marken: args.text.includes("Versuhc") ? [marke] : [] };
      if (befehl === "schreiben_zaehlen") return { words: 5, without_references: 5 };
      return altImpl(befehl, args);
    });

    // Without `aendern` (read-only board): marks show, editing actions are hidden, no repair tooltip.
    await act(async () => root.render(<BrettAbspielen key="ohne-aendern" stand={STAND} />));
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    await act(async () => ort.querySelector<HTMLButtonElement>('[data-testid="brett-coach-schalter"]')!.click());
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    expect(karte().querySelector(".schreib-falsch")?.textContent).toBe("Versuhc");
    expect(karte().querySelector('[data-testid="coach-korrigieren"]')).toBeNull();
    expect(karte().querySelector('[data-testid="coach-stufe-schnell"]')).toBeNull();
    expect(karte().querySelector('[data-testid="coach-marken"]')?.tagName).toBe("SPAN");
    expect(karte().querySelector(".schreib-tipp")).toBeNull();

    // Writable board, switch from "schnell" to another tool ("stift"): drops out of "schnell" and hides editing actions.
    await act(async () => root.render(<BrettAbspielen key="tool-wechsel" stand={STAND} aendern={aendern} />));
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    await act(async () => karte().querySelector<HTMLButtonElement>('[data-testid="coach-stufe-schnell"]')!.click());
    await act(async () => werkzeug.setze("stift"));
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    expect(karte().querySelector('[data-testid="coach-korrigieren"]')).toBeNull();
    expect(karte().querySelector('[data-testid="coach-stufe-schnell"]')).toBeNull();
    expect(karte().querySelector('[data-testid="coach-stufe-woerter"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(karte().querySelector(".schreib-tipp")).toBeNull();
  } finally {
    await act(async () => werkzeug.setze("schieben"));
    vi.useRealTimers();
    localStorage.removeItem(`brett.coach.${STAND.id}`);
  }
});

it("entriegelt die Kachel bei Korrigieren ohne Marke oder nach Abbruch nicht (#2460)", async () => {
  localStorage.removeItem(`brett.coach.${STAND.id}`);
  vi.useFakeTimers();
  try {
    text = "# Optik\n\nEin Versuch mit Licht.";
    let loeseSprung: ((v: unknown) => void) | null = null;
    let sprungModus: "null" | "spaet" = "null";
    const altImpl = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (befehl, args) => {
      if (befehl === "schreiben_marken") return { wortliste: true, fehler: null, marken: [] };
      if (befehl === "schreiben_sprung") {
        if (sprungModus === "null") return null;
        return await new Promise((resolve) => { loeseSprung = resolve; });
      }
      if (befehl === "schreiben_zaehlen") return { words: 5, without_references: 5 };
      return altImpl(befehl, args);
    });

    await act(async () => root.render(<BrettAbspielen key="kein-sprung" stand={STAND} aendern={aendern} />));
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    const schalter = () => ort.querySelector<HTMLButtonElement>('[data-testid="brett-coach-schalter"]')!;
    await act(async () => schalter().click());
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    expect(editor().state.readOnly).toBe(true);

    // No mark found: clicking Korrigieren keeps the tile locked.
    await act(async () => karte().querySelector<HTMLButtonElement>('[data-testid="coach-korrigieren"]')!.click());
    expect(invoke).toHaveBeenCalledWith("schreiben_sprung", expect.anything());
    expect(editor().state.readOnly).toBe(true);

    // Pending jump aborted by turning the coach off: resolving later must not unlock the tile.
    sprungModus = "spaet";
    await act(async () => karte().querySelector<HTMLButtonElement>('[data-testid="coach-korrigieren"]')!.click());
    await act(async () => schalter().click());
    expect(schalter().getAttribute("aria-pressed")).toBe("false");
    const marke = { art: "wort", start: 13, end: 20, word: "Versuch", right: "Versuch", reason: "", hint: "" };
    await act(async () => {
      loeseSprung?.(marke);
      await Promise.resolve();
    });
    expect(editor().state.readOnly).toBe(true);
  } finally {
    vi.useRealTimers();
    localStorage.removeItem(`brett.coach.${STAND.id}`);
  }
});

it("verwirft offene Reparatur-Hinweise bei Werkzeugwechsel auch während eines laufenden Sprungs (#2460)", async () => {
  localStorage.removeItem(`brett.coach.${STAND.id}`);
  vi.useFakeTimers();
  try {
    text = "# Optik\n\nEin Versuhc mit Licht.";
    const marke = { art: "wort", start: 13, end: 20, word: "Versuhc", right: "Versuch", reason: "Rechtschreibung", hint: "" };
    let loeseSprung: ((v: unknown) => void) | null = null;
    let sprungWartet = false;
    const altImpl = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (befehl, args) => {
      if (befehl === "schreiben_marken") return { wortliste: true, fehler: null, marken: [marke] };
      if (befehl === "schreiben_sprung") {
        if (!sprungWartet) return marke;
        return await new Promise((resolve) => { loeseSprung = resolve; });
      }
      if (befehl === "schreiben_zaehlen") return { words: 5, without_references: 5 };
      return altImpl(befehl, args);
    });

    await act(async () => root.render(<BrettAbspielen key="rep-wechsel" stand={STAND} aendern={aendern} />));
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    await act(async () => ort.querySelector<HTMLButtonElement>('[data-testid="brett-coach-schalter"]')!.click());
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });

    // Open repair in "woerter", then switch tool: repair highlight/tooltip must be cleared.
    await act(async () => karte().querySelector<HTMLButtonElement>('[data-testid="coach-korrigieren"]')!.click());
    expect(karte().querySelector(".schreib-dran")).not.toBeNull();
    await act(async () => werkzeug.setze("stift"));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(editor().state.readOnly).toBe(true);
    expect(karte().querySelector(".schreib-dran")).toBeNull();
    expect(karte().querySelector(".schreib-tipp")).toBeNull();

    // Switch back to "schieben", start a jump and switch to "stift" while it is pending.
    await act(async () => werkzeug.setze("schieben"));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    sprungWartet = true;
    await act(async () => karte().querySelector<HTMLButtonElement>('[data-testid="coach-korrigieren"]')!.click());
    await act(async () => werkzeug.setze("stift"));
    await act(async () => {
      loeseSprung?.(marke);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(editor().state.readOnly).toBe(true);
    expect(karte().querySelector(".schreib-dran")).toBeNull();
    expect(karte().querySelector(".schreib-tipp")).toBeNull();
  } finally {
    await act(async () => werkzeug.setze("schieben"));
    vi.useRealTimers();
    localStorage.removeItem(`brett.coach.${STAND.id}`);
  }
});

it("öffnet die Notiz direkt in Dateien über den Öffnen-Knopf am Kachel-Kopf ohne Drag auszulösen (#2595)", async () => {
  const geheZu = vi.fn();
  const nav: Navigation = {
    lernpfad: vi.fn(),
    lernZiel: null,
    alleLektionen: vi.fn(),
    oeffneFach: vi.fn(),
    fachZiel: null,
    oeffneKnoten: vi.fn(),
    knotenZiel: null,
    geheZu,
    leistenKlick: 0,
  };
  const geoeffnet: Array<{ vault: string; kennung: string }> = [];
  const beimOeffnen = (e: Event) => geoeffnet.push((e as CustomEvent<{ vault: string; kennung: string }>).detail);
  window.addEventListener(DATEI_OEFFNEN, beimOeffnen);
  try {
    await act(async () =>
      root.render(
        <NavigationKontext.Provider value={nav}>
          <BrettAbspielen key="oeffne-notiz" stand={STAND} aendern={aendern} />
        </NavigationKontext.Provider>,
      ),
    );
    const knopf = karte().querySelector<HTMLButtonElement>('button[aria-label="Datei öffnen: Notiz.md"]');
    expect(knopf).not.toBeNull();
    const runter = new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: 10, clientY: 10 });
    const gestoppt = vi.spyOn(runter, "stopPropagation");
    await act(async () => void knopf!.dispatchEvent(runter));
    expect(gestoppt).toHaveBeenCalled();

    await act(async () => knopf!.click());
    expect(geoeffnet).toEqual([{ vault: "vault", kennung: NOTIZ.kennung }]);
    expect(geheZu).toHaveBeenCalledWith("dateien");
  } finally {
    window.removeEventListener(DATEI_OEFFNEN, beimOeffnen);
  }
});

it("zeigt keinen Datei-öffnen-Knopf, wenn die Notiz-Kachel noch kein Dateiziel hat (#2595)", async () => {
  const ohneZiel: BrettLiegend = { art: "notiz", id: "OhneZiel", ziel: "", x: 2, y: 2, b: 26, h: 14, wer: "ich" };
  await act(async () => root.render(<BrettAbspielen key="ohne-ziel" stand={{ ...BEISPIEL, elemente: [ohneZiel] }} aendern={aendern} />));
  const el = ort.querySelector<HTMLElement>('[data-id="OhneZiel"]')!;
  expect(el.querySelector('button[aria-label^="Datei öffnen"]')).toBeNull();
});

it("zeigt die Notiz sofort ohne auf brett_dateien zu warten und öffnet Links dennoch bei Bedarf (#3023)", async () => {
  leereDateienCache();
  let loeseDateien!: (v: unknown) => void;
  invoke.mockReset().mockImplementation(async (befehl) => {
    if (befehl === "brett_kachel_datei") return ["vault", notiz];
    if (befehl === "brett_dateien") return await new Promise((resolve) => { loeseDateien = resolve; });
    if (befehl === "dateien_text_lesen") return text;
    if (befehl === "dateien_verweis") return PDF.kennung;
    return null;
  });

  await act(async () => root.render(<BrettAbspielen key="schnell-notiz" stand={STAND} aendern={aendern} />));
  // Even while brett_dateien (full vault stat scan) has NOT resolved, the note content is already rendered!
  expect(karte().querySelector(".brett-notiz-scroll > p.gedaempft")).toBeNull();
  expect(karte().querySelector(".cm-h1")?.textContent).toBe("Optik");

  // Resolve background brett_dateien and verify wikilinks still open cleanly.
  await act(async () => {
    loeseDateien([["vault", notiz], ["vault", PDF]]);
    await Promise.resolve();
  });
  await act(async () => (karte().querySelector(".cm-verweis") as HTMLElement).click());
  const pdf = [...document.querySelectorAll("button")].find((el) => el.textContent === PDF.pfad)!;
  expect(pdf).toBeDefined();
});

it("remountet Notiz-Kacheln ohne Ladezustand-Flackern und ohne redundantes brett_kachel_datei (#3023)", async () => {
  const kachelCalls = () => invoke.mock.calls.filter(([b]) => b === "brett_kachel_datei").length;
  expect(kachelCalls()).toBe(1);

  // Unmount and remount to simulate viewport culling on pan/zoom.
  await act(async () => root.render(<BrettAbspielen key="weg" stand={{ ...BEISPIEL, elemente: [] }} aendern={aendern} />));
  await act(async () => root.render(<BrettAbspielen key="zurueck" stand={STAND} aendern={aendern} />));

  expect(kachelCalls()).toBe(1);
  expect(karte().querySelector(".brett-notiz-scroll > p.gedaempft")).toBeNull();
  expect(karte().querySelector(".cm-h1")?.textContent).toBe("Optik");
});

it("behält die sichtbare Notiz bei DATEIEN_GEAENDERT und aktualisiert den Titel im Hintergrund (#3023)", async () => {
  const titel = () => karte().querySelector<HTMLElement>(".brett-notiz-name")!;
  expect(titel().textContent).toBe("Notiz.md");

  let loeseNeu!: (v: unknown) => void;
  const altImpl = invoke.getMockImplementation()!;
  invoke.mockImplementation(async (befehl, args) => {
    if (befehl === "brett_kachel_datei") return await new Promise((resolve) => { loeseNeu = resolve; });
    return altImpl(befehl, args);
  });

  await act(async () => {
    window.dispatchEvent(new Event(DATEIEN_GEAENDERT));
  });
  // While refreshing in the background, the visible note must NOT fall back to p.gedaempft.
  expect(karte().querySelector(".brett-notiz-scroll > p.gedaempft")).toBeNull();
  expect(karte().querySelector(".cm-h1")?.textContent).toBe("Optik");

  await act(async () => {
    loeseNeu(["vault", { ...notiz, pfad: "Optik/Umbenannt.md" }]);
    await Promise.resolve();
  });
  expect(titel().textContent).toBe("Umbenannt.md");
});

it("lädt Anhang-Bilder nach, wenn brett_dateien erst nach dem Notiztext ankommt (#3023)", async () => {
  leereDateienCache();
  const bild = { kennung: "01JF0000000000000000000003", pfad: "anhang/x.png", da: true };
  const bytes = new Uint8Array([137, 80, 78, 71]).buffer;
  let loeseDateien!: (v: unknown) => void;
  invoke.mockReset().mockImplementation(async (befehl, args) => {
    if (befehl === "brett_kachel_datei") return ["vault", notiz];
    if (befehl === "brett_dateien") return await new Promise((resolve) => { loeseDateien = resolve; });
    if (befehl === "dateien_text_lesen") return "# Optik\n\n![Skizze](anhang/x.png)\n\n[[blatt3.pdf]]";
    if (befehl === "dateien_lesen" && args.datei === bild.kennung) return bytes;
    return null;
  });

  await act(async () => root.render(<BrettAbspielen key="bild-spaet" stand={STAND} aendern={aendern} />));
  // Text is already visible while the full vault file list is still pending.
  expect(karte().querySelector(".cm-h1")?.textContent).toBe("Optik");

  await act(async () => {
    loeseDateien([["vault", notiz], ["vault", bild], ["vault", PDF]]);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });

  const img = karte().querySelector<HTMLImageElement>("img.anhang-img");
  expect(img).not.toBeNull();
  expect(img?.getAttribute("src")).toMatch(/^data:image\/png;base64,/);
  expect(karte().textContent).not.toContain("Bild nicht gefunden");
});

it("öffnet das Schreib-Coach-Einstellungsmenü auf dem Whiteboard, schaltet Coach & Gründlichkeit um und übernimmt Standard-Stufe (#3020)", async () => {
  localStorage.removeItem(`brett.coach.${STAND.id}`);
  localStorage.removeItem("lern.schreiben.qualitaet");
  localStorage.removeItem("lern.schreiben.stufe");
  try {
    await act(async () => root.render(<BrettAbspielen key="coach-menue" stand={STAND} aendern={aendern} />));
    const menueKnopf = ort.querySelector<HTMLButtonElement>('[data-testid="brett-coach-menue-knopf"]')!;
    expect(menueKnopf).not.toBeNull();
    expect(menueKnopf.getAttribute("aria-expanded")).toBe("false");

    await act(async () => menueKnopf.click());
    const menue = document.querySelector<HTMLElement>('[data-testid="coach-einstellungen-menue"]')!;
    expect(menue).not.toBeNull();
    expect(menue.parentElement).toBe(document.body);

    await act(async () => menue.querySelector<HTMLButtonElement>('[data-testid="coach-qualitaet-ausgewogen"]')!.click());
    expect(localStorage.getItem("lern.schreiben.qualitaet")).toBe("ausgewogen");

    await act(async () => menue.querySelector<HTMLButtonElement>('[data-testid="coach-standard-saetze"]')!.click());
    expect(localStorage.getItem("lern.schreiben.stufe")).toBe("saetze");

    await act(async () => menue.querySelector<HTMLButtonElement>('[data-testid="coach-menue-brett-an"]')!.click());
    expect(localStorage.getItem(`brett.coach.${STAND.id}`)).toBe("an");
    expect(karte().querySelector('[data-testid="coach-zeile"]')).not.toBeNull();
    expect(karte().querySelector('[data-testid="coach-stufe-saetze"]')?.getAttribute("aria-pressed")).toBe("true");
  } finally {
    localStorage.removeItem(`brett.coach.${STAND.id}`);
    localStorage.removeItem("lern.schreiben.qualitaet");
    localStorage.removeItem("lern.schreiben.stufe");
  }
});

it("lädt die Whiteboard-Notiz-Kachel nach Tutor-Edit (auch mit Windows-Pfad, CRLF und Rückgängig) sofort neu (FB3397)", async () => {
  expect(karte().querySelector(".cm-h1")?.textContent).toBe("Optik");

  // 1. Tutor edits the file (matched by kennung) -> tile reloads immediately without showing an inline undo bar.
  text = "# Optik neu\n\nAbsatz vom Tutor.";
  await act(async () => {
    sendeDateiEditEreignis({
      art: "bearbeitet",
      neu_angelegt: false,
      token: "TOK-WB-1",
      pfad: NOTIZ.pfad,
      datei_vault: "vault",
      kennung: NOTIZ.kennung,
      zusammenfassung: "Absatz ergänzt",
      zeit: "2026-12-29T14:00:00+01:00",
    });
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(karte().querySelector(".cm-h1")?.textContent).toBe("Optik neu");
  expect(editor().state.doc.toString()).toBe(text);
  expect(editor().state.readOnly).toBe(true);
  expect(karte().querySelector('[data-testid="tutor-edit-leiste"]')).toBeNull();
  expect(invoke).not.toHaveBeenCalledWith("brett_notiz_schreiben", expect.anything());

  // Keeping the edit via "Behalten" keeps the updated content intact.
  await act(async () => {
    await dateiEditApi.verwerfen("TOK-WB-1");
  });
  expect(editor().state.doc.toString()).toBe(text);

  // 2. Windows backslash path without kennung + CRLF line endings must reload cleanly without triggering a spurious save.
  vi.useFakeTimers();
  try {
    text = "# Windows-Pfad\r\n\r\nZweite Zeile.";
    await act(async () => {
      sendeDateiEditEreignis({
        art: "bearbeitet",
        neu_angelegt: false,
        token: "TOK-WB-2",
        pfad: "Optik\\Notiz.md",
        datei_vault: "vault",
        kennung: null,
        zusammenfassung: "CRLF-Text",
        zeit: "2026-12-29T14:01:00+01:00",
      });
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(karte().querySelector(".cm-h1")?.textContent).toBe("Windows-Pfad");
    expect(invoke).not.toHaveBeenCalledWith("brett_notiz_schreiben", expect.anything());
  } finally {
    vi.useRealTimers();
  }

  // 3. Undo event (`zurueckgesetzt`) immediately restores the previous text and updates the save baseline.
  text = TEXT;
  await act(async () => {
    sendeDateiEditEreignis({
      art: "zurueckgesetzt",
      geloescht: false,
      token: "TOK-WB-2",
      pfad: "Optik\\Notiz.md",
      datei_vault: "vault",
      kennung: null,
      zeit: "2026-12-29T14:02:00+01:00",
    });
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(karte().querySelector(".cm-h1")?.textContent).toBe("Optik");
  expect(editor().state.doc.toString()).toBe(TEXT);

  // Subsequent user edit saves against the updated baseline without conflict.
  await act(async () => karte().dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
  await act(async () => editor().dispatch({ changes: { from: TEXT.length, insert: "\nDanach selbst ergänzt." } }));
  await act(async () => raum().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 3 })));
  expect(invoke).toHaveBeenCalledWith("brett_notiz_schreiben", {
    brett: STAND.id,
    kachel: KARTE.id,
    vorher: TEXT,
    text: TEXT + "\nDanach selbst ergänzt.",
  });
});

it("überschreibt ungespeicherte eigene Änderungen in einer Whiteboard-Notiz-Kachel bei Tutor-Edit nicht still (FB3397)", async () => {
  await act(async () => karte().dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
  expect(editor().state.readOnly).toBe(false);
  await act(async () => editor().dispatch({ changes: { from: TEXT.length, insert: "\nEigene ungespeicherte Zeile." } }));

  text = "# Optik vom Tutor\n\nNeue Fassung.";
  await act(async () => {
    sendeDateiEditEreignis({
      art: "bearbeitet",
      neu_angelegt: false,
      token: "TOK-WB-KONFLIKT",
      pfad: NOTIZ.pfad,
      datei_vault: "vault",
      kennung: NOTIZ.kennung,
      zusammenfassung: "Neu formuliert",
      zeit: "2026-12-29T14:05:00+01:00",
    });
    await Promise.resolve();
    await Promise.resolve();
  });

  expect(karte().querySelector('[data-testid="md-konflikt"]')).not.toBeNull();
  expect(editor().state.doc.toString()).toContain("Eigene ungespeicherte Zeile.");
  expect(editor().state.doc.toString()).not.toContain("Optik vom Tutor");

  const laden = [...karte().querySelectorAll("button")].find((b) => b.textContent === "Andere Fassung laden")!;
  await act(async () => laden.click());
  expect(karte().querySelector('[data-testid="md-konflikt"]')).toBeNull();
  expect(editor().state.doc.toString()).toBe(text);
});
