// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Bereit, FachZeile, Heute as HeuteDaten, Todo, VaultSummary } from "../api";
import type { VorlesungHeute as VorlesungHeuteDaten } from "../../../typen/VorlesungHeute";
import type { AnsichtId } from "../layout/ansichten";
import { ansichtCache } from "../layout/ansichtCache";
import { NavigationKontext, type FachZiel, type LernZiel, type Navigation } from "../layout/navigation";
import type { Frist, TagesPunkt, VorschlagPunkt, WocheStand } from "../tag/api";
import type { PlanSeiteDaten } from "../tag/planApi";
import { lektionFenster } from "../brett/lektion";
import { inTagen } from "../tag/Home";
import { schlussSignal } from "../tag/schlussSignal";
import { setzeAppSprache } from "../einstellungen/appSprache";
import { VaultContext } from "../vault";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { Heute, VERGESSEN_FRAGE } from "./Heute";

function fach(id: string, kurz: string, termin: string | null, tage_bis: number | null): FachZeile {
  return { id, titel: kurz, kurz, datum: termin, ...(termin ? { termin } : {}), tage_bis, themen: [] };
}

const T3 = fach("F-T3", "T3", "2027-01-27", 47);
// Two dates: the core counts the next open one (Test 2), never the past Test 1.
const OPTIK = fach("F-OP", "Optik", "2027-01-28", 48);
const T4 = fach("F-T4", "T4", "2027-01-29", 49);
const VORBEI = fach("F-AL", "Alt", "2026-11-02", -39);
const OHNE = fach("F-RE", "Research", null, null);

function punkt(id: string, titel: string, fach: string | null, mehr: Partial<TagesPunkt> = {}): TagesPunkt {
  return { id, art: "posten", titel, fach, fach_titel: null, plan: "P", bis: null, erledigt: false, abhakbar: true, ...mehr };
}

function frist(id: string | null, art: Frist["art"], titel: string, tag: string, tage: number, mehr: Partial<Frist> = {}): Frist {
  return { id, art, titel, tag, tage, bis: null, ab: null, fach: null, fach_titel: null, fertig: null, gesamt: null, abhakbar: art === "todo", ...mehr };
}

const zustand = vi.hoisted(() => ({
  faecher: [] as FachZeile[],
  fehler: null as string | null,
  heute: null as HeuteDaten | null,
  bereit: {} as Record<string, Bereit>,
  woche: null as WocheStand | null,
  seite: null as PlanSeiteDaten | null,
  ziele: {} as Record<string, VorschlagPunkt | null>,
  vorschlaege: 0,
  kartenAnzahl: 0,
  angelegt: [] as [string, string | null, string | null][],
  abgehakt: [] as string[],
  geladen: 0,
  vergessen: 3,
  vorlesung: null as VorlesungHeuteDaten | null,
}));

vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  faecherUebersicht: vi.fn(async () => {
    if (zustand.fehler) throw zustand.fehler;
    return { faecher: zustand.faecher, kaputt: [] };
  }),
  heuteLaden: vi.fn(async () => {
    zustand.geladen += 1;
    return structuredClone(zustand.heute!);
  }),
  faecherBereit: vi.fn(async () => zustand.bereit),
  vergessenAnzahl: vi.fn(async () => zustand.vergessen),
  vorlesungHeute: vi.fn(async () => zustand.vorlesung as never),
  todoAnlegen: vi.fn(async (text: string, bis: string | null, fach: string | null): Promise<Todo> => {
    zustand.angelegt.push([text, bis, fach]);
    zustand.heute!.fristen.push(frist(`T-${zustand.angelegt.length}`, "todo", text, bis!, 30));
    return { id: `T-${zustand.angelegt.length}`, text, bis, vom_tutor: false };
  }),
}));

// Check-in and check-out have their own tests (tag/); here only which one Home shows.
vi.mock("../tag/api", () => ({
  tauriTagApi: {
    checkinVorschau: async () => ({ lerntag: "2026-11-26", erledigt: false, notiz: null, vorgewaehlt: [], auswahl: [], fristen: [] }),
    checkinAbschliessen: async () => {
      zustand.heute!.checkin_faellig = false;
      return [];
    },
    checkoutVorschau: async () => ({
      lerntag: "2026-11-26",
      geschafft: [],
      dazugekommen: { anfaenge_allein: 0, durchgerechnet_allein: 0, karten: 3, themen_neu: 0, lektionen_fertig: 0 },
      morgen_tag: "2026-11-27",
      morgen_auswahl: zustand.heute?.dein_tag.filter((p) => !p.erledigt) ?? [],
      morgen_vorschlag: [],
    }),
    checkoutAbschliessen: async () => ({}),
    woche: async () => zustand.woche,
    punktAbhaken: async (id: string) => {
      zustand.abgehakt.push(id);
      for (const p of zustand.heute!.dein_tag) if (p.id === id) p.erledigt = true;
      zustand.heute!.fristen = zustand.heute!.fristen.filter((f) => f.id !== id);
    },
    ziel: async (id: string | null) => zustand.ziele[id ?? "weiter"] ?? null,
  },
}));

vi.mock("../tag/planApi", () => ({
  tauriPlanApi: {
    seite: async () =>
      zustand.seite ?? { tag: "2026-12-11", plan: null, auslastung: null, fortschritt: null, rest: null, vorschlaege: [], titel: {} },
    entscheiden: async () => {},
    restVorschlagen: async () => "",
  },
}));

// P1 + P2: both ways in open the same wizard; its own tests cover the steps and prompt.
vi.mock("../plan-wizard/api", () => ({
  tauriPlanWizardApi: {
    faecher: async () => [],
    brain: async () => ({ nutzer_gedaechtnis: { cortex_lernregeln: {}, globale_erfahrungen: [], cortex_erfahrungen: {} } }),
    plan: async () => ({ tag: "2026-12-11", plan: null, vorschlaege: [], titel: {} }),
    aenderungen: async () => ({ hinweis: false, gruende: [], schritte: [], letzter_abgleich: null, snooze_bis: null, gesnoozt: false }),
    snoozeSetzen: async () => {},
  },
}));

vi.mock("../wiederholen/api", () => ({
  tauriWiederholenApi: {
    heute: async () => ({
      karten: Array.from({ length: zustand.kartenAnzahl }, () => ({})),
      minuten: 0,
      neue_pausiert: false,
      rueckstand: false,
      wartet_auf_stufe: false,
    }),
  },
}));

vi.mock("../eingang/api", () => ({
  tauriEingangApi: {
    stand: async () => ({
      vorschlaege: Array.from({ length: zustand.vorschlaege }, (_, i) => ({ id: `V-${i}` })),
      abgelehnt: [],
    }),
  },
}));

let root: Root | null = null;
let wurzel: HTMLElement;
let geoeffnet: FachZiel[] = [];
let lernpfade: LernZiel[] = [];
let ansichten: AnsichtId[] = [];

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

