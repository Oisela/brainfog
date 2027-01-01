// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChronikEintrag } from "../../../../typen/ChronikEintrag";
import type { GehirnAnsicht } from "../../../../typen/GehirnAnsicht";
import { tutorBrainErfahrungZurueck, type TutorBrainUebersicht } from "../../api";
import { abschlussBus } from "../abschlussBus";
import { ansicht, FACH1, knoten, stand } from "../testdaten";
import { bereiteVerweisSpruenge, GehirnVisualTab, leseKortexFarben } from "./GehirnVisualTab";

vi.mock("../../api", async (original) => ({
  ...(await original<typeof import("../../api")>()),
  gehirnAnsicht: vi.fn(async () => ansicht([], [])),
  gehirnChronik: vi.fn(async () => []),
  tutorBrainUebersicht: vi.fn(async () => null),
  tutorBrainErfahrungZurueck: vi.fn(async () => ({
    id: "exp-1",
    regel: "Erst Skizze, dann Formel",
    grund: "Nutzerfeedback",
    seit: "2026-12-18",
  })),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function erstelleCanvas2dStub(): CanvasRenderingContext2D {
  const noop = () => {};
  const grad = { addColorStop: noop };
  return {
    arc: noop,
    arcTo: noop,
    beginPath: noop,
    clearRect: noop,
    closePath: noop,
    createRadialGradient: () => grad,
    drawImage: noop,
    fill: noop,
    fillRect: noop,
    fillText: noop,
    lineTo: noop,
    measureText: (t: string) => ({ width: t.length * 6 }),
    moveTo: noop,
    restore: noop,
    rotate: noop,
    save: noop,
    scale: noop,
    setLineDash: noop,
    setTransform: noop,
    stroke: noop,
    strokeText: noop,
    translate: noop,
    fillStyle: "",
    font: "",
    globalAlpha: 1,
    globalCompositeOperation: "source-over",
    lineJoin: "miter",
    lineWidth: 1,
    strokeStyle: "",
    textAlign: "left",
    textBaseline: "alphabetic",
  } as unknown as CanvasRenderingContext2D;
}

function echteVaultDaten(): {
  gehirn: GehirnAnsicht;
  brain: TutorBrainUebersicht;
  chronik: ChronikEintrag[];
} {
  const heute = new Date().toISOString().slice(0, 10);
  const gehirn: GehirnAnsicht = {
    ...ansicht(
      [
        knoten("K-BEUG", {
          titel: "Beugungsbedingung",
          aussage: "Gangdifferenz entspricht Vielfachem der Wellenlänge.",
          fach: "F1",
          thema: "T11",
          beherrschung: "allein",
          stand: stand({ staerke: 0.9, koennen: "sitzt", belege: 4, tage: 2, zuletzt: heute }),
          verweise: [{ art: "lektion", lektion: "L-BEUG", lektion_titel: "Beugung Grundlagen", thema: "T11" }],
          notizen: [{ id: "N-1", titel: "Eigene Herleitung" }],
          haengt_an: ["K-LAUE"],
        }),
        knoten("K-LAUE", {
          titel: "Laue-Gleichung",
          fach: "F1",
          thema: "T12",
          beherrschung: "mit_hilfe",
          stand: stand({ staerke: 0.45, koennen: "wackelig", belege: 2, tage: 1, zuletzt: heute }),
          folgt_aus: [["K-BEUG"]],
        }),
      ],
      [FACH1],
    ),
    kanten: [
      {
        von: "K-BEUG",
        nach: "K-LAUE",
        art: "folgt",
        staerke: 0.65,
        gemeinsam: 2,
        seit: heute,
        zuletzt: heute,
        frische: "neu",
      },
    ],
    themen: [
      {
        thema: "T11",
        staerke: 0.9,
        vertrauen: 0.85,
        knoten: 1,
        kaum: 0,
        wackelig: 0,
        sitzt: 1,
        schwaechste: ["K-BEUG"],
        anfang: { allein: 2, mit_hilfe: 0, gesamt: 2, staerke: 0.9, zuletzt: heute },
        durchgerechnet: { allein: 1, mit_hilfe: 0, gesamt: 1, staerke: 0.8, zuletzt: heute },
        wirkt: {
          arten: [
            {
              art: "skizze",
              titel: "Skizze",
              fragen_allein: 2,
              fragen_gesamt: 2,
              daumen_hoch: 1,
              daumen_runter: 0,
            },
          ],
          zeile: "Skizze",
        },
      },
    ],
  };

  const brain: TutorBrainUebersicht = {
    haupt_brain: {
      begleitung_version: 3,
      begleitung_ueberschrieben: false,
      didaktik_module: ["Eigener Versuch zuerst", "Hilfeleiter"],
      skills_version: 5,
      modus_prompts: ["lektion", "uebung"],
    },
    nutzer_gedaechtnis: {
      profil_vorhanden: true,
      profil_vorschau: "Lernt gern mit kurzen Zwischenfragen.",
      globale_erfahrungen: [
        {
          id: "exp-1",
          regel: "Erst Skizze, dann Formel",
          grund: "Nutzerfeedback",
          seit: heute,
        },
      ],
      cortex_erfahrungen: {},
      cortex_lernregeln: {
        E4: [
          {
            id: "cx-1",
            cortex: "E4",
            text: "Wellenvektor immer fett markieren",
            quelle: "Chat",
            seit: heute,
          },
        ],
      },
      max_regeln_je_bereich: 15,
    },
  };

  const chronik: ChronikEintrag[] = [
    {
      t: new Date().toISOString(),
      art: "lektion",
      titel: "Beugung Grundlagen",
      anzahl: 1,
      aktion: null,
      wer: null,
      ziel: { art: "fach", fach: "F1", thema: "T11", probe: false },
    },
  ];

  return { gehirn, brain, chronik };
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  abschlussBus.leere();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => erstelleCanvas2dStub());
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  host.remove();
  abschlussBus.leere();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("GehirnVisualTab Render-Loop (#2093)", () => {
  it("löst im Leerlauf nach dem Initial-Frame keine weiteren requestAnimationFrame-Calls aus", async () => {
    vi.useFakeTimers();
    const rafSpy = vi.spyOn(window, "requestAnimationFrame");
    const { gehirn, brain, chronik } = echteVaultDaten();

    await act(async () => {
      root.render(<GehirnVisualTab gehirnDaten={gehirn} brainDaten={brain} chronikDaten={chronik} />);
    });

    await act(async () => {
      vi.advanceTimersByTime(50);
    });
    const nachInitial = rafSpy.mock.calls.length;
    expect(nachInitial).toBeGreaterThanOrEqual(1);

    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    expect(rafSpy.mock.calls.length).toBe(nachInitial);

    const g2Btn = Array.from(host.querySelectorAll("button")).find((b) =>
      /G2 Vorlagen/.test(b.textContent ?? ""),
    );
    expect(g2Btn).toBeTruthy();
    await act(async () => {
      g2Btn!.click();
    });
    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    const nachKamera = rafSpy.mock.calls.length;
    expect(nachKamera).toBeGreaterThan(nachInitial);

    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    expect(rafSpy.mock.calls.length).toBe(nachKamera);
  });
});

describe("GehirnVisualTab echte Vault- & Cortex-Daten (AT2525)", () => {
  it("zeigt echte Vault-Knoten, Cortex-Lernregeln, Lernprofil und Chronik ohne Demo-Strings", async () => {
    const { gehirn, brain, chronik } = echteVaultDaten();
    await act(async () => {
      root.render(<GehirnVisualTab gehirnDaten={gehirn} brainDaten={brain} chronikDaten={chronik} />);
    });

    const text = host.textContent ?? "";
    expect(text).toContain("Beugungsbedingung");
    expect(text).toContain("Wellenvektor immer fett markieren");
    expect(text).toContain("Erst Skizze, dann Formel");
    expect(text).toContain("Lernt gern mit kurzen Zwischenfragen.");
    expect(text).toContain("Beugung Grundlagen");
    expect(text).not.toContain("Lindner");
    expect(text).not.toContain("Optik-Skript");
    expect(text).not.toContain("Brewster");
    expect(text).not.toContain("Residuensatz");
    expect(text).not.toContain("Potentialtopf");
  });

  it("zeigt im leeren Vault einen ruhigen Leerzustand ohne Canvas oder Fake-Knoten", async () => {
    await act(async () => {
      root.render(<GehirnVisualTab gehirnDaten={ansicht([], [])} brainDaten={null} chronikDaten={[]} />);
    });

    const leer = host.querySelector('[data-testid="gehirn-leer"]');
    expect(leer).not.toBeNull();
    expect(host.querySelector('[data-testid="gehirn-3d-canvas"]')).toBeNull();
    expect(host.textContent).not.toContain("Lindner");
    expect(host.textContent).not.toContain("Optik-Skript");
    expect(host.textContent).not.toContain("Brewster");
    expect(host.textContent).not.toContain("Residuensatz");
  });

  it("führt echtes 1-Klick-Undo nur für Vault-Erfahrungen aus und schützt G1", async () => {
    const { gehirn, brain, chronik } = echteVaultDaten();
    const onBrainNeu = vi.fn();
    await act(async () => {
      root.render(
        <GehirnVisualTab
          gehirnDaten={gehirn}
          brainDaten={brain}
          chronikDaten={chronik}
          onBrainGeaendert={onBrainNeu}
        />,
      );
    });

    const g1Btn = Array.from(host.querySelectorAll("button")).find((b) => /G1 Gold-Kern/.test(b.textContent ?? ""))!;
    await act(async () => g1Btn.click());
    expect(host.textContent).toContain("Gold-Kern geschützt");

    const g3Btn = Array.from(host.querySelectorAll("button")).find((b) => /G3 Stil/.test(b.textContent ?? ""))!;
    await act(async () => g3Btn.click());
    expect(host.textContent).toContain("Persönliches Lernprofil");
    expect(host.textContent).toContain("Im Vault geschützt");

    const expBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      /Erst Skizze, dann Formel/.test(b.textContent ?? ""),
    )!;
    expect(expBtn).toBeTruthy();
    await act(async () => expBtn.click());
    const undoBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("aside button")).find((b) =>
      /1-Klick-Undo/.test(b.textContent ?? ""),
    )!;
    expect(undoBtn).toBeTruthy();
    await act(async () => undoBtn.click());
    expect(tutorBrainErfahrungZurueck).toHaveBeenCalledWith("exp-1");
    expect(onBrainNeu).toHaveBeenCalled();
  });

  it("bietet im Inspektor echte Sprünge zu Fach, Notiz und Alle Details und verträgt Mini-Vaults", async () => {
    const onOeffneFach = vi.fn();
    const onOeffneNotiz = vi.fn();
    const onAlleDetails = vi.fn();
    const mini = ansicht(
      [
        knoten("K-MINI", {
          titel: "Einzelknoten",
          fach: "F1",
          thema: "T11",
          notizen: [{ id: "N-42", titel: "Kurznotiz" }],
        }),
      ],
      [FACH1],
    );
    await act(async () => {
      root.render(
        <GehirnVisualTab
          gehirnDaten={mini}
          brainDaten={null}
          chronikDaten={[]}
          auswahlId="K-MINI"
          onOeffneFach={onOeffneFach}
          onOeffneNotiz={onOeffneNotiz}
          onAlleDetails={onAlleDetails}
        />,
      );
    });

    expect(host.textContent).toContain("Einzelknoten");
    const fachBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("aside button")).find((b) => /Fach öffnen/.test(b.textContent ?? ""))!;
    const notizBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("aside button")).find((b) => /Kurznotiz/.test(b.textContent ?? ""))!;
    const detailsBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("aside button")).find((b) => /Alle Details/.test(b.textContent ?? ""))!;
    await act(async () => fachBtn.click());
    await act(async () => notizBtn.click());
    await act(async () => detailsBtn.click());
    expect(onOeffneFach).toHaveBeenCalledWith({ fach: "F1", thema: "T11" });
    expect(onOeffneNotiz).toHaveBeenCalledWith("N-42");
    expect(onAlleDetails).toHaveBeenCalledWith("K-MINI");
  });

  it("lässt nach gesetzter auswahlId Regionen, Regeln und andere auswahlId-Wechsel frei auswählen", async () => {
    const { gehirn, brain, chronik } = echteVaultDaten();
    const titel = () => host.querySelector("aside .cw-c3d-inspector-title")?.textContent;

    await act(async () => {
      root.render(
        <GehirnVisualTab
          gehirnDaten={gehirn}
          brainDaten={brain}
          chronikDaten={chronik}
          auswahlId="K-BEUG"
        />,
      );
    });
    expect(titel()).toBe("Beugungsbedingung");

    const g3Btn = Array.from(host.querySelectorAll("button")).find((b) => /G3 Stil/.test(b.textContent ?? ""))!;
    await act(async () => g3Btn.click());
    expect(titel()).toBe("Persönliches Lernprofil");

    const expBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      /Erst Skizze, dann Formel/.test(b.textContent ?? ""),
    )!;
    await act(async () => expBtn.click());
    expect(titel()).toBe("Erst Skizze, dann Formel");
    const undoBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("aside button")).find((b) =>
      /1-Klick-Undo/.test(b.textContent ?? ""),
    );
    expect(undoBtn).toBeTruthy();

    await act(async () => {
      root.render(
        <GehirnVisualTab
          gehirnDaten={gehirn}
          brainDaten={brain}
          chronikDaten={chronik}
          auswahlId="K-LAUE"
        />,
      );
    });
    expect(titel()).toBe("Laue-Gleichung");
  });

  it("übernimmt auswahlId erst, sobald der Knoten in den Daten vorhanden ist", async () => {
    const { gehirn, brain, chronik } = echteVaultDaten();
    const ohneBeug: GehirnAnsicht = {
      ...gehirn,
      knoten: gehirn.knoten.filter((k) => k.id !== "K-BEUG"),
      kanten: [],
    };
    const titel = () => host.querySelector("aside .cw-c3d-inspector-title")?.textContent;

    await act(async () => {
      root.render(
        <GehirnVisualTab
          gehirnDaten={ohneBeug}
          brainDaten={brain}
          chronikDaten={chronik}
          auswahlId="K-BEUG"
        />,
      );
    });
    expect(titel()).toBe("Laue-Gleichung");

    await act(async () => {
      root.render(
        <GehirnVisualTab
          gehirnDaten={gehirn}
          brainDaten={brain}
          chronikDaten={chronik}
          auswahlId="K-BEUG"
        />,
      );
    });
    expect(titel()).toBe("Beugungsbedingung");
  });
});

