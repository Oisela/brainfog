// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { EditorView } from "@codemirror/view";
import { createRoot, type Root } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Datei } from "../../../typen/Datei";
import type { DateiEditEreignis } from "../../../typen/DateiEditEreignis";
import type { ExplorerApi } from "./api";
import type { DateiEditApi } from "./dateiEdit";
import { Explorer } from "./Explorer";
import { oeffneInDateien } from "./oeffnen";

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => false,
  invoke: vi.fn(async (befehl: string, args: Record<string, unknown>) => {
    switch (befehl) {
      case "schreiben_auftrag":
        return args.text === "id-T3/Essay.md" && args.dateiVault === "a"
          ? {
              auftrag: { id: "A1", zu: "id-T3/Essay.md", titel: "Auftrag: Essay", pfad: "p", stand: "s", aufgabe: "", punkte: ["Einwand"], woerter_min: 300, woerter_max: 800, faellig: null },
              woerter: { words: 2, without_references: 2 },
              woerter_erfuellt: false,
              punkte: [{ punkt: "Einwand", stand: null, frage: null, veraltet: false }],
            }
          : null;
      case "schreiben_ueben":
        return [{ falsch: "dan", richtig: "dann", mal: 2, mit_loesung: 0, schnell: 0, geuebt: 0 }];
      case "schreiben_zaehlen": {
        const n = String(args.text).split(/\s+/).filter(Boolean).length;
        return { words: n, without_references: n };
      }
      default:
        return null;
    }
  }),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const datei = (pfad: string): Datei => ({ kennung: `id-${pfad}`, pfad, art: null, cortex: null, herkunft: null, da: true });

const geschrieben: string[] = [];

function api(): ExplorerApi {
  const feste: Record<string, unknown> = {
    vaults: async () => [{ id: "a", name: "Studium", pfad: "/uni" }],
    baum: async () => ({ dateien: [datei("T3/Essay.md"), datei("T3/Leer.md"), { ...datei("T3/Umbenannt.md"), kennung: "K1" }], ordner: ["T3"], cortex: [], verschieben: ["T3"] }),
    textLesen: async () => "Erster Satz.",
    textSchreiben: async (_v: string, _d: string, _vorher: string, text: string) => {
      geschrieben.push(text);
    },
    vorschlaege: async () => [],
    whiteboards: async () => [],
    rueckverweise: async () => [],
    abwurf: () => () => {},
  };
  // Everything the test does not use answers like an empty core.
  return new Proxy(feste, { get: (o, k: string) => o[k] ?? vi.fn(async () => null) }) as unknown as ExplorerApi;
}

let root: Root;
let wurzel: HTMLElement;

beforeEach(() => {
  localStorage.clear();
  geschrieben.length = 0;
  vi.mocked(invoke).mockClear();
  wurzel = document.createElement("div");
  document.body.append(wurzel);
  root = createRoot(wurzel);
});
afterEach(() => {
  act(() => root.unmount());
  wurzel.remove();
  sessionStorage.clear();
});

const knopf = (text: string) =>
  [...wurzel.querySelectorAll("button")].find((b) => b.textContent?.startsWith(text) || b.getAttribute("aria-label") === text)!;
const per = (id: string) => wurzel.querySelector(`[data-testid="${id}"]`);
const klick = (el: Element) => act(async () => (el as HTMLElement).click());
const warte = (ms: number) => act(() => new Promise((r) => setTimeout(r, ms)));

async function oeffne(name: string) {
  await act(async () => root.render(<Explorer api={api()} />));
  await klick(knopf("T3"));
  await klick(knopf(name));
  for (let i = 0; i < 50 && !per("coach-zeile"); i++) await warte(20);
}

