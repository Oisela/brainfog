// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { NavigationKontext, type LernZiel, type Navigation } from "../layout/navigation";
import { faecherUebersicht } from "../api";
import { gemischtQueue } from "../steuerung/gemischt";
import type { SteuerZiel } from "../steuerung/api";
import type { LernApi } from "./api";
import { appZustand } from "../buehne/zustand";
import { Lernen } from "./Lernen";
import { stand } from "./testdaten";
import type { Voraussetzung } from "../../../typen/Voraussetzung";
import type { LektionKurz, Stand, Stufe } from "./typen";

// The chapter list waits for the subjects from Tauri; without chapters it is one plain list.
vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  faecherUebersicht: vi.fn(async () => ({ faecher: [] })),
}));

/** Synthetic lessons; `stand()` from the test data runs the first one. */
const FEDER = "01M61H2CRWABBTQCJQ6750P1X2";
function lektion(id: string, titel: string, thema: string): LektionKurz {
  return { id, titel, fach: "F-E1", thema, dauer_min: 10, stufe: "H", begonnen: false, abgeschlossen: false, zuletzt: null };
}
const LEKTIONEN = [
  lektion(FEDER, "Federpendel (Beispiel)", "T-SCHWINGUNG"),
  lektion("L-KETTE", "Lineare Kette", "T-KETTE"),
  lektion("L-GITTER-1", "Gitter, Teil 1", "T-GITTER"),
  lektion("L-GITTER-2", "Gitter, Teil 2", "T-GITTER"),
];

interface Fake {
  api: LernApi;
  starts: { lektion: string; stufe: Stufe | null }[];
  /** Answers `lektionen()`; until then the list is still loading. */
  liefereListe: () => void;
}

function fakeApi(laufend: Stand | null, voraus: Voraussetzung[] = []): Fake {
  let liefere = () => {};
  const liste = new Promise<LektionKurz[]>((ok) => (liefere = () => ok(LEKTIONEN)));
  const starts: Fake["starts"] = [];
  const api: LernApi = {
    lektionen: () => liste,
    stand: async () => laufend,
    start: async (lektion, stufe) => {
      starts.push({ lektion, stufe });
      return stand({ lektion, applet: null });
    },
    aktion: async () => {
      throw new Error("not used here");
    },
    applet: async () => null,
    codeUrl: (p) => p,
    voraussetzungen: async () => voraus,
  };
  return { api, starts, liefereListe: () => liefere() };
}

let root: Root | null = null;
let wurzel: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(async () => {
  gemischtQueue.leere();
  await act(async () => root?.unmount());
  root = null;
  wurzel.remove();
});

const lernpfadMock = vi.fn();

async function zeige(fake: Fake, lernZiel: LernZiel, onPfad: (z: LernZiel) => void = lernpfadMock) {
  wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  root = createRoot(wurzel);
  await zeigeZiel(fake, lernZiel, onPfad);
}

/** A new target while "Lernen" stays mounted, as the stage or "Heute" send one. */
async function zeigeZiel(fake: Fake, lernZiel: LernZiel, onPfad: (z: LernZiel) => void = lernpfadMock) {
  const nav: Navigation = {
    lernpfad: onPfad,
    lernZiel,
    alleLektionen: () => {},
    oeffneFach: () => {},
    fachZiel: null,
    oeffneKnoten: () => {},
    knotenZiel: null,
    geheZu: () => {},
    leistenKlick: 0,
  };
  await act(async () =>
    root!.render(
      <NavigationKontext.Provider value={nav}>
        <Lernen api={fake.api} />
      </NavigationKontext.Provider>,
    ),
  );
}

const titel = () => [...wurzel.querySelectorAll("button.lektion-zeile-titel")].map((b) => b.textContent);
const wahlTitel = () => wurzel.querySelector("#startwahl-titel")?.textContent ?? null;
const spieler = () => wurzel.querySelector("section.spieler");