/** A point of the line of the week by the start of its title. */
const licht = (titel: string) => [...wurzel.querySelectorAll<HTMLElement>(".lk-licht")].find((l) => (l.getAttribute("aria-label") ?? "").replace(/^[^:]*: /, "").startsWith(titel))!;

function basisZustand() {
  zustand.vergessen = 3;
  zustand.vorlesung = null;
  zustand.faecher = [T3, OPTIK, T4, VORBEI, OHNE];
  zustand.fehler = null;
  zustand.heute = {
    fortsetzung: null,
    letzte_sitzung: null,
    tage_seit_letzter_lernsitzung: null,
    sicherer_einstieg: false,
    weiter: null,
    checkout: { vorschlag: "", lektion: null, schritt: null },
    lerntag: "2026-12-11",
    whiteboard: null,
    todos: [],
    ruhe: false,
    startfrage: null,
    checkin_faellig: false,
    dein_tag: [
      punkt("P-1", "Blatt 2 · 2.3 noch einmal allein", "F-T3", { erledigt: true }),
      punkt("P-2", "Blatt 3 · 3.1", "F-T3"),
      punkt("P-3", "WSP-Vortrag üben", null),
    ],
    fristen: [
      frist("TD-1", "todo", "WSP-Vortrag halten", "2026-12-14", 3),
      frist("B-9", "blatt", "Blatt 9", "2026-12-15", 4, { fach: "F-OP", fertig: 2, gesamt: 4 }),
      frist(null, "termin", "T3", "2027-01-27", 47, { fach: "F-T3" }),
    ],
  };
  zustand.bereit = { "F-T3": { muss: 41, bereit: 10, gesehen: 12, tage_bis: 47 } };
  zustand.woche = {
    ab: "2026-12-07",
    verfuegbar_lerntage: 3,
    faecher: [
      { fach: "F-T3", soll_lerntage: 2.5, ist_lerntage: 1.5, offen_lerntage: 1, anteil: 0.6 },
      { fach: "F-T4", soll_lerntage: 0.5, ist_lerntage: 0, offen_lerntage: 0.5, anteil: 0 },
      { fach: "F-OP", soll_lerntage: 1, ist_lerntage: 1, offen_lerntage: 0, anteil: 1 },
    ],
  };
  zustand.seite = null;
  zustand.ziele = {
    "P-2": {
      punkt_id: "P-2",
      grund: "dein_tag",
      titel: "Blatt 3 · 3.1",
      erklaerung: "",
      fach: "F-T3",
      ziel: { art: "posten", plan: "P", posten: "P-2", pruefung: "B-3", nr: "3.1" },
    },
    weiter: {
      punkt_id: "P-4",
      grund: "woche_posten",
      titel: "Energiefluktuationen",
      erklaerung: "",
      fach: "F-T4",
      ziel: { art: "posten", plan: "P", posten: "P-4", thema: "TH-E" },
    },
  };
  zustand.vorschlaege = 2;
  zustand.kartenAnzahl = 8;
  zustand.angelegt = [];
  zustand.abgehakt = [];
  zustand.geladen = 0;
}

/** A plan of two weeks: this one with T3 (one posten done, one picked for today) and T4, the next with Optik. */
function mitPlan() {
  const tage = (ab: number) => Object.fromEntries([0, 1, 2].map((i) => [`2026-12-${String(ab + i).padStart(2, "0")}`, "ganz" as const]));
  zustand.seite = {
    tag: "2026-12-11",
    plan: {
      id: "P",
      titel: "Bis zu den Prüfungen",
      wochen: [
        { ab: "2026-11-30", tage: tage(1), faecher: [{ fach: "F-T3", lerntage: 1, posten: [{ id: "P-0", text: "Kapitel 1 lesen" }] }] },
        {
          ab: "2026-12-07",
          tage: tage(7),
          faecher: [
            { fach: "F-T4", lerntage: 0.5, posten: [{ id: "P-4" }] },
            { fach: "F-T3", lerntage: 2.5, posten: [{ id: "P-1" }, { id: "P-2" }] },
          ],
        },
        { ab: "2026-12-14", tage: tage(14), faecher: [{ fach: "F-OP", lerntage: 1, posten: [{ id: "P-5", text: "Blatt 9 rechnen" }] }] },
      ],
      meilensteine: [{ tag: "2026-12-16", titel: "Check", bedingung: "Kapitel 1 bis 3 durch" }],
    },
    auslastung: null,
    fortschritt: {
      wochen: [
        {
          ab: "2026-12-07",
          status: "laeuft",
          faecher: [
            {
              fach: "F-T3",
              soll_lerntage: 2.5,
              ist_lerntage: 1.5,
              posten: [
                { id: "P-1", stand: "allein", abgehakt: false },
                { id: "P-2", stand: "offen", abgehakt: false },
              ],
            },
          ],
        },
      ],
      pausierte_faecher: [],
    },
    rest: null,
    vorschlaege: [],
    titel: { "P-1": "Blatt 2 · 2.3 noch einmal allein", "P-2": "Blatt 3 · 3.1", "P-4": "Energiefluktuationen" },
  };
}

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  wurzel.remove();
  geoeffnet = [];
  lernpfade = [];
  ansichten = [];
  lektionFenster.leere();
  ansichtCache.leere();
});

async function zeige() {
  wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  root = createRoot(wurzel);
  const nav: Navigation = {
    lernpfad: (z) => lernpfade.push(z),
    lernZiel: null,
    alleLektionen: () => {},
    oeffneFach: (z) => geoeffnet.push(z),
    fachZiel: null,
    oeffneKnoten: () => {},
    knotenZiel: null,
    geheZu: (a) => ansichten.push(a),
    leistenKlick: 0,
  };
  const vault = { vault: { root: "/vault" } as VaultSummary, wechsle: () => {}, fehler: null };
  await act(async () =>
    root!.render(
      <VaultContext.Provider value={vault}>
        <NavigationKontext.Provider value={nav}>
          <Heute />
        </NavigationKontext.Provider>
      </VaultContext.Provider>,
    ),
  );
  await act(async () => {});
}

const abschnitt = (id: string) => wurzel.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
const knopfIn = (el: HTMLElement, text: string) =>
  [...el.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.includes(text))!;

