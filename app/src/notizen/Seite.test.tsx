// @vitest-environment happy-dom
import { act, useImperativeHandle, type RefObject } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NotizSeite } from "../api";
import { NavigationKontext, type Navigation } from "../layout/navigation";
import type { EditorGriff } from "./SeitenEditor";
import { notizBestand } from "./bestand";
import { AUSSEN_MS, Seite, standWort } from "./Seite";

const api = vi.hoisted(() => ({
  notizSeiteLesen: vi.fn(),
  notizSeiteAnlegen: vi.fn(),
  notizSeiteSpeichern: vi.fn(),
  notizTitelSetzen: vi.fn(),
  notizZuordnen: vi.fn(),
  notizLoeschen: vi.fn(),
  notizVerschieben: vi.fn(),
  notizVerschiebenZurueck: vi.fn(),
  ordnerFuerFach: vi.fn(),
  notizenListe: vi.fn(),
  faecherUebersicht: vi.fn(),
  notizRueckverweise: vi.fn(async () => []),
  verweisZiele: vi.fn(),
}));
vi.mock("../api", () => api);

const editor = vi.hoisted(() => ({
  neuLaden: vi.fn(),
  zuZeile: vi.fn(),
  props: {} as Record<string, unknown>,
  ohneGriff: false,
}));

