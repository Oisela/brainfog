// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { EditorView } from "@codemirror/view";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LatexArbeitsplatz,
  LatexKarte,
  fuegeInEditorEin,
  LatexQuelle,
  latexVorschlaege,
  type LatexMarke,
  type LatexProjektDatei,
} from "./LatexArbeitsplatz";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let el: HTMLDivElement;
let root: Root;

beforeEach(() => {
  el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
});

afterEach(() => {
  act(() => root.unmount());
  el.remove();
  vi.restoreAllMocks();
});

const editoren = () => [...el.querySelectorAll<HTMLElement>(".cm-editor")];
const view = () => EditorView.findFromDOM(editoren()[0]!)!;
const knopf = (text: string) =>
  [...el.querySelectorAll("button")].find((b) => b.textContent?.trim() === text) as HTMLButtonElement | undefined;
const knopfEnthaelt = (text: string) =>
  [...el.querySelectorAll("button")].find((b) => b.textContent?.includes(text)) as HTMLButtonElement | undefined;

const DATEIEN: LatexProjektDatei[] = [
  { pfad: "main.tex", inhalt: "\\section{Einleitung}\nDie Stopuhr läuft.\n\\subsection{Ziel}\nText." },
  { pfad: "kapitel/01-gauss.tex", inhalt: "\\section{Gauss}\n$\\vec E$" },
  { pfad: "anhang/tabellen.tex", inhalt: "\\section{Tabellen}\nWerte." },
];

describe("LatexKarte", () => {
  it("renders title, preview and status, and opens with the button DOMRect", () => {
    const oeffne = vi.fn();
    act(() => {
      root.render(
        <LatexKarte
          titel="Protokoll 1"
          seite={<div data-testid="seite">Seite 1</div>}
          stand="vor 2 s übersetzt"
          oeffne={oeffne}
        />,
      );
    });
    const btn = el.querySelector<HTMLButtonElement>("button.latex-karte")!;
    expect(btn.getAttribute("aria-label")).toBe("Protokoll 1 öffnen");
    expect(btn.textContent).toContain("Protokoll 1");
    expect(btn.textContent).toContain("vor 2 s übersetzt");
    expect(el.querySelector("[data-testid='seite']")).not.toBeNull();

    const rect = new DOMRect(10, 20, 120, 160);
    vi.spyOn(btn, "getBoundingClientRect").mockReturnValue(rect);
    act(() => btn.click());
    expect(oeffne).toHaveBeenCalledTimes(1);
    expect(oeffne).toHaveBeenCalledWith(rect);
  });

  it("avoids unsafe non-null assertions on refs in LatexArbeitsplatz.tsx", () => {
    const src = readFileSync(resolve(process.cwd(), "src/schreiben/latex/LatexArbeitsplatz.tsx"), "utf8");
    expect(src).not.toContain("karte.current!");
    expect(src).not.toContain("editor.current!");
  });
});