describe("Lernen opened from a topic", () => {
  it("asks how to learn the topic's only lesson, then starts it", async () => {
    const fake = fakeApi(null);
    await zeige(fake, { thema: "T-KETTE", titel: "Einatomige lineare Kette" });
    await act(async () => fake.liefereListe());
    expect(fake.starts).toEqual([]);
    expect(wahlTitel()).toBe("Lineare Kette");

    const haupt = wurzel.querySelector<HTMLButtonElement>("button.startwahl-option.primaer");
    await act(async () => haupt!.click());
    expect(fake.starts).toEqual([{ lektion: "L-KETTE", stufe: "H" }]);
  });

  it("stops at the choice instead of starting at a known level while a prerequisite is shaky", async () => {
    const voraus: Voraussetzung[] = [{ knoten: "K-FT", titel: "Fourier-Transformation", aussage: null, koennen: "kaum" }];
    const fake = fakeApi(null, voraus);
    await zeige(fake, { thema: "T-KETTE", titel: "Einatomige lineare Kette", stufe: "A" });
    await act(async () => fake.liefereListe());
    expect(fake.starts).toEqual([]);
    expect(wahlTitel()).toBe("Lineare Kette");
    expect(wurzel.querySelector('[data-testid="voraussetzungen"]')?.textContent).toContain("Fourier-Transformation");

    // Without one it starts right away, as before.
    await act(async () => root?.unmount());
    wurzel.remove();
    const ohne = fakeApi(null);
    await zeige(ohne, { thema: "T-KETTE", titel: "Einatomige lineare Kette", stufe: "A" });
    await act(async () => ohne.liefereListe());
    expect(ohne.starts).toEqual([{ lektion: "L-KETTE", stufe: "A" }]);
  });

  it("lists several lessons of the topic and starts none", async () => {
    const fake = fakeApi(null);
    await zeige(fake, { thema: "T-GITTER", titel: "Reziprokes Gitter" });
    await act(async () => fake.liefereListe());
    expect(fake.starts).toEqual([]);
    expect(titel()).toEqual(["Gitter, Teil 1", "Gitter, Teil 2"]);
  });

  it("never flashes another running lesson, then offers the topic's lesson with a way back", async () => {
    const fake = fakeApi(stand({ applet: null }));
    await zeige(fake, { thema: "T-KETTE", titel: "Einatomige lineare Kette" });
    // The core already reported the running lesson, the list is still loading.
    expect(spieler()).toBeNull();
    expect(wurzel.textContent).toContain("Lernpfad zu „Einatomige lineare Kette“ wird geöffnet");

    await act(async () => fake.liefereListe());
    expect(spieler()).toBeNull();
    expect(fake.starts).toEqual([]);
    expect(wahlTitel()).toBe("Lineare Kette");
    expect(wurzel.textContent).toContain("Zurück zu „Federpendel (Beispiel)“");
  });

  it("goes to the running lesson from the choice of another one, and reports what is on screen", async () => {
    const fake = fakeApi(stand({ applet: null }));
    await zeige(fake, { thema: "T-KETTE", titel: "Einatomige lineare Kette", lektion: "L-KETTE" });
    await act(async () => fake.liefereListe());
    expect(wahlTitel()).toBe("Lineare Kette");
    expect(appZustand().lektion).toEqual({ id: "L-KETTE", schritt: null });

    await act(async () => zeigeZiel(fake, { thema: "T-SCHWINGUNG", titel: "Federpendel (Beispiel)", lektion: FEDER }));
    expect(wahlTitel()).toBeNull();
    expect(spieler()).not.toBeNull();
    expect(appZustand().lektion?.id).toBe(FEDER);
    expect(fake.starts).toEqual([]);
  });

  it("keeps the same lesson running instead of starting it again", async () => {
    const fake = fakeApi(stand({ applet: null }));
    await zeige(fake, { thema: "T-SCHWINGUNG", titel: "Schwingungen" });
    await act(async () => fake.liefereListe());
    expect(fake.starts).toEqual([]);
    expect(spieler()).not.toBeNull();
  });

  const beendetStand = (lektionId: string) => {
    const s = stand({ lektion: lektionId, applet: null }, []);
    return { ...s, ansicht: { ...s.ansicht, phase: "beendet" as const, weiter_moeglich: false } };
  };

  function fakeBeendetApi(): Fake {
    const fake = fakeApi(null);
    fake.api.start = async (id, stufe) => {
      fake.starts.push({ lektion: id, stufe });
      return beendetStand(id);
    };
    return fake;
  }

  it("advances to the next queued mixed task instead of finishing after the first (#1728)", async () => {
    const t1: SteuerZiel = { art: "lektion", lektion: FEDER, titel: "Erste Aufgabe", thema: "T-SCHWINGUNG", schritt: null, aufgabe: true };
    const t2: SteuerZiel = { art: "lektion", lektion: "L-KETTE", titel: "Zweite Aufgabe", thema: "T-KETTE", schritt: null, aufgabe: true };
    gemischtQueue.starte([t1, t2]);
    const pfad = vi.fn();
    const fake = fakeBeendetApi();
    await zeige(fake, { thema: "T-SCHWINGUNG", titel: "Erste Aufgabe", lektion: FEDER, stufe: "C" }, pfad);
    await act(async () => fake.liefereListe());

    const knopf = [...wurzel.querySelectorAll<HTMLButtonElement>("button.primaer")].find((b) =>
      b.textContent?.includes("Weiter mit Zweite Aufgabe"),
    );
    expect(knopf).toBeDefined();
    await act(async () => {
      knopf!.click();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(pfad).toHaveBeenCalledWith({ thema: "T-KETTE", titel: "Zweite Aufgabe", lektion: "L-KETTE" });
    expect(gemischtQueue.zustand()).toEqual({ aktuell: t2, rest: [] });
  });

  it("skips topics without lessons at end of lesson and avoids empty dead-end target (#1728)", async () => {
    const leerThema = (id: string, titel: string, nr: string) => ({
      id,
      titel,
      kapitel: 1,
      kapitel_titel: "Grundlagen",
      nr,
      verteilung: { c: 0, h: 0, a_vorlaeufig: 0, a: 0, offen: 1 },
      stufe: null,
    });
    vi.mocked(faecherUebersicht).mockResolvedValue({
      faecher: [
        {
          id: "F-E1",
          titel: "Optik",
          kurz: "Optik",
          datum: null,
          tage_bis: null,
          themen: [
            leerThema("T-SCHWINGUNG", "Schwingungen", "1"),
            leerThema("T-LEER", "Ungelegte Lektion", "2"),
            leerThema("T-KETTE", "Lineare Kette", "3"),
          ],
        },
      ],
      kaputt: [],
    });
    const fake = fakeBeendetApi();
    await zeige(fake, { thema: "T-SCHWINGUNG", titel: "Schwingungen", lektion: FEDER, stufe: "C" });
    await act(async () => fake.liefereListe());
    await act(async () => {
      await Promise.resolve();
    });

    // T-LEER has no lesson in LEKTIONEN, so T-KETTE (1.3 Lineare Kette) is offered instead.
    const knopf = [...wurzel.querySelectorAll<HTMLButtonElement>("button.primaer")].find((b) =>
      b.textContent?.includes("Weiter mit"),
    );
    expect(knopf?.textContent).toBe("Weiter mit 1.3 Lineare Kette");

    // When all remaining topics have no lessons at all, fallback is 'Andere Lektion' as primary button.
    vi.mocked(faecherUebersicht).mockResolvedValue({
      faecher: [
        {
          id: "F-E1",
          titel: "Optik",
          kurz: "Optik",
          datum: null,
          tage_bis: null,
          themen: [leerThema("T-SCHWINGUNG", "Schwingungen", "1"), leerThema("T-LEER", "Ungelegte Lektion", "2")],
        },
      ],
      kaputt: [],
    });
    await act(async () => root?.unmount());
    wurzel.remove();
    const ohneWeiteres = fakeBeendetApi();
    await zeige(ohneWeiteres, { thema: "T-SCHWINGUNG", titel: "Schwingungen", lektion: FEDER, stufe: "C" });
    await act(async () => ohneWeiteres.liefereListe());
    await act(async () => {
      await Promise.resolve();
    });

    const weiterKnoepfe = [...wurzel.querySelectorAll("button")].filter((b) => b.textContent?.includes("Weiter mit"));
    expect(weiterKnoepfe).toHaveLength(0);
    const andere = [...wurzel.querySelectorAll<HTMLButtonElement>("button.primaer")].find((b) =>
      b.textContent?.includes("Andere Lektion"),
    );
    expect(andere).toBeDefined();
    vi.mocked(faecherUebersicht).mockResolvedValue({ faecher: [], kaputt: [] });
  });
});