describe("GehirnVisualTab Design-Tokens & Satzschreibung (Karte 3217)", () => {
  it("liest Kortex-Tokens aus CSS-Variablen und fällt sauber auf Dunkel-Tokens zurück", () => {
    const leerEl = document.createElement("div");
    const standard = leseKortexFarben(leerEl);
    expect(standard.x1).toBe("#9db7d8");
    expect(standard.x2).toBe("#7fbfb8");
    expect(standard.x3).toBe("#d9b25f");
    expect(standard.x4).toBe("#e09f8c");
    expect(standard.x5).toBe("#b1acd8");
    expect(standard.st1).toBe("#d9b266");
    expect(standard.ok).toBe("#9cc7a3");
    expect(standard.due).toBe("#dc9a70");
    expect(standard.accent).toBe("#a7c0ab");
    expect(standard.ink).toBe("#e6e8ea");
    expect(standard.startGrund).toBe("#0f1113");

    const customEl = document.createElement("div");
    customEl.style.setProperty("--x3", "#855715");
    customEl.style.setProperty("--st1", "#7d5a12");
    customEl.style.setProperty("--ok", "#3b6b49");
    customEl.style.setProperty("--due", "#984a25");
    customEl.style.setProperty("--start-grund", "#111214");
    document.body.appendChild(customEl);
    try {
      const gelesen = leseKortexFarben(customEl);
      expect(gelesen.x3).toBe("#855715");
      expect(gelesen.st1).toBe("#7d5a12");
      expect(gelesen.ok).toBe("#3b6b49");
      expect(gelesen.due).toBe("#984a25");
      expect(gelesen.startGrund).toBe("#111214");
    } finally {
      customEl.remove();
    }
  });

  it("zeigt die Überschrift für offene Abschlüsse in Satzschreibung statt Großbuchstaben", async () => {
    const { gehirn, brain, chronik } = echteVaultDaten();
    abschlussBus.melde({
      art: "lektion",
      titel: "Beugung am Einzelspalt",
      zusammenfassung: "1 Aufgabe allein gelöst",
      cortex: "E4",
    });

    await act(async () => {
      root.render(<GehirnVisualTab gehirnDaten={gehirn} brainDaten={brain} chronikDaten={chronik} />);
    });

    const eyebrow = host.querySelector(".cw-c3d-eyebrow")?.textContent ?? "";
    expect(eyebrow).toBe("Offene Abschlüsse (1) · Ins Gehirn übernehmen");
    expect(eyebrow).not.toContain("OFFENE ABSCHLÜSSE");
    expect(host.querySelector('[data-testid="gehirn-3d-canvas"]')?.getAttribute("data-theme")).toBe("dunkel");
  });
});

