// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { KettenZeichen } from "./KettenZeichen";
import { UebungFenster } from "./UebungFenster";
import { UebungKette, UebungKetteKnoepfe } from "./UebungKette";
import { aenderungLabel, ketteStore, OHNE_BRETT } from "./uebung-kette";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { lektionFenster } from "./lektion";
import type { KartenKette } from "../../../typen/KartenKette";
import type { KartenKettenStand } from "../../../typen/KartenKettenStand";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  Channel: class {
    onmessage?: (m: unknown) => void;
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ruf = vi.mocked(invoke);
type Antwort = (args: Record<string, unknown>) => unknown;
let befehle: Record<string, Antwort>;
const aufrufe = (cmd: string) => ruf.mock.calls.filter((c) => c[0] === cmd).map((c) => c[1] as Record<string, unknown>);

function beispielKette(stand: KartenKettenStand = { formel: "offen", ansatz: "offen", variante: "offen" }, leichter = false): KartenKette {
  return {
    thema: "T-LINSEN",
    titel: "Abbildung durch Linsen",
    stand,
    schritte: [
      {
        art: "formel",
        karte: {
          id: "K-FORMEL",
          art: "formel",
          frage: "Wie lautet die Linsengleichung?",
          auftrag: "",
          antwort: "$\\frac{1}{f} = \\frac{1}{g} + \\frac{1}{b}$",
          gueltig_wenn: null,
          grenzfaelle: [],
          fallen: [],
          optionen: [],
          richtig: [],
          stichworte_zuerst: false,
          ohne_optionen: false,
          thema_titel: "Abbildung durch Linsen",
          quelle: "Skriptum S. 41",
          luecke: null,
          thema: null,
          eintippen: false,
        },
      },
      {
        art: "ansatz",
        aufgabe: {
          aufgabe: "BLATT5#2",
          titel: "Aufgabe 2: Bildweite einer Sammellinse",
          fach: "F-OPTIK",
          thema: "T-LINSEN",
          ganz: true,
          text: "Ein Gegenstand steht 30 cm vor einer Sammellinse mit f = 20 cm.\n\n**a** Berechne die Bildweite b.",
        },
      },
      {
        art: "variante",
        variante: {
          id: "V-1",
          bezug: "BLATT5#2",
          aenderung: "getauscht",
          niveau: leichter ? 1 : 2,
          frage: "Das Bild entsteht 60 cm hinter der Linse, der Gegenstand steht 30 cm davor. Wie groß ist die Brennweite?",
          ansatz: "Linsengleichung nach f auflösen",
          loesung: "f = 20 cm",
        },
        leichter,
      },
    ],
  };
}

let ziel: HTMLDivElement;
let root: Root;

beforeEach(() => {
  ruf.mockReset();
  befehle = {
    tutor_lektion_start: () => ({ cortex: "Optik", quellen: [] }),
    kette_themen: () => [],
  };
  ruf.mockImplementation(async (cmd: string, args?: unknown) => {
    const a = befehle[cmd];
    return a ? a((args ?? {}) as Record<string, unknown>) : undefined;
  });
  ketteStore.schliesse();
  lektionFenster.schliesse();
  // The tutor's turn: run the round's call, as the real `frage` does with a ready tutor.
  vi.spyOn(freiSteuerung, "frage").mockImplementation(async (text, k, r) => {
    await r!(text, k, () => {});
    return true;
  });
  ziel = document.createElement("div");
  document.body.append(ziel);
  root = createRoot(ziel);
});

afterEach(() => {
  vi.restoreAllMocks();
  act(() => root.unmount());
  ketteStore.schliesse();
  document.body.innerHTML = "";
});

const knopf = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text)!;
const klick = (text: string) => act(async () => knopf(text).click());
describe("KettenZeichen (0.8.5, A2)", () => {
  it("zeigt drei Zeichen in den drei semantischen Farben und unterscheidet offen, geschafft und entfaellt", async () => {
    await act(async () =>
      root.render(<KettenZeichen stand={{ formel: "geschafft", ansatz: "offen", variante: "entfaellt" }} />),
    );
    const zeichen = [...document.querySelectorAll<HTMLElement>('[data-testid="ketten-zeichen"] > span')];
    expect(zeichen.map((z) => z.textContent)).toEqual(["Σ", "➤", "⟳"]);
    expect(zeichen.map((z) => z.dataset.stand)).toEqual(["geschafft", "offen", "entfaellt"]);
    expect(zeichen[0].classList.contains("voll")).toBe(true);
    expect(zeichen[1].classList.contains("voll")).toBe(false);
    expect(zeichen[2].classList.contains("entfaellt")).toBe(true);
  });

  it("benennungen für Varianten-Änderungen auf Deutsch", () => {
    expect(aenderungLabel("getauscht")).toBe("gegeben und gesucht getauscht");
    expect(aenderungLabel("grenzfall")).toBe("Grenzfall");
    expect(aenderungLabel("dazu")).toBe("etwas dazu");
  });
});

