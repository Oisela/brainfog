// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { Whiteboard } from "../../../typen/Whiteboard";
import {
  CortexKachelUebersicht,
  SUCHE_ENTPRELL_MS,
  eintraegeAusBloecken,
  filtereKacheln,
  gruppiereKacheln,
  kachelVorschauTeile,
  letzterStand,
  sortiereGruppen,
  type CortexKachelEintrag,
} from "./CortexKachelUebersicht";
import { FachThemen } from "./FachThemen";
import type { ThemenBlock } from "./fachApi";

async function zeige(el: React.ReactElement) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  const root = createRoot(wurzel);
  await act(async () => root.render(el));
  return {
    wurzel,
    weg: async () => {
      await act(async () => root.unmount());
      wurzel.remove();
    },
  };
}

async function tippe(feld: HTMLInputElement, text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, text);
    feld.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function taste(el: HTMLElement, key: string) {
  await act(async () => {
    el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
}

async function warte(ms: number) {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
}

const BEISPIEL_EINTRAEGE: CortexKachelEintrag[] = [
  {
    id: "wb-1",
    titel: "Brechung an Linsen",
    art: "whiteboard",
    gruppe: "Geometrische Optik",
    hinweis: "optik/linsen",
    zuletzt: "2026-12-10T14:30:00Z",
    vorschau: ["Skizze", "Formel: 1/f", "Notiz", "Aufgabe 2", "Herleitung"],
  },
  {
    id: "th-1",
    titel: "Linsengleichung",
    art: "thema",
    gruppe: "Geometrische Optik",
    hinweis: "sitzt (allein)",
  },
  {
    id: "wb-2",
    titel: "Blatt 3 – Interferenz",
    art: "whiteboard",
    gruppe: "Übungsblätter",
    hinweis: "optik/blaetter",
    zuletzt: "2026-12-18T09:15:00Z",
    vorschau: ["Doppelspalt", "Gitter"],
  },
  {
    id: "wb-3",
    titel: "Spickzettel Skizze",
    art: "whiteboard",
    gruppe: "   ",
    zuletzt: "2026-12-05T08:00:00Z",
  },
];

describe("CortexKachelUebersicht pure helpers", () => {
  it("groups entries in insertion order and uses fallback for blank groups", () => {
    const gruppen = gruppiereKacheln(BEISPIEL_EINTRAEGE);
    expect(gruppen.map((g) => g.name)).toEqual(["Geometrische Optik", "Übungsblätter", "Ohne Gruppe"]);
    expect(gruppen[0].eintraege.map((e) => e.id)).toEqual(["wb-1", "th-1"]);
    expect(gruppen[1].eintraege.map((e) => e.id)).toEqual(["wb-2"]);
    expect(gruppen[2].eintraege.map((e) => e.id)).toEqual(["wb-3"]);
  });

  it("filters case-insensitively by title and by group name (including fallback group)", () => {
    expect(filtereKacheln(BEISPIEL_EINTRAEGE, "  ")).toHaveLength(4);
    expect(filtereKacheln(BEISPIEL_EINTRAEGE, "interferenz").map((e) => e.id)).toEqual(["wb-2"]);
    expect(filtereKacheln(BEISPIEL_EINTRAEGE, "GEOMETRISCHE").map((e) => e.id)).toEqual(["wb-1", "th-1"]);
    expect(filtereKacheln(BEISPIEL_EINTRAEGE, "ohne gruppe").map((e) => e.id)).toEqual(["wb-3"]);
    expect(filtereKacheln(BEISPIEL_EINTRAEGE, "ungrouped", "Ungrouped").map((e) => e.id)).toEqual(["wb-3"]);
    expect(filtereKacheln(BEISPIEL_EINTRAEGE, "nicht-vorhanden")).toEqual([]);
  });

  it("filters tiles across umlauts (ä/ö/ü) and ß in titles and group names", () => {
    const eintraege: CortexKachelEintrag[] = [
      ...BEISPIEL_EINTRAEGE,
      { id: "wb-4", titel: "Wärmeleitung & Größenordnung", art: "whiteboard", gruppe: "Strömungslehre" },
      { id: "th-2", titel: "Maßtheorie", art: "thema", gruppe: "Lösungswege" },
    ];
    expect(filtereKacheln(eintraege, "ubungsblatter").map((e) => e.id)).toEqual(["wb-2"]);
    expect(filtereKacheln(eintraege, "warmeleitung").map((e) => e.id)).toEqual(["wb-4"]);
    expect(filtereKacheln(eintraege, "grossenordnung").map((e) => e.id)).toEqual(["wb-4"]);
    expect(filtereKacheln(eintraege, "stromung").map((e) => e.id)).toEqual(["wb-4"]);
    expect(filtereKacheln(eintraege, "masstheorie").map((e) => e.id)).toEqual(["th-2"]);
    expect(filtereKacheln(eintraege, "losungswege").map((e) => e.id)).toEqual(["th-2"]);
  });

  it("filters tiles with umlaut digraphs (ae/oe/ue) and keeps plain substring matches like ell in Aktuell", () => {
    const eintraege: CortexKachelEintrag[] = [
      ...BEISPIEL_EINTRAEGE,
      { id: "wb-4", titel: "Wärmeleitung & Größenordnung", art: "whiteboard", gruppe: "Stöße" },
      { id: "th-2", titel: "Prof. Müller", art: "thema", gruppe: "Aktuell" },
    ];
    expect(filtereKacheln(eintraege, "waerme").map((e) => e.id)).toEqual(["wb-4"]);
    expect(filtereKacheln(eintraege, "groesse").map((e) => e.id)).toEqual(["wb-4"]);
    expect(filtereKacheln(eintraege, "uebung").map((e) => e.id)).toEqual(["wb-2"]);
    expect(filtereKacheln(eintraege, "mueller").map((e) => e.id)).toEqual(["th-2"]);
    expect(filtereKacheln(eintraege, "stoesse").map((e) => e.id)).toEqual(["wb-4"]);
    expect(filtereKacheln(eintraege, "ell").map((e) => e.id)).toEqual(["th-2"]);
  });

  it("determines the newest formatted date across entries", () => {
    expect(letzterStand(BEISPIEL_EINTRAEGE)).toBe("18. 12. 2026");
    expect(letzterStand([{ id: "th-1", titel: "A", art: "thema", gruppe: "G" }])).toBeNull();
  });

  it("sorts groups and entries deterministically for all 3 modes with stable tie-breakers", () => {
    const gruppen = gruppiereKacheln(BEISPIEL_EINTRAEGE);

    const nachZuletzt = sortiereGruppen(gruppen, "zuletzt", "de");
    expect(nachZuletzt.map((g) => g.name)).toEqual(["Übungsblätter", "Geometrische Optik", "Ohne Gruppe"]);
    expect(nachZuletzt[1].eintraege.map((e) => e.id)).toEqual(["wb-1", "th-1"]);

    const nachName = sortiereGruppen(gruppen, "name", "de");
    expect(nachName.map((g) => g.name)).toEqual(["Geometrische Optik", "Ohne Gruppe", "Übungsblätter"]);
    expect(nachName[0].eintraege.map((e) => e.id)).toEqual(["wb-1", "th-1"]);

    const nachAnzahl = sortiereGruppen(gruppen, "anzahl", "de");
    expect(nachAnzahl.map((g) => g.name)).toEqual(["Geometrische Optik", "Übungsblätter", "Ohne Gruppe"]);
    expect(nachAnzahl[0].eintraege.map((e) => e.id)).toEqual(["wb-1", "th-1"]);

    // Tie-breaker within a group when sorting by tile count: higher count first, then newest, then title.
    const gleich = gruppiereKacheln([
      { id: "a", titel: "Beta", art: "whiteboard", gruppe: "G", kachelAnzahl: 2, zuletzt: "2026-12-01T10:00:00Z" },
      { id: "b", titel: "Alpha", art: "whiteboard", gruppe: "G", kachelAnzahl: 2, zuletzt: "2026-12-01T10:00:00Z" },
      { id: "c", titel: "Gamma", art: "whiteboard", gruppe: "G", kachelAnzahl: 5 },
    ]);
    expect(sortiereGruppen(gleich, "anzahl", "de")[0].eintraege.map((e) => e.id)).toEqual(["c", "b", "a"]);
  });

  it("computes compact preview parts with +N overflow cap and trims blanks", () => {
    expect(kachelVorschauTeile(undefined)).toEqual({ sichtbar: [], rest: 0 });
    expect(kachelVorschauTeile(["  ", ""])).toEqual({ sichtbar: [], rest: 0 });
    expect(kachelVorschauTeile(["Skizze", "Formel"])).toEqual({ sichtbar: ["Skizze", "Formel"], rest: 0 });
    expect(kachelVorschauTeile(["A", "B", "C", "D", "E"])).toEqual({ sichtbar: ["A", "B", "C"], rest: 2 });
    expect(kachelVorschauTeile(["A", "B"], 6)).toEqual({ sichtbar: ["A", "B"], rest: 4 });
  });

  it("builds read-only entries from ThemenBlock and Whiteboard arrays without duplicates", () => {
    const bloecke: ThemenBlock[] = [
      {
        id: "t-1",
        titel: "Brewster-Winkel",
        kapitel: 1,
        kapitel_titel: "Polarisation",
        nr: "1.1",
        stand: "mit_hilfe",
        kaestchen: "mit_hilfe",
        aufgaben: [],
        skript: [],
        whiteboards: [{ id: "wb-a", titel: "Polarisation Skizze", ordner: "optik/pol" }],
        karten: 2,
      },
    ];
    const whiteboards: Whiteboard[] = [
      { id: "wb-a", titel: "Polarisation Skizze", cortex: "Optik", zuletzt: "2026-12-19T12:00:00Z" },
      { id: "wb-b", titel: "Übungsblatt 4", cortex: "Optik", zuletzt: "2026-12-20T16:00:00Z" },
    ];

    const eintraege = eintraegeAusBloecken(bloecke, whiteboards);
    expect(eintraege).toEqual([
      {
        id: "t-1",
        titel: "Brewster-Winkel",
        art: "thema",
        gruppe: "1 · Polarisation",
        hinweis: "mit Hilfe",
      },
      {
        id: "wb-a",
        titel: "Polarisation Skizze",
        art: "whiteboard",
        gruppe: "1 · Polarisation",
        hinweis: "optik/pol",
        zuletzt: "2026-12-19T12:00:00Z",
      },
      {
        id: "wb-b",
        titel: "Übungsblatt 4",
        art: "whiteboard",
        gruppe: "Weitere Whiteboards",
        zuletzt: "2026-12-20T16:00:00Z",
      },
    ]);
  });
});

describe("CortexKachelUebersicht component", () => {
  it("renders grouped tiles sorted by last updated by default, with tooltips and onAuswahl", async () => {
    const onAuswahl = vi.fn();
    const { wurzel, weg } = await zeige(
      <CortexKachelUebersicht cortexTitel="Optik" eintraege={BEISPIEL_EINTRAEGE} onAuswahl={onAuswahl} />,
    );

    const gruppen = [...wurzel.querySelectorAll('[data-testid="cortex-kachel-gruppe"]')];
    expect(gruppen).toHaveLength(3);
    expect(gruppen.map((g) => g.getAttribute("aria-label"))).toEqual([
      "Übungsblätter",
      "Geometrische Optik",
      "Ohne Gruppe",
    ]);

    const status = wurzel.querySelector('[data-testid="cortex-kachel-status"]')!.textContent ?? "";
    expect(status).toContain("4 Kacheln");
    expect(status).toContain("Letzter Stand: 18. 12. 2026");

    // Every button exposes both aria-label and non-empty title tooltip.
    for (const btn of wurzel.querySelectorAll("button")) {
      expect(btn.getAttribute("aria-label")?.trim()).toBeTruthy();
      expect(btn.getAttribute("title")?.trim()).toBeTruthy();
    }

    const kachel = wurzel.querySelector<HTMLButtonElement>('[data-testid="cortex-kachel-wb-2"]')!;
    await act(async () => kachel.click());
    expect(onAuswahl).toHaveBeenCalledTimes(1);
    expect(onAuswahl).toHaveBeenCalledWith(BEISPIEL_EINTRAEGE[2]);

    await weg();
  });

  it("filters by group chips (including fallback group) and combines cleanly with quick filter", async () => {
    vi.useFakeTimers();
    try {
      const { wurzel, weg } = await zeige(
        <CortexKachelUebersicht eintraege={BEISPIEL_EINTRAEGE} onAuswahl={() => {}} />,
      );

      const chipAlle = wurzel.querySelector<HTMLButtonElement>('[data-testid="cortex-kachel-chip-alle"]')!;
      expect(chipAlle.getAttribute("aria-pressed")).toBe("true");

      const chipOptik = wurzel.querySelector<HTMLButtonElement>('[data-gruppe="Geometrische Optik"]')!;
      const chipOhne = wurzel.querySelector<HTMLButtonElement>('[data-gruppe="Ohne Gruppe"]')!;
      expect(chipOptik).not.toBeNull();
      expect(chipOhne).not.toBeNull();

      // Select group chip "Geometrische Optik"
      await act(async () => chipOptik.click());
      expect(chipOptik.getAttribute("aria-pressed")).toBe("true");
      expect(chipAlle.getAttribute("aria-pressed")).toBe("false");
      expect(wurzel.querySelectorAll('[data-testid="cortex-kachel-gruppe"]')).toHaveLength(1);
      expect(wurzel.querySelector('[data-testid="cortex-kachel-wb-1"]')).not.toBeNull();
      expect(wurzel.querySelector('[data-testid="cortex-kachel-th-1"]')).not.toBeNull();
      expect(wurzel.querySelector('[data-testid="cortex-kachel-wb-2"]')).toBeNull();
      expect(wurzel.querySelector('[data-testid="cortex-kachel-status"]')!.textContent).toContain("2 von 4 Kacheln");

      // Combine with debounced quick filter
      const feld = wurzel.querySelector<HTMLInputElement>('[data-testid="cortex-kachel-filter"]')!;
      await tippe(feld, "linsengleichung");
      await warte(SUCHE_ENTPRELL_MS);
      expect(wurzel.querySelector('[data-testid="cortex-kachel-th-1"]')).not.toBeNull();
      expect(wurzel.querySelector('[data-testid="cortex-kachel-wb-1"]')).toBeNull();
      expect(wurzel.querySelector('[data-testid="cortex-kachel-status"]')!.textContent).toContain("1 von 4 Kacheln");

      // Combined filter with no match -> empty state reset restores both search and group immediately & keeps focus
      await tippe(feld, "interferenz");
      await warte(SUCHE_ENTPRELL_MS);
      expect(wurzel.querySelector('[data-testid="cortex-kachel-keine-treffer"]')).not.toBeNull();
      const resetLeer = wurzel.querySelector<HTMLButtonElement>('[data-testid="cortex-kachel-filter-reset-leer"]')!;
      await act(async () => resetLeer.click());
      expect(feld.value).toBe("");
      expect(document.activeElement).toBe(feld);
      expect(chipAlle.getAttribute("aria-pressed")).toBe("true");
      expect(wurzel.querySelectorAll('[data-testid="cortex-kachel-gruppe"]')).toHaveLength(3);

      // Fallback group chip works directly
      await act(async () => chipOhne.click());
      expect(wurzel.querySelectorAll('[data-testid="cortex-kachel-gruppe"]')).toHaveLength(1);
      expect(wurzel.querySelector('[data-testid="cortex-kachel-wb-3"]')).not.toBeNull();

      await weg();
    } finally {
      vi.useRealTimers();
    }
  });

  it("switches between all 3 sort modes (zuletzt, name, anzahl)", async () => {
    const { wurzel, weg } = await zeige(
      <CortexKachelUebersicht eintraege={BEISPIEL_EINTRAEGE} onAuswahl={() => {}} />,
    );

    const sortZuletzt = wurzel.querySelector<HTMLButtonElement>('[data-testid="cortex-kachel-sort-zuletzt"]')!;
    const sortName = wurzel.querySelector<HTMLButtonElement>('[data-testid="cortex-kachel-sort-name"]')!;
    const sortAnzahl = wurzel.querySelector<HTMLButtonElement>('[data-testid="cortex-kachel-sort-anzahl"]')!;

    const gruppenNamen = () =>
      [...wurzel.querySelectorAll('[data-testid="cortex-kachel-gruppe"]')].map((g) => g.getAttribute("aria-label"));

    expect(sortZuletzt.getAttribute("aria-pressed")).toBe("true");
    expect(gruppenNamen()).toEqual(["Übungsblätter", "Geometrische Optik", "Ohne Gruppe"]);

    await act(async () => sortName.click());
    expect(sortName.getAttribute("aria-pressed")).toBe("true");
    expect(sortZuletzt.getAttribute("aria-pressed")).toBe("false");
    expect(gruppenNamen()).toEqual(["Geometrische Optik", "Ohne Gruppe", "Übungsblätter"]);

    await act(async () => sortAnzahl.click());
    expect(sortAnzahl.getAttribute("aria-pressed")).toBe("true");
    expect(gruppenNamen()).toEqual(["Geometrische Optik", "Übungsblätter", "Ohne Gruppe"]);

    await weg();
  });

  it("renders compact tile previews with +N overflow badge and omits preview when absent", async () => {
    const { wurzel, weg } = await zeige(
      <CortexKachelUebersicht eintraege={BEISPIEL_EINTRAEGE} onAuswahl={() => {}} />,
    );

    // wb-1 has 5 preview items -> 3 chips + "+2"
    const vorschau1 = wurzel.querySelector('[data-testid="cortex-kachel-vorschau-wb-1"]')!;
    expect(vorschau1).not.toBeNull();
    expect(vorschau1.querySelectorAll(".cortex-kachel-vorschau-chip")).toHaveLength(3);
    expect(wurzel.querySelector('[data-testid="cortex-kachel-vorschau-rest-wb-1"]')!.textContent).toBe("+2");

    // wb-2 has 2 preview items -> 2 chips, no overflow badge
    const vorschau2 = wurzel.querySelector('[data-testid="cortex-kachel-vorschau-wb-2"]')!;
    expect(vorschau2).not.toBeNull();
    expect(vorschau2.querySelectorAll(".cortex-kachel-vorschau-chip")).toHaveLength(2);
    expect(wurzel.querySelector('[data-testid="cortex-kachel-vorschau-rest-wb-2"]')).toBeNull();

    // wb-3 has no preview -> no preview container
    expect(wurzel.querySelector('[data-testid="cortex-kachel-vorschau-wb-3"]')).toBeNull();

    await weg();
  });

  it("supports keyboard navigation on group chips (Arrow keys, Home/End, Enter/Space)", async () => {
    const { wurzel, weg } = await zeige(
      <CortexKachelUebersicht eintraege={BEISPIEL_EINTRAEGE} onAuswahl={() => {}} />,
    );

    const chips = [...wurzel.querySelectorAll<HTMLButtonElement>('[data-testid="cortex-kachel-chips"] button')];
    expect(chips).toHaveLength(4); // Alle + 3 groups

    chips[0].focus();
    expect(document.activeElement).toBe(chips[0]);

    await taste(chips[0], "ArrowRight");
    expect(document.activeElement).toBe(chips[1]);

    await taste(chips[1], "Enter");
    expect(chips[1].getAttribute("aria-pressed")).toBe("true");
    expect(wurzel.querySelectorAll('[data-testid="cortex-kachel-gruppe"]')).toHaveLength(1);

    await taste(chips[1], "End");
    expect(document.activeElement).toBe(chips[3]);

    await taste(chips[3], " ");
    expect(chips[3].getAttribute("aria-pressed")).toBe("true");
    expect(wurzel.querySelector('[data-testid="cortex-kachel-wb-3"]')).not.toBeNull();

    await taste(chips[3], "Home");
    expect(document.activeElement).toBe(chips[0]);

    await taste(chips[0], "ArrowLeft");
    expect(document.activeElement).toBe(chips[3]);

    await weg();
  });

  it("filters by title and group (case-insensitive) after debounce and shows empty filter state with reset", async () => {
    vi.useFakeTimers();
    try {
      const onAuswahl = vi.fn();
      const { wurzel, weg } = await zeige(
        <CortexKachelUebersicht eintraege={BEISPIEL_EINTRAEGE} onAuswahl={onAuswahl} />,
      );

      const feld = wurzel.querySelector<HTMLInputElement>('[data-testid="cortex-kachel-filter"]')!;
      await tippe(feld, "ÜBUNGSBLÄTTER");
      await warte(SUCHE_ENTPRELL_MS);
      expect(
        wurzel.querySelectorAll('[data-testid^="cortex-kachel-wb-"], [data-testid^="cortex-kachel-th-"]'),
      ).toHaveLength(1);
      expect(wurzel.querySelector('[data-testid="cortex-kachel-status"]')!.textContent).toContain("1 von 4 Kacheln");

      await tippe(feld, "linsengleichung");
      await warte(SUCHE_ENTPRELL_MS);
      expect(wurzel.querySelector('[data-testid="cortex-kachel-th-1"]')).not.toBeNull();
      expect(wurzel.querySelector('[data-testid="cortex-kachel-wb-2"]')).toBeNull();

      await tippe(feld, "ohne gruppe");
      await warte(SUCHE_ENTPRELL_MS);
      expect(wurzel.querySelector('[data-testid="cortex-kachel-wb-3"]')).not.toBeNull();
      expect(wurzel.querySelector('[data-testid="cortex-kachel-th-1"]')).toBeNull();

      await tippe(feld, "unbekanntes-thema");
      await warte(SUCHE_ENTPRELL_MS);
      const leer = wurzel.querySelector('[data-testid="cortex-kachel-keine-treffer"]')!;
      expect(leer.textContent).toContain("Keine Treffer");

      // Reset button restores all tiles immediately, keeps focus on search input, and carries tooltip attributes.
      const reset = wurzel.querySelector<HTMLButtonElement>('[data-testid="cortex-kachel-filter-reset"]')!;
      expect(reset.getAttribute("title")?.trim()).toBeTruthy();
      expect(reset.getAttribute("aria-label")?.trim()).toBeTruthy();
      await act(async () => reset.click());
      expect(feld.value).toBe("");
      expect(document.activeElement).toBe(feld);
      expect(wurzel.querySelectorAll('[data-testid="cortex-kachel-gruppe"]')).toHaveLength(3);

      await weg();
    } finally {
      vi.useRealTimers();
    }
  });

  it("debounces rapid search input and only applies the latest query after the delay", async () => {
    vi.useFakeTimers();
    try {
      const { wurzel, weg } = await zeige(
        <CortexKachelUebersicht eintraege={BEISPIEL_EINTRAEGE} onAuswahl={() => {}} />,
      );
      const feld = wurzel.querySelector<HTMLInputElement>('[data-testid="cortex-kachel-filter"]')!;
      const kachelAnzahl = () =>
        wurzel.querySelectorAll('[data-testid^="cortex-kachel-wb-"], [data-testid^="cortex-kachel-th-"]').length;

      await tippe(feld, "inter");
      await warte(SUCHE_ENTPRELL_MS - 30);
      // Still unfiltered before debounce settles
      expect(kachelAnzahl()).toBe(4);

      // Typing again resets the debounce timer
      await tippe(feld, "linsengleichung");
      await warte(SUCHE_ENTPRELL_MS - 30);
      expect(kachelAnzahl()).toBe(4);

      await warte(30);
      expect(kachelAnzahl()).toBe(1);
      expect(wurzel.querySelector('[data-testid="cortex-kachel-th-1"]')).not.toBeNull();

      await weg();
    } finally {
      vi.useRealTimers();
    }
  });

  it("cleans up pending debounce timer on unmount without errors", async () => {
    vi.useFakeTimers();
    try {
      const clearSpy = vi.spyOn(window, "clearTimeout");
      const { wurzel, weg } = await zeige(
        <CortexKachelUebersicht eintraege={BEISPIEL_EINTRAEGE} onAuswahl={() => {}} />,
      );
      const feld = wurzel.querySelector<HTMLInputElement>('[data-testid="cortex-kachel-filter"]')!;

      await tippe(feld, "interferenz");
      expect(vi.getTimerCount()).toBeGreaterThan(0);

      await weg();
      expect(clearSpy).toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
      await warte(SUCHE_ENTPRELL_MS * 2);

      clearSpy.mockRestore();
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears search immediately on Escape without bubbling when text exists, keeps focus, and bubbles when empty", async () => {
    vi.useFakeTimers();
    try {
      const parentEsc = vi.fn();
      const { wurzel, weg } = await zeige(
        <div onKeyDown={(e) => e.key === "Escape" && parentEsc()}>
          <CortexKachelUebersicht eintraege={BEISPIEL_EINTRAEGE} onAuswahl={() => {}} />
        </div>,
      );

      const feld = wurzel.querySelector<HTMLInputElement>('[data-testid="cortex-kachel-filter"]')!;
      feld.focus();
      expect(document.activeElement).toBe(feld);

      // Filter down to 1 tile, then press Escape: clears immediately, does not bubble, keeps focus
      await tippe(feld, "interferenz");
      await warte(SUCHE_ENTPRELL_MS);
      expect(wurzel.querySelectorAll('[data-testid="cortex-kachel-gruppe"]')).toHaveLength(1);

      await taste(feld, "Escape");
      expect(feld.value).toBe("");
      expect(document.activeElement).toBe(feld);
      expect(parentEsc).not.toHaveBeenCalled();
      expect(wurzel.querySelectorAll('[data-testid="cortex-kachel-gruppe"]')).toHaveLength(3);

      // Escape while a debounce timer is still pending cancels it cleanly
      await tippe(feld, "unbekannt");
      await taste(feld, "Escape");
      await warte(SUCHE_ENTPRELL_MS);
      expect(feld.value).toBe("");
      expect(parentEsc).not.toHaveBeenCalled();
      expect(wurzel.querySelector('[data-testid="cortex-kachel-keine-treffer"]')).toBeNull();
      expect(wurzel.querySelectorAll('[data-testid="cortex-kachel-gruppe"]')).toHaveLength(3);

      // When search is already empty, Escape bubbles to parent views
      await taste(feld, "Escape");
      expect(parentEsc).toHaveBeenCalledTimes(1);

      await weg();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps Escape from native window listeners while clearing the search, and leaves it to a running IME (Karte 2885)", async () => {
    const { wurzel, weg } = await zeige(<CortexKachelUebersicht eintraege={BEISPIEL_EINTRAEGE} onAuswahl={() => {}} />);
    const feld = wurzel.querySelector<HTMLInputElement>('[data-testid="cortex-kachel-filter"]')!;
    const esc = async (ime: KeyboardEventInit = {}) => {
      const e = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...ime });
      await act(async () => void feld.dispatchEvent(e));
      return e;
    };
    const fenster = vi.fn();
    window.addEventListener("keydown", fenster);
    try {
      await tippe(feld, "interferenz");
      for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
        expect((await esc(ime)).defaultPrevented).toBe(false);
        expect(feld.value).toBe("interferenz");
      }
      expect(fenster).not.toHaveBeenCalled();
      // Other keys of the composition still travel on.
      await esc({ key: "Enter", isComposing: true });
      expect(fenster).toHaveBeenCalledTimes(1);
      fenster.mockClear();

      expect((await esc()).defaultPrevented).toBe(true);
      expect(feld.value).toBe("");
      expect(fenster).not.toHaveBeenCalled();

      expect((await esc()).defaultPrevented).toBe(false);
      expect(fenster).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("keydown", fenster);
      await weg();
    }
  });

  it("shows calm empty state when the cortex has no entries yet", async () => {
    const { wurzel, weg } = await zeige(<CortexKachelUebersicht eintraege={[]} onAuswahl={() => {}} />);
    expect(wurzel.querySelector('[data-testid="cortex-kachel-leer"]')!.textContent).toContain("Noch keine Whiteboards");
    expect(wurzel.querySelector('[data-testid="cortex-kachel-filter"]')).toBeNull();
    expect(wurzel.querySelector('[data-testid="cortex-kachel-chips"]')).toBeNull();
    expect(wurzel.querySelector('[data-testid="cortex-kachel-sortierung"]')).toBeNull();
    await weg();
  });

  it("integrates into FachThemen only when onWhiteboard is provided (no dead buttons)", async () => {
    const onWhiteboard = vi.fn();
    const bloecke: ThemenBlock[] = [
      {
        id: "t-optik",
        titel: "Linsen",
        kapitel: 1,
        kapitel_titel: "Geometrische Optik",
        nr: "1.1",
        stand: "offen",
        kaestchen: "diese_woche",
        aufgaben: [],
        skript: [],
        whiteboards: [{ id: "wb-linsen", titel: "Strahlengang", ordner: "optik" }],
        karten: 0,
      },
    ];

    const ohneCallback = await zeige(
      <FachThemen
        bloecke={bloecke}
        onLernpfad={() => {}}
        onAufgabe={() => {}}
        onBlatt={() => {}}
        onLesen={() => {}}
        onKarten={() => {}}
      />,
    );
    expect(ohneCallback.wurzel.querySelector('[data-testid="cortex-kachel-uebersicht"]')).toBeNull();
    expect(ohneCallback.wurzel.querySelector('[data-testid="cortex-kachel-wb-linsen"]')).toBeNull();
    await ohneCallback.weg();

    const mitCallback = await zeige(
      <FachThemen
        bloecke={bloecke}
        onLernpfad={() => {}}
        onAufgabe={() => {}}
        onBlatt={() => {}}
        onLesen={() => {}}
        onKarten={() => {}}
        onWhiteboard={onWhiteboard}
      />,
    );

    const kachel = mitCallback.wurzel.querySelector<HTMLButtonElement>('[data-testid="cortex-kachel-wb-linsen"]')!;
    expect(kachel).not.toBeNull();
    await act(async () => kachel.click());
    expect(onWhiteboard).toHaveBeenCalledWith("wb-linsen", "Strahlengang");

    await mitCallback.weg();
  });
});
