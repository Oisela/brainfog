// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { tafelReiter } from "../buehne/tafelReiter";
import { Einstellungen } from "../ansichten/Einstellungen";
import { lektionFenster, plan } from "../brett/lektion";
import { messen } from "../brett/messen/messen";
import { tutorBrett } from "../brett/seite";
import { setzeAppSprache } from "../einstellungen/appSprache";
import { SEITE_KEY } from "../einstellungen/seiten";
import { Dialog } from "../design/Dialog";
import { notizWechsler } from "../notizen/Schnellwechsler";
import { VaultContext } from "../vault";
import { hoereFeedbackAnfragen } from "../feedback/anfrage";
import { FeedbackSymbol } from "../feedback/FeedbackSymbol";
import { vorlesungAufnahme } from "../vorlesung/aufnahme";
import { ORTE } from "./ansichten";
import { Shell } from "./Shell";

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (befehl: string) => {
    if (befehl === "feedback_liste") return [];
    throw `unbekannter Befehl ${befehl}`;
  }),
}));
vi.mock("../update/UpdateHinweis", () => ({ default: () => null, UpdateKnopf: () => null }));
vi.mock("../update/VersionInfo", () => ({ default: () => <p>Version</p> }));
vi.mock("../update/UpdateBereich", () => ({ default: () => null }));
vi.mock("../feedback/FeedbackOverlay", () => ({ FeedbackOverlay: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("address #einstellungen/<seite>", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    tafelReiter.leere();
    localStorage.clear();
    // A wide window: the rail starts open from 1280 px on (happy-dom is 1024 px wide).
    const echt = window.matchMedia.bind(window);
    vi.spyOn(window, "matchMedia").mockImplementation((q: string) => (q.includes("max-width: 1279px") ? ({ matches: false, media: q } as MediaQueryList) : echt(q)));
    // The last view of an older version was "Eingang", the last settings page "Darstellung".
    localStorage.setItem("lern.ansicht", "eingang");
    localStorage.setItem(SEITE_KEY, "darstellung");
    history.replaceState(null, "", "/");
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    act(() => root.unmount());
    ziel.remove();
    history.replaceState(null, "", "/");
  });

  async function warte() {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  async function zeige() {
    await act(async () => {
      root.render(
        <VaultContext.Provider
          value={{ vault: { root: "C:/vault", id: "v", schema: 1, device: "pc", devices: [], stats: {} }, wechsle: () => {}, fehler: null }}
        >
          <Shell inhalt={(a) => (a === "einstellungen" ? <Einstellungen /> : <p data-testid="andere">{a}</p>)} />
        </VaultContext.Provider>,
      );
    });
    await warte();
  }

  /** Like a link: the browser sets the hash and fires `hashchange`. */
  async function setzeHash(hash: string) {
    await act(async () => {
      const alt = location.href;
      history.replaceState(null, "", "/" + hash);
      window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL: alt, newURL: location.href }));
    });
    await warte();
  }

  const ansicht = () => ziel.querySelector(".shell")?.getAttribute("data-ansicht");
  const seite = () => ziel.querySelector('[role="tabpanel"]')?.getAttribute("data-seite");

  it("starts on the settings page named in the address, not on the last view", async () => {
    history.replaceState(null, "", "/#einstellungen/ueber");
    await zeige();
    expect(ansicht()).toBe("einstellungen");
    expect(seite()).toBe("ueber");
    expect(location.hash).toBe("#einstellungen/ueber");
  });

  it("leads legacy Bau addresses and #bau/<seite> cleanly into Einstellungen", async () => {
    history.replaceState(null, "", "/#einstellungen/feedback");
    await zeige();
    expect(ansicht()).toBe("einstellungen");
    await klick("Tutor");
    await setzeHash("#bau/ideen");
    expect(ansicht()).toBe("einstellungen");
    await klick("Tutor");
    await setzeHash("#einstellungen/einblick");
    expect(ansicht()).toBe("einstellungen");
  });

  it("without a page in the address opens at Home, whatever was open last", async () => {
    await zeige();
    expect(ansicht()).toBe("heute");
    expect(ziel.querySelector('[data-testid="andere"]')?.textContent).toBe("heute");
    expect(ziel.querySelector('header button[aria-label="Home"]')?.getAttribute("aria-current")).toBe("page");
  });

  it("opens the settings on that page when the hash is set from another view", async () => {
    await zeige();
    expect(ansicht()).toBe("heute");
    await setzeHash("#einstellungen/ueber");
    expect(ansicht()).toBe("einstellungen");
    expect(seite()).toBe("ueber");
    expect(localStorage.getItem(SEITE_KEY)).toBe("ueber");
  });

  it("switches the page when the hash changes inside the settings", async () => {
    history.replaceState(null, "", "/#einstellungen/ueber");
    await zeige();
    await setzeHash("#einstellungen/darstellung");
    expect(ansicht()).toBe("einstellungen");
    expect(seite()).toBe("darstellung");
    expect(location.hash).toBe("#einstellungen/darstellung");
  });

  const klick = (name: string) => act(async () => ziel.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!.click());
  const taste = (key: string) =>
    act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey: true, cancelable: true }));
    });
  const ort = () => ziel.querySelector('header [aria-current="page"]')?.getAttribute("aria-label");

  it("switches between the places with a click, and marks the current one", async () => {
    await zeige();
    await act(async () => tafelReiter.nimm({ art: "tafel", tafel: "A", titel: "Gitter" })); // the tab Tafel exists only with a tafel (3. 12.)
    for (const [name, id] of [
      ["Tutor", "tutor"],
      ["Gehirn", "gehirn"],
      ["Cortex", "faecher"],
      ["Dateien", "dateien"],
      ["Große Tafel (ganze Arbeitsfläche)", "tafel"],
      ["Einstellungen", "einstellungen"],
      ["Home", "heute"],
    ]) {
      await klick(name);
      expect(ansicht()).toBe(id);
      expect(ort()).toBe(name);
    }
  });

  it("has Hans' bar beside every place to learn (including Tafel), after the main area, and none in the workshop (AT1669)", async () => {
    await zeige();
    await act(async () => tafelReiter.nimm({ art: "tafel", tafel: "A", titel: "Gitter" })); // the tab Tafel exists only with a tafel (3. 12.)
    for (const [name, da] of [
      ["Home", true],
      ["Tutor", true],
      ["Gehirn", true],
      ["Cortex", true],
      ["Dateien", true],
      ["Große Tafel (ganze Arbeitsfläche)", true],
      ["Einstellungen", false],
    ] as const) {
      await klick(name);
      const leiste = ziel.querySelector('[data-testid="hans-leiste"]');
      expect(!!leiste, name).toBe(da);
      if (leiste) expect(ziel.querySelector("main + .hans-unten"), name).not.toBeNull();
    }
  });

  it("keeps HansLeiste in Tutor mode beside a stage tafel on Tutor, and mounts it in tafel mode over Einstellungen (AT1669)", async () => {
    vi.mocked(invoke).mockImplementation(async (befehl: string) => {
      if (befehl === "feedback_liste") return [];
      if (befehl === "tutor_frei_stand") return { bereit: true, grund: null, budget: null, verlauf: [], laeuft: false };
      throw `unbekannter Befehl ${befehl}`;
    });
    try {
      await zeige();
      await act(async () => tafelReiter.nimm({ art: "tafel", tafel: "A", titel: "Gitter" }));
      await klick("Große Tafel (ganze Arbeitsfläche)");
      await warte();
      expect(ort()).toBe("Große Tafel (ganze Arbeitsfläche)");
      expect(ziel.querySelector('[data-testid="hans-leiste"]')).not.toBeNull();
      expect(ziel.querySelector<HTMLTextAreaElement>('[data-testid="frei-feld"]')?.placeholder).toBe(
        "Frag etwas zur Tafel, oder / für Befehle",
      );
      expect(ziel.querySelector(".reiter-links.reiter-zu")).toBeNull();

      // On Tutor, opening a stage tafel switches the header to Tafel while keeping HansLeiste in Tutor mode.
      await klick("Tutor");
      await warte();
      expect(ziel.querySelector<HTMLTextAreaElement>('[data-testid="frei-feld"]')?.placeholder).toBe("oder schreib hier …");
      await act(async () => tafelReiter.setzeOffen(true));
      await warte();
      expect(ort()).toBe("Große Tafel (ganze Arbeitsfläche)");
      expect(ziel.querySelector(".shell")?.getAttribute("data-ort")).toBe("tafel");
      expect(ziel.querySelector<HTMLTextAreaElement>('[data-testid="frei-feld"]')?.placeholder).toBe("oder schreib hier …");
      expect(ziel.querySelector(".hans-zahnrad-knopf")).not.toBeNull();
      await act(async () => tafelReiter.setzeOffen(false));

      // Over a workshop view, a stage tafel switches the header to Tafel and mounts HansLeiste in tafel mode.
      await klick("Einstellungen");
      await warte();
      expect(ziel.querySelector('[data-testid="hans-leiste"]')).toBeNull();
      await act(async () => tafelReiter.setzeOffen(true));
      await warte();
      expect(ort()).toBe("Große Tafel (ganze Arbeitsfläche)");
      expect(ziel.querySelector(".shell")?.getAttribute("data-ort")).toBe("tafel");
      expect(ziel.querySelector('[data-testid="hans-leiste"]')).not.toBeNull();
      expect(ziel.querySelector<HTMLTextAreaElement>('[data-testid="frei-feld"]')?.placeholder).toBe(
        "Frag etwas zur Tafel, oder / für Befehle",
      );

      await act(async () => tafelReiter.setzeOffen(false));
      expect(ort()).toBe("Einstellungen");
      expect(ziel.querySelector('[data-testid="hans-leiste"]')).toBeNull();
    } finally {
      vi.mocked(invoke).mockImplementation(async (befehl: string) => {
        if (befehl === "feedback_liste") return [];
        throw `unbekannter Befehl ${befehl}`;
      });
    }
  });

  it("switches the places with Ctrl+1..5 and Ctrl+comma", async () => {
    await zeige();
    for (const [key, id, name] of [
      ["2", "tutor", "Tutor"],
      ["3", "gehirn", "Gehirn"],
      ["4", "faecher", "Cortex"],
      ["5", "dateien", "Dateien"],
      [",", "einstellungen", "Einstellungen"],
      ["1", "heute", "Home"],
    ]) {
      await taste(key);
      expect(ansicht()).toBe(id);
      expect(ort()).toBe(name);
    }
  });

  it("reaches Wiederholen by its sign at the top, and keeps Eingang, Lernen, Ablage, Notizen and Schreiben out of the menu (NO1)", async () => {
    await zeige();
    await klick("Karten wiederholen");
    expect(ansicht()).toBe("wiederholen");
    expect(ziel.querySelector(".hans-unten")).not.toBeNull();
    for (const name of ["Eingang", "Lernen", "Ablage", "Notizen", "Schreiben"]) {
      expect(ziel.querySelector(`button[aria-label="${name}"]`), name).toBeNull();
    }
    expect(ziel.querySelector("header.kopfzeile")).not.toBeNull();
  });

  // Karte 3088: only the top-right feedback button in the header exists, never a bottom button.
  it("shows only the top-right header feedback button on every place and never a bottom feedback button (3088)", async () => {
    const stil = document.createElement("style");
    // From the app folder: under happy-dom `?raw` gives CSS empty and import.meta.url is no file URL.
    stil.textContent = readFileSync("src/feedback/feedback.css", "utf8") + readFileSync("src/layout/reiter-links.css", "utf8");
    document.head.appendChild(stil);
    const symbolBox = document.createElement("div");
    document.body.appendChild(symbolBox);
    const symbolRoot = createRoot(symbolBox);
    const weg = hoereFeedbackAnfragen(() => {});
    const sichtbar = () =>
      [...document.querySelectorAll<HTMLElement>('button[aria-label="Feedback"]')].filter((b) => {
        // happy-dom caches computed style on the element until an attribute on it mutates.
        b.setAttribute("data-css-check", String(Math.random()));
        return getComputedStyle(b).display !== "none";
      });
    await zeige();
    await act(async () => tafelReiter.nimm({ art: "tafel", tafel: "A", titel: "Gitter" })); // the tab Tafel exists only with a tafel (3. 12.)
    await act(async () => symbolRoot.render(<FeedbackSymbol />));

    const offenStandard = (id: string) => id === "tutor" || id === "tafel";
    const reihenfolge = [...ORTE.filter((o) => offenStandard(o.id)), ...ORTE.filter((o) => !offenStandard(o.id))];
    for (const o of reihenfolge) {
      await klick(o.id === "tafel" ? "Große Tafel (ganze Arbeitsfläche)" : o.titel);
      expect(sichtbar(), o.titel).toHaveLength(1);
      expect(sichtbar()[0].closest(".kopfzeile"), o.titel).not.toBeNull();
      expect(document.querySelector(".feedback-symbol"), o.titel).toBeNull();
      expect(document.querySelector('.reiter-links button[data-aktion="feedback"]'), o.titel).toBeNull();
    }
    const modal = document.createElement("div");
    modal.className = "dialog-schleier";
    document.body.appendChild(modal);
    expect(sichtbar()).toHaveLength(1);
    expect(sichtbar()[0].closest(".kopfzeile")).not.toBeNull();
    modal.remove();

    await klick("Fokus-Modus");
    expect(sichtbar()).toHaveLength(0);

    act(() => symbolRoot.unmount());
    symbolBox.remove();
    stil.remove();
    weg();
  });

  it("hides the header in focus mode and gives it back with Esc", async () => {
    await zeige();
    await klick("Fokus-Modus");
    expect(ziel.querySelector("header.kopfzeile")).toBeNull();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    });
    expect(ziel.querySelector("header.kopfzeile")).not.toBeNull();
  });

  it("opens the quick switcher of the notes with Ctrl+O from any view", async () => {
    await zeige();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "o", ctrlKey: true, cancelable: true }));
    });
    await warte();
    expect(ziel.querySelector('[data-testid="wechsler"]')).not.toBeNull();
    expect(ansicht()).toBe("heute");
    await act(async () => notizWechsler.schliesse());
  });

  it("ignores a hash that names no settings page", async () => {
    await zeige();
    await setzeHash("#einstellungen/gibtsnicht");
    expect(ansicht()).toBe("heute");
  });

  it("switches to Tutor and opens the lesson window when a chat line arrives on another view (0.7, A9)", async () => {
    let wb: (() => void)[] = [];
    vi.mocked(listen).mockImplementation(async (name, bei) => {
      const f = () => (bei as (e: unknown) => void)({ payload: null });
      if (name === "wb") wb.push(f);
      return () => void (wb = wb.filter((g) => g !== f));
    });
    let zeile: unknown = null;
    vi.mocked(invoke).mockImplementation(async (befehl: string) => {
      if (befehl === "feedback_liste") return [];
      if (befehl === "tutor_lektion_im_chat") return zeile;
      throw `unbekannter Befehl ${befehl}`;
    });
    lektionFenster.schliesse();
    await zeige();
    await klick("Dateien");
    expect(ansicht()).toBe("dateien");

    zeile = { dateien: ["D1"], was: "Gaußsches Gesetz", seite: "start", cortex: "T3", t: "SHELL-T1" };
    await act(async () => wb.forEach((f) => f()));
    await warte();
    expect(ansicht()).toBe("tutor");
    expect(lektionFenster.zustand()).toEqual({ cortex: "T3", dateien: ["D1"], was: "Gaußsches Gesetz", seite: "start" });
    lektionFenster.schliesse();
    vi.mocked(listen).mockImplementation(async () => () => {});
  });

  it("stays in Dateien when opening a lesson or exercise window until Go is clicked (VR1821)", async () => {
    lektionFenster.leere();
    try {
      await zeige();
      await klick("Dateien");
      expect(ansicht()).toBe("dateien");

      await act(async () => void lektionFenster.oeffne({ datei: "D1", cortex: "T3" }));
      expect(ansicht()).toBe("dateien");
      await act(async () => lektionFenster.schliesse());

      await act(async () => void lektionFenster.oeffne({ datei: "D1", cortex: "T3", uebung: true }));
      expect(ansicht()).toBe("dateien");
      await act(async () => lektionFenster.schliesse());
    } finally {
      lektionFenster.leere();
    }
  });

  it("places button.fokus-ende after <Buehne> in DOM order and above PDF/toolbar layers (#1740)", async () => {
    await zeige();
    for (const zielOrt of ["Tutor", "Dateien"] as const) {
      await klick(zielOrt);
      await klick("Fokus-Modus");
      const main = ziel.querySelector("main.hauptbereich")!;
      const buehne = main.querySelector(".buehne-rahmen")!;
      const knopf = main.querySelector("button.fokus-ende")!;
      expect(knopf).not.toBeNull();
      expect(Boolean(buehne.compareDocumentPosition(knopf) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
      await act(async () => ziel.querySelector<HTMLButtonElement>("button.fokus-ende")!.click());
      expect(ziel.querySelector("header.kopfzeile")).not.toBeNull();
    }
    const layoutCss = readFileSync("src/layout/layout.css", "utf8");
    expect(layoutCss).toMatch(/\.fokus-ende\s*\{[^}]*z-index:\s*var\(--z-schwebend\);[^}]*background:\s*var\(--sheet\);/);
    const probeCss = readFileSync("src/ansichten/probepruefung.css", "utf8");
    expect(probeCss).toMatch(/\.pdf-flaeche\s*\{[^}]*z-index:\s*var\(--z-grund\);/);
  });

  it("blocks Ctrl+1..5 while modal Schnellwechsler is open, still allows Ctrl+Shift+M for Feedback (#1807), and ignores hidden dialogs (#1765)", async () => {
    await zeige();
    expect(ansicht()).toBe("heute");

    // Open modal Schnellwechsler with Ctrl+O.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "o", ctrlKey: true, cancelable: true }));
    });
    await warte();
    expect(ziel.querySelector('[data-testid="wechsler"]')).not.toBeNull();

    // Ctrl+2..5 must not change view behind the modal dialog.
    for (const key of ["2", "3", "4", "5"]) {
      const ev = new KeyboardEvent("keydown", { key, ctrlKey: true, cancelable: true });
      await act(async () => {
        window.dispatchEvent(ev);
      });
      expect(ansicht()).toBe("heute");
    }

    // Ctrl+Shift+M must still open Feedback above any modal dialog (#1807).
    const feedbackTaste = new KeyboardEvent("keydown", { key: "m", ctrlKey: true, shiftKey: true, cancelable: true });
    await act(async () => {
      window.dispatchEvent(feedbackTaste);
    });
    expect(feedbackTaste.defaultPrevented).toBe(true);
    // Close Schnellwechsler, then close mocked feedback state before checking view switching below.
    await act(async () => notizWechsler.schliesse());
    await warte();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    });
    const verstecktBox = document.createElement("div");
    document.body.appendChild(verstecktBox);
    const verstecktRoot = createRoot(verstecktBox);
    try {
      await act(async () => {
        verstecktRoot.render(
          <Dialog label="Minimierte Lektion" versteckt>
            <button type="button">Pause</button>
          </Dialog>,
        );
      });
      await taste("2");
      expect(ansicht()).toBe("tutor");
    } finally {
      await act(async () => verstecktRoot.unmount());
      verstecktBox.remove();
    }
  });

  it("opens Feedback on Ctrl+Shift+M in capture phase even when a context menu is open and swallows bubble keydown (#2402)", async () => {
    await zeige();
    const menue = document.createElement("div");
    menue.setAttribute("role", "menu");
    const item = document.createElement("button");
    item.setAttribute("role", "menuitem");
    menue.appendChild(item);
    document.body.appendChild(menue);

    let menueGeschlossen = false;
    const zu = () => {
      menueGeschlossen = true;
      menue.remove();
    };
    const schlucke = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener("pointerdown", zu);
    item.addEventListener("keydown", schlucke);
    try {
      const ev = new KeyboardEvent("keydown", { key: "M", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true });
      await act(async () => {
        item.dispatchEvent(ev);
      });
      expect(ev.defaultPrevented).toBe(true);
      expect(menueGeschlossen).toBe(true);
      expect(document.querySelector('[role="menu"]')).toBeNull();
    } finally {
      document.removeEventListener("pointerdown", zu);
      item.removeEventListener("keydown", schlucke);
      menue.remove();
    }
  });

  it("VF-11: focus mode keeps MessenFenster and AufnahmeFenster mounted with their local state", async () => {
    const stand = { id: "A", titel: "VO 03 · 07.12.", sekunden: 42, audio_ms: 42000, pausiert: false, abgebrochen: false };
    const vlZustand = vi
      .spyOn(vorlesungAufnahme, "zustand")
      .mockReturnValue({ stand, angefangene: [], meldung: null, marker: [], fenster: true });
    const vlPruefe = vi.spyOn(vorlesungAufnahme, "pruefe").mockResolvedValue();
    const key = "vf11-messen";
    try {
      await zeige();
      await act(async () => {
        messen.frage(key, "01VF11", {
          thema: { id: "vorwissen", titel: "Optik" },
          luecken: true,
          fragen: [{ id: "q1", knoten: [], frage: "Kurz erklären", optionen: [], richtig: [], eingabe: true, antwort: "Licht" }],
        });
        messen.zeige(key);
      });

      const messenFeld = document.body.querySelector<HTMLInputElement>('.messen-fenster input[aria-label="Deine Antwort"]')!;
      expect(messenFeld).not.toBeNull();
      const vlFeld = document.body.querySelector<HTMLInputElement>('.vl-aufnahme input[aria-label="Notiz, Todo oder Idee"]')!;
      expect(vlFeld).not.toBeNull();

      // Enter local draft state in both dialogs before entering focus mode.
      const setzeWert = (input: HTMLInputElement, wert: string) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, wert);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      };
      await act(async () => {
        setzeWert(messenFeld, "Wellenlänge");
        setzeWert(vlFeld, "Herleitung nachlesen");
      });
      expect(messenFeld.value).toBe("Wellenlänge");
      expect(vlFeld.value).toBe("Herleitung nachlesen");

      await klick("Fokus-Modus");
      expect(ziel.querySelector("header.kopfzeile")).toBeNull();
      expect(document.body.querySelector<HTMLInputElement>('.messen-fenster input[aria-label="Deine Antwort"]')?.value).toBe("Wellenlänge");
      expect(document.body.querySelector<HTMLInputElement>('.vl-aufnahme input[aria-label="Notiz, Todo oder Idee"]')?.value).toBe("Herleitung nachlesen");

      await act(async () => ziel.querySelector<HTMLButtonElement>("button.fokus-ende")!.click());
      expect(ziel.querySelector("header.kopfzeile")).not.toBeNull();
      expect(document.body.querySelector<HTMLInputElement>('.messen-fenster input[aria-label="Deine Antwort"]')?.value).toBe("Wellenlänge");
      expect(document.body.querySelector<HTMLInputElement>('.vl-aufnahme input[aria-label="Notiz, Todo oder Idee"]')?.value).toBe("Herleitung nachlesen");
    } finally {
      act(() => messen.weg(key));
      vlZustand.mockRestore();
      vlPruefe.mockRestore();
    }
  });

  it("VF-11: focus mode preserves OffenesBrett gemerkt across header unmount and remount", async () => {
    const aktiv = {
      plan: "P1",
      ablauf: "uebung",
      fertig: false,
      selbst: true,
      schritte: [
        { titel: "A1", stand: "aktuell", teile: [] },
        { titel: "A2", stand: "kommend", teile: [] },
      ],
    };
    const planStand = vi.spyOn(plan, "stand").mockImplementation((brett) => (brett === "B1" ? (aktiv as never) : null));
    try {
      tutorBrett.setze({ art: "brett", brett: "B1", titel: "Blatt 5" });
      await zeige();
      expect(ziel.querySelector(".kopf-offen")?.textContent).toBe("Übung 1 von 2");

      // Leave the whiteboard so OffenesBrett relies on its remembered board.
      await act(async () => tutorBrett.setze(null));
      expect(ziel.querySelector(".kopf-offen")?.textContent).toBe("Übung 1 von 2");

      // Enter and exit focus mode: header unmounts and remounts, but the chip comes back.
      await klick("Fokus-Modus");
      expect(ziel.querySelector("header.kopfzeile")).toBeNull();
      await act(async () => ziel.querySelector<HTMLButtonElement>("button.fokus-ende")!.click());
      expect(ziel.querySelector(".kopf-offen")?.textContent).toBe("Übung 1 von 2");
    } finally {
      planStand.mockRestore();
      act(() => tutorBrett.setze(null));
    }
  });

  it("VF-09: routes lernpfad with uebung: true via oeffneUebungEinstieg and forwards fachOffen.blatt to HansLeiste", async () => {
    const { useNavigation } = await import("./navigation");
    const { useEffect } = await import("react");
    const einstieg = await import("../tutor/einstieg");
    const { freiSteuerung } = await import("../tutor/frei/steuerung");
    const uebungSpy = vi.spyOn(einstieg, "oeffneUebungEinstieg").mockResolvedValue();
    const lektionSpy = vi.spyOn(einstieg, "oeffneLektionEinstieg").mockResolvedValue();
    const frageSpy = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
    const vorher = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation(async (befehl: string, args?: unknown) => {
      if (befehl === "feedback_liste") return [];
      if (befehl === "tutor_frei_stand") return { bereit: true, grund: null, budget: null, verlauf: [], laeuft: false };
      return vorher(befehl, args as never);
    });
    function ProbeAnsicht() {
      const nav = useNavigation();
      useEffect(() => {
        nav.meldeFachOffen?.({ fach: "F-T3", reiter: ["themen", "aufgaben"], aktuell: "aufgaben", blatt: "B-42" });
        return () => nav.meldeFachOffen?.(null);
      }, [nav]);
      return (
        <div>
          <button
            type="button"
            data-testid="vf09-uebung"
            onClick={() => nav.lernpfad({ thema: "T1", titel: "Aufgabe 1", lektion: "L1", uebung: true })}
          />
          <button
            type="button"
            data-testid="vf09-lektion"
            onClick={() => nav.lernpfad({ thema: "T1", titel: "Theorie 1", lektion: "L2" })}
          />
          <button
            type="button"
            data-testid="vf09-fach-ziel"
            onClick={() => nav.oeffneFach({ fach: "F-T3", reiter: "aufgaben", blatt: "B-42" })}
          />
          <button
            type="button"
            data-testid="vf09-blatt-zu"
            onClick={() => nav.meldeFachOffen?.({ fach: "F-T3", reiter: ["themen", "aufgaben"], aktuell: "aufgaben", blatt: null })}
          />
        </div>
      );
    }
    try {
      await act(async () => {
        root.render(
          <VaultContext.Provider
            value={{ vault: { root: "C:/vault", id: "v", schema: 1, device: "pc", devices: [], stats: {} }, wechsle: () => {}, fehler: null }}
          >
            <Shell inhalt={() => <ProbeAnsicht />} />
          </VaultContext.Provider>,
        );
      });
      await warte();

      await act(async () => ziel.querySelector<HTMLButtonElement>('[data-testid="vf09-uebung"]')!.click());
      expect(uebungSpy).toHaveBeenCalledWith(expect.objectContaining({ titel: "Aufgabe 1" }));
      expect(lektionSpy).not.toHaveBeenCalled();

      await act(async () => ziel.querySelector<HTMLButtonElement>('[data-testid="vf09-lektion"]')!.click());
      expect(lektionSpy).toHaveBeenCalledWith(expect.objectContaining({ titel: "Theorie 1", thema: "T1", lektion: "L2" }));

      // Send a message through HansLeiste and confirm fachOffen.blatt reaches freiSteuerung.frage context.
      const sende = async (text: string) => {
        const feld = ziel.querySelector<HTMLTextAreaElement>('[data-testid="frei-feld"]')!;
        expect(feld).not.toBeNull();
        await act(async () => {
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(feld, text);
          feld.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => {
          feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        });
        await warte();
      };
      await sende("Hilf mir bei 1a");
      expect(frageSpy).toHaveBeenLastCalledWith("Hilf mir bei 1a", expect.objectContaining({ fach: "F-T3", blatt: "B-42" }));

      // Opening via fachZiel and then closing the sheet in Faecher (blatt: null) must not fall back to stale fachZiel.blatt.
      await act(async () => ziel.querySelector<HTMLButtonElement>('[data-testid="vf09-fach-ziel"]')!.click());
      await act(async () => ziel.querySelector<HTMLButtonElement>('[data-testid="vf09-blatt-zu"]')!.click());
      await warte();
      await sende("Ohne Blatt weiter");
      expect(frageSpy).toHaveBeenLastCalledWith("Ohne Blatt weiter", expect.objectContaining({ fach: "F-T3", blatt: null }));
    } finally {
      uebungSpy.mockRestore();
      lektionSpy.mockRestore();
      frageSpy.mockRestore();
      vi.mocked(invoke).mockImplementation(vorher);
    }
  });

  it("does not trigger faecher_uebersicht or whiteboards_liste across collapsed view switches (BF-P20)", async () => {
    vi.mocked(invoke).mockClear();
    await zeige();
    for (const zielOrt of ["Einstellungen", "Gehirn", "Dateien"]) {
      await klick(zielOrt);
      await warte();
    }
    const befehle = vi.mocked(invoke).mock.calls.map(([befehl]) => befehl);
    expect(befehle).not.toContain("faecher_uebersicht");
    expect(befehle).not.toContain("whiteboards_liste");
  });

  it("localizes main aria-label and focus-exit tooltip in EN mode", async () => {
    setzeAppSprache("en");
    try {
      await zeige();
      expect(ziel.querySelector("main")?.getAttribute("aria-label")).toBe("Home");
      await setzeHash("#einstellungen/darstellung");
      expect(ziel.querySelector("main")?.getAttribute("aria-label")).toBe("Settings");
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "F", ctrlKey: true, shiftKey: true, bubbles: true }));
      });
      expect(ziel.querySelector<HTMLButtonElement>(".fokus-ende")?.title).toBe("Exit focus mode (Esc)");
    } finally {
      act(() => setzeAppSprache("de"));
    }
  });

  it("opens and toggles the global command palette with Ctrl+K and switches views via Enter", async () => {
    await zeige();
    expect(document.body.querySelector('[data-testid="befehlspalette"]')).toBeNull();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true, cancelable: true }));
    });
    expect(document.body.querySelector('[data-testid="befehlspalette"]')).not.toBeNull();

    // Pressing Ctrl+K again toggles the palette closed.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true, cancelable: true }));
    });
    expect(document.body.querySelector('[data-testid="befehlspalette"]')).toBeNull();

    // Reopen, move to second entry ("Tutor") and press Enter to switch view.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true, cancelable: true }));
    });
    const feld = document.body.querySelector<HTMLInputElement>('[data-testid="befehlspalette-feld"]')!;
    await act(async () => {
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    });
    await act(async () => {
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(document.body.querySelector('[data-testid="befehlspalette"]')).toBeNull();
    expect(ziel.querySelector(".shell")?.getAttribute("data-ansicht")).toBe("tutor");
  });
});