describe("Home, Reiter Geplant (0.8.20, S2; 4. 12.)", () => {
  it("shows the parts in order: the weeks on the left, Fristen and Prüfungen on the right", async () => {
    basisZustand();
    await zeige();
    const reihe = [...wurzel.querySelectorAll("[data-testid^='home-']")].map((e) => e.getAttribute("data-testid"));
    expect(reihe).toEqual(["home-tag", "home-woche", "home-fristen", "home-pruefungen"]);
    // Rest stays calm: no percentages anywhere.
    expect(wurzel.textContent).not.toContain("%");
  });

  it("has a second tab behind Geplant: why the plan is as it is (0.8.20, S3)", async () => {
    basisZustand();
    await zeige();
    await act(async () => abschnitt("reiter-plan").click());
    expect(abschnitt("reiter-plan").getAttribute("aria-selected")).toBe("true");
    expect(wurzel.textContent).toContain("Noch kein Plan");
    expect(wurzel.querySelector('[data-testid="home-tag"]')).toBeNull();
    await act(async () => abschnitt("reiter-heute").click());
    expect(wurzel.querySelector('[data-testid="home-tag"]')).not.toBeNull();
  });

  it("ticks a point of today in the line of the week, one outside the plan too (Testpunkt 7, NO5)", async () => {
    basisZustand();
    mitPlan();
    await zeige();
    // „Heute außerdem“ is gone (8. 12.): what he picked for today stands in the line of the week.
    expect(wurzel.textContent).not.toContain("Heute außerdem");
    await act(async () => licht("WSP-Vortrag üben").dispatchEvent(new MouseEvent("click", { bubbles: true })));
    await act(async () => knopfIn(wurzel.querySelector<HTMLElement>(".lk-karte")!, "Abhaken").click());
    expect(zustand.abgehakt).toEqual(["P-3"]);
  });

  it("opens and completes the selected open to-do from the week", async () => {
    basisZustand();
    mitPlan();
    zustand.ziele["P-3"] = {
      punkt_id: "P-3", grund: "dein_tag", titel: "WSP-Vortrag üben", fach: "F-T3",
      erklaerung: "", ziel: { art: "todo", todo: "P-3", bis: "2026-12-14" },
    };
    await zeige();
    await act(async () => licht("WSP-Vortrag üben").dispatchEvent(new MouseEvent("click", { bubbles: true })));
    const karte = wurzel.querySelector<HTMLElement>(".lk-karte")!;
    expect(karte.textContent).toContain("Erledigen und abhaken.");
    await act(async () => knopfIn(karte, "Zur Aufgabe").click());
    const detail = document.querySelector<HTMLElement>('[role="dialog"][aria-label="Aufgabe"]')!;
    expect(detail.querySelector("h2")?.textContent).toBe("WSP-Vortrag üben");
    expect(detail.textContent).toContain("14. 12.");
    await act(async () => knopfIn(detail, "Abhaken").click());
    expect(zustand.abgehakt).toEqual(["P-3"]);
    expect(detail.isConnected).toBe(false);
  });

  it("opens a point of the day via the real exercise preparation flow instead of the old inline sheet (#1877)", async () => {
    basisZustand();
    mitPlan();
    await zeige();
    await act(async () => licht("Blatt 3 · 3.1").dispatchEvent(new MouseEvent("click", { bubbles: true })));
    await act(async () => knopfIn(wurzel.querySelector<HTMLElement>(".lk-karte")!, "Zur Aufgabe").click());
    expect(geoeffnet).toEqual([]);
    expect(lektionFenster.zustand()).toMatchObject({ uebung: true, cortex: "T3", aufgabe: "3.1" });
  });

  it("has a small 'Weiter' that opens the real lesson flow instead of the old static player (#1877)", async () => {
    basisZustand();
    await zeige();
    const tag = abschnitt("home-tag");
    expect(tag.textContent).toContain("Energiefluktuationen");
    await act(async () => knopfIn(tag, "Weiter").click());
    expect(lernpfade).toEqual([]);
    expect(lektionFenster.zustand()).toMatchObject({ cortex: "T4", was: "Energiefluktuationen" });
    expect(lektionFenster.zustand()?.uebung).toBeFalsy();
  });

  it("reveals deadlines on clicking calendar dates, opens a sheet, and ticks a to-do (Testpunkt 9)", async () => {
    basisZustand();
    await zeige();
    const fristen = abschnitt("home-fristen");
    // Next deadline preview is visible before any day is clicked.
    expect(fristen.textContent).toContain("WSP-Vortrag halten");
    expect(fristen.textContent).toContain("Mo, 14. 12.");
    expect(fristen.textContent).toContain("in 3 Tagen");

    // Click 15. 12. in the calendar -> shows Blatt 9 with done count and opens it.
    const tag15 = fristen.querySelector<HTMLButtonElement>('button[aria-label^="15. 12."]')!;
    await act(async () => tag15.click());
    const detail15 = abschnitt("frist-detail");
    expect(detail15.textContent).toContain("Optik");
    expect(detail15.textContent).toContain("2 von 4 Aufgaben fertig");
    await act(async () => knopfIn(detail15, "Blatt 9").click());
    expect(geoeffnet).toEqual([]);
    expect(lektionFenster.zustand()).toMatchObject({ uebung: true, cortex: "Optik", pruefung: "B-9", was: "Blatt 9" });

    // Click 14. 12. in the calendar -> ticks the to-do.
    const tag14 = fristen.querySelector<HTMLButtonElement>('button[aria-label^="14. 12."]')!;
    await act(async () => tag14.click());
    const detail14 = abschnitt("frist-detail");
    await act(async () => detail14.querySelector<HTMLInputElement>("input[type=checkbox]")!.click());
    expect(zustand.abgehakt).toEqual(["TD-1"]);
    expect(abschnitt("home-fristen").textContent).not.toContain("WSP-Vortrag halten");
  });

  it("says calmly how long a deadline is overdue", () => {
    expect([-1, -3, 0, 1, 3].map(inTagen)).toEqual(["seit gestern", "seit 3 Tagen", "heute", "morgen", "in 3 Tagen"]);
  });

  it("adds a deadline with day and subject, and asks for the day when it is missing (Testpunkt 9)", async () => {
    basisZustand();
    await zeige();
    const fristen = abschnitt("home-fristen");
    await act(async () => knopfIn(fristen, "Frist").click());
    const feld = fristen.querySelector<HTMLInputElement>('[data-testid="frist-eingabe"]')!;
    const wahl = fristen.querySelector<HTMLSelectElement>('[data-testid="frist-fach"]')!;
    const tippe = async (text: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, text);
        feld.dispatchEvent(new Event("input", { bubbles: true }));
      });
    const absenden = async () =>
      act(async () => feld.closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));

    await tippe("bis 12. 1.");
    await absenden();
    expect(zustand.angelegt).toEqual([]);
    expect(fristen.textContent).toContain("was fällig ist");

    await tippe("Blatt 10 abgeben");
    await absenden();
    expect(zustand.angelegt).toEqual([]);
    expect(fristen.textContent).toContain("bis wann");

    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(wahl, "F-T3");
      wahl.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await tippe("Blatt 10 abgeben bis 12. 1.");
    await absenden();
    expect(zustand.angelegt).toEqual([["Blatt 10 abgeben", "2027-01-12", "F-T3"]]);
    expect(abschnitt("home-fristen").textContent).toContain("Blatt 10 abgeben");
    expect(fristen.querySelector(".home-frist-form")).toBeNull();
  });

  it("closes FristNeu after saving, via Abbrechen, and via Escape without dropping out (#1734)", async () => {
    basisZustand();
    await zeige();
    const fristen = abschnitt("home-fristen");

    await act(async () => knopfIn(fristen, "+ Frist").click());
    expect(fristen.querySelector(".home-frist-form")).not.toBeNull();
    const eingabe = () => fristen.querySelector<HTMLInputElement>('[data-testid="frist-eingabe"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(eingabe(), "Abzubrechende Frist");
      eingabe().dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => knopfIn(fristen.querySelector<HTMLElement>(".home-frist-form")!, "Abbrechen").click());
    expect(fristen.querySelector(".home-frist-form")).toBeNull();
    expect(zustand.angelegt).toEqual([]);

    // Reopening starts clean and closes via Escape with preventDefault().
    await act(async () => knopfIn(fristen, "+ Frist").click());
    expect(eingabe().value).toBe("");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(eingabe(), "Mit Esc abbrechen");
      eingabe().dispatchEvent(new Event("input", { bubbles: true }));
    });
    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(async () => {
      eingabe().dispatchEvent(esc);
    });
    expect(esc.defaultPrevented).toBe(true);
    expect(fristen.querySelector(".home-frist-form")).toBeNull();

    // Clicking an empty calendar day opens FristNeu, and Abbrechen closes it too.
    await act(async () => fristen.querySelector<HTMLButtonElement>('button[aria-label="20. 12."]')!.click());
    expect(fristen.querySelector(".home-frist-form")).not.toBeNull();
    await act(async () => knopfIn(fristen.querySelector<HTMLElement>(".home-frist-form")!, "Abbrechen").click());
    expect(fristen.querySelector(".home-frist-form")).toBeNull();
  });

  it("shows the year as the line of all weeks, without a list, and a week to pick in the head (NO5)", async () => {
    basisZustand();
    mitPlan();
    await zeige();
    const wahl = wurzel.querySelector<HTMLSelectElement>(".heute-kopf .home-kw-wahl")!;
    expect(wahl.options.length).toBeGreaterThan(1);
    await act(async () => wurzel.querySelector<HTMLElement>('[data-testid="reiter-monat"]')!.click());
    expect(wurzel.querySelector(".home-alle")).toBeNull();
    expect(wurzel.textContent).not.toContain("Als Liste");
    // Year view uses the same centred chain container as the week view (NO5b).
    expect(abschnitt("home-woche").querySelector(".home-woche-kette .lichterkette")).toBeTruthy();
    const wochen = abschnitt("home-woche").querySelectorAll(".lk-licht");
    expect(wochen.length).toBe([...wahl.options].filter((o) => o.value).length);
    await act(async () => wochen[wochen.length - 1].dispatchEvent(new MouseEvent("click", { bubbles: true })));
    await act(async () => knopfIn(wurzel.querySelector<HTMLElement>(".lk-karte")!, "Zur Woche").click());
    expect(knopfIn(abschnitt("home-woche"), "Alle Wochen")).toBeTruthy();
  });

  it("a click on an empty calendar day puts a new deadline on that day (NO5)", async () => {
    basisZustand();
    await zeige();
    const fristen = abschnitt("home-fristen");
    await act(async () => fristen.querySelector<HTMLButtonElement>('button[aria-label="20. 12."]')!.click());
    const feld = fristen.querySelector<HTMLInputElement>('[data-testid="frist-eingabe"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, "Protokoll abgeben");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => feld.closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(zustand.angelegt.map(([text, bis]) => [text, bis])).toEqual([["Protokoll abgeben", "2026-12-20"]]);
  });

  it("says calmly when there is no plan, and leads to the tab behind", async () => {
    basisZustand();
    await zeige();
    expect(abschnitt("home-woche").textContent).toContain("Noch nichts geplant");
    await act(async () => knopfIn(abschnitt("home-woche"), "Plan schreiben").click());
    expect(abschnitt("reiter-plan").getAttribute("aria-selected")).toBe("true");
    expect(wurzel.textContent).toContain("Noch kein Plan");
  });

  it("lists every exam ahead with its counted date, the nearest first, and opens the subject (Testpunkt 8)", async () => {
    basisZustand();
    await zeige();
    const pruefungen = abschnitt("home-pruefungen");
    const zeilen = [...pruefungen.querySelectorAll("li")];
    expect(zeilen.map((z) => z.querySelector("b")!.textContent)).toEqual(["T3", "Optik", "T4"]);
    expect(zeilen[1].textContent).toContain("Do, 28. 1.");
    expect(zeilen[1].textContent).toContain("in 48 Tagen");
    expect(zeilen[0].textContent).toContain("10 von 41 Themen allein gekonnt");
    expect(pruefungen.textContent).not.toContain("Alt");

    await act(async () => knopfIn(pruefungen, "Optik").click());
    expect(geoeffnet).toEqual([{ fach: "F-OP" }]);
    // PP3: per subject the evaluation of its past exams, in the tab „Prüfung“.
    await act(async () => pruefungen.querySelector<HTMLButtonElement>('[aria-label="Optik: Prüfungen auswerten"]')!.click());
    expect(geoeffnet.at(-1)).toEqual({ fach: "F-OP", reiter: "probe", bereich: "auswertung" });
  });

  it("keeps Eingang and cards for today one level down", async () => {
    basisZustand();
    await zeige();
    await act(async () => knopfIn(wurzel, "2 Vorschläge warten").click());
    await act(async () => knopfIn(wurzel, "8 Karten für heute").click());
    expect(ansichten).toEqual(["eingang", "wiederholen"]);
  });

  it("keeps the greeting visible when reading subjects fails and allows retrying (VF-29)", async () => {
    basisZustand();
    zustand.fehler = "kaputt";
    await zeige();
    expect(wurzel.textContent).toContain("kaputt");
    expect(wurzel.querySelector("h1")).not.toBeNull();
    const retry = knopfIn(wurzel, "Erneut versuchen");
    expect(retry).toBeTruthy();

    zustand.fehler = null;
    await act(async () => retry.click());
    expect(wurzel.querySelector(".fehler")).toBeNull();
    expect(wurzel.textContent).toContain("T3");
  });

  it("lets the user skip a failing Check-in and reach Home (VF-29)", async () => {
    basisZustand();
    zustand.heute!.checkin_faellig = true;
    const tagMod = await import("../tag/api");
    const spy = vi.spyOn(tagMod.tauriTagApi, "checkinVorschau").mockRejectedValueOnce(new Error("Check-in kaputt"));
    try {
      await zeige();
      expect(wurzel.querySelector('[data-testid="checkin"]')).not.toBeNull();
      expect(wurzel.querySelector('[role="alert"]')?.textContent).toContain("Check-in kaputt");
      await act(async () => knopfIn(wurzel, "Überspringen").click());
      expect(wurzel.querySelector('[data-testid="checkin"]')).toBeNull();
      expect(wurzel.textContent).toContain("T3");
    } finally {
      spy.mockRestore();
    }
  });
});