describe("Karten-Kette Ablauf (0.8.5, A2, Testpunkte 4, 6, 7)", () => {
  it("Testpunkt 4: der Tutor fragt Formel → Ansatz → Variante, sein Urteil schiebt weiter; Formel und Ansatz bleiben links", async () => {
    let stand: KartenKettenStand = { formel: "offen", ansatz: "offen", variante: "offen" };
    let beurteilt: { schritt: string; satz: string | null }[] = [];
    befehle.steuerung_kette = () => ({ ...beispielKette(stand), stand });
    befehle.kette_beurteilt = () => beurteilt;
    // The tutor's tool `kette_bewerten` writes the verdict; here the logs say it.
    const urteil = async (schritt: string, satz: string | null, s: Partial<KartenKettenStand>) => {
      beurteilt = [...beurteilt, { schritt, satz }];
      stand = { ...stand, ...s };
      await act(async () => ketteStore.nachRunde());
    };
    const gefragt = () => aufrufe("tutor_kette").map((a) => a.schritt);

    await act(async () => root.render(<UebungKette />));
    await act(async () => ketteStore.starte("T-LINSEN", "B1"));

    // Schritt 1: der Tutor fragt die Formel; man benotet sich nicht selbst.
    expect(aufrufe("tutor_kette")[0]).toMatchObject({ brett: "B1", thema: "T-LINSEN", schritt: "K-FORMEL", weissNicht: false });
    expect(document.body.textContent).toContain("Wie lautet die Linsengleichung?");
    for (const selbst of ["Antwort zeigen", "Lösung zeigen", "Allein gewusst", "Nach Nachfrage", "Korrigiert"]) expect(knopf(selbst)).toBeUndefined();
    expect(document.querySelector('[data-testid="kette-links"]')).toBeNull();
    // A finished turn without a verdict asks nothing again.
    await act(async () => ketteStore.nachRunde());
    expect(gefragt()).toEqual(["K-FORMEL"]);

    await urteil("K-FORMEL", null, { formel: "geschafft" });
    expect(gefragt()).toEqual(["K-FORMEL", "BLATT5#2"]);
    expect(document.querySelector('[data-testid="kette-links"]')?.textContent).toContain("Formel");
    // Befund 2: the old task with its text, givens and part, left below the formula; only a variant has thumbs down.
    const aufgabe = document.querySelector('[data-testid="kette-links"] [data-testid="kette-aufgabe"]')!;
    expect(aufgabe.textContent).toContain("Aufgabe 2: Bildweite einer Sammellinse");
    expect(aufgabe.textContent).toContain("30 cm vor einer Sammellinse mit f = 20 cm");
    expect(aufgabe.textContent).toContain("Berechne die Bildweite b");
    expect(aufgabe.previousElementSibling?.textContent).toContain("Formel ✓");
    expect(knopf("Karte ist schlecht")).toBeUndefined();
    expect(
      [...document.querySelectorAll<HTMLElement>('[data-testid="ketten-zeichen"] > span')].map((s) => s.dataset.stand),
    ).toEqual(["geschafft", "offen", "offen"]);

    await urteil("BLATT5#2", "Linsengleichung nach b auflösen", { ansatz: "geschafft" });
    expect(gefragt()).toEqual(["K-FORMEL", "BLATT5#2", "V-1"]);
    const links = document.querySelector('[data-testid="kette-links"]')!.textContent!;
    expect(links).toContain("Formel");
    expect(links).toContain("Ansatz");
    expect(links).toContain("Linsengleichung nach b auflösen");
    expect(document.body.textContent).toContain("gegeben und gesucht getauscht");
    expect(document.body.textContent).toContain("Das Bild entsteht 60 cm hinter der Linse");

    await urteil("V-1", null, { variante: "geschafft" });
    expect(document.body.textContent).toContain("Runde geschafft");
    expect(gefragt()).toHaveLength(3);
  });

  it("Befund 1: ohne offenes Whiteboard startet keine Runde, nichts gilt still als geschafft", async () => {
    befehle.steuerung_kette = () => beispielKette();
    await act(async () => root.render(<UebungKette />));
    await expect(ketteStore.starte("T-LINSEN", null)).rejects.toThrow(OHNE_BRETT);
    expect(ketteStore.zustand()).toBeNull();
    expect(aufrufe("tutor_kette")).toHaveLength(0);
    expect(document.querySelector('[data-testid="uebung-kette"]')).toBeNull();
  });

  it("„Weiß nicht“ lässt den Tutor die Antwort sagen (der Kern zählt korrigiert), „Überspringen“ beim Ansatz zählt und fragt weiter", async () => {
    let beurteilt: { schritt: string; satz: string | null }[] = [];
    befehle.steuerung_kette = () => beispielKette();
    befehle.kette_beurteilt = () => beurteilt;
    await act(async () => root.render(<UebungKetteKnoepfe ansicht="tutor" />));
    await act(async () => ketteStore.starte("T-LINSEN", "B1"));
    expect(knopf("🎙 Sagen")).toBeDefined();

    await klick("Weiß nicht");
    expect(aufrufe("tutor_kette")[1]).toMatchObject({ schritt: "K-FORMEL", weissNicht: true });
    beurteilt = [{ schritt: "K-FORMEL", satz: null }];
    await act(async () => ketteStore.nachRunde());
    expect(knopf("🎙 Ansatz sagen")).toBeDefined();

    await klick("Überspringen ›");
    expect(aufrufe("kette_urteil")[0]).toEqual({ brett: "B1", thema: "T-LINSEN", schritt: "BLATT5#2", urteil: "uebersprungen" });
    expect(aufrufe("tutor_kette").at(-1)).toMatchObject({ schritt: "V-1", weissNicht: false });
  });

  it("Testpunkt 6: Daumen runter („Karte ist schlecht“) löscht die Variante und schließt sie aus", async () => {
    const k = beispielKette({ formel: "entfaellt", ansatz: "geschafft", variante: "offen" });
    k.schritte = [k.schritte[2]];
    let geloescht = false;
    befehle.steuerung_kette = () =>
      geloescht
        ? { ...k, schritte: [], stand: { formel: "entfaellt", ansatz: "geschafft", variante: "entfaellt" } }
        : k;
    befehle.karte_schlecht = () => {
      geloescht = true;
      return undefined;
    };

    await act(async () => root.render(<UebungKette />));
    await act(async () => ketteStore.starte("T-LINSEN", "B1"));

    expect(document.body.textContent).toContain("Das Bild entsteht 60 cm hinter der Linse");
    await klick("Karte ist schlecht");
    expect(aufrufe("karte_schlecht")[0]).toMatchObject({ karte: "V-1" });
    expect(document.body.textContent).not.toContain("Das Bild entsteht 60 cm hinter der Linse");
    expect(document.body.textContent).toContain("entfernt");
  });

  it("Testpunkt 7: zeigt nach schwerer Variante den Wellen-Hinweis „erst etwas Leichteres“", async () => {
    const k = beispielKette({ formel: "geschafft", ansatz: "geschafft", variante: "offen" }, true);
    k.schritte = [k.schritte[2]];
    befehle.steuerung_kette = () => k;

    await act(async () => root.render(<UebungKette />));
    await act(async () => ketteStore.starte("T-LINSEN", "B1"));

    expect(document.body.textContent).toContain("erst etwas Leichteres");
    expect(aufrufe("tutor_kette")[0]).toMatchObject({ schritt: "V-1" });
  });
});

