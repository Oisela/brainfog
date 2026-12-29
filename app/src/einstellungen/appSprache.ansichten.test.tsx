// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setzeAppSprache } from "./appSprache";
import { GespeichertKopf, GespeichertRahmen } from "./gespeichert";
import { TimerKnopf } from "../pomodoro/TimerKnopf";
import { grussText } from "../heute-himmel/szene";
import { inTagen } from "../tag/Home";
import { wochenName } from "../tag/Plan";
import { GehirnVisualTab } from "../gehirn/werkstatt/GehirnVisualTab";
import { abschlussBus } from "../gehirn/abschlussBus";
import { ansicht, FACH1, knoten } from "../gehirn/testdaten";
import { CortexUebersicht } from "../cortex/CortexUebersicht";
import { FachKopf, FachThemen } from "../cortex/FachThemen";
import { Explorer } from "../explorer/Explorer";
import type { ExplorerApi } from "../explorer/api";
import { TutorSeite } from "../tutor/TutorSeite";
import { Startkarte, gruss as startkarteGruss, wegZeile } from "../tutor/frei/Startkarte";
import { befehlText, treffer } from "../tutor/befehle";
import { schildText, statusZeile } from "../tutor/frei/HansLeiste";
import type { BrettApi } from "../brett/api";
import type { FreiZustand } from "../tutor/frei/steuerung";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../cortex/fachApi", () => ({
  fachFarbeSetzen: vi.fn().mockResolvedValue(undefined),
  fachPauseSetzen: vi.fn().mockResolvedValue(undefined),
  fristenLaden: vi.fn().mockResolvedValue([
    {
      id: "B-1",
      art: "blatt",
      titel: "Sheet 1",
      tag: "2027-01-15",
      tage: 3,
      bis: null,
      ab: null,
      fach: "optik",
      fach_titel: "Optics",
      fertig: 1,
      gesamt: 4,
      abhakbar: false,
    },
  ]),
  themenBloecke: vi.fn().mockResolvedValue([]),
}));

vi.mock("../tag/api", async () => {
  const actual = await vi.importActual<typeof import("../tag/api")>("../tag/api");
  return {
    ...actual,
    tauriTagApi: {
      ...actual.tauriTagApi,
      woche: vi.fn().mockResolvedValue({
        faecher: [{ fach: "optik", ist_lerntage: 1.5, soll_lerntage: 2.5, offen_lerntage: 1, anteil: 0.6 }],
      }),
    },
  };
});

