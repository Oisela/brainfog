// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tafelReiter } from "../buehne/tafelReiter";
import { setzeAntwortenFuerTest, setzeAntwortenZurueck } from "../feedback/antworten";
import { gruppiereVerlauf, ReiterLinks } from "./ReiterLinks";

const liste = vi.fn();
const oeffnen = vi.fn();
vi.mock("../brett/api", () => ({
  whiteboardsListe: () => liste(),
  whiteboardOeffnen: (id: string) => oeffnen(id),
  whiteboardLoeschen: async () => {},
  whiteboardUmbenennen: async () => {},
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const tafel = (id: string, titel: string, zuletzt: string) => ({ id, titel, zuletzt, cortex: "" });

describe("ReiterLinks (NO1, 8. 12.)", () => {
  let ziel: HTMLDivElement;
  let root: Root;
  const onWaehle = vi.fn();

  beforeEach(() => {
    // happy-dom's window is 1024 px wide; the rail starts open from 1280 px on.
    vi.spyOn(window, "matchMedia").mockImplementation((q: string) => ({ matches: false, media: q }) as MediaQueryList);
    tafelReiter.leere();
    localStorage.clear();
    onWaehle.mockClear();
    oeffnen.mockReset().mockImplementation(async (id: string) => ({ id, titel: id, elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] }));
    liste.mockResolvedValue([tafel("a", "Gitter", "2026-12-07"), tafel("b", "Fresnel", "2026-12-08")]);
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });
  afterEach(() => {
    setzeAntwortenZurueck();
    vi.restoreAllMocks();
    act(() => root.unmount());
    ziel.remove();
  });

  const zeige = (aktiv: "heute" | "tutor" | "dateien" | "tafel" | "einstellungen") =>
    act(async () => root.render(<ReiterLinks aktiv={aktiv} onWaehle={onWaehle} />));
  const eintraege = () => [...ziel.querySelectorAll(".reiter-verlauf-eintrag")].map((e) => e.textContent);
  const knopf = (name: string) => ziel.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;

  it("lists the history newest first, finds by search and opens an entry in the tutor", async () => {
    await zeige("tutor");
    expect(eintraege()).toEqual(["Fresnel", "Gitter"]);
    const suche = ziel.querySelector<HTMLInputElement>(".reiter-suche")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(suche, "git");
      suche.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(eintraege()).toEqual(["Gitter"]);
    await act(async () => ziel.querySelector<HTMLButtonElement>(".reiter-verlauf-eintrag")!.click());
    expect(onWaehle).toHaveBeenCalledWith("tutor");
    expect(oeffnen).toHaveBeenCalledWith("a");
  });

  it("counts only questions at the feedback button, not routine answers (FB2497)", async () => {
    await zeige("tutor");
    const fb = () => ziel.querySelector<HTMLButtonElement>('button[data-aktion="feedback"]')!;
    const routine = {
      id: "fb-r",
      titel: "Abstand zu knapp",
      art: null,
      erstellt: "2026-12-10T10:00:00+01:00",
      ansicht: "heute",
      status: "erledigt" as const,
      antwort: "Behoben in v0.8.46",
      antwort_am: "2026-12-11T09:00:00+01:00",
    };
    await act(async () => setzeAntwortenFuerTest([routine, { ...routine, id: "fb-r2" }]));
    expect(fb().hasAttribute("data-ungelesen")).toBe(false);
    expect(fb().querySelector(".feedback-antwort-punkt")).toBeNull();
    await act(async () => setzeAntwortenFuerTest([routine, { ...routine, id: "fb-q", antwort: "Welchen Abstand meinst du?" }]));
    expect(fb().hasAttribute("data-ungelesen")).toBe(true);
    expect(fb().getAttribute("aria-label")).toContain("1 Rückfrage");
    expect(fb().getAttribute("aria-label")).not.toContain("2 Rückfragen");
  });

  it("finds umlauts and ß typed plain or spelled out, and still what it found before", async () => {
    liste.mockResolvedValue([
      tafel("a", "Aktuelles", "2026-12-05"),
      tafel("b", "Wärmelehre", "2026-12-06"),
      tafel("c", "Größe und Einheit", "2026-12-07"),
      tafel("d", "Übung 3", "2026-12-08"),
    ]);
    await zeige("tutor");
    const alle = eintraege();
    expect(alle).toHaveLength(4);
    const feld = ziel.querySelector<HTMLInputElement>(".reiter-suche")!;
    const finde = async (suche: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, suche);
        feld.dispatchEvent(new Event("input", { bubbles: true }));
      });
      return eintraege();
    };
    for (const s of ["Übung", "ubung", " UEBUNG "]) expect(await finde(s), s).toEqual(["Übung 3"]);
    for (const s of ["größe", "grosse", "groesse"]) expect(await finde(s), s).toEqual(["Größe und Einheit"]);
    for (const s of ["warme", "waerme"]) expect(await finde(s), s).toEqual(["Wärmelehre"]);
    expect(await finde("ell")).toEqual(["Aktuelles"]);
    expect(await finde("xyz")).toEqual([]);
    expect(await finde(" ")).toEqual(alle);
  });

  it("puts pinned ones first", async () => {
    await zeige("tutor");
    await act(async () => knopf("Gitter anpinnen").click());
    expect([...ziel.querySelectorAll(".reiter-verlauf h3")].map((h) => h.textContent)).toEqual(["Angepinnt", "Zuletzt"]);
    expect(eintraege()).toEqual(["Gitter", "Fresnel"]);
  });

  it("folds per page (open by default on Tutor, folded on Home/Dateien) and keeps feedback and einstellungen at the bottom", async () => {
    await zeige("tutor");
    for (const name of ["Feedback", "Einstellungen"]) expect(knopf(name), name).not.toBeNull();
    expect(knopf("Bau")).toBeNull();
    expect(knopf("Schreiben")).toBeNull();
    await act(async () => knopf("Einstellungen").click());
    expect(onWaehle).toHaveBeenCalledWith("einstellungen");
    expect(ziel.querySelector(".reiter-verlauf-titel")?.textContent).toBe("Tutor-Verlauf");
    expect(ziel.querySelector("nav.reiter-links")?.getAttribute("aria-label")).toBe("Tutor-Verlauf");
    await act(async () => knopf("Tutor-Verlauf einklappen").click());
    expect(ziel.querySelector(".reiter-links.reiter-zu")).not.toBeNull();
    expect(ziel.querySelector("nav.reiter-links")?.getAttribute("aria-label")).toBe("Tutor-Verlauf");
    // Folded, only the slim unfold tab stays in the rail (workshop signs move back into the header).
    expect(ziel.querySelector(".reiter-unten")).toBeNull();
    // Home & Dateien start collapsed by default until unfolded.
    await zeige("heute");
    expect(ziel.querySelector(".reiter-links.reiter-zu")).not.toBeNull();
    await act(async () => knopf("Tutor-Verlauf ausklappen").click());
    expect(ziel.querySelector(".reiter-links.reiter-zu")).toBeNull();
    await zeige("dateien");
    expect(ziel.querySelector(".reiter-links.reiter-zu")).not.toBeNull();
  });

  it("starts folded on a narrow window until he opens it", async () => {
    vi.mocked(window.matchMedia).mockImplementation((q: string) => ({ matches: q.includes("max-width"), media: q }) as MediaQueryList);
    await zeige("tutor");
    expect(ziel.querySelector(".reiter-links.reiter-zu")).not.toBeNull();
    await act(async () => knopf("Tutor-Verlauf ausklappen").click());
    expect(ziel.querySelector(".reiter-links.reiter-zu")).toBeNull();
  });

  it("keeps the collapsed unfold tab at least 24 px wide and clears the Dateien tree in every density", () => {
    const css = readFileSync("src/layout/reiter-links.css", "utf8");
    const breite = css.match(/--reiter-klapp-breite:\s*(\d+)px/);
    expect(breite, "--reiter-klapp-breite").not.toBeNull();
    expect(Number(breite![1])).toBeGreaterThanOrEqual(24);
    expect(css).toContain("padding-left: calc(var(--reiter-klapp-breite) + var(--s2));");
    expect(css).toMatch(
      /\.shell:has\(>\s*\.reiter-links\.reiter-zu\)\s+\.ansicht\.fach-ansicht\s*\{[^}]*padding-left:\s*max\(var\(--seite-rand\),\s*calc\(var\(--reiter-klapp-breite\)\s*\+\s*var\(--s2\)\)\);/,
    );
    expect(css).toMatch(
      /\.shell:has\(>\s*\.hans-unten\.hans-seite\.hans-spalte-zu:not\(\.hans-links\)\)\s+\.ansicht\.fach-ansicht\s*\{[^}]*--reiter-klapp-breite:\s*24px;[^}]*padding-right:\s*max\(var\(--seite-rand\),\s*calc\(var\(--reiter-klapp-breite\)\s*\+\s*var\(--s2\)\)\);/,
    );
  });

  it("keeps the history rail open by default on Tafel, preserves Tutor's fold state on a stage tafel, and clears Einstellungen's active mark (AT1669)", async () => {
    await zeige("tafel");
    expect(ziel.querySelector(".reiter-links.reiter-zu")).toBeNull();
    expect(eintraege()).toEqual(["Fresnel", "Gitter"]);

    // On Tutor, a user-collapsed rail stays collapsed when a stage tafel opens instead of flapping.
    await zeige("tutor");
    expect(ziel.querySelector(".reiter-links.reiter-zu")).toBeNull();
    await act(async () => knopf("Tutor-Verlauf einklappen").click());
    expect(ziel.querySelector(".reiter-links.reiter-zu")).not.toBeNull();
    await act(async () => {
      tafelReiter.nimm({ art: "tafel", tafel: "T1", titel: "Gitter" });
      tafelReiter.setzeOffen(true);
    });
    expect(ziel.querySelector(".reiter-links.reiter-zu")).not.toBeNull();

    // On Einstellungen (expanded), opening a large tafel clears Einstellungen's active mark.
    await act(async () => tafelReiter.setzeOffen(false));
    await zeige("einstellungen");
    await act(async () => knopf("Tutor-Verlauf ausklappen").click());
    expect(knopf("Einstellungen").getAttribute("aria-current")).toBe("page");
    await act(async () => tafelReiter.setzeOffen(true));
    expect(knopf("Einstellungen").getAttribute("aria-current")).toBeNull();
  });

  it("clamps the history right-click menu inside the viewport when triggered near the bottom edge (#1704)", async () => {
    const origW = Object.getOwnPropertyDescriptor(window, "innerWidth");
    const origH = Object.getOwnPropertyDescriptor(window, "innerHeight");
    const origRect = HTMLElement.prototype.getBoundingClientRect;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 900 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 700 });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList?.contains("explorer-kontext")) {
        return { x: 0, y: 0, left: 0, top: 0, right: 180, bottom: 200, width: 180, height: 200, toJSON: () => ({}) } as DOMRect;
      }
      return origRect.call(this);
    });

    try {
      await zeige("tutor");
      const eintrag = ziel.querySelector<HTMLButtonElement>(".reiter-verlauf-eintrag")!;
      await act(async () => {
        eintrag.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 820, clientY: 660 }));
      });
      const menue = ziel.querySelector<HTMLElement>(".explorer-kontext")!;
      expect(menue).not.toBeNull();
      expect(Number.parseFloat(menue.style.top)).toBe(660 - 200);
      expect(Number.parseFloat(menue.style.top) + 200).toBeLessThanOrEqual(700 - 8);
      expect(Number.parseFloat(menue.style.left)).toBe(900 - 180 - 8);
    } finally {
      vi.restoreAllMocks();
      if (origW) Object.defineProperty(window, "innerWidth", origW);
      if (origH) Object.defineProperty(window, "innerHeight", origH);
    }
  });

  it("filters, pins, sorts, and groups history stably without mutating input (#2642)", () => {
    const items = [
      { id: "1", titel: "Quanten", zuletzt: "2026-12-09", cortex: "Physik" },
      { id: "2", titel: "Freie Skizze", zuletzt: "2026-12-08", cortex: "" },
      { id: "3", titel: "Optik Gitter", zuletzt: "2026-12-07", cortex: "Optik" },
      { id: "4", titel: "Quanten Spin", zuletzt: "2026-12-06", cortex: "Physik" },
    ];
    const snapshot = items.map((x) => x.id);

    // Pinned first, then Cortex groups alphabetically with "Frei" last.
    const nachCortex = gruppiereVerlauf(items, new Set(["3"]), "", false, true, "de");
    expect(nachCortex.map(([g, l]) => [g, l.map((w) => w.id)])).toEqual([
      ["Angepinnt", ["3"]],
      ["Physik", ["1", "4"]],
      ["Frei", ["2"]],
    ]);

    // Oldest first + search query preserves input array order and filters case-insensitively.
    const gefiltert = gruppiereVerlauf(items, new Set(), "quanten", true, false, "de");
    expect(gefiltert.map(([g, l]) => [g, l.map((w) => w.id)])).toEqual([["", ["4", "1"]]]);
    expect(items.map((x) => x.id)).toEqual(snapshot);
  });

  it("clears tutor history search on Escape and stops propagation only while non-empty", async () => {
    const elternEsc = vi.fn();
    document.body.addEventListener("keydown", elternEsc);
    try {
      await zeige("tutor");
      const feld = ziel.querySelector<HTMLInputElement>("input.reiter-suche")!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, "Optik");
        feld.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(feld.value).toBe("Optik");

      await act(async () => {
        feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(feld.value).toBe("");
      expect(elternEsc).not.toHaveBeenCalled();

      await act(async () => {
        feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(elternEsc).toHaveBeenCalledTimes(1);
    } finally {
      document.body.removeEventListener("keydown", elternEsc);
    }
  });
});
