// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { EditorView } from "@codemirror/view";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { allesSpeichern } from "../../ansichten/notiz-offen";
import type { KompilierErgebnis, LatexApi, LatexProjekt } from "./api";
import { AUTO_MS, LatexArbeitsflaeche } from "./LatexArbeitsflaeche";

const tauri = vi.hoisted(() => ({
  invoke: vi.fn(async (befehl: string, args: Record<string, unknown>) => {
    if (befehl === "schreiben_zaehlen") return { words: String(args.text).split(/\s+/).filter(Boolean).length, without_references: 0 };
    if (befehl === "schreiben_marken") return { marken: [], wortliste: true, fehler: null };
    return null;
  }),
}));
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => false, invoke: tauri.invoke, Channel: class {} }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
// pdf.js does not run here: the stub shows which build it reads and passes the jump and SyncTeX click on.
vi.mock("../../ansichten/PdfFenster", () => ({
  PdfFenster: ({
    datei,
    sprung,
    lesen,
    onSynctexKlick,
  }: {
    datei: string;
    sprung?: { seite: number } | null;
    lesen: (d: string) => Promise<ArrayBuffer>;
    onSynctexKlick?: (stelle: { seite: number; x: number; y: number }) => void;
  }) => {
    void lesen(datei);
    return (
      <div data-testid="pdf" data-datei={datei} data-sprung={sprung?.seite ?? ""}>
        <div
          className="pdf-blatt"
          data-seite="1"
          onDoubleClick={(e) => onSynctexKlick?.({ seite: 1, x: e.clientX, y: e.clientY })}
        />
      </div>
    );
  },
}));
const tutor = vi.hoisted(() => ({ legeVor: vi.fn(), oeffneTutorLeiste: vi.fn() }));
vi.mock("../../tutor/anfrage", () => tutor);

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TEX = "\\documentclass{article}\n\\begin{document}\n\\section{Messung}\nDie Stopuhr läuft.\n\\end{document}\n";
const PROJEKT: LatexProjekt = {
  projekt_id: "p1",
  projekt_ordner: "/uni/Labor/Pendel",
  hauptdatei: "main.tex",
  aktive_datei: "main.tex",
  inhalt: TEX,
  dateien: ["literatur.bib", "main.tex", "anhang.tex"],
  gliederung: [{ ebene: 1, titel: "Messung", zeile: 3 }],
  pdf_pfad: "/uni/.lern/tex-build/p1/main.pdf",
};
const ergebnis = (e: Partial<KompilierErgebnis>): KompilierErgebnis => ({
  status: "ok",
  ok: true,
  dauer_ms: 900,
  pdf_pfad: "/x/main.pdf",
  pdf_veraltet: false,
  meldungen: [],
  fehler_anzahl: 0,
  warnung_anzahl: 0,
  hinweis: null,
  roh_log: "",
  ...e,
});

let el: HTMLDivElement;
let root: Root;
beforeEach(() => {
  localStorage.clear();
  el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
});
afterEach(() => {
  act(() => root.unmount());
  el.remove();
  vi.clearAllMocks();
});

function latex(teile: Partial<LatexApi> = {}): LatexApi {
  return {
    anlegen: vi.fn(),
    status: vi.fn(),
    laden: vi.fn(async () => PROJEKT),
    kompilieren: vi.fn(async () => ergebnis({})),
    pdfLesen: vi.fn(async () => new ArrayBuffer(4)),
    exportieren: vi.fn(async () => ({ pfad: "/uni/Labor/Pendel/main.pdf", bytes: 4 })),
    vorwaerts: vi.fn(async () => ({ seite: 2, x: 72, y: 100, w: 200, h: 12 })),
    rueckwaerts: vi.fn(async () => ({ datei: "main.tex", zeile: 4 })),
    einlesen: vi.fn(),
    ...teile,
  } as LatexApi;
}

const warte = (ms: number) => act(() => new Promise((r) => setTimeout(r, ms)));
const view = () => EditorView.findFromDOM(el.querySelector<HTMLElement>(".cm-editor")!)!;
const knopf = (text: string) => [...el.querySelectorAll("button")].find((b) => b.textContent?.includes(text)) as HTMLButtonElement | undefined;
const badge = () => el.querySelector("[data-testid='latex-stand']")!;
const taste = (key: string) => act(async () => el.querySelector(".latex-flaeche")!.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey: true, bubbles: true, cancelable: true })));

async function zeige(api: LatexApi, speichern = vi.fn(async () => {})) {
  await act(async () => root.render(<LatexArbeitsflaeche pfad="/uni/Labor/Pendel/main.tex" speichern={speichern} latex={api} />));
  await warte(0);
  return speichern;
}

