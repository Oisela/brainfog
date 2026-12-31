// @vitest-environment happy-dom
import { act, useState, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { readFileSync } from "node:fs";
import {
  abspiel,
  abspielFrage,
  halteBrett,
  istBrettGestoppt,
  istVorschlag,
  kachelFehler,
  kontext,
  lektionFenster,
  lektionImChat,
  plan,
  planDran,
  planWeiter,
  restNeu,
  useLektionImChat,
  usePlanStand,
  wiederholeKachel,
} from "./lektion";
import { tauriBrettApi, useBrett, VERLAUF_EREIGNIS } from "./api";
import { FragenImFenster } from "../tutor/frei/fragen.platz";
import { LektionFenster } from "./LektionFenster";
import { StartFenster } from "./StartFenster";
import { PunkteFrei, PunkteUebersicht } from "./PunkteLeiste";
import { KACHEL_ZEIGEN } from "./geometrie";
import type { LektionWunsch } from "../../../typen/LektionWunsch";
import { tutorBrett } from "./seite";
import { planOrt } from "./planOrt";
import { umrahme } from "../ansichten/PdfFenster";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { TutorSeite } from "../tutor/TutorSeite";
import { WhiteboardKopf } from "./Uebersicht";
import { PlanVorschlag } from "./lektion.platz";
import { fuelle } from "../design/steckplatz";
import { ChatFrage } from "../tutor/frei/ChatFrage";
import type { PlanStand } from "../../../typen/PlanStand";
import { chat } from "./chat";
import { messen } from "./messen/messen";
import { tutorWartet } from "./wartet";
import { leseFehler, vergissFehler } from "../feedback/konsole";

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  Channel: class {
    onmessage?: (m: unknown) => void;
  },
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const ruf = vi.mocked(invoke);
type Antwort = (args: Record<string, unknown>) => unknown;
let befehle: Record<string, Antwort>;
const aufrufe = (cmd: string) =>
  ruf.mock.calls
    .filter((c) => c[0] === cmd)
    .map((c) => c[1] as Record<string, unknown>);

const ergebnis = (text: string) => ({
  text,
  abgelehnt: false,
  kosten_usd: 0,
  warnungen: [],
  karten: [],
  vorhaben: [],
});
const freiStand = (antwort?: string) => ({
  bereit: true,
  grund: null,
  budget: null,
  laeuft: false,
  verlauf: antwort ? [{ frage: "Erklär mir Wellenpakete.", antwort }] : [],
});
const punkt = (
  titel: string,
  stand: "besucht" | "aktuell" | "kommend",
  teile: string[] = [],
) => ({
  titel,
  stand,
  teile: teile.map((t, i) => ({
    titel: t,
    stand: stand === "aktuell" ? (i === 0 ? "aktuell" : "kommend") : stand,
    teile: [],
  })),
});
const planStand = (ablauf = "lektion", fertig = false): PlanStand => ({
  plan: "P1",
  ablauf,
  fertig,
  selbst: true,
  schritte: [
    punkt("Fluss", "besucht", ["a"]),
    punkt("Gauß", "aktuell", ["b", "c"]),
    punkt("Anwendung", "kommend"),
  ] as PlanStand["schritte"],
});

beforeEach(() => {
  ruf.mockReset();
  befehle = {
    tutor_frei_stand: () => freiStand(),
    verbindungen_einrichten: () => undefined,
  };
  ruf.mockImplementation(async (cmd: string, args?: unknown) => {
    const a = befehle[cmd];
    return a ? a((args ?? {}) as Record<string, unknown>) : undefined;
  });
  plan.leere();
  abspiel.leere();
  tutorBrett.setze(null);
  lektionFenster.schliesse();
});

describe("das Fenster „Lektion erstellen“ (0.7, A5)", () => {
  let ziel: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    ziel = document.createElement("div");
    document.body.append(ziel);
    root = createRoot(ziel);
  });
  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
    document.body.innerHTML = "";
  });

  // Like the head of the page Tutor (lektion.platz.tsx): closing unmounts the window.
  function ImKopf() {
    const wo = useSyncExternalStore(
      lektionFenster.abonniere,
      lektionFenster.zustand,
    );
    return wo && <LektionFenster wo={wo} />;
  }
  const zeigeImKopf = () =>
    act(async () => {
      lektionFenster.oeffne({});
      root.render(<ImKopf />);
    });
  const knopf = (text: string) =>
    [...document.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === text,
    )!;
  const klick = (text: string) => act(async () => knopf(text).click());
  const tippe = async (el: HTMLInputElement, wert: string) => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!;
    await act(async () => {
      setter.call(el, wert);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };

  it("started at the script in the Cortex, it has the script ticked; single-sheet window without „Welcher Teil?“ when PDF is ticked (NO2b)", async () => {
    befehle.tutor_lektion_start = () => ({
      cortex: "T3",
      quellen: [
        { datei: "D1", pfad: "T3/Skriptum.pdf", gewaehlt: true },
        { datei: "D2", pfad: "T3/Notizen.md", gewaehlt: false },
      ],
    });
    await act(async () => root.render(<LektionFenster wo={{ datei: "D1" }} />));
    expect(aufrufe("tutor_lektion_start")[0]).toEqual({
      datei: "D1",
      cortex: null,
    });
    // NO2b: single-sheet start window, no page rail, no Weiter/Zurück, no „Welcher Teil?“ clutter with PDF.
    expect(document.querySelector(".lektion-schiene")).toBeNull();
    expect(knopf("Weiter")).toBeUndefined();
    expect(knopf("Zurück")).toBeUndefined();
    expect(document.body.textContent).not.toContain("Welcher Teil? (leer = alles)");
    const boxen = [
      ...document.querySelectorAll<HTMLInputElement>(
        '.lektion-quellen input[type="checkbox"]',
      ),
    ];
    expect(boxen.map((b) => b.checked)).toEqual([true, false]);
    expect(document.body.textContent).toContain("In diesem Cortex: T3");
    // With a source ticked, Los is enabled right away on the single sheet.
    expect(knopf("Los").disabled).toBe(false);
    // Without any source and without a topic, Los is disabled and the Thema input appears.
    await act(async () => boxen[0].click());
    expect(knopf("Los").disabled).toBe(true);
    await tippe(
      document.querySelector<HTMLInputElement>("#lektion-was")!,
      "Kapitel 2, Gaußsches Gesetz",
    );
    expect(knopf("Los").disabled).toBe(false);

    // The search narrows the list by name.
    await tippe(
      document.querySelector<HTMLInputElement>(".lektion-suche")!,
      "notiz",
    );
    expect(
      [...document.querySelectorAll(".lektion-quelle span")].map(
        (s) => s.textContent,
      ),
    ).toEqual(["Notizen"]);
  });

  it("shows chosen sources at the top, remaining Cortex sources collapsed below, and filters by name (0.8.22, LE1)", async () => {
    befehle.tutor_lektion_start = () => ({
      cortex: "T3",
      quellen: [
        { datei: "D1", pfad: "T3/Skriptum.pdf", gewaehlt: false },
        { datei: "D2", pfad: "T3/Notizen.md", gewaehlt: true },
        { datei: "D3", pfad: "T3/Blatt 5.pdf", gewaehlt: false },
      ],
    });
    await act(async () => root.render(<LektionFenster wo={{ datei: "D2" }} />));

    const oben = () =>
      [
        ...document.querySelectorAll(
          ".lektion-seite > .lektion-quellen .lektion-quelle span",
        ),
      ].map((s) => s.textContent);
    const klappe = () =>
      document.querySelector<HTMLDetailsElement>(".lektion-uebrige");

    expect(oben()).toEqual(["Notizen"]);
    expect(klappe()).not.toBeNull();
    expect(klappe()!.open).toBe(false);
    expect(klappe()!.querySelector("summary")!.textContent).toBe(
      "Weitere Quellen (2)",
    );
    expect(
      [...klappe()!.querySelectorAll(".lektion-quelle span")].map(
        (s) => s.textContent,
      ),
    ).toEqual(["Skriptum", "Blatt 5"]);

    // Search filters by full file name including extension (not Cortex folder prefix) and shows matches directly.
    const suche = document.querySelector<HTMLInputElement>(".lektion-suche")!;
    await tippe(suche, "Skriptum.pdf");
    expect(klappe()).toBeNull();
    expect(oben()).toEqual(["Skriptum"]);

    await tippe(suche, "t3");
    expect(oben()).toEqual([]);
    expect(document.body.textContent).toContain("Keine passende Datei.");

    // Clearing search restores chosen on top and remaining collapsed below.
    await tippe(suche, "");
    expect(oben()).toEqual(["Notizen"]);
    expect(klappe()!.open).toBe(false);

    // Unchecking the last chosen source collapses all sources under „Weitere Quellen“ and moves focus to its summary.
    const obenBox = document.querySelector<HTMLInputElement>(
      '.lektion-seite > .lektion-quellen input[type="checkbox"]',
    )!;
    obenBox.focus();
    await act(async () => obenBox.click());
    expect(oben()).toEqual([]);
    expect(klappe()).not.toBeNull();
    expect(klappe()!.open).toBe(false);
    expect(klappe()!.querySelector("summary")!.textContent).toBe(
      "Weitere Quellen (3)",
    );
    expect(document.activeElement).toBe(klappe()!.querySelector("summary"));

    // Checking a focused source inside „Weitere Quellen“ keeps focus on the next remaining source, then on itself once none remain.
    klappe()!.open = true;
    const untenBoxen = () => [
      ...klappe()!.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
    ];
    untenBoxen()[0].focus();
    await act(async () => untenBoxen()[0].click());
    expect(oben()).toEqual(["Skriptum"]);
    expect(document.activeElement).toBe(untenBoxen()[0]);

    await act(async () => untenBoxen()[0].click());
    expect(oben()).toEqual(["Skriptum", "Notizen"]);
    expect(document.activeElement).toBe(untenBoxen()[0]);

    await act(async () => untenBoxen()[0].click());
    expect(klappe()).toBeNull();
    expect(oben()).toEqual(["Skriptum", "Notizen", "Blatt 5"]);
    expect(document.activeElement).toBe(
      [
        ...document.querySelectorAll<HTMLInputElement>(
          '.lektion-seite > .lektion-quellen input[type="checkbox"]',
        ),
      ][2],
    );
  });

  it("filters sources ignoring umlauts, ß and ae/oe/ue digraphs", async () => {
    befehle.tutor_lektion_start = () => ({
      cortex: "T3",
      quellen: [
        { datei: "D1", pfad: "T3/Wärmelehre.pdf", gewaehlt: false },
        { datei: "D2", pfad: "T3/Übungsblatt 2.pdf", gewaehlt: true },
        { datei: "D3", pfad: "T3/Größenordnung.md", gewaehlt: false },
      ],
    });
    await act(async () => root.render(<LektionFenster wo={{ datei: "D2" }} />));
    const oben = () =>
      [...document.querySelectorAll(".lektion-seite > .lektion-quellen .lektion-quelle span")].map((s) => s.textContent);
    const suche = document.querySelector<HTMLInputElement>(".lektion-suche")!;

    await tippe(suche, "warme");
    expect(oben()).toEqual(["Wärmelehre"]);
    await tippe(suche, "uebung");
    expect(oben()).toEqual(["Übungsblatt 2"]);
    await tippe(suche, "groesse");
    expect(oben()).toEqual(["Größenordnung"]);
    await tippe(suche, "grosse");
    expect(oben()).toEqual(["Größenordnung"]);
  });

  it("clears source search on Escape without closing the dialog, and closes on Escape when empty", async () => {
    befehle.tutor_lektion_start = () => ({
      cortex: "T3",
      quellen: [{ datei: "D1", pfad: "T3/Skriptum.pdf", gewaehlt: true }],
    });
    lektionFenster.oeffne({ datei: "D1" });
    await act(async () => root.render(<LektionFenster wo={{ datei: "D1" }} />));
    const suche = document.querySelector<HTMLInputElement>(".lektion-suche")!;

    await tippe(suche, "Skriptum");
    expect(suche.value).toBe("Skriptum");

    await act(async () => {
      suche.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(suche.value).toBe("");
    expect(lektionFenster.zustand()).not.toBeNull();

    await act(async () => {
      suche.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(lektionFenster.zustand()).toBeNull();
  });

  it("started from a Cortex without a preselected source, collapses all sources under „Weitere Quellen“ (0.8.22, LE1)", async () => {
    befehle.tutor_lektion_start = () => ({
      cortex: "T3",
      quellen: [
        { datei: "D1", pfad: "T3/Skriptum.pdf", gewaehlt: false },
        { datei: "D2", pfad: "T3/Notizen.md", gewaehlt: false },
      ],
    });
    await act(async () => root.render(<LektionFenster wo={{ cortex: "T3" }} />));

    expect(
      document.querySelector(".lektion-seite > .lektion-quellen"),
    ).toBeNull();
    const klappe = document.querySelector<HTMLDetailsElement>(".lektion-uebrige");
    expect(klappe).not.toBeNull();
    expect(klappe!.open).toBe(false);
    expect(klappe!.querySelector("summary")!.textContent).toBe(
      "Weitere Quellen (2)",
    );
  });

  it("#1337: a ticked chapter of the chosen PDF goes along as its pages", async () => {
    befehle.tutor_lektion_start = () => ({
      cortex: "T3",
      quellen: [{ datei: "D1", pfad: "T3/Skriptum.pdf", gewaehlt: true }],
    });
    befehle.tutor_lektion_gliederung = () => ({
      quelle: "T3/Skriptum.pdf",
      herkunft: "inhaltsverzeichnis",
      seiten: 40,
      kapitel: [
        { titel: "1 Coulomb", ebene: 1, von: 1, bis: 11 },
        { titel: "2 Gauß", ebene: 1, von: 12, bis: 29 },
      ],
    });
    befehle.tutor_lektion_vorbereiten = () => new Promise(() => {});
    await act(async () => freiSteuerung.lade());
    await act(async () => root.render(<LektionFenster wo={{ datei: "D1" }} />));
    // NO2b: chapters of a chosen PDF sit right on the single sheet.
    expect(document.querySelector(".lektion-pdf")?.textContent).toContain("Skriptum");
    const kapitel = [
      ...document.querySelectorAll<HTMLInputElement>(
        ".lektion-kapitelwahl input[type=checkbox]",
      ),
    ];
    expect(kapitel.length).toBe(2);
    await act(async () => kapitel[1].click());
    expect(document.body.textContent).toContain("aus dem Inhaltsverzeichnis");
    await klick("Los");
    expect(document.body.textContent).toContain("2 Gauß · Seiten 12–29");
    expect((aufrufe("tutor_lektion_vorbereiten")[0].wunsch as LektionWunsch).bereiche).toEqual([
      { datei: "D1", von: 12, bis: 29 },
    ]);
  });

  it("goes Los, Bereit, Go on a single sheet: a new named board, then step one (test point 2)", async () => {
    tutorBrett.setze({ art: "brett", brett: "ALT", titel: "Altes Brett" });
    befehle.tutor_lektion_start = () => ({
      cortex: "T3",
      quellen: [{ datei: "D1", pfad: "T3/Skriptum.pdf", gewaehlt: true }],
    });
    let bereit: (v: unknown) => void = () => {};
    befehle.tutor_lektion_vorbereiten = () =>
      new Promise((ja) => (bereit = ja));
    befehle.tutor_lektion_go = () => ({
      kopf: { id: "NEU", titel: "Gaußsches Gesetz", ordner: "T3" },
      plan: "P1",
    });
    befehle.tutor_lektion_stand = () => planStand();
    befehle.tutor_lektion_weiter = () => ergebnis("Schritt eins.");
    await act(async () => freiSteuerung.lade());
    await act(async () => root.render(<LektionFenster wo={{ datei: "D1", was: "Kapitel 2, Gaußsches Gesetz" }} />));
    // Style is on the same sheet; pick "streng" for how exact.
    await act(async () =>
      [
        ...document.querySelectorAll<HTMLInputElement>(
          'input[name="Wie genau"]',
        ),
      ][2].click(),
    );
    expect(knopf("Los")).toBeDefined();
    await klick("Los");
    expect(document.querySelector(".lektion-schritt.laeuft")).not.toBeNull();
    // MN1 / #3028: while it runs, Los becomes „Im Hintergrund weiterlaufen lassen (Minimieren)“, with the hint that it goes on.
    expect(knopf("Im Hintergrund weiterlaufen lassen (Minimieren)").disabled).toBe(false);
    expect(document.body.textContent).toContain("Läuft weiter, ich sage Bescheid.");
    expect(aufrufe("tutor_lektion_vorbereiten")[0].wunsch).toEqual({
      cortex: "T3",
      quellen: ["D1"],
      was: "Kapitel 2, Gaußsches Gesetz",
      stil: { sprache: "normal", naehe: "genau", genauigkeit: "streng" },
      bereiche: [],
    });

    await act(async () =>
      bereit({
        plan: {
          titel: "Gaußsches Gesetz",
          schritte: [{ titel: "Fluss", teile: ["a"] }, { titel: "Gauß" }],
        },
        gelesen: ["Skriptum: Seiten 12, 13"],
        antwort: ergebnis("Titel: …"),
        chat: "C1",
      }),
    );
    expect(document.body.textContent).toContain("Bereit.");
    expect(document.querySelector(".lektion-schritt[data-fertig]")!.textContent).toBe("Skriptum: Seiten 12, 13");
    expect(document.body.textContent).toContain("2 Schritte geplant, 1 Teil");

    await klick("Go");
    expect(aufrufe("tutor_lektion_go")[0]).toMatchObject({
      chat: "C1",
      plan: { titel: "Gaußsches Gesetz" },
    });
    expect(tutorBrett.zustand()).toEqual({
      art: "brett",
      brett: "NEU",
      titel: "Gaußsches Gesetz",
    });
    expect(tutorBrett.meta()).toMatchObject({ ablauf: "lektion", cortex: "T3" });
    expect(planOrt.stand()).toMatchObject({ modus: "lektion", brettId: "NEU", titel: "Gaußsches Gesetz", cortex: "T3" });
    expect(aufrufe("tutor_lektion_weiter")[0]).toMatchObject({
      brett: "NEU",
      nochmal: false,
      kontext: { brett: { id: "NEU" } },
    });
    expect(lektionFenster.zustand()).toBeNull();
    // Go took the chat over: the board before is not opened again.
    expect(aufrufe("whiteboard_oeffnen")).toEqual([]);
  });

  it("picks model and thinking level for this lesson only, preset with the preparation default (0.8.22, MW1)", async () => {
    befehle.tutor_lektion_start = () => ({
      cortex: "T3",
      quellen: [{ datei: "D1", pfad: "T3/Skriptum.pdf", gewaehlt: true }],
    });
    const opus = { verbindung: "abo", modell: "claude-opus-5-5", name: "Claude Opus 5.5 · Claude-Abo" };
    const sonnet = { verbindung: "abo", modell: "claude-sonnet-5-5", name: "Claude Sonnet 5.5 · Claude-Abo" };
    befehle.tutor_frei_wahl = () => ({
      modelle: [opus, sonnet],
      gewaehlt: sonnet,
      vorbereiten: opus,
      aufwand: "medium",
      vorbereiten_aufwand: "high",
      aufwaende: ["low", "medium", "high"],
    });
    befehle.tutor_lektion_vorbereiten = () => new Promise(() => {});
    await act(async () => root.render(<LektionFenster wo={{ datei: "D1" }} />));
    const feld = (name: string) => document.querySelector<HTMLSelectElement>(`select[aria-label="${name}"]`)!;
    expect(feld("Modell für diese Lektion").value).toBe("abo\nclaude-opus-5-5");
    expect(feld("Denkstufe für diese Lektion").value).toBe("high");
    expect(document.body.querySelector(".lektion-wahl .lektion-info[title*='stärker = gründlicher, langsamer']")).not.toBeNull();
    const waehle = (s: HTMLSelectElement, wert: string) =>
      act(async () => {
        s.value = wert;
        s.dispatchEvent(new Event("change", { bubbles: true }));
      });
    await waehle(feld("Modell für diese Lektion"), "abo\nclaude-sonnet-5-5");
    await waehle(feld("Denkstufe für diese Lektion"), "low");
    await klick("Los");
    expect(aufrufe("tutor_lektion_vorbereiten")[0].modell).toEqual({
      verbindung: "abo",
      modell: "claude-sonnet-5-5",
      aufwand: "low",
    });
    // The pick is persisted as the preparation default (UI2017).
    expect(aufrufe("tutor_vorbereiten_waehlen")).toEqual([
      { verbindung: "abo", modell: "claude-sonnet-5-5", aufwand: "high" },
      { verbindung: "abo", modell: "claude-sonnet-5-5", aufwand: "low" },
    ]);
  });

  it("shows the goal of the lesson sketch above the dots, and nothing without a sketch (LK7)", async () => {
    befehle.tutor_lektion_start = () => ({
      cortex: "T3",
      quellen: [{ datei: "D1", pfad: "T3/Skriptum.pdf", gewaehlt: true }],
    });
    let bereit: (v: unknown) => void = () => {};
    befehle.tutor_lektion_vorbereiten = () => new Promise((ja) => (bereit = ja));
    await act(async () => freiSteuerung.lade());
    await act(async () => root.render(<LektionFenster wo={{ datei: "D1" }} />));
    await klick("Los");
    const fertig = (plan: object) =>
      bereit({ plan, gelesen: ["Skriptum: Seiten 12"], antwort: ergebnis("Titel: …"), chat: "C1" });
    await act(async () =>
      fertig({
        titel: "Gauß",
        schritte: [{ titel: "Fluss" }],
        skizze: {
          ziel: "Er berechnet das Feld einer Linienladung.",
          erklaer_auftrag: "Am Ende erklärst du mir in 90 Sekunden, warum der Deckelfluss null ist.",
          rollen: [],
        },
      }),
    );
    expect(document.querySelector(".lektion-ziel")!.textContent).toBe(
      "Am Ende kannst du: Er berechnet das Feld einer Linienladung.",
    );
    expect(document.querySelector('[data-testid="lektion-erklaer-auftrag"]')!.textContent).toBe(
      "Erklär-Auftrag: Am Ende erklärst du mir in 90 Sekunden, warum der Deckelfluss null ist.",
    );
  });

  it("shows no goal line when the plan has no sketch (LK7)", async () => {
    befehle.tutor_lektion_start = () => ({
      cortex: "T3",
      quellen: [{ datei: "D1", pfad: "T3/Skriptum.pdf", gewaehlt: true }],
    });
    let bereit: (v: unknown) => void = () => {};
    befehle.tutor_lektion_vorbereiten = () => new Promise((ja) => (bereit = ja));
    await act(async () => freiSteuerung.lade());
    await act(async () => root.render(<LektionFenster wo={{ datei: "D1" }} />));
    await klick("Los");
    await act(async () =>
      bereit({
        plan: { titel: "Gauß", schritte: [{ titel: "Fluss" }] },
        gelesen: ["Skriptum: Seiten 12"],
        antwort: ergebnis("Titel: …"),
        chat: "C1",
      }),
    );
    expect(document.body.textContent).toContain("Bereit.");
    expect(document.querySelector(".lektion-ziel")).toBeNull();
  });

  it("asks the questions at the start after Bereit; Go sends his answers, or none after „Überspringen“ (K7b)", async () => {
    befehle.tutor_lektion_start = () => ({
      cortex: "T3",
      quellen: [{ datei: "D1", pfad: "T3/Skriptum.pdf", gewaehlt: true }],
    });
    const fragen = [
      {
        schritt: 0,
        text: "Was ist Fluss?",
        optionen: ["Feld mal Fläche", "Ladung"],
        richtig: 0,
      },
      {
        schritt: 1,
        text: "Was sagt Gauß?",
        optionen: ["nichts", "Fluss gleich Ladung $Q/\\varepsilon_0$"],
        richtig: 1,
      },
    ];
    befehle.tutor_lektion_vorbereiten = () => ({
      plan: {
        titel: "Gauß",
        schritte: [{ titel: "Fluss" }, { titel: "Gauß" }],
        fragen,
      },
      gelesen: [],
      antwort: ergebnis("…"),
      chat: "C1",
    });
    befehle.tutor_lektion_go = () => Promise.reject("nein");
    await act(async () => root.render(<LektionFenster wo={{ datei: "D1" }} />));
    await klick("Los");
    expect(document.body.textContent).toContain("Fragen am Anfang");
    const wahl = (frage: number, i: number) =>
      act(async () =>
        [
          ...document.querySelectorAll<HTMLInputElement>(
            `input[name="frage-${frage}"]`,
          ),
        ][i].click(),
      );
    // LaTeX in the answers (16. 11.) is set, not shown as source.
    expect(document.querySelector(".lektion-fragen .katex")).not.toBeNull();
    expect(
      document.querySelector(".lektion-fragen")!.textContent,
    ).not.toContain("$");
    await wahl(0, 0);
    expect(document.body.textContent).toContain("✓ Stimmt.");
    // Chosen is chosen: after seeing it, another click changes nothing.
    await wahl(1, 0);
    await wahl(1, 1);
    expect(document.body.textContent).toContain(
      "✗ Richtig ist: Fluss gleich Ladung",
    );
    await klick("Go");
    expect(
      (aufrufe("tutor_lektion_go")[0].plan as { fragen: unknown }).fragen,
    ).toEqual([
      { ...fragen[0], gewaehlt: 0 },
      { ...fragen[1], gewaehlt: 0 },
    ]);

    // Fresh window: „Überspringen“ sends questions without answers.
    await act(async () => root.render(<LektionFenster key="2" wo={{ datei: "D1" }} />));
    await klick("Los");
    await klick("Überspringen");
    expect(document.body.textContent).toContain("Fragen übersprungen.");
    expect(document.querySelector('input[name="frage-0"]')).toBeNull();
    await klick("Go");
    expect(
      (aufrufe("tutor_lektion_go")[1].plan as { fragen: unknown }).fragen,
    ).toEqual(fragen);

    // "Weiß ich nicht mehr" is an answer of its own (Entwurf, Reiter 9): it shows the right one
    // and goes with Go; the other question, left open, goes as it is.
    await act(async () => root.render(<LektionFenster key="3" wo={{ datei: "D1" }} />));
    await klick("Los");
    await wahl(0, fragen[0].optionen.length);
    expect(document.body.textContent).toContain("Richtig ist:");
    await wahl(0, 0);
    await klick("Go");
    expect(
      (aufrufe("tutor_lektion_go")[2].plan as { fragen: unknown }).fragen,
    ).toEqual([{ ...fragen[0], weiss_nicht: true }, fragen[1]]);
  });

  it("renders LaTeX in skizze.ziel via KaTeX and offers „War geraten / Unsicher“ on right MC answers (#1930)", async () => {
    befehle.tutor_lektion_start = () => ({
      cortex: "T3",
      quellen: [{ datei: "D1", pfad: "T3/Skriptum.pdf", gewaehlt: true }],
    });
    const fragen = [
      {
        schritt: 0,
        text: "Wie lautet die Lagrange-Funktion?",
        optionen: ["$L = T - V$", "$L = T + V$"],
        richtig: 0,
      },
      {
        schritt: 1,
        text: "Wofür steht $\\lambda$?",
        optionen: ["Energie", "Lagrange-Multiplikator"],
        richtig: 1,
      },
    ];
    befehle.tutor_lektion_vorbereiten = () => ({
      plan: {
        titel: "Lagrange",
        schritte: [{ titel: "Wirkungsprinzip" }, { titel: "Zwangsbedingungen" }],
        skizze: {
          ziel: "Zwangsbedingungen mit $\\lambda$ oder generalisierten Koordinaten einbauen.",
          rollen: [],
        },
        fragen,
      },
      gelesen: [],
      antwort: ergebnis("…"),
      chat: "C1",
    });
    befehle.tutor_lektion_go = () => Promise.reject("nein");
    await act(async () => root.render(<LektionFenster wo={{ datei: "D1" }} />));
    await klick("Los");

    // LaTeX in skizze.ziel renders via KaTeX instead of raw `$\lambda$`.
    const ziel = document.querySelector(".lektion-ziel")!;
    expect(ziel.querySelector(".katex")).not.toBeNull();
    expect(ziel.textContent).not.toContain("$\\lambda$");

    const wahl = (frage: number, i: number) =>
      act(async () =>
        [...document.querySelectorAll<HTMLInputElement>(`input[name="frage-${frage}"]`)][i].click(),
      );

    // Wrong pick on Q2: no „War geraten / Unsicher“ button.
    await wahl(1, 0);
    expect(document.querySelectorAll(".messen-unsicher-knopf")).toHaveLength(0);

    // Right pick on Q1: „War geraten / Unsicher“ appears and toggles `geraten: true`.
    await wahl(0, 0);
    const knopf = document.querySelector<HTMLButtonElement>(".messen-unsicher-knopf");
    expect(knopf?.textContent).toBe("War geraten / Unsicher");
    expect(knopf?.getAttribute("aria-pressed")).toBe("false");
    expect(document.body.textContent).toContain("✓ Stimmt.");

    await act(async () => knopf!.click());
    expect(knopf?.getAttribute("aria-pressed")).toBe("true");
    expect(knopf?.className).toContain("aktiv");
    expect(document.body.textContent).toContain("? Unsicher – wird mit erklärt.");

    await klick("Go");
    expect((aufrufe("tutor_lektion_go")[0].plan as { fragen: unknown }).fragen).toEqual([
      { ...fragen[0], gewaehlt: 0, geraten: true },
      { ...fragen[1], gewaehlt: 0 },
    ]);
  });

  it("shows each source's line the moment the core has read it, before Bereit (K4b, design „Er arbeitet“)", async () => {
    befehle.tutor_lektion_start = () => ({
      cortex: "T3",
      quellen: [{ datei: "D1", pfad: "T3/Skriptum.pdf", gewaehlt: true }],
    });
    let bereit: (v: unknown) => void = () => {};
    befehle.tutor_lektion_vorbereiten = () =>
      new Promise((ja) => (bereit = ja));
    await act(async () => root.render(<LektionFenster wo={{ datei: "D1" }} />));
    await klick("Los");
    const kanal = aufrufe("tutor_lektion_vorbereiten")[0].kanal as {
      onmessage: (m: unknown) => void;
    };
    await act(async () =>
      kanal.onmessage({
        text: "",
        gelesen: "Skriptum.pdf: Seiten 12, 13 gelesen",
      }),
    );
    await act(async () => kanal.onmessage({ text: "Titel: Gauß\n1. Fluss\n" }));
    const zeilen = () =>
      [...document.querySelectorAll(".lektion-schritt[data-fertig]")].map(
        (l) => l.textContent,
      );
    expect(zeilen()).toEqual(["Skriptum.pdf: Seiten 12, 13 gelesen"]);
    // LP1: the plan being written stands below what was read, without a tick yet.
    expect(document.querySelector(".lektion-schritt.laeuft")!.textContent).toBe("Gliederung: 1 Schritt …");
    expect(document.body.textContent).toContain("Die Zahl wächst, bis die Gliederung fertig ist.");
    expect(document.body.textContent).not.toContain("Bereit.");

    await act(async () =>
      bereit({
        plan: { titel: "Gauß", schritte: [{ titel: "Fluss" }] },
        gelesen: ["Skriptum.pdf: Seiten 12, 13 gelesen"],
        antwort: ergebnis("…"),
        chat: "C1",
      }),
    );
    expect(zeilen()).toEqual([
      "Skriptum.pdf: Seiten 12, 13 gelesen",
      "„Gauß“: 1 Schritt geplant",
      "Bereit.",
    ]);
  });

  it("closed after Los without Go, the board and chat he has open stay as they are (VH2)", async () => {
    tutorBrett.setze({ art: "brett", brett: "ALT", titel: "Altes Brett" });
    befehle.tutor_lektion_start = () => ({ cortex: null, quellen: [] });
    befehle.dateien_vaults = () => [];
    // Like the shell: while the round of the preparation holds the panel, opening a board is refused.
    let haelt = false;
    const geoeffnet: unknown[] = [];
    let endet: (e: unknown) => void = () => {};
    befehle.tutor_lektion_vorbereiten = () => {
      haelt = true;
      return new Promise((_, nein) => (endet = nein));
    };
    befehle.whiteboard_oeffnen = (a) => {
      if (haelt) throw "Beschaeftigt";
      geoeffnet.push(a.id);
    };
    await zeigeImKopf();
    expect(document.body.textContent).toContain("Deine Dateien");
    await tippe(
      document.querySelector<HTMLInputElement>("#lektion-was")!,
      "Wellenpakete",
    );
    await klick("Los");
    // NO2b: after Los the window stays visible; only „Minimieren“ puts it up into the header mark.
    expect(lektionFenster.klein()).toBe(false);
    // The cross and „Im Hintergrund weiterlaufen lassen (Minimieren)“ (MN1 / #3028) only put the window away while he prepares; „Abbrechen“ stops it, then it closes.
    await klick("Im Hintergrund weiterlaufen lassen (Minimieren)");
    expect(aufrufe("tutor_frei_abbrechen")).toHaveLength(0);
    expect(lektionFenster.klein()).toBe(true);
    expect(lektionFenster.lauf()).toEqual({ was: "Lektion", art: "laeuft" });
    await klick("Abbrechen");
    // VH2: the run has a chat of its own; putting it away ends that one, never the chat he has open.
    expect(aufrufe("tutor_vorbereitung_weg")).toHaveLength(1);
    expect(aufrufe("tutor_frei_abbrechen")).toHaveLength(0);
    await act(async () => knopf("×").click());
    expect(lektionFenster.zustand()).toBeNull();
    await act(async () => {
      haelt = false;
      endet("abgebrochen");
    });
    await act(async () => void (await new Promise((r) => setTimeout(r, 20))));
    expect(geoeffnet).toEqual([]);
    expect(aufrufe("whiteboard_oeffnen")).toEqual([]);
    expect(aufrufe("tutor_frei_leeren")).toEqual([]);
  });

  it.each([
    ["Rückfrage des Tutors: Soll ich entlang der Aufgaben aufbauen?", "Der Tutor konnte keinen Lernweg vorbereiten."],
    ["context_length_exceeded", "Der gewählte Text ist für das Modell zu lang."],
  ])("after Los, %s becomes a plain error without a new question", async (ursache, meldung) => {
    befehle.tutor_lektion_start = () => ({ cortex: null, quellen: [] });
    befehle.dateien_vaults = () => [];
    befehle.tutor_lektion_vorbereiten = () => {
      throw ursache;
    };
    await zeigeImKopf();
    await tippe(document.querySelector<HTMLInputElement>("#lektion-was")!, "ES01");
    await klick("Los");

    expect(document.querySelector('[role="alert"]')?.textContent)
      .toContain(meldung);
    expect(document.body.textContent).not.toContain(ursache);
    expect(aufrufe("tutor_lektion_vorbereiten")).toHaveLength(1);
  });

  it("two honest bars, time, and put away the run goes on; an error blinks the header mark instead of popping up (LP1, NO2b)", async () => {
    let scheitere: (e: unknown) => void = () => {};
    befehle.tutor_lektion_start = () => ({
      cortex: "T3",
      quellen: [{ datei: "D1", pfad: "T3/Skriptum.pdf", gewaehlt: true }],
    });
    befehle.tutor_lektion_vorbereiten = () => new Promise((_, nein) => (scheitere = nein));
    await zeigeImKopf();
    await klick("Los");
    const kanal = aufrufe("tutor_lektion_vorbereiten")[0].kanal as {
      onmessage: (m: unknown) => void;
    };
    const balken = () => [...document.querySelectorAll('[role="progressbar"]')];
    expect(balken().map((b) => b.getAttribute("aria-label"))).toEqual([
      "Lektion erstellen, gesamt",
      "Jetzt: Quellen lesen: 0 von 1",
    ]);
    expect(balken()[0].getAttribute("aria-valuenow")).toBe("0");
    expect(document.querySelector(".lektion-nebel")).not.toBeNull();

    await act(async () => kanal.onmessage({ text: "", gelesen: "Skriptum gelesen" }));
    await act(async () => kanal.onmessage({ text: "Titel: QM\n1. Zustand\n2. Operator\n3. Messung\n" }));
    await act(async () => kanal.onmessage({ text: "", aktion: "Schritt 2 schreiben" }));
    expect(balken()[1].getAttribute("aria-label")).toBe("Jetzt: Schritte schreiben: 2 von 3");
    const gesamt = Number(balken()[0].getAttribute("aria-valuenow"));
    expect(gesamt).toBeGreaterThan(30);
    expect(gesamt).toBeLessThan(100);
    expect(document.body.textContent).toMatch(/0:0\d/);

    // Put away (UI 4. 12.): the cross hides the window, the header says it runs; nothing stops.
    await act(async () => knopf("×").click());
    expect(lektionFenster.klein()).toBe(true);
    expect(lektionFenster.lauf()).toEqual({ was: "Lektion", art: "laeuft" });
    expect(aufrufe("tutor_frei_abbrechen")).toHaveLength(0);
    // The run goes on while put away: its events still count.
    await act(async () => kanal.onmessage({ text: "", aktion: "Schritt 3 schreiben" }));
    expect(balken()[1].getAttribute("aria-label")).toBe("Jetzt: Schritte schreiben: 3 von 3");
    await act(async () => lektionFenster.setzeKlein(false));
    expect(lektionFenster.klein()).toBe(false);

    await act(async () => knopf("×").click());
    await act(async () => scheitere("Anbieter antwortet nicht."));
    // NO2b: never pops up on error — stays minimized and switches the header mark to error.
    expect(lektionFenster.klein()).toBe(true);
    expect(lektionFenster.laeufe()[0]).toMatchObject({ was: "Lektion", art: "fehler" });
    expect(lektionFenster.laeufe()[0].fehler).toContain("Anbieter antwortet nicht.");
    // „Anderes Modell“ from the error mark opens the single-sheet window cleanly.
    const key = lektionFenster.laeufe()[0].key;
    await act(async () => void lektionFenster.anderesModell(key));
    expect(lektionFenster.klein()).toBe(false);
    expect(document.querySelector(".lektion-wahl")).not.toBeNull();
  });

  it("shows live progress (source, tile, step X of Y, incoming chars, wait timer) and 60s hang actions (LZ1)", async () => {
    vi.useFakeTimers();
    try {
      const opus = { verbindung: "abo", modell: "claude-opus-5-5", name: "Claude Opus 5.5 · Claude-Abo" };
      befehle.tutor_frei_wahl = () => ({ modelle: [opus], gewaehlt: opus, vorbereiten: opus, aufwand: "medium", vorbereiten_aufwand: "medium", aufwaende: ["medium"] });
      befehle.tutor_lektion_start = () => ({
        cortex: "T3",
        quellen: [{ datei: "D1", pfad: "T3/Skriptum.pdf", gewaehlt: true }],
      });
      befehle.tutor_lektion_vorbereiten = () => new Promise(() => {});
      await act(async () => root.render(<LektionFenster wo={{ datei: "D1" }} />));
      await klick("Los");

      const kanal = aufrufe("tutor_lektion_vorbereiten")[0].kanal as {
        onmessage: (m: unknown) => void;
      };
      expect(document.body.textContent).toContain("Die Quellen werden gelesen");
      expect(document.body.textContent).toContain("Quellen lesen: 0 von 1");

      await act(async () =>
        kanal.onmessage({
          text: "Titel: QM\n1. Zustand\n2. Operator\n3. Messung\n",
        }),
      );
      expect(document.body.textContent).toContain("Claude Opus 5.5 schreibt (");

      await act(async () =>
        kanal.onmessage({ text: "", aktion: "Kachel 1 bauen" }),
      );
      expect(document.body.textContent).toContain("Kachel 1 bauen");

      await act(async () =>
        kanal.onmessage({ text: "", aktion: "Schritt 2 schreiben" }),
      );
      expect(document.body.textContent).toContain("Schritte schreiben: 2 von 3");
      // LP1, Nachtrag: what happened stays, ticked, only the last step runs.
      expect([...document.querySelectorAll(".lektion-schritt")].map((l) => [l.textContent, l.hasAttribute("data-fertig")])).toEqual([
        ["Gliederung: 3 Schritte", true],
        ["Kachel 1 gebaut", true],
        ["Schritt 2 schreiben …", false],
      ]);

      await act(async () => {
        vi.advanceTimersByTime(5_000);
      });
      // T6j: always one line with step, time and the model's name, never „Anbieter“.
      expect(document.body.textContent).toContain("macht gerade: Schritt 2 schreiben · wartet seit 5 s auf Claude Opus 5.5");
      expect(document.body.textContent).not.toContain("Anbieter");
      expect(document.body.textContent).not.toContain("Anderes Modell");

      await act(async () => {
        vi.advanceTimersByTime(70_000);
      });
      // LV1982: 75 s of silence (thinking/tool-JSON) must not warn yet.
      expect(document.querySelector(".lektion-haengt")).toBeNull();

      await act(async () => {
        vi.advanceTimersByTime(105_000);
      });
      expect(document.body.textContent).toContain("wartet seit 180 s auf Claude Opus 5.5");
      expect(document.querySelector(".lektion-haengt")?.textContent).toContain("Claude Opus 5.5 antwortet seit 180 s nicht.");

      await klick("Abbrechen");
      expect(aufrufe("tutor_vorbereitung_weg").length).toBeGreaterThanOrEqual(1);
      expect(document.body.textContent).not.toContain("macht gerade");

      // „Neu versuchen“ starts the same wish again.
      await klick("Los");
      const vorher = aufrufe("tutor_lektion_vorbereiten").length;
      await act(async () => {
        vi.advanceTimersByTime(180_000);
      });
      await klick("Neu versuchen");
      expect(aufrufe("tutor_lektion_vorbereiten").length).toBe(vorher + 1);

      // „Anderes Modell“ stops it and shows the single-sheet form with the model choice.
      await act(async () => {
        vi.advanceTimersByTime(180_000);
      });
      await klick("Anderes Modell");
      expect(document.body.textContent).toContain("Modell");
      expect(document.querySelector('select[aria-label="Modell für diese Lektion"]')).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports a 180s silence warning while minimized calmly without red error state (NO2b, LV1982)", async () => {
    vi.useFakeTimers();
    try {
      const opus = { verbindung: "abo", modell: "claude-opus-5-5", name: "Claude Opus 5.5 · Claude-Abo" };
      befehle.tutor_frei_wahl = () => ({ modelle: [opus], gewaehlt: opus, vorbereiten: opus, aufwand: "medium", vorbereiten_aufwand: "medium", aufwaende: ["medium"] });
      befehle.tutor_lektion_start = () => ({
        cortex: "T3",
        quellen: [{ datei: "D1", pfad: "T3/Skriptum.pdf", gewaehlt: true }],
      });
      befehle.tutor_lektion_vorbereiten = () => new Promise(() => {});
      await zeigeImKopf();
      await klick("Los");
      await klick("Im Hintergrund weiterlaufen lassen (Minimieren)");
      expect(lektionFenster.klein()).toBe(true);
      await act(async () => {
        vi.advanceTimersByTime(74_000);
      });
      expect(lektionFenster.laeufe()[0]).toMatchObject({ was: "Lektion", art: "laeuft", fehler: null, warnung: null });
      await act(async () => {
        vi.advanceTimersByTime(106_000);
      });
      // Stays minimized; header mark stays running with a calm warning, NOT red "fehler".
      expect(lektionFenster.klein()).toBe(true);
      expect(lektionFenster.laeufe()[0]).toMatchObject({ was: "Lektion", art: "laeuft", fehler: null });
      expect(lektionFenster.laeufe()[0].warnung).toContain("antwortet seit 180 s nicht");
    } finally {
      vi.useRealTimers();
    }
  });

  it("resets silence timer on stream heartbeats (lebt: true) during long thinking (LV1982)", async () => {
    vi.useFakeTimers();
    try {
      const opus = { verbindung: "abo", modell: "claude-opus-5-5", name: "Claude Opus 5.5 · Claude-Abo" };
      befehle.tutor_frei_wahl = () => ({ modelle: [opus], gewaehlt: opus, vorbereiten: opus, aufwand: "medium", vorbereiten_aufwand: "medium", aufwaende: ["medium"] });
      befehle.tutor_lektion_start = () => ({
        cortex: "T3",
        quellen: [{ datei: "D1", pfad: "T3/Skriptum.pdf", gewaehlt: true }],
      });
      befehle.tutor_lektion_vorbereiten = () => new Promise(() => {});
      await zeigeImKopf();
      await klick("Los");
      const kanal = aufrufe("tutor_lektion_vorbereiten")[0].kanal as { onmessage: (m: unknown) => void };
      // 240 s total with heartbeats every 10 s must never trigger the hang warning.
      for (let i = 0; i < 24; i++) {
        await act(async () => {
          vi.advanceTimersByTime(10_000);
        });
        await act(async () => {
          kanal.onmessage({ text: "", lebt: true });
        });
      }
      expect(document.querySelector(".lektion-haengt")).toBeNull();
      expect(lektionFenster.laeufe()[0]).toMatchObject({ was: "Lektion", art: "laeuft", fehler: null, warnung: null });
    } finally {
      vi.useRealTimers();
    }
  });

  it("updates the active model name on fallback and shows the fallback warning (T6p)", async () => {
    vi.useFakeTimers();
    try {
      const opus = { verbindung: "abo", modell: "claude-opus-5-5", name: "Claude Opus 5.5 · Claude-Abo" };
      const sonnet = { verbindung: "api", modell: "claude-sonnet-5-5", name: "Claude Sonnet 5.5 · API-Schlüssel" };
      befehle.tutor_frei_wahl = () => ({
        modelle: [opus, sonnet],
        gewaehlt: opus,
        vorbereiten: opus,
        aufwand: "medium",
        vorbereiten_aufwand: "medium",
        aufwaende: ["medium"],
      });
      befehle.tutor_lektion_start = () => ({
        cortex: "T3",
        quellen: [{ datei: "D1", pfad: "T3/Skriptum.pdf", gewaehlt: true }],
      });
      let fertig!: (v: unknown) => void;
      befehle.tutor_lektion_vorbereiten = () => new Promise((ja) => (fertig = ja));
      await zeigeImKopf();
      await klick("Los");

      const kanal = aufrufe("tutor_lektion_vorbereiten")[0].kanal as { onmessage: (m: unknown) => void };
      // Simulate 50 s waiting on default, then core switches to fallback API model.
      await act(async () => {
        vi.advanceTimersByTime(50_000);
      });
      await act(async () => {
        kanal.onmessage({ text: "", aktion: "Weicht auf API-Schlüssel aus" });
        kanal.onmessage({ text: "", modell: "Claude Sonnet 5.5 · API-Schlüssel" });
      });
      // Timer reset on fallback: 20 s later is NOT stuck yet, and shows the fallback model.
      await act(async () => {
        vi.advanceTimersByTime(20_000);
      });
      expect(document.body.textContent).toContain("wartet seit 20 s auf Claude Sonnet 5.5");
      expect(document.body.textContent).not.toContain("Claude Opus 5.5");
      expect(document.querySelector(".lektion-haengt")).toBeNull();

      // After 180 s silence on the fallback model, the hang warning names Sonnet, not Opus.
      await act(async () => {
        vi.advanceTimersByTime(160_000);
      });
      expect(document.querySelector(".lektion-haengt")?.textContent).toContain("Claude Sonnet 5.5 antwortet seit 180 s nicht.");
      expect(document.querySelector(".lektion-haengt")?.textContent).not.toContain("Opus");
      expect(lektionFenster.laeufe()[0]).toMatchObject({ art: "laeuft", fehler: null });
      expect(lektionFenster.laeufe()[0]?.warnung).toContain("Claude Sonnet 5.5 antwortet seit 180 s nicht.");

      // Once ready, the fallback warning from the core is shown in the window.
      await act(async () =>
        fertig({
          plan: { titel: "QM", schritte: [{ titel: "Zustand" }] },
          gelesen: [],
          antwort: {
            ...ergebnis("…"),
            warnungen: ["Weiter mit API-Schlüssel: die Verbindung davor ist am Limit."],
          },
          chat: "C1",
        }),
      );
      expect(document.body.textContent).toContain("Weiter mit API-Schlüssel: die Verbindung davor ist am Limit.");
    } finally {
      vi.useRealTimers();
    }
  });

  it("LV1974: error message points to „Neu versuchen“ and clicking that button retries", async () => {
    befehle.tutor_lektion_start = () => ({
      cortex: "T3",
      quellen: [{ datei: "D1", pfad: "T3/Skriptum.pdf", gewaehlt: true }],
    });
    let versuch = 0;
    befehle.tutor_lektion_vorbereiten = () =>
      ++versuch === 1 ? Promise.reject("Verbindung unterbrochen.") : new Promise(() => {});
    await act(async () => root.render(<LektionFenster wo={{ datei: "D1" }} />));
    await klick("Los");
    const meldung = document.querySelector('[role="alert"]')?.textContent ?? "";
    expect(meldung).toContain("Neu versuchen");
    expect(knopf("Neu versuchen")).toBeDefined();
    expect(knopf("Los")).toBeUndefined();
    await klick("Neu versuchen");
    expect(aufrufe("tutor_lektion_vorbereiten")).toHaveLength(2);
  });

  it("after „Neu versuchen“ the old run's late answer touches neither the new run nor its state (T6j)", async () => {
    vi.useFakeTimers();
    try {
      befehle.tutor_lektion_start = () => ({
        cortex: "T3",
        quellen: [{ datei: "D1", pfad: "T3/Skriptum.pdf", gewaehlt: true }],
      });
      const fertig: ((v: unknown) => void)[] = [];
      befehle.tutor_lektion_vorbereiten = () => new Promise((ja) => fertig.push(ja));
      await act(async () => root.render(<LektionFenster wo={{ datei: "D1" }} />));
      await klick("Los");
      await act(async () => {
        vi.advanceTimersByTime(180_000);
      });
      await klick("Neu versuchen");
      expect(fertig).toHaveLength(2);
      const alt = aufrufe("tutor_lektion_vorbereiten")[0].kanal as { onmessage: (m: unknown) => void };
      await act(async () => alt.onmessage({ text: "Titel: Alt\n1. Alt\n", aktion: "Kachel 9 bauen" }));
      expect(document.body.textContent).not.toContain("Kachel 9");
      await act(async () =>
        fertig[0]({ plan: { titel: "Alt", schritte: [{ titel: "Alt" }] }, gelesen: [], antwort: ergebnis("…"), chat: "C0" }),
      );
      expect(document.body.textContent).not.toContain("Bereit.");
      expect(document.body.textContent).toContain("macht gerade");
    } finally {
      vi.useRealTimers();
    }
  });

  it("unexpectedly unmounted mid-Los (VB1), it keeps the run as interrupted instead of aborting and touches neither board nor chat", async () => {
    tutorBrett.setze({ art: "brett", brett: "ALT", titel: "Altes Brett" });
    befehle.tutor_lektion_start = () => ({ cortex: null, quellen: [] });
    befehle.dateien_vaults = () => [];
    // Like the shell: while the round of the preparation holds the panel, opening a board is refused.
    let haelt = false;
    const geoeffnet: unknown[] = [];
    let endet: (e: unknown) => void = () => {};
    befehle.tutor_lektion_vorbereiten = () => {
      haelt = true;
      return new Promise((_, nein) => (endet = nein));
    };
    befehle.whiteboard_oeffnen = (a) => {
      if (haelt) throw "Beschaeftigt";
      geoeffnet.push(a.id);
    };
    await zeigeImKopf();
    expect(document.body.textContent).toContain("Deine Dateien");
    await tippe(
      document.querySelector<HTMLInputElement>("#lektion-was")!,
      "Wellenpakete",
    );
    await klick("Los");
    act(() => root.unmount());
    root = createRoot(ziel);
    expect(aufrufe("tutor_vorbereitung_weg")).toEqual([]);
    expect(lektionFenster.lauf()).toEqual({ was: "Lektion", art: "fehler" });
    expect(lektionFenster.laeufe()[0]?.fehler).toContain("unterbrochen");
    await act(async () => {
      haelt = false;
      endet("abgebrochen");
    });
    await act(async () => void (await new Promise((r) => setTimeout(r, 20))));
    expect(geoeffnet).toEqual([]);
    expect(aufrufe("whiteboard_oeffnen")).toEqual([]);
    expect(aufrufe("tutor_frei_leeren")).toEqual([]);
  });

  it("closed after Los without Go and without a board before, the chat he has open is not emptied (VH2)", async () => {
    befehle.tutor_lektion_start = () => ({ cortex: null, quellen: [] });
    befehle.dateien_vaults = () => [];
    befehle.tutor_lektion_vorbereiten = () => ({
      plan: { titel: "Wellen", schritte: [{ titel: "Paket" }] },
      gelesen: [],
      antwort: ergebnis("…"),
      chat: "C1",
    });
    await zeigeImKopf();
    await tippe(
      document.querySelector<HTMLInputElement>("#lektion-was")!,
      "Wellenpakete",
    );
    await klick("Los");
    // Ready: „Abbrechen“ throws the preparation away and closes.
    await klick("Abbrechen");
    await act(async () => void (await new Promise((r) => setTimeout(r, 20))));
    // The run had its own chat: the one he works in (after the Go of another run) stays as it is.
    expect(aufrufe("tutor_vorbereitung_weg")).toHaveLength(1);
    expect(aufrufe("tutor_frei_leeren")).toEqual([]);
    expect(aufrufe("whiteboard_oeffnen")).toEqual([]);
  });

  it("UG1828: shows what Messen took over right inside LektionFenster once answers are submitted", async () => {
    befehle.tutor_lektion_start = () => ({ cortex: null, quellen: [] });
    befehle.dateien_vaults = () => [];
    befehle.tutor_lektion_vorbereiten = () => new Promise(() => {});
    befehle.tutor_messen_abgeben = () => ({
      fragen: [{ frage: "f1", richtig: false, loesung: "Kommutator" }],
      fehlt: [
        { id: "k1", titel: "Feldoperator" },
        { id: "k2", titel: "Kommutator" },
      ],
      sitzt: [],
    });
    const key = "fenster-messen-1828";
    await act(async () => root.render(<LektionFenster wo={{}} schluessel={key} />));
    await tippe(document.querySelector<HTMLInputElement>("#lektion-was")!, "Zweite Quantisierung");
    await klick("Los");
    act(() =>
      messen.frage(key, "01MESS", {
        thema: { id: "01TH", titel: "Zweite Quantisierung" },
        luecken: true,
        fragen: [
          {
            id: "f1",
            knoten: [],
            frage: "Was ist [a, a^+]?",
            optionen: [
              { index: 0, text: "0" },
              { index: 1, text: "1" },
            ],
            richtig: [1],
            eingabe: false,
            antwort: "1",
          },
        ],
      }),
    );
    await act(async () => void (await messen.abgeben(key, [{ frage: "f1", gewaehlt: [0] }])));
    expect(document.querySelector(".lektion-messen-hinweis")?.textContent).toBe(
      "Übernommen: Feldoperator & Kommutator zuerst erklären.",
    );
    act(() => messen.weg(key));
  });

  it("#2022: hides duplicate pre-Go questions in LektionFenster once MessenFenster was submitted", async () => {
    befehle.tutor_lektion_start = () => ({ cortex: null, quellen: [] });
    befehle.dateien_vaults = () => [];
    befehle.tutor_messen_abgeben = () => ({
      fragen: [{ frage: "f1", richtig: false, loesung: "1" }],
      fehlt: [],
      sitzt: [],
    });
    befehle.tutor_lektion_go = () => ({
      kopf: { id: "B2022", titel: "Wellenoptik", ordner: "T1" },
      plan: "P2022",
    });
    befehle.tutor_lektion_stand = () => planStand();
    befehle.tutor_lektion_weiter = () => ergebnis("Los geht's.");

    const bereit = {
      id: "01LAUF2022",
      was: "lektion" as const,
      art: "bereit" as const,
      zeilen: [],
      wunsch: {
        cortex: null,
        quellen: [],
        was: "Wellenoptik",
        stil: { sprache: "normal", naehe: "genau", genauigkeit: "normal" },
      },
      ergebnis: {
        plan: {
          titel: "Wellenoptik",
          schritte: [{ titel: "Kugelwelle", teile: [] }],
          fragen: [
            { schritt: 0, text: "Alte Vorab-Frage?", optionen: ["A", "B"], richtig: 0 },
          ],
        },
        gelesen: [],
        antwort: ergebnis("…"),
        chat: "C1",
      },
      fehler: null,
    };

    const key = lektionFenster.oeffne({ was: "Wellenoptik", wieder: bereit });
    await act(async () => root.render(<LektionFenster wo={{ was: "Wellenoptik", wieder: bereit }} schluessel={key} />));
    // Before Messen is submitted, legacy plan.fragen are shown as before.
    expect(document.querySelector(".lektion-fragen")).not.toBeNull();

    // Once MessenFenster finishes, the duplicate pre-Go questions vanish and Go starts directly.
    act(() =>
      messen.frage(key, "01MESS2022", {
        thema: { id: "01OPT", titel: "Wellenoptik" },
        luecken: true,
        fragen: [
          {
            id: "f1",
            knoten: [],
            frage: "Warum fällt $e^{ikR}/R$ ab?",
            optionen: [{ index: 0, text: "A" }, { index: 1, text: "B" }],
            richtig: [0],
            eingabe: false,
            antwort: "A",
          },
        ],
      }),
    );
    await act(async () => void (await messen.abgeben(key, [{ frage: "f1", gewaehlt: [1] }])));
    expect(document.querySelector(".lektion-fragen")).toBeNull();
    expect(document.body.textContent).not.toContain("Fragen am Anfang");

    await klick("Go");
    expect(aufrufe("tutor_lektion_go")).toHaveLength(1);
    expect((aufrufe("tutor_lektion_go")[0].plan as { fragen?: unknown[] }).fragen).toEqual([]);
    act(() => messen.weg(key));
  });

  it("closed while Go runs, the board before is not opened against the new one", async () => {
    tutorBrett.setze({ art: "brett", brett: "ALT", titel: "Altes Brett" });
    befehle.tutor_lektion_start = () => ({ cortex: null, quellen: [] });
    befehle.dateien_vaults = () => [];
    befehle.tutor_lektion_vorbereiten = () => ({
      plan: { titel: "Wellen", schritte: [{ titel: "Paket" }] },
      gelesen: [],
      antwort: ergebnis("…"),
      chat: "C1",
    });
    let fertig: (v: unknown) => void = () => {};
    befehle.tutor_lektion_go = () => new Promise((ja) => (fertig = ja));
    befehle.tutor_lektion_stand = () => planStand();
    befehle.tutor_lektion_weiter = () => ergebnis("Schritt eins.");
    await zeigeImKopf();
    await tippe(
      document.querySelector<HTMLInputElement>("#lektion-was")!,
      "Wellenpakete",
    );
    await klick("Los");
    await klick("Go");
    await act(async () => knopf("×").click());
    await act(async () =>
      fertig({
        kopf: { id: "NEU", titel: "Wellen", ordner: null },
        plan: "P1",
      }),
    );
    await vi.waitFor(() =>
      expect(aufrufe("tutor_lektion_weiter")).toHaveLength(1),
    );
    expect(aufrufe("whiteboard_oeffnen")).toEqual([]);
    expect(tutorBrett.zustand()).toMatchObject({ brett: "NEU" });
  });

  it("shows clear Minimieren and Abbrechen footer buttons while building steps/tiles, keeps running when minimized, and aborts cleanly (#3028)", async () => {
    befehle.tutor_lektion_start = () => ({
      cortex: "T3",
      quellen: [{ datei: "D1", pfad: "T3/Skriptum.pdf", gewaehlt: true }],
    });
    let kanal: { onmessage?: (m: unknown) => void } = {};
    let versuch = 0;
    befehle.tutor_lektion_vorbereiten = (a) => {
      versuch += 1;
      kanal = a.kanal as typeof kanal;
      if (versuch === 2) return Promise.reject("Verbindung fehlgeschlagen.");
      return new Promise(() => {});
    };
    await zeigeImKopf();
    await klick("Los");

    // Simulate „Schritte schreiben / Kachel bauen“ phase.
    await act(async () => kanal.onmessage?.({ text: "Titel: QM\n1. Zustand\n2. Operator\n" }));
    await act(async () => kanal.onmessage?.({ text: "", aktion: "Kachel 1 bauen" }));
    await act(async () => kanal.onmessage?.({ text: "", aktion: "Schritt 1 schreiben" }));

    const fuss = document.querySelector(".lektion-fuss")!;
    expect([...fuss.querySelectorAll("button.primaer")].map((b) => b.textContent?.trim())).toEqual([
      "Im Hintergrund weiterlaufen lassen (Minimieren)",
    ]);
    expect(knopf("Im Hintergrund weiterlaufen lassen (Minimieren)").disabled).toBe(false);
    expect(knopf("Abbrechen").disabled).toBe(false);
    expect(document.querySelector(".lektion-weiter")?.textContent).toContain("Minimieren");

    // Minimieren puts the dialog into the header without cancelling; progress keeps arriving.
    await klick("Im Hintergrund weiterlaufen lassen (Minimieren)");
    expect(lektionFenster.klein()).toBe(true);
    expect(lektionFenster.lauf()).toEqual({ was: "Lektion", art: "laeuft" });
    expect(aufrufe("tutor_vorbereitung_weg")).toHaveLength(0);

    await act(async () => kanal.onmessage?.({ text: "", aktion: "Schritt 2 schreiben" }));
    await act(async () => lektionFenster.setzeKlein(false));
    expect(lektionFenster.klein()).toBe(false);
    expect(document.body.textContent).toContain("Schritt 2 schreiben");

    // Abbrechen stops the running build cleanly and returns to the form without hanging state.
    await klick("Abbrechen");
    expect(aufrufe("tutor_vorbereitung_weg")).toHaveLength(1);
    expect(lektionFenster.lauf()).toBeNull();
    expect(document.querySelector(".lektion-live")).toBeNull();
    expect(knopf("Los").disabled).toBe(false);

    // Late stream messages from the aborted run must not resurrect a running state.
    await act(async () => kanal.onmessage?.({ text: "", aktion: "Kachel 9 bauen" }));
    expect(document.querySelector(".lektion-live")).toBeNull();
    expect(lektionFenster.lauf()).toBeNull();

    // After an error, Abbrechen is also available in the footer and closes the dialog cleanly.
    await klick("Los");
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("Verbindung fehlgeschlagen.");
    expect(knopf("Abbrechen")).toBeDefined();
    await klick("Abbrechen");
    expect(lektionFenster.zustand()).toBeNull();
  });
});

describe("Weiter in einem Plan (0.7, A5)", () => {
  it("asks for the same dot again after a failed round, and never while one runs", async () => {
    befehle.tutor_lektion_stand = () => planStand();
    let fertig: (v: unknown) => void = () => {};
    let scheitert: (e: unknown) => void = () => {};
    befehle.tutor_lektion_weiter = () =>
      new Promise((ja, nein) => {
        fertig = ja;
        scheitert = nein;
      });
    await freiSteuerung.lade();
    await plan.lies("B1");
    expect(planDran("B1")).toBe("plan");

    const erster = planWeiter("B1");
    await vi.waitFor(() =>
      expect(aufrufe("tutor_lektion_weiter")).toHaveLength(1),
    );
    await planWeiter("B1");
    expect(aufrufe("tutor_lektion_weiter")).toHaveLength(1);
    scheitert("Netz weg");
    await erster;

    const zweiter = planWeiter("B1");
    await vi.waitFor(() =>
      expect(aufrufe("tutor_lektion_weiter")).toHaveLength(2),
    );
    expect(aufrufe("tutor_lektion_weiter")[1].nochmal).toBe(true);
    fertig(ergebnis("Gauß."));
    await zweiter;

    const dritter = planWeiter("B1");
    await vi.waitFor(() =>
      expect(aufrufe("tutor_lektion_weiter")).toHaveLength(3),
    );
    expect(aufrufe("tutor_lektion_weiter")[2].nochmal).toBe(false);
    fertig(ergebnis("Weiter."));
    await dritter;
  });

  it("after a restart „Weiter“ plays the ready sections again instead of asking the model (FX1, B2)", async () => {
    // The plan remembers its sections; the playing in memory is gone, as after a restart.
    befehle.tutor_lektion_stand = () => ({ ...planStand(), abschnitte: "AB1" });
    const drehbuch = [{ satz: "Die Gaußsche Glocke.", befehle: [{ schritt: 1 }] }];
    befehle.erklaer_abschnitte = () => [1, 2].map((punkt) => ({ punkt, tafel: "TAFEL1", fragen: [], formeln: [], drehbuch }));
    befehle.erklaer_stand = (a) => ({ plan: a.plan, geplant: a.geplant, bereit: 2, abschnitte: [1, 2].map((punkt) => ({ punkt, bereit: true, spielbar: true })) });
    befehle.tutor_lektion_abschnitt = () => 2;
    befehle.zettel_stand = () => null;
    befehle.brett_lesen = () => ({ elemente: [] });
    befehle.brett_anhaengen = () => ({ elemente: [] });
    befehle.tutor_lektion_weiter = () => ergebnis("Das Modell.");
    await freiSteuerung.lade();
    await plan.lies("B1");
    await planWeiter("B1");
    expect(aufrufe("tutor_lektion_weiter")).toEqual([]);
    expect(aufrufe("tutor_lektion_abschnitt")).toHaveLength(1);
  });

  it("a section built through whose probe only found a flaw plays too, no model builds it anew (T6g)", async () => {
    // A section whose probe found an overlap was dropped, so the model rebuilt its tile.
    befehle.tutor_lektion_stand = () => ({ ...planStand(), abschnitte: "AB1" });
    const drehbuch = [{ satz: "Der Betrag.", befehle: [{ schritt: 1 }] }];
    befehle.erklaer_abschnitte = () => [{ punkt: 1, tafel: "TAFEL1", fragen: [], formeln: [], drehbuch }];
    befehle.erklaer_stand = (a) => ({ plan: a.plan, geplant: a.geplant, bereit: 0, abschnitte: [{ punkt: 1, bereit: false, spielbar: true }] });
    befehle.tutor_lektion_abschnitt = () => 1;
    befehle.zettel_stand = () => null;
    befehle.brett_lesen = () => ({ elemente: [] });
    befehle.brett_anhaengen = () => ({ elemente: [] });
    befehle.tutor_lektion_weiter = () => ergebnis("Das Modell.");
    await freiSteuerung.lade();
    await plan.lies("B1");
    await planWeiter("B1");
    expect(aufrufe("tutor_lektion_weiter")).toEqual([]);
    expect(chat.zustand().satz).toBe("Der Betrag.");
  });

  it("the round of the end failed after the last Weiter: the next Weiter asks for it again (A8, #643)", async () => {
    // The core wrote `wb_plan_ende` before the round of the end, so the plan reads done.
    let fertig = false;
    befehle.tutor_lektion_stand = () => planStand("lektion", fertig);
    befehle.tutor_lektion_weiter = () => {
      fertig = true;
      return Promise.reject("Netz weg");
    };
    await freiSteuerung.lade();
    await plan.lies("B1");
    await planWeiter("B1");
    expect(plan.stand("B1")?.fertig).toBe(true);
    expect(planDran("B1")).toBe("plan");

    befehle.tutor_lektion_weiter = () => ergebnis("Zusammengefasst.");
    await planWeiter("B1");
    expect(aufrufe("tutor_lektion_weiter")[1].nochmal).toBe(true);
    expect(planDran("B1")).toBeNull();
  });

  it("free mode: Enter on „Daraus mache ich drei Schritte“ makes the plan, then step one (test point 12)", async () => {
    const vorschlag =
      "Daraus mache ich drei Schritte:\n1. Was ein Wellenpaket ist\n2. Zwei Geschwindigkeiten\n3. Warum es zerläuft\nPasst das?";
    befehle.tutor_frei_stand = () => freiStand(vorschlag);
    let gibt: PlanStand | null = null;
    befehle.tutor_lektion_stand = () => gibt;
    befehle.tutor_plan_frei = () => {
      gibt = planStand("frei");
      return "P1";
    };
    befehle.tutor_lektion_weiter = () => ergebnis("Ein Wellenpaket …");
    await freiSteuerung.lade();
    await plan.lies("B1");
    expect(istVorschlag(vorschlag)).toBe(true);
    expect(istVorschlag("Daraus mache ich gern etwas.")).toBe(false);
    expect(planDran("B1")).toBe("vorschlag");

    await planWeiter("B1");
    expect(aufrufe("tutor_plan_frei")).toEqual([
      { brett: "B1", text: vorschlag },
    ]);
    expect(aufrufe("tutor_lektion_weiter")[0]).toMatchObject({
      brett: "B1",
      nochmal: false,
    });
    expect(plan.stand("B1")?.ablauf).toBe("frei");
  });

  it("a double Enter on the proposal makes one plan and asks for step one once", async () => {
    const vorschlag =
      "Daraus mache ich drei Schritte:\n1. Was ein Wellenpaket ist\n2. Zwei Geschwindigkeiten\n3. Warum es zerläuft\nPasst das?";
    befehle.tutor_frei_stand = () => freiStand(vorschlag);
    let gibt: PlanStand | null = null;
    befehle.tutor_lektion_stand = () => gibt;
    befehle.tutor_plan_frei = () => {
      gibt = planStand("frei");
      return "P1";
    };
    befehle.tutor_lektion_weiter = () => ergebnis("Ein Wellenpaket …");
    await freiSteuerung.lade();
    await plan.lies("B1");

    await Promise.all([planWeiter("B1"), planWeiter("B1")]);
    expect(aufrufe("tutor_plan_frei")).toHaveLength(1);
    expect(aufrufe("tutor_lektion_weiter")).toHaveLength(1);
  });

  it("without a plan and without a proposal Weiter stays the whiteboard's own", async () => {
    befehle.tutor_frei_stand = () =>
      freiStand("Der k-Vektor zeigt, wohin die Welle läuft.");
    befehle.tutor_lektion_stand = () => null;
    await freiSteuerung.lade();
    await plan.lies("B1");
    expect(planDran("B1")).toBeNull();
    befehle.tutor_lektion_stand = () => planStand("lektion", true);
    await plan.lies("B1");
    expect(planDran("B1")).toBeNull();
  });

  it("reports when the tutor is not ready instead of failing silently", async () => {
    befehle.tutor_frei_stand = () => ({ ...freiStand(), bereit: false, grund: "Kein Schlüssel hinterlegt." });
    befehle.tutor_lektion_stand = () => planStand();
    await freiSteuerung.lade();
    await plan.lies("B1");
    await expect(planWeiter("B1")).rejects.toThrow("Kein Schlüssel hinterlegt.");
  });
});

describe("die Punkte (0.7, A5; 0.8, A1)", () => {
  let ziel: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    ziel = document.createElement("div");
    root = createRoot(ziel);
  });
  afterEach(() => act(() => root.unmount()));

  it("top bar: where he is on the left, colored steps with parts in the middle, status slot on the right, display only (0.8, A1, test point 1)", async () => {
    const weg = fuelle("marke", ({ brett, stand }) => (
      <span className="plan-marke" data-probe="marke">
        {`${brett}:${stand.ablauf}`}
      </span>
    ));
    try {
      await act(async () =>
        root.render(<PunkteUebersicht stand={planStand()} titel="Blatt 5" cortex="Optik" brett="B1" />),
      );
      const leiste = ziel.querySelector('[data-testid="plan-uebersicht"]')!;
      expect(leiste.getAttribute("aria-label")).toBe(
        "Schritt 2 von 3: Gauß, Teil 1 von 2",
      );
      expect(leiste.querySelector(".plan-titel")!.textContent).toBe("Blatt 5");
      expect(leiste.querySelector(".plan-cortex")!.textContent).toBe("Optik");
      const schritte = [...leiste.querySelectorAll<HTMLElement>(".plan-schritt")];
      expect(schritte.map((s) => s.className)).toEqual([
        "plan-schritt besucht",
        "plan-schritt aktuell",
        "plan-schritt kommend",
      ]);
      // Done shows a check, current shows its number and parts, open shows its number.
      expect(schritte[0].textContent).toBe("✓");
      expect(schritte[1].textContent).toContain("2");
      expect(schritte[1].querySelectorAll(".plan-teil")).toHaveLength(2);
      expect(schritte[2].textContent).toBe("3");
      // Semantic colors from tokens.css, never green (--ok) for steps.
      expect(schritte.map((s) => s.style.getPropertyValue("--c"))).toEqual([
        "var(--farbe-aufgabe)",
        "var(--farbe-skript)",
        "var(--farbe-hilfe)",
      ]);
      // Right slot receives board and plan state; clicking a step opens the step-jump + cancel menu.
      expect(leiste.querySelector('.plan-marken [data-probe="marke"]')?.textContent).toBe("B1:lektion");
      expect(leiste.querySelectorAll("button.plan-schritt")).toHaveLength(3);
      await act(async () => (schritte[1] as HTMLButtonElement).click());
      const menue = leiste.querySelector(".plan-menue");
      expect(menue).not.toBeNull();
      expect(menue!.querySelectorAll(".plan-menue-zeile")).toHaveLength(4);
      expect(menue!.querySelectorAll(".plan-menue-teil")).toHaveLength(3);
      expect(menue!.textContent).toContain("Neu erstellen (anderes Modell …)");
      expect(menue!.querySelector(".plan-menue-ab")?.textContent).toBe("Lektion abbrechen");
    } finally {
      weg();
    }
  });

  it("explains the plan bar via Hilfe and gives menu items clear tooltips (#3110)", async () => {
    await act(async () =>
      root.render(<PunkteUebersicht stand={planStand()} titel="Blatt 5" cortex="Optik" brett="B1" />),
    );
    const leiste = ziel.querySelector<HTMLElement>('[data-testid="plan-uebersicht"]')!;
    const hilfeKnopf = leiste.querySelector<HTMLButtonElement>("button.hilfe-zeichen")!;
    expect(hilfeKnopf).not.toBeNull();
    const tooltip = leiste.querySelector<HTMLElement>('[role="tooltip"]')!;
    expect(tooltip.hidden).toBe(true);
    expect(tooltip.textContent).toContain("Menü");
    act(() => hilfeKnopf.click());
    expect(tooltip.hidden).toBe(false);

    // Step buttons and menu rows carry clear tooltips.
    const schritt = leiste.querySelector<HTMLButtonElement>("button.plan-schritt")!;
    expect(schritt.title).toContain("Schritt-Menü");
    await act(async () => schritt.click());
    const menue = leiste.querySelector<HTMLElement>(".plan-menue")!;
    for (const btn of menue.querySelectorAll<HTMLButtonElement>("button")) {
      expect(btn.title.trim().length).toBeGreaterThan(0);
    }

    // `.plan-uebersicht` raises its stacking context when a Hilfe popover is open so `.wb-kopf` never covers it.
    const css = readFileSync("src/brett/lektion.css", "utf8");
    expect(css).toMatch(/\.plan-uebersicht:has\(\.hilfe-text:not\(\[hidden\]\)\)\s*\{[^}]*z-index:\s*var\(--z-schwebend\)/);
  });

  it("a done or the current step with tiles jumps to them on the board, the plan stays; open steps do not (issue 1173)", async () => {
    const st = planStand();
    st.schritte[0].kacheln = ["k1", "k2"];
    st.schritte[1].kacheln = ["k3"];
    st.schritte[2].kacheln = ["k4"];
    const gezeigt: unknown[] = [];
    const hin = (e: Event) => gezeigt.push((e as CustomEvent).detail);
    document.addEventListener(KACHEL_ZEIGEN, hin);
    try {
      await act(async () => root.render(<PunkteUebersicht stand={st} titel="Zustände und Messungen" cortex="Theoretische Physik III" />));
      const knoepfe = [...ziel.querySelectorAll<HTMLButtonElement>("button.plan-schritt")];
      expect(knoepfe.map((k) => k.getAttribute("aria-label"))).toEqual([
        "1. Fluss: auf dem Brett zeigen",
        "2. Gauß: auf dem Brett zeigen",
      ]);
      // The step to come stays a plain mark.
      expect(ziel.querySelector("span.plan-schritt.kommend")).not.toBeNull();
      await act(async () => knoepfe[0].click());
      await act(async () => knoepfe[1].click());
      expect(gezeigt).toEqual([["k1", "k2"], ["k3"]]);
      // Nothing is asked of the core: the plan does not move.
      expect(ruf).not.toHaveBeenCalled();
      // Title and Cortex whole in the tooltip; cut at the end in CSS, never at the start.
      expect(ziel.querySelector(".plan-ort")!.getAttribute("title")).toBe("Zustände und Messungen · Theoretische Physik III");
      const css = readFileSync("src/brett/lektion.css", "utf8");
      const regel = css.slice(css.indexOf(".plan-titel,\n.plan-cortex {"), css.indexOf("}", css.indexOf(".plan-titel,\n.plan-cortex {")));
      expect(regel).toMatch(/text-overflow:\s*ellipsis/);
      expect(regel).toMatch(/min-width:\s*0/);
    } finally {
      document.removeEventListener(KACHEL_ZEIGEN, hin);
    }
  });

  it("FB3451: shows exercise theory chips inline alongside task steps in the top bar and jumps to the theory tile on click", async () => {
    const st: PlanStand = {
      ...planStand("uebung"),
      theorie: [
        {
          titel: "a1",
          stand: "aktuell",
          teile: [],
          kacheln: ["th1"],
          weg: { nummer: "a1", zustand: "aktuell", hauptkachel: "th1", platz: [0, 0, 20, 12], nebenkacheln: [] },
        },
      ],
    };
    const gezeigt: unknown[] = [];
    const hin = (e: Event) => gezeigt.push((e as CustomEvent).detail);
    document.addEventListener(KACHEL_ZEIGEN, hin);
    try {
      await act(async () =>
        root.render(<PunkteUebersicht stand={st} titel="Blatt 5" cortex="Optik" brett="B1" />),
      );
      const leiste = ziel.querySelector('[data-testid="plan-uebersicht"]')!;
      // Theory chip renders directly in .plan-schritte right before the active task (no dropdown click needed).
      const schritte = [...leiste.querySelectorAll<HTMLElement>(".plan-schritte > .plan-schritt")];
      expect(schritte.map((s) => s.textContent)).toEqual(["✓", "Theorie", "2", "3"]);
      const theorieKnopf = leiste.querySelector<HTMLButtonElement>("button.plan-schritt-theorie.aktuell")!;
      expect(theorieKnopf).not.toBeNull();
      expect(theorieKnopf.style.getPropertyValue("--c")).toBe("var(--farbe-skript)");
      await act(async () => theorieKnopf.click());
      expect(gezeigt).toEqual([["th1"]]);

      // Upcoming theory without a laid tile still appears inline beside the tasks.
      const kommend: PlanStand = {
        ...planStand("uebung"),
        theorie: [{ titel: "a1", stand: "kommend", teile: [], kacheln: [] }],
      };
      await act(async () =>
        root.render(<PunkteUebersicht stand={kommend} titel="Blatt 5" cortex="Optik" brett="B1" />),
      );
      expect(ziel.querySelector("span.plan-schritt-theorie.kommend")?.textContent).toBe("Theorie");
    } finally {
      document.removeEventListener(KACHEL_ZEIGEN, hin);
    }
  });

  it("the bar's height follows a wrap and shrinks back when the window widens (0.8, A1)", async () => {
    let melde = () => {};
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(f: () => void) {
          melde = f;
        }
        observe() {}
        disconnect() {}
      },
    );
    let hoehe = 76;
    const weg = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(() => hoehe);
    try {
      await act(async () => root.render(<PunkteUebersicht stand={planStand()} />));
      expect(ziel.style.getPropertyValue("--plan-h")).toBe("76px");
      hoehe = 44;
      act(() => melde());
      expect(ziel.style.getPropertyValue("--plan-h")).toBe("44px");
    } finally {
      weg.mockRestore();
      vi.unstubAllGlobals();
    }
    // The bar must not hold its own measured height as its floor, or it never shrinks.
    const css = readFileSync("src/brett/lektion.css", "utf8");
    const regel = css.slice(css.indexOf(".plan-uebersicht {"), css.indexOf("}", css.indexOf(".plan-uebersicht {")));
    expect(regel).not.toMatch(/min-height:\s*var\(--plan-h\)/);
  });

  it("free mode: one dot per step, filled up to the step now, joined by strokes (design)", async () => {
    await act(async () =>
      root.render(<PunkteFrei stand={planStand("frei")} />),
    );
    expect(
      [...ziel.querySelectorAll(".plan-punkt")].map((p) =>
        p.classList.contains("voll"),
      ),
    ).toEqual([true, true, false]);
    expect(
      [...ziel.querySelector(".plan-frei")!.children].map((k) => k.tagName),
    ).toEqual(["SPAN", "I", "SPAN", "I", "SPAN"]);
  });

  it("VF-13: abbrechen stops running playback and tutor turn before logging wb_plan_ende", async () => {
    let abbrechReject!: (err: Error) => void;
    befehle.tutor_frei_stand = () => ({ bereit: true, grund: null, budget: null, chat_id: "C1", verlauf: [], laeuft: false });
    befehle.tutor_frei_hintergrund_ansage = () => null;
    befehle.tutor_frei_frage = () =>
      new Promise((_, reject) => {
        abbrechReject = reject;
      });
    befehle.tutor_frei_abbrechen = () => {
      abbrechReject(new Error("abgebrochen"));
      return null;
    };
    befehle.wb_protokoll = () => null;
    befehle.tutor_lektion_stand = () => planStand();

    await act(async () => freiSteuerung.lade());
    abspiel.beginne("B1", [{ punkt: 0, tafel: "T1", fragen: [], formeln: [], drehbuch: [{ satz: "Eins.", befehle: [] }] }]);
    expect(istBrettGestoppt("B1")).toBe(false);

    // Start an in-flight tutor turn.
    let laufendeFrage: Promise<boolean>;
    act(() => {
      laufendeFrage = freiSteuerung.frage("Frage?", {
        ansicht: "tutor",
        fach: null,
        blatt: null,
        brett: { id: "B1", schritt: null, schritte: 0 },
      });
    });
    expect(freiSteuerung.laeuft()).toBe(true);

    try {
      await act(async () =>
        root.render(<PunkteUebersicht stand={planStand()} titel="Blatt 5" cortex="Optik" brett="B1" />),
      );
      await act(async () => ziel.querySelector<HTMLButtonElement>("button.plan-schritt")!.click());
      await act(async () => ziel.querySelector<HTMLButtonElement>(".plan-menue-ab")!.click());
      await act(async () => {
        await laufendeFrage!;
      });

      expect(istBrettGestoppt("B1")).toBe(true);
      expect(freiSteuerung.laeuft()).toBe(false);
      expect(aufrufe("tutor_frei_abbrechen")).toHaveLength(1);
      expect(aufrufe("wb_protokoll")).toContainEqual({
        ereignis: { art: "wb_plan_ende", brett: "B1", plan: "P1" },
      });
    } finally {
      abspiel.leere();
      await act(async () => freiSteuerung.frisch());
    }
  });

  it("VF-13: springe reports planWeiter errors without writing duplicate wb_schritt or retrying planWeiter", async () => {
    vergissFehler(leseFehler());
    befehle.wb_ab_punkt = () => null;
    befehle.tutor_lektion_stand = () => planStand();
    befehle.tutor_frei_stand = () => ({ bereit: false, grund: "Kein Schlüssel hinterlegt.", budget: null, chat_id: null, verlauf: [], laeuft: false });
    await act(async () => freiSteuerung.lade());

    try {
      await act(async () =>
        root.render(<PunkteUebersicht stand={planStand()} titel="Blatt 5" cortex="Optik" brett="B1" />),
      );
      await act(async () => ziel.querySelector<HTMLButtonElement>("button.plan-schritt")!.click());
      const schritt3 = [...ziel.querySelectorAll<HTMLButtonElement>(".plan-menue-zeile")].find((b) =>
        b.textContent?.includes("Anwendung"),
      )!;
      expect(schritt3).toBeTruthy();

      await act(async () => schritt3.click());

      expect(aufrufe("wb_ab_punkt")).toEqual([{ brett: "B1", nummer: 3, nochmal: true }]);
      const schrittEvents = aufrufe("wb_protokoll").filter(
        (a) => (a as { ereignis?: { art?: string } }).ereignis?.art === "wb_schritt",
      );
      expect(schrittEvents).toHaveLength(0);
      // plan.lies ran once in nachWegBefehl and once inside planWeiter, never a third time from the fallback.
      expect(aufrufe("tutor_lektion_stand")).toHaveLength(2);
      expect(leseFehler().some((z) => z.includes("[lektion]") && z.includes("Kein Schlüssel hinterlegt."))).toBe(true);
    } finally {
      vergissFehler(leseFehler());
    }
  });

  it("VF-13: springe falls back to wb_schritt only when wb_ab_punkt fails, and still reports planWeiter errors", async () => {
    vergissFehler(leseFehler());
    befehle.wb_ab_punkt = () => {
      throw new Error("wb_ab_punkt nicht unterstützt");
    };
    befehle.wb_protokoll = () => null;
    befehle.tutor_lektion_stand = () => planStand();
    befehle.tutor_frei_stand = () => ({ bereit: false, grund: "Fallback-Tutor-Fehler.", budget: null, chat_id: null, verlauf: [], laeuft: false });
    await act(async () => freiSteuerung.lade());

    try {
      await act(async () =>
        root.render(<PunkteUebersicht stand={planStand()} titel="Blatt 5" cortex="Optik" brett="B1" />),
      );
      await act(async () => ziel.querySelector<HTMLButtonElement>("button.plan-schritt")!.click());
      const schritt3 = [...ziel.querySelectorAll<HTMLButtonElement>(".plan-menue-zeile")].find((b) =>
        b.textContent?.includes("Anwendung"),
      )!;

      await act(async () => schritt3.click());

      expect(aufrufe("wb_protokoll")).toContainEqual({
        ereignis: { art: "wb_schritt", brett: "B1", plan: "P1", schritt: 2 },
      });
      expect(leseFehler().some((z) => z.includes("[lektion]") && z.includes("Fallback-Tutor-Fehler."))).toBe(true);
    } finally {
      vergissFehler(leseFehler());
    }
  });
});