describe("UebungFenster startet eine Karten-Kette (0.8.5, A2, Testpunkt 4)", () => {
  const themen = () => [
    {
      thema: "T-LINSEN",
      titel: "Abbildung durch Linsen",
      fach: "Optik",
      stand: { formel: "offen", ansatz: "offen", variante: "offen" },
      offen: 3,
    },
  ];

  it("bietet Themen auf „muss ich wirklich können“ mit den drei Zeichen an und startet die Runde auf dem offenen Whiteboard", async () => {
    befehle.kette_themen = themen;
    befehle.steuerung_kette = () => beispielKette();

    await act(async () => root.render(<UebungFenster wo={{ cortex: "Optik", uebung: true }} brett="B1" />));
    await klick("Thema mit Karten");

    expect(document.body.textContent).toContain("Abbildung durch Linsen");
    expect(document.querySelector('[data-testid="ketten-zeichen"]')).not.toBeNull();
    await klick("Runde starten");

    expect(aufrufe("steuerung_kette")[0]).toEqual({ thema: "T-LINSEN" });
    expect(ketteStore.zustand()?.brett).toBe("B1");
  });

  it("Befund 1: ohne Whiteboard ist „Runde starten“ gesperrt und sagt warum", async () => {
    befehle.kette_themen = themen;
    await act(async () => root.render(<UebungFenster wo={{ cortex: "Optik", uebung: true }} />));
    await klick("Thema mit Karten");
    expect(knopf("Runde starten").disabled).toBe(true);
    expect(document.body.textContent).toContain(OHNE_BRETT);
  });

  it("fällt bei 0 Treffern im aktuellen Cortex auf alle Fächer zurück (0.8.33, AT1676)", async () => {
    befehle.tutor_lektion_start = () => ({ cortex: "Mechanik", quellen: [] });
    befehle.kette_themen = (a) => (a.fach === null ? themen() : []);
    befehle.steuerung_kette = () => beispielKette();

    await act(async () => root.render(<UebungFenster wo={{ cortex: "Mechanik", uebung: true }} brett="B1" />));
    await klick("Thema mit Karten");

    expect(aufrufe("kette_themen")).toEqual([{ fach: "Mechanik" }, { fach: null }]);
    expect(document.body.textContent).toContain("Abbildung durch Linsen");
    expect(document.body.textContent).toContain("anderen Fächern");
    expect(document.body.textContent).not.toContain("Noch kein Thema da");
    await klick("Runde starten");

    expect(aufrufe("steuerung_kette")[0]).toEqual({ thema: "T-LINSEN" });
    expect(ketteStore.zustand()?.brett).toBe("B1");
  });

  it("zeigt „Noch kein Thema da“, wenn auch der Fallback leer ist, und fragt bei cortex = null nur einmal", async () => {
    befehle.tutor_lektion_start = () => ({ cortex: "Mechanik", quellen: [] });
    befehle.kette_themen = () => [];

    await act(async () => root.render(<UebungFenster wo={{ cortex: "Mechanik", uebung: true }} brett="B1" />));
    await klick("Thema mit Karten");

    expect(aufrufe("kette_themen")).toEqual([{ fach: "Mechanik" }, { fach: null }]);
    expect(document.body.textContent).toContain("Noch kein Thema da");
    expect(document.body.textContent).not.toContain("anderen Fächern");
    expect(knopf("Runde starten").disabled).toBe(true);

    ruf.mockClear();
    befehle.tutor_lektion_start = () => ({ cortex: null, quellen: [] });
    act(() => root.unmount());
    root = createRoot(ziel);
    await act(async () => root.render(<UebungFenster wo={{ uebung: true }} brett="B1" />));
    await klick("Thema mit Karten");

    expect(aufrufe("kette_themen")).toEqual([{ fach: null }]);
    expect(document.body.textContent).toContain("Noch kein Thema da");
  });
});

