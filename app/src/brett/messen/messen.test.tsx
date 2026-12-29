// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lektionFenster } from "../lektion";
import { Kopfzeile } from "../../layout/Kopfzeile";
import { MessenFenster } from "./MessenFenster";
import {
  messen,
  messenApi,
  messenZusammenfassung,
  pruefeSkizzeBild,
  SKIZZE_BILD_MAX_BYTES,
  stichwortAnkerAus,
} from "./messen";
import type { Messung } from "../../../../typen/Messung";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", async (orig) => ({ ...(await orig<object>()), invoke }));
vi.mock("../../api", () => ({ autoSyncStand: async () => null, beiAutoSync: async () => () => {} }));
vi.mock("../../update/VersionMarke", () => ({ default: () => <p>v0.0.0</p> }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MESSUNG: Messung = {
  thema: { id: "01THEMA", titel: "Linsen" },
  luecken: true,
  fragen: [
    { id: "aufgabe:L#s-1", knoten: [], frage: "Wo entsteht das Bild?", optionen: [{ index: 0, text: "vor der Linse" }, { index: 1, text: "hinter der Linse" }], richtig: [1], eingabe: false, antwort: "Hinter der Linse." },
  ],
};

describe("Messen (NO7)", () => {
  let ziel: HTMLDivElement;
  let root: Root;
  beforeEach(async () => {
    invoke.mockReset();
    // Other parts of the header ask the shell too; they simply get no answer here.
    invoke.mockImplementation(() => new Promise(() => {}));
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
    await act(async () =>
      root.render(
        <>
          <Kopfzeile aktiv="heute" onWaehle={() => {}} onFokus={() => {}} fokusKnopf={null} />
          <MessenFenster />
        </>,
      ),
    );
  });
  afterEach(() => {
    act(() => lektionFenster.leere());
    act(() => root.unmount());
    ziel.remove();
  });

  const marke = () => ziel.querySelector<HTMLButtonElement>(".kopf-mitte .kopf-marke")!;
  const feldKnopf = (text: string) => [...document.body.querySelectorAll<HTMLButtonElement>(".kopf-plan button")].find((b) => b.textContent === text)!;
  const fenster = () => document.body.querySelector<HTMLElement>(".messen-fenster");
  const knopf = (text: string) => [...fenster()!.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text || b.getAttribute("aria-label") === text)!;

  it("mark → „Beantworten“ → window → „Abgeben“ → the mark runs on and fits the tiles", async () => {
    let a = "";
    act(() => {
      a = lektionFenster.oeffne({});
      lektionFenster.setzeKlein(true, a);
      messen.frage(a, "01LAUF", MESSUNG);
      // The window's hook reports „wartet“ while questions are open (LektionFenster, `fragt`).
      lektionFenster.melde({ was: "Lektion", art: "wartet" }, a);
    });
    expect(marke().getAttribute("aria-label")).toBe("Lektion 1 braucht dich");
    act(() => marke().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    act(() => feldKnopf("Beantworten").click());
    expect(fenster()).not.toBeNull();
    // The lesson window stays put away: only the questions come up.
    expect(lektionFenster.klein(a)).toBe(true);

    // Put away and fetched again: the questions are still there.
    act(() => knopf("Später").click());
    expect(fenster()).toBeNull();
    expect(messen.wartet(a)).toBe(true);
    act(() => marke().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    act(() => feldKnopf("Beantworten").click());
    expect(knopf("Abgeben").disabled).toBe(true);
    act(() => fenster()!.querySelectorAll<HTMLInputElement>("input[type=radio]")[1].click());
    expect(knopf("Abgeben").disabled).toBe(false);

    const ergebnis = { fragen: [{ frage: "aufgabe:L#s-1", richtig: true, loesung: "Hinter der Linse." }], fehlt: [], sitzt: [] };
    invoke.mockImplementation((befehl: string) => (befehl === "tutor_messen_abgeben" ? Promise.resolve(ergebnis) : new Promise(() => {})));
    await act(async () => knopf("Abgeben").click());
    expect(invoke).toHaveBeenCalledWith("tutor_messen_abgeben", { id: "01LAUF", thema: "01THEMA", antworten: [{ frage: "aufgabe:L#s-1", gewaehlt: [1] }] });
    expect(fenster()).toBeNull();
    expect(messen.wartet(a)).toBe(false);
    act(() => lektionFenster.melde({ was: "Lektion", art: "laeuft" }, a));
    expect(marke().getAttribute("aria-label")).toBe("Lektion 1 passt die Kacheln an");
    act(() => messen.weg(a));
  });

  it("Feynman-Modus checks factual content via backend instead of counting words or faking MC answers", async () => {
    let a = "";
    act(() => {
      a = lektionFenster.oeffne({});
      lektionFenster.setzeKlein(true, a);
      messen.frage(a, "01FEYN", MESSUNG);
      messen.zeige(a, true);
    });
    expect(fenster()).not.toBeNull();
    const feynmanTab = [...fenster()!.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      b.textContent?.includes("Feynman-Modus"),
    )!;
    act(() => feynmanTab.click());
    const box = fenster()!.querySelector('[data-testid="messen-feynman"]')!;
    expect(box).not.toBeNull();

    // Only concrete domain checkpoints from the measurement are shown (no generic filler items).
    const items = [...box.querySelectorAll(".messen-check-item")];
    expect(items).toHaveLength(1);
    expect(items[0].textContent).toContain("Wo entsteht das Bild?");
    expect(box.textContent).not.toContain("Grundidee & physikalische Bedeutung");
    expect(box.textContent).not.toContain("Wichtigste Formel, Größen & Einheiten");

    // Real dictation button is present; no hardcoded Brewster-angle demo text is injected.
    expect(box.querySelector('[data-testid="diktat-knopf"]')).not.toBeNull();

    // Typing > 20 filler words MUST NOT mark checkpoints green on word count alone!
    const feld = box.querySelector<HTMLTextAreaElement>("textarea.messen-feynman-feld")!;
    const setzeText = (wert: string) => {
      const desc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!;
      desc.set!.call(feld, wert);
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    };
    act(() =>
      setzeText(
        "Ich bin mir absolut sicher dass ich alles verstanden habe und wirklich überhaupt keine Lücken mehr bei diesen ganzen Grundlagen vorhanden sind heute.",
      ),
    );
    expect(box.querySelectorAll(".messen-check-item.z-ok")).toHaveLength(0);

    // Content check via backend returns `fehlt` for filler text and shows concrete follow-up.
    const pruefungFehlt = {
      punkte: [
        {
          frage: "aufgabe:L#s-1",
          stand: "fehlt" as const,
          rueckmeldung: "Der Bildort hinter der Sammellinse wurde noch nicht erklärt.",
          nachfrage: "Auf welcher Seite der Sammellinse entsteht das reelle Bild?",
        },
      ],
      zusammenfassung: "0 von 1 Prüfpunkten sitzen, 1 noch ergänzen.",
      mit_ki: true,
      konsens: {
        ergebnis: { score: 0, erreicht: 0, maximal: 1, erfuellt: [], fehlend: ["aufgabe:L#s-1"] },
        konfidenz: 2 / 3,
        strittig: ["aufgabe:L#s-1"],
      },
    };
    invoke.mockImplementation((befehl: string) =>
      befehl === "tutor_messen_feynman_pruefen" ? Promise.resolve(pruefungFehlt) : new Promise(() => {}),
    );
    const pruefenBtn = [...fenster()!.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      b.textContent?.includes("Inhaltlich prüfen"),
    )!;
    await act(async () => pruefenBtn.click());
    expect(invoke).toHaveBeenCalledWith(
      "tutor_messen_feynman_pruefen",
      expect.objectContaining({
        thema: "01THEMA",
        themaTitel: "Linsen",
        punkte: [
          expect.objectContaining({
            id: "aufgabe:L#s-1",
            frage: "Wo entsteht das Bild?",
          }),
        ],
      }),
    );
    expect(box.querySelectorAll(".messen-check-item.z-fehlt")).toHaveLength(1);
    expect(box.textContent).toContain("67 % sicher");
    expect(box.textContent).toContain("Strittige Bewertung");
    expect(box.textContent).toContain("Auf welcher Seite der Sammellinse entsteht das reelle Bild?");

    // Now the learner answers concisely with the actual domain fact (< 16 words!) and submits.
    act(() => setzeText("Das reelle Bild entsteht hinter der Linse."));
    const pruefungOk = {
      punkte: [
        {
          frage: "aufgabe:L#s-1",
          stand: "gekonnt" as const,
          rueckmeldung: "Korrekt: das reelle Bild liegt hinter der Linse.",
        },
      ],
      zusammenfassung: "Alle 1 fachlichen Prüfpunkte sitzen inhaltlich.",
      mit_ki: true,
    };
    const ergebnis = {
      fragen: [{ frage: "aufgabe:L#s-1", richtig: true, loesung: "Hinter der Linse." }],
      fehlt: [],
      sitzt: [],
    };
    invoke.mockImplementation((befehl: string) => {
      if (befehl === "tutor_messen_feynman_pruefen") return Promise.resolve(pruefungOk);
      if (befehl === "tutor_messen_feynman_abgeben") return Promise.resolve(ergebnis);
      return new Promise(() => {});
    });
    const abgebenBtn = [...fenster()!.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      b.textContent?.includes("Auswerten"),
    )!;
    await act(async () => abgebenBtn.click());
    expect(invoke).toHaveBeenCalledWith("tutor_messen_feynman_abgeben", {
      id: "01FEYN",
      thema: "01THEMA",
      erklaerung: "Das reelle Bild entsteht hinter der Linse.",
      pruefung: pruefungOk,
    });
    expect(invoke).not.toHaveBeenCalledWith("tutor_messen_abgeben", expect.anything());
    expect(fenster()).toBeNull();
    act(() => messen.weg(a));
  });

  it("keeps typed Feynman text when hidden via Später and reopened", () => {
    let a = "";
    act(() => {
      a = lektionFenster.oeffne({});
      lektionFenster.setzeKlein(true, a);
      messen.frage(a, "01SPAET", MESSUNG);
      messen.zeige(a, true);
    });
    const feynmanTab = [...fenster()!.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) =>
      b.textContent?.includes("Feynman"),
    )!;
    act(() => feynmanTab.click());
    const feld = fenster()!.querySelector<HTMLTextAreaElement>("textarea.messen-feynman-feld")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(feld, "Meine Erklärung");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const spaeterBtn = fenster()!.querySelector<HTMLButtonElement>('button[aria-label="Später"]')!;
    act(() => spaeterBtn.click());
    expect(fenster()).toBeNull();
    act(() => messen.zeige(a, true));
    expect(fenster()!.querySelector<HTMLTextAreaElement>("textarea.messen-feynman-feld")!.value).toBe("Meine Erklärung");
    act(() => messen.weg(a));
  });

  it("shows „War geschätzt / Bauchgefühl“ on right MC pick, toggles UI state to unsicher, and sends geraten: true", async () => {
    let a = "";
    act(() => {
      a = lektionFenster.oeffne({});
      lektionFenster.setzeKlein(true, a);
      messen.frage(a, "01RATE", MESSUNG);
      messen.zeige(a, true);
    });
    expect(fenster()).not.toBeNull();
    const radios = () => fenster()!.querySelectorAll<HTMLInputElement>("input[type=radio]");
    const unsicherKnopf = () =>
      [...fenster()!.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
        b.textContent?.includes("War geschätzt / Bauchgefühl"),
      ) ?? null;

    // Wrong option: no "War geschätzt / Bauchgefühl" button.
    act(() => radios()[0].click());
    expect(unsicherKnopf()).toBeNull();
    expect(fenster()!.querySelector(".messen-mc-hinweis.falsch")).not.toBeNull();

    // Right option: button appears right beside feedback; initially not pressed.
    act(() => radios()[1].click());
    expect(fenster()!.querySelector(".messen-mc-hinweis.richtig")).not.toBeNull();
    expect(unsicherKnopf()).not.toBeNull();
    expect(unsicherKnopf()!.getAttribute("aria-pressed")).toBe("false");

    // Clicking downgrades UI state from richtig to unsicher.
    act(() => unsicherKnopf()!.click());
    expect(unsicherKnopf()!.getAttribute("aria-pressed")).toBe("true");
    expect(fenster()!.querySelector(".messen-mc-hinweis.unsicher")).not.toBeNull();
    expect(fenster()!.querySelector(".messen-option.unsicher")).not.toBeNull();

    // Clicking again toggles back to richtig.
    act(() => unsicherKnopf()!.click());
    expect(unsicherKnopf()!.getAttribute("aria-pressed")).toBe("false");
    expect(fenster()!.querySelector(".messen-mc-hinweis.richtig")).not.toBeNull();

    // Mark as guessed again and submit -> backend receives `geraten: true`.
    act(() => unsicherKnopf()!.click());
    const ergebnis = { fragen: [{ frage: "aufgabe:L#s-1", richtig: false, loesung: "Hinter der Linse." }], fehlt: [], sitzt: [] };
    invoke.mockImplementation((befehl: string) => (befehl === "tutor_messen_abgeben" ? Promise.resolve(ergebnis) : new Promise(() => {})));
    await act(async () => knopf("Abgeben").click());
    expect(invoke).toHaveBeenCalledWith("tutor_messen_abgeben", {
      id: "01RATE",
      thema: "01THEMA",
      antworten: [{ frage: "aufgabe:L#s-1", gewaehlt: [1], geraten: true }],
    });
    expect(fenster()).toBeNull();
    act(() => messen.weg(a));
  });

  it("offers „Weiß ich nicht“ directly on MC questions without guessing and submits einschaetzung: fehlt", async () => {
    let a = "";
    act(() => {
      a = lektionFenster.oeffne({});
      lektionFenster.setzeKlein(true, a);
      messen.frage(a, "01WEISS", MESSUNG);
      messen.zeige(a, true);
    });
    expect(fenster()).not.toBeNull();
    expect(knopf("Abgeben").disabled).toBe(true);

    const weissNichtLabel = [...fenster()!.querySelectorAll<HTMLLabelElement>(".messen-option")].find((el) =>
      el.textContent?.includes("Weiß ich nicht"),
    )!;
    expect(weissNichtLabel).not.toBeUndefined();
    const weissNichtInput = weissNichtLabel.querySelector<HTMLInputElement>("input")!;

    // Selecting "Weiß ich nicht" directly (no prior MC choice) unlocks "Abgeben" and shows feedback.
    act(() => weissNichtInput.click());
    expect(weissNichtInput.checked).toBe(true);
    expect(knopf("Abgeben").disabled).toBe(false);
    expect(fenster()!.querySelector(".messen-mc-hinweis.unsicher")).not.toBeNull();
    expect(fenster()!.querySelector(".messen-mc-hinweis.unsicher")?.textContent).toContain("wird mit erklärt");

    const ergebnis = { fragen: [{ frage: "aufgabe:L#s-1", richtig: false, loesung: "Hinter der Linse." }], fehlt: [], sitzt: [] };
    invoke.mockImplementation((befehl: string) => (befehl === "tutor_messen_abgeben" ? Promise.resolve(ergebnis) : new Promise(() => {})));
    await act(async () => knopf("Abgeben").click());
    expect(invoke).toHaveBeenCalledWith("tutor_messen_abgeben", {
      id: "01WEISS",
      thema: "01THEMA",
      antworten: [{ frage: "aufgabe:L#s-1", einschaetzung: "fehlt" }],
    });
    expect(fenster()).toBeNull();
    act(() => messen.weg(a));
  });

  it("UG1828: formats and surfaces what Messen took over for the lesson right after submitting", async () => {
    expect(
      messenZusammenfassung(MESSUNG, {
        fragen: [],
        fehlt: [
          { id: "k1", titel: "Feldoperator" },
          { id: "k2", titel: "Kommutator" },
        ],
        sitzt: [],
      }),
    ).toBe("Übernommen: Feldoperator & Kommutator zuerst erklären.");
    expect(
      messenZusammenfassung(MESSUNG, {
        fragen: [],
        fehlt: [{ id: "k1", titel: "Feldoperator" }],
        sitzt: [{ id: "k2", titel: "Impulsoperator" }],
      }),
    ).toBe("Übernommen: Feldoperator zuerst erklären; Impulsoperator kürzer.");
    expect(
      messenZusammenfassung(MESSUNG, {
        fragen: [{ frage: "aufgabe:L#s-1", richtig: false, loesung: "Hinter der Linse." }],
        fehlt: [],
        sitzt: [],
      }),
    ).toBe("Vorwissen übernommen: 1 Thema wird zuerst erklärt.");

    let a = "";
    act(() => {
      a = lektionFenster.oeffne({});
      lektionFenster.setzeKlein(true, a);
      messen.frage(a, "01SHOW", MESSUNG);
      messen.zeige(a, true);
      lektionFenster.melde({ was: "Lektion", art: "laeuft" }, a);
    });
    act(() => fenster()!.querySelectorAll<HTMLInputElement>("input[type=radio]")[0].click());
    const ergebnis = {
      fragen: [{ frage: "aufgabe:L#s-1", richtig: false, loesung: "Hinter der Linse." }],
      fehlt: [
        { id: "k1", titel: "Feldoperator" },
        { id: "k2", titel: "Kommutator" },
      ],
      sitzt: [],
    };
    invoke.mockImplementation((befehl: string) =>
      befehl === "tutor_messen_abgeben" ? Promise.resolve(ergebnis) : new Promise(() => {}),
    );
    await act(async () => knopf("Abgeben").click());
    expect(messen.zusammenfassung(a)).toBe("Übernommen: Feldoperator & Kommutator zuerst erklären.");
    act(() => marke().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    expect(document.body.querySelector(".kopf-plan-messen")?.textContent).toBe(
      "Übernommen: Feldoperator & Kommutator zuerst erklären.",
    );
    act(() => messen.weg(a));
    expect(messen.zusammenfassung(a)).toBeNull();
  });

  it("#2022: never puts truncated raw LaTeX question text into the status banner summary", async () => {
    const latexMessung: Messung = {
      thema: { id: "01OPT", titel: "Wellenoptik" },
      luecken: true,
      fragen: [
        {
          id: "q1",
          knoten: [],
          frage: "Warum fällt die Amplitude einer Kugelwelle $e^{ikR}/R$ mit $1/R$ ab?",
          optionen: [{ index: 0, text: "Energieerhaltung" }, { index: 1, text: "Dämpfung" }],
          richtig: [0],
          eingabe: false,
          antwort: "Energieerhaltung",
        },
        {
          id: "q2",
          knoten: [],
          frage: "Wie lautet die Näherung erster Ordnung von $R=\\sqrt{z^2+\\rho^2}$ für $\\rho \\ll z$?",
          optionen: [{ index: 0, text: "z + rho^2/(2z)" }, { index: 1, text: "z" }],
          richtig: [0],
          eingabe: false,
          antwort: "z + rho^2/(2z)",
        },
        {
          id: "q3",
          knoten: [],
          frage: "Welche Gleichung erfüllt die räumliche Amplitude $E(\\vec{r})$ einer monochromatischen Welle?",
          optionen: [{ index: 0, text: "Helmholtz-Gleichung" }, { index: 1, text: "Diffusionsgleichung" }],
          richtig: [0],
          eingabe: false,
          antwort: "Helmholtz-Gleichung",
        },
      ],
    };

    const dreiFehlen = messenZusammenfassung(latexMessung, {
      fragen: [
        { frage: "q1", richtig: false, loesung: "Energieerhaltung" },
        { frage: "q2", richtig: false, loesung: "z + rho^2/(2z)" },
        { frage: "q3", richtig: false, loesung: "Helmholtz-Gleichung" },
      ],
      fehlt: [],
      sitzt: [],
    });
    expect(dreiFehlen).toBe("Vorwissen übernommen: 3 Themen werden zuerst erklärt.");
    expect(dreiFehlen).not.toContain("$");
    expect(dreiFehlen).not.toContain("\\");

    expect(
      messenZusammenfassung(latexMessung, {
        fragen: [
          { frage: "q1", richtig: false, loesung: "A" },
          { frage: "q2", richtig: false, loesung: "B" },
          { frage: "q3", richtig: true, loesung: "C" },
        ],
        fehlt: [],
        sitzt: [],
      }),
    ).toBe("Vorwissen übernommen: 2 Themen werden zuerst erklärt, 1 Thema kürzer.");

    expect(
      messenZusammenfassung(latexMessung, {
        fragen: [{ frage: "q1", richtig: true, loesung: "A" }],
        fehlt: [],
        sitzt: [],
      }),
    ).toBe("Vorwissen übernommen: 1 Thema sitzt – wird kürzer gehalten.");

    expect(
      messenZusammenfassung(latexMessung, {
        fragen: [],
        fehlt: [{ id: "k1", titel: "Kugelwelle $e^{ikR}/R$" }],
        sitzt: [],
      }),
    ).toBe("Vorwissen übernommen: 1 Thema wird zuerst erklärt.");

    // End-to-end check in the Statusleiste popup banner.
    let a = "";
    act(() => {
      a = lektionFenster.oeffne({});
      lektionFenster.setzeKlein(true, a);
      messen.frage(a, "01LATEX", latexMessung);
      messen.zeige(a, true);
      lektionFenster.melde({ was: "Lektion", art: "bereit" }, a);
    });
    const ergebnis = {
      fragen: [
        { frage: "q1", richtig: false, loesung: "Energieerhaltung" },
        { frage: "q2", richtig: false, loesung: "z + rho^2/(2z)" },
        { frage: "q3", richtig: false, loesung: "Helmholtz-Gleichung" },
      ],
      fehlt: [],
      sitzt: [],
    };
    invoke.mockImplementation((befehl: string) =>
      befehl === "tutor_messen_abgeben" ? Promise.resolve(ergebnis) : new Promise(() => {}),
    );
    await act(async () => void (await messen.abgeben(a, [{ frage: "q1", gewaehlt: [1] }])));
    act(() => marke().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    const banner = document.body.querySelector(".kopf-plan-messen")?.textContent ?? "";
    expect(banner).toBe("Vorwissen übernommen: 3 Themen werden zuerst erklärt.");
    expect(banner).not.toContain("$");
    act(() => messen.weg(a));
  });

  it("FL7B: stichwortAnkerAus extracts only spoiler-free cue words from question texts", () => {
    const fragen: Messung["fragen"] = [
      {
        id: "f1",
        knoten: [],
        frage: "Warum fällt die Amplitude einer Kugelwelle $e^{ikR}/R$ mit $1/R$ ab?",
        optionen: [
          { index: 0, text: "Energieerhaltung" },
          { index: 1, text: "Reibung" },
        ],
        richtig: [0],
        eingabe: false,
        antwort: "Energieerhaltung im Raumwinkel.",
      },
      {
        id: "f2",
        knoten: [],
        frage: "Wie lautet die Formel für den Brewster-Winkel zwischen reflektiertem und gebrochenem Strahl?",
        optionen: [
          { index: 0, text: "tan(alpha_B) = n2 / n1" },
          { index: 1, text: "sin(alpha_B) = n2 / n1" },
        ],
        richtig: [0],
        eingabe: false,
        antwort: "Beim Brewster-Winkel 90 Grad.",
      },
    ];
    const anker = stichwortAnkerAus(fragen);
    expect(anker).toContain("Amplitude");
    expect(anker).toContain("Kugelwelle");
    expect(anker).toContain("Brewster-Winkel");
    // No formulas, numbers, or solutions/answer options may leak into cue words.
    const joined = anker.join(" ").toLowerCase();
    expect(joined).not.toContain("energieerhaltung");
    expect(joined).not.toContain("raumwinkel");
    expect(joined).not.toContain("tan");
    expect(joined).not.toContain("n2");
    expect(joined).not.toContain("90");
    expect(joined).not.toContain("$");
    expect(joined).not.toContain("formel");
    // Case-insensitive deduplication.
    expect(
      stichwortAnkerAus([
        { ...fragen[0], id: "d1", frage: "Was zeigt die Amplitude und amplitude?" },
      ]),
    ).toEqual(["Amplitude"]);
  });

  it("FL7B: Erklären & Skizzieren sends optional sketch separately, ignores empty sketch, and toggles spoiler-free Stichwort-Anker", async () => {
    const setzeTextarea = (el: HTMLTextAreaElement, wert: string) => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, wert);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    };

    // API helper omits `skizze` when empty/whitespace and passes trimmed value when given.
    invoke.mockResolvedValue({ punkte: [], zusammenfassung: "", mit_ki: false });
    await messenApi.feynmanPruefen("01THEMA", "Linsen", [], "Nur Text", "   ");
    expect(invoke).toHaveBeenLastCalledWith("tutor_messen_feynman_pruefen", {
      thema: "01THEMA",
      themaTitel: "Linsen",
      punkte: [],
      erklaerung: "Nur Text",
    });
    await messenApi.feynmanPruefen("01THEMA", "Linsen", [], "Text", "  Skizze mit Pfeil  ");
    expect(invoke).toHaveBeenLastCalledWith("tutor_messen_feynman_pruefen", {
      thema: "01THEMA",
      themaTitel: "Linsen",
      punkte: [],
      erklaerung: "Text",
      skizze: "Skizze mit Pfeil",
    });
    await messenApi.feynmanAbgeben("01ID", "01THEMA", "Nur Text", { punkte: [], zusammenfassung: "", mit_ki: false }, "");
    expect(invoke).toHaveBeenLastCalledWith("tutor_messen_feynman_abgeben", {
      id: "01ID",
      thema: "01THEMA",
      erklaerung: "Nur Text",
      pruefung: { punkte: [], zusammenfassung: "", mit_ki: false },
    });

    invoke.mockReset();
    invoke.mockImplementation(() => new Promise(() => {}));

    let a = "";
    act(() => {
      a = lektionFenster.oeffne({});
      lektionFenster.setzeKlein(true, a);
      messen.frage(a, "01ED", MESSUNG);
      messen.zeige(a, true);
    });

    const edTab = [...fenster()!.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) =>
      b.textContent?.includes("Erklären & Skizzieren"),
    )!;
    expect(edTab).not.toBeUndefined();
    act(() => edTab.click());

    // Stichwort-Anker is collapsed by default (no spoiler shown).
    const ankerBtn = [...fenster()!.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      b.textContent?.includes("Stichwort-Anker"),
    )!;
    expect(ankerBtn.getAttribute("aria-expanded")).toBe("false");
    expect(fenster()!.querySelector('[data-testid="messen-anker-liste"]')).toBeNull();

    // Expanding shows only spoiler-free cue word "Bild", never the answer "hinter der Linse".
    act(() => ankerBtn.click());
    expect(ankerBtn.getAttribute("aria-expanded")).toBe("true");
    const ankerListe = fenster()!.querySelector('[data-testid="messen-anker-liste"]')!;
    expect(ankerListe.textContent).toContain("Bild");
    expect(ankerListe.textContent?.toLowerCase()).not.toContain("hinter");
    expect(ankerListe.textContent?.toLowerCase()).not.toContain("linse");

    const pruefenBtn = [...fenster()!.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      b.textContent?.includes("Inhaltlich prüfen"),
    )!;
    const abgebenBtn = [...fenster()!.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      b.textContent?.includes("Auswerten"),
    )!;
    const erklaerFeld = fenster()!.querySelector<HTMLTextAreaElement>("textarea.messen-feynman-feld")!;
    const skizzeFeld = fenster()!.querySelector<HTMLTextAreaElement>("textarea.messen-skizze-feld")!;

    // Sketch-only input unlocks check and submit.
    expect(pruefenBtn.disabled).toBe(true);
    act(() => setzeTextarea(skizzeFeld, "Strahl schneidet hinter der Linse"));
    expect(pruefenBtn.disabled).toBe(false);

    // Check with explanation + sketch, then edit sketch -> submit must re-check.
    act(() => setzeTextarea(erklaerFeld, "Das Bild ist reell."));
    const pruefungOk = {
      punkte: [{ frage: "aufgabe:L#s-1", stand: "gekonnt" as const, rueckmeldung: "Sitzt." }],
      zusammenfassung: "Alles sitzt.",
      mit_ki: true,
    };
    const ergebnis = {
      fragen: [{ frage: "aufgabe:L#s-1", richtig: true, loesung: "Hinter der Linse." }],
      fehlt: [],
      sitzt: [],
    };
    invoke.mockImplementation((befehl: string) => {
      if (befehl === "tutor_messen_feynman_pruefen") return Promise.resolve(pruefungOk);
      if (befehl === "tutor_messen_feynman_abgeben") return Promise.resolve(ergebnis);
      return new Promise(() => {});
    });

    await act(async () => pruefenBtn.click());
    expect(invoke).toHaveBeenCalledWith(
      "tutor_messen_feynman_pruefen",
      expect.objectContaining({
        erklaerung: "Das Bild ist reell.",
        skizze: "Strahl schneidet hinter der Linse",
      }),
    );

    // Switching back to plain Feynman mode must not send the hidden sketch draft.
    const feynmanTab = [...fenster()!.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) =>
      b.textContent?.includes("Feynman-Modus"),
    )!;
    act(() => feynmanTab.click());
    expect(feynmanTab.getAttribute("aria-selected")).toBe("true");
    expect(fenster()!.querySelector("textarea.messen-skizze-feld")).toBeNull();
    await act(async () => pruefenBtn.click());
    expect(invoke).toHaveBeenLastCalledWith("tutor_messen_feynman_pruefen", {
      thema: "01THEMA",
      themaTitel: "Linsen",
      punkte: expect.any(Array),
      erklaerung: "Das Bild ist reell.",
    });
    expect(invoke.mock.calls[1]?.[1]).not.toHaveProperty("skizze");

    // Switch back to Erklären & Skizzieren, re-query newly mounted textarea, update sketch, submit.
    act(() => edTab.click());
    const skizzeFeldNeu = fenster()!.querySelector<HTMLTextAreaElement>("textarea.messen-skizze-feld")!;
    act(() => setzeTextarea(skizzeFeldNeu, "Strahl schneidet hinter der Linse, umgekehrt."));
    await act(async () => abgebenBtn.click());
    expect(invoke).toHaveBeenCalledWith(
      "tutor_messen_feynman_pruefen",
      expect.objectContaining({
        erklaerung: "Das Bild ist reell.",
        skizze: "Strahl schneidet hinter der Linse, umgekehrt.",
      }),
    );
    expect(invoke).toHaveBeenCalledWith("tutor_messen_feynman_abgeben", {
      id: "01ED",
      thema: "01THEMA",
      erklaerung: "Das Bild ist reell.",
      pruefung: pruefungOk,
      skizze: "Strahl schneidet hinter der Linse, umgekehrt.",
    });
    expect(fenster()).toBeNull();
    act(() => messen.weg(a));
  });

  it("FL7C: validates sketch image type and size and keeps Feynman-Modus (schnell) unchanged", async () => {
    expect(pruefeSkizzeBild({ name: "a.png", type: "image/png", size: 100 })).toBeNull();
    expect(pruefeSkizzeBild({ name: "a.jpg", type: "image/jpeg", size: 100 })).toBeNull();
    expect(pruefeSkizzeBild({ name: "a.webp", type: "image/webp", size: 100 })).toBeNull();
    expect(pruefeSkizzeBild({ name: "a.webp", type: "", size: 100 })).toBeNull();
    expect(pruefeSkizzeBild({ name: "a.gif", type: "image/gif", size: 100 })).toMatch(/PNG, JPEG oder WebP/);
    expect(pruefeSkizzeBild({ name: "a.svg", type: "image/svg+xml", size: 100 })).toMatch(/PNG, JPEG oder WebP/);
    expect(pruefeSkizzeBild({ name: "a.txt", type: "", size: 100 })).toMatch(/PNG, JPEG oder WebP/);
    expect(pruefeSkizzeBild({ name: "a.png", type: "image/png", size: 0 })).toMatch(/leer/);
    expect(
      pruefeSkizzeBild({ name: "a.png", type: "image/png", size: SKIZZE_BILD_MAX_BYTES + 1 }),
    ).toMatch(/2 MB/);

    let a = "";
    act(() => {
      a = lektionFenster.oeffne({});
      lektionFenster.setzeKlein(true, a);
      messen.frage(a, "01FL7C-TAB", MESSUNG);
      messen.zeige(a, true);
    });

    // Plain Feynman tab stays completely unchanged (no sketch input or image button).
    const feynmanTab = [...fenster()!.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) =>
      b.textContent?.includes("Feynman-Modus (schnell)"),
    )!;
    act(() => feynmanTab.click());
    expect(fenster()!.querySelector("textarea.messen-skizze-feld")).toBeNull();
    expect(fenster()!.querySelector('[data-testid="messen-skizze-datei"]')).toBeNull();
    expect(fenster()!.textContent).not.toContain("Skizze / Bild erkennen");
    act(() => messen.weg(a));
  });

  it("FL7C: loads chosen sketch image via handschrift_erkennen into sketch field and keeps prior text on error", async () => {
    const waehleDatei = async (input: HTMLInputElement, datei: File) => {
      Object.defineProperty(input, "files", { configurable: true, value: [datei] });
      await act(async () => {
        input.dispatchEvent(new Event("change", { bubbles: true }));
        await new Promise((r) => setTimeout(r, 20));
      });
    };
    const setzeTextarea = (el: HTMLTextAreaElement, wert: string) => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, wert);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    };

    let a = "";
    act(() => {
      a = lektionFenster.oeffne({});
      lektionFenster.setzeKlein(true, a);
      messen.frage(a, "01FL7C", MESSUNG);
      messen.zeige(a, true);
    });
    const edTab = [...fenster()!.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) =>
      b.textContent?.includes("Erklären & Skizzieren"),
    )!;
    act(() => edTab.click());

    const dateiInput = fenster()!.querySelector<HTMLInputElement>('[data-testid="messen-skizze-datei"]')!;
    const skizzeFeld = fenster()!.querySelector<HTMLTextAreaElement>("textarea.messen-skizze-feld")!;
    const erkennenBtn = [...fenster()!.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      b.textContent?.includes("Skizze / Bild erkennen"),
    )!;
    expect(dateiInput).not.toBeNull();
    expect(erkennenBtn).not.toBeUndefined();

    // 1. Valid image writes recognized text into the empty sketch field.
    const pngDatei = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "skizze.png", {
      type: "image/png",
    });
    invoke.mockImplementation((befehl: string) =>
      befehl === "handschrift_erkennen" ? Promise.resolve("$f = 1/B$") : new Promise(() => {}),
    );
    await waehleDatei(dateiInput, pngDatei);
    expect(invoke).toHaveBeenCalledWith("handschrift_erkennen", {
      titel: "Linsen",
      bild: btoa("\x89PNG"),
    });
    expect(skizzeFeld.value).toBe("$f = 1/B$");

    // 2. Second recognized image appends without losing existing sketch notes.
    invoke.mockImplementation((befehl: string) =>
      befehl === "handschrift_erkennen" ? Promise.resolve("Bild hinter der Linse") : new Promise(() => {}),
    );
    const webpDatei = new File([new Uint8Array([0x52, 0x49, 0x46, 0x46])], "notiz.webp", {
      type: "image/webp",
    });
    await waehleDatei(dateiInput, webpDatei);
    expect(skizzeFeld.value).toBe("$f = 1/B$\nBild hinter der Linse");

    // 3. Invalid file type shows error, skips invoke, and keeps existing text.
    invoke.mockClear();
    const gifDatei = new File([new Uint8Array([1, 2, 3])], "anim.gif", { type: "image/gif" });
    await waehleDatei(dateiInput, gifDatei);
    expect(invoke).not.toHaveBeenCalled();
    expect(fenster()!.querySelector('[role="alert"]')?.textContent).toMatch(/PNG, JPEG oder WebP/);
    expect(skizzeFeld.value).toBe("$f = 1/B$\nBild hinter der Linse");

    // 4. Oversized file shows error, skips invoke, and keeps existing text.
    const zuGross = new File([new Uint8Array(SKIZZE_BILD_MAX_BYTES + 1)], "riesig.png", {
      type: "image/png",
    });
    await waehleDatei(dateiInput, zuGross);
    expect(invoke).not.toHaveBeenCalled();
    expect(fenster()!.querySelector('[role="alert"]')?.textContent).toMatch(/2 MB/);
    expect(skizzeFeld.value).toBe("$f = 1/B$\nBild hinter der Linse");

    // 5. Missing AI connection / backend failure shows alert and preserves previous text.
    act(() => setzeTextarea(skizzeFeld, "Eigene Skizzennotiz"));
    invoke.mockImplementation((befehl: string) =>
      befehl === "handschrift_erkennen"
        ? Promise.reject("Keine KI-Verbindung aktiv.")
        : new Promise(() => {}),
    );
    await waehleDatei(dateiInput, pngDatei);
    expect(fenster()!.querySelector('[role="alert"]')?.textContent).toContain("Keine KI-Verbindung aktiv.");
    expect(skizzeFeld.value).toBe("Eigene Skizzennotiz");

    // 6. Empty recognition result shows a clear message and preserves previous text.
    invoke.mockImplementation((befehl: string) =>
      befehl === "handschrift_erkennen" ? Promise.resolve("   ") : new Promise(() => {}),
    );
    await waehleDatei(dateiInput, pngDatei);
    expect(fenster()!.querySelector('[role="alert"]')?.textContent).toMatch(/Keine lesbare Handschrift/);
    expect(skizzeFeld.value).toBe("Eigene Skizzennotiz");

    act(() => messen.weg(a));
  });
});