describe("auf der Seite Tutor (0.7, A5)", () => {
  let ziel: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    ziel = document.createElement("div");
    document.body.append(ziel);
    root = createRoot(ziel);
  });
  afterEach(() => {
    act(() => root.unmount());
    document.body.innerHTML = "";
  });

  it("the menu of the plus opens the window with the Cortex of the open board", async () => {
    tutorBrett.setze({ art: "brett", brett: "B1", titel: "Gauß" });
    befehle.whiteboards_liste = () => [
      { id: "B1", titel: "Gauß", cortex: "T3", zuletzt: "" },
    ];
    befehle.tutor_lektion_start = () => ({ cortex: "T3", quellen: [] });
    befehle.dateien_vaults = () => [];
    await act(async () => root.render(<><WhiteboardKopf /><StartFenster /></>));
    // The way in is the menu of the plus in the head (3. 12.), no button of its own any more.
    await act(() => vi.waitFor(() => expect(ziel.querySelector(".wb-kopf")?.textContent).toContain("T3")));
    await act(async () => ziel.querySelector<HTMLButtonElement>('button[aria-label="Neu oder öffnen"]')!.click());
    await act(async () =>
      [...ziel.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent === "Lektion")!.click(),
    );
    expect(lektionFenster.zustand()).toEqual({ cortex: "T3" });
    expect(
      document.querySelector('[role="dialog"]')?.getAttribute("aria-label"),
    ).toBe("Lektion erstellen");
    expect(aufrufe("tutor_lektion_start")[0]).toEqual({
      datei: null,
      cortex: "T3",
    });
  });

  it("free mode: the tutor window shows his steps until Enter makes them the plan (test point 12)", async () => {
    const vorschlag =
      "Daraus mache ich drei Schritte:\n1. Was ein Wellenpaket ist\n2. Zwei Geschwindigkeiten $v_g$\n3. Warum es zerläuft\nPasst das?";
    befehle.tutor_frei_stand = () => freiStand(vorschlag);
    befehle.tutor_lektion_stand = () => null;
    tutorBrett.setze({ art: "brett", brett: "B1", titel: "Wellen" });
    await act(async () => freiSteuerung.lade());
    await act(async () => plan.lies("B1"));
    await act(async () => root.render(<PlanVorschlag ansicht="tutor" />));
    const f = ziel.querySelector('[data-testid="plan-vorschlag"]')!;
    expect(f.querySelector(".frage-kopf")!.textContent).toBe(
      "Daraus mache ich 3 Schritte",
    );
    expect(f.querySelectorAll("li")).toHaveLength(3);
    befehle.tutor_lektion_stand = () => planStand("frei");
    await act(async () => plan.lies("B1"));
    expect(ziel.querySelector('[data-testid="plan-vorschlag"]')).toBeNull();
  });

  it("free mode: his proposal takes the place of a question left open, one thing in the tutor window (test Z2, Z-E3)", async () => {
    const vorschlag = "Daraus mache ich drei Schritte:\n1. Was ein Wellenpaket ist\n2. Zwei Geschwindigkeiten\n3. Warum es zerläuft\nPasst das?";
    befehle.tutor_frei_stand = () => freiStand();
    befehle.tutor_lektion_stand = () => null;
    befehle.wb_verlauf = () => [];
    tutorBrett.setze({ art: "brett", brett: "B1", titel: "Wellen" });
    await act(async () => freiSteuerung.lade());
    await act(async () => plan.lies("B1"));
    const frage = { brett: "B1", frage: "K1", text: "Was läuft?", optionen: [{ text: "A" }, { text: "B" }] };
    await act(async () => root.render(<ChatFrage frage={frage} onBeantwortet={() => {}} onFehler={() => {}} />));
    expect(ziel.querySelector('[data-testid="chat-frage"]')).not.toBeNull();
    befehle.tutor_frei_stand = () => freiStand(vorschlag);
    await act(async () => freiSteuerung.lade());
    expect(ziel.querySelector('[data-testid="chat-frage"]')).toBeNull();
  });

  it("a lesson opens on the unified whiteboard with plan overview, free mode drops it", async () => {
    tutorBrett.setze({ art: "brett", brett: "B1", titel: "Gauß" });
    befehle.tutor_lektion_stand = () => planStand();
    befehle.wb_verlauf = () => [];
    befehle.whiteboards_liste = () => [];
    befehle.brett_lesen = () => ({
      id: "B1",
      titel: "Gauß",
      elemente: [],
      fremde: [],
      verbindungen: [],
      schritte: [],
      gemeldet: [],
    });
    await act(async () => root.render(<TutorSeite />));
    expect(ziel.querySelector(".tutor-whiteboard.mit-plan")).not.toBeNull();
    expect(ziel.querySelector(".brett-raum")).not.toBeNull();
    befehle.tutor_lektion_stand = () => planStand("frei");
    await act(async () => plan.lies("B1"));
    expect(ziel.querySelector(".plan-uebersicht")).toBeNull();
    expect(
      ziel.querySelector(".tutor-whiteboard")!.classList.contains("mit-plan"),
    ).toBe(false);
  });

  it("offers the right-edge drawer slot `rand` on TutorSeite for the Zettel (0.8, A1)", async () => {
    const weg = fuelle("rand", ({ brett }) => <aside data-probe="zettel">{`Zettel:${brett}`}</aside>);
    try {
      tutorBrett.setze({ art: "brett", brett: "B1", titel: "Blatt 5" });
      befehle.tutor_lektion_stand = () => null;
      befehle.wb_verlauf = () => [];
      befehle.whiteboards_liste = () => [{ id: "B1", titel: "Blatt 5", cortex: "Optik", zuletzt: "" }];
      befehle.brett_lesen = () => ({
        id: "B1",
        titel: "Blatt 5",
        elemente: [],
        fremde: [],
        verbindungen: [],
        schritte: [],
        gemeldet: [],
      });
      await act(async () => root.render(<TutorSeite />));
      expect(ziel.querySelector('.tutor-whiteboard > .wb-rand [data-probe="zettel"]')?.textContent).toBe("Zettel:B1");
    } finally {
      weg();
    }
  });
});