describe("GehirnVisualTab SPRÜNGE-Deduplizierung & EN-Seitenkürzel (Karte 3207)", () => {
  it("dedupliziert identische Sprungziele und unterscheidet verschiedene Ziele mit gleichem Titel", () => {
    const spruenge = bereiteVerweisSpruenge(
      [
        { art: "lektion", lektion: "L1", lektion_titel: "Bewegungsgleichung", thema: "T1" },
        { art: "lektion", lektion: "L1", lektion_titel: "Bewegungsgleichung", thema: "T1" },
        { art: "schritt", lektion: "L1", lektion_titel: "Mechanik I", thema: "T1", schritt: "2", schritt_titel: "Bewegungsgleichung" },
        { art: "schritt", lektion: "L1", lektion_titel: "Mechanik I", thema: "T1", schritt: "2", schritt_titel: "Bewegungsgleichung" },
        { art: "schritt", lektion: "L2", lektion_titel: "Bewegungsgleichung", thema: "T2", schritt: "4", schritt_titel: "Bewegungsgleichung" },
        { art: "herkunft", text: "Ignoriert" },
        { art: "seite", quelle: "Q-OFFLINE", titel: "Skript", seite: 3, datei: false },
      ],
      "de",
    );

    expect(spruenge.map((s) => s.label)).toEqual([
      "Bewegungsgleichung (Lektion)",
      "Bewegungsgleichung (Mechanik I · Schritt 2)",
      "Bewegungsgleichung (Schritt 4)",
    ]);
  });

  it("unterscheidet zwei verschiedene Lektionen mit identischem Titel und nutzt S./p. je Sprache", () => {
    const de = bereiteVerweisSpruenge(
      [
        { art: "lektion", lektion: "L1", lektion_titel: "Bewegungsgleichung", thema: null },
        { art: "lektion", lektion: "L2", lektion_titel: "Bewegungsgleichung", thema: null },
        { art: "seite", quelle: "Q1", titel: "Skript", seite: 12, datei: true },
      ],
      "de",
    );
    expect(de.map((s) => s.label)).toEqual([
      "Bewegungsgleichung (Lektion) [L1]",
      "Bewegungsgleichung (Lektion) [L2]",
      "Skript, S. 12",
    ]);

    const en = bereiteVerweisSpruenge(
      [
        { art: "lektion", lektion: "L1", lektion_titel: "Equation of Motion", thema: null },
        { art: "schritt", lektion: "L1", lektion_titel: "Equation of Motion", thema: null, schritt: "3", schritt_titel: "Equation of Motion" },
        { art: "seite", quelle: "Q1", titel: "Lecture Notes", seite: 12, datei: true },
      ],
      "en",
    );
    expect(en.map((s) => s.label)).toEqual([
      "Equation of Motion (Lesson)",
      "Equation of Motion (Step 3)",
      "Lecture Notes, p. 12",
    ]);
  });
});


