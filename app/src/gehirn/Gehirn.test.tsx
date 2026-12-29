// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChronikEintrag } from "../../../typen/ChronikEintrag";
import type { GehirnAnsicht } from "../../../typen/GehirnAnsicht";
import type { GehirnVerweis } from "../../../typen/GehirnVerweis";
import { gehirnAnsicht, gehirnChronik, gehirnQuelleOeffnen, gehirnSchrittOeffnen, tutorBrainUebersicht, type TutorBrainUebersicht } from "../api";
import { ansichtCache } from "../layout/ansichtCache";
import { NavigationKontext, NotizNavigationKontext, type Navigation } from "../layout/navigation";
import { VaultContext } from "../vault";
import { abschlussBus } from "./abschlussBus";
import { Chronik } from "./Chronik";
import { Gehirn } from "./Gehirn";
import { orteVon } from "./sternbild-lage";
import { ansicht, FACH1, FACH2, knoten } from "./testdaten";

const daten = vi.hoisted(() => ({
  aktuell: null as unknown,
  brain: null as TutorBrainUebersicht | null,
  chronik: [] as ChronikEintrag[],
}));

vi.mock("../eingang/api", () => ({ tauriEingangApi: { stand: vi.fn(async () => ({ vorschlaege: [] })) } }));
vi.mock("../tutor/frei/steuerung", async (original) => {
  const echt = await original<typeof import("../tutor/frei/steuerung")>();
  return { ...echt, freiSteuerung: { ...echt.freiSteuerung, lade: async () => {} } };
});
vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  gehirnAnsicht: vi.fn(async () => daten.aktuell),
  gehirnChronik: vi.fn(async () => daten.chronik),
  tutorBrainUebersicht: vi.fn(async () => daten.brain),
  gehirnSchrittOeffnen: vi.fn(async () => true),
  gehirnQuelleOeffnen: vi.fn(async () => {}),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SCHRITT: GehirnVerweis = {
  art: "schritt",
  lektion: "L1",
  lektion_titel: "Gitter lernen",
  thema: "T11",
  schritt: "s-basis",
  schritt_titel: "Die Basis",
};

/** a (foundation) <- b <- c, and the separate d. */
function graph(): GehirnAnsicht {
  return ansicht([
    knoten("a", {
      titel: "Gitter",
      beherrschung: "allein",
      haengt_an: ["b", "c"],
      verweise: [{ art: "lektion", lektion: "L2", lektion_titel: "Gitter im Überblick", thema: null }],
    }),
    knoten("b", {
      titel: "Basis",
      aussage: "Die Basis sitzt auf jedem Gitterpunkt.",
      tiefe: 1,
      beherrschung: "gesehen",
      folgt_aus: [["a"]],
      voraussetzungen: [{ knoten: "a", ebene: 1, begruendung: 0, schon_genannt: false }],
      haengt_an: ["c"],
      verwechselbar: ["d"],
      verweise: [SCHRITT, { art: "seite", quelle: "Q1", titel: "Skript", seite: 12, datei: true }],
    }),
    knoten("c", {
      titel: "Struktur",
      tiefe: 2,
      folgt_aus: [["b"]],
      voraussetzungen: [
        { knoten: "b", ebene: 1, begruendung: 0, schon_genannt: false },
        { knoten: "a", ebene: 2, begruendung: 0, schon_genannt: false },
      ],
      verweise: [
        { art: "seite", quelle: "Q2", titel: "Buch", seite: 3, datei: false },
        { art: "herkunft", text: "sitzung:S1" },
      ],
    }),
    knoten("d", { titel: "Verwechslung", fach: "F2", thema: null }),
  ], [FACH1, FACH2]);
}