describe("appSprache English UI coverage (AT1731)", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    setzeAppSprache("en");
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });

  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
    setzeAppSprache("de");
  });

  it("renders Settings saved status and Header TimerKnopf in English", async () => {
    await act(async () => {
      root.render(
        createElement(
          GespeichertRahmen,
          null,
          createElement(GespeichertKopf),
          createElement(TimerKnopf),
        ),
      );
    });
    expect(ziel.querySelector('[data-testid="gespeichert-kopf"]')?.textContent).toBe("Changes are saved immediately");
    const timerBtn = ziel.querySelector<HTMLButtonElement>(".timer-knopf");
    expect(timerBtn?.title).toBe("Timer (Focus & Pomodoro)");
  });

  it("translates Home date/greeting helpers in English while keeping German default", () => {
    expect(grussText(9, "en")).toBe("Good morning.");
    expect(grussText(14, "en")).toBe("Good to see you.");
    expect(grussText(19, "en")).toBe("Good evening.");
    expect(grussText(23, "en")).toBe("Still awake?");
    expect(grussText(9, "de")).toBe("Guten Morgen.");

    expect(inTagen(0)).toBe("today");
    expect(inTagen(1)).toBe("tomorrow");
    expect(inTagen(3)).toBe("in 3 days");
    expect(inTagen(-1)).toBe("since yesterday");
    setzeAppSprache("de");
    expect(inTagen(0)).toBe("heute");
    setzeAppSprache("en");

    expect(wochenName("2026-12-07", "2026-12-10", "en")).toBe("This week");
    expect(wochenName("2026-12-14", "2026-12-10", "en")).toBe("Next week");
    expect(wochenName("2026-12-07", "2026-12-10", "de")).toBe("Diese Woche");
  });

  it("renders Brain (GehirnVisualTab) headings, region chips, open completions and connected neurons in English", async () => {
    abschlussBus.melde({
      brettId: "B-EN-1",
      titel: "Wave optics · Interference",
      cortex: "E4",
      art: "lektion",
      zusammenfassung: "2 steps completed",
    });
    const daten = {
      ...ansicht(
        [
          knoten("K-EN-1", { titel: "Interference", fach: "F1", thema: "T11", haengt_an: ["K-EN-2"] }),
          knoten("K-EN-2", { titel: "Coherence", fach: "F1", thema: "T11", folgt_aus: [["K-EN-1"]] }),
        ],
        [FACH1],
      ),
      kanten: [
        {
          von: "K-EN-1",
          nach: "K-EN-2",
          art: "folgt" as const,
          staerke: 0.7,
          gemeinsam: 1,
          seit: null,
          zuletzt: null,
          frische: "neu" as const,
        },
      ],
    };
    try {
      await act(async () => {
        root.render(createElement(GehirnVisualTab, { gehirnDaten: daten, brainDaten: null, chronikDaten: [], auswahlId: "K-EN-1" }));
      });
      const text = ziel.textContent ?? "";
      expect(text).toContain("Open completions");
      expect(text).toContain("CONNECTED NEURONS");
      expect(text).toContain("What has my Brain / Cortex just learned from me?");
      expect(text).toContain("G1 Gold Core");
      expect(text).toContain("G2 Templates");
      expect(text).toContain("G3 Style");
      expect(text).toContain("G4 Subjects");
      expect(text).toContain("G5 Mastery");
      expect(text).toContain("G6 Curation");
      expect(text).not.toContain("Offene Abschlüsse");
      expect(text).not.toContain("VERKNÜPFTE NEURONEN");
    } finally {
      abschlussBus.leere();
    }
  });

  it("renders Cortex overview column headers and paused state in English", async () => {
    const faecher = [
      {
        id: "optik",
        titel: "Optics",
        kurz: "Optics",
        farbe: "#3f6a4c",
        gebiet: false,
        pausiert: true,
        termin: null,
        datum: null,
        tage_bis: null,
        prio: null,
        rang: 1,
        themen: [],
        angaben: null,
      },
    ];
    await act(async () => {
      root.render(
        createElement(CortexUebersicht, {
          faecher: faecher as never,
          alle: faecher as never,
          onOeffne: () => {},
          onGeaendert: () => {},
        }),
      );
    });
    const text = ziel.textContent ?? "";
    expect(text).toContain("Subject");
    expect(text).toContain("Exam");
    expect(text).toContain("Next deadline");
    expect(text).toContain("Topics");
    expect(text).toContain("This week");
    expect(text).toContain("Resume");
    expect(text).not.toContain("Nächste Frist");
    expect(text).not.toContain("Pause beenden");
  });

  it("renders Cortex FachKopf and FachThemen in English without German leftovers", async () => {
    const fach = {
      id: "optik",
      titel: "Optics",
      kurz: "Optics",
      farbe: "#3f6a4c",
      gebiet: false,
      pausiert: false,
      termin: "2027-01-28",
      datum: "2027-01-28",
      tage_bis: 12,
      prio: null,
      rang: 1,
      themen: [],
      angaben: null,
    };
    const bloecke = [
      {
        id: "T-1",
        titel: "Brewster angle",
        kapitel: 1,
        kapitel_titel: "Polarization",
        nr: 1,
        kaestchen: "diese_woche",
        aufgaben: [
          {
            herkunft: "lektion",
            titel: "Fresnel reflection",
            lektion: "L-1",
            pruefung: null,
            nr: null,
            zweck: "verstehen",
            stand: "offen",
            uebung: null,
            angabe: null,
            seite: null,
          },
          {
            herkunft: "blatt",
            titel: "Sheet 1, 1.1",
            lektion: null,
            pruefung: "B-1",
            nr: "1.1",
            zweck: "koennen",
            stand: "allein",
            uebung: null,
            angabe: null,
            seite: null,
          },
          {
            herkunft: "blatt",
            titel: "Sheet 1, 1.2",
            lektion: null,
            pruefung: "B-1",
            nr: "1.2",
            zweck: "koennen",
            stand: "offen",
            uebung: null,
            angabe: null,
            seite: null,
          },
        ],
        skript: [{ nr: 1, quelle: null, seiten: "12–18", titel: "Polarization" }],
        whiteboards: [],
        karten: 2,
      },
    ];
    await act(async () => {
      root.render(
        createElement(
          "div",
          null,
          createElement(FachKopf, { fach: fach as never }),
          createElement(FachThemen, {
            bloecke: bloecke as never,
            onLernpfad: () => {},
            onAufgabe: () => {},
            onBlatt: () => {},
            onLesen: () => {},
            onKarten: () => {},
          }),
        ),
      );
    });
    const text = ziel.textContent ?? "";
    expect(text).toContain("12 days");
    expect(text).toContain("this week 1.5 of 2.5 days");
    expect(text).toContain("Deadlines");
    expect(text).toContain("1 of 4 tasks done");
    expect(text).toContain("Overview");
    expect(text).toContain("1 topic · 0 solid");
    expect(text).toContain("Ch. 1");
    expect(text).toContain("planned this week");
    expect(text).toContain("1 of 2 solo");
    expect(text).toContain("To understand · go through once");
    expect(text).toContain("Must master · with help, solo");
    expect(text).toContain("Files");
    expect(text).toContain("Learning path");
    expect(text).toContain("Notes p. 12–18");
    expect(text).toContain("2 cards");
    expect(text).not.toContain("diese Woche");
    expect(text).not.toContain("von 2 allein");
    expect(text).not.toContain("Überblick");
    expect(text).not.toContain("Lernpfad");
  });

  it("renders Files (Explorer) search, empty state, and toolbar tooltips in English", async () => {
    const api = {
      vaults: vi.fn().mockResolvedValue([{ id: "v1", name: "Study", pfad: "/tmp/study" }]),
      baum: vi.fn().mockResolvedValue({ dateien: [], ordner: [], cortex: [] }),
      vorschlaege: vi.fn().mockResolvedValue([]),
      abwurf: vi.fn().mockReturnValue(() => {}),
    } as unknown as ExplorerApi;
    await act(async () => {
      root.render(createElement(Explorer, { api }));
    });
    const search = ziel.querySelector<HTMLInputElement>(".explorer-suche");
    expect(search?.placeholder).toBe("Search");
    expect(ziel.textContent).toContain("Select a file on the left.");
    expect(ziel.querySelector('button[title="New note"]')).not.toBeNull();
    expect(ziel.querySelector('button[title="New folder"]')).not.toBeNull();
  });

  it("renders Tutor start card, Startkarte, slash commands, and HansLeiste status in English", async () => {
    const brettApi: BrettApi = {
      laden: vi.fn(),
      anhaengen: vi.fn(),
      neu: vi.fn(),
      liste: vi.fn().mockResolvedValue([]),
    } as unknown as BrettApi;
    await act(async () => {
      root.render(createElement(TutorSeite, { api: brettApi }));
    });
    const card = ziel.querySelector('[data-testid="tutor-start-karte"]');
    expect(card?.textContent).toContain("Suggested for now");
    expect(card?.textContent).toContain("Start this item →");
    expect(card?.textContent).toContain("Open whiteboard");
    expect(card?.textContent).toContain("Create lesson");
    expect(card?.textContent).toContain("Exercise + theory");

    expect(startkarteGruss(9, "en")).toBe("Good morning");
    expect(startkarteGruss(15, "en")).toBe("Good afternoon");
    expect(startkarteGruss(20, "en")).toBe("Good evening");
    expect(
      wegZeile(
        { art: "weiter" },
        { weiter: { titel: "Optics", nummer: 2, schritte: 5 }, blatt: null, dran: null, wege: [], hinweise: [] } as never,
        "en",
      ),
    ).toEqual({ titel: "Continue learning", text: "Optics, step 2 of 5" });

    const tutorCmd = treffer("/tutor")[0];
    expect(befehlText(tutorCmd, "en")).toBe("go to Tutor");
    expect(befehlText(tutorCmd, "de")).toBe("zum Tutor");

    expect(schildText("wartet", "en")).toBe("waiting for you");
    expect(schildText("denkt", "en")).toBe("thinking");
    const z: FreiZustand = { stand: null, frage: null, live: null, zeile: null, hinweis: false, blatt: null, meldung: null } as unknown as FreiZustand;
    expect(statusZeile(z, null, "en")).toBe("Loading tutor …");
  });

  it("renders Startkarte empty state and actions in English", async () => {
    await act(async () => {
      root.render(
        createElement(Startkarte, {
          stunde: { dran: null, wege: [], hinweise: [], weiter: null, blatt: null } as never,
          onUeben: () => {},
        }),
      );
    });
    const text = ziel.textContent ?? "";
    expect(text).toContain("Nothing due right now. Pick something from your files or ask the tutor.");
    expect(text).toContain("Pick something from Files");
    expect(text).toContain("Guided session or past sessions");
  });
});
