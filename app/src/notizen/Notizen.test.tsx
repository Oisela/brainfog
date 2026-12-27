// @vitest-environment happy-dom
import { act, useImperativeHandle, type RefObject } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NavigationKontext, NotizNavigationKontext, type Navigation } from "../layout/navigation";
import { Dialog } from "../design/Dialog";
import type { FachZeile, NotizListe, NotizSeite, VerweisZiel } from "../api";
import type { EditorGriff } from "./SeitenEditor";
import { notizBestand } from "./bestand";
import { buchstabe, Notizen } from "./Notizen";
import { NOTIZ_SUCH_DEBOUNCE_MS } from "./NotizenUebersicht";
import { notizWechsler } from "./Schnellwechsler";
import { NOTIZ_FEHLT } from "./Seite";
import { notizTabs } from "./tabs";

const api = vi.hoisted(() => ({
  faecherUebersicht: vi.fn(),
  notizenListe: vi.fn(),
  notizSeiteLesen: vi.fn(),
  notizSeiteAnlegen: vi.fn(),
  notizSeiteSpeichern: vi.fn(),
  notizTitelSetzen: vi.fn(),
  notizZuordnen: vi.fn(),
  notizLoeschen: vi.fn(),
  notizWiederherstellen: vi.fn(),
  notizVerschieben: vi.fn(),
  notizVerschiebenZurueck: vi.fn(),
  ordnerAnlegen: vi.fn(),
  ordnerUmbenennen: vi.fn(),
  ordnerFachSetzen: vi.fn(),
  notizRueckverweise: vi.fn(async () => []),
  verweisZiele: vi.fn(),
}));
vi.mock("../api", () => api);
const anlegenApi = vi.hoisted(() => ({ fachAnlegen: vi.fn(), fachZuruecknehmen: vi.fn() }));
vi.mock("../anlegen/api", () => ({ tauriAnlegenApi: anlegenApi }));

const editor = vi.hoisted(() => ({ onLink: (_ziel: string) => {} }));