describe("Karten-Kette auf dem Brett (PR #870, Befund 1)", () => {
  it("lässt Kopf, Werkzeuge und Tutor-Fenster frei und liegt unter ihnen", async () => {
    const stil = document.createElement("style");
    stil.textContent = ["src/design/tokens.css", "src/tutor/tutor-seite.css", "src/tutor/frei/hans-leiste.css", "src/brett/uebung-kette.css"]
      .map((f) => readFileSync(f, "utf8"))
      .join("\n");
    document.head.append(stil);
    document.documentElement.style.setProperty("--leiste-unten", "120px");
    ziel.className = "shell";
    ziel.innerHTML = '<main><div class="tutor-whiteboard" style="--wb-kopf-h: 48px"><div class="wb-kopf"><div class="wb-kopf-teil"></div></div><div class="wb-werkzeuge"></div></div></main><div class="hans-unten"></div>';
    befehle.steuerung_kette = () => beispielKette();
    // As in the app: rendered in the board's head, it portals into the board.
    const brett = createRoot(ziel.querySelector(".wb-kopf-teil")!);
    try {
      await act(async () => brett.render(<UebungKette />));
      await act(async () => ketteStore.starte("T-LINSEN", "B1"));
      const ansicht = ziel.querySelector<HTMLElement>(".tutor-whiteboard > .kette-ansicht")!;
      const s = getComputedStyle(ansicht);
      const z = (e: Element) => Number(getComputedStyle(e).zIndex);
      // Under head, tools and tutor window, so they stay clickable where they overlap.
      expect(z(ansicht)).toBeLessThan(z(ziel.querySelector(".hans-unten")!));
      expect(z(ansicht)).toBeLessThan(z(ziel.querySelector(".wb-werkzeuge")!));
      expect(z(ansicht)).toBeLessThan(z(ziel.querySelector(".wb-kopf")!));
      // And not over them in the first place: it ends above the tutor window, starts below the head and right of the tools.
      expect(s.bottom).toBe("120px");
      for (const seite of [s.top, s.left]) expect(seite).not.toMatch(/^0(px)?$/);
      expect(s.top).toContain("48px");
      expect(s.pointerEvents).toBe("none");
      expect(getComputedStyle(ansicht.querySelector(".kette-kachel")!).pointerEvents).toBe("auto");
    } finally {
      act(() => brett.unmount());
      stil.remove();
      document.documentElement.style.removeProperty("--leiste-unten");
    }
  });

  it("schützt gegen Beenden während laufendem ueberspringen und daumenRunter", async () => {
    const k = beispielKette();
    k.schritte = [k.schritte[1], k.schritte[2]];
    befehle.steuerung_kette = () => k;
    let fertigUrteil!: () => void;
    befehle.kette_urteil = () => new Promise<void>((r) => (fertigUrteil = r));

    await act(async () => ketteStore.starte("T-LINSEN", "B1"));
    const p = ketteStore.ueberspringen();
    ketteStore.schliesse();
    fertigUrteil();
    await p;
    expect(ketteStore.zustand()).toBeNull();

    let fehlerSchlecht!: (e: unknown) => void;
    befehle.karte_schlecht = () => new Promise<void>((_, rej) => (fehlerSchlecht = rej));
    await act(async () => ketteStore.starte("T-LINSEN", "B1"));
    const p2 = ketteStore.daumenRunter("V-1");
    ketteStore.schliesse();
    fehlerSchlecht("Netz weg");
    await p2;
    expect(ketteStore.zustand()).toBeNull();
  });
});