describe("LatexArbeitsflaeche", () => {
  it("filled: source, outline, main file, the old PDF and the coach line on the prose", async () => {
    const api = latex();
    await zeige(api);
    expect(view().state.doc.toString()).toBe(TEX);
    expect(badge().textContent).toBe("Bereit");
    // A PDF from an earlier build shows at once; nothing is compiled on opening then.
    expect(el.querySelector("[data-testid='pdf']")).not.toBeNull();
    expect(api.kompilieren).not.toHaveBeenCalled();
    expect(api.pdfLesen).toHaveBeenCalledWith("/uni/Labor/Pendel/main.tex", "main.tex");
    const haupt = el.querySelector<HTMLSelectElement>("select[aria-label='Hauptdatei']")!;
    expect([...haupt.options].map((o) => o.value)).toEqual(["main.tex", "anhang.tex"]);
    expect(knopf("Messung")).toBeDefined();
    expect(el.querySelector(".coach-zeile, [data-testid='coach-zeile']") ?? knopf("Korrigieren")).toBeTruthy();
    await warte(350);
    expect(tauri.invoke).toHaveBeenCalledWith("schreiben_zaehlen", expect.objectContaining({ latex: true }));
  });

  it("Strg+Enter saves first, then compiles; Strg+J jumps forward into the PDF", async () => {
    const api = latex();
    const speichern = await zeige(api);
    act(() => view().dispatch({ changes: { from: TEX.indexOf("Die"), insert: "Neu. " } }));
    await taste("Enter");
    await warte(0);
    expect(speichern).toHaveBeenCalledWith(TEX, expect.stringContaining("Neu. Die Stopuhr"));
    expect(api.kompilieren).toHaveBeenCalledWith("/uni/Labor/Pendel/main.tex", "main.tex");
    expect(speichern.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(api.kompilieren).mock.invocationCallOrder[0]);
    expect(badge().textContent).toBe("OK · 0,9 s");
    act(() => view().dispatch({ selection: { anchor: TEX.indexOf("Die") } }));
    await taste("j");
    await warte(0);
    expect(api.vorwaerts).toHaveBeenCalledWith("/uni/Labor/Pendel/main.tex", "main.tex", "main.tex", 4);
    expect(el.querySelector("[data-testid='pdf']")!.getAttribute("data-sprung")).toBe("2");
  });

  it("Strg+Enter in the editor compiles, unless the coach took it („Das Wort stimmt“)", async () => {
    const api = latex();
    await zeige(api);
    const inhalt = el.querySelector<HTMLElement>(".cm-content")!;
    const strgEnter = () => act(async () => void inhalt.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true })));
    // The coach's handler runs first and marks the key as used.
    const coach = (e: Event) => e.preventDefault();
    inhalt.addEventListener("keydown", coach);
    await strgEnter();
    await warte(0);
    expect(api.kompilieren).not.toHaveBeenCalled();
    inhalt.removeEventListener("keydown", coach);
    await strgEnter();
    await warte(0);
    expect(api.kompilieren).toHaveBeenCalledTimes(1);
    expect(view().state.doc.toString()).toBe(TEX);
  });

  it("a failed save does not build the old file on disk", async () => {
    const api = latex();
    await zeige(
      api,
      vi.fn(async () => {
        throw new Error("Die Datei wurde außerhalb geändert.");
      }),
    );
    act(() => view().dispatch({ changes: { from: TEX.indexOf("Die"), insert: "Neu. " } }));
    await taste("Enter");
    await warte(0);
    expect(api.kompilieren).not.toHaveBeenCalled();
    expect(badge().textContent).toBe("Fehler");
    expect(el.textContent).toContain("Nicht gespeichert");
  });

  it("no „Überdenken“ on LaTeX: the AI would get the raw source", async () => {
    await act(async () =>
      root.render(<LatexArbeitsflaeche pfad="/uni/Labor/Pendel/main.tex" speichern={vi.fn(async () => {})} text={{ id: "t1", titel: "Pendel" }} latex={latex()} />),
    );
    await warte(0);
    expect(el.querySelector("[data-testid='coach-ueberdenken']")).toBeNull();
  });

  it("a new build drops the old Strg+J place; another main file reads its own PDF", async () => {
    const api = latex();
    await zeige(api);
    act(() => view().dispatch({ selection: { anchor: TEX.indexOf("Die") } }));
    await taste("j");
    await warte(0);
    expect(el.querySelector("[data-testid='pdf']")!.getAttribute("data-sprung")).toBe("2");
    await taste("Enter");
    await warte(0);
    expect(el.querySelector("[data-testid='pdf']")!.getAttribute("data-sprung")).toBe("");
    const haupt = el.querySelector<HTMLSelectElement>("select[aria-label='Hauptdatei']")!;
    await act(async () => {
      haupt.value = "anhang.tex";
      haupt.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(el.querySelector("[data-testid='pdf']")!.getAttribute("data-datei")).toBe("/uni/Labor/Pendel/anhang.pdf");
    expect(api.pdfLesen).toHaveBeenLastCalledWith("/uni/Labor/Pendel/main.tex", "anhang.tex");
    expect(badge().textContent).toBe("Bereit");
  });

  it("an error in another file asks the tutor without lines of the open file", async () => {
    const meldung = { schwere: "fehler" as const, datei: "./kapitel/einleitung.tex", zeile: 3, text: "Undefined control sequence." };
    const api = latex({ kompilieren: vi.fn(async () => ergebnis({ status: "fehler", ok: false, meldungen: [meldung], fehler_anzahl: 1 })) });
    await zeige(api);
    await taste("Enter");
    await warte(0);
    await act(async () => knopf("Fehler an Tutor fragen")!.click());
    const vorlage = String(tutor.legeVor.mock.calls[0][0]);
    expect(vorlage).toContain("kapitel/einleitung.tex, Zeile 3");
    expect(vorlage).not.toContain("\\section{Messung}");
  });

  it("double click in the PDF jumps back to the .tex line", async () => {
    const api = latex();
    await zeige(api);
    await act(async () => el.querySelector(".pdf-blatt")!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: 10, clientY: 20 })));
    await warte(0);
    expect(api.rueckwaerts).toHaveBeenCalledWith("/uni/Labor/Pendel/main.tex", "main.tex", 1, expect.any(Number), expect.any(Number));
    const v = view();
    expect(v.state.doc.lineAt(v.state.selection.main.head).number).toBe(4);
  });

  it("auto-compiles after a typing pause", async () => {
    const api = latex();
    await zeige(api);
    act(() => view().dispatch({ changes: { from: 0, insert: "% x\n" } }));
    await warte(AUTO_MS / 2);
    expect(api.kompilieren).not.toHaveBeenCalled();
    await warte(AUTO_MS);
    expect(api.kompilieren).toHaveBeenCalledTimes(1);
  });

  it("loading: after 200 ms says what compiles while the old PDF stays", async () => {
    let fertig: (e: KompilierErgebnis) => void = () => {};
    const api = latex({ kompilieren: vi.fn(() => new Promise<KompilierErgebnis>((r) => (fertig = r))) });
    await zeige(api);
    await taste("s");
    expect(badge().textContent).toBe("Kompiliert …");
    await warte(250);
    expect(el.textContent).toContain("Kompiliert main.tex …");
    expect(el.querySelector("[data-testid='pdf']")).not.toBeNull();
    await act(async () => fertig(ergebnis({})));
    expect(el.textContent).not.toContain("Kompiliert main.tex …");
  });

  it("syntax error: red badge, console opens, a click jumps to the line, the tutor gets the message", async () => {
    const meldung = { schwere: "fehler" as const, datei: "main.tex", zeile: 3, text: "Missing } inserted." };
    const api = latex({
      kompilieren: vi.fn(async () => ergebnis({ status: "fehler", ok: false, pdf_veraltet: true, meldungen: [meldung], fehler_anzahl: 1 })),
    });
    await zeige(api);
    await taste("Enter");
    await warte(0);
    expect(badge().textContent).toBe("1 Fehler");
    expect(el.textContent).toContain("Stand veraltet");
    await act(async () => knopf("Zeile 3")!.click());
    const v = view();
    expect(v.state.doc.lineAt(v.state.selection.main.head).number).toBe(3);
    await act(async () => knopf("Fehler an Tutor fragen")!.click());
    expect(tutor.oeffneTutorLeiste).toHaveBeenCalled();
    expect(tutor.legeVor).toHaveBeenCalledWith(expect.stringContaining("Missing } inserted."));
    expect(tutor.legeVor).toHaveBeenCalledWith(expect.stringContaining("\\section{Messung}"));
    // The tutor never changes the text on its own.
    expect(view().state.doc.toString()).toBe(TEX);
  });

  it("no compiler: a clear hint to Tectonic or system TeX", async () => {
    const api = latex({
      laden: vi.fn(async () => ({ ...PROJEKT, pdf_pfad: null })),
      kompilieren: vi.fn(async () => ergebnis({ status: "kein_compiler", ok: false, pdf_pfad: null, hinweis: "Kein LaTeX-Compiler gefunden." })),
    });
    await zeige(api);
    await warte(0);
    // Without a PDF yet it builds once on opening.
    expect(api.kompilieren).toHaveBeenCalledTimes(1);
    expect(el.textContent).toContain("Kein LaTeX-Compiler gefunden");
    expect(el.textContent).toContain("Tectonic");
    expect(el.textContent).toContain("latexmk");
  });

  it("a project that cannot be read says so", async () => {
    await zeige(latex({ laden: vi.fn(async () => Promise.reject("Pfad liegt außerhalb des geöffneten Vaults.")) }));
    expect(el.querySelector("[role='alert']")!.textContent).toContain("außerhalb des geöffneten Vaults");
  });

  it("exports the PDF next to the main file", async () => {
    const api = latex();
    await zeige(api);
    await act(async () => knopf("PDF exportieren")!.click());
    expect(api.exportieren).toHaveBeenCalledWith("/uni/Labor/Pendel/main.tex", "main.tex", "/uni/Labor/Pendel/main.pdf");
    expect(el.textContent).toContain("main.pdf");
  });

  it("opens the console with a fallback error when a build fails with 0 parsed errors (#2484)", async () => {
    const api = latex({
      kompilieren: vi.fn(async () =>
        ergebnis({
          status: "fehler",
          ok: false,
          meldungen: [],
          fehler_anzahl: 0,
          hinweis: "Kompilieren fehlgeschlagen. Prüfe das Compiler-Log.",
          roh_log: "pdflatex: returned 1",
        }),
      ),
    });
    await zeige(api);
    await taste("Enter");
    await warte(0);
    expect(knopf("1 Fehler")).toBeDefined();
    expect(el.textContent).not.toContain("0 Fehler · 0 Warnungen");
    expect(el.textContent).not.toContain("Keine Meldungen.");
    expect(el.textContent).toContain("Kompilieren fehlgeschlagen. Prüfe das Compiler-Log.");
    await act(async () => knopf("Fehler an Tutor fragen")!.click());
    const vorlage = String(tutor.legeVor.mock.calls[0][0]);
    expect(vorlage).toContain("Kompilieren fehlgeschlagen. Prüfe das Compiler-Log.");
    expect(vorlage).not.toContain("Zeile 1");
  });

  it("opens the console with an error message when kompilieren throws", async () => {
    const api = latex({
      kompilieren: vi.fn(async () => {
        throw new Error("Compiler abgestürzt.");
      }),
    });
    await zeige(api);
    await taste("Enter");
    await warte(0);
    expect(knopf("1 Fehler")).toBeDefined();
    expect(el.textContent).toContain("Compiler abgestürzt.");
    expect(el.textContent).not.toContain("Keine Meldungen.");
  });

  it("does not leak an unrelated hinweis into the console when a failed build has hinweis: null", async () => {
    const api = latex({
      kompilieren: vi.fn(async () =>
        ergebnis({ status: "fehler", ok: false, meldungen: [], fehler_anzahl: 0, hinweis: null }),
      ),
    });
    await zeige(api);
    await act(async () => knopf("PDF exportieren")!.click());
    expect(el.textContent).toContain("PDF gespeichert: main.pdf");
    await taste("Enter");
    await warte(0);
    const inhalt = el.querySelector(".latex-konsole-inhalt")!;
    expect(inhalt.textContent).toContain("Kompilieren fehlgeschlagen. Prüfe das Compiler-Log.");
    expect(inhalt.textContent).not.toContain("PDF gespeichert: main.pdf");
  });

  it("does not open the console as 1 Fehler when the build is cancelled", async () => {
    const api = latex({
      kompilieren: vi.fn(async () =>
        ergebnis({
          status: "abgebrochen",
          ok: false,
          meldungen: [],
          fehler_anzahl: 0,
          hinweis: "Kompilieren wurde abgebrochen.",
        }),
      ),
    });
    await zeige(api);
    await taste("Enter");
    await warte(0);
    const konsoleKnopf = el.querySelector<HTMLButtonElement>(".latex-konsole-badge")!;
    expect(konsoleKnopf.getAttribute("aria-expanded")).toBe("false");
    expect(konsoleKnopf.textContent).toBe("0 Fehler · 0 Warnungen");
  });

  it("allows CoachZeile inside .latex-coach to wrap cleanly without clipping or overlap (#2482)", async () => {
    const stil = document.createElement("style");
    stil.textContent = ["../../design/tokens.css", "../../design/base.css", "../schreiben.css", "./latex.css"]
      .map((p) => readFileSync(new URL(p, import.meta.url), "utf8"))
      .join("\n");
    document.head.appendChild(stil);
    try {
      await zeige(latex());
      const flaeche = el.querySelector<HTMLElement>(".latex-flaeche")!;
      const huelle = el.querySelector<HTMLElement>(".latex-coach")!;
      const zeile = huelle.querySelector<HTMLElement>(".coach-zeile")!;
      const teile = [...huelle.querySelectorAll<HTMLElement>(".coach-teil")];
      const legende = huelle.querySelector<HTMLElement>(".coach-legende")!;
      const meldung = huelle.querySelector<HTMLElement>(".coach-meldung")!;
      expect(getComputedStyle(flaeche).minWidth).toMatch(/^0(px)?$/);
      expect(getComputedStyle(huelle).minWidth).toMatch(/^0(px)?$/);
      expect(getComputedStyle(zeile).flexWrap).toBe("wrap");
      expect(getComputedStyle(zeile).minWidth).toMatch(/^0(px)?$/);
      expect(teile.length).toBeGreaterThanOrEqual(2);
      for (const teil of teile) {
        expect(getComputedStyle(teil).flexWrap).toBe("wrap");
        expect(getComputedStyle(teil).minWidth).toMatch(/^0(px)?$/);
        expect(getComputedStyle(teil).width).toBe("auto");
        expect(getComputedStyle(teil).overflow).not.toBe("hidden");
      }
      expect(getComputedStyle(legende).flexWrap).toBe("wrap");
      expect(getComputedStyle(legende).minWidth).toMatch(/^0(px)?$/);
      expect(getComputedStyle(meldung).overflow).not.toBe("hidden");
    } finally {
      stil.remove();
    }
  });

  // happy-dom does no layout, so this pins the rules; the px were measured in the real app.
  it("keeps the editor's height in a low, narrow column of Dateien without clipping toolbar or Auftrag (#2792)", () => {
    const stil = document.createElement("style");
    stil.textContent = ["../../design/tokens.css", "../../design/base.css", "../schreiben.css", "./latex.css"]
      .map((p) => readFileSync(new URL(p, import.meta.url), "utf8"))
      .join("\n");
    document.head.appendChild(stil);
    const spalte = document.createElement("div");
    spalte.className = "explorer-inhalt";
    spalte.innerHTML = `<div class="latex-flaeche"><header class="latex-flaeche-kopf"></header>
      <div class="latex-flaeche-teile"><div class="latex-konsole"></div></div>
      <div class="latex-coach"><aside class="schreiben-rand"></aside></div></div>`;
    document.body.appendChild(spalte);
    try {
      const von = (auswahl: string) => getComputedStyle(spalte.querySelector(auswahl)!);
      // The column scrolls and the row with the editor never shrinks: 15rem less the console's 50 % leaves 120 px.
      expect(getComputedStyle(spalte).overflow).toBe("hidden auto");
      expect(von(".latex-flaeche").flexShrink).toBe("0");
      expect(von(".latex-flaeche-teile").flexShrink).toBe("0");
      expect(von(".latex-flaeche-teile").flexBasis).toMatch(/^(15rem|240px)$/);
      expect(von(".latex-konsole").maxHeight).toBe("50%");
      // Toolbar and coach show everything: they wrap and grow, the column scrolls.
      expect(von(".latex-flaeche-kopf").flexWrap).toBe("wrap");
      expect(von(".latex-coach").maxHeight).toMatch(/^(none)?$/);
      expect(von(".schreiben-rand").width).toBe("auto");
    } finally {
      spalte.remove();
      stil.remove();
    }
  });

  it("keeps the open error console bounded inside .latex-flaeche-teile with internal scrolling (#2507)", async () => {
    const stil = document.createElement("style");
    stil.textContent = ["../../design/tokens.css", "../../design/base.css", "../schreiben.css", "./latex.css"]
      .map((p) => readFileSync(new URL(p, import.meta.url), "utf8"))
      .join("\n");
    document.head.appendChild(stil);
    try {
      const meldung = { schwere: "fehler" as const, datei: "broken.tex", zeile: 5, text: "Undefined control sequence." };
      const api = latex({
        kompilieren: vi.fn(async () =>
          ergebnis({ status: "fehler", ok: false, meldungen: [meldung], fehler_anzahl: 1, roh_log: "! Undefined control sequence." }),
        ),
      });
      await zeige(api);
      await taste("Enter");
      await warte(0);

      const teile = el.querySelector<HTMLElement>(".latex-flaeche-teile")!;
      const links = el.querySelector<HTMLElement>(".latex-links")!;
      const konsole = el.querySelector<HTMLElement>(".latex-konsole")!;
      const badgeKnopf = el.querySelector<HTMLElement>(".latex-konsole-badge")!;
      const inhalt = el.querySelector<HTMLElement>(".latex-konsole-inhalt")!;

      expect(getComputedStyle(teile).overflow).toBe("hidden");
      expect(getComputedStyle(teile).minHeight).toMatch(/^0(px)?$/);
      expect(getComputedStyle(links).overflow).toBe("hidden");
      expect(getComputedStyle(links).minHeight).toMatch(/^0(px)?$/);

      const ks = getComputedStyle(konsole);
      expect(ks.display).toBe("flex");
      expect(ks.flexDirection).toBe("column");
      expect(ks.minHeight).toMatch(/^0(px)?$/);
      expect(ks.maxHeight).toBe("50%");
      expect(ks.overflow).toBe("hidden");

      const bs = getComputedStyle(badgeKnopf);
      expect(bs.alignSelf).toBe("flex-start");
      expect(bs.flexShrink).toBe("0");

      const is = getComputedStyle(inhalt);
      expect(is.minHeight).toMatch(/^0(px)?$/);
      expect(is.overflowY).toBe("auto");
      expect(is.flexGrow).toBe("1");
      expect(is.flexShrink).toBe("1");
      expect(is.maxHeight).toMatch(/^(none)?$/);
    } finally {
      stil.remove();
    }
  });

  it("shows dirty indicator on edit and clears it after a successful build, with HansLeiste bottom clearance", async () => {
    const api = latex();
    await zeige(api);
    expect(badge().getAttribute("data-dirty")).toBeNull();
    expect(el.querySelector(".latex-dirty-punkt")).toBeNull();
    act(() => view().dispatch({ changes: { from: 0, insert: "% edit\n" } }));
    expect(badge().textContent).toBe("Änderungen offen");
    expect(badge().getAttribute("data-dirty")).toBe("true");
    expect(el.querySelector(".latex-dirty-punkt")).not.toBeNull();
    await taste("Enter");
    await warte(0);
    expect(badge().getAttribute("data-dirty")).toBeNull();
    expect(el.querySelector(".latex-dirty-punkt")).toBeNull();
    expect(badge().textContent).toBe("OK · 0,9 s");

    const css = ["./latex.css"].map((p) => readFileSync(new URL(p, import.meta.url), "utf8"))[0];
    expect(css).toMatch(/:root:has\(\.hans-leiste\)\s*:is\(\.latex-flaeche,\s*\.latex-platz\)\s*\{[^}]*padding-bottom:\s*var\(--leiste-unten,\s*0rem\)/s);
    expect(css).toMatch(/:root:has\(\.hans-leiste\)\s*:is\(\.latex-aufgeklappt,\s*\.latex-aufgeklappt\s*>\s*\.latex-flaeche\)\s*\{[^}]*padding-bottom:\s*0/s);
    expect(css).not.toContain("--warn");
    expect(css).toMatch(/\.latex-stand\[data-dirty="true"\]\s*\{[^}]*color:\s*var\(--status-hilfe\)/s);
  });

  it("keeps dirty indicator when edits happen while a build is running", async () => {
    let fertig: (e: KompilierErgebnis) => void = () => {};
    const api = latex({ kompilieren: vi.fn(() => new Promise<KompilierErgebnis>((r) => (fertig = r))) });
    await zeige(api);
    await taste("Enter");
    expect(badge().textContent).toBe("Kompiliert …");
    act(() => view().dispatch({ changes: { from: 0, insert: "% while building\n" } }));
    expect(badge().getAttribute("data-dirty")).toBe("true");
    await act(async () => fertig(ergebnis({})));
    expect(badge().getAttribute("data-dirty")).toBe("true");
    expect(badge().textContent).toBe("Änderungen offen");
    expect(el.querySelector(".latex-dirty-punkt")).not.toBeNull();
  });

  it("supports startAnsicht, kopfAktionen and onPdfNeu for board overlays", async () => {
    const onPdfNeu = vi.fn();
    const api = latex();
    await act(async () =>
      root.render(
        <LatexArbeitsflaeche
          pfad="/uni/Labor/Pendel/main.tex"
          speichern={vi.fn(async () => {})}
          startAnsicht="editor"
          onPdfNeu={onPdfNeu}
          kopfAktionen={<button type="button">Aufs Board</button>}
          latex={api}
        />,
      ),
    );
    await warte(0);
    expect(el.querySelector(".latex-flaeche-teile")?.getAttribute("data-ansicht")).toBe("editor");
    expect(knopf("Aufs Board")).toBeDefined();
    await taste("Enter");
    await warte(0);
    expect(onPdfNeu).toHaveBeenCalledWith("main.tex");

    onPdfNeu.mockClear();
    api.kompilieren = vi.fn(async () => ergebnis({ ok: false, status: "fehler", pdf_veraltet: true }));
    await taste("Enter");
    await warte(0);
    expect(onPdfNeu).not.toHaveBeenCalled();
  });

  it("collapses Split and outline by container width (not only window.matchMedia) and keeps manual outline toggle (#2973)", async () => {
    const altRO = globalThis.ResizeObserver;
    const altMM = window.matchMedia;
    let beobachter: ResizeObserverCallback | null = null;
    let ziel: Element | null = null;
    let breite = 520;
    const rectSpy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const w = this.classList?.contains("latex-flaeche") ? breite : 0;
      return { x: 0, y: 0, width: w, height: 600, top: 0, left: 0, right: w, bottom: 600, toJSON: () => ({}) } as DOMRect;
    });
    class FakeResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        beobachter = cb;
      }
      observe(el: Element) {
        ziel = el;
      }
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;
    window.matchMedia = vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as MediaQueryList);
    try {
      await zeige(latex());
      // Narrow 520 px container (1280x800 with tree + tutor) collapses Split -> editor and hides outline.
      expect(el.querySelector(".latex-flaeche-teile")?.getAttribute("data-ansicht")).toBe("editor");
      expect(knopf("Split")).toBeUndefined();
      expect(el.querySelector("aside.latex-gliederung")).toBeNull();
      expect(knopf("Gliederung")?.getAttribute("aria-pressed")).toBe("false");

      // Widening back to >= 800 px restores Split and outline automatically when the user has not overridden it.
      breite = 920;
      await act(async () => {
        beobachter?.([{ target: ziel!, contentRect: { width: 920 } as DOMRectReadOnly } as ResizeObserverEntry], {} as ResizeObserver);
      });
      expect(el.querySelector(".latex-flaeche-teile")?.getAttribute("data-ansicht")).toBe("split");
      expect(knopf("Split")).toBeDefined();
      expect(el.querySelector("aside.latex-gliederung")).not.toBeNull();

      // Narrowing again collapses outline again, and the user can still open it manually.
      breite = 480;
      await act(async () => {
        beobachter?.([{ target: ziel!, contentRect: { width: 480 } as DOMRectReadOnly } as ResizeObserverEntry], {} as ResizeObserver);
      });
      expect(el.querySelector("aside.latex-gliederung")).toBeNull();
      await act(async () => knopf("Gliederung")!.click());
      expect(el.querySelector("aside.latex-gliederung")).not.toBeNull();
      expect(knopf("Gliederung")?.getAttribute("aria-pressed")).toBe("true");
    } finally {
      rectSpy.mockRestore();
      globalThis.ResizeObserver = altRO;
      window.matchMedia = altMM;
    }
  });

  it("falls back to window.matchMedia when ResizeObserver is unavailable (#2973)", async () => {
    const altRO = globalThis.ResizeObserver;
    const altMM = window.matchMedia;
    (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver = undefined;
    window.matchMedia = vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as MediaQueryList);
    try {
      await zeige(latex());
      expect(el.querySelector(".latex-flaeche-teile")?.getAttribute("data-ansicht")).toBe("editor");
      expect(knopf("Split")).toBeUndefined();
      expect(el.querySelector("aside.latex-gliederung")).toBeNull();
    } finally {
      globalThis.ResizeObserver = altRO;
      window.matchMedia = altMM;
    }
  });

  it("renders .cm-tooltip-autocomplete outside .latex-flaeche-teile so overflow: hidden cannot clip it (#2973)", async () => {
    await zeige(latex());
    const v = view();
    act(() => {
      const pos = v.state.doc.length;
      const einfuegen = () => v.state.update({ changes: { from: pos, to: pos, insert: "\\" }, selection: { anchor: pos + 1 }, userEvent: "input.type" });
      if (!v.state.facet(EditorView.inputHandler).some((h) => h(v, pos, pos, "\\", einfuegen))) v.dispatch(einfuegen());
    });
    for (let i = 0; i < 40 && !document.body.querySelector(".cm-tooltip-autocomplete"); i++) await warte(20);
    const popup = document.body.querySelector(".cm-tooltip-autocomplete");
    expect(popup).not.toBeNull();
    const teile = el.querySelector(".latex-flaeche-teile")!;
    expect(teile.contains(popup)).toBe(false);
  });

  it("themes .cm-tooltip-autocomplete with app design tokens in dark and light mode (#2998)", async () => {
    const [tokensCss, latexCss] = ["../../design/tokens.css", "./latex.css"].map((p) => readFileSync(new URL(p, import.meta.url), "utf8"));
    const style = document.createElement("style");
    style.textContent = `${tokensCss}\n${latexCss}`;
    document.head.append(style);
    const prevTheme = document.documentElement.getAttribute("data-theme");
    try {
      await zeige(latex());
      const v = view();
      act(() => {
        const pos = v.state.doc.length;
        const einfuegen = () => v.state.update({ changes: { from: pos, to: pos, insert: "\\" }, selection: { anchor: pos + 1 }, userEvent: "input.type" });
        if (!v.state.facet(EditorView.inputHandler).some((h) => h(v, pos, pos, "\\", einfuegen))) v.dispatch(einfuegen());
      });
      for (let i = 0; i < 40 && !document.body.querySelector(".cm-tooltip-autocomplete ul li[aria-selected]"); i++) await warte(20);
      const popup = document.body.querySelector<HTMLElement>(".cm-tooltip.cm-tooltip-autocomplete");
      const selected = popup?.querySelector<HTMLElement>("ul > li[aria-selected]");
      const unselected = popup?.querySelector<HTMLElement>("ul > li:not([aria-selected])");
      const detail = popup?.querySelector<HTMLElement>(".cm-completionDetail");
      expect(popup).not.toBeNull();
      expect(selected).not.toBeNull();
      expect(unselected).not.toBeNull();
      expect(detail).not.toBeNull();

      // Verify latex.css declares token-based autocomplete rules with specificity higher than CodeMirror's baseTheme.
      expect(latexCss).toMatch(/:root\s+body\s+\.cm-tooltip\.cm-tooltip-autocomplete\s*\{[^}]*background:\s*var\(--sheet\)/);
      expect(latexCss).toMatch(/:root\s+body\s+\.cm-tooltip\.cm-tooltip-autocomplete\s*\{[^}]*color:\s*var\(--ink\)/);
      expect(latexCss).toMatch(/:root\s+body\s+\.cm-tooltip\.cm-tooltip-autocomplete\s*>\s*ul\s*>\s*li\[aria-selected\]\s*\{[^}]*background:\s*var\(--accent-soft\)/);
      expect(latexCss).toMatch(/:root\s+body\s+\.cm-tooltip\.cm-tooltip-autocomplete\s+\.cm-completionDetail\s*\{[^}]*color:\s*var\(--muted\)/);

      // Verify computed styles resolve cleanly in both dark and light mode (never white-on-white).
      document.documentElement.setAttribute("data-theme", "dunkel");
      expect(getComputedStyle(popup!).backgroundColor).not.toBe("rgb(245, 245, 245)");
      expect(getComputedStyle(popup!).backgroundColor).not.toBe(getComputedStyle(unselected!).color);
      expect(getComputedStyle(selected!).backgroundColor).not.toBe("rgb(17, 119, 204)");

      document.documentElement.setAttribute("data-theme", "hell");
      expect(getComputedStyle(popup!).backgroundColor).not.toBe(getComputedStyle(unselected!).color);
      expect(getComputedStyle(selected!).backgroundColor).not.toBe("rgb(17, 119, 204)");
    } finally {
      style.remove();
      if (prevTheme === null) document.documentElement.removeAttribute("data-theme");
      else document.documentElement.setAttribute("data-theme", prevTheme);
    }
  });

  it("renders a compact, grouped header with accessible Auto toggle and token-sized controls (2994)", async () => {
    const [tokensCss, baseCss, css] = ["../../design/tokens.css", "../../design/base.css", "./latex.css"].map((p) =>
      readFileSync(new URL(p, import.meta.url), "utf8"),
    );
    const stil = document.createElement("style");
    stil.textContent = `${tokensCss}\n${baseCss}\n${css}`;
    document.head.append(stil);
    try {
      await zeige(latex());
      const kopf = el.querySelector<HTMLElement>("header.latex-flaeche-kopf")!;
      expect(kopf).not.toBeNull();
      const gruppen = kopf.querySelectorAll(".latex-kopf-gruppe");
      expect(gruppen.length).toBeGreaterThanOrEqual(4);
      expect(kopf.querySelector(".latex-kopf-titel")?.getAttribute("aria-label")).toBe("main.tex");
      expect(kopf.querySelector("[data-testid='latex-stand']")).not.toBeNull();

      const autoKnopf = kopf.querySelector<HTMLButtonElement>("button[aria-label^='Auto-Kompilieren']")!;
      expect(autoKnopf).not.toBeNull();
      expect(autoKnopf.textContent?.trim()).toBe("Auto");
      const vorher = autoKnopf.getAttribute("aria-pressed");
      await act(async () => autoKnopf.click());
      expect(autoKnopf.getAttribute("aria-pressed")).not.toBe(vorher);
      expect(autoKnopf.getAttribute("aria-label")).toBe(vorher === "true" ? "Auto-Kompilieren aus" : "Auto-Kompilieren an");
      // Restore default Auto setting for subsequent tests.
      await act(async () => autoKnopf.click());

      expect(getComputedStyle(kopf).flexWrap).toBe("wrap");
      expect(css).toMatch(/\.latex-kopf-gruppe\s*>\s*button\s*\{[^}]*min-height:\s*var\(--knopf-h-klein\)/s);
      expect(css).toMatch(/\.latex-kopf-haupt\s*>\s*select\s*\{[^}]*min-height:\s*var\(--knopf-h-klein\)/s);
    } finally {
      stil.remove();
    }
  });

  it("minimizes and restores Gliederung, Editor, PDF and prevents hiding both Editor and PDF (#3003)", async () => {
    await zeige(latex());
    const btn = (label: string) => el.querySelector<HTMLButtonElement>(`button[aria-label='${label}']`)!;

    // Minimize Gliederung -> outline unmounts, slim restore strip appears, header button updates.
    await act(async () => btn("Gliederung minimieren").click());
    expect(el.querySelector("aside.latex-gliederung")).toBeNull();
    expect(knopf("Gliederung")?.getAttribute("aria-pressed")).toBe("false");
    expect(btn("Gliederung wiederherstellen")).not.toBeNull();

    // Restore Gliederung from the slim strip.
    await act(async () => btn("Gliederung wiederherstellen").click());
    expect(el.querySelector("aside.latex-gliederung")).not.toBeNull();

    // Minimize PDF -> Editor fills and its minimize button is disabled so both cannot disappear.
    await act(async () => btn("PDF-Vorschau minimieren").click());
    expect(el.querySelector(".latex-vorschau")?.hasAttribute("hidden")).toBe(true);
    expect(el.querySelector(".latex-links")?.hasAttribute("hidden")).toBe(false);
    expect(btn("PDF-Vorschau wiederherstellen")).not.toBeNull();
    expect(btn(".tex-Editor minimieren").disabled).toBe(true);

    // Restore PDF, then minimize Editor -> PDF fills and its minimize button is disabled.
    await act(async () => btn("PDF-Vorschau wiederherstellen").click());
    expect(el.querySelector(".latex-vorschau")?.hasAttribute("hidden")).toBe(false);
    await act(async () => btn(".tex-Editor minimieren").click());
    expect(el.querySelector(".latex-links")?.hasAttribute("hidden")).toBe(true);
    expect(el.querySelector(".latex-vorschau")?.hasAttribute("hidden")).toBe(false);
    expect(btn("PDF-Vorschau minimieren").disabled).toBe(true);
    await act(async () => btn(".tex-Editor wiederherstellen").click());
    expect(el.querySelector(".latex-links")?.hasAttribute("hidden")).toBe(false);
  });

  it("resizes Gliederung, Editor/PDF split and open Konsole with bounds via keyboard and resets on double-click (#3003)", async () => {
    await zeige(latex());
    const sep = (label: string) => el.querySelector<HTMLElement>(`[role='separator'][aria-label='${label}']`)!;

    const gliederungSep = sep("Breite der Gliederung ändern");
    expect(gliederungSep).not.toBeNull();
    await act(async () => {
      gliederungSep.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    });
    expect(Number(gliederungSep.getAttribute("aria-valuenow"))).toBe(240);
    await act(async () => {
      gliederungSep.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    expect(Number(gliederungSep.getAttribute("aria-valuenow"))).toBe(224);

    const splitSep = sep("Verhältnis zwischen Editor und PDF ändern");
    expect(splitSep).not.toBeNull();
    await act(async () => {
      splitSep.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    });
    expect(Number(splitSep.getAttribute("aria-valuenow"))).toBe(52);
    // Double-click resets split back to 50 %.
    await act(async () => {
      splitSep.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    expect(Number(splitSep.getAttribute("aria-valuenow"))).toBe(50);

    // Open console -> horizontal resize separator appears with bounds.
    await act(async () => el.querySelector<HTMLButtonElement>(".latex-konsole-badge")!.click());
    const konsoleSep = sep("Höhe der Konsole ändern");
    expect(konsoleSep).not.toBeNull();
    await act(async () => {
      konsoleSep.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }));
    });
    expect(Number(konsoleSep.getAttribute("aria-valuenow"))).toBe(176);
    expect(JSON.parse(localStorage.getItem("lern.latex.layout")!).konsoleHoehe).toBe(176);
  });

  it("reorders .tex, PDF and Gliederung via move buttons and drag-and-drop and persists across remount (#3003)", async () => {
    await zeige(latex());
    const btn = (label: string) => el.querySelector<HTMLButtonElement>(`button[aria-label='${label}']`)!;
    const ordnung = (sel: string) => Number(el.querySelector<HTMLElement>(sel)!.style.order);

    // Initially: Gliederung (0), Editor (2), PDF (4).
    expect(ordnung(".latex-gliederung")).toBeLessThan(ordnung(".latex-links"));
    expect(ordnung(".latex-links")).toBeLessThan(ordnung(".latex-vorschau"));

    // Move PDF left -> swaps with Editor.
    await act(async () => btn("PDF-Vorschau nach links verschieben").click());
    expect(ordnung(".latex-vorschau")).toBeLessThan(ordnung(".latex-links"));

    // Drag-and-drop Gliederung onto Editor -> swaps positions.
    const gliedKopf = el.querySelector<HTMLElement>(".latex-gliederung .latex-panel-kopf")!;
    const editorPanel = el.querySelector<HTMLElement>(".latex-links")!;
    await act(async () => {
      gliedKopf.dispatchEvent(new Event("dragstart", { bubbles: true }));
      editorPanel.dispatchEvent(new Event("dragover", { bubbles: true, cancelable: true }));
      editorPanel.dispatchEvent(new Event("drop", { bubbles: true, cancelable: true }));
    });
    expect(ordnung(".latex-links")).toBeLessThan(ordnung(".latex-gliederung"));

    // Remount -> persisted order [editor, pdf, gliederung] is restored; reset restores default.
    const gespeichert = localStorage.getItem("lern.latex.layout");
    expect(gespeichert).not.toBeNull();
    act(() => root.unmount());
    root = createRoot(el);
    await zeige(latex());
    expect(ordnung(".latex-links")).toBeLessThan(ordnung(".latex-vorschau"));
    expect(ordnung(".latex-vorschau")).toBeLessThan(ordnung(".latex-gliederung"));

    // Explicit startAnsicht="editor" (board overlay) is respected even if stored layout differs.
    act(() => root.unmount());
    root = createRoot(el);
    await act(async () =>
      root.render(<LatexArbeitsflaeche pfad="/uni/Labor/Pendel/main.tex" speichern={vi.fn(async () => {})} startAnsicht="editor" latex={latex()} />),
    );
    await warte(0);
    expect(el.querySelector(".latex-flaeche-teile")?.getAttribute("data-ansicht")).toBe("editor");

    await act(async () => knopf("Layout zurücksetzen")!.click());
    expect(ordnung(".latex-gliederung")).toBeLessThan(ordnung(".latex-links"));
    expect(ordnung(".latex-links")).toBeLessThan(ordnung(".latex-vorschau"));
    expect(localStorage.getItem("lern.latex.layout")).toBeNull();
  });

  it("drops a panel head onto .cm-content without inserting text into the .tex source (#3003)", async () => {
    const api = latex();
    const speichern = await zeige(api);
    const ordnung = (sel: string) => Number(el.querySelector<HTMLElement>(sel)!.style.order);
    const pdfKopf = el.querySelector<HTMLElement>(".latex-vorschau .latex-panel-kopf")!;
    const cmContent = el.querySelector<HTMLElement>(".cm-content")!;

    const daten = new Map<string, string>();
    const dt = {
      effectAllowed: "none",
      dropEffect: "none",
      files: [] as unknown as FileList,
      items: [] as unknown as DataTransferItemList,
      get types() {
        return [...daten.keys()];
      },
      setData: (typ: string, wert: string) => {
        daten.set(typ.toLowerCase() === "text" ? "text/plain" : typ.toLowerCase(), wert);
      },
      getData: (typ: string) => daten.get(typ.toLowerCase() === "text" ? "text/plain" : typ.toLowerCase()) ?? "",
      clearData: (typ?: string) => (typ ? daten.delete(typ.toLowerCase()) : daten.clear()),
    } as unknown as DataTransfer;

    const dragEvent = (typ: string) => {
      const ev = new Event(typ, { bubbles: true, cancelable: true }) as DragEvent;
      Object.defineProperty(ev, "dataTransfer", { value: dt });
      return ev;
    };

    expect(ordnung(".latex-links")).toBeLessThan(ordnung(".latex-vorschau"));
    await act(async () => {
      pdfKopf.dispatchEvent(dragEvent("dragstart"));
      cmContent.dispatchEvent(dragEvent("dragover"));
      cmContent.dispatchEvent(dragEvent("drop"));
    });
    expect(dt.getData("text/plain")).toBe("");
    expect(dt.getData("Text")).toBe("");
    expect(dt.getData("application/x-latex-panel")).toBe("pdf");
    expect(view().state.doc.toString()).toBe(TEX);
    expect(speichern).not.toHaveBeenCalled();
    expect(ordnung(".latex-vorschau")).toBeLessThan(ordnung(".latex-links"));
  });

  it("does not persist tab switches from a narrow container into the wide layout (#3003)", async () => {
    const altRO = globalThis.ResizeObserver;
    const altMM = window.matchMedia;
    let breite = 700;
    const rectSpy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const w = this.classList?.contains("latex-flaeche") ? breite : 0;
      return { x: 0, y: 0, width: w, height: 600, top: 0, left: 0, right: w, bottom: 600, toJSON: () => ({}) } as DOMRect;
    });
    class FakeResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;
    window.matchMedia = vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as MediaQueryList);
    try {
      await zeige(latex());
      expect(el.querySelector(".latex-flaeche-teile")?.getAttribute("data-ansicht")).toBe("editor");
      await act(async () => knopf("PDF")!.click());
      expect(el.querySelector(".latex-flaeche-teile")?.getAttribute("data-ansicht")).toBe("pdf");
      expect(localStorage.getItem("lern.latex.layout")).toBeNull();
      expect(knopf("Layout zurücksetzen")).toBeUndefined();

      // Reopen in a wide container -> must still be Split with both panels visible.
      act(() => root.unmount());
      breite = 1280;
      root = createRoot(el);
      await zeige(latex());
      expect(el.querySelector(".latex-flaeche-teile")?.getAttribute("data-ansicht")).toBe("split");
      expect(el.querySelector(".latex-links")?.hasAttribute("hidden")).toBe(false);
      expect(el.querySelector(".latex-vorschau")?.hasAttribute("hidden")).toBe(false);
    } finally {
      rectSpy.mockRestore();
      globalThis.ResizeObserver = altRO;
      window.matchMedia = altMM;
    }
  });

  it("flushes pending debounced edits on window close and waits for pending save before reloading", async () => {
    let finishSave!: () => void;
    const speichernA = vi.fn(() => new Promise<void>((r) => (finishSave = r)));
    const api = latex();
    await zeige(api, speichernA);

    act(() => view().dispatch({ changes: { from: TEX.indexOf("Die"), insert: "Wichtig. " } }));
    expect(speichernA).not.toHaveBeenCalled();

    // Window close (`allesSpeichern` / `onCloseRequested` / `pagehide`) must flush the debounced edit.
    let flushPromise!: Promise<void>;
    await act(async () => {
      flushPromise = allesSpeichern();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(speichernA).toHaveBeenCalledTimes(1);
    expect(speichernA).toHaveBeenCalledWith(TEX, expect.stringContaining("Wichtig. Die Stopuhr"));
    await act(async () => {
      finishSave();
      await flushPromise;
    });

    // Switching away while a save is in flight and switching back waits for the pending save before loading.
    let finishSwitchSave!: () => void;
    speichernA.mockImplementationOnce(() => new Promise<void>((r) => (finishSwitchSave = r)));
    act(() => view().dispatch({ changes: { from: 0, insert: "% vor wechsel\n" } }));

    const pfadB = "/uni/Labor/Pendel/anhang.tex";
    const projektB: LatexProjekt = { ...PROJEKT, aktive_datei: "anhang.tex", inhalt: "% B\n" };
    vi.mocked(api.laden).mockClear();
    vi.mocked(api.laden).mockImplementation(async (p) => (p === pfadB ? projektB : PROJEKT));

    await act(async () => root.render(<LatexArbeitsflaeche pfad={pfadB} speichern={vi.fn(async () => {})} latex={api} />));
    await warte(0);
    expect(speichernA).toHaveBeenCalledTimes(2);

    // Switch back to main.tex while its close-flush is still unresolved.
    await act(async () => root.render(<LatexArbeitsflaeche pfad="/uni/Labor/Pendel/main.tex" speichern={speichernA} latex={api} />));
    await warte(0);
    expect(vi.mocked(api.laden).mock.calls.filter(([p]) => p === "/uni/Labor/Pendel/main.tex")).toHaveLength(0);

    await act(async () => {
      finishSwitchSave();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(vi.mocked(api.laden).mock.calls.filter(([p]) => p === "/uni/Labor/Pendel/main.tex")).toHaveLength(1);
  });

  it("ignores a late latex.laden response from a previous file after switching pfad", async () => {
    const pfadA = "/uni/Labor/Pendel/main.tex";
    const pfadB = "/uni/Labor/Pendel/anhang.tex";
    const projektB: LatexProjekt = { ...PROJEKT, aktive_datei: "anhang.tex", inhalt: "\\section{Anhang}\nText B.\n" };
    let resolveA!: (p: LatexProjekt) => void;
    const api = latex({
      laden: vi.fn((p: string) => (p === pfadA ? new Promise<LatexProjekt>((r) => (resolveA = r)) : Promise.resolve(projektB))),
    });
    const speichernA = vi.fn(async () => {});
    const speichernB = vi.fn(async () => {});

    await act(async () => root.render(<LatexArbeitsflaeche pfad={pfadA} speichern={speichernA} latex={api} />));
    await act(async () => root.render(<LatexArbeitsflaeche pfad={pfadB} speichern={speichernB} latex={api} />));
    await warte(0);
    expect(view().state.doc.toString()).toBe(projektB.inhalt);

    // Late resolve for A.tex must not overwrite B.tex's project, textRef, or speicher.
    await act(async () => {
      resolveA(PROJEKT);
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(el.querySelector(".latex-kopf-titel")?.textContent).toBe("anhang.tex");
    expect(view().state.doc.toString()).toBe(projektB.inhalt);

    act(() => view().dispatch({ changes: { from: 0, insert: "% edit B\n" } }));
    await taste("Enter");
    await warte(0);
    expect(speichernA).not.toHaveBeenCalled();
    expect(speichernB).toHaveBeenCalledWith(projektB.inhalt, `% edit B\n${projektB.inhalt}`);
  });

  it("ignores a late latex.kompilieren response from a previous file after switching pfad", async () => {
    const pfadA = "/uni/Labor/Pendel/main.tex";
    const pfadB = "/uni/Labor/Pendel/anhang.tex";
    const projektB: LatexProjekt = { ...PROJEKT, aktive_datei: "anhang.tex", inhalt: "\\section{Anhang}\nText B.\n" };
    let resolveCompileA!: (e: KompilierErgebnis) => void;
    const onPdfNeu = vi.fn();
    const api = latex({
      laden: vi.fn(async (p: string) => (p === pfadB ? projektB : PROJEKT)),
      kompilieren: vi.fn(() => new Promise<KompilierErgebnis>((r) => (resolveCompileA = r))),
    });

    await act(async () => root.render(<LatexArbeitsflaeche pfad={pfadA} speichern={vi.fn(async () => {})} onPdfNeu={onPdfNeu} latex={api} />));
    await warte(0);
    await taste("Enter");
    expect(badge().textContent).toBe("Kompiliert …");

    // Switch to B.tex while A.tex is still compiling.
    vi.mocked(api.laden).mockClear();
    await act(async () => root.render(<LatexArbeitsflaeche pfad={pfadB} speichern={vi.fn(async () => {})} onPdfNeu={onPdfNeu} latex={api} />));
    await warte(0);

    // Late compile response for A.tex must not touch B.tex's state, PDF, or trigger a reload of A.tex.
    await act(async () => {
      resolveCompileA(ergebnis({ status: "fehler", ok: false, fehler_anzahl: 2, pdf_pfad: "/x/a.pdf", pdf_veraltet: false }));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(el.querySelector(".latex-kopf-titel")?.textContent).toBe("anhang.tex");
    expect(badge().textContent).toBe("Bereit");
    expect(onPdfNeu).not.toHaveBeenCalled();
    expect(vi.mocked(api.laden).mock.calls.filter(([p]) => p === pfadA)).toHaveLength(0);
  });

  it("switches sidebar between Gliederung and Daten, shows 3-color seals, recomputes all, and inserts plot via PlotDialog (FT3567)", async () => {
    const projektMitDaten: LatexProjekt = {
      ...PROJEKT,
      dateien: [
        "main.tex",
        "daten/pendel.csv",
        "plots/pendel.plot.json",
        "plots/spektrum.plot.json",
        "generiert/werte.tex",
      ],
    };
    const provOk = {
      runner_version: "1.0.0",
      rohdatei_sha256: "a",
      spec_sha256: "b",
      werte_sha256: "c",
      n_punkte: 10,
      n_ausgeschlossen: 0,
      x_min: 0,
      x_max: 1,
      y_min: 0,
      y_max: 4,
      chi2_red: 1.02,
      freiheitsgrade: 8,
      pruefsiegel: "ok" as const,
      fehler: [],
      unsicherheiten: [{ makro: "FockGNull", wert: 9.81, u_a: 0.02, u_b: 0.01, u_c: 0.02, einheit: "m/s^2" }],
    };
    const api = latex({
      laden: vi.fn(async (p: string) =>
        p.endsWith("generiert/werte.tex")
          ? { ...projektMitDaten, aktive_datei: "generiert/werte.tex", inhalt: "\\newcommand{\\FockGNull}{\\SI{9.81}{m/s^2}}" }
          : projektMitDaten,
      ),
      plotProvenanceLesen: vi.fn(async (_root: string, name: string) => {
        if (name === "pendel") return provOk;
        throw new Error("not found");
      }),
      plotSpecSpeichern: vi.fn(async () => {}),
      plotAusfuehren: vi.fn(async (_root: string, spec: string) => ({
        ok: true,
        pdf_pfad: `/uni/Labor/Pendel/${spec.replace(".plot.json", ".pdf")}`,
        werte_tex_pfad: "/uni/Labor/Pendel/generiert/werte.tex",
        provenance_pfad: `/uni/Labor/Pendel/${spec.replace(".plot.json", ".provenance.json")}`,
        provenance: provOk,
        stdout: "",
        stderr: "",
        dauer_ms: 150,
      })),
      datenVorschau: vi.fn(async () => ({
        trenner: ";",
        dezimalzeichen: ",",
        encoding: "UTF-8",
        uebersprungene_zeilen: 1,
        spalten: ["l", "T2"],
        einheiten: ["m", "s^2"],
        blaetter: [],
        gewaehltes_blatt: null,
        zeilen: [["0,5", "2,0"]],
        problem_zellen: [],
        statistik: [],
        gesamt_zeilen: 10,
      })),
    });

    await zeige(api);
    await warte(0);

    // Header shows overall badge (veraltet because spektrum has no provenance yet) + Alle neu rechnen
    const gesamt = el.querySelector("[data-testid=\"latex-plot-gesamt\"]")!;
    expect(gesamt).not.toBeNull();
    expect(gesamt.getAttribute("data-siegel")).toBe("veraltet");
    expect(gesamt.textContent).toContain("⟳ Veraltet");

    // Switch sidebar tab to Daten
    const datenTab = [...el.querySelectorAll<HTMLButtonElement>("aside.latex-gliederung [role=\"tab\"]")].find(
      (b) => b.textContent === "Daten",
    )!;
    await act(async () => datenTab.click());
    expect(el.querySelector("[data-testid=\"latex-daten-fach\"]")).not.toBeNull();
    expect(el.querySelector("[data-testid=\"plot-eintrag-pendel\"]")?.textContent).toContain("✓ Rechenkern · aktuell");
    expect(el.querySelector("[data-testid=\"plot-eintrag-spektrum\"]")?.textContent).toContain("⟳ Veraltet");

    // 1-click "Alle neu rechnen" updates overall badge to ok
    await act(async () => knopf("Alle neu rechnen")!.click());
    await warte(0);
    expect(api.plotAusfuehren).toHaveBeenCalledTimes(2);
    expect(el.querySelector("[data-testid=\"latex-plot-gesamt\"]")?.getAttribute("data-siegel")).toBe("ok");

    // Open PlotDialog from raw file row and insert figure block into editor
    const plotBtn = [...el.querySelectorAll<HTMLButtonElement>(".latex-daten-zeile button")][0]!;
    await act(async () => plotBtn.click());
    await warte(0);
    const rechnenBtn = [...document.body.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Rechnen & Plot bauen"),
    )!;
    await act(async () => rechnenBtn.click());
    await warte(0);
    const einfuegenBtn = [...document.body.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Plot + \\Wert einfügen"),
    )!;
    await act(async () => einfuegenBtn.click());
    expect(view().state.doc.toString()).toContain("\\includegraphics[width=0.85\\linewidth]{plots/pendel.pdf}");
  });

  it("detects stale plots via SHA-256 on changed CSV, uses Windows-safe werte.tex path, and opens existing plot with its own spec (Muss 2, 4, 5B)", async () => {
    const specB = JSON.stringify({
      version: 1,
      name: "b",
      template: "log_bode",
      rohdatei: "daten/b.csv",
      spalten: { x: "f", y: "A" },
      x_einheit: "Hz",
      y_einheit: "dB",
      fit: "potenz",
    });
    const projektWin: LatexProjekt = {
      ...PROJEKT,
      projekt_ordner: "\\\\?\\C:\\Users\\demo\\Pendel",
      dateien: ["main.tex", "daten/a.csv", "daten/b.csv", "plots/b.plot.json", "generiert/werte.tex"],
    };
    const ladenMock = vi.fn(async (ziel: string) =>
      ziel.endsWith("generiert/werte.tex")
        ? { ...projektWin, aktive_datei: "generiert/werte.tex", inhalt: "\\newcommand{\\FockGNull}{\\SI{9.81}{m/s^2}}" }
        : projektWin,
    );
    const api = latex({
      laden: ladenMock,
      plotProvenanceLesen: vi.fn(async () => ({
        runner_version: "1.0.0",
        rohdatei_sha256: "0000000000000000000000000000000000000000000000000000000000000000",
        spec_sha256: "1111111111111111111111111111111111111111111111111111111111111111",
        werte_sha256: "2222",
        n_punkte: 8,
        n_ausgeschlossen: 0,
        x_min: 1,
        x_max: 100,
        y_min: -20,
        y_max: 0,
        chi2_red: 1.0,
        freiheitsgrade: 6,
        pruefsiegel: "ok" as const,
        fehler: [],
      })),
      plotDateiLesen: vi.fn(async (_root: string, rel: string) => {
        if (rel === "plots/b.plot.json") return specB;
        if (rel === "daten/b.csv") return "f;A\n10;-3\n100;-20\n";
        if (rel === "generiert/werte.tex") return "\\newcommand{\\FockGNull}{\\SI{9.81}{m/s^2}}";
        throw new Error("not found");
      }),
      datenVorschau: vi.fn(async () => ({
        trenner: ";",
        dezimalzeichen: ".",
        encoding: "UTF-8",
        uebersprungene_zeilen: 0,
        spalten: ["f", "A"],
        einheiten: ["Hz", "dB"],
        blaetter: [],
        gewaehltes_blatt: null,
        zeilen: [["10", "-3"]],
        problem_zellen: [],
        statistik: [],
        gesamt_zeilen: 2,
      })),
    });

    await act(async () =>
      root.render(
        <LatexArbeitsflaeche pfad="C:/Users/demo/Pendel/main.tex" speichern={vi.fn(async () => {})} latex={api} />,
      ),
    );
    await warte(20);

    // Muss 4: plotDateiLesen was called with non-canonical Windows folder (no \\?\ prefix)
    expect(api.plotDateiLesen).toHaveBeenCalledWith("C:/Users/demo/Pendel", "generiert/werte.tex");

    // Muss 2: despite pruefsiegel === "ok", hash mismatch marks plot b as yellow "veraltet"
    const gesamt = el.querySelector("[data-testid=\"latex-plot-gesamt\"]")!;
    expect(gesamt.getAttribute("data-siegel")).toBe("veraltet");
    expect(gesamt.textContent).toContain("⟳ Veraltet");

    // Muss 5B: clicking "Öffnen" on plot b opens PlotDialog with daten/b.csv (not daten/a.csv) and log_bode / potenz
    const datenTab = [...el.querySelectorAll<HTMLButtonElement>("aside.latex-gliederung [role=\"tab\"]")].find(
      (b) => b.textContent === "Daten",
    )!;
    await act(async () => datenTab.click());
    const oeffnenBtn = [...el.querySelectorAll<HTMLButtonElement>("[data-testid=\"plot-eintrag-b\"] button")].find(
      (b) => b.textContent === "Öffnen",
    )!;
    await act(async () => oeffnenBtn.click());
    await warte(20);

    expect(api.datenVorschau).toHaveBeenCalledWith("C:/Users/demo/Pendel", "daten/b.csv", null, null);
    expect(document.body.querySelector<HTMLSelectElement>("select[aria-label=\"Vorlage\"]")?.value).toBe("log_bode");
    expect(document.body.querySelector<HTMLSelectElement>("select[aria-label=\"Fit-Modell\"]")?.value).toBe("potenz");
  });
});