describe("Heute: Check-in und Check-out (0.8.20, S1)", () => {
  const knopf = (text: string) =>
    [...wurzel.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text)!;

  it("shows the check-in instead of Home while it is due, and Home after 'Tag starten' (Testpunkte 2, 3)", async () => {
    basisZustand();
    zustand.heute!.checkin_faellig = true;
    await zeige();
    expect(wurzel.querySelector('[data-testid="checkin"]')).not.toBeNull();
    expect(wurzel.querySelector('[data-testid="schluss-fuer-heute"]')).toBeNull();

    await act(async () => knopf("Weiter").click());
    await act(async () => knopf("Passt so").click());
    await act(async () => knopf("Tag starten").click());
    expect(wurzel.querySelector('[data-testid="checkin"]')).toBeNull();
    expect(wurzel.querySelector('[data-testid="schluss-fuer-heute"]')).not.toBeNull();
  });

  it("does not show the check-in again once it took place (Testpunkt 4)", async () => {
    basisZustand();
    await zeige();
    expect(wurzel.querySelector('[data-testid="checkin"]')).toBeNull();
  });

  it("opens the check-out from 'Schluss für heute', goes back with 'Zurück', and rests after it (Testpunkte 15, 16)", async () => {
    basisZustand();
    await zeige();
    await act(async () => wurzel.querySelector<HTMLButtonElement>('[data-testid="schluss-fuer-heute"]')!.click());
    expect(wurzel.textContent).toContain("3 Karten");
    await act(async () => knopf("Zurück").click());
    expect(wurzel.querySelector('[data-testid="checkout"]')).toBeNull();

    await act(async () => wurzel.querySelector<HTMLButtonElement>('[data-testid="schluss-fuer-heute"]')!.click());
    await act(async () => knopf("Weiter").click());
    await act(async () => knopf("Weiter").click());
    await act(async () => knopf("Tag abschließen").click());
    expect(wurzel.querySelector('[data-testid="bis-morgen"]')).not.toBeNull();
    expect(wurzel.querySelector('[data-testid="home-tag"]')).toBeNull();
    await act(async () => knopf("Doch noch kurz rein").click());
    expect(wurzel.querySelector('[data-testid="bis-morgen"]')).toBeNull();
    expect(wurzel.querySelector('[data-testid="home-tag"]')).not.toBeNull();
  });

  it("reloads Home state after ticking off a task in check-out on both cancel and finish (FB2467)", async () => {
    basisZustand();
    mitPlan();
    zustand.heute!.dein_tag.push(punkt("P-9", "Notizen ordnen", null));
    await zeige();
    const geladenVorher = zustand.geladen;
    expect(licht("WSP-Vortrag üben").hasAttribute("data-an")).toBe(false);
    expect(licht("Notizen ordnen").hasAttribute("data-an")).toBe(false);

    // Tick off P-3 in check-out step 2, then cancel back to Home.
    await act(async () => wurzel.querySelector<HTMLButtonElement>('[data-testid="schluss-fuer-heute"]')!.click());
    await act(async () => knopf("Weiter").click());
    await act(async () => knopf("Weiter").click());
    await act(async () => wurzel.querySelector<HTMLButtonElement>('button[aria-label="„WSP-Vortrag üben“ als erledigt abhaken"]')!.click());
    await act(async () => knopf("Zurück").click());
    await act(async () => knopf("Zurück").click());
    await act(async () => knopf("Zurück").click());
    expect(zustand.geladen).toBeGreaterThan(geladenVorher);
    expect(licht("WSP-Vortrag üben").hasAttribute("data-an")).toBe(true);

    // Tick off P-9 in check-out step 2, finish, and re-enter Home via "Doch noch kurz rein".
    const geladenNachAbbruch = zustand.geladen;
    await act(async () => wurzel.querySelector<HTMLButtonElement>('[data-testid="schluss-fuer-heute"]')!.click());
    await act(async () => knopf("Weiter").click());
    await act(async () => knopf("Weiter").click());
    await act(async () => wurzel.querySelector<HTMLButtonElement>('button[aria-label="„Notizen ordnen“ als erledigt abhaken"]')!.click());
    await act(async () => knopf("Tag abschließen").click());
    await act(async () => knopf("Doch noch kurz rein").click());
    expect(zustand.geladen).toBeGreaterThan(geladenNachAbbruch);
    expect(licht("Notizen ordnen").hasAttribute("data-an")).toBe(true);
  });

  it("opens Home again after a restart even when check-out already took place (4. 12.)", async () => {
    basisZustand();
    zustand.heute!.ruhe = true;
    await zeige();
    expect(wurzel.querySelector('[data-testid="bis-morgen"]')).toBeNull();
    expect(wurzel.querySelector('[data-testid="home-tag"]')).not.toBeNull();
  });
});