describe("Karten-Kette Fehlerbehandlung (VF-02)", () => {
  function simuliereTutor() {
    let laeuft = false;
    const lauscher = new Set<() => void>();
    const melde = () => lauscher.forEach((l) => l());
    vi.spyOn(freiSteuerung, "laeuft").mockImplementation(() => laeuft);
    vi.spyOn(freiSteuerung, "abonniere").mockImplementation((l) => {
      lauscher.add(l);
      return () => lauscher.delete(l);
    });
    vi.spyOn(freiSteuerung, "frage").mockImplementation(async (text, k, r) => {
      laeuft = true;
      melde();
      try {
        await r!(text, k, () => {});
        laeuft = false;
        melde();
        return true;
      } catch {
        laeuft = false;
        melde();
        return false;
      }
    });
    return {
      endeRunde: () => {
        laeuft = true;
        melde();
        laeuft = false;
        melde();
      },
    };
  }

  it("löst bei Tutor-Fehler trotz Race-Condition mit nachRunde keine endlose Retry-Schleife aus", async () => {
    simuliereTutor();
    befehle.steuerung_kette = () => beispielKette();
    let anfragen = 0;
    befehle.tutor_kette = () => {
      anfragen++;
      // Cap prevents test hang if the endless retry bug regresses.
      if (anfragen > 5) return { text: "", karten: [], vorhaben: [], abgelehnt: false, warnungen: [] };
      throw new Error("Offline");
    };
    let fertigBeurteilt!: (v: { schritt: string; satz: string | null }[]) => void;
    befehle.kette_beurteilt = () => new Promise((r) => (fertigBeurteilt = r));

    await ketteStore.starte("T-LINSEN", "B1");
    expect(ketteStore.zustand()?.gefragt).toBeNull();
    expect(ketteStore.zustand()?.fehler).toBe("Der Tutor hat den Schritt nicht gestellt.");

    // nachRunde() finishes after frage() already reset gefragt = null.
    fertigBeurteilt([]);
    await new Promise((r) => setTimeout(r, 10));

    expect(aufrufe("tutor_kette")).toHaveLength(1);
    expect(ketteStore.zustand()?.fehler).toBe("Der Tutor hat den Schritt nicht gestellt.");
    expect(ketteStore.zustand()?.gefragt).toBeNull();
  });

  it("erlaubt nach einem Fehler (false oder Exception) einen sauberen manuellen Retry und schaltet bei neuem Urteil weiter", async () => {
    const tutor = simuliereTutor();
    let beurteilt: { schritt: string; satz: string | null }[] = [];
    befehle.steuerung_kette = () => beispielKette();
    befehle.kette_beurteilt = () => beurteilt;
    let fehlschlag = true;
    befehle.tutor_kette = () => {
      if (fehlschlag) throw new Error("Rate-Limit");
      return { text: "Frage", karten: [], vorhaben: [], abgelehnt: false, warnungen: [] };
    };

    await ketteStore.starte("T-LINSEN", "B1");
    await new Promise((r) => setTimeout(r, 10));
    expect(aufrufe("tutor_kette")).toHaveLength(1);
    expect(ketteStore.zustand()?.fehler).toBe("Der Tutor hat den Schritt nicht gestellt.");

    // Explicit manual retry clears the error and asks the step again.
    fehlschlag = false;
    await ketteStore.frage();
    await new Promise((r) => setTimeout(r, 10));
    expect(aufrufe("tutor_kette")).toHaveLength(2);
    expect(aufrufe("tutor_kette")[1]).toMatchObject({ schritt: "K-FORMEL" });
    expect(ketteStore.zustand()?.fehler).toBeNull();
    expect(ketteStore.zustand()?.gefragt).toBe("K-FORMEL");

    // Regular progress on neu === true still advances to the next step.
    beurteilt = [{ schritt: "K-FORMEL", satz: null }];
    tutor.endeRunde();
    await new Promise((r) => setTimeout(r, 10));
    expect(aufrufe("tutor_kette")).toHaveLength(3);
    expect(aufrufe("tutor_kette")[2]).toMatchObject({ schritt: "BLATT5#2" });
    expect(ketteStore.zustand()?.fehler).toBeNull();

    // Also handles unexpected rejection from freiSteuerung.frage cleanly.
    vi.spyOn(freiSteuerung, "frage").mockRejectedValueOnce(new Error("Unerwartet"));
    await ketteStore.frage(true);
    expect(ketteStore.zustand()?.gefragt).toBeNull();
    expect(ketteStore.zustand()?.fehler).toBe("Unerwartet");
  });
});