describe("Gehirn", () => {
  let ziel: HTMLDivElement;
  let root: Root;
  let nav: Navigation;
  const oeffneNotiz = vi.fn();

  beforeEach(() => {
    ansichtCache.leere();
    abschlussBus.leere();
    localStorage.removeItem("lern.gehirn.fach");
    localStorage.clear();
    // Most of this is about the view around the drawing; 3D tests below clear the tab choice.
    localStorage.setItem("lern.gehirn.reiter", "liste");
    vi.mocked(gehirnAnsicht).mockClear();
    vi.mocked(tutorBrainUebersicht).mockClear();
    vi.mocked(gehirnChronik).mockClear();
    vi.mocked(gehirnSchrittOeffnen).mockClear();
    vi.mocked(gehirnSchrittOeffnen).mockResolvedValue(true);
    vi.mocked(gehirnQuelleOeffnen).mockClear();
    vi.mocked(gehirnQuelleOeffnen).mockResolvedValue();
    daten.aktuell = graph();
    daten.brain = null;
    daten.chronik = [];
    nav = {
      lernpfad: vi.fn(),
      lernZiel: null,
      alleLektionen: () => {},
      oeffneFach: () => {},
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
  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
    abschlussBus.leere();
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
          <NavigationKontext.Provider value={nav}>
            <NotizNavigationKontext.Provider value={{ oeffneNotiz, notizZiel: null }}>
              <Gehirn />
            </NotizNavigationKontext.Provider>
          </NavigationKontext.Provider>
        </VaultContext.Provider>,
      );
    });
    await warte();
  }

  it("renders real vault data and resolves knotenZiel in production mode without the CortexWerkstatt prototype", async () => {
    vi.stubEnv("MODE", "production");
    try {
      daten.aktuell = ansicht([knoten("K1", { titel: "Bragg-Bedingung" })]);
      nav = { ...nav, knotenZiel: "K1" };
      await zeige();
      expect(details()?.textContent).toContain("Bragg-Bedingung");
      expect(qs('[data-testid="cortex-werkstatt"]')).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("selects the node a link in a note names, whatever the filters said", async () => {
    localStorage.setItem("lern.gehirn.fach", "F2");
    daten.aktuell = {
      ...graph(),
      knoten: [...graph().knoten, knoten("N1", { titel: "Aus der Notiz", fach: "F1" })],
    };
    nav = { ...nav, knotenZiel: "n1" };
    await zeige();
    expect(details()?.textContent).toContain("Aus der Notiz");
  });

  it("shows an exercise from a link in the list, the cloud has none", async () => {
    localStorage.setItem("lern.gehirn.reiter", "wolke");
    daten.aktuell = { ...graph(), knoten: [...graph().knoten, knoten("A1", { titel: "Übung", art: "aufgabe", wissen: false })] };
    nav = { ...nav, knotenZiel: "A1" };
    await zeige();
    expect(details()?.textContent).toContain("Übung");
    expect(ziel.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Liste");
  });

  it("names the notes of a node and opens them", async () => {
    daten.aktuell = {
      ...graph(),
      knoten: [knoten("N1", { titel: "Mit Notiz", notizen: [{ id: "NZ", titel: "Meine Notiz" }] })],
    };
    nav = { ...nav, knotenZiel: "N1" };
    await zeige();
    const block = qs<HTMLElement>('[data-testid="gd-notizen"]')!;
    expect(block.textContent).toContain("Meine Notiz");
    await klicke(block.querySelector("button")!);
    expect(oeffneNotiz).toHaveBeenCalledWith("NZ");
  });

  it("consumes knotenZiel once so a background refresh does not jump back or reopen closed details", async () => {
    ansichtCache.speichere("gehirn:v:C:/vault", graph());
    let fertig!: (a: GehirnAnsicht) => void;
    vi.mocked(gehirnAnsicht).mockImplementationOnce(() => new Promise<GehirnAnsicht>((ok) => { fertig = ok; }));

    nav = { ...nav, knotenZiel: "a" };
    await zeige();
    expect(details()?.textContent).toContain("Gitter");

    // User closes the details panel before the background refresh finishes.
    await taste("Escape", {}, details()!);
    expect(details()).toBeNull();

    // Background refresh delivers updated data while knotenZiel is still "a".
    const aktualisiert = { ...graph(), knoten: [...graph().knoten, knoten("e", { titel: "Phonon" })] };
    await act(async () => {
      fertig(aktualisiert);
    });
    await warte();
    expect(knotenIds()).toContain("e");
    expect(details()).toBeNull();

    // Changing knotenZiel to a different node navigates again.
    nav = { ...nav, knotenZiel: "b" };
    await zeige();
    expect(details()?.textContent).toContain("Basis");

    // Resetting knotenZiel to null allows navigating to the same node again later.
    await taste("Escape", {}, details()!);
    expect(details()).toBeNull();
    nav = { ...nav, knotenZiel: null };
    await zeige();
    nav = { ...nav, knotenZiel: "b" };
    await zeige();
    expect(details()?.textContent).toContain("Basis");
  });

  it("resolves knotenZiel once fresh data arrives when the cached graph does not contain it yet", async () => {
    ansichtCache.speichere("gehirn:v:C:/vault", graph());
    let fertig!: (a: GehirnAnsicht) => void;
    vi.mocked(gehirnAnsicht).mockImplementationOnce(() => new Promise<GehirnAnsicht>((ok) => { fertig = ok; }));

    nav = { ...nav, knotenZiel: "e" };
    await zeige();
    expect(details()).toBeNull();

    const aktualisiert = { ...graph(), knoten: [...graph().knoten, knoten("e", { titel: "Phonon" })] };
    await act(async () => {
      fertig(aktualisiert);
    });
    await warte();
    expect(details()?.textContent).toContain("Phonon");
  });

  const qs = <T extends Element>(s: string) => ziel.querySelector<T>(s);
  const knotenIds = () => [...ziel.querySelectorAll("[data-knoten]")].map((k) => k.getAttribute("data-knoten"));
  const details = () => qs<HTMLElement>('[data-testid="gehirn-details"]');
  const flaeche = () => qs<HTMLElement>('[data-testid="gehirn-flaeche"]')!;
  const kamera = () => {
    const t = qs('[data-testid="gehirn-kamera"]')!.getAttribute("transform")!;
    const [dx, dy, k] = t.match(/-?[\d.]+/g)!.map(Number);
    return { dx, dy, k };
  };

  async function klicke(el: Element) {
    await act(async () => {
      el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await warte();
  }

  const klickeKnoten = (id: string) => klicke(qs(`[data-knoten="${id}"]`)!);

  function knopf(text: string, wo: Element = ziel): HTMLButtonElement {
    const b = [...wo.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(text));
    if (!b) throw new Error(`Kein Knopf ${text}`);
    return b;
  }

  /** Dispatches a key and tells whether the view took it. */
  async function taste(key: string, mods: KeyboardEventInit = {}, wo: Element = flaeche()) {
    const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...mods });
    await act(async () => {
      wo.dispatchEvent(e);
    });
    return e.defaultPrevented;
  }

  function zeiger(typ: string, x: number, y: number, ziel: Element) {
    ziel.dispatchEvent(new MouseEvent(typ, { bubbles: true, clientX: x, clientY: y, button: 0 }));
  }

  it("says so when there are no nodes", async () => {
    daten.aktuell = ansicht([], []);
    await zeige();
    expect(qs('[data-testid="gehirn-leer"]')?.textContent).toContain("sobald es Knoten gibt");
    expect(qs("svg")).toBeNull();
  });

  it("shows an error instead of an empty graph", async () => {
    const { gehirnAnsicht } = await import("../api");
    vi.mocked(gehirnAnsicht).mockRejectedValueOnce("Kaputt");
    await zeige();
    expect(ziel.textContent).toContain("Kaputt");
  });

  it("draws every node, colored by mastery, and counts them in the legend", async () => {
    await zeige();
    expect(knotenIds().sort()).toEqual(["a", "b", "c", "d"]);
    expect(qs('[data-knoten="a"]')!.getAttribute("class")).toContain("gk-allein");
    expect(qs('[data-knoten="c"]')!.getAttribute("class")).toContain("gk-neu");
    expect(qs('[data-knoten="b"]')!.getAttribute("aria-label")).toBe("Basis, Gesehen");
    expect(qs('[data-testid="legende-neu"]')!.textContent).toBe("Neu 2");
    expect(qs('[data-testid="legende-allein"]')!.textContent).toBe("Allein 1");
    expect(ziel.querySelectorAll(".gk-kante")).toHaveLength(2);
    expect(details()).toBeNull();
  });

  it("names cycles only when there are any", async () => {
    await zeige();
    expect(ziel.textContent).not.toContain("Zirkel");
    act(() => root.unmount());
    root = createRoot(ziel);
    daten.aktuell = { ...graph(), zirkel: [["a", "b"]] };
    await zeige();
    expect(ziel.textContent).toContain("1 Zirkel");
  });

  it("filters by subject and remembers the choice", async () => {
    await zeige();
    await klicke(knopf("E4"));
    expect(knotenIds().sort()).toEqual(["a", "b", "c"]);
    expect(qs('[data-testid="legende-neu"]')!.textContent).toBe("Neu 1");
    expect(localStorage.getItem("lern.gehirn.fach")).toBe("F1");
    await klicke(knopf("Alle"));
    expect(knotenIds()).toHaveLength(4);
  });

  it("ignores a remembered subject that is gone", async () => {
    localStorage.setItem("lern.gehirn.fach", "F-weg");
    await zeige();
    expect(knotenIds()).toHaveLength(4);
    expect(knopf("Alle").getAttribute("aria-pressed")).toBe("true");
  });

  it("offers no empty subject in the filter", async () => {
    daten.aktuell = ansicht([knoten("a")], [FACH1, FACH2]);
    await zeige();
    expect([...ziel.querySelectorAll(".auswahl button")].map((b) => b.textContent)).toEqual(["Alle", "E4"]);
  });

  it("closes the details when the filter hides the node", async () => {
    await zeige();
    await klickeKnoten("d");
    expect(details()).not.toBeNull();
    await klicke(knopf("E4"));
    expect(details()).toBeNull();
  });

  it("shows a node's statement and both chains on a click", async () => {
    await zeige();
    await klickeKnoten("b");
    const d = details()!;
    expect(d.querySelector("h2")?.textContent).toBe("Basis");
    expect(d.textContent).toContain("Die Basis sitzt auf jedem Gitterpunkt.");
    expect(d.textContent).toContain("Gesehen");
    expect(d.textContent).toContain("E4 · 1.1 Gitter");
    const liste = (titel: string) =>
      [...d.querySelectorAll("section")].find((s) => s.querySelector("h3")?.textContent === titel)!.textContent;
    expect(liste("Was brauche ich dafür?")).toContain("Gitter");
    expect(liste("Was hängt daran?")).toContain("Struktur");
    expect(liste("Verwechselbar mit")).toContain("Verwechslung");
  });

  it("lights up the chain of the selected node and dims the rest", async () => {
    await zeige();
    await klickeKnoten("b");
    expect(qs('[data-knoten="b"]')!.getAttribute("class")).toContain("gewaehlt");
    expect(qs('[data-knoten="a"]')!.getAttribute("class")).not.toContain("gedimmt");
    expect(qs('[data-knoten="c"]')!.getAttribute("class")).not.toContain("gedimmt");
    expect(qs('[data-knoten="d"]')!.getAttribute("class")).toContain("gedimmt");
    expect(ziel.querySelectorAll(".gk-kante.aktiv")).toHaveLength(2);
    expect(ziel.querySelectorAll(".gk-verwechslung")).toHaveLength(1);
  });

  it("says when a node is a foundation or nothing rests on it", async () => {
    await zeige();
    await klickeKnoten("a");
    expect(details()!.textContent).toContain("Nichts, das ist eine Grundlage.");
    await klickeKnoten("c");
    expect(details()!.textContent).toContain("Noch nichts baut darauf auf.");
  });

  it("walks along the chain from the lists", async () => {
    await zeige();
    await klickeKnoten("b");
    await klicke(knopf("Struktur", details()!));
    expect(details()!.querySelector("h2")?.textContent).toBe("Struktur");
  });

  it("opens the step of a lesson and goes to Lernen", async () => {
    await zeige();
    await klickeKnoten("b");
    await klicke(knopf("Die Basis", details()!));
    expect(gehirnSchrittOeffnen).toHaveBeenCalledWith("L1", "s-basis", expect.any(Number));
    expect(nav.geheZu).toHaveBeenCalledWith("lernen");
    expect(nav.lernpfad).not.toHaveBeenCalled();
  });

  it("leaves a running lesson to Lernen instead of ending it", async () => {
    vi.mocked(gehirnSchrittOeffnen).mockResolvedValue(false);
    await zeige();
    await klickeKnoten("b");
    await klicke(knopf("Die Basis", details()!));
    expect(nav.lernpfad).toHaveBeenCalledWith({ thema: "T11", titel: "Gitter lernen", lektion: "L1" });
    expect(nav.geheZu).not.toHaveBeenCalled();
  });

  it("opens a lesson without a step through its choice of level", async () => {
    await zeige();
    await klickeKnoten("a");
    await klicke(knopf("Gitter im Überblick", details()!));
    expect(nav.lernpfad).toHaveBeenCalledWith({ thema: "", titel: "Gitter im Überblick", lektion: "L2" });
    expect(gehirnSchrittOeffnen).not.toHaveBeenCalled();
  });

  it("opens the PDF of a source and shows why it cannot", async () => {
    await zeige();
    await klickeKnoten("b");
    await klicke(knopf("Skript, S. 12", details()!));
    expect(gehirnQuelleOeffnen).toHaveBeenCalledWith("Q1");

    vi.mocked(gehirnQuelleOeffnen).mockRejectedValue("Die Datei fehlt.");
    await klicke(knopf("Skript, S. 12", details()!));
    expect(details()!.querySelector('[role="alert"]')?.textContent).toBe("Die Datei fehlt.");
  });

  it("names places it cannot go to without a link", async () => {
    await zeige();
    await klickeKnoten("c");
    const d = details()!;
    expect(d.textContent).toContain("Buch, S. 3");
    expect(d.textContent).toContain("Datei nicht auf diesem Gerät");
    expect(d.textContent).toContain("Herkunft: sitzung:S1");
    expect(d.querySelectorAll("section button")).toHaveLength(2);
  });

  it("zooms and moves with the keyboard", async () => {
    await zeige();
    const start = kamera();
    expect(await taste("+")).toBe(true);
    expect(kamera().k).toBeGreaterThan(start.k);
    expect(await taste("-")).toBe(true);
    expect(await taste("-")).toBe(true);
    expect(kamera().k).toBeLessThan(start.k);
    expect(await taste("0")).toBe(true);
    expect(kamera()).toEqual(start);

    await taste("ArrowLeft");
    expect(kamera().dx).toBeGreaterThan(start.dx);
    await taste("0");
    await taste("ArrowUp");
    expect(kamera().dy).toBeGreaterThan(start.dy);
  });

  it("leaves shortcuts of the shell and the browser alone", async () => {
    await zeige();
    const start = kamera();
    expect(await taste("+", { ctrlKey: true })).toBe(false);
    expect(await taste("0", { ctrlKey: true })).toBe(false);
    expect(kamera()).toEqual(start);
  });

  it("walks from node to node with Shift and the arrows", async () => {
    await zeige();
    await klicke(knopf("E4"));
    expect(await taste("ArrowDown", { shiftKey: true })).toBe(true);
    const erste = details()!.querySelector("h2")?.textContent;
    expect(erste).toBeTruthy();
    await klickeKnoten("b");
    await taste("ArrowUp", { shiftKey: true });
    expect(details()!.querySelector("h2")?.textContent).toBe("Struktur");
    await taste("ArrowDown", { shiftKey: true });
    expect(details()!.querySelector("h2")?.textContent).toBe("Basis");
  });

  it("closes the details with Esc and only then takes the key", async () => {
    await zeige();
    expect(await taste("Escape")).toBe(false);
    await klickeKnoten("b");
    expect(await taste("Escape", {}, details()!)).toBe(true);
    expect(details()).toBeNull();
    expect(document.activeElement).toBe(flaeche());
  });

  describe("Esc in stages", () => {
    const filterKnopf = () => qs<HTMLButtonElement>('[data-testid="gehirn-filter-knopf"]')!;
    const filterOffen = () => filterKnopf().getAttribute("aria-expanded") === "true";
    /** Stands for the shell, whose window listener ends the focus mode. */
    const shell = vi.fn();
    beforeEach(() => {
      shell.mockClear();
      window.addEventListener("keydown", shell);
    });
    afterEach(() => window.removeEventListener("keydown", shell));

    // React listens at the root, below document: without the capture phase the selection would go first.
    it.each(["liste", "sternbild"])("closes the filter, then the selection, then leaves the key to the shell (%s)", async (reiter) => {
      localStorage.setItem("lern.gehirn.reiter", reiter);
      await zeige();
      await klickeKnoten("b");
      const gewaehlt = () => details() ?? qs('[data-testid="sternbild-tafel"]');
      await klicke(filterKnopf());
      const wahl = qs<HTMLSelectElement>('select[aria-label="Thema"]')!;
      wahl.focus();

      expect(await taste("Escape", {}, wahl)).toBe(true);
      expect(filterOffen()).toBe(false);
      expect(gewaehlt()).not.toBeNull();
      expect(shell).not.toHaveBeenCalled();
      // A hidden field drops the focus to <body>, where the view would miss the next Esc.
      expect(document.activeElement).toBe(filterKnopf());

      expect(await taste("Escape", {}, document.activeElement!)).toBe(true);
      expect(gewaehlt()).toBeNull();
      expect(shell).not.toHaveBeenCalled();

      expect(await taste("Escape", {}, document.activeElement!)).toBe(false);
      expect(shell).toHaveBeenCalledTimes(1);
    });

    it("closes the filter before the selection when the sky has the focus", async () => {
      localStorage.setItem("lern.gehirn.reiter", "sternbild");
      await zeige();
      await klickeKnoten("b");
      await klicke(filterKnopf());
      expect(await taste("Escape", {}, qs('[data-testid="sternbild-flaeche"]')!)).toBe(true);
      expect(filterOffen()).toBe(false);
      expect(qs('[data-testid="sternbild-tafel"]')).not.toBeNull();
    });

    // Older webviews report composition only through keyCode 229.
    it.each([{ isComposing: true }, { keyCode: 229 }])("leaves Esc to the IME while composing (%o)", async (ime) => {
      await zeige();
      await klickeKnoten("b");
      expect(await taste("Escape", ime, details()!)).toBe(false);
      expect(details()).not.toBeNull();
      await klicke(filterKnopf());
      expect(await taste("Escape", ime, details()!)).toBe(false);
      expect(filterOffen()).toBe(true);
      expect(details()).not.toBeNull();
    });

    it("takes no Esc for a filter that the tab does not show", async () => {
      await zeige();
      await klicke(filterKnopf());
      await klicke(knopf("Was ist passiert"));
      expect(filterKnopf()).toBeNull();
      expect(await taste("Escape", {}, qs('[role="tab"][aria-selected="true"]')!)).toBe(false);
      expect(shell).toHaveBeenCalledTimes(1);
    });
  });

  it("zooms around the wheel", async () => {
    await zeige();
    const start = kamera();
    const svg = qs("svg")!;
    const rad = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -200 });
    Object.defineProperties(rad, { clientX: { value: 300 }, clientY: { value: 200 } });
    await act(async () => {
      svg.dispatchEvent(rad);
    });
    expect(rad.defaultPrevented).toBe(true);
    const z = kamera();
    expect(z.k).toBeGreaterThan(start.k);
    // The point under the pointer stays where it is.
    expect((300 - z.dx) / z.k).toBeCloseTo((300 - start.dx) / start.k, 3);
  });

  it("moves with a drag, which is not a click", async () => {
    await zeige();
    const start = kamera();
    const svg = qs("svg")!;
    const k = qs('[data-knoten="b"]')!;
    await act(async () => {
      zeiger("pointerdown", 100, 100, k);
      zeiger("pointermove", 180, 130, svg);
      zeiger("pointerup", 180, 130, svg);
    });
    expect(kamera().dx).toBe(start.dx + 80);
    expect(kamera().dy).toBe(start.dy + 30);
    await klicke(svg);
    expect(details()).toBeNull();
    await klickeKnoten("b");
    expect(details()).not.toBeNull();
  });

  it("closes the details with a click beside the nodes", async () => {
    await zeige();
    await klickeKnoten("b");
    await klicke(qs("svg")!);
    expect(details()).toBeNull();
  });

  it("zooms to a chapter from its label", async () => {
    await zeige();
    await klicke(knopf("Alle"));
    const start = kamera();
    const marken = [...ziel.querySelectorAll<HTMLButtonElement>(".gehirn-marke-gruppe")];
    await klicke(marken[0]);
    expect(kamera()).not.toEqual(start);
  });

  it("shows titles only when they are readable", async () => {
    daten.aktuell = ansicht(Array.from({ length: 80 }, (_, i) => knoten(`k${i}`, { thema: `t${i}` })), [
      { ...FACH1, themen: Array.from({ length: 80 }, (_, i) => ({ id: `t${i}`, titel: "T", nr: null, kapitel: 1, kapitel_titel: null })) },
    ]);
    await zeige();
    expect(ziel.querySelector(".gk text")).toBeNull();
    for (let i = 0; i < 12; i++) await taste("+");
    expect(ziel.querySelector(".gk text")).not.toBeNull();
  });

  it("uses valid gap token in .gehirn-filter-icon (#2094)", () => {
    const css = readFileSync("src/gehirn/gehirn.css", "utf8");
    expect(css).not.toContain("2.var(");
    expect(css).toMatch(/\.gehirn-filter-icon\s*\{[^}]*gap:\s*var\(--s-fein\);/);
  });

  it("matches the current DESIGN.md header, tabs and token styling without legacy frosted pills (#2407)", async () => {
    await zeige();
    const kopf = qs<HTMLElement>("header.gehirn-kopf");
    expect(kopf).not.toBeNull();
    const titel = kopf!.querySelector("h1");
    expect(titel?.textContent).toBe("Gehirn");
    expect(titel?.className).not.toContain("unsichtbar");
    expect(kopf!.querySelector('[role="tablist"].reiter')).not.toBeNull();

    const gehirnCss = readFileSync("src/gehirn/gehirn.css", "utf8");
    expect(gehirnCss).not.toContain("backdrop-filter");
    expect(gehirnCss).not.toContain("rgba(");
    expect(gehirnCss).not.toContain("#9accff");

    const sternbildCss = readFileSync("src/gehirn/sternbild.css", "utf8");
    expect(sternbildCss).not.toMatch(/font-weight:\s*800/);
  });

  it("bundles night-sky hex tokens on .gehirn-himmel/.sternbild without inline hexes", () => {
    const ohneKommentare = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "");
    const gehirnCss = ohneKommentare(readFileSync("src/gehirn/gehirn.css", "utf8"));
    expect(gehirnCss).toMatch(/\.gehirn-himmel\s*\{[^}]*var\(--sb-himmel-mitte\)[^}]*var\(--sb-grund\)/);
    expect(gehirnCss).not.toMatch(/#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/);

    const sternbildCss = ohneKommentare(readFileSync("src/gehirn/sternbild.css", "utf8"));
    expect(sternbildCss).toContain("--sb-grund:");
    expect(sternbildCss).toContain("--sb-himmel-mitte:");
    expect(sternbildCss).toContain("--sb-text:");
    const inlineHex = sternbildCss
      .split("\n")
      .filter((line) => !/^\s*--sb-/.test(line) && /#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/.test(line));
    expect(inlineHex).toEqual([]);
  });

  it("renders cached brain data immediately on remount and refreshes silently in the background (#2408)", async () => {
    await zeige();
    expect(knotenIds().sort()).toEqual(["a", "b", "c", "d"]);

    // Unmount like switching to another tab, then remount while the background refresh is still pending.
    act(() => root.unmount());
    root = createRoot(ziel);

    let fertig!: (a: GehirnAnsicht) => void;
    vi.mocked(gehirnAnsicht).mockImplementationOnce(() => new Promise<GehirnAnsicht>((ok) => { fertig = ok; }));

    await act(async () => {
      root.render(
        <VaultContext.Provider
          value={{ vault: { root: "C:/vault", id: "v", schema: 1, device: "pc", devices: [], stats: {} }, wechsle: () => {}, fehler: null }}
        >
          <NavigationKontext.Provider value={nav}>
            <NotizNavigationKontext.Provider value={{ oeffneNotiz, notizZiel: null }}>
              <Gehirn />
            </NotizNavigationKontext.Provider>
          </NavigationKontext.Provider>
        </VaultContext.Provider>,
      );
    });

    // Cached nodes are shown immediately with no loading flicker.
    expect(ziel.textContent).not.toContain("Gehirn wird geladen");
    expect(knotenIds().sort()).toEqual(["a", "b", "c", "d"]);

    // Background refresh delivers updated data and silently updates the graph.
    const aktualisiert = { ...graph(), knoten: [...graph().knoten, knoten("e", { titel: "Phonon" })] };
    await act(async () => {
      fertig(aktualisiert);
    });
    await warte();
    expect(knotenIds().sort()).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("updates Chronik when switching to a previously cached vault and shows errors on an uncached vault (#2408)", async () => {
    const eintrag = (titel: string): ChronikEintrag => ({
      t: "2026-12-18T10:00:00Z",
      art: "lektion",
      titel,
      anzahl: 1,
      aktion: null,
      wer: null,
      ziel: { art: "keins" },
    });
    const datenA = [eintrag("Eintrag Vault A")];
    const datenB = [eintrag("Eintrag Vault B")];
    ansichtCache.speichere("gehirn-chronik:C:/vault-b", datenB);

    const renderChronik = async (vaultRoot: string) => {
      await act(async () => {
        root.render(
          <VaultContext.Provider
            value={{ vault: { root: vaultRoot, id: vaultRoot, schema: 1, device: "pc", devices: [], stats: {} }, wechsle: () => {}, fehler: null }}
          >
            <Chronik onZiel={() => {}} />
          </VaultContext.Provider>,
        );
      });
      await warte();
    };

    vi.mocked(gehirnChronik).mockResolvedValueOnce(datenA);
    await renderChronik("C:/vault-a");
    expect(ziel.textContent).toContain("Eintrag Vault A");

    // Switching to already-cached Vault B whose refresh returns unchanged data must show Vault B, not Vault A.
    vi.mocked(gehirnChronik).mockResolvedValueOnce([eintrag("Eintrag Vault B")]);
    await renderChronik("C:/vault-b");
    expect(ziel.textContent).toContain("Eintrag Vault B");
    expect(ziel.textContent).not.toContain("Eintrag Vault A");

    // Switching to an uncached vault whose load fails immediately must show the error, not hang in loading.
    vi.mocked(gehirnChronik).mockRejectedValueOnce("Chronik-Fehler");
    await renderChronik("C:/vault-c");
    expect(ziel.textContent).toContain("Chronik-Fehler");
    expect(ziel.textContent).not.toContain("Wird gelesen");
  });

  it("shows an error instead of hanging in loading when switching Gehirn to an uncached vault whose load fails (#2408)", async () => {
    const renderMitVault = async (vaultRoot: string) => {
      await act(async () => {
        root.render(
          <VaultContext.Provider
            value={{ vault: { root: vaultRoot, id: vaultRoot, schema: 1, device: "pc", devices: [], stats: {} }, wechsle: () => {}, fehler: null }}
          >
            <NavigationKontext.Provider value={nav}>
              <NotizNavigationKontext.Provider value={{ oeffneNotiz, notizZiel: null }}>
                <Gehirn />
              </NotizNavigationKontext.Provider>
            </NavigationKontext.Provider>
          </VaultContext.Provider>,
        );
      });
      await warte();
    };

    await renderMitVault("C:/vault-a");
    expect(knotenIds().sort()).toEqual(["a", "b", "c", "d"]);

    vi.mocked(gehirnAnsicht).mockRejectedValueOnce("Vault B kaputt");
    await renderMitVault("C:/vault-b");
    expect(ziel.querySelector('[role="alert"]')?.textContent).toContain("Vault B kaputt");
    expect(ziel.textContent).not.toContain("Gehirn wird geladen");
  });

  it("opens on 3D-Gehirn by default with tabs 3D-Gehirn | Liste | Was ist passiert | Sternbild and migrates legacy wolke", async () => {
    localStorage.removeItem("lern.gehirn.reiter");
    await zeige();
    const tabs = [...ziel.querySelectorAll('[role="tab"]')].map((el) => el.textContent);
    expect(tabs.slice(0, 4)).toEqual(["3D-Gehirn", "Liste", "Was ist passiert", "Sternbild"]);
    expect(ziel.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("3D-Gehirn");
    expect(qs('[data-testid="gehirn-3d-canvas"]')).not.toBeNull();
    expect(qs('[data-testid="cortex-werkstatt"]')).toBeNull();
    expect(ziel.textContent).not.toContain("Lindner");
    expect(ziel.textContent).not.toContain("Optik-Skript");
    expect(ziel.textContent).not.toContain("Brewster");
    expect(ziel.textContent).not.toContain("Residuensatz");

    await klicke(knopf("Liste"));
    expect(qs("svg")).not.toBeNull();
    expect(localStorage.getItem("lern.gehirn.reiter")).toBe("liste");

    await klicke(knopf("Was ist passiert"));
    expect(qs('[data-testid="gehirn-chronik"]')).not.toBeNull();
    expect(localStorage.getItem("lern.gehirn.reiter")).toBe("zuletzt");

    await klicke(knopf("3D-Gehirn"));
    expect(qs('[data-testid="gehirn-3d-canvas"]')).not.toBeNull();
    expect(localStorage.getItem("lern.gehirn.reiter")).toBe("3d");
  });

  it("resolves knotenZiel in 3D-Gehirn mode and exposes real Cortex rules and live abschlussBus entries", async () => {
    localStorage.setItem("lern.gehirn.reiter", "wolke");
    const heute = new Date().toISOString().slice(0, 10);
    daten.brain = {
      haupt_brain: {
        begleitung_version: 2,
        begleitung_ueberschrieben: false,
        didaktik_module: ["Hilfeleiter"],
        skills_version: 4,
        modus_prompts: ["lektion"],
      },
      nutzer_gedaechtnis: {
        profil_vorhanden: true,
        profil_vorschau: "Präzise Skizzen bevorzugt.",
        globale_erfahrungen: [],
        cortex_erfahrungen: {},
        cortex_lernregeln: {
          E4: [{ id: "cx-1", cortex: "E4", text: "Einheiten immer prüfen", quelle: "Chat", seit: heute }],
        },
        max_regeln_je_bereich: 15,
      },
    };
    abschlussBus.melde({
      brettId: "B-LIVE-1",
      titel: "Festkörper · Phonon-Dispersion",
      cortex: "E4",
      art: "lektion",
      zusammenfassung: "Neu abgeschlossen",
    });
    nav = { ...nav, knotenZiel: "b" };
    await zeige();

    expect(ziel.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("3D-Gehirn");
    expect(details()?.textContent).toContain("Basis");
    expect(ziel.textContent).toContain("Einheiten immer prüfen");
    expect(ziel.textContent).toContain("Präzise Skizzen bevorzugt.");
    expect(ziel.textContent).toContain("Festkörper · Phonon-Dispersion");
    expect(ziel.textContent).not.toContain("Lindner");
    expect(ziel.textContent).not.toContain("Optik-Skript");
  });

  it("keeps empty vault calm in 3D-Gehirn and shows live abschlussBus items immediately", async () => {
    localStorage.removeItem("lern.gehirn.reiter");
    daten.aktuell = ansicht([], []);
    await zeige();
    expect(qs('[data-testid="gehirn-leer"]')).not.toBeNull();
    expect(qs('[data-testid="gehirn-3d-canvas"]')).toBeNull();
    expect(ziel.textContent).not.toContain("Lindner");
    expect(ziel.textContent).not.toContain("Brewster");

    await act(async () => {
      abschlussBus.melde({
        brettId: "B-EMPTY-1",
        titel: "Erste echte Lektion",
        cortex: null,
        art: "lektion",
        zusammenfassung: "Live aus Abschluss-Bus",
      });
    });
    await warte();
    expect(qs('[data-testid="gehirn-leer"]')).toBeNull();
    expect(qs('[data-testid="gehirn-3d-canvas"]')).not.toBeNull();
    expect(ziel.textContent).toContain("Erste echte Lektion");
  });

  describe("tab Sternbild", () => {
    const himmel = () => qs<HTMLElement>('[data-testid="sternbild-flaeche"]')!;
    const tafel = () => qs<HTMLElement>('[data-testid="sternbild-tafel"]');
    const sterne = () => [...ziel.querySelectorAll("canvas [data-knoten]")].map((k) => k.getAttribute("data-knoten")).sort();
    const stern = (id: string) => qs(`canvas [data-knoten="${id}"]`)!;
    const themaStern = (id: string) => qs(`canvas [data-thema-stern="${id}"]`)!;
    const reiter = () => qs<HTMLElement>('[role="tab"][aria-selected="true"]')!;

    beforeEach(() => {
      orteVon("v").clear();
      localStorage.setItem("lern.gehirn.reiter", "sternbild");
      daten.aktuell = { ...graph(), knoten: [...graph().knoten, knoten("u", { titel: "Übung", art: "aufgabe", wissen: false })] };
    });

    it("opens from the tab bar with search and filter, remembers itself and loads nothing again", async () => {
      localStorage.setItem("lern.gehirn.reiter", "liste");
      await zeige();
      await klicke(knopf("Sternbild"));
      expect(localStorage.getItem("lern.gehirn.reiter")).toBe("sternbild");
      expect(reiter().textContent).toBe("Sternbild");
      expect(sterne()).toEqual(["a", "b", "c", "d"]);
      expect(themaStern("T12")).not.toBeNull();
      expect(qs('[data-testid="sternbild-suche"]')).not.toBeNull();
      expect(qs('[data-testid="sternbild-status-offen"]')).not.toBeNull();
      expect(gehirnAnsicht).toHaveBeenCalledTimes(1);
      act(() => root.unmount());
      root = createRoot(ziel);
      await zeige();
      expect(reiter().textContent).toBe("Sternbild");
    });

    it("falls back to 3D-Gehirn for a remembered tab nobody knows", async () => {
      localStorage.setItem("lern.gehirn.reiter", "galaxie");
      await zeige();
      expect(reiter().textContent).toBe("3D-Gehirn");
    });

    it("follows the filter for subject and topic", async () => {
      await zeige();
      await klicke(themaStern("T12"));
      expect(tafel()).not.toBeNull();
      await klicke(knopf("Ana"));
      expect(sterne()).toEqual(["d"]);
      expect(tafel()).toBeNull();
      expect(await taste("Escape", {}, himmel())).toBe(false);
    });

    it("leads from a star to the same places as the other tabs", async () => {
      await zeige();
      await klicke(stern("b"));
      expect(tafel()!.querySelector("h2")?.textContent).toBe("Basis");
      expect(details()).toBeNull();
      await klicke(knopf("Alle Details"));
      expect(tafel()).toBeNull();
      await klicke(knopf("Die Basis", details()!));
      expect(gehirnSchrittOeffnen).toHaveBeenCalledWith("L1", "s-basis", expect.any(Number));
      expect(nav.geheZu).toHaveBeenCalledWith("lernen");
      expect(await taste("Escape", {}, details()!)).toBe(true);
      expect(details()).toBeNull();
      expect(document.activeElement).toBe(himmel());
    });

    it("shows a linked statement the filter hides instead of closing the panel", async () => {
      daten.aktuell = {
        ...graph(),
        kanten: [{ von: "a", nach: "d", art: "folgt", staerke: 0.3, gemeinsam: 1, seit: null, zuletzt: null, frische: "ruhig" }],
      };
      localStorage.setItem("lern.gehirn.fach", "F1");
      await zeige();
      await klicke(stern("a"));
      await klicke(knopf("Verwechslung", tafel()!));
      expect(tafel()!.querySelector("h2")?.textContent).toBe("Verwechslung");
      expect(sterne()).toContain("d");
    });

    it("opens a node named by a link with all its details", async () => {
      nav = { ...nav, knotenZiel: "b" };
      await zeige();
      expect(reiter().textContent).toBe("Sternbild");
      expect(details()?.textContent).toContain("Basis");
      expect(tafel()).toBeNull();
    });

    it("takes no selection along that the next tab cannot show", async () => {
      await zeige();
      await klicke(themaStern("T12"));
      await klicke(knopf("Liste"));
      expect(await taste("Escape")).toBe(false);
      await klickeKnoten("u");
      expect(details()).not.toBeNull();
      await klicke(knopf("Sternbild"));
      expect(details()).toBeNull();
      expect(tafel()).toBeNull();
      await klicke(stern("a"));
      await klicke(knopf("Liste"));
      expect(details()!.querySelector("h2")?.textContent).toBe("Gitter");
    });

    it("keeps the arrows of the tab bar and those of the sky apart", async () => {
      localStorage.setItem("lern.gehirn.reiter", "zuletzt");
      await zeige();
      expect([...ziel.querySelectorAll('[role="tab"]')].map((t) => t.getAttribute("tabindex"))).toEqual(["-1", "-1", "0", "-1"]);
      reiter().focus();
      expect(await taste("ArrowRight", {}, reiter())).toBe(true);
      expect(reiter().textContent).toBe("Sternbild");
      // The sky takes the focus when it opens; whoever walks the tabs stays on them.
      expect(document.activeElement).toBe(reiter());
      expect(tafel()).toBeNull();
      await taste("ArrowRight", {}, reiter());
      expect(reiter().textContent).toBe("Sternbild");

      expect(await taste("ArrowRight", {}, himmel())).toBe(true);
      expect(tafel()).not.toBeNull();
      expect(reiter().textContent).toBe("Sternbild");

      reiter().focus();
      await taste("ArrowLeft", {}, reiter());
      await taste("ArrowLeft", {}, reiter());
      expect(reiter().textContent).toBe("Liste");
      expect(document.activeElement).toBe(reiter());
      await klicke(knopf("Sternbild"));
      expect(document.activeElement).toBe(himmel());
    });

    it("leaves the arrows to the topic choice in the panel", async () => {
      daten.aktuell = {
        ...graph(),
        eintraege: [{ plan: "P1", titel: "Blatt 5", datum: "2026-11-24", fach: "F1", thema: "T12", quellen: [] }],
      };
      await zeige();
      await klicke(themaStern("T12"));
      const wahl = tafel()!.querySelector("select")!;
      expect(await taste("ArrowDown", {}, wahl)).toBe(false);
      expect(tafel()!.contains(wahl)).toBe(true);
      expect(await taste("Escape", {}, wahl)).toBe(true);
      expect(tafel()).toBeNull();
    });

    it("stays calm without statements, in an empty vault and in one with entries only", async () => {
      daten.aktuell = ansicht([], []);
      await zeige();
      expect(qs('[data-testid="gehirn-leer"]')).not.toBeNull();
      await act(async () => {
        abschlussBus.melde({ brettId: "B1", titel: "Lektion", cortex: null, art: "lektion", zusammenfassung: "" });
      });
      await warte();
      expect(reiter().textContent).toBe("Sternbild");
      expect(qs('[data-testid="sternbild-leer"]')).not.toBeNull();
    });
  });
});