describe("Heute: Vergessenes holen am Abend (KW14b)", () => {
  const knopf = () => wurzel.querySelector<HTMLButtonElement>('[data-testid="vergessenes-holen"]');
  const um = (stunde: number) => vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 5, stunde, 0, 0) });
  afterEach(() => vi.useRealTimers());

  it("shows the button from 18 o'clock and asks the tutor for the five minutes", async () => {
    um(19);
    basisZustand();
    await zeige();
    expect(knopf()?.textContent).toBe("Vergessenes holen (3 Themen)");
    const frage = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
    await act(async () => knopf()!.click());
    expect(frage).toHaveBeenCalledTimes(1);
    expect(frage.mock.calls[0][0]).toBe(VERGESSEN_FRAGE);
    frage.mockRestore();
  });

  it("sends the English evening prompt when UI language is EN", async () => {
    um(19);
    setzeAppSprache("en");
    try {
      basisZustand();
      await zeige();
      expect(knopf()?.textContent).toBe("Refresh forgotten (3 topics)");
      const frage = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
      await act(async () => knopf()!.click());
      expect(frage).toHaveBeenCalledTimes(1);
      expect(frage.mock.calls[0][0]).toBe("5 minutes: bring back what I forgot.");
      frage.mockRestore();
    } finally {
      setzeAppSprache("de");
    }
  });

  it("names the count the core gives, and is not there when it has nothing (FX1, B5)", async () => {
    um(19);
    basisZustand();
    await zeige();
    expect(knopf()?.textContent).toBe("Vergessenes holen (3 Themen)");
    act(() => root!.unmount());
    zustand.vergessen = 0;
    await zeige();
    expect(knopf()).toBeNull();
  });

  it("is not there before 18 o'clock", async () => {
    um(17);
    basisZustand();
    await zeige();
    expect(knopf()).toBeNull();
  });

  it("places the evening lecture card inside .home-aufbau before .home-gitter instead of pinned outside (#1734)", async () => {
    um(19);
    basisZustand();
    zustand.vorlesung = { gesagt: false, quelle: "keine", offene_marker: 0, punkte: [] };
    await zeige();
    const karte = abschnitt("vorlesung-heute");
    const aufbau = wurzel.querySelector<HTMLElement>(".home-aufbau")!;
    const gitter = aufbau.querySelector<HTMLElement>(".home-gitter")!;
    expect(karte).not.toBeNull();
    expect(karte.closest(".home-aufbau")).toBe(aufbau);
    expect(Boolean(karte.compareDocumentPosition(gitter) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);

    const homeCss = readFileSync("src/tag/home.css", "utf8");
    expect(homeCss).toMatch(/\.ansicht\.heute \.home-aufbau:has\(> \.heute-vorlesung\) > \.home-gitter\s*\{[^}]*min-height:\s*0;/);
  });
});