describe("LatexArbeitsplatz", () => {
  it("renders multi-file tree sorted with root first, active state, folder collapse and tree toggle", () => {
    const onDateiWaehlen = vi.fn();
    act(() => {
      root.render(
        <LatexArbeitsplatz
          titel="Projekt"
          quelle={DATEIEN[0].inhalt}
          aendern={() => {}}
          dateien={DATEIEN}
          aktiveDatei="main.tex"
          onDateiWaehlen={onDateiWaehlen}
          vorschau={<div data-testid="vorschau">PDF</div>}
          status="übersetzt vor 2 s"
          von={null}
          zu={() => {}}
        />,
      );
    });

    const dateiKnoepfe = [...el.querySelectorAll<HTMLButtonElement>(".latex-baum-datei")].filter(
      (b) => !b.closest(".latex-gliederung"),
    );
    expect(dateiKnoepfe.map((b) => b.textContent?.trim())).toEqual([
      "main.tex",
      "tabellen.tex",
      "01-gauss.tex",
    ]);
    expect(dateiKnoepfe[0].classList.contains("aktiv")).toBe(true);
    expect(dateiKnoepfe[0].getAttribute("aria-current")).toBe("true");
    expect(dateiKnoepfe[1].getAttribute("aria-current")).toBeNull();

    // Collapse folder "kapitel/"
    const kapitelOrdner = knopfEnthaelt("kapitel/")!;
    expect(kapitelOrdner.getAttribute("aria-expanded")).toBe("true");
    act(() => kapitelOrdner.click());
    expect(kapitelOrdner.getAttribute("aria-expanded")).toBe("false");
    expect(knopf("01-gauss.tex")).toBeUndefined();
    // Re-open folder
    act(() => kapitelOrdner.click());
    expect(knopf("01-gauss.tex")).toBeDefined();
    act(() => knopf("01-gauss.tex")!.click());
    expect(onDateiWaehlen).toHaveBeenCalledWith("kapitel/01-gauss.tex");

    // Toggle entire file tree via header button
    const treeBtn = knopfEnthaelt("Dateien (3)")!;
    expect(treeBtn.getAttribute("aria-pressed")).toBe("true");
    act(() => treeBtn.click());
    expect(treeBtn.getAttribute("aria-pressed")).toBe("false");
    expect(el.querySelector(".latex-baum")).toBeNull();
    act(() => treeBtn.click());
    expect(el.querySelector(".latex-baum")).not.toBeNull();
  });

  it("creates a new file via form, ignores empty/whitespace names, and cancels on Escape without closing workplace", () => {
    const onDateiNeu = vi.fn();
    const zu = vi.fn();
    act(() => {
      root.render(
        <LatexArbeitsplatz
          titel="Projekt"
          quelle={DATEIEN[0].inhalt}
          aendern={() => {}}
          dateien={DATEIEN}
          aktiveDatei="main.tex"
          onDateiNeu={onDateiNeu}
          vorschau={<div>PDF</div>}
          status="bereit"
          von={null}
          zu={zu}
        />,
      );
    });

    // Open form and cancel with Escape
    act(() => knopf("+ .tex")!.click());
    const input = el.querySelector<HTMLInputElement>("input[aria-label='Neue LaTeX-Datei']")!;
    expect(input).not.toBeNull();
    input.focus();
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(el.querySelector(".latex-baum-neu")).toBeNull();
    expect(onDateiNeu).not.toHaveBeenCalled();
    expect(zu).not.toHaveBeenCalled();

    // Open form and submit whitespace only
    act(() => knopf("+ .tex")!.click());
    const input2 = el.querySelector<HTMLInputElement>("input[aria-label='Neue LaTeX-Datei']")!;
    const form2 = el.querySelector<HTMLFormElement>(".latex-baum-neu")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input2, "   ");
      input2.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      form2.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(onDateiNeu).not.toHaveBeenCalled();
    expect(el.querySelector(".latex-baum-neu")).toBeNull();

    // Open form and submit trimmed valid path
    act(() => knopf("+ .tex")!.click());
    const input3 = el.querySelector<HTMLInputElement>("input[aria-label='Neue LaTeX-Datei']")!;
    const form3 = el.querySelector<HTMLFormElement>(".latex-baum-neu")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input3, "  kapitel/02-ampere.tex  ");
      input3.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      form3.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(onDateiNeu).toHaveBeenCalledWith("kapitel/02-ampere.tex");
    expect(el.querySelector(".latex-baum-neu")).toBeNull();
  });

  it("displays status, errors, settings and whiteboard side-preview, and closes via whiteboard preview", () => {
    const zu = vi.fn();
    act(() => {
      root.render(
        <LatexArbeitsplatz
          titel="Elektrostatik"
          quelle="\\section{Test}\nHallo"
          aendern={() => {}}
          vorschau={<div data-testid="pdf">PDF</div>}
          status="Fehler in Zeile 14"
          von={null}
          zu={zu}
          einstellungen={<button type="button">Auto-Render</button>}
          fehler={<div data-testid="fehler-box">Undefined control sequence</div>}
          whiteboard={<div data-testid="mini-board">Board</div>}
        />,
      );
    });

    expect(el.querySelector(".latex-platz-status")?.textContent).toBe("Fehler in Zeile 14");
    expect(el.querySelector("[data-testid='fehler-box']")?.textContent).toContain("Undefined control sequence");
    expect(knopf("Auto-Render")).toBeDefined();
    expect(el.querySelector(".latex-brett")).toBeNull();

    const danebenBtn = knopf("Whiteboard daneben")!;
    act(() => danebenBtn.click());
    expect(danebenBtn.getAttribute("aria-pressed")).toBe("true");
    const brett = el.querySelector<HTMLButtonElement>(".latex-brett")!;
    expect(brett.querySelector("[data-testid='mini-board']")).not.toBeNull();
    act(() => brett.click());
    expect(zu).toHaveBeenCalledTimes(1);
  });

  it("extracts outline headings and jumps the editor cursor to the clicked line", () => {
    act(() => {
      root.render(
        <LatexArbeitsplatz
          titel="Projekt"
          quelle={DATEIEN[0].inhalt}
          aendern={() => {}}
          dateien={DATEIEN}
          aktiveDatei="main.tex"
          vorschau={<div>PDF</div>}
          status="bereit"
          von={null}
          zu={() => {}}
        />,
      );
    });

    const zielBtn = knopfEnthaelt("Ziel")!;
    expect(zielBtn.textContent).toContain("Z.3");
    act(() => zielBtn.click());
    const v = view();
    expect(v.state.doc.lineAt(v.state.selection.main.head).number).toBe(3);
  });

  it("manages CodeMirror lifecycle cleanly across file switch, external quelle change, edits and unmount", () => {
    const destroySpy = vi.spyOn(EditorView.prototype, "destroy");
    const aendern = vi.fn();

    const render = (aktiveDatei: string, quelle: string) =>
      act(() => {
        root.render(
          <LatexArbeitsplatz
            titel="Projekt"
            quelle={quelle}
            aendern={aendern}
            dateien={DATEIEN}
            aktiveDatei={aktiveDatei}
            vorschau={<div>PDF</div>}
            status="bereit"
            von={null}
            zu={() => {}}
          />,
        );
      });

    // Initial mount: exactly one EditorView
    render("main.tex", DATEIEN[0].inhalt);
    expect(editoren()).toHaveLength(1);
    const ersteView = view();
    expect(ersteView.state.doc.toString()).toBe(DATEIEN[0].inhalt);
    expect(destroySpy).not.toHaveBeenCalled();

    // User edit calls aendern without replacing the EditorView
    act(() => {
      ersteView.dispatch({ changes: { from: ersteView.state.doc.length, insert: "\nNeu" } });
    });
    expect(aendern).toHaveBeenCalledWith(`${DATEIEN[0].inhalt}\nNeu`);
    expect(editoren()).toHaveLength(1);
    expect(view()).toBe(ersteView);

    // External quelle update on the SAME file updates doc in place without recreating EditorView
    const externNeu = "\\section{Extern}\nGeändert";
    render("main.tex", externNeu);
    expect(editoren()).toHaveLength(1);
    expect(view()).toBe(ersteView);
    expect(view().state.doc.toString()).toBe(externNeu);
    expect(destroySpy).not.toHaveBeenCalled();

    // Switching aktiveDatei destroys the old EditorView and mounts exactly one new EditorView
    render("kapitel/01-gauss.tex", DATEIEN[1].inhalt);
    expect(destroySpy).toHaveBeenCalledTimes(1);
    expect(editoren()).toHaveLength(1);
    const zweiteView = view();
    expect(zweiteView).not.toBe(ersteView);
    expect(zweiteView.state.doc.toString()).toBe(DATEIEN[1].inhalt);

    // Unmount destroys the active EditorView
    act(() => root.unmount());
    expect(destroySpy).toHaveBeenCalledTimes(2);
    // Re-create root for afterEach cleanup
    root = createRoot(el);
  });

  it("renders and dynamically updates writing-coach marks without recreating EditorView or crashing on edge marks", () => {
    const destroySpy = vi.spyOn(EditorView.prototype, "destroy");
    const quelle = "Die Stopuhr läuft , und dann.";
    const render = (marken?: LatexMarke[], text = quelle) =>
      act(() => {
        root.render(
          <LatexArbeitsplatz
            titel="Projekt"
            quelle={text}
            aendern={() => {}}
            vorschau={<div>PDF</div>}
            status="bereit"
            von={null}
            zu={() => {}}
            marken={marken}
          />,
        );
      });

    render([
      { text: "Stopuhr", hinweis: "Stoppuhr", art: "falsch" },
      { text: " ,", hinweis: "Kein Leerzeichen vor Komma", art: "zeichen" },
    ]);
    const v0 = view();
    expect(el.querySelector(".schreib-falsch")?.getAttribute("title")).toBe("Stoppuhr");
    expect(el.querySelector(".schreib-zeichen")?.getAttribute("title")).toBe("Kein Leerzeichen vor Komma");
    expect(editoren()).toHaveLength(1);

    // Update marks: replace + include empty, missing and overlapping/unsorted marks
    render([
      { text: "läuft ,", hinweis: "Grammatikhinweis", art: "grammatik" },
      { text: "", hinweis: "leer ignorieren", art: "falsch" },
      { text: "nicht vorhanden", hinweis: "fehlt", art: "falsch" },
      { text: "Stopuhr", hinweis: "Doppel-p", art: "falsch" },
    ]);
    expect(view()).toBe(v0);
    expect(destroySpy).not.toHaveBeenCalled();
    expect(el.querySelector(".schreib-falsch")?.getAttribute("title")).toBe("Doppel-p");
    expect(el.querySelector(".schreib-grammatik")?.getAttribute("title")).toBe("Grammatikhinweis");
    expect(el.querySelector(".schreib-zeichen")).toBeNull();

    // Clear all marks
    render([]);
    expect(view()).toBe(v0);
    expect(el.querySelector(".schreib-falsch, .schreib-grammatik, .schreib-zeichen")).toBeNull();
  });

  it("handles empty dateien, missing aktiveDatei and empty quelle without crashing", () => {
    act(() => {
      root.render(
        <LatexArbeitsplatz
          titel="Leer"
          quelle=""
          aendern={() => {}}
          dateien={[]}
          aktiveDatei="nicht-da.tex"
          vorschau={<div>Leer</div>}
          status=""
          von={null}
          zu={() => {}}
        />,
      );
    });
    expect(editoren()).toHaveLength(1);
    expect(view().state.doc.toString()).toBe("");
    expect(el.querySelector(".latex-baum")).toBeNull();
    expect(knopfEnthaelt("Dateien (")).toBeUndefined();

    // Non-empty dateien with an aktiveDatei that isn't listed
    act(() => {
      root.render(
        <LatexArbeitsplatz
          titel="Fehlend"
          quelle=""
          aendern={() => {}}
          dateien={DATEIEN}
          aktiveDatei="fehlt.tex"
          vorschau={<div>PDF</div>}
          status="bereit"
          von={null}
          zu={() => {}}
        />,
      );
    });
    expect(editoren()).toHaveLength(1);
    expect(el.querySelector("[aria-current='true']")).toBeNull();
  });

  it("closes safely via Whiteboard button or Escape outside editor, and cancels zoom animation on unmount", () => {
    const zu = vi.fn();
    act(() => {
      root.render(
        <LatexArbeitsplatz
          titel="Schließen"
          quelle="Hallo"
          aendern={() => {}}
          vorschau={<div>PDF</div>}
          status="bereit"
          von={null}
          zu={zu}
        />,
      );
    });

    // Clicking inside never closes
    act(() => {
      el.querySelector(".latex-platz")!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    });
    expect(zu).not.toHaveBeenCalled();

    // Escape inside CodeMirror never closes
    const cmContent = el.querySelector<HTMLElement>(".cm-content")!;
    cmContent.focus();
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(zu).not.toHaveBeenCalled();

    // Escape outside editor closes
    cmContent.blur();
    (el.querySelector<HTMLElement>(".latex-platz-kopf") ?? document.body).focus();
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(zu).toHaveBeenCalledTimes(1);

    // Whiteboard button closes
    act(() => knopf("Whiteboard")!.click());
    expect(zu).toHaveBeenCalledTimes(2);

    // Zoom animation path: cancels cleanly on unmount without firing zu afterwards
    const zuAnim = vi.fn();
    const cancel = vi.fn();
    const animObj = { onfinish: null as (() => void) | null, cancel } as unknown as Animation;
    const animateMock = vi.fn(() => animObj);
    Object.defineProperty(HTMLElement.prototype, "animate", {
      configurable: true,
      writable: true,
      value: animateMock,
    });
    try {
      act(() => {
        root.render(
          <LatexArbeitsplatz
            titel="Animiert"
            quelle="Hallo"
            aendern={() => {}}
            vorschau={<div>PDF</div>}
            status="bereit"
            von={new DOMRect(0, 0, 100, 100)}
            zu={zuAnim}
          />,
        );
      });
      const platz = el.querySelector<HTMLElement>(".latex-platz")!;
      vi.spyOn(platz, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 600));
      act(() => knopf("Whiteboard")!.click());
      expect(animateMock).toHaveBeenCalled();
      expect(zuAnim).not.toHaveBeenCalled();
      act(() => root.unmount());
      expect(cancel).toHaveBeenCalled();
      root = createRoot(el);
    } finally {
      delete (HTMLElement.prototype as { animate?: unknown }).animate;
    }
  });
});