// CodeMirror needs real layout; a plain field stands in for it, with the same handle.
vi.mock("./SeitenEditor", () => ({
  default: (props: { anfang: string; onAendern: (t: string) => void; griff: RefObject<EditorGriff | null> }) => {
    editor.props = props;
    // `ohneGriff`: like the lazy editor before it stands, there is no handle yet.
    useImperativeHandle(props.griff, () =>
      editor.ohneGriff
        ? (null as unknown as EditorGriff)
        : {
            setzeText: props.onAendern,
            neuLaden: (t: string) => {
              editor.neuLaden(t);
              const feld = document.querySelector<HTMLTextAreaElement>('[data-testid="editor"]');
              if (feld) feld.value = t;
            },
            fokus: () => {},
            einfuegen: props.onAendern,
            wurzel: () => null,
            ansicht: () =>
              ({ contentDOM: document.querySelector<HTMLElement>('[data-testid="editor"]')! }) as ReturnType<EditorGriff["ansicht"]>,
            zuZeile: editor.zuZeile,
          },
    );
    return <textarea data-testid="editor" defaultValue={props.anfang} onChange={(e) => props.onAendern(e.target.value)} />;
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SEITE: NotizSeite = {
  id: "N1",
  titel: "Bloch",
  pfad: "notizen/N1-bloch.md",
  text: "Mein Text",
  stand: "s1",
  fach: null,
  themen: [],
  knoten: [],
};

describe("Seite", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    for (const f of Object.values(api)) f.mockReset();
    editor.neuLaden.mockReset();
    editor.zuZeile.mockReset();
    editor.ohneGriff = false;
    api.notizSeiteLesen.mockResolvedValue(SEITE);
    api.verweisZiele.mockResolvedValue([]);
    api.notizSeiteSpeichern.mockResolvedValue({ art: "ok", stand: "s2", knoten: [] });
    api.notizTitelSetzen.mockResolvedValue(undefined);
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    ziel.remove();
    vi.useRealTimers();
  });

  async function zeit(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  async function zeige(props: Partial<Parameters<typeof Seite>[0]> = {}) {
    const nav = { lernpfad: vi.fn(), oeffneFach: vi.fn(), oeffneKnoten: vi.fn() } as unknown as Navigation;
    await act(async () => {
      root.render(
        <NavigationKontext.Provider value={nav}>
          <Seite id="N1" faecher={[]} onZurueck={() => {}} onOeffne={() => {}} onGeloescht={() => {}} {...props} />
        </NavigationKontext.Provider>,
      );
    });
    await zeit(0);
  }

  const per = <T extends Element = HTMLElement>(id: string) => ziel.querySelector<T>(`[data-testid="${id}"]`);

  function tippe(text: string) {
    const feld = per<HTMLTextAreaElement>("editor")!;
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(feld), "value")!.set!;
    setter.call(feld, text);
    feld.dispatchEvent(new Event("input", { bubbles: true }));
  }

  it("is one field: properties, text, no field of its own for the title (ST2); no separate preview, the source behind the three dots", async () => {
    await zeige();
    expect(per("notiz-titel")).toBeNull();
    expect(ziel.querySelector("article h1 input")).toBeNull();
    expect(per("notiz-bezug")!.textContent).toContain("Freie Notiz");
    expect(ziel.querySelector("[data-ansicht]")).toBeNull();
    expect(per("notiz-vorschau")).toBeNull();
    expect(editor.props.quelltext).toBe(false);

    await act(async () => per<HTMLButtonElement>("notiz-mehr")!.click());
    await act(async () => per<HTMLButtonElement>("notiz-quelltext")!.click());
    expect(editor.props.quelltext).toBe(true);
    expect(localStorage.getItem("lern.notizen.ansicht")).toBe("quelltext");
    await act(async () => per<HTMLButtonElement>("notiz-mehr")!.click());
    expect(per("notiz-quelltext")!.getAttribute("aria-checked")).toBe("true");
    await act(async () => per<HTMLButtonElement>("notiz-quelltext")!.click());
    expect(editor.props.quelltext).toBe(false);
  });

  it("says Gespeichert all the time, with the time of the last write", async () => {
    await zeige();
    expect(per("notiz-status")!.textContent).toBe("Gespeichert");
    vi.setSystemTime(new Date(2026, 10, 11, 14, 7));
    tippe("Neu");
    expect(per("notiz-status")!.textContent).toBe("Speichert …");
    await zeit(800);
    expect(per("notiz-status")!.textContent).toBe("Gespeichert 14:07");
  });

  it("words the save state", () => {
    const um = new Date(2026, 10, 11, 9, 5);
    expect(standWort("ruhe", null, null, false)).toBe("Gespeichert");
    expect(standWort("gespeichert", um, null, false)).toBe("Gespeichert 09:05");
    expect(standWort("ruhe", um, null, true)).toBe("Von außen neu geladen");
    expect(standWort("fehler", um, "Platte voll", false)).toBe("Nicht gespeichert: Platte voll");
  });

  it("ST2: a fresh page has no title field; the title is the core's, from the text", async () => {
    api.notizSeiteLesen.mockResolvedValue({ ...SEITE, titel: "Ohne Titel", text: "" });
    await zeige();
    expect(per("notiz-titel")).toBeNull();
    // After saving the page is read again and shows what the core named it.
    api.notizSeiteLesen.mockResolvedValue({ ...SEITE, titel: "Federpendel", text: "# Federpendel" });
    tippe("# Federpendel");
    await zeit(800);
    expect(api.notizSeiteSpeichern).toHaveBeenLastCalledWith("N1", "# Federpendel", expect.anything());
    expect(api.notizTitelSetzen).not.toHaveBeenCalled();
  });

  it("starts on the one field after the old reading mode", async () => {
    localStorage.setItem("lern.notizen.ansicht", "lesen");
    await zeige();
    expect(editor.props.quelltext).toBe(false);
    expect(per("editor")).not.toBeNull();
  });

  it("hands extra editor extensions through", async () => {
    const eigene = { extension: [] };
    const erweiterungen = [eigene] as const;
    await zeige({ erweiterungen });
    // After suggestions (Vorschlaege) and writing coach extensions, which the page adds itself.
    const bekommen = editor.props.erweiterungen as readonly unknown[];
    expect(bekommen.length).toBeGreaterThanOrEqual(2);
    expect(bekommen.at(-1)).toBe(eigene);
  });

  it("reloads by itself when the file changed outside and nothing is unsaved", async () => {
    await zeige();
    api.notizSeiteLesen.mockResolvedValue({ ...SEITE, text: "Von Obsidian", stand: "s9", titel: "Bloch neu" });
    await zeit(AUSSEN_MS);
    expect(editor.neuLaden).toHaveBeenCalledWith("Von Obsidian");
    expect(per("notiz-status")!.textContent).toBe("Von außen neu geladen");

    // Writing goes on from the new text, with its state.
    tippe("Von Obsidian, weiter");
    await zeit(800);
    expect(api.notizSeiteSpeichern).toHaveBeenLastCalledWith("N1", "Von Obsidian, weiter", "s9");
  });

  it("a reload before the lazy editor stands gives it the new text to start from", async () => {
    editor.ohneGriff = true;
    await zeige();
    api.notizSeiteLesen.mockResolvedValue({ ...SEITE, text: "Von Obsidian", stand: "s9" });
    await zeit(AUSSEN_MS);
    expect(per("notiz-status")!.textContent).toBe("Von außen neu geladen");
    // The editor that comes up now starts from the file's text, not the one read before.
    expect(editor.props.anfang).toBe("Von Obsidian");
  });

  it("does nothing while the file is unchanged", async () => {
    await zeige();
    await zeit(AUSSEN_MS * 3);
    expect(editor.neuLaden).not.toHaveBeenCalled();
    expect(per("notiz-status")!.textContent).toBe("Gespeichert");
  });

  it("looks again when the window comes back to the front", async () => {
    await zeige();
    api.notizSeiteLesen.mockResolvedValue({ ...SEITE, text: "Neu", stand: "s9" });
    await act(async () => window.dispatchEvent(new Event("focus")));
    await zeit(0);
    expect(editor.neuLaden).toHaveBeenCalledWith("Neu");
  });

  it("keeps own unsaved changes: saving stops at the other text and asks, as before", async () => {
    await zeige();
    api.notizSeiteLesen.mockResolvedValue({ ...SEITE, text: "Von Obsidian", stand: "s9" });
    api.notizSeiteSpeichern.mockResolvedValueOnce({ art: "geaendert", text: "Von Obsidian", stand: "s9" });
    tippe("Meins");
    await zeit(AUSSEN_MS);
    expect(editor.neuLaden).not.toHaveBeenCalled();
    expect(per("notiz-konflikt")).not.toBeNull();
    // While the question stands, nothing is loaded behind it.
    await zeit(AUSSEN_MS * 2);
    expect(editor.neuLaden).not.toHaveBeenCalled();
  });

  it("drops a read that is old by the time it answers", async () => {
    await zeige();
    let antworte: (s: NotizSeite) => void = () => {};
    api.notizSeiteLesen.mockReturnValueOnce(new Promise<NotizSeite>((r) => (antworte = r)));
    await zeit(AUSSEN_MS);
    // Typed and saved while the read was on its way.
    tippe("Neuer");
    await zeit(800);
    expect(api.notizSeiteSpeichern).toHaveBeenLastCalledWith("N1", "Neuer", "s1");
    await act(async () => antworte({ ...SEITE, text: "Zwischendurch von außen", stand: "s7" }));
    await zeit(0);
    expect(editor.neuLaden).not.toHaveBeenCalled();
  });

  it("stops looking when the page closes", async () => {
    await zeige();
    await act(async () => root.unmount());
    root = createRoot(ziel);
    api.notizSeiteLesen.mockClear();
    await zeit(AUSSEN_MS * 2);
    expect(api.notizSeiteLesen).not.toHaveBeenCalled();
  });

  describe("drei-punkte-menue", () => {
    it("opens menu, focuses first item, cycles with arrow keys, and closes with escape restoring focus", async () => {
      await zeige();
      const knopf = per<HTMLButtonElement>("notiz-mehr")!;
      expect(knopf.getAttribute("aria-expanded")).toBe("false");
      const menue = ziel.querySelector<HTMLElement>(".notiz-mehr-menue")!;
      expect(menue.hidden).toBe(true);

      // Open menu
      await act(async () => knopf.click());
      expect(knopf.getAttribute("aria-expanded")).toBe("true");
      expect(menue.hidden).toBe(false);

      const punkte = Array.from(menue.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]'));
      expect(punkte.map((p) => p.textContent)).toEqual([
        "Umbenennen …",
        "Verschieben …",
        "Notiz suchen Strg O",
        "Ganzen Quelltext zeigen",
        "Lesen ",
        "Alle Notizen",
        "Löschen",
      ]);
      expect(document.activeElement).toBe(punkte[0]);

      // ArrowDown moves to next item
      await act(async () => {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
      });
      expect(document.activeElement).toBe(punkte[1]);

      // ArrowUp moves back
      await act(async () => {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
      });
      expect(document.activeElement).toBe(punkte[0]);

      // Escape closes and focuses button back
      await act(async () => {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
      expect(knopf.getAttribute("aria-expanded")).toBe("false");
      expect(menue.hidden).toBe(true);
      expect(document.activeElement).toBe(knopf);
    });

    it("closes menu on outside click", async () => {
      await zeige();
      const knopf = per<HTMLButtonElement>("notiz-mehr")!;
      await act(async () => knopf.click());
      const menue = ziel.querySelector<HTMLElement>(".notiz-mehr-menue")!;
      expect(menue.hidden).toBe(false);

      // Click outside
      await act(async () => {
        document.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      });
      expect(menue.hidden).toBe(true);
    });

    it("deletes note via menu and notifies callback", async () => {
      const onGeloescht = vi.fn();
      api.notizLoeschen.mockResolvedValue(undefined);
      await zeige({ onGeloescht });

      const knopf = per<HTMLButtonElement>("notiz-mehr")!;
      await act(async () => knopf.click());

      const loeschenKnopf = per<HTMLButtonElement>("notiz-loeschen")!;
      await act(async () => loeschenKnopf.click());
      await zeit(0);

      expect(api.notizLoeschen).toHaveBeenCalledWith("N1");
      expect(onGeloescht).toHaveBeenCalledWith("Bloch");
    });

    it("reads the finished page from the three dots, and Esc goes back to writing", async () => {
      api.notizSeiteLesen.mockResolvedValue({ ...SEITE, text: "| a | b |\n|---|---|\n| 1 | 2 |\n\nMein Text" });
      await zeige();
      expect(per("notiz-vorschau")).toBeNull();
      await act(async () => per<HTMLButtonElement>("notiz-mehr")!.click());
      await act(async () => per<HTMLButtonElement>("notiz-lesen")!.click());
      const lesen = per("notiz-vorschau")!;
      expect(lesen.querySelector("table")).not.toBeNull();
      expect(lesen.textContent).toContain("Mein Text");
      expect(ziel.querySelector<HTMLElement>(".notiz-text")!.hidden).toBe(true);
      await act(async () => per<HTMLButtonElement>("notiz-mehr")!.click());
      expect(per("notiz-lesen")!.getAttribute("aria-checked")).toBe("true");
      // The first Esc closes the menu, the next one ends reading.
      await act(async () =>
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })),
      );
      expect(per("notiz-vorschau")).not.toBeNull();
      await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
      expect(per("notiz-vorschau")).toBeNull();
      expect(ziel.querySelector<HTMLElement>(".notiz-text")!.hidden).toBe(false);
    });

    it("the outline jumps to the right heading of the reading view too", async () => {
      const aufrufe: Element[] = [];
      const spion = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
        aufrufe.push(this);
      });
      api.notizSeiteLesen.mockResolvedValue({ ...SEITE, text: "# Teil 12\nText\n# Teil 1\n\n$$\n# kein Titel\n$$\n\n# B" });
      await zeige({ gliederung: true, onGliederung: () => {} });
      await act(async () => per<HTMLButtonElement>("notiz-mehr")!.click());
      await act(async () => per<HTMLButtonElement>("notiz-lesen")!.click());
      const titel = ziel.querySelectorAll(".notiz-lesen h1");
      expect(titel).toHaveLength(3);
      await act(async () => ziel.querySelectorAll<HTMLAnchorElement>(".notiz-info-link")[1].click());
      await zeit(50);
      expect(aufrufe[0]).toBe(titel[1]);
      expect(editor.zuZeile).not.toHaveBeenCalled();
      spion.mockRestore();
    });

    it("ST2: a title he gave stays changeable: „Umbenennen …“ opens a small field, Enter sets it, Escape leaves it", async () => {
      await zeige();
      await act(async () => per<HTMLButtonElement>("notiz-mehr")!.click());
      const punkt = () => [...ziel.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent === "Umbenennen …")!;
      await act(async () => punkt().click());
      const feld = per<HTMLInputElement>("notiz-umbenennen")!;
      expect(feld.value).toBe(SEITE.titel);
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      await act(async () => {
        setter.call(feld, "Bloch-Theorem");
        feld.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => void feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
      expect(api.notizTitelSetzen).toHaveBeenCalledWith("N1", "Bloch-Theorem");
      expect(per("notiz-umbenennen")).toBeNull();
      // Escape changes nothing.
      await act(async () => per<HTMLButtonElement>("notiz-mehr")!.click());
      await act(async () => punkt().click());
      api.notizTitelSetzen.mockClear();
      await act(async () => void per("notiz-umbenennen")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
      expect(per("notiz-umbenennen")).toBeNull();
      expect(api.notizTitelSetzen).not.toHaveBeenCalled();
    });

    describe("Escape and the IME", () => {
      // Older webviews report composition only through keyCode 229.
      const IME = [{ isComposing: true }, { keyCode: 229 }];
      const amFenster = vi.fn();
      beforeEach(() => {
        amFenster.mockReset();
        window.addEventListener("keydown", amFenster);
      });
      afterEach(() => window.removeEventListener("keydown", amFenster));

      async function druecke(an: EventTarget, key: string, init: KeyboardEventInit = {}) {
        const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
        await act(async () => void an.dispatchEvent(e));
        return e;
      }

      async function menuepunkt(text: string) {
        await act(async () => per<HTMLButtonElement>("notiz-mehr")!.click());
        const punkt = [...ziel.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]')].find((b) => b.textContent!.includes(text))!;
        await act(async () => punkt.click());
      }

      it.each(IME)("renaming leaves Enter and Escape to the IME while composing (%o)", async (ime) => {
        await zeige();
        await menuepunkt("Umbenennen");
        const feld = per("notiz-umbenennen")!;
        expect((await druecke(feld, "Enter", ime)).defaultPrevented).toBe(false);
        expect((await druecke(feld, "Escape", ime)).defaultPrevented).toBe(false);
        expect(amFenster.mock.calls.map(([e]) => e.key)).toEqual(["Enter"]);
        expect(per("notiz-umbenennen")).toBe(feld);
        expect(api.notizTitelSetzen).not.toHaveBeenCalled();
      });

      it("a regular Escape in the rename field stays away from window listeners", async () => {
        await zeige();
        await menuepunkt("Umbenennen");
        expect((await druecke(per("notiz-umbenennen")!, "Escape")).defaultPrevented).toBe(true);
        expect(amFenster).not.toHaveBeenCalled();
        expect(per("notiz-umbenennen")).toBeNull();
      });

      it.each(IME)("the editor keeps the focus on Escape while composing (%o), a regular one ends writing", async (ime) => {
        await zeige();
        const feld = per("editor")!;
        feld.focus();
        expect((await druecke(feld, "Escape", ime)).defaultPrevented).toBe(false);
        expect(document.activeElement).toBe(feld);
        expect((await druecke(feld, "Escape")).defaultPrevented).toBe(true);
        expect(document.activeElement).not.toBe(feld);
        expect(amFenster).not.toHaveBeenCalled();
      });

      it.each(IME)("reading does not end on Escape while composing (%o)", async (ime) => {
        await zeige();
        await act(async () => per<HTMLButtonElement>("notiz-mehr")!.click());
        await act(async () => per<HTMLButtonElement>("notiz-lesen")!.click());
        expect((await druecke(window, "Escape", ime)).defaultPrevented).toBe(false);
        expect(per("notiz-vorschau")).not.toBeNull();
        await druecke(window, "Escape");
        expect(per("notiz-vorschau")).toBeNull();
      });
    });

    it("moves the note only on the button, says where, and takes it back", async () => {
      api.notizVerschieben.mockResolvedValue({ id: "N1", von: "", fach: null });
      api.notizVerschiebenZurueck.mockResolvedValue(SEITE);
      api.notizenListe.mockResolvedValue({
        notizen: [{ id: "N1", titel: "Bloch", pfad: "notizen/N1-bloch.md", text: "", geaendert: null, erstellt: null }],
        papierkorb: [],
        kaputt: [],
        ordner: [{ pfad: "e4", titel: "E4", fach: null, gesperrt: false }],
        doppelte: [],
        fach_ordner: {},
      });
      await act(async () => notizBestand.laden());
      await zeige();
      await act(async () => per<HTMLButtonElement>("notiz-mehr")!.click());
      const knopf = [...ziel.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent === "Verschieben …")!;
      await act(async () => knopf.click());
      const form = per<HTMLFormElement>("notiz-verschieben")!;
      const wahl = form.querySelector("select")!;
      const ziele = [...wahl.options].map((o) => o.textContent);
      const e4 = [...wahl.options].findIndex((o) => o.textContent === "E4");
      expect(ziele[0]).toBe("Ordner wählen");
      const knopfVerschieben = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
      expect(knopfVerschieben.disabled).toBe(true);
      expect(ziele).toContain("E4");
      {
        await act(async () => {
          wahl.value = wahl.options[e4].value;
          wahl.dispatchEvent(new Event("change", { bubbles: true }));
        });
        expect(api.notizVerschieben).not.toHaveBeenCalled();
        await act(async () => knopfVerschieben.click());
        await zeit(0);
        expect(api.notizVerschieben).toHaveBeenCalledWith("N1", "e4");
        expect(per("notiz-gezogen")!.textContent).toBe("„Bloch“ liegt jetzt in E4.Rückgängig");
        await act(async () => per("notiz-gezogen")!.querySelector("button")!.click());
        await zeit(0);
        expect(api.notizVerschiebenZurueck).toHaveBeenCalledWith("N1", "", null);
      }
    });

    it("the outline beside the page jumps to the line of the heading in the one field", async () => {
      api.notizSeiteLesen.mockResolvedValue({ ...SEITE, text: "# A\n\n$$\n# kein Titel\n$$\n\n# B" });
      await zeige({ gliederung: true, onGliederung: () => {} });
      const links = ziel.querySelectorAll<HTMLAnchorElement>(".notiz-info-link");
      expect([...links].map((l) => l.textContent)).toEqual(["A", "B"]);
      await act(async () => links[1].click());
      await zeit(50);
      expect(editor.zuZeile).toHaveBeenCalledWith(7);
    });

    it("narrow, the jump gives the place back to the page", async () => {
      api.notizSeiteLesen.mockResolvedValue({ ...SEITE, text: "# A\n\n# B" });
      const vorher = window.matchMedia;
      window.matchMedia = ((q: string) => ({ matches: q.includes("860px") })) as unknown as typeof window.matchMedia;
      const onGliederung = vi.fn();
      try {
        await zeige({ gliederung: true, onGliederung });
        await act(async () => ziel.querySelectorAll<HTMLAnchorElement>(".notiz-info-link")[1].click());
        await zeit(50);
        expect(onGliederung).toHaveBeenCalledTimes(1);
        expect(editor.zuZeile).toHaveBeenCalledWith(3);
        // The way back without a jump.
        const zurueck = [...ziel.querySelectorAll<HTMLButtonElement>(".notizen-zu")].find((b) => b.textContent?.startsWith("Zurück zur Seite"))!;
        await act(async () => zurueck.click());
        expect(onGliederung).toHaveBeenCalledTimes(2);
      } finally {
        window.matchMedia = vorher;
      }
    });

    it("shows the outline only on request", async () => {
      await zeige();
      expect(per("notiz-info")).toBeNull();
      expect(per("notiz-gliederung")).toBeNull();
      const onGliederung = vi.fn();
      await zeige({ gliederung: false, onGliederung });
      await act(async () => per<HTMLButtonElement>("notiz-gliederung")!.click());
      expect(onGliederung).toHaveBeenCalled();
    });

    it("updates stand.current after zuordnen and umbenennen so the next save does not trigger a false conflict", async () => {
      api.notizZuordnen.mockResolvedValueOnce({ ...SEITE, fach: "F1", stand: "s-zuo" });
      await zeige({
        faecher: [{ id: "F1", titel: "Optik", kurz: "Optik", datum: null, tage_bis: null, themen: [] }],
      });

      const wahl = ziel.querySelector<HTMLSelectElement>('select[aria-label="Fach oder Bereich"]')!;
      await act(async () => {
        wahl.value = "F1";
        wahl.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await zeit(0);

      tippe("Weitergetippt");
      await zeit(800);
      expect(api.notizSeiteSpeichern).toHaveBeenLastCalledWith("N1", "Weitergetippt", "s-zuo");
      expect(per("notiz-konflikt")).toBeNull();

      api.notizSeiteLesen.mockResolvedValueOnce({ ...SEITE, titel: "Neu", stand: "s-titel" });
      await act(async () => per<HTMLButtonElement>("notiz-mehr")!.click());
      const punkt = [...ziel.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent === "Umbenennen …")!;
      await act(async () => punkt.click());
      const feld = per<HTMLInputElement>("notiz-umbenennen")!;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      await act(async () => {
        setter.call(feld, "Neu");
        feld.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => void feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
      await zeit(0);

      tippe("Nach Titel");
      await zeit(800);
      expect(api.notizSeiteSpeichern).toHaveBeenLastCalledWith("N1", "Nach Titel", "s-titel");
    });

    it("refreshes title after autosave for H2 headings and plain first lines, but skips reload when only body changes", async () => {
      api.notizSeiteLesen.mockResolvedValue({ ...SEITE, titel: "Ohne Titel", text: "" });
      await zeige();
      const gelesenNachStart = api.notizSeiteLesen.mock.calls.length;

      // First non-empty line without `#` names the page in lern-core.
      api.notizSeiteLesen.mockResolvedValueOnce({ ...SEITE, titel: "Erster Gedanke", text: "Erster Gedanke", stand: "s2" });
      tippe("Erster Gedanke");
      await zeit(800);
      expect(api.notizSeiteLesen.mock.calls.length).toBe(gelesenNachStart + 1);

      // Adding body text while first line stays unchanged does not re-read.
      tippe("Erster Gedanke\n\nMehr Text im Absatz");
      await zeit(800);
      expect(api.notizSeiteLesen.mock.calls.length).toBe(gelesenNachStart + 1);

      // Adding an H2 heading changes the title source and refreshes the title.
      api.notizSeiteLesen.mockResolvedValueOnce({ ...SEITE, titel: "Abschnitt Zwei", text: "Erster Gedanke\n\n## Abschnitt Zwei", stand: "s3" });
      tippe("Erster Gedanke\n\n## Abschnitt Zwei");
      await zeit(800);
      expect(api.notizSeiteLesen.mock.calls.length).toBe(gelesenNachStart + 2);
    });
  });

  it("toggles A4 page layout and persists 'Als Standard' in localStorage (#2442)", async () => {
    await zeige();
    const blatt = () => ziel.querySelector("article.notiz-blatt")!;
    expect(blatt().hasAttribute("data-a4")).toBe(false);
    expect(per("notiz-a4")?.getAttribute("aria-pressed")).toBe("false");
    expect(per("notiz-a4-standard")).toBeNull();

    await act(async () => per<HTMLButtonElement>("notiz-a4")!.click());
    expect(blatt().hasAttribute("data-a4")).toBe(true);
    expect(per("notiz-a4")?.getAttribute("aria-pressed")).toBe("true");

    await act(async () => per<HTMLButtonElement>("notiz-a4-standard")!.click());
    expect(localStorage.getItem("lern.notizen.a4Standard")).toBe("1");
    expect(per("notiz-a4-standard")?.getAttribute("aria-pressed")).toBe("true");

    // Remounting a page starts in A4 mode when default is stored.
    await act(async () => root.unmount());
    root = createRoot(ziel);
    await zeige();
    expect(blatt().hasAttribute("data-a4")).toBe(true);
    expect(per("notiz-a4")?.getAttribute("aria-pressed")).toBe("true");
  });

  it("ignores stale note load when switching notes quickly (#2680)", async () => {
    let fertigN1!: (s: NotizSeite) => void;
    const n2: NotizSeite = { ...SEITE, id: "N2", titel: "Phononen", pfad: "notizen/N2-phononen.md", text: "Text N2", stand: "s-n2" };
    api.notizSeiteLesen.mockImplementation((id: string) => {
      if (id === "N1") return new Promise<NotizSeite>((ok) => { fertigN1 = ok; });
      return Promise.resolve(n2);
    });

    await zeige({ id: "N1" });
    // Switch directly to N2 before N1 finishes loading
    await zeige({ id: "N2" });
    expect(per<HTMLTextAreaElement>("editor")!.value).toBe("Text N2");

    // Late response for N1 must not overwrite N2
    await act(async () => {
      fertigN1(SEITE);
      await Promise.resolve();
    });
    await zeit(0);
    expect(per<HTMLTextAreaElement>("editor")!.value).toBe("Text N2");
  });

  it("flushes previous note with its own stand without corrupting the next note on quick switch (#2680)", async () => {
    const n2: NotizSeite = { ...SEITE, id: "N2", titel: "Phononen", pfad: "notizen/N2-phononen.md", text: "Text N2", stand: "s-n2" };
    let fertigSaveN1!: (r: { art: "ok"; stand: string; knoten: string[] }) => void;
    api.notizSeiteLesen.mockImplementation(async (id: string) => (id === "N1" ? SEITE : n2));
    api.notizSeiteSpeichern.mockImplementation((id: string) => {
      if (id === "N1") {
        return new Promise((ok) => {
          fertigSaveN1 = ok;
        });
      }
      return Promise.resolve({ art: "ok", stand: "s-n2-neu", knoten: [] });
    });

    await zeige({ id: "N1" });
    // Type unsaved draft in N1, then switch immediately to N2
    tippe("Entwurf N1");
    await zeige({ id: "N2" });

    // Flushing N1 must use N1's original stand "s1"
    expect(api.notizSeiteSpeichern).toHaveBeenCalledWith("N1", "Entwurf N1", "s1");

    // Resolve N1's flush; N2 finishes loading right after alleOffenen()
    await act(async () => {
      fertigSaveN1({ art: "ok", stand: "s-n1-neu", knoten: [] });
      await Promise.resolve();
    });
    await zeit(0);
    expect(per<HTMLTextAreaElement>("editor")!.value).toBe("Text N2");

    // Editing and saving N2 must use N2's own stand "s-n2", never "s-n1-neu"
    tippe("Text N2 bearbeitet");
    await zeit(800);
    expect(api.notizSeiteSpeichern).toHaveBeenLastCalledWith("N2", "Text N2 bearbeitet", "s-n2");
  });

  it("ignores late rename completion after unmounting (#2680)", async () => {
    const onTitelGeaendert = vi.fn();
    let fertigTitel!: () => void;
    api.notizTitelSetzen.mockImplementation(
      () =>
        new Promise<void>((ok) => {
          fertigTitel = ok;
        }),
    );
    await zeige({ onTitelGeaendert });

    await act(async () => per<HTMLButtonElement>("notiz-mehr")!.click());
    const umbenennenKnopf = [...ziel.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
      (b) => b.textContent === "Umbenennen …",
    )!;
    await act(async () => umbenennenKnopf.click());
    const feld = per<HTMLInputElement>("notiz-umbenennen")!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(feld, "Neuer Titel");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });

    // Unmount before rename resolves
    await act(async () => root.unmount());
    await act(async () => {
      fertigTitel();
      await Promise.resolve();
    });
    await zeit(0);
    expect(onTitelGeaendert).not.toHaveBeenCalled();
  });

  it("flushes with updated stand when switching notes right after renaming and typing (#2680)", async () => {
    const n2: NotizSeite = { ...SEITE, id: "N2", titel: "Phononen", pfad: "notizen/N2-phononen.md", text: "Text N2", stand: "s-n2" };
    api.notizSeiteLesen.mockImplementation(async (id: string) => (id === "N1" ? SEITE : n2));
    await zeige({ id: "N1" });

    // Rename updates stand.current to "s-titel"
    api.notizSeiteLesen.mockResolvedValueOnce({ ...SEITE, titel: "Neu", stand: "s-titel" });
    await act(async () => per<HTMLButtonElement>("notiz-mehr")!.click());
    const punkt = [...ziel.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
      (b) => b.textContent === "Umbenennen …",
    )!;
    await act(async () => punkt.click());
    const feld = per<HTMLInputElement>("notiz-umbenennen")!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(feld, "Neu");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    await zeit(0);

    // Type draft and switch to N2 before the 800ms autosave timer fires
    tippe("Nach Umbenennen getippt");
    await zeige({ id: "N2" });

    // Flush must use the updated post-rename stand "s-titel", not the initial "s1"
    expect(api.notizSeiteSpeichern).toHaveBeenCalledWith("N1", "Nach Umbenennen getippt", "s-titel");
  });

  it("shows the writing coach bar and settings button in Notizen (#3020)", async () => {
    api.notizSeiteLesen.mockResolvedValue(SEITE);
    await zeige({ id: "N1" });
    expect(per("coach-zeile")).not.toBeNull();
    expect(per("coach-einstellungen-knopf")).not.toBeNull();
    expect(per("coach-stufe-woerter")?.getAttribute("aria-pressed")).toBe("true");
  });

  it("auto-merges disjoint paragraph updates from another device and shows dismissible notice (#1887)", async () => {
    api.notizSeiteLesen.mockResolvedValue({ ...SEITE, text: "Absatz 1\n\nAbsatz 2", stand: "s1" });
    await zeige();

    api.notizSeiteSpeichern
      .mockResolvedValueOnce({ art: "geaendert", text: "Absatz 1\n\nAbsatz 2 remote", stand: "s9" })
      .mockResolvedValueOnce({ art: "ok", stand: "s10", knoten: [] });

    tippe("Absatz 1 lokal\n\nAbsatz 2");
    await zeit(800);

    expect(api.notizSeiteSpeichern).toHaveBeenNthCalledWith(1, "N1", "Absatz 1 lokal\n\nAbsatz 2", "s1");
    expect(api.notizSeiteSpeichern).toHaveBeenNthCalledWith(2, "N1", "Absatz 1 lokal\n\nAbsatz 2 remote", "s9");
    expect(editor.neuLaden).toHaveBeenCalledWith("Absatz 1 lokal\n\nAbsatz 2 remote");
    expect(per("notiz-konflikt")).toBeNull();
    expect(per("notiz-live-sync-hinweis")).not.toBeNull();

    // No redundant third save after post-save sync finishes.
    await zeit(800);
    expect(api.notizSeiteSpeichern).toHaveBeenCalledTimes(2);

    await act(async () => per<HTMLButtonElement>("notiz-live-sync-schliessen")!.click());
    expect(per("notiz-live-sync-hinweis")).toBeNull();
  });

  it("preserves remote and newly typed edits when typing continues during auto-merge save (#1887)", async () => {
    api.notizSeiteLesen.mockResolvedValue({ ...SEITE, text: "Absatz 1\n\nAbsatz 2", stand: "s1" });
    await zeige();

    let antworteR2!: (r: { art: "ok"; stand: string; knoten: string[] }) => void;
    api.notizSeiteSpeichern
      .mockResolvedValueOnce({ art: "geaendert", text: "Absatz 1\n\nAbsatz 2 remote", stand: "s9" })
      .mockImplementationOnce(
        () =>
          new Promise((ok) => {
            antworteR2 = ok;
          }),
      )
      .mockResolvedValueOnce({ art: "ok", stand: "s11", knoten: [] });

    tippe("Absatz 1 lokal\n\nAbsatz 2");
    await zeit(800);

    // User keeps typing in paragraph 1 while r2 is still in flight.
    tippe("Absatz 1 lokal!\n\nAbsatz 2");
    await act(async () => {
      antworteR2({ art: "ok", stand: "s10", knoten: [] });
      await Promise.resolve();
    });
    await zeit(0);

    // Editor now holds both the remote edit and the newly typed character.
    expect(editor.neuLaden).toHaveBeenLastCalledWith("Absatz 1 lokal!\n\nAbsatz 2 remote");
    await zeit(800);
    expect(api.notizSeiteSpeichern).toHaveBeenLastCalledWith("N1", "Absatz 1 lokal!\n\nAbsatz 2 remote", "s10");
  });

  it("retries saving local text when remote stand changed but remote text still matches baseline (#1887)", async () => {
    api.notizSeiteLesen.mockResolvedValue({ ...SEITE, text: "Basis", stand: "s1" });
    await zeige();

    api.notizSeiteSpeichern
      .mockResolvedValueOnce({ art: "geaendert", text: "Basis", stand: "s-meta" })
      .mockResolvedValueOnce({ art: "ok", stand: "s2", knoten: [] });

    tippe("Basis geaendert");
    await zeit(800);

    expect(api.notizSeiteSpeichern).toHaveBeenCalledTimes(2);
    expect(api.notizSeiteSpeichern).toHaveBeenNthCalledWith(1, "N1", "Basis geaendert", "s1");
    expect(api.notizSeiteSpeichern).toHaveBeenNthCalledWith(2, "N1", "Basis geaendert", "s-meta");
    expect(per("notiz-konflikt")).toBeNull();
    expect(per("notiz-live-sync-hinweis")).toBeNull();
  });

  it("resolves same-paragraph conflict with keep-mine, use-other, and keep-both including edits typed while open (#1887)", async () => {
    api.notizSeiteLesen.mockResolvedValue({ ...SEITE, text: "Absatz 1", stand: "s1" });
    await zeige();

    api.notizSeiteSpeichern.mockResolvedValueOnce({ art: "geaendert", text: "Absatz 1 remote", stand: "s9" });
    tippe("Absatz 1 lokal");
    await zeit(800);
    expect(per("notiz-konflikt")).not.toBeNull();

    // Option 3: user types more while the banner is open, then keeps both stacked
    tippe("Absatz 1 lokal + mehr");
    api.notizSeiteSpeichern.mockResolvedValueOnce({ art: "ok", stand: "s10", knoten: [] });
    await act(async () => per<HTMLButtonElement>("notiz-konflikt-beide")!.click());
    await zeit(0);
    expect(per("notiz-konflikt")).toBeNull();
    expect(api.notizSeiteSpeichern).toHaveBeenLastCalledWith(
      "N1",
      "Absatz 1 lokal + mehr\n\n---\n\nAbsatz 1 remote",
      "s9",
    );

    // Trigger another conflict and resolve via use-other
    api.notizSeiteSpeichern.mockResolvedValueOnce({ art: "geaendert", text: "Remote 2", stand: "s11" });
    tippe("Lokal 2");
    await zeit(800);
    expect(per("notiz-konflikt")).not.toBeNull();

    const savesBefore = api.notizSeiteSpeichern.mock.calls.length;
    await act(async () => per<HTMLButtonElement>("notiz-konflikt-andere")!.click());
    await zeit(800);
    expect(per("notiz-konflikt")).toBeNull();
    expect(api.notizSeiteSpeichern.mock.calls.length).toBe(savesBefore);

    // Trigger another conflict and resolve via keep-mine
    api.notizSeiteSpeichern.mockResolvedValueOnce({ art: "geaendert", text: "Remote 3", stand: "s12" });
    tippe("Lokal 3");
    await zeit(800);
    expect(per("notiz-konflikt")).not.toBeNull();

    api.notizSeiteSpeichern.mockResolvedValueOnce({ art: "ok", stand: "s13", knoten: [] });
    await act(async () => per<HTMLButtonElement>("notiz-konflikt-eigene")!.click());
    await zeit(0);
    expect(per("notiz-konflikt")).toBeNull();
    expect(api.notizSeiteSpeichern).toHaveBeenLastCalledWith("N1", "Lokal 3", "s12");
  });
});