describe("Home: datierte Wochen-Punkte nicht doppelt (WP1)", () => {
  it("shows a dated posten in home-fristen but not a second time as a fest star in WocheZeile", async () => {
    basisZustand();
    mitPlan();
    zustand.heute!.fristen.unshift(
      frist("P-2", "posten", "Blatt 3 · 3.1", "2026-12-12", 1, { fach: "F-T3", fach_titel: "T3", abhakbar: true }),
    );
    await zeige();
    expect(abschnitt("home-fristen").textContent).toContain("Blatt 3 · 3.1");
    const treffer = [...wurzel.querySelectorAll<HTMLElement>(".lk-licht")].filter((l) =>
      (l.getAttribute("aria-label") ?? "").includes("Blatt 3 · 3.1"),
    );
    expect(treffer).toHaveLength(1);
    expect(wurzel.querySelector(".home-fest")?.textContent ?? "").not.toContain("Blatt 3 · 3.1");
  });
});

describe("Home: Fristen-Detail & + Frist scrollen in den sichtbaren Bereich (#1698)", () => {
  it("scrolls the deadline detail into view when selecting a calendar day or clicking + Frist", async () => {
    basisZustand();
    zustand.heute!.fristen = [
      frist("B-1", "blatt", "QM Blatt 1 (Test)", "2026-12-15", 4, { fach: "F-T3", fach_titel: "T3", fertig: 1, gesamt: 4 }),
    ];
    const scrollIntoView = vi.fn();
    const origScroll = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      await zeige();
      expect(scrollIntoView).not.toHaveBeenCalled();

      const tagKnopf = [...wurzel.querySelectorAll<HTMLButtonElement>(".home-kal-tag")].find((b) =>
        b.getAttribute("aria-label")?.startsWith("15. 12."),
      )!;
      await act(async () => tagKnopf.click());
      expect(wurzel.querySelector('[data-testid="frist-detail"]')).not.toBeNull();
      expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });

      scrollIntoView.mockClear();
      await act(async () => tagKnopf.click());
      expect(wurzel.querySelector('[data-testid="frist-detail"]')).toBeNull();

      await act(async () => knopfIn(abschnitt("home-fristen"), "+ Frist").click());
      expect(wurzel.querySelector(".home-frist-form")).not.toBeNull();
      expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
    } finally {
      Element.prototype.scrollIntoView = origScroll;
    }
  });
});