describe("die eingerahmte Stelle im Skriptum (0.7, A5, test point 4)", () => {
  it("frames the lines a text was found on, a little wider, within the page", () => {
    expect(umrahme([])).toBeNull();
    const r = umrahme([
      { x: 0.2, y: 0.3, b: 0.5, h: 0.02 },
      { x: 0.1, y: 0.32, b: 0.3, h: 0.02 },
    ])!;
    expect(r.x).toBeCloseTo(0.09);
    expect(r.y).toBeCloseTo(0.29);
    expect(r.x + r.b).toBeCloseTo(0.71);
    expect(r.y + r.h).toBeCloseTo(0.35);
    const rand = umrahme([{ x: 0, y: 0.99, b: 1, h: 0.01 }])!;
    expect([rand.x, rand.b, rand.y + rand.h]).toEqual([0, 1, 1]);
  });
});

describe("Lektion im Chat starten (0.7, A9)", () => {
  let ziel: HTMLDivElement;
  let root: Root;
  // The shell's event `wb` (a line came to the log), as `tauriBrettApi.beiVerlauf` hears it.
  let wb: (() => void)[];
  beforeEach(() => {
    wb = [];
    vi.mocked(listen).mockImplementation(async (name, bei) => {
      const f = () => (bei as (e: unknown) => void)({ payload: null });
      if (name === "wb") wb.push(f);
      return () => void (wb = wb.filter((g) => g !== f));
    });
    ziel = document.createElement("div");
    document.body.append(ziel);
    root = createRoot(ziel);
    tutorBrett.setze({ art: "brett", brett: "B1", titel: "Gauß" });
    befehle.whiteboards_liste = () => [];
    befehle.tutor_lektion_start = () => ({
      cortex: "T3",
      quellen: [
        { datei: "D1", pfad: "T3/Skriptum.pdf", gewaehlt: false },
        { datei: "D2", pfad: "T3/Notizen.md", gewaehlt: true },
        { datei: "D3", pfad: "T3/Blatt 5.pdf", gewaehlt: false },
      ],
    });
  });
  afterEach(() => {
    act(() => root.unmount());
    document.body.innerHTML = "";
    vi.mocked(listen).mockImplementation(async () => () => {});
  });
  // Each test its own `t`: what the head noted stays between tests, as in the app.
  let t = 0;
  const imChat = (seite: string, dateien = ["D1", "D3"]) => {
    const z = { dateien, was: "Gaußsches Gesetz", seite, cortex: "T3", t: `T${++t}` };
    return () => z;
  };
  // Like Shell + WhiteboardKopf: the hook and the window (LP1) stay mounted across views, the hook switches to Tutor on open.
  function AppKopf({ start = "tutor" }: { start?: string }) {
    const [seite, setSeite] = useState(start);
    useLektionImChat(() => setSeite("tutor"));
    return (
      <>
        {seite === "tutor" && <WhiteboardKopf />}
        <StartFenster />
      </>
    );
  }
  const einhaengen = async (start = "tutor") => {
    befehle.tutor_lektion_im_chat = () => null;
    await act(async () => root.render(<AppKopf start={start} />));
  };
  const zeile = () => act(async () => wb.forEach((f) => f()));
  const knopf = (text: string) =>
    [...document.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === text,
    )!;
  const angehakt = () =>
    [
      ...document.querySelectorAll<HTMLInputElement>(
        '.lektion-quellen input[type="checkbox"]',
      ),
    ].map((b) => b.checked);

  it("„mit diesen Quellen“: the window opens on one sheet with his sources and topic, once per line", async () => {
    await einhaengen();
    befehle.tutor_lektion_im_chat = imChat("start");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await zeile();
    expect(aufrufe("tutor_lektion_start")[0]).toEqual({
      datei: null,
      cortex: "T3",
    });
    expect(angehakt()).toEqual([true, true, false]);
    expect(document.querySelector<HTMLInputElement>("#lektion-was")!.value).toBe("Gaußsches Gesetz");
    expect(knopf("Los").disabled).toBe(false);

    // Closed without Go: the same line does not open it again.
    await act(async () => knopf("×").click());
    await zeile();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    // The same request again is a new line (Vorab-Prüfung #673, M1): it opens again.
    befehle.tutor_lektion_im_chat = imChat("start");
    await zeile();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it("a line from before a restart opens nothing at the first event (Vorab-Prüfung #673, M1)", async () => {
    befehle.tutor_lektion_im_chat = imChat("quellen");
    await act(async () => root.render(<AppKopf />));
    await zeile();
    expect(lektionFenster.zustand()).toBeNull();
  });

  it("opens from another view while the whiteboard head is unmounted (#673, M1)", async () => {
    await einhaengen("notizen");
    expect(ziel.querySelector('button[aria-label="Lektion"]')).toBeNull();
    befehle.tutor_lektion_im_chat = imChat("start");
    await zeile();
    expect(document.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBe("Lektion erstellen");
    expect(knopf("Los").disabled).toBe(false);
  });

  it("a source the list does not show is not ticked and not sent (Vorab-Prüfung #673, S1)", async () => {
    await einhaengen();
    befehle.tutor_lektion_im_chat = imChat("start", ["D1", "X9"]);
    befehle.tutor_lektion_vorbereiten = () => new Promise(() => {});
    await zeile();
    await act(async () => knopf("Los").click());
    expect(aufrufe("tutor_lektion_vorbereiten")[0].wunsch).toMatchObject({
      quellen: ["D1"],
    });
  });

  it("„anpassen“: the window opens on one sheet with his sources ticked and topic filled", async () => {
    await einhaengen();
    befehle.tutor_lektion_im_chat = imChat("quellen");
    await zeile();
    expect(angehakt()).toEqual([true, true, false]);
    expect(
      document.querySelector<HTMLInputElement>("#lektion-was")!.value,
    ).toBe("Gaußsches Gesetz");
  });

  it("„frei ohne Quellen“ writes no line: nothing opens", async () => {
    befehle.tutor_lektion_im_chat = () => null;
    await act(async () => root.render(<AppKopf />));
    await zeile();
    expect(lektionFenster.zustand()).toBeNull();
    // Once on mounting, once for the event.
    expect(aufrufe("tutor_lektion_im_chat")).toHaveLength(2);
  });

  it("the questions at the start show without a box of their own that scrolls (test point 29)", () => {
    const stil = document.createElement("style");
    // From the app folder: under happy-dom `?raw` gives CSS empty.
    stil.textContent = readFileSync("src/brett/lektion.css", "utf8");
    document.head.appendChild(stil);
    document.body.innerHTML = `<div class="lektion-seite"><div class="lektion-fragen"></div></div>`;
    const fragen = getComputedStyle(document.querySelector(".lektion-fragen")!);
    expect(fragen.maxHeight || "none").toBe("none");
    expect(fragen.overflowY || "visible").toBe("visible");
    // Too low a window scrolls the page, the buttons below stay.
    expect(
      getComputedStyle(document.querySelector(".lektion-seite")!).overflowY,
    ).toBe("auto");
    stil.remove();
  });

  it("uses edited sources/topic after a failed Los instead of re-sending the stale wish", async () => {
    const klick = (text: string) => act(async () => knopf(text).click());
    const tippe = async (el: HTMLInputElement, wert: string) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      await act(async () => {
        setter.call(el, wert);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    befehle.tutor_lektion_start = () => ({
      cortex: "T3",
      quellen: [
        { datei: "D1", pfad: "T3/Skriptum.pdf", gewaehlt: true },
        { datei: "D2", pfad: "T3/Notizen.md", gewaehlt: false },
      ],
    });
    let versuch = 0;
    befehle.tutor_lektion_vorbereiten = () => {
      if (++versuch === 1) throw "context_length_exceeded";
      return new Promise(() => {});
    };
    await act(async () => root.render(<LektionFenster wo={{ datei: "D1" }} />));
    await klick("Los");
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("zu lang");

    // Unchecking D1 leaves no sources and no topic -> primary button must be disabled.
    const boxen = () => [...document.querySelectorAll<HTMLInputElement>('.lektion-quellen input[type="checkbox"]')];
    await act(async () => boxen()[0].click());
    expect(knopf("Neu versuchen").disabled).toBe(true);

    // Typing a new topic -> second attempt sends the updated wish (without D1).
    await tippe(document.querySelector<HTMLInputElement>("#lektion-was")!, "Nur Gauß");
    expect(knopf("Neu versuchen").disabled).toBe(false);
    await klick("Neu versuchen");
    expect(aufrufe("tutor_lektion_vorbereiten")[1].wunsch).toMatchObject({ quellen: [], was: "Nur Gauß" });
  });

  it("does not close on backdrop mousedown, keeping inputs intact until closed via Abbrechen or × (#2581)", async () => {
    const klick = (text: string) => act(async () => knopf(text).click());
    const tippe = async (el: HTMLInputElement, wert: string) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      await act(async () => {
        setter.call(el, wert);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    befehle.tutor_lektion_start = () => ({
      cortex: "T3",
      quellen: [{ datei: "D2", pfad: "T3/Notizen.md", gewaehlt: true }],
    });

    lektionFenster.oeffne({ datei: "D2" });
    await act(async () => root.render(<StartFenster />));
    const feld = document.querySelector<HTMLInputElement>("#lektion-was")!;
    await tippe(feld, "Maxwell-Gleichungen");

    const schleier = document.querySelector<HTMLElement>('[data-testid="dialog-schleier"]')!;
    await act(async () => {
      schleier.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    expect(lektionFenster.zustand()).not.toBeNull();
    expect(document.querySelector<HTMLInputElement>("#lektion-was")?.value).toBe("Maxwell-Gleichungen");

    await klick("×");
    expect(lektionFenster.zustand()).toBeNull();
  });

  it("shows a calm loading state without flashing partial form controls while sources load (#2574)", async () => {
    let ladeFertig: (v: unknown) => void = () => {};
    befehle.tutor_lektion_start = () => new Promise((ja) => (ladeFertig = ja));

    await act(async () => root.render(<LektionFenster wo={{ datei: "D2" }} />));
    expect(document.querySelector(".lektion-laden")?.textContent).toContain("Quellen werden geladen");
    expect(document.querySelector("#lektion-was")).toBeNull();
    expect(document.querySelector("fieldset.lektion-wahl")).toBeNull();
    expect(document.body.textContent).not.toContain("Deine Dateien");

    await act(async () =>
      ladeFertig({
        cortex: "T3",
        quellen: [{ datei: "D2", pfad: "T3/Notizen.md", gewaehlt: true }],
      }),
    );
    expect(document.querySelector(".lektion-laden")).toBeNull();
    expect(document.querySelector("#lektion-was")).not.toBeNull();
    expect(document.querySelector("fieldset.lektion-wahl")).not.toBeNull();
  });

  it("places prepared lesson tiles in the 2D Matrix-Raster cell given by weg.matrix", async () => {
    const angehaengt: Record<string, unknown>[] = [];
    const matrixStand: PlanStand = {
      plan: "P1",
      ablauf: "lektion",
      fertig: false,
      selbst: true,
      abschnitte: "A1",
      schritte: [
        {
          titel: "Einstieg",
          stand: "aktuell",
          teile: [],
          weg: {
            nummer: "1",
            zustand: "aktuell",
            nebenkacheln: [],
            platz: [3, 3, 116, 44],
            matrix: { raster: "Lektion", col: 0, row: 0, spanB: 2, spanH: 1, buchstabe: "A" },
          },
        },
        {
          titel: "Bild",
          stand: "kommend",
          teile: [],
          weg: {
            nummer: "2",
            zustand: "kommt",
            nebenkacheln: [],
            platz: [123, 3, 116, 92],
            matrix: { raster: "Lektion", col: 2, row: 0, spanB: 2, spanH: 2, buchstabe: "B" },
          },
        },
      ],
    };
    befehle.erklaer_abschnitte = () => [
      { punkt: 0, tafel: "T1", drehbuch: [{ satz: "Hallo" }], fragen: [], formeln: [] },
      { punkt: 1, tafel: "T2", drehbuch: [{ satz: "Bild" }], fragen: [], formeln: [] },
    ];
    befehle.erklaer_stand = () => ({
      abschnitte: [
        { punkt: 0, spielbar: true },
        { punkt: 1, spielbar: true },
      ],
    });
    befehle.tutor_lektion_stand = () => matrixStand;
    befehle.tutor_lektion_abschnitt = () => 1;
    befehle.brett_lesen = () => ({
      id: "B1",
      titel: "Matrix",
      elemente: [{ art: "tafel", id: "K1", ziel: "T1", x: 3, y: 3, b: 116, h: 44, raster: "Lektion", col: 0, row: 0, spanB: 2, spanH: 1, buchstabe: "A" }],
      fremde: [],
      verbindungen: [],
      schritte: [],
      gemeldet: [],
    });
    befehle.brett_anhaengen = (args) => {
      angehaengt.push(args.ereignis as Record<string, unknown>);
      return {};
    };
    await plan.lies("B1");
    await planWeiter("B1", {
      lesen: async () => befehle.brett_lesen({}) as never,
      anhaengen: async (_b: string, e: unknown) => {
        angehaengt.push(e as Record<string, unknown>);
        return {} as never;
      },
    } as never);
    expect(angehaengt).toHaveLength(1);
    const el = angehaengt[0].element as Record<string, unknown>;
    expect(el.art).toBe("tafel");
    expect(el.ziel).toBe("T2");
    expect(el.raster).toBe("Lektion");
    expect(el.col).toBe(2);
    expect(el.row).toBe(0);
    expect(el.spanB).toBe(2);
    expect(el.spanH).toBe(2);
    expect(el.buchstabe).toBe("B");
    expect([el.x, el.y, el.b, el.h]).toEqual([123, 3, 116, 92]);
  });

  it("places legacy column tiles without matrix fields at weg.platz verbatim", async () => {
    const angehaengt: Record<string, unknown>[] = [];
    const altStand: PlanStand = {
      plan: "P1",
      ablauf: "lektion",
      fertig: false,
      selbst: true,
      abschnitte: "A1",
      schritte: [
        { titel: "Einstieg", stand: "besucht", teile: [], weg: { nummer: "1", zustand: "fertig", nebenkacheln: [], platz: [0, 0, 96, 54], hauptkachel: "K1" } },
        { titel: "Bild", stand: "aktuell", teile: [], weg: { nummer: "2", zustand: "aktuell", nebenkacheln: [], platz: [0, 58, 96, 54] } },
      ],
    };
    befehle.erklaer_abschnitte = () => [
      { punkt: 0, tafel: "T1", drehbuch: [{ satz: "Alt" }], fragen: [], formeln: [] },
      { punkt: 1, tafel: "T2", drehbuch: [{ satz: "Neu" }], fragen: [], formeln: [] },
    ];
    befehle.erklaer_stand = () => ({ abschnitte: [{ punkt: 0, spielbar: true }, { punkt: 1, spielbar: true }] });
    befehle.tutor_lektion_stand = () => altStand;
    befehle.tutor_lektion_abschnitt = () => 1;
    const altBrett = {
      id: "B1",
      titel: "Alt",
      elemente: [{ art: "tafel", id: "K1", ziel: "T1", x: 0, y: 0, b: 96, h: 54 }],
      fremde: [],
      verbindungen: [],
      schritte: [],
      gemeldet: [],
    };
    befehle.brett_lesen = () => altBrett;
    await plan.lies("B1");
    await planWeiter("B1", {
      lesen: async () => altBrett as never,
      anhaengen: async (_b: string, e: unknown) => {
        angehaengt.push(e as Record<string, unknown>);
        return {} as never;
      },
    } as never);
    expect(angehaengt).toHaveLength(1);
    const el = angehaengt[0].element as Record<string, unknown>;
    expect([el.x, el.y, el.b, el.h]).toEqual([0, 58, 96, 54]);
    expect(el.raster).toBeUndefined();
    expect(el.col).toBeUndefined();
    expect(el.row).toBeUndefined();
  });

  it("uses the free origin computed by the core in weg.platz without resetting to [0, 0]", async () => {
    const angehaengt: Record<string, unknown>[] = [];
    const matrixStand: PlanStand = {
      plan: "P1",
      ablauf: "lektion",
      fertig: false,
      selbst: true,
      abschnitte: "A1",
      schritte: [
        {
          titel: "Einstieg",
          stand: "aktuell",
          teile: [],
          weg: {
            nummer: "1",
            zustand: "aktuell",
            nebenkacheln: [],
            platz: [47, 3, 116, 44],
            matrix: { raster: "Lektion", col: 0, row: 0, spanB: 2, spanH: 1, buchstabe: "A" },
          },
        },
      ],
    };
    befehle.erklaer_abschnitte = () => [{ punkt: 0, tafel: "T1", drehbuch: [{ satz: "Hallo" }], fragen: [], formeln: [] }];
    befehle.erklaer_stand = () => ({ abschnitte: [{ punkt: 0, spielbar: true }] });
    befehle.tutor_lektion_stand = () => matrixStand;
    befehle.tutor_lektion_abschnitt = () => 0;
    const brett = {
      id: "B2",
      titel: "Mit Notiz",
      elemente: [{ art: "text", id: "N1", x: 0, y: 0, b: 40, h: 30, text: "Notiz" }],
      fremde: [],
      verbindungen: [],
      schritte: [],
      gemeldet: [],
    };
    befehle.brett_lesen = () => brett;
    await plan.lies("B2");
    await planWeiter("B2", {
      lesen: async () => brett as never,
      anhaengen: async (_b: string, e: unknown) => {
        angehaengt.push(e as Record<string, unknown>);
        return {} as never;
      },
    } as never);
    expect(angehaengt).toHaveLength(1);
    const el = angehaengt[0].element as Record<string, unknown>;
    expect([el.x, el.y, el.b, el.h]).toEqual([47, 3, 116, 44]);
    expect(el.raster).toBe("Lektion");
  });

  it("VF-03: lektionImChat does not swallow a chat start while another lesson window is shown", async () => {
    lektionFenster.leere();
    const zeit = `2026-12-29T01:00:00Z-${Math.random()}`;
    befehle.tutor_lektion_im_chat = () => ({
      dateien: ["D1"],
      was: "Maxwells Gleichungen",
      seite: "start",
      cortex: "T3",
      t: zeit,
    });
    const k = lektionFenster.oeffne({ cortex: "T3", was: "Alt" });
    try {
      let geoeffnet = 0;
      await lektionImChat(false, () => geoeffnet++);
      expect(geoeffnet).toBe(0);
      expect(lektionFenster.gezeigt()?.was).toBe("Alt");

      lektionFenster.schliesse(k);
      await lektionImChat(false, () => geoeffnet++);
      expect(geoeffnet).toBe(1);
      expect(lektionFenster.gezeigt()?.was).toBe("Maxwells Gleichungen");
    } finally {
      lektionFenster.leere();
    }
  });

  it("VF-03: plan.lies discards a stale out-of-order tutor_lektion_stand response", async () => {
    plan.leere();
    let resolveAlt!: (v: PlanStand) => void;
    let resolveNeu!: (v: PlanStand) => void;
    let aufruf = 0;
    befehle.tutor_lektion_stand = () =>
      new Promise<PlanStand>((resolve) => {
        if (aufruf++ === 0) resolveAlt = resolve;
        else resolveNeu = resolve;
      });

    const pAlt = plan.lies("B_RACE");
    const pNeu = plan.lies("B_RACE");

    const neuerStand: PlanStand = {
      plan: "P1",
      ablauf: "lektion",
      fertig: true,
      selbst: false,
      schritte: [{ titel: "Schritt 1", stand: "besucht", teile: [] }],
    };
    const alterStand: PlanStand = {
      plan: "P1",
      ablauf: "lektion",
      fertig: false,
      selbst: false,
      schritte: [{ titel: "Schritt 1", stand: "aktuell", teile: [] }],
    };

    resolveNeu(neuerStand);
    await pNeu;
    expect(plan.stand("B_RACE")).toEqual(neuerStand);

    resolveAlt(alterStand);
    await pAlt;
    expect(plan.stand("B_RACE")).toEqual(neuerStand);
  });

  it("VF-08: double-clicking Go invokes tutor_lektion_go only once", async () => {
    let fertig!: (v: unknown) => void;
    befehle.tutor_lektion_go = () => new Promise((ja) => (fertig = ja));
    befehle.tutor_lektion_stand = () => planStand();
    befehle.tutor_lektion_weiter = () => ergebnis("Schritt eins.");

    const wieder = {
      id: "V-VF08-DBL",
      was: "lektion" as const,
      art: "bereit" as const,
      zeilen: [],
      wunsch: {
        cortex: "T3",
        quellen: ["D1"],
        was: "Gauß",
        stil: { sprache: "normal", naehe: "genau", genauigkeit: "normal" },
      },
      ergebnis: {
        plan: { titel: "Gaußsches Gesetz", schritte: [{ titel: "Fluss", teile: [] }] },
        gelesen: [],
        antwort: ergebnis("…"),
        chat: "C1",
      },
      fehler: null,
    };

    await act(async () => root.render(<LektionFenster wo={{ datei: "D1", wieder }} />));
    const goKnopf = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Go")!;
    expect(goKnopf).toBeTruthy();

    await act(async () => {
      goKnopf.click();
      goKnopf.click();
    });
    expect(aufrufe("tutor_lektion_go")).toHaveLength(1);

    await act(async () => {
      fertig({ kopf: { id: "NEU-DBL", titel: "Gaußsches Gesetz", ordner: "T3" }, plan: "P1" });
    });
  });

  it("VF-08: post-close error in go() is reported via meldeAppFehler instead of swallowed", async () => {
    vergissFehler(leseFehler());
    lektionFenster.leere();
    befehle.tutor_lektion_go = () => ({
      kopf: { id: "NEU-ERR", titel: "Gaußsches Gesetz", ordner: "T3" },
      plan: "P1",
    });
    befehle.tutor_lektion_stand = () => planStand();
    const starteSpy = vi.spyOn(tutorWartet, "starte").mockRejectedValueOnce(new Error("post-close-boom"));

    const wieder = {
      id: "V-VF08-ERR",
      was: "lektion" as const,
      art: "bereit" as const,
      zeilen: [],
      wunsch: {
        cortex: "T3",
        quellen: ["D1"],
        was: "Gauß",
        stil: { sprache: "normal", naehe: "genau", genauigkeit: "normal" },
      },
      ergebnis: {
        plan: { titel: "Gaußsches Gesetz", schritte: [{ titel: "Fluss", teile: [] }] },
        gelesen: [],
        antwort: ergebnis("…"),
        chat: "C1",
      },
      fehler: null,
    };

    try {
      lektionFenster.oeffne({ datei: "D1", wieder });
      await act(async () => root.render(<StartFenster />));
      const goKnopf = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Go")!;
      expect(goKnopf).toBeTruthy();

      await act(async () => {
        goKnopf.click();
      });

      expect(lektionFenster.gezeigt()).toBeNull();
      expect(leseFehler().some((z) => z.includes("[lektion]") && z.includes("post-close-boom"))).toBe(true);
    } finally {
      starteSpy.mockRestore();
      vergissFehler(leseFehler());
      lektionFenster.leere();
    }
  });

  it("BF-T09: plays section questions after Drehbuch before advancing chapter, handles erklaerung, kleiner and nachhaken", async () => {
    const brett = "B_T09";
    tutorBrett.setze({ art: "brett", brett, titel: "Gauß" });
    befehle.wb_verlauf = () => [];
    befehle.tutor_lektion_stand = () => planStand();
    let schrittRufe = 0;
    befehle.tutor_lektion_abschnitt = () => (schrittRufe++ === 0 ? 0 : 1);
    const fakeBrett = { id: brett, titel: "Gauß", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
    befehle.brett_lesen = () => fakeBrett;
    befehle.brett_anhaengen = () => ({});

    const abschnittMitFrage = {
      punkt: 0,
      tafel: "T1",
      drehbuch: [{ satz: "Einstiegssatz.", befehle: [] }],
      formeln: [],
      fragen: [
        {
          text: "Warum ist der Deckelfluss null?",
          optionen: [
            { text: "Feld steht senkrecht", erklaerung: "Genau umgekehrt: das Feld liegt parallel zum Deckel." },
            { text: "Feld liegt parallel", erklaerung: "Richtig, das Skalarprodukt verschwindet." },
          ],
          richtig: [1],
          nachhaken: "Was wäre, wenn der Zylinder schief stünde?",
          kleiner: {
            text: "Welcher Winkel liegt zwischen Feld und Deckelnormale?",
            optionen: [
              { text: "0 Grad", erklaerung: "Dann wäre cos(0) = 1." },
              { text: "90 Grad", erklaerung: "Genau, cos(90°) = 0." },
            ],
            richtig: [1],
            nachhaken: "Und was folgt daraus für das Skalarprodukt?",
          },
        },
      ],
    };
    const abschnitt2 = { punkt: 1, tafel: "T2", drehbuch: [{ satz: "Kapitel zwei.", befehle: [] }], formeln: [], fragen: [] };

    abspiel.beginne(brett, [abschnittMitFrage, abschnitt2]);
    await act(async () => root.render(<FragenImFenster ansicht="tutor" />));

    // Step 1: starts chapter 0 (line 0), no question yet.
    await act(async () => planWeiter(brett));
    expect(aufrufe("tutor_lektion_abschnitt")).toHaveLength(1);
    expect(abspielFrage.stand(brett)).toBeNull();
    expect(ziel.querySelector('[data-testid="abspiel-frage"]')).toBeNull();

    // Step 2: after last Drehbuch line, Weiter activates fragen[0] instead of advancing to chapter 2.
    await act(async () => planWeiter(brett));
    expect(aufrufe("tutor_lektion_abschnitt")).toHaveLength(1);
    expect(abspielFrage.stand(brett)?.frage).toEqual(abschnittMitFrage.fragen[0]);
    const karte = () => ziel.querySelector('[data-testid="abspiel-frage"]')!;
    expect(karte()).not.toBeNull();
    expect(karte().textContent).toContain("Warum ist der Deckelfluss null?");

    // Wrong option shows erklaerung and marks option wrong.
    const knopfNachText = (t: string) =>
      [...karte().querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.includes(t))!;
    await act(async () => knopfNachText("Feld steht senkrecht").click());
    expect(karte().textContent).toContain("Genau umgekehrt: das Feld liegt parallel zum Deckel.");
    expect(knopfNachText("Feld steht senkrecht").className).toContain("falsch");

    // „Weiß ich nicht“ activates kleiner.
    await act(async () => knopfNachText("Weiß ich nicht").click());
    expect(karte().textContent).toContain("Kleinere Frage");
    expect(karte().textContent).toContain("Welcher Winkel liegt zwischen Feld und Deckelnormale?");

    // Right answer shows erklaerung + nachhaken and switches action to „Weiter“.
    await act(async () => knopfNachText("90 Grad").click());
    expect(karte().textContent).toContain("Genau, cos(90°) = 0.");
    expect(ziel.querySelector('[data-testid="abspiel-frage-nachhaken"]')?.textContent).toBe(
      "Und was folgt daraus für das Skalarprodukt?",
    );

    // Only now does Weiter advance to chapter 2.
    await act(async () => knopfNachText("Weiter").click());
    expect(aufrufe("tutor_lektion_abschnitt")).toHaveLength(2);
    expect(abspielFrage.stand(brett)).toBeNull();
    expect(abspiel.tafel(brett)).toBe("T2");
    expect(ziel.querySelector('[data-testid="abspiel-frage"]')).toBeNull();
  });

  it("BF-T09: direct right answer shows nachhaken and halteBrett clears active abspielFrage", async () => {
    const brett = "B_T09_HALT";
    tutorBrett.setze({ art: "brett", brett, titel: "Gauß" });
    befehle.wb_verlauf = () => [];
    befehle.tutor_lektion_stand = () => planStand();
    befehle.tutor_lektion_abschnitt = () => 0;
    befehle.brett_lesen = () => ({ id: brett, titel: "Gauß", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] });
    befehle.brett_anhaengen = () => ({});

    abspiel.beginne(brett, [
      {
        punkt: 0,
        tafel: "T1",
        drehbuch: [{ satz: "Satz.", befehle: [] }],
        formeln: [],
        fragen: [
          {
            text: "Hauptfrage?",
            optionen: [{ text: "Richtig", erklaerung: "Passt." }],
            richtig: [0],
            nachhaken: "Warum gilt das allgemein?",
          },
        ],
      },
    ]);
    await act(async () => root.render(<FragenImFenster ansicht="tutor" />));
    await act(async () => planWeiter(brett));
    await act(async () => planWeiter(brett));

    const karte = ziel.querySelector('[data-testid="abspiel-frage"]')!;
    const richtigKnopf = [...karte.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.includes("Richtig"))!;
    await act(async () => richtigKnopf.click());
    expect(ziel.querySelector('[data-testid="abspiel-frage-nachhaken"]')?.textContent).toBe("Warum gilt das allgemein?");

    await act(async () => halteBrett(brett));
    expect(abspielFrage.stand(brett)).toBeNull();
    expect(ziel.querySelector('[data-testid="abspiel-frage"]')).toBeNull();
  });
});

describe("Live-Protokoll Scrollbar-Abstand (FB3494)", () => {
  it("hält rechts in .lektion-live-liste Platz für Overlay- und klassische Scrollbars frei", () => {
    const css = readFileSync("src/brett/lektion.css", "utf8");
    const treffer = css.match(/\.lektion-live-liste\s*\{([^}]*)\}/);
    expect(treffer).not.toBeNull();
    const regel = treffer![1];
    expect(regel).toMatch(/overflow-x:\s*hidden;/);
    expect(regel).toMatch(/overflow-y:\s*auto;/);
    expect(regel).toMatch(/scrollbar-gutter:\s*stable;/);
    expect(regel).toMatch(/scrollbar-width:\s*thin;/);
    expect(regel).toMatch(/min-width:\s*0;/);
    expect(regel).toMatch(/(?:padding:\s*var\(--s-fein\)\s+var\(--s4\)\s+0\s+0;|padding-right:\s*var\(--s4\);)/);
  });
});

describe("Lektion-Kachel statt leerem Platzhalter (Karte 3478)", () => {
  beforeEach(() => {
    befehle = {
      tutor_frei_stand: () => freiStand(),
    };
    ruf.mockImplementation((cmd, args) => {
      const fn = befehle[cmd];
      return fn ? Promise.resolve(fn((args ?? {}) as Record<string, unknown>)) : Promise.resolve(null);
    });
    abspiel.leere();
    plan.leere();
    chat.setze({ satz: null });
  });

  it("pusht das von tauriBrettApi.anhaengen zurückgegebene Brett sofort an useBrett", async () => {
    const kistenBox = document.createElement("div");
    document.body.appendChild(kistenBox);
    const root = createRoot(kistenBox);
    const basis = { id: "B1", titel: "Quantenoptik", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
    const gelegt = { ...basis, elemente: [{ art: "tafel", id: "K1", ziel: "T1", x: 0, y: 0, b: 96, h: 54, wer: "tutor" }] };
    befehle.brett_lesen = () => basis;
    befehle.brett_anhaengen = () => gelegt;

    function Ansicht() {
      const { stand } = useBrett(tauriBrettApi, "B1");
      return <span data-testid="elemente">{stand?.elemente.map((e) => e.id).join(",") ?? ""}</span>;
    }

    try {
      await act(async () => root.render(<Ansicht />));
      expect(kistenBox.textContent).toBe("");
      await act(async () => {
        await tauriBrettApi.anhaengen("B1", { art: "brett_lege", wer: "tutor", element: gelegt.elemente[0] });
      });
      expect(kistenBox.textContent).toBe("K1");
    } finally {
      await act(async () => root.unmount());
      kistenBox.remove();
    }
  });

  it("aktualisiert plan.lies nach lege, spricht bei Fehler nicht über den Platzhalter und erlaubt Wiederholen", async () => {
    let gelegt = false;
    let versuche = 0;
    const basePlan: PlanStand = {
      plan: "P1",
      ablauf: "lektion",
      fertig: false,
      selbst: false,
      abschnitte: "AB1",
      schritte: [
        {
          titel: "Quantenlicht",
          stand: "aktuell",
          teile: [],
          weg: { nummer: "1", zustand: "aktuell", nebenkacheln: [], platz: [0, 0, 96, 54] },
        },
      ],
    };
    befehle.tutor_lektion_stand = () => ({
      ...basePlan,
      schritte: [
        {
          ...basePlan.schritte[0],
          weg: { ...basePlan.schritte[0].weg!, ...(gelegt ? { hauptkachel: "K1" } : {}) },
        },
      ],
    });
    befehle.erklaer_abschnitte = () => [
      { punkt: 0, tafel: "T1", fragen: [], formeln: [], drehbuch: [{ satz: "Jetzt liegt Kachel eins.", befehle: [{ schritt: 1 }] }] },
    ];
    befehle.erklaer_stand = (a) => ({ plan: a.plan, geplant: a.geplant, bereit: 1, abschnitte: [{ punkt: 0, bereit: true, spielbar: true }] });
    befehle.tutor_lektion_abschnitt = () => 0;
    befehle.brett_lesen = () => ({ id: "B1", titel: "Q", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] });
    befehle.brett_anhaengen = () => {
      versuche++;
      if (versuche === 1) return Promise.reject("Platte voll");
      gelegt = true;
      return { id: "B1", titel: "Q", elemente: [{ art: "tafel", id: "K1", ziel: "T1", x: 0, y: 0, b: 96, h: 54 }], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
    };

    await freiSteuerung.lade();
    await plan.lies("B1");
    await expect(planWeiter("B1")).rejects.toBe("Platte voll");
    expect(chat.zustand().satz).toBeNull();
    expect(kachelFehler.stand("B1")).toEqual({ punkt: 0, tafel: "T1", text: "Platte voll" });
    expect(plan.stand("B1")?.schritte[0].weg?.hauptkachel).toBeUndefined();

    await wiederholeKachel("B1");
    expect(kachelFehler.stand("B1")).toBeNull();
    expect(plan.stand("B1")?.schritte[0].weg?.hauptkachel).toBe("K1");
    expect(chat.zustand().satz).toBe("Jetzt liegt Kachel eins.");
  });

  it("räumt kachelFehler bei restNeu ab, ohne die verworfene vorbereitete Tafel wieder hinzulegen", async () => {
    const basePlan: PlanStand = {
      plan: "P1",
      ablauf: "lektion",
      fertig: false,
      selbst: false,
      abschnitte: "AB1",
      schritte: [
        {
          titel: "Quantenlicht",
          stand: "aktuell",
          teile: [],
          weg: { nummer: "1", zustand: "aktuell", nebenkacheln: [], platz: [0, 0, 96, 54] },
        },
      ],
    };
    let anhaengAufrufe = 0;
    let weiterAufrufe = 0;
    befehle.tutor_lektion_stand = () => basePlan;
    befehle.erklaer_abschnitte = () => [
      { punkt: 0, tafel: "T1", fragen: [], formeln: [], drehbuch: [{ satz: "Alt.", befehle: [{ schritt: 1 }] }] },
    ];
    befehle.erklaer_stand = (a) => ({ plan: a.plan, geplant: a.geplant, bereit: 1, abschnitte: [{ punkt: 0, bereit: true, spielbar: true }] });
    befehle.tutor_lektion_abschnitt = () => 0;
    befehle.brett_lesen = () => ({ id: "B1", titel: "Q", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] });
    befehle.brett_anhaengen = () => {
      anhaengAufrufe++;
      return Promise.reject("Platte voll");
    };
    befehle.tutor_lektion_weiter = () => {
      weiterAufrufe++;
      return ergebnis("Neu gebaut.");
    };

    await freiSteuerung.lade();
    await plan.lies("B1");
    await expect(planWeiter("B1")).rejects.toBe("Platte voll");
    expect(kachelFehler.stand("B1")?.tafel).toBe("T1");
    expect(anhaengAufrufe).toBe(1);

    await restNeu("B1", 1);
    expect(kachelFehler.stand("B1")).toBeNull();
    expect(anhaengAufrufe).toBe(1);
    expect(weiterAufrufe).toBe(1);
  });

  it("sets/clears chat.spielt during abspiel, preserves (plan, punkt, zeile) on pause, and resumes cleanly on zurueck/planWeiter (Karte 3352)", async () => {
    vi.useFakeTimers();
    const { Bruecke } = await import("../applet/bruecke");
    const { KACHEL_FAHREN } = await import("./geometrie");
    const { lesezeit } = await import("./block");
    const { tempo } = await import("./tempo");
    const gefahren: unknown[] = [];
    const onFahren = (e: Event) => gefahren.push((e as CustomEvent).detail);
    document.addEventListener(KACHEL_FAHREN, onFahren);
    try {
      const brett = "B_SA_AB";
      befehle.tutor_lektion_stand = () => planStand("lektion", false);
      befehle.tutor_lektion_abschnitt = () => 1;
      await plan.lies(brett);
      tutorBrett.setze({ art: "brett", brett, titel: "Gauß" });
      chat.setze({ satz: null, angehalten: false, spielt: null, halt: false, seitenast: null });

      const gesendet: unknown[] = [];
      abspiel.kachel("T_SA", new Bruecke({ postMessage: (m: unknown) => gesendet.push(m) } as never), "EL_T_SA");
      abspiel.beginne(brett, [
        {
          punkt: 1,
          tafel: "T_SA",
          fragen: [],
          formeln: [],
          drehbuch: [
            { satz: "Erste Erklärzeile.", befehle: [{ schritt: 1 }] },
            { satz: "Zweite Erklärzeile.", befehle: [{ schritt: 2 }] },
          ],
        },
      ]);
      const fakeApi = {
        lesen: async () => ({ id: brett, titel: "Gauß", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] }),
        anhaengen: async () => ({}),
      } as never;

      await planWeiter(brett, fakeApi);
      expect(abspiel.laeuft()).toBe(true);
      expect(chat.zustand().spielt).toEqual({ brett, block: "abspiel:1", kachel: "EL_T_SA" });
      expect(chat.zustand().satz).toBe("Erste Erklärzeile.");

      // Pause for a side question: preserves (plan, punkt, zeile), sets chat.seitenast, keeps chat.spielt.
      chat.setze({ angehalten: true });
      expect(abspiel.laeuft()).toBe(false);
      expect(abspiel.pausiertOrt(brett)).toEqual({ brett, plan: "P1", punkt: 1, zeile: 0, tafel: "T_SA" });
      expect(chat.zustand().seitenast).toMatchObject({ brett, plan: "P1", punkt: 1, zeile: 0 });
      expect(chat.zustand().spielt).toEqual({ brett, block: "abspiel:1", kachel: "EL_T_SA" });

      // Return via 1-click zurueck(): restores tile, focuses tile, clears seitenast, resumes at line 0.
      gefahren.length = 0;
      expect(abspiel.zurueck(brett)).toBe(true);
      expect(chat.zustand().angehalten).toBe(false);
      expect(chat.zustand().seitenast).toBeNull();
      expect(abspiel.pausiertOrt(brett)).toBeNull();
      expect(abspiel.laeuft()).toBe(true);
      expect(gefahren).toContain("EL_T_SA");
      expect(chat.zustand().satz).toBe("Erste Erklärzeile.");

      // Pause again and return via planWeiter() without skipping the paused line.
      chat.setze({ angehalten: true });
      expect(abspiel.pausiertOrt(brett)?.zeile).toBe(0);
      await planWeiter(brett, fakeApi);
      expect(abspiel.laeuft()).toBe(true);
      expect(chat.zustand().satz).toBe("Erste Erklärzeile.");

      // Natural end of Drehbuch clears chat.spielt.
      await vi.advanceTimersByTimeAsync(lesezeit("Erste Erklärzeile.", tempo.wert()) + lesezeit("Zweite Erklärzeile.", tempo.wert()) + 500);
      expect(abspiel.laeuft()).toBe(false);
      expect(chat.zustand().spielt).toBeNull();
    } finally {
      document.removeEventListener(KACHEL_FAHREN, onFahren);
      abspiel.leere();
      chat.setze({ satz: null, angehalten: false, spielt: null, halt: false, seitenast: null });
      tutorBrett.setze(null);
      vi.useRealTimers();
    }
  });

  it("BF-T18: exports abspiel.ort in FreiKontext and forwards wb_befehl on VERLAUF_EREIGNIS to bruecke.befehl exactly once (Karte 3323)", async () => {
    const { tauriFreiApi } = await import("../tutor/frei/api");
    const brett = "B_T18";
    const planId = "01J0000000000000000000T180";
    const tafel = "T_T18";
    let wb: (() => void)[] = [];
    vi.mocked(listen).mockImplementation(async (name, bei) => {
      const f = () => (bei as (e: unknown) => void)({ payload: null });
      if (name === VERLAUF_EREIGNIS) wb.push(f);
      return () => void (wb = wb.filter((g) => g !== f));
    });

    const ziel = document.createElement("div");
    document.body.append(ziel);
    const root = createRoot(ziel);
    function StandLaeufer() {
      usePlanStand(brett);
      return null;
    }

    try {
      befehle.tutor_lektion_stand = () => ({
        ...planStand("lektion", false),
        plan: planId,
        abschnitte: planId,
      });
      befehle.tutor_lektion_abschnitt = () => 0;
      befehle.tutor_frei_frage = () => ({
        text: "Hier ist das Feld.",
        abgelehnt: false,
        kosten_usd: 0,
        warnungen: [],
        karten: [],
        vorhaben: [],
      });

      const bruecke = { befehl: vi.fn() };
      abspiel.beginne(brett, [
        {
          punkt: 0,
          tafel,
          fragen: [],
          formeln: [],
          drehbuch: [
            { satz: "Erster Satz.", befehle: [{ schritt: 1 }] },
            { satz: "Zweiter Satz.", befehle: [] },
          ],
        },
      ]);
      const fakeApi = {
        lesen: async () => ({ id: brett, titel: "Gauß", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] }),
        anhaengen: async () => ({}),
      } as never;

      await act(async () => root.render(<StandLaeufer />));
      await plan.lies(brett);
      await planWeiter(brett, fakeApi);
      abspiel.kachel(tafel, bruecke as never);
      bruecke.befehl.mockClear();

      // abspiel.ort + lektion.ts:kontext + tauriFreiApi.frage all carry erklaer_ort.
      expect(abspiel.ort(brett)).toEqual({ plan: planId, punkt: 0, zeile: 0 });
      expect(kontext(brett).erklaer_ort).toEqual({ plan: planId, punkt: 0, zeile: 0 });

      ruf.mockClear();
      await tauriFreiApi.frage("Was ist das Feld?", { ansicht: "tutor", fach: null, blatt: null, brett: { id: brett, schritt: 0, schritte: 1 } }, () => {});
      const frageAufruf = ruf.mock.calls.find(([cmd]) => cmd === "tutor_frei_frage");
      expect((frageAufruf?.[1] as { kontext?: { erklaer_ort?: unknown } })?.kontext?.erklaer_ort).toEqual({
        plan: planId,
        punkt: 0,
        zeile: 0,
      });

      // VERLAUF_EREIGNIS delivers wb_befehl via erklaer_proben_offen({ plan }) exactly once,
      // including two events logged within the same second (append-only index in dedup key).
      const befehl1 = { zeige: { art: "kreis", teil: "feld" } };
      const befehl2 = { weg: true };
      const gleicheSekunde = "2026-12-31T23:00:00Z";
      befehle.erklaer_proben_offen = (args) => {
        if ((args as { plan?: string } | undefined)?.plan === planId) {
          return [
            { art: "wb_befehl", plan: planId, punkt: 0, zeile: 0, tafel, befehle: [befehl1], t: gleicheSekunde },
            { art: "wb_befehl", plan: planId, punkt: 0, zeile: 0, tafel, befehle: [befehl2], t: gleicheSekunde },
          ];
        }
        return [];
      };

      expect(wb.length).toBeGreaterThan(0);
      await act(async () => {
        wb.forEach((f) => f());
        await Promise.resolve();
        await Promise.resolve();
      });
      await act(async () => {
        wb.forEach((f) => f());
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(bruecke.befehl).toHaveBeenCalledTimes(2);
      expect(bruecke.befehl).toHaveBeenNthCalledWith(1, befehl1);
      expect(bruecke.befehl).toHaveBeenNthCalledWith(2, befehl2);
    } finally {
      act(() => root.unmount());
      ziel.remove();
      vi.mocked(listen).mockImplementation(async () => () => {});
      abspiel.leere();
      chat.setze({ satz: null, angehalten: false, spielt: null, halt: false, seitenast: null });
    }
  });
});

