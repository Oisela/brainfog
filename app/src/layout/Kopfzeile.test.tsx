// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setzeEntwicklerModus } from "../einstellungen/entwickler";
import { hoereFeedbackAnfragen } from "../feedback/anfrage";
import { hakeAntwortAb, setzeAntwortenFuerTest, setzeAntwortenZurueck } from "../feedback/antworten";
import { setzeDevBadgeFuerTest, setzeDevBadgeZurueck } from "../feedback/threadBefehle";
import { lektionFenster } from "../brett/lektion";
import { messen } from "../brett/messen/messen";
import { tafelReiter } from "../buehne/tafelReiter";
import { setzeInspektorAktiv } from "../inspektor/aktiv";
import { schlussSignal } from "../tag/schlussSignal";
import { ORTE, type AnsichtId } from "./ansichten";
import { Kopfzeile } from "./Kopfzeile";

vi.mock("../api", () => ({ autoSyncStand: async () => null, beiAutoSync: async () => () => {} }));
vi.mock("../update/VersionMarke", () => ({ default: () => <p data-testid="version-marke">v0.0.0</p> }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Kopfzeile", () => {
  let ziel: HTMLDivElement;
  let root: Root;
  const onWaehle = vi.fn();
  const onFokus = vi.fn();

  beforeEach(() => {
    localStorage.clear();
    setzeAntwortenZurueck();
    setzeDevBadgeZurueck();
    setzeEntwicklerModus(false);
    setzeInspektorAktiv(false);
    tafelReiter.leere();
    onWaehle.mockClear();
    onFokus.mockClear();
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });
  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
  });

  async function zeige(aktiv: AnsichtId) {
    await act(async () => {
      root.render(
        <Kopfzeile aktiv={aktiv} onWaehle={onWaehle} onFokus={onFokus} fokusKnopf={null} />,
      );
    });
  }

  const knopf = (name: string) => ziel.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;

  // NO2: one mark per run; its small field holds the steps and the one button that fits.
  const marken = () => [...ziel.querySelectorAll<HTMLButtonElement>(".kopf-mitte .kopf-marke")];
  const feld = () => document.body.querySelector<HTMLElement>(".kopf-plan");
  const feldKnoepfe = () => [...feld()!.querySelectorAll("button")].map((k) => k.textContent);

  it("marks a run that turns, is ready or needs him; several at once (NO2)", async () => {
    await zeige("heute");
    expect(marken()).toEqual([]);
    let a = "", b = "", c = "";
    act(() => {
      a = lektionFenster.oeffne({ uebung: true });
      lektionFenster.melde({ was: "Übung", art: "laeuft" }, a);
      b = lektionFenster.oeffne({});
      lektionFenster.melde({ was: "Lektion", art: "bereit" }, b);
      c = lektionFenster.oeffne({});
      lektionFenster.melde({ was: "Lektion", art: "wartet" }, c);
      lektionFenster.setzeKlein(true, c);
    });
    expect(marken().map((m) => [m.textContent, m.dataset.art, m.getAttribute("aria-label")])).toEqual([
      ["Übung 1", "laeuft", "Übung 1 wird vorbereitet"],
      ["Lektion 2", "bereit", "Lektion 2 ist bereit"],
      ["Lektion 3", "wartet", "Lektion 3 braucht dich"],
    ]);
    expect(marken()[0].querySelector(".dreht")).not.toBeNull();
    expect(marken()[2].querySelector(".kopf-ruft")).not.toBeNull();
    // T6f: with sections not all ready, preparation is still finished (not endlessly spinning) and says how many are ready.
    act(() => lektionFenster.meldeAbschnitte({ geplant: 4, bereitePunkte: [0, 1, 2] }, b));
    expect([marken()[1].dataset.art, marken()[1].textContent, marken()[1].getAttribute("aria-label")]).toEqual([
      "bereit",
      "Lektion 2 (3/4)",
      "Lektion 2 3 von 4 Kapiteln bereit – kannst starten",
    ]);
    act(() => lektionFenster.leere());
    expect(marken()).toEqual([]);
  });

  it("opens the small field: the steps, „Abbrechen“ while it runs, „Beantworten“ when it needs him (NO2)", async () => {
    await zeige("heute");
    let a = "";
    act(() => {
      a = lektionFenster.oeffne({ uebung: true });
      lektionFenster.melde({ was: "Übung", art: "laeuft" }, a, {
        vid: "A",
        fertig: 1,
        gesamt: 2,
        schritte: [
          { text: "Quellen gelesen", stand: "fertig" },
          { text: "Aufgaben bauen", stand: "laeuft" },
        ],
      });
      lektionFenster.setzeKlein(true, a);
    });
    act(() => marken()[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    expect([...feld()!.querySelectorAll("li")].map((l) => [l.textContent, l.dataset.stand])).toEqual([
      ["Quellen gelesen", "fertig"],
      ["Aufgaben bauen", "laeuft"],
    ]);
    expect(feldKnoepfe()).toEqual(["Abbrechen"]);
    act(() => lektionFenster.melde({ was: "Übung", art: "wartet" }, a));
    expect(feldKnoepfe()).toEqual(["Beantworten", "Abbrechen"]);
    act(() => feld()!.querySelector("button")!.click());
    expect(onWaehle).toHaveBeenCalledWith("tutor");
    expect(lektionFenster.klein(a)).toBe(false);
    expect(feld()).toBeNull();
    act(() => marken()[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    act(() => [...feld()!.querySelectorAll("button")][1].click());
    expect(lektionFenster.laeufe()).toEqual([]);
  });

  it("a click on a put away mark opens the big window again, open questions first, and stays on the page (#2717)", async () => {
    await zeige("heute");
    onWaehle.mockClear();
    let a = "";
    act(() => {
      a = lektionFenster.oeffne({});
      lektionFenster.melde({ was: "Lektion", art: "laeuft" }, a);
      lektionFenster.setzeKlein(true, a);
    });
    await act(async () => marken()[0].dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
    expect(feld()).not.toBeNull();
    act(() => marken()[0].click());
    expect(lektionFenster.klein(a)).toBe(false);
    expect(feld()).toBeNull();
    expect(onWaehle).not.toHaveBeenCalled();

    act(() => {
      lektionFenster.setzeKlein(true, a);
      messen.frage(a, "01M", { thema: { id: "t", titel: "Planck" }, luecken: false, fragen: [] });
    });
    act(() => marken()[0].click());
    expect(messen.offene()[0].sichtbar).toBe(true);
    expect(lektionFenster.klein(a)).toBe(true);
    act(() => {
      messen.weg(a);
      lektionFenster.leere();
    });
  });

  it("„Los“ in the field starts the ready run on the page Tutor; the window stays away (NO2)", async () => {
    await zeige("heute");
    const start = vi.fn();
    let b = "";
    act(() => {
      b = lektionFenster.oeffne({});
      lektionFenster.melde({ was: "Lektion", art: "bereit" }, b);
      lektionFenster.setzeKlein(true, b);
      lektionFenster.setzeStart(b, start);
    });
    act(() => marken()[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    expect(feldKnoepfe()).toEqual(["Los", "Neu starten", "Abbrechen"]);
    act(() => feld()!.querySelector("button")!.click());
    expect(onWaehle).toHaveBeenCalledWith("tutor");
    expect(start).toHaveBeenCalledOnce();
    expect(lektionFenster.klein(b)).toBe(true);
    act(() => lektionFenster.leere());
  });

  it("shows a blinking error mark with reason and retry/model actions instead of a popup (NO2b)", async () => {
    await zeige("heute");
    const nochmal = vi.fn();
    const anderesModell = vi.fn();
    let e = "";
    act(() => {
      e = lektionFenster.oeffne({});
      lektionFenster.melde({ was: "Lektion", art: "fehler" }, e, {
        vid: "E1",
        fertig: 1,
        gesamt: 3,
        fehler: "Zeitlimit überschritten. Drück noch einmal Los.",
      });
      lektionFenster.setzeKlein(true, e);
      lektionFenster.setzeWiederholen(e, nochmal);
      lektionFenster.setzeModellWechsel(e, anderesModell);
    });
    expect(marken().map((m) => [m.textContent, m.dataset.art, m.getAttribute("aria-label")])).toEqual([
      ["Lektion 1", "fehler", "Lektion 1 fehlgeschlagen"],
    ]);
    expect(marken()[0].querySelector(".kopf-fehler")).not.toBeNull();
    // Window stays minimized: no popup interrupted the user.
    expect(lektionFenster.klein(e)).toBe(true);
    act(() => marken()[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    expect(feld()!.querySelector('[role="alert"]')?.textContent).toContain("Zeitlimit überschritten");
    expect(feldKnoepfe()).toEqual(["Neu versuchen", "Anderes Modell", "Abbrechen"]);
    act(() => feld()!.querySelectorAll("button")[0].click());
    expect(nochmal).toHaveBeenCalledOnce();
    act(() => marken()[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    act(() => feld()!.querySelectorAll("button")[1].click());
    expect(anderesModell).toHaveBeenCalledOnce();
    act(() => marken()[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    act(() => feld()!.querySelectorAll("button")[2].click());
    expect(lektionFenster.laeufe()).toEqual([]);
  });

  it("lets a ready mark restart from scratch via „Neu starten“ (NO2b)", async () => {
    await zeige("heute");
    let b = "";
    act(() => {
      b = lektionFenster.oeffne({ cortex: "T3" });
      lektionFenster.melde({ was: "Lektion", art: "bereit" }, b);
      lektionFenster.setzeKlein(true, b);
    });
    act(() => marken()[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    act(() => feld()!.querySelectorAll("button")[1].click());
    // vonVorn closes the ready run and opens a fresh window with the same wish.
    expect(lektionFenster.laeufe()).toEqual([]);
    expect(lektionFenster.gezeigt()).toEqual({ cortex: "T3", wieder: undefined });
    act(() => lektionFenster.leere());
  });

  it("leaves Esc to the page while the field only shows under the pointer (NA1)", async () => {
    await zeige("heute");
    act(() => {
      const b = lektionFenster.oeffne({});
      lektionFenster.melde({ was: "Lektion", art: "laeuft" }, b);
      lektionFenster.setzeKlein(true, b);
    });
    await act(async () => marken()[0].dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
    expect(feld()).not.toBeNull();
    const seite = vi.fn();
    window.addEventListener("keydown", seite);
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(seite).toHaveBeenCalled();
    expect(feld()).not.toBeNull();
    window.removeEventListener("keydown", seite);
    act(() => lektionFenster.leere());
  });

  it("puts the focus on „Los“ when the field opens; Esc closes it and goes back to the mark (NO2)", async () => {
    await zeige("heute");
    let b = "";
    act(() => {
      b = lektionFenster.oeffne({});
      lektionFenster.melde({ was: "Lektion", art: "bereit" }, b);
      lektionFenster.setzeKlein(true, b);
      lektionFenster.setzeStart(b, () => {});
    });
    await act(async () => marken()[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    expect(document.activeElement?.textContent).toBe("Los");
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(feld()).toBeNull();
    expect(document.activeElement).toBe(marken()[0]);
    act(() => lektionFenster.leere());
  });

  it("carries the app symbol in front of the places (3. 12.)", async () => {
    await zeige("heute");
    const logo = ziel.querySelector(".kopfzeile > .kopf-symbol")!;
    expect(logo.getAttribute("alt")).toBe("Brainfog");
    expect(ziel.querySelector(".kopfzeile")!.firstElementChild).toBe(logo);
  });

  it("shows the places to learn, a rule, then the two of the workshop", async () => {
    await zeige("heute");
    const lernen = ziel.querySelector('nav[aria-label="Lernen"]')!;
    const werkstatt = ziel.querySelector('nav[aria-label="Werkstatt"]')!;
    expect([...lernen.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"))).toEqual([
      "Home",
      "Tutor",
      "Gehirn",
      "Cortex",
      "Dateien",
    ]);
    expect([...werkstatt.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"))).toEqual(["Einstellungen"]);
    expect(ziel.querySelector(".kopf-teiler")).not.toBeNull();
    for (const o of ORTE.filter((o) => o.kuerzel)) {
      expect(knopf(o.titel).querySelector("kbd")?.textContent).toBe(o.kuerzel);
      expect(knopf(o.titel).getAttribute("title")).toContain(o.kuerzel!);
    }
    expect(knopf("Einstellungen").getAttribute("aria-keyshortcuts")).toBe("Control+,");
  });

  it.each([
    ["heute", "Home"],
    ["eingang", "Home"],
    ["tutor", "Tutor"],
    ["gehirn", "Gehirn"],
    ["rss", "Gehirn"],
    ["faecher", "Cortex"],
    ["lernen", "Cortex"],
    ["dateien", "Dateien"],
    ["ablage", "Dateien"],
    ["notizen", "Dateien"],
    ["tafel", "Große Tafel (ganze Arbeitsfläche)"],
    ["bau", "Einstellungen"],
    ["einstellungen", "Einstellungen"],
  ] as const)("marks the place of %s (%s) with aria-current, and only that one", async (ansicht, ort) => {
    await zeige(ansicht);
    const aktuell = [...ziel.querySelectorAll('header [aria-current="page"]')];
    expect(aktuell).toEqual([knopf(ort)]);
  });

  it("shows the tab Tafel only while there is a tafel, and puts it away with the minus on the open tab (3. 12.)", async () => {
    await zeige("heute");
    expect(ziel.querySelector('button[aria-label="Große Tafel (ganze Arbeitsfläche)"]')).toBeNull();
    await act(async () => tafelReiter.nimm({ art: "tafel", tafel: "A", titel: "Gitter" }));
    expect(knopf("Große Tafel (ganze Arbeitsfläche)").textContent).toBe("Große Tafel");
    expect(knopf("Große Tafel (ganze Arbeitsfläche)").getAttribute("title")).toBe("Große Tafel (ganze Arbeitsfläche): neue Tafel");
    await zeige("tafel");
    await act(async () => knopf("Große Tafel schließen").click());
    expect(onWaehle).toHaveBeenLastCalledWith("tutor");
    expect(tafelReiter.stand().tafeln).toEqual([]);
  });

  it("switches the active tab to Tafel while a large tafel is open on the stage, and restores the previous tab on close (AT1669)", async () => {
    await zeige("tutor");
    expect([...ziel.querySelectorAll('header [aria-current="page"]')]).toEqual([knopf("Tutor")]);
    await act(async () => {
      tafelReiter.nimm({ art: "tafel", tafel: "A", titel: "Gitter" });
      tafelReiter.setzeOffen(true);
    });
    expect([...ziel.querySelectorAll('header [aria-current="page"]')]).toEqual([knopf("Große Tafel (ganze Arbeitsfläche)")]);
    expect(knopf("Große Tafel (ganze Arbeitsfläche)").hasAttribute("data-neu")).toBe(false);
    expect(knopf("Große Tafel (ganze Arbeitsfläche)").getAttribute("title")).toBe("Große Tafel (ganze Arbeitsfläche)");
    expect(knopf("Große Tafel schließen")).not.toBeNull();

    // Also clears Wiederholen aria-pressed while a large tafel is open.
    await zeige("wiederholen");
    expect([...ziel.querySelectorAll('header [aria-current="page"]')]).toEqual([knopf("Große Tafel (ganze Arbeitsfläche)")]);
    expect(knopf("Karten wiederholen").getAttribute("aria-pressed")).toBe("false");

    await act(async () => tafelReiter.setzeOffen(false));
    expect(ziel.querySelector('header [aria-current="page"]')).toBeNull();
    expect(knopf("Karten wiederholen").getAttribute("aria-pressed")).toBe("true");
  });

  it("leads each place to its view", async () => {
    await zeige("heute");
    await act(async () => tafelReiter.nimm({ art: "tafel", tafel: "A", titel: "Gitter" }));
    for (const o of ORTE) await act(async () => knopf(o.id === "tafel" ? "Große Tafel (ganze Arbeitsfläche)" : o.titel).click());
    expect(onWaehle.mock.calls.map((c) => c[0])).toEqual([
      "heute",
      "tutor",
      "gehirn",
      "faecher",
      "dateien",
      "tafel",
      "einstellungen",
    ]);
  });

  it("has Wiederholen and „Schluss für heute“ as signs at the top right; no row under Cortex (NO1, 8. 12.)", async () => {
    await zeige("wiederholen");
    expect(ziel.querySelector('nav[aria-label="Cortex"]')).toBeNull();
    expect(ziel.querySelector('header [aria-current="page"]')).toBeNull();
    expect(knopf("Karten wiederholen").getAttribute("aria-pressed")).toBe("true");
    expect(knopf("Karten wiederholen").getAttribute("title")).toBe("Wiederholen");
    await act(async () => knopf("Karten wiederholen").click());
    expect(onWaehle).toHaveBeenLastCalledWith("wiederholen");
    schlussSignal.verbrauche();
    const schluss = vi.fn();
    const weg = schlussSignal.abonniere(schluss);
    await act(async () => knopf("Schluss für heute").click());
    expect(onWaehle).toHaveBeenLastCalledWith("heute");
    expect(schluss).toHaveBeenCalledOnce();
    expect(schlussSignal.verbrauche()).toBe(true);
    weg();
  });

  it("shows the places to learn as signs, the name on hover (NO1, 8. 12.)", async () => {
    await zeige("heute");
    expect(knopf("Tutor").querySelector(".ort-zeichen svg")).not.toBeNull();
    expect(knopf("Tutor").getAttribute("title")).toContain("Tutor");
  });

  it("keeps focus mode one click away and shows the version", async () => {
    await zeige("tutor");
    expect(knopf("Fokus-Modus").getAttribute("aria-keyshortcuts")).toBe("Control+Shift+F");
    await act(async () => knopf("Fokus-Modus").click());
    expect(onFokus).toHaveBeenCalled();
    expect(ziel.querySelector('header [data-testid="version-marke"]')).not.toBeNull();
  });

  it("opens the feedback dialog from the header, with its shortcut in the tooltip", async () => {
    const anfrage = vi.fn();
    const weg = hoereFeedbackAnfragen(anfrage);
    await zeige("einstellungen");
    expect(knopf("Feedback").getAttribute("title")).toContain("Strg+Umschalt+M");
    await act(async () => knopf("Feedback").click());
    expect(anfrage).toHaveBeenCalledOnce();
    weg();
  });

  it("zeigt am Feedback-Knopf in der Kopfzeile einen dezenten Hinweis nur bei Rückfragen (FB2497)", async () => {
    await zeige("heute");
    const fb = () => ziel.querySelector<HTMLButtonElement>('button[data-aktion="feedback"]')!;
    expect(fb().hasAttribute("data-ungelesen")).toBe(false);
    expect(fb().querySelector(".feedback-antwort-punkt")).toBeNull();

    const routine = {
      id: "fb-head",
      titel: "Abstand zu knapp",
      art: null,
      erstellt: "2026-12-10T10:00:00+01:00",
      ansicht: "heute",
      status: "erledigt" as const,
      antwort: "Behoben in v0.8.46",
      antwort_am: "2026-12-11T09:00:00+01:00",
    };
    // A routine "done" answer makes no noise.
    await act(async () => setzeAntwortenFuerTest([routine]));
    expect(fb().hasAttribute("data-ungelesen")).toBe(false);
    expect(fb().querySelector(".feedback-antwort-punkt")).toBeNull();

    const eintrag = { ...routine, id: "fb-frage", antwort: "Welchen Abstand meinst du genau?" };
    await act(async () => setzeAntwortenFuerTest([routine, eintrag]));
    expect(fb().hasAttribute("data-ungelesen")).toBe(true);
    expect(fb().querySelector(".feedback-antwort-punkt")).not.toBeNull();
    expect(fb().getAttribute("aria-label")).toContain("1 Rückfrage");

    await act(async () => hakeAntwortAb(eintrag));
    expect(fb().hasAttribute("data-ungelesen")).toBe(false);
    expect(fb().querySelector(".feedback-antwort-punkt")).toBeNull();
  });

  it("opens area marking on right click on the top-right header feedback button (3088)", async () => {
    const anfrage = vi.fn();
    const weg = hoereFeedbackAnfragen(anfrage);
    await zeige("heute");
    const fb = ziel.querySelector<HTMLButtonElement>('[data-testid="feedback-symbol"]')!;
    await act(async () => fb.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
    expect(anfrage).toHaveBeenCalledWith({ markieren: true });
    weg();
  });

  it("Anti-Nerv-Badge: zeigt Badge am Feedback-Knopf oben rechts nur bei Entwickler AN und echten Rückfragen/Vorschauen (3088)", async () => {
    setzeEntwicklerModus(true);
    setzeDevBadgeFuerTest({
      gesamt: 0,
      offene_rueckfragen: 0,
      offene_vorschauen: 0,
      hat_hinweis: false,
      ausstehende_antworten: 4,
    });
    await zeige("heute");
    expect(ziel.querySelector('[data-testid="feedback-dev-badge"]')).toBeNull();

    await act(async () => {
      setzeDevBadgeFuerTest({
        gesamt: 2,
        offene_rueckfragen: 1,
        offene_vorschauen: 1,
        hat_hinweis: true,
        ausstehende_antworten: 0,
      });
    });
    const badge = ziel.querySelector('[data-testid="feedback-dev-badge"]');
    expect(badge?.textContent).toBe("2");
    const knopfEl = ziel.querySelector('[data-testid="feedback-symbol"]');
    expect(knopfEl?.getAttribute("aria-label")).toContain("1 Rückfrage");
    expect(knopfEl?.getAttribute("aria-label")).toContain("1 Vorschau");

    await act(async () => setzeEntwicklerModus(false));
    expect(ziel.querySelector('[data-testid="feedback-dev-badge"]')).toBeNull();
  });

  it("gives the focus back after a mouse click, a keyboard press stays on the place", async () => {
    await zeige("heute");
    const k = knopf("Cortex");
    act(() => k.focus());
    await act(async () => k.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 })));
    expect(onWaehle).toHaveBeenCalledWith("faecher");
    expect(document.activeElement).toBe(k);

    await act(async () => k.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })));
    expect(document.activeElement).not.toBe(k);
  });

  it("renders SyncZeichen with an SVG dot and portals SyncPopover to document.body", async () => {
    await zeige("heute");
    const syncKnopf = ziel.querySelector<HTMLButtonElement>('[data-testid="sync-zeichen"]')!;
    expect(syncKnopf.querySelector("svg.sync-punkt")).not.toBeNull();
    await act(async () => syncKnopf.click());
    const popover = document.body.querySelector<HTMLElement>('[data-testid="sync-popover"]')!;
    expect(popover).not.toBeNull();
    expect(ziel.querySelector("header")?.contains(popover)).toBe(false);
    expect(popover.parentElement).toBe(document.body);
  });

  it("centers the sync dot horizontally and vertically inside the narrow header button (FB2527)", async () => {
    const stil = document.createElement("style");
    stil.textContent =
      readFileSync("src/design/tokens.css", "utf8") +
      "\n" +
      readFileSync("src/design/base.css", "utf8") +
      "\n" +
      readFileSync("src/layout/layout.css", "utf8");
    document.head.appendChild(stil);
    try {
      await zeige("dateien");
      const syncKnopf = ziel.querySelector<HTMLButtonElement>('.kopf-rechts [data-testid="sync-zeichen"]')!;
      expect(syncKnopf).not.toBeNull();
      expect(syncKnopf.querySelector(".sync-text")).toBeNull();
      expect(syncKnopf.querySelector("svg.sync-punkt")).not.toBeNull();
      const cs = getComputedStyle(syncKnopf);
      expect(cs.display).toBe("flex");
      expect(cs.alignItems).toBe("center");
      expect(cs.justifyContent).toBe("center");
      expect(cs.paddingLeft).toBe("0px");
      expect(cs.paddingRight).toBe("0px");
    } finally {
      stil.remove();
    }
  });

  it("drops focus after mouse click on Wiederholen, Schluss für heute and Tafel schließen so Space belongs to the view (#1709)", async () => {
    await zeige("heute");
    await act(async () => tafelReiter.nimm({ art: "tafel", tafel: "A", titel: "Gitter" }));
    await zeige("tafel");
    for (const label of ["Karten wiederholen", "Schluss für heute", "Große Tafel schließen"]) {
      const btn = knopf(label);
      act(() => btn.focus());
      await act(async () => btn.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 })));
      expect(document.activeElement, `${label} keyboard`).toBe(btn);
      await act(async () => btn.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })));
      expect(document.activeElement, `${label} mouse`).not.toBe(btn);
    }
  });

  it("keeps .kopf-mitte in flex flow so minimized preparations cannot overlap the Glasbox pill (Karte 3495)", async () => {
    const css = readFileSync("src/layout/layout.css", "utf8");
    const stil = document.createElement("style");
    stil.textContent =
      readFileSync("src/design/tokens.css", "utf8") +
      "\n" +
      readFileSync("src/design/base.css", "utf8") +
      "\n" +
      css +
      "\n" +
      readFileSync("src/glassbox/pille.css", "utf8");
    document.head.appendChild(stil);
    try {
      setzeInspektorAktiv(true);
      await zeige("heute");
      const kopfMitte = ziel.querySelector<HTMLElement>(".kopf-mitte")!;
      const kopfRechts = ziel.querySelector<HTMLElement>(".kopf-rechts")!;
      const pille = ziel.querySelector<HTMLButtonElement>('[data-testid="glassbox-pille"]')!;
      expect(pille).not.toBeNull();
      expect(kopfRechts.contains(pille)).toBe(true);

      let id = "";
      act(() => {
        id = lektionFenster.oeffne({});
        lektionFenster.melde({ was: "Lektion", art: "laeuft" }, id);
        lektionFenster.setzeKlein(true, id);
      });

      const csMitte = getComputedStyle(kopfMitte);
      expect(csMitte.position).not.toBe("absolute");
      expect(csMitte.transform).not.toContain("translate");
      expect(csMitte.minWidth).toMatch(/^0(px)?$/);
      expect(csMitte.overflow).toBe("hidden");

      const csRechts = getComputedStyle(kopfRechts);
      expect(csRechts.flexGrow).toBe("0");
      expect(csRechts.flexShrink).toBe("0");

      // When .kopf-mitte holds a visible chip, it centers itself with margin auto and resets .kopf-rechts margin-left.
      expect(css).toMatch(/\.kopf-mitte:has\(> :not\(\.kopf-marken:empty\)\)\s*\+\s*\.kopf-rechts\s*\{[^}]*margin-left:\s*0/);

      act(() => lektionFenster.leere());
    } finally {
      stil.remove();
    }
  });

  it("keeps header.kopfzeile sticky at top and locks outer shell/document overflow (#3615)", async () => {
    const css = readFileSync("src/layout/layout.css", "utf8");
    const stil = document.createElement("style");
    stil.textContent =
      readFileSync("src/design/tokens.css", "utf8") +
      "\n" +
      readFileSync("src/design/notizbuch.css", "utf8") +
      "\n" +
      css;
    document.head.appendChild(stil);
    try {
      await zeige("dateien");
      const kopf = ziel.querySelector<HTMLElement>("header.kopfzeile")!;
      const csKopf = getComputedStyle(kopf);
      expect(csKopf.position).toBe("sticky");
      expect(csKopf.top).toMatch(/^0(px)?$/);
      expect(css).toMatch(/html:has\(\.shell\),\s*body:has\(\.shell\)\s*\{[^}]*overflow:\s*hidden;/);
      expect(css).toMatch(/\.shell\s*\{[^}]*height:\s*100%;[^}]*overflow:\s*hidden;/);
      expect(css).toMatch(/\.hauptbereich\s*\{[^}]*min-height:\s*0;[^}]*overflow:\s*auto;/);
    } finally {
      stil.remove();
    }
  });
});