describe("Home: Jahresplanung-Reset und KW-Auswahl (#1755)", () => {
  it("resets selected week when switching to Jahresplanung and lets picking the current week explicitly", async () => {
    basisZustand();
    mitPlan();
    await zeige();
    const wahl = () => wurzel.querySelector<HTMLSelectElement>(".heute-kopf .home-kw-wahl")!;

    // (a) Pick a non-current week in Week view ("2026-12-14"), then switch to Jahresplanung:
    // must reset kw to null ("Alle Wochen") and show the full chain.
    await act(async () => {
      wahl().value = "2026-12-14";
      wahl().dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(wahl().value).toBe("2026-12-14");
    await act(async () => wurzel.querySelector<HTMLElement>('[data-testid="reiter-monat"]')!.click());
    expect(wahl().value).toBe("");
    expect(abschnitt("home-woche").querySelector('section[aria-label="Jahresplanung"]')).toBeTruthy();

    // (b1) From "Alle Wochen" (""), current week ("2026-12-07") is NOT pre-selected, so picking it
    // fires change and opens that single week instead of staying on "Alle Wochen".
    expect(wahl().value).not.toBe("2026-12-07");
    await act(async () => {
      wahl().value = "2026-12-07";
      wahl().dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(wahl().value).toBe("2026-12-07");
    expect(knopfIn(abschnitt("home-woche"), "Alle Wochen")).toBeTruthy();
    expect(abschnitt("home-woche").querySelector('section[aria-label="Jahresplanung"]')).toBeNull();
    expect(abschnitt("home-woche").querySelector('[data-woche="2026-12-07"]')).toBeTruthy();

    // (b2) Selecting another week ("2026-12-14") and then picking current week ("2026-12-07")
    // opens "2026-12-07" instead of jumping to "Alle Wochen".
    await act(async () => {
      wahl().value = "2026-12-14";
      wahl().dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(abschnitt("home-woche").querySelector('[data-woche="2026-12-14"]')).toBeTruthy();
    await act(async () => {
      wahl().value = "2026-12-07";
      wahl().dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(wahl().value).toBe("2026-12-07");
    expect(abschnitt("home-woche").querySelector('section[aria-label="Jahresplanung"]')).toBeNull();
    expect(abschnitt("home-woche").querySelector('[data-woche="2026-12-07"]')).toBeTruthy();

    // Selecting "" ("Alle Wochen") returns to Jahresplanung.
    await act(async () => {
      wahl().value = "";
      wahl().dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(wahl().value).toBe("");
    expect(abschnitt("home-woche").querySelector('section[aria-label="Jahresplanung"]')).toBeTruthy();
  });
});

describe("Home: Lichterkette-Fokus & Prüfungs-Sprungziel (#1754)", () => {
  it("keeps [data-hier] on the first open posten of the week when Weiter is not a week posten", async () => {
    basisZustand();
    mitPlan();
    zustand.seite!.fortschritt!.wochen[0].faecher[0].posten = [
      { id: "P-1", stand: "allein", abgehakt: true },
      { id: "P-2", stand: "offen", abgehakt: false },
    ];
    // Weiter points to a sheet / non-posten target: P-2 stays marked [data-hier] in the week chain.
    zustand.ziele.weiter = {
      punkt_id: "B-9",
      grund: "frist_nah",
      titel: "Blatt 9",
      erklaerung: "",
      fach: "F-OP",
      ziel: { art: "blatt", pruefung: "B-9" },
    };
    await zeige();
    const hier = [...wurzel.querySelectorAll<HTMLElement>(".lk-licht[data-hier]")].map((l) => l.getAttribute("aria-label"));
    expect(hier).toHaveLength(1);
    expect(hier[0]).toContain("Energiefluktuationen");

    // When all week posten are finished, no posten keeps [data-hier].
    act(() => root!.unmount());
    zustand.seite!.fortschritt!.wochen[0].faecher = [
      { fach: "F-T3", soll_lerntage: 2.5, ist_lerntage: 2.5, posten: [{ id: "P-1", stand: "allein", abgehakt: true }, { id: "P-2", stand: "allein", abgehakt: true }] },
      { fach: "F-T4", soll_lerntage: 0.5, ist_lerntage: 0.5, posten: [{ id: "P-4", stand: "allein", abgehakt: true }] },
    ];
    await zeige();
    expect(wurzel.querySelectorAll(".lk-licht[data-hier]")).toHaveLength(0);
  });

  it("opens a past exam task from Lichterkette 'Zur Aufgabe →' via the real exercise flow (#1877)", async () => {
    basisZustand();
    mitPlan();
    zustand.ziele["P-2"] = {
      punkt_id: "P-2",
      grund: "dein_tag",
      titel: "Jänner-Prüfung, Aufgabe 1",
      erklaerung: "",
      fach: "F-T3",
      ziel: { art: "posten", plan: "P", posten: "P-2", pruefung: "P-JAENNER", nr: "1" },
    };
    await zeige();
    await act(async () => licht("Blatt 3 · 3.1").dispatchEvent(new MouseEvent("click", { bubbles: true })));
    await act(async () => knopfIn(wurzel.querySelector<HTMLElement>(".lk-karte")!, "Zur Aufgabe").click());
    expect(geoeffnet).toEqual([]);
    expect(lektionFenster.zustand()).toMatchObject({ uebung: true, cortex: "T3", aufgabe: "1" });
  });

  it("opens a lesson-only posten via the real lesson flow and falls back to the plan subject when tag_ziel returns null (#1807, #1877)", async () => {
    basisZustand();
    mitPlan();
    zustand.ziele["P-2"] = {
      punkt_id: "P-2",
      grund: "dein_tag",
      titel: "Maxwell-Lektion",
      erklaerung: "",
      fach: "F-T3",
      ziel: { art: "posten", plan: "P", posten: "P-2", lektion: "LEK-1" },
    };
    await zeige();
    await act(async () => licht("Blatt 3 · 3.1").dispatchEvent(new MouseEvent("click", { bubbles: true })));
    await act(async () => knopfIn(wurzel.querySelector<HTMLElement>(".lk-karte")!, "Zur Aufgabe").click());
    expect(lernpfade).toEqual([]);
    expect(lektionFenster.zustand()).toMatchObject({ cortex: "T3", was: "Maxwell-Lektion" });
    lektionFenster.leere();

    // If the backend returns null for a plan posten, Home falls back to opening its subject instead of doing nothing.
    delete zustand.ziele["P-2"];
    await act(async () => knopfIn(wurzel.querySelector<HTMLElement>(".lk-karte")!, "Zur Aufgabe").click());
    expect(geoeffnet).toEqual([{ fach: "F-T3" }]);
  });

  it("passes the English date to Checkin and Checkout when appSprache is en (AT1731)", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 12, 10, 0, 0));
    setzeAppSprache("en");
    try {
      basisZustand();
      zustand.heute!.checkin_faellig = true;
      await zeige();
      expect(wurzel.textContent).toContain("Saturday, December 12");
      expect(wurzel.textContent).not.toContain("Samstag, 12. Dezember");

      await act(async () => root?.unmount());
      root = null;
      wurzel.remove();

      basisZustand();
      await zeige();
      await act(async () => abschnitt("schluss-fuer-heute").click());
      await act(async () => {});
      expect(wurzel.textContent).toContain("Saturday, December 12");
      expect(wurzel.textContent).not.toContain("Samstag, 12. Dezember");
    } finally {
      setzeAppSprache("de");
      vi.useRealTimers();
    }
  });

  it("opens Checkout on mount when schlussSignal was triggered before switching to Home (#2092)", async () => {
    basisZustand();
    schlussSignal.ausloesen();
    await zeige();
    await act(async () => {});
    expect(schlussSignal.verbrauche()).toBe(false);
    expect(wurzel.querySelector('[data-testid="schluss-fuer-heute"]')).toBeNull();
    expect(wurzel.textContent).toContain("Schau, was du geschafft hast.");
  });

  it("pre-selects the planned sheet and task when clicking 'Zur Aufgabe' in Lichterkette (FB2522)", async () => {
    const apiMod = await import("../api");
    const explorerMod = await import("../explorer/api");
    const brettMod = await import("../brett/api");
    const blaetterSpy = vi.spyOn(apiMod, "blaetter").mockResolvedValue([
      {
        id: "B-5",
        titel: "Blatt 5",
        fach: "F-T3",
        abgabe: null,
        abgabe_ab: null,
        link: "Blatt 5.pdf",
        zweck: "koennen",
        frist: null,
        teile: [],
        offen: 1,
        allein: 0,
        hilfe: 0,
      },
    ]);
    const vaultsSpy = vi.spyOn(explorerMod.explorerApi, "vaults").mockResolvedValue([{ id: "V1", name: "Uni", pfad: "/uni" }]);
    const baumSpy = vi.spyOn(explorerMod.explorerApi, "baum").mockResolvedValue({
      dateien: [
        { kennung: "D-T3-B5", pfad: "T3/Übungen/Blatt 5.pdf", art: "uebungsblatt", cortex: "T3", herkunft: null, da: true },
        { kennung: "D-T4-B5", pfad: "T4/Übungen/Blatt 5.pdf", art: "uebungsblatt", cortex: "T4", herkunft: null, da: true },
      ],
      ordner: [],
      cortex: ["T3", "T4"],
      verschieben: [],
    });
    const wbSpy = vi.spyOn(brettMod, "whiteboardsListe").mockResolvedValue([]);
    try {
      basisZustand();
      mitPlan();
      zustand.ziele["P-2"] = {
        punkt_id: "P-2",
        grund: "dein_tag",
        titel: "Blatt 5 · 5.1",
        erklaerung: "",
        fach: "F-T3",
        ziel: { art: "posten", plan: "P", posten: "P-2", pruefung: "B-5", nr: "5.1" },
      };
      await zeige();
      await act(async () => licht("Blatt 3 · 3.1").dispatchEvent(new MouseEvent("click", { bubbles: true })));
      await act(async () => knopfIn(wurzel.querySelector<HTMLElement>(".lk-karte")!, "Zur Aufgabe").click());
      await act(async () => {});
      expect(lektionFenster.zustand()).toMatchObject({
        uebung: true,
        cortex: "T3",
        datei: "D-T3-B5",
        pruefung: "B-5",
        aufgabe: "5.1",
      });

      // Plan posten pointing directly at an exercise sheet file (`ziel.datei` without `seite`) also pre-selects it.
      lektionFenster.leere();
      zustand.ziele["P-2"] = {
        punkt_id: "P-2",
        grund: "dein_tag",
        titel: "Aufgabe 5.1 auf Blatt 5 rechnen",
        erklaerung: "",
        fach: "F-T3",
        ziel: { art: "posten", plan: "P", posten: "P-2", datei: "D-T3-B5" },
      };
      await act(async () => knopfIn(wurzel.querySelector<HTMLElement>(".lk-karte")!, "Zur Aufgabe").click());
      await act(async () => {});
      expect(lektionFenster.zustand()).toMatchObject({
        uebung: true,
        cortex: "T3",
        datei: "D-T3-B5",
        aufgabe: "5.1",
      });
    } finally {
      blaetterSpy.mockRestore();
      vaultsSpy.mockRestore();
      baumSpy.mockRestore();
      wbSpy.mockRestore();
    }
  });
});

describe("Plan-Assistent von Home (0.8.56, P1)", () => {
  it("opens the guided plan wizard from the header", async () => {
    basisZustand();
    await zeige();
    await act(async () => abschnitt("plan-wizard-oeffnen").click());
    const dialog = document.querySelector<HTMLElement>("[data-testid='plan-wizard']")!;
    expect(dialog).toBeTruthy();
    expect(knopfIn(dialog, "Alles neu planen")).toBeTruthy();
    expect(knopfIn(dialog, "Bestehenden Stand updaten")).toBeTruthy();
  });

  it("keeps .plan-update-hinweis compact and excluded from Home's stretching :not() rule (#2565)", () => {
    const heuteCss = readFileSync("src/ansichten/heute.css", "utf8");
    const ausschluss = heuteCss.match(/\.ansicht\.heute\s*>\s*:not\(([^)]*)\)/);
    expect(ausschluss, ":not() selector in heute.css").toBeTruthy();
    expect(ausschluss![1]).toContain(".plan-update-hinweis");
    expect(heuteCss).toMatch(/\.ansicht\.heute\s*>\s*\.plan-update-hinweis\s*\{[^}]*flex:\s*none;/);
  });

  it("updates greeting and evening controls on hour change without re-rendering HomeHeute", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 5, 17, 50, 0));
    const homeMod = await import("../tag/Home");
    const homeSpy = vi.spyOn(homeMod, "HomeHeute");
    try {
      basisZustand();
      zustand.vorlesung = { gesagt: false, quelle: "keine", offene_marker: 0, punkte: [] };
      await zeige();
      expect(wurzel.querySelector('[data-testid="vergessenes-holen"]')).toBeNull();
      expect(wurzel.querySelector('[data-testid="vorlesung-heute"]')).toBeNull();
      const rendersVorTick = homeSpy.mock.calls.length;
      expect(rendersVorTick).toBeGreaterThan(0);

      // Advance past 18:00: greeting/evening subcomponents update, HomeHeute does not re-render.
      await act(async () => {
        vi.advanceTimersByTime(15 * 60 * 1000);
      });
      await act(async () => {});
      expect(wurzel.querySelector('[data-testid="vergessenes-holen"]')?.textContent).toBe("Vergessenes holen (3 Themen)");
      expect(wurzel.querySelector('[data-testid="vorlesung-heute"]')).not.toBeNull();
      expect(homeSpy).toHaveBeenCalledTimes(rendersVorTick);
    } finally {
      homeSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it("renders cached HomeHeute and Stage-2 plan on Frame 1 after remount without loading flash, and isolates vaults (BF-P19)", async () => {
    const apiMod = await import("../api");
    const planMod = await import("../tag/planApi");
    const tagMod = await import("../tag/api");
    basisZustand();
    mitPlan();
    await zeige();
    expect(wurzel.querySelector('[data-testid="home-tag"]')).not.toBeNull();
    expect(licht("Blatt 3 · 3.1")).toBeTruthy();

    // Unmount Heute (simulating Heute -> Faecher) and hold all Stage-1 & Stage-2 IPCs pending on remount.
    await act(async () => root!.unmount());
    wurzel.remove();

    let loeseUebersicht!: (v: { faecher: FachZeile[]; kaputt: never[] }) => void;
    let loeseHeute!: (v: HeuteDaten) => void;
    let loeseSeite!: (v: PlanSeiteDaten) => void;
    let loeseZiel!: (v: VorschlagPunkt | null) => void;

    const uebersichtSpy = vi.spyOn(apiMod, "faecherUebersicht").mockImplementation(
      () => new Promise((res) => { loeseUebersicht = res; }),
    );
    const heuteSpy = vi.spyOn(apiMod, "heuteLaden").mockImplementation(
      () => new Promise((res) => { loeseHeute = res; }),
    );
    const seiteSpy = vi.spyOn(planMod.tauriPlanApi, "seite").mockImplementation(
      () => new Promise((res) => { loeseSeite = res; }),
    );
    const zielSpy = vi.spyOn(tagMod.tauriTagApi, "ziel").mockImplementation(
      () => new Promise((res) => { loeseZiel = res; }),
    );

    try {
      wurzel = document.createElement("div");
      document.body.appendChild(wurzel);
      root = createRoot(wurzel);
      const nav: Navigation = {
        lernpfad: (z) => lernpfade.push(z),
        lernZiel: null,
        alleLektionen: () => {},
        oeffneFach: (z) => geoeffnet.push(z),
        fachZiel: null,
        oeffneKnoten: () => {},
        knotenZiel: null,
        geheZu: (a) => ansichten.push(a),
        leistenKlick: 0,
      };
      const renderMitVault = (vaultRoot: string) => (
        <VaultContext.Provider value={{ vault: { root: vaultRoot } as VaultSummary, wechsle: () => {}, fehler: null }}>
          <NavigationKontext.Provider value={nav}>
            <Heute />
          </NavigationKontext.Provider>
        </VaultContext.Provider>
      );

      // Frame 1 on remount: cached Stage-1 and Stage-2 data render immediately, 0 loading flash.
      act(() => root!.render(renderMitVault("/vault")));
      expect(wurzel.textContent).not.toContain("Dein Stand wird gelesen …");
      expect(wurzel.querySelector('[data-testid="home-tag"]')).not.toBeNull();
      expect(licht("Blatt 3 · 3.1")).toBeTruthy();

      // Background refresh resolves cleanly and updates the view in place.
      const aktualisiertesHeute = structuredClone(zustand.heute!);
      aktualisiertesHeute.dein_tag.push(punkt("P-9", "Frisch geladen", null));
      await act(async () => {
        loeseUebersicht({ faecher: zustand.faecher, kaputt: [] });
        loeseHeute(aktualisiertesHeute);
        loeseSeite(zustand.seite!);
        loeseZiel(zustand.ziele.weiter ?? null);
      });
      expect(licht("Frisch geladen")).toBeTruthy();

      // Switching to another vault never shows the previous vault's cached data.
      act(() => root!.render(renderMitVault("/vault-b")));
      expect(wurzel.querySelector('[data-testid="home-tag"]')).toBeNull();
      expect(wurzel.textContent).toContain("Dein Stand wird gelesen …");
    } finally {
      uebersichtSpy.mockRestore();
      heuteSpy.mockRestore();
      seiteSpy.mockRestore();
      zielSpy.mockRestore();
    }
  });
});