describe("Head of a Markdown file (#2744, #2747)", () => {
  it("names every button on hover and gives them and the rename field their own rules", async () => {
    await oeffne("Essay.md");
    for (const id of ["md-a4", "md-quelltext", "md-lesen", "md-schreiben", "kommentieren-knopf"]) {
      expect((per(id) as HTMLElement).title, id).not.toBe("");
      expect(per(id)!.closest(".explorer-md-leiste"), id).not.toBeNull();
    }
    await klick(wurzel.querySelector(".explorer-md-name > button")!);
    expect(per("baum-name")!.closest(".explorer-md-kopf > .baum-feld")).not.toBeNull();
    const css = readFileSync("src/explorer/explorer.css", "utf8");
    expect(css).toMatch(/\.explorer-md-leiste button:hover:not\([^{]*\{[^}]*background: var\(--accent-soft\);/);
    expect(css).toMatch(/\.explorer-md-kopf > \.baum-feld \{[^}]*min-width: min\(26rem, 100%\);/);
  });
});

describe("Auftrag and Üben in a Markdown file of Dateien (NO10)", () => {
  it("reads the assignment at the file's fixed ID and opens it and the words to practise at the same margin", async () => {
    await oeffne("Essay.md");
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("schreiben_auftrag", { text: "id-T3/Essay.md", dateiVault: "a" });
    expect(per("auftrag")).toBeNull();
    await klick(knopf("Auftrag"));
    expect(per("auftrag")!.textContent).toContain("Einwand");
    expect(per("auftrag")!.closest(".schreiben-rand")).not.toBeNull();
    await klick(knopf("Üben (1)"));
    expect(per("auftrag")).toBeNull();
    expect(per("ueben")!.textContent).toContain("dan → dann");
  });

  it("saves a new assignment for the file with its vault", async () => {
    await oeffne("Leer.md");
    await klick(knopf("Auftrag"));
    await klick(knopf("Auftrag anlegen"));
    await klick(knopf("Speichern"));
    expect(vi.mocked(invoke)).toHaveBeenCalledWith(
      "schreiben_auftrag_speichern",
      expect.objectContaining({ text: "id-T3/Leer.md", dateiVault: "a" }),
    );
  });

  it("saves the typed text before the coach thinks it over, so the verdict is not stale at once", async () => {
    await oeffne("Essay.md");
    for (let i = 0; i < 100 && !wurzel.querySelector(".cm-content"); i++) await warte(20);
    const view = EditorView.findFromDOM(wurzel.querySelector(".cm-editor") as HTMLElement)!;
    act(() => view.dispatch({ changes: { from: 0, insert: "Neu. " } }));
    expect(geschrieben).toEqual([]);
    await klick(knopf("Überdenken"));
    expect(geschrieben).toEqual(["Neu. Erster Satz."]);
    const ueber = vi.mocked(invoke).mock.calls.findIndex((c) => String(c[0]).startsWith("schreiben_ueberdenken"));
    expect(ueber).toBeGreaterThanOrEqual(0);
  });

  it("opens the remembered file under its new name after a rename", async () => {
    const offen = () => wurzel.querySelector("article.explorer-md")?.getAttribute("aria-label");
    // Remembered as "Essay.md" before he renamed it; only the ID was kept. Dateien not up yet:
    oeffneInDateien("a", "K1");
    await act(async () => root.render(<Explorer api={api()} />));
    expect(offen()).toBe("Umbenannt.md");
    // Dateien already up:
    await act(async () => oeffneInDateien("a", "id-T3/Leer.md"));
    expect(offen()).toBe("Leer.md");
    await act(async () => oeffneInDateien("a", "weg"));
    expect(offen()).toBeUndefined();
  });

  it("toggles between Schreiben, Lesen (rendering GFM tables & checkboxes) and Quelltext (#1763)", async () => {
    const mdText = "# Liste\n\n- [ ] Offen\n- [x] Erledigt\n\n| A | B |\n|---|---|\n| 1 | 2 |\n";
    const a = api();
    a.textLesen = vi.fn(async () => mdText);
    await act(async () => root.render(<Explorer api={a} />));
    await klick(knopf("T3"));
    await klick(knopf("Essay.md"));
    for (let i = 0; i < 50 && !per("coach-zeile"); i++) await warte(20);

    expect(per("md-schreiben")?.getAttribute("aria-pressed")).toBe("true");
    expect(per("md-vorschau")).toBeNull();

    await klick(per("md-lesen")!);
    expect(per("md-lesen")?.getAttribute("aria-pressed")).toBe("true");
    const vorschau = per("md-vorschau")!;
    expect(vorschau).not.toBeNull();
    const boxen = [...vorschau.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(boxen).toHaveLength(2);
    expect(boxen.map((b) => b.checked)).toEqual([false, true]);
    expect(vorschau.querySelector("table")).not.toBeNull();
    expect(vorschau.querySelectorAll("td")).toHaveLength(2);
    expect(wurzel.querySelector<HTMLElement>(".explorer-md-editor")?.hidden).toBe(true);

    // Switching to Quelltext exits Lesen and switches the editor out of live preview.
    await klick(per("md-quelltext")!);
    expect(per("md-vorschau")).toBeNull();
    expect(per("md-quelltext")?.getAttribute("aria-pressed")).toBe("true");
    expect(wurzel.querySelector<HTMLElement>(".explorer-md-editor")?.hidden).toBe(false);

    // Clicking Lesen again and pressing Escape returns to Schreiben.
    await klick(per("md-lesen")!);
    expect(per("md-vorschau")).not.toBeNull();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(per("md-vorschau")).toBeNull();
  });

  it("toggles A4 page layout and persists 'Als Standard' in localStorage (#2442)", async () => {
    await oeffne("Essay.md");
    const artikel = () => wurzel.querySelector("article.explorer-md")!;
    expect(artikel().hasAttribute("data-a4")).toBe(false);
    expect(per("md-a4")?.getAttribute("aria-pressed")).toBe("false");
    expect(per("md-a4-standard")).toBeNull();

    // Toggle A4 on for this file; "Als Standard" appears beside it.
    await klick(per("md-a4")!);
    expect(artikel().hasAttribute("data-a4")).toBe(true);
    expect(per("md-a4")?.getAttribute("aria-pressed")).toBe("true");
    expect(per("md-a4-standard")?.getAttribute("aria-pressed")).toBe("false");

    // Persist A4 as default.
    await klick(per("md-a4-standard")!);
    expect(per("md-a4-standard")?.getAttribute("aria-pressed")).toBe("true");
    expect(localStorage.getItem("lern.notizen.a4Standard")).toBe("1");

    // Reopening another file starts with A4 enabled automatically.
    await klick(knopf("Leer.md"));
    for (let i = 0; i < 50 && artikel().getAttribute("aria-label") !== "Leer.md"; i++) await warte(20);
    expect(artikel().hasAttribute("data-a4")).toBe(true);
    expect(per("md-a4")?.getAttribute("aria-pressed")).toBe("true");
    expect(per("md-a4-standard")?.getAttribute("aria-pressed")).toBe("true");

    // Disabling default persists "0".
    await klick(per("md-a4-standard")!);
    expect(localStorage.getItem("lern.notizen.a4Standard")).toBe("0");
    expect(per("md-a4-standard")?.getAttribute("aria-pressed")).toBe("false");
  });

  it("zooms via +, −, reset buttons, persists in localStorage, and enforces 60–200 % bounds (#2597)", async () => {
    await oeffne("Essay.md");
    const artikel = () => wurzel.querySelector<HTMLElement>("article.explorer-md")!;
    const kleiner = () => per("md-zoom-kleiner") as HTMLButtonElement;
    const reset = () => per("md-zoom-reset") as HTMLButtonElement;
    const groesser = () => per("md-zoom-groesser") as HTMLButtonElement;

    expect(reset().textContent?.trim()).toBe("100 %");
    expect(artikel().getAttribute("data-zoom")).toBe("100");
    expect(artikel().style.getPropertyValue("--md-zoom")).toBe("1");

    await klick(groesser());
    expect(reset().textContent?.trim()).toBe("110 %");
    expect(artikel().style.getPropertyValue("--md-zoom")).toBe("1.1");
    expect(localStorage.getItem("lern.notizen.mdZoom")).toBe("110");

    // Switching to another file keeps the persisted zoom.
    await klick(knopf("Leer.md"));
    for (let i = 0; i < 50 && artikel().getAttribute("aria-label") !== "Leer.md"; i++) await warte(20);
    expect(reset().textContent?.trim()).toBe("110 %");

    // Clicking the percentage button resets to 100 %.
    await klick(reset());
    expect(reset().textContent?.trim()).toBe("100 %");
    expect(localStorage.getItem("lern.notizen.mdZoom")).toBe("100");

    // Step down to lower bound (60 %): button disables and stays clamped.
    for (let i = 0; i < 6; i++) await klick(kleiner());
    expect(reset().textContent?.trim()).toBe("60 %");
    expect(kleiner().disabled).toBe(true);

    // Step up to upper bound (200 %): button disables and stays clamped.
    await klick(reset());
    for (let i = 0; i < 12; i++) await klick(groesser());
    expect(reset().textContent?.trim()).toBe("200 %");
    expect(groesser().disabled).toBe(true);
  });

  it("zooms on Ctrl/Cmd+wheel without blocking plain scrolling (#2597)", async () => {
    await oeffne("Essay.md");
    const artikel = wurzel.querySelector<HTMLElement>("article.explorer-md")!;
    const reset = () => per("md-zoom-reset") as HTMLButtonElement;
    const rad = (mods: { ctrlKey?: boolean; metaKey?: boolean }, deltaY: number) => {
      const e = new WheelEvent("wheel", { deltaY, bubbles: true, cancelable: true });
      // happy-dom's WheelEvent drops modifier keys from its init.
      Object.defineProperty(e, "ctrlKey", { value: Boolean(mods.ctrlKey) });
      Object.defineProperty(e, "metaKey", { value: Boolean(mods.metaKey) });
      act(() => void artikel.dispatchEvent(e));
      return e;
    };

    // Plain wheel must not zoom and must not be prevented.
    expect(rad({}, -100).defaultPrevented).toBe(false);
    expect(reset().textContent?.trim()).toBe("100 %");

    // Ctrl+wheel up zooms in by 10 % and prevents browser zoom.
    expect(rad({ ctrlKey: true }, -100).defaultPrevented).toBe(true);
    expect(reset().textContent?.trim()).toBe("110 %");

    // Cmd+wheel down zooms out by 10 %.
    expect(rad({ metaKey: true }, 100).defaultPrevented).toBe(true);
    expect(reset().textContent?.trim()).toBe("100 %");
  });

  it("centers article.explorer-md and its A4 sheet horizontally in explorer.css (#2597)", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const css = readFileSync(resolve(__dirname, "explorer.css"), "utf8");
    expect(css).toMatch(/\.explorer-md\s*\{[^}]*margin-inline:\s*auto/);
    expect(css).toMatch(/\.explorer-md:has\(>\s*\.explorer-md-coach\)\s*>\s*:not\(\.explorer-md-coach\)\s*\{[^}]*margin-inline:\s*auto/);
    expect(css).toMatch(/\.explorer-md\[data-a4\]\s+\.explorer-md-editor[\s\S]*?width:\s*min\(calc\(720px \* var\(--md-zoom,\s*1\)\),\s*100%\)/);
  });

  it("keeps .explorer-inhalt as the single scroll container and caps .schreiben-rand height when Auftrag/Üben is open (#2835)", async () => {
    const css = readFileSync("src/explorer/explorer.css", "utf8");
    expect(css).not.toContain("data-rand");
    expect(css).toMatch(/\.explorer-md-coach\s*>\s*\.schreiben-rand\s*\{[^}]*max-height:\s*clamp\(7rem,\s*calc\(40vh - 8rem\),\s*22rem\);/);

    await oeffne("Essay.md");
    const stil = document.createElement("style");
    stil.textContent = ["src/design/tokens.css", "src/design/base.css", "src/schreiben/schreiben.css", "src/explorer/explorer.css"]
      .map((p) => readFileSync(p, "utf8"))
      .join("\n");
    document.head.appendChild(stil);
    try {
      const coach = () => wurzel.querySelector<HTMLElement>(".explorer-md-coach")!;
      const kommentar = () => wurzel.querySelector<HTMLElement>(".kommentar-layout")!;
      const rand = () => wurzel.querySelector<HTMLElement>(".explorer-md-coach > .schreiben-rand");

      // Closed: sticky coach bar at bottom.
      expect(rand()).toBeNull();
      expect(getComputedStyle(coach()).position).toBe("sticky");
      expect(getComputedStyle(kommentar()).overflowY).not.toBe("auto");

      // Open Auftrag: same single scroll container (no jump on toggle), coach bar stays sticky, panel scrolls on its own.
      await klick(knopf("Auftrag"));
      expect(rand()).not.toBeNull();
      expect(getComputedStyle(coach()).position).toBe("sticky");
      expect(getComputedStyle(kommentar()).overflowY).not.toBe("auto");
      expect(getComputedStyle(rand()!).overflowY).toBe("auto");

      // Open Üben: same behavior.
      await klick(knopf("Üben (1)"));
      expect(rand()).not.toBeNull();
      expect(getComputedStyle(coach()).position).toBe("sticky");
      expect(getComputedStyle(kommentar()).overflowY).not.toBe("auto");
      expect(getComputedStyle(rand()!).overflowY).toBe("auto");

      // Close Üben: coach bar stays sticky without changing scroll container.
      await klick(knopf("Üben (1)"));
      expect(rand()).toBeNull();
      expect(getComputedStyle(coach()).position).toBe("sticky");
      expect(getComputedStyle(kommentar()).overflowY).not.toBe("auto");
    } finally {
      stil.remove();
    }
  });

  it("builds link targets with unique stems and full relative paths for duplicate stems", async () => {
    const { dateiVerweisZiele } = await import("./MdDatei");
    const ziele = dateiVerweisZiele([
      datei("Optik/Wellen.md"),
      datei("Mechanik/wellen.md"),
      datei("Quanten/Spin.md"),
    ]);
    expect(ziele.map((z) => [z.titel, z.link])).toEqual([
      ["Wellen", "Optik/Wellen"],
      ["wellen", "Mechanik/wellen"],
      ["Spin", "Spin"],
    ]);
  });

  it("bildLaderFuerVault rejects non-anhang paths and missing/absent files, and resolves case-insensitively", async () => {
    const { bildLaderFuerVault } = await import("./MdDatei");
    const daten = new Uint8Array([1, 2]).buffer;
    const lesen = vi.fn(async () => daten);
    const lader = bildLaderFuerVault({ lesen }, "v1", [
      { ...datei("anhang/Skizze.PNG"), kennung: "K-BILD", da: true },
      { ...datei("anhang/weg.png"), kennung: "K-WEG", da: false },
    ]);

    await expect(lader("../geheim.png")).rejects.toThrow("Kein Anhang-Bild");
    await expect(lader("anhang/weg.png")).rejects.toThrow("Bild nicht im Vault");
    await expect(lader("anhang/skizze.png")).resolves.toBe(daten);
    expect(lesen).toHaveBeenCalledWith("v1", "K-BILD");
  });

  it("shows conflict UI on external change and lets the user keep own text or load the external version", async () => {
    const { MdDatei } = await import("./MdDatei");
    let platte = "Anfang.";
    const schreibt = vi.fn(async (_v: string, _d: string, vorher: string, neu: string) => {
      if (vorher !== platte) throw new Error("Geändert");
      platte = neu;
    });
    const a = api();
    a.textLesen = vi.fn(async () => platte);
    a.textSchreiben = schreibt;

    await act(async () => {
      root.render(<MdDatei api={a} vault="a" datei={datei("T3/Essay.md")} onLink={async () => true} />);
    });
    for (let i = 0; i < 100 && !wurzel.querySelector(".cm-editor"); i++) await warte(20);

    // Simulate external edit while user edits in app, then trigger save via Überdenken.
    platte = "Extern geändert.";
    const view = EditorView.findFromDOM(wurzel.querySelector(".cm-editor") as HTMLElement)!;
    act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "Eigene Fassung." } }));
    await klick(knopf("Überdenken"));

    expect(per("md-konflikt")).not.toBeNull();
    // Choosing "Meine Fassung behalten" retries write with the external text as expected base.
    await klick(knopf("Meine Fassung behalten"));
    for (let i = 0; i < 20 && per("md-konflikt"); i++) await warte(10);
    expect(per("md-konflikt")).toBeNull();
    expect(platte).toBe("Eigene Fassung.");

    // Trigger another external conflict and choose "Andere Fassung laden".
    platte = "Von außen 2.";
    act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "Lokal 2." } }));
    await klick(knopf("Überdenken"));
    expect(per("md-konflikt")).not.toBeNull();
    await klick(knopf("Andere Fassung laden"));
    expect(per("md-konflikt")).toBeNull();
    expect(view.state.doc.toString()).toBe("Von außen 2.");
  });

  it("ignores tutor edit events before initial load without showing a conflict banner, and still flags real conflicts after load", async () => {
    const { MdDatei } = await import("./MdDatei");
    let resolveInitial: ((t: string) => void) | null = null;
    let aufrufe = 0;
    let platte = "Stand vom Tutor.";
    let listener: ((ev: DateiEditEreignis) => void) | null = null;
    const editApi: DateiEditApi = {
      undo: vi.fn(),
      verwerfen: vi.fn(async () => {}),
      offenerUndo: async () => null,
      bei: async (fn) => {
        listener = fn;
        return () => {
          listener = null;
        };
      },
    };
    const a = api();
    a.textLesen = vi.fn(async () => {
      aufrufe += 1;
      if (aufrufe === 1) {
        return await new Promise<string>((r) => {
          resolveInitial = r;
        });
      }
      return platte;
    });

    await act(async () => {
      root.render(
        <MdDatei api={a} vault="a" datei={datei("T3/Essay.md")} onLink={async () => true} editApi={editApi} />,
      );
      await warte(20);
    });
    expect(resolveInitial).not.toBeNull();
    expect(listener).not.toBeNull();

    // Both tutor edit and undo events arriving before initial load resolves must not trigger a bogus conflict.
    await act(async () => {
      listener!({
        art: "bearbeitet",
        neu_angelegt: false,
        token: "TOK-EARLY-1",
        pfad: "T3/Essay.md",
        datei_vault: "a",
        kennung: "id-T3/Essay.md",
        zusammenfassung: "Absatz ergänzt",
        zeit: "2026-12-29T08:00:00Z",
      });
      await warte(20);
    });
    expect(per("md-konflikt")).toBeNull();

    await act(async () => {
      listener!({
        art: "zurueckgesetzt",
        geloescht: false,
        token: "TOK-EARLY-1",
        pfad: "T3/Essay.md",
        datei_vault: "a",
        kennung: "id-T3/Essay.md",
        zeit: "2026-12-29T08:01:00Z",
      });
      await warte(20);
    });
    expect(per("md-konflikt")).toBeNull();

    // Complete initial load; editor opens cleanly without conflict.
    await act(async () => {
      resolveInitial!(platte);
      await warte(20);
    });
    for (let i = 0; i < 100 && !wurzel.querySelector(".cm-editor"); i++) await warte(20);
    expect(per("md-konflikt")).toBeNull();

    // After load, unsaved local edits + tutor edit must still show the conflict banner.
    const view = EditorView.findFromDOM(wurzel.querySelector(".cm-editor") as HTMLElement)!;
    act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "Ungespeichert lokal." } }));
    platte = "Tutor nach Laden.";
    await act(async () => {
      listener!({
        art: "bearbeitet",
        neu_angelegt: false,
        token: "TOK-LATE-2",
        pfad: "T3/Essay.md",
        datei_vault: "a",
        kennung: "id-T3/Essay.md",
        zusammenfassung: "Später Edit",
        zeit: "2026-12-29T08:02:00Z",
      });
      await warte(20);
    });
    expect(per("md-konflikt")).not.toBeNull();
  });
});