describe("LatexQuelle", () => {
  it("keeps local edits on prop change when folgtQuelle is false (LatexArbeitsflaeche safety)", () => {
    const aendern = vi.fn();
    act(() => {
      root.render(<LatexQuelle quelle="Alt" aendern={aendern} />);
    });
    act(() => {
      view().dispatch({ changes: { from: 0, to: 3, insert: "Benutzertext" } });
    });
    expect(aendern).toHaveBeenCalledWith("Benutzertext");

    act(() => {
      root.render(<LatexQuelle quelle="Gespeichert" aendern={aendern} />);
    });
    expect(view().state.doc.toString()).toBe("Benutzertext");
  });

  it("includes dynamic werte.tex macros in \\-autocompletion and inserts text at cursor (FT3567)", () => {
    const aendern = vi.fn();
    act(() => {
      root.render(
        <LatexQuelle
          quelle="Ergebnis: \\Fock"
          aendern={aendern}
          makros={[{ name: "FockGNull", befehl: "\\FockGNull", rohWert: "\\SI{9.81}{m/s^2}", detail: "9.81 m/s^2" }]}
        />,
      );
    });
    const v = view();
    const res = latexVorschlaege(
      {
        state: v.state,
        pos: v.state.doc.length,
        explicit: true,
        matchBefore: (re: RegExp) => {
          const line = v.state.doc.sliceString(0, v.state.doc.length);
          const m = new RegExp(re.source + "$").exec(line);
          return m ? { from: m.index, to: v.state.doc.length, text: m[0] } : null;
        },
      } as never,
      [{ name: "FockGNull", befehl: "\\FockGNull", rohWert: "\\SI{9.81}{m/s^2}", detail: "9.81 m/s^2" }],
    );
    expect(res).not.toBeNull();
    expect(res!.options[0]).toMatchObject({ label: "\\FockGNull", detail: "9.81 m/s^2" });

    act(() => {
      v.dispatch({ selection: { anchor: 0 } });
      fuegeInEditorEin(v, "\\begin{figure}\\end{figure}\n");
    });
    expect(v.state.doc.toString().startsWith("\\begin{figure}\\end{figure}\n")).toBe(true);
  });
});