// CodeMirror needs real layout; here a plain field stands in for it.
vi.mock("./SeitenEditor", () => ({
  default: ({
    anfang,
    onAendern,
    onLink,
    griff,
  }: {
    anfang: string;
    onAendern: (t: string) => void;
    onLink: (ziel: string) => void;
    griff: RefObject<EditorGriff | null>;
  }) => {
    editor.onLink = onLink;
    useImperativeHandle(griff, () => ({
      setzeText: onAendern,
      neuLaden: () => {},
      fokus: () => {},
      einfuegen: onAendern,
      wurzel: () => null,
      ansicht: () => null,
      zuZeile: () => {},
    }));
    return <textarea data-testid="editor" defaultValue={anfang} onChange={(e) => onAendern(e.target.value)} />;
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SEITE: NotizSeite = {
  id: "N1",
  titel: "Bloch",
  pfad: "notizen/N1-bloch.md",
  text: "Text mit $x$ und [[N2|Andere]]",
  stand: "s1",
  fach: null,
  themen: [],
  knoten: [],
};

const ZIELE: VerweisZiel[] = [
  { id: "N2", link: "N2-andere", art: "notiz", titel: "Andere", aussage: null, fach: null, thema: null },
  { id: "L1", link: "L1-lektion", art: "lektion", titel: "Lektion", aussage: null, fach: null, thema: "T1" },
  { id: "K1", link: "K1-hooke", art: "knoten", titel: "Hooke", aussage: "F = -kx", fach: null, thema: null },
];

function liste(felder: Partial<NotizListe> = {}): NotizListe {
  return { notizen: [], papierkorb: [], kaputt: [], ordner: [], doppelte: [], fach_ordner: {}, ...felder };
}

function zeile(id: string, titel: string, felder = {}) {
  return {
    id,
    titel,
    pfad: "",
    fach: null,
    themen: [],
    knoten: [],
    text: "",
    geaendert: null,
    gedanke: false,
    erstellt: null,
    ...felder,
  };
}

const KLAVIER: FachZeile = {
  id: "F1",
  titel: "Klavier",
  kurz: null,
  datum: null,
  tage_bis: null,
  themen: [],
  gebiet: true,
};

describe("Notizen", () => {
  let ziel: HTMLDivElement;
  let root: Root;
  let nav: Navigation;

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("lern.notizen.sicht", "faecher");
    notizTabs.vonVorn();
    notizBestand.vonVorn();
    notizWechsler.schliesse();
    for (const f of [...Object.values(api), ...Object.values(anlegenApi)]) f.mockReset();
    api.faecherUebersicht.mockResolvedValue({ faecher: [], kaputt: [] });
    api.notizenListe.mockResolvedValue(liste());
    api.notizSeiteLesen.mockResolvedValue(SEITE);
    api.verweisZiele.mockResolvedValue(ZIELE);
    api.notizSeiteSpeichern.mockResolvedValue({ art: "ok", stand: "s2", knoten: [] });
    api.notizTitelSetzen.mockResolvedValue(undefined);
    nav = {
      lernpfad: vi.fn(),
      lernZiel: null,
      alleLektionen: () => {},
      oeffneFach: vi.fn(),
      fachZiel: null,
      oeffneKnoten: vi.fn(),
      knotenZiel: null,
      geheZu: vi.fn(),
      leistenKlick: 0,
    };
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    ziel.remove();
    vi.useRealTimers();
  });

  async function warte() {
    await act(async () => {
      for (let i = 0; i < 12; i++) await Promise.resolve();
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  /** `offen`: a note opened in this run, as from the tree or a link. */
  async function zeige(offen: string | null = null, oeffneNotiz = vi.fn()) {
    const notizZiel = offen;
    if (offen) notizTabs.oeffne(offen);
    await act(async () => {
      root.render(
        <NavigationKontext.Provider value={nav}>
          <NotizNavigationKontext.Provider value={{ notizZiel, oeffneNotiz }}>
            <Notizen />
          </NotizNavigationKontext.Provider>
        </NavigationKontext.Provider>,
      );
    });
    await warte();
  }

  const per = <T extends Element = HTMLElement>(id: string) => ziel.querySelector<T>(`[data-testid="${id}"]`);

  function tippe(feld: HTMLInputElement | HTMLTextAreaElement, text: string) {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(feld), "value")!.set!;
    setter.call(feld, text);
    feld.dispatchEvent(new Event("input", { bubbles: true }));
  }

  it("says what a note is when there is none and makes a free one at once, without a form", async () => {
    api.notizSeiteAnlegen.mockResolvedValue(SEITE);
    await zeige();
    expect(ziel.textContent).toContain("Noch keine Notiz");
    await act(async () => per("notiz-neu")!.click());
    await warte();
    expect(per("notiz-neu-titel")).toBeNull();
    expect(api.notizSeiteAnlegen).toHaveBeenCalledWith("Ohne Titel", null, [], []);
    expect(per("notiz-seite")).not.toBeNull();
    expect(notizTabs.zustand()).toEqual({ tabs: ["N1"], aktiv: "N1" });
    expect(JSON.parse(localStorage.getItem("lern.notizen.tabs")!)).toEqual({ tabs: ["N1"], aktiv: "N1" });
  });

  it("names a new note after the search that found nothing", async () => {
    api.notizSeiteAnlegen.mockResolvedValue(SEITE);
    api.notizenListe.mockResolvedValue(liste({ notizen: [zeile("a", "Fingersatz")] }));
    await zeige();
    vi.useFakeTimers();
    try {
      await act(async () => tippe(per<HTMLInputElement>("notiz-suche")!, "Bloch"));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(NOTIZ_SUCH_DEBOUNCE_MS);
      });
    } finally {
      vi.useRealTimers();
    }
    const knopf = [...ziel.querySelectorAll<HTMLButtonElement>("button.verweis")].find((b) =>
      b.textContent?.includes("Neue Notiz"),
    )!;
    await act(async () => knopf.click());
    await warte();
    expect(api.notizSeiteAnlegen).toHaveBeenCalledWith("Bloch", null, [], []);
  });

  it("lists a field without an exam after a subject, free notes last, and searches the text", async () => {
    api.faecherUebersicht.mockResolvedValue({
      faecher: [KLAVIER, { ...KLAVIER, id: "F2", titel: "E4", datum: "2026-11-13", gebiet: false }],
      kaputt: [],
    });
    api.notizenListe.mockResolvedValue(
      liste({
        notizen: [
          zeile("a", "Fingersatz", { fach: "F1", text: "Daumen" }),
          zeile("b", "Bloch", { fach: "F2" }),
          zeile("c", "Einkauf"),
        ],
      }),
    );
    await zeige();
    const koepfe = [...ziel.querySelectorAll("h2")].map((h) => h.textContent);
    expect(koepfe).toEqual(["E4", "Klavier", "Freie Notizen"]);

    vi.useFakeTimers();
    try {
      await act(async () => tippe(per<HTMLInputElement>("notiz-suche")!, "daumen"));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(NOTIZ_SUCH_DEBOUNCE_MS - 30);
      });
      expect(ziel.querySelectorAll('[data-testid="notiz-zeile"]')).toHaveLength(3);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(30);
      });
      expect(ziel.querySelectorAll('[data-testid="notiz-zeile"]')).toHaveLength(1);
      expect(per("notiz-zeile")!.textContent).toContain("Fingersatz");
    } finally {
      vi.useRealTimers();
    }
  });

  it("debounces overview search, resets immediately when cleared, and cleans up timer on unmount (#2680)", async () => {
    api.notizenListe.mockResolvedValue(
      liste({
        notizen: [zeile("a", "Fingersatz"), zeile("b", "Bloch"), zeile("c", "Einkauf")],
      }),
    );
    await zeige();
    const feld = per<HTMLInputElement>("notiz-suche")!;

    vi.useFakeTimers();
    try {
      await act(async () => tippe(feld, "Bloch"));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(NOTIZ_SUCH_DEBOUNCE_MS - 40);
      });
      expect(ziel.querySelectorAll('[data-testid="notiz-zeile"]')).toHaveLength(3);

      await act(async () => tippe(feld, "Einkauf"));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(NOTIZ_SUCH_DEBOUNCE_MS);
      });
      expect(ziel.querySelectorAll('[data-testid="notiz-zeile"]')).toHaveLength(1);
      expect(per("notiz-zeile")!.textContent).toContain("Einkauf");

      // Clearing resets immediately without waiting for debounce
      await act(async () => tippe(feld, ""));
      expect(ziel.querySelectorAll('[data-testid="notiz-zeile"]')).toHaveLength(3);

      // Unmount cancels pending debounce timer cleanly
      await act(async () => tippe(feld, "Bloch"));
      expect(vi.getTimerCount()).toBeGreaterThan(0);
      await act(async () => root.unmount());
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("makes a new note inside a group at once", async () => {
    api.notizSeiteAnlegen.mockResolvedValue(SEITE);
    api.faecherUebersicht.mockResolvedValue({ faecher: [KLAVIER], kaputt: [] });
    api.notizenListe.mockResolvedValue(liste({ notizen: [zeile("a", "Fingersatz", { fach: "F1" })] }));
    await zeige();
    await act(async () => per("notiz-fach")!.querySelector<HTMLButtonElement>("button.verweis")!.click());
    await warte();
    expect(api.notizSeiteAnlegen).toHaveBeenCalledWith("Ohne Titel", "F1", [], []);
  });

  it("shows an error when creating a note fails", async () => {
    api.notizSeiteAnlegen.mockRejectedValue(new Error("Speicher voll"));
    await zeige();
    await act(async () => per("notiz-neu")!.click());
    await warte();
    expect(ziel.querySelector('[role="alert"]')?.textContent).toContain("Speicher voll");
  });

  it("opens a page as one field in the sheet under its tab, without a separate preview", async () => {
    await zeige("N1");
    expect(per<HTMLTextAreaElement>("editor")!.value).toBe(SEITE.text);
    expect(per("notiz-vorschau")).toBeNull();
    expect(ziel.querySelector("[data-ansicht]")).toBeNull();
    // Status, outline and three dots stand in the tab row, not above the page.
    const reihe = ziel.querySelector(".tab-leiste")!;
    expect(reihe.querySelector('[data-testid="notiz-status"]')!.textContent).toBe("Gespeichert");
    expect(reihe.querySelector('[data-testid="notiz-gliederung"]')).not.toBeNull();
    expect(reihe.querySelector('[data-testid="notiz-mehr"]')).not.toBeNull();
    expect(ziel.querySelector(".notiz-bogen .tab-leiste + .notiz-blatt")).not.toBeNull();
  });

  it("saves while writing, with the state it read, and when leaving", async () => {
    await zeige("N1");
    vi.useFakeTimers();
    await act(async () => tippe(per<HTMLTextAreaElement>("editor")!, "neu"));
    expect(api.notizSeiteSpeichern).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(800);
    });
    expect(api.notizSeiteSpeichern).toHaveBeenCalledWith("N1", "neu", "s1");
    await act(async () => {});
    expect(per("notiz-status")!.textContent).toMatch(/^Gespeichert \d\d:\d\d$/);

    await act(async () => tippe(per<HTMLTextAreaElement>("editor")!, "neuer"));
    await act(async () => root.unmount());
    root = createRoot(ziel);
    await act(async () => {});
    expect(api.notizSeiteSpeichern).toHaveBeenLastCalledWith("N1", "neuer", "s2");
  });

  it("stops at a text changed elsewhere; the writer decides", async () => {
    api.notizSeiteSpeichern.mockResolvedValueOnce({ art: "geaendert", text: "von Obsidian", stand: "aussen" });
    await zeige("N1");
    vi.useFakeTimers();
    await act(async () => tippe(per<HTMLTextAreaElement>("editor")!, "meins"));
    await act(async () => {
      vi.advanceTimersByTime(800);
    });
    await act(async () => {});
    expect(per("notiz-konflikt")).not.toBeNull();
    expect(per<HTMLButtonElement>("notiz-loeschen")!.disabled).toBe(true);

    const knoepfe = per("notiz-konflikt")!.querySelectorAll("button");
    await act(async () => knoepfe[0].click());
    expect(per("notiz-konflikt")).toBeNull();
    expect(api.notizSeiteSpeichern).toHaveBeenLastCalledWith("N1", "meins", "aussen");
  });

  it("keeps the text in a note of its own when the page is gone before anyone could decide", async () => {
    api.notizSeiteSpeichern.mockResolvedValueOnce({ art: "geaendert", text: "x", stand: "aussen" });
    api.notizSeiteAnlegen.mockResolvedValue({ ...SEITE, id: "K", stand: "k1" });
    await zeige("N1");
    await act(async () => tippe(per<HTMLTextAreaElement>("editor")!, "meins"));
    await act(async () => root.unmount());
    root = createRoot(ziel);
    await warte();
    expect(api.notizSeiteAnlegen).toHaveBeenCalledWith("Bloch (Konfliktkopie)", null, [], []);
    expect(api.notizSeiteSpeichern).toHaveBeenLastCalledWith("K", "meins", "k1");
  });

  it("deletes without a question, and undo brings the note back", async () => {
    api.notizLoeschen.mockResolvedValue("papierkorb/notizen/N1-bloch.md");
    api.notizWiederherstellen.mockResolvedValue(SEITE);
    await zeige("N1");
    await act(async () => per("notiz-loeschen")!.click());
    await warte();
    expect(api.notizLoeschen).toHaveBeenCalledWith("N1");
    expect(per("notiz-seite")).toBeNull();
    const hinweis = per("notiz-rueckgaengig")!;
    expect(hinweis.textContent).toContain("„Bloch“ liegt im Papierkorb");
    await act(async () => hinweis.querySelector("button")!.click());
    await warte();
    expect(api.notizWiederherstellen).toHaveBeenCalledWith("N1");
    expect(per("notiz-rueckgaengig")).toBeNull();
  });

  it("takes a note back from the bin later", async () => {
    api.notizWiederherstellen.mockResolvedValue(SEITE);
    api.notizenListe.mockResolvedValue(liste({ papierkorb: [zeile("N9", "Alt")] }));
    await zeige();
    await act(async () => per("notiz-papierkorb")!.querySelector("button")!.click());
    await warte();
    expect(api.notizWiederherstellen).toHaveBeenCalledWith("N9");
  });

  async function klickeLink(id: string) {
    await act(async () => editor.onLink(id));
    await warte();
  }

  it("opens links of the text: a note here, a lesson in Lernen, a node in the brain", async () => {
    await zeige("N1");
    await klickeLink("L1");
    expect(nav.lernpfad).toHaveBeenCalledWith({ thema: "T1", titel: "Lektion", lektion: "L1" });

    await klickeLink("K1");
    expect(nav.oeffneKnoten).toHaveBeenCalledWith("K1");

    await klickeLink("WEG");
    expect(ziel.textContent).toContain("führt ins Leere");

    api.notizSeiteLesen.mockResolvedValue({ ...SEITE, id: "N2", titel: "Andere" });
    await klickeLink("N2");
    expect(api.notizSeiteLesen).toHaveBeenLastCalledWith("N2");
    // A link replaces the note of the tab, as in Obsidian.
    expect(notizTabs.zustand()).toEqual({ tabs: ["N2"], aktiv: "N2" });
  });

  it("assigns from the file, so nodes added by saving stay", async () => {
    api.faecherUebersicht.mockResolvedValue({ faecher: [KLAVIER], kaputt: [] });
    api.notizSeiteLesen
      .mockResolvedValueOnce(SEITE)
      .mockResolvedValue({ ...SEITE, knoten: ["K1"] });
    api.notizZuordnen.mockResolvedValue({ ...SEITE, fach: "F1", knoten: ["K1"] });
    await zeige("N1");
    expect(per("notiz-bezug")!.querySelector("summary")!.textContent).toBe("Freie Notiz");
    const wahl = ziel.querySelector<HTMLSelectElement>('select[aria-label="Fach oder Bereich"]')!;
    await act(async () => {
      wahl.value = "F1";
      wahl.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await warte();
    expect(api.notizZuordnen).toHaveBeenCalledWith("N1", "F1", [], ["K1"]);
    const marken = [...per("notiz-bezug")!.querySelectorAll("summary .notiz-marke")].map((m) => m.textContent);
    expect(marken).toEqual(["Klavier", "Hooke"]);
  });

  it("leaves a note that cannot be read with a way back", async () => {
    api.notizSeiteLesen.mockRejectedValue("Diese Notiz gibt es nicht mehr.");
    await zeige("WEG");
    expect(ziel.textContent).toContain("gibt es nicht mehr");
    const zurListe = [...ziel.querySelectorAll("button")].find((b) => b.textContent === "Zur Liste")!;
    await act(async () => zurListe.click());
    await warte();
    expect(per("notizen-liste")).not.toBeNull();
    expect(notizTabs.zustand().aktiv).toBeNull();
  });

  it("opens the list without a word if the note of last time is gone", async () => {
    // The one open page of earlier versions comes back as a tab.
    localStorage.setItem("lern.notizen.offen", "WEG");
    notizTabs.vonVorn();
    api.notizSeiteLesen.mockRejectedValue(NOTIZ_FEHLT);
    await zeige();
    await warte();
    expect(ziel.textContent).not.toContain("gibt es nicht mehr");
    expect(per("notizen-liste")).not.toBeNull();
    expect(notizTabs.zustand().tabs).toEqual([]);
    expect(localStorage.getItem("lern.notizen.offen")).toBeNull();
  });

  it("still names another problem with the note of last time", async () => {
    localStorage.setItem("lern.notizen.tabs", JSON.stringify({ tabs: ["KONFLIKT"], aktiv: "KONFLIKT" }));
    notizTabs.vonVorn();
    api.notizSeiteLesen.mockRejectedValue("Die Datei hat Konfliktmarken.");
    await zeige();
    expect(ziel.textContent).toContain("Konfliktmarken");
    expect(notizTabs.zustand().tabs).toEqual(["KONFLIKT"]);
  });

  it("names files it cannot show", async () => {
    api.notizenListe.mockResolvedValue(liste({ kaputt: [{ pfad: "notizen/x.md", grund: "hat Konfliktmarken." }] }));
    await zeige();
    expect(ziel.textContent).toContain("notizen/x.md");
  });

  describe("tabs", () => {
    const ZWEI = [zeile("N1", "Bloch", { pfad: "notizen/N1-bloch.md" }), zeile("N2", "Andere", { pfad: "notizen/N2-andere.md" })];

    beforeEach(() => {
      api.notizenListe.mockResolvedValue(liste({ notizen: ZWEI }));
      api.notizSeiteLesen.mockImplementation(async (id: string) => ({ ...SEITE, id, titel: id === "N1" ? "Bloch" : "Andere" }));
    });

    const tabs = () => [...ziel.querySelectorAll<HTMLElement>('[data-testid="notiz-tab"]')];

    it("shows the open notes as tabs with their titles; a click shows one, the cross closes it", async () => {
      notizTabs.oeffne("N1");
      notizTabs.oeffne("N2", true);
      await zeige();
      expect(tabs().map((t) => t.textContent)).toEqual(["Bloch", "Andere"]);
      expect(tabs()[1].getAttribute("aria-selected")).toBe("true");
      expect(per("notiz-seite")).not.toBeNull();

      await act(async () => tabs()[0].click());
      await warte();
      expect(tabs()[0].getAttribute("aria-selected")).toBe("true");

      await act(async () => ziel.querySelector<HTMLButtonElement>('[aria-label="Bloch schließen"]')!.click());
      await warte();
      expect(tabs().map((t) => t.textContent)).toEqual(["Andere"]);
      expect(tabs()[0].getAttribute("aria-selected")).toBe("true");
      expect(JSON.parse(localStorage.getItem("lern.notizen.tabs")!)).toEqual({ tabs: ["N2"], aktiv: "N2" });
    });

    it("closes a tab with the middle button, the last one leaves the overview", async () => {
      notizTabs.oeffne("N1");
      await zeige();
      await act(async () => {
        ziel.querySelector(".tab")!.dispatchEvent(new MouseEvent("auxclick", { bubbles: true, button: 1 }));
      });
      await warte();
      expect(tabs()).toHaveLength(0);
      expect(per("notizen-liste")).not.toBeNull();
    });

    it("moves between tabs with the arrow keys and closes one with Delete", async () => {
      notizTabs.oeffne("N1");
      notizTabs.oeffne("N2", true);
      await zeige();
      await act(async () => {
        tabs()[1].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      });
      expect(notizTabs.zustand().aktiv).toBe("N1");
      await act(async () => {
        tabs()[0].dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
      });
      expect(notizTabs.zustand()).toEqual({ tabs: ["N2"], aktiv: "N2" });
    });

    it("keeps the focus on the active tab while the arrow keys move on", async () => {
      notizTabs.oeffne("N1");
      notizTabs.oeffne("N2", true);
      await zeige();
      tabs()[1].focus();
      for (const erwartet of ["N1", "N2"]) {
        await act(async () => {
          document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
        });
        expect(notizTabs.zustand().aktiv).toBe(erwartet);
        expect(document.activeElement).toBe(tabs().find((t) => t.getAttribute("aria-selected") === "true"));
      }
    });

    it("keeps the tabs when the sidebar entry leads back to the overview", async () => {
      notizTabs.oeffne("N1");
      await zeige();
      nav = { ...nav, leistenKlick: 1 };
      await zeige();
      expect(per("notizen-liste")).not.toBeNull();
      expect(tabs().map((t) => t.textContent)).toEqual(["Bloch"]);
      expect(tabs()[0].getAttribute("aria-selected")).toBe("false");
    });

    it("keeps the tab bar mounted and visible while a note is loading", async () => {
      let ladePromise: (seite: NotizSeite) => void = () => {};
      api.notizSeiteLesen.mockImplementation(
        () =>
          new Promise<NotizSeite>((resolve) => {
            ladePromise = resolve;
          }),
      );
      notizTabs.oeffne("N1");
      notizTabs.oeffne("N2", true);
      await zeige();

      // Even while the note content has not loaded yet, tabs are present
      expect(tabs().map((t) => t.textContent)).toEqual(["Bloch", "Andere"]);
      expect(per("notiz-tabs")).not.toBeNull();

      // Finish loading
      await act(async () => ladePromise({ ...SEITE, id: "N2", titel: "Andere" }));
      await warte();
      expect(tabs().map((t) => t.textContent)).toEqual(["Bloch", "Andere"]);
    });
  });

  it("shows the folders only on request, with U or the button, and remembers it", async () => {
    localStorage.removeItem("lern.notizen.sicht");
    api.notizenListe.mockResolvedValue(liste({ notizen: [zeile("a", "Bloch", { pfad: "notizen/a.md" })] }));
    await zeige();
    expect(per("notiz-baum")).toBeNull();
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "u", bubbles: true })));
    expect(per("notiz-baum")).not.toBeNull();
    expect(localStorage.getItem("lern.notizen.ordner")).toBe("1");
    await act(async () => per("baum-notiz")!.click());
    await warte();
    expect(per("notiz-seite")).not.toBeNull();
    await act(async () => per<HTMLButtonElement>("notizen-ordner-knopf")!.click());
    expect(per("notiz-baum")).toBeNull();
  });

  it("shows the outline on L, but not while typing", async () => {
    await zeige("N1");
    expect(per("notiz-info")).toBeNull();
    const feld = per<HTMLTextAreaElement>("editor")!;
    await act(async () => feld.dispatchEvent(new KeyboardEvent("keydown", { key: "l", bubbles: true })));
    expect(per("notiz-info")).toBeNull();
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "l", bubbles: true })));
    expect(per("notiz-info")).not.toBeNull();
    expect(per("notiz-gliederung")!.getAttribute("aria-pressed")).toBe("true");
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "l", ctrlKey: true, bubbles: true })));
    expect(per("notiz-info")).not.toBeNull();
  });

  it("leaves U and L alone while a dialog is open", async () => {
    localStorage.removeItem("lern.notizen.sicht");
    api.notizenListe.mockResolvedValue(liste({ notizen: [zeile("a", "Bloch", { pfad: "notizen/a.md" })] }));
    await zeige("N1");
    expect(per("notiz-baum")).toBeNull();
    expect(per("notiz-info")).toBeNull();

    const dialogBox = document.createElement("div");
    document.body.appendChild(dialogBox);
    const dialogRoot = createRoot(dialogBox);
    try {
      await act(async () => {
        dialogRoot.render(
          <Dialog label="Offener Dialog">
            <button type="button">Im Dialog</button>
          </Dialog>,
        );
      });

      await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "u", bubbles: true })));
      expect(per("notiz-baum")).toBeNull();

      await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "l", bubbles: true })));
      expect(per("notiz-info")).toBeNull();
    } finally {
      await act(async () => dialogRoot.unmount());
      dialogBox.remove();
    }

    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "u", bubbles: true })));
    expect(per("notiz-baum")).not.toBeNull();

    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "l", bubbles: true })));
    expect(per("notiz-info")).not.toBeNull();
  });

  it("clears search on Escape and stops native window keydown listener only while non-empty", async () => {
    api.notizenListe.mockResolvedValue(liste({ notizen: [zeile("N1", "Bloch"), zeile("N2", "Hooke")] }));
    await zeige();
    const feld = per<HTMLInputElement>("notiz-suche")!;
    const windowEsc = vi.fn();
    window.addEventListener("keydown", windowEsc);
    try {
      await act(async () => tippe(feld, "Bloch"));
      for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
        const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...ime });
        await act(async () => void feld.dispatchEvent(esc));
        expect(esc.defaultPrevented).toBe(false);
        expect(feld.value).toBe("Bloch");
      }
      expect(windowEsc).not.toHaveBeenCalled();
      // Other keys of the composition still travel on, but trigger nothing in the field.
      await act(async () => void feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing: true })));
      expect(windowEsc).toHaveBeenCalledTimes(1);

      windowEsc.mockClear();
      await act(async () => {
        feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
      expect(feld.value).toBe("");
      expect(windowEsc).not.toHaveBeenCalled();

      await act(async () => {
        feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
      expect(windowEsc).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("keydown", windowEsc);
    }
  });

  it("ignores U/L shortcuts inside .cm-editor widgets, role=textbox, AltGraph and IME (#3024)", () => {
    const cm = document.createElement("div");
    cm.className = "cm-editor";
    const widget = document.createElement("span");
    cm.appendChild(widget);
    const textbox = document.createElement("div");
    textbox.setAttribute("role", "textbox");
    const ev = (key: string, target: EventTarget | null, init: KeyboardEventInit = {}) => {
      const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
      if (target) Object.defineProperty(e, "target", { value: target });
      return e;
    };
    expect(buchstabe(ev("u", widget))).toBeNull();
    expect(buchstabe(ev("l", textbox))).toBeNull();
    expect(buchstabe(ev("u", null, { isComposing: true }))).toBeNull();
    expect(buchstabe(ev("u", null, { keyCode: 229 }))).toBeNull();
    expect(
      buchstabe({
        key: "u",
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        shiftKey: false,
        repeat: false,
        defaultPrevented: false,
        isComposing: false,
        keyCode: 85,
        target: null,
        getModifierState: (m: string) => m === "AltGraph",
      } as unknown as KeyboardEvent),
    ).toBeNull();
    expect(buchstabe(ev("u", document.body))).toBe("u");
  });
});
