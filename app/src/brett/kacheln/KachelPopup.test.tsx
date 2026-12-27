// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { KopieKachel } from "./KachelRahmen";
import { KachelPopup, kachelPopup } from "./KachelPopup";
import { mindmap } from "../abschluss";
import type { Vorschlag } from "../../../../typen/AbschlussVorschlag";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const karte = { art: "formel", thema: "T1", frage: "Wie lautet das Gaußsche Gesetz?", loesung: "$\\Phi = Q/\\varepsilon_0$", warum: "Grundlage." };
const VORSCHLAG: Vorschlag = {
  plan: "P1",
  merken: ["Symmetrie zuerst.", "Außen wie eine Punktladung."],
  karten: [karte, { ...karte, frage: "Was gilt innen?" }],
  formeln: [
    { formel: "$A = 4\\pi r^2$", herkunft: "hergeleitet", marke: "hergeleitet", warum: "Hergeleitet." },
    { formel: "$E = 0$", herkunft: "hergeleitet", marke: "formelblatt", warum: "Steht am Blatt." },
  ],
  entschieden: false,
  verknuepft: ["Elektrodynamik", "Gaußsches Gesetz"],
};

const ruf = vi.mocked(invoke);
let vorschlag: () => Promise<Vorschlag | null>;
let entscheiden: () => Promise<string[]>;
let box: HTMLDivElement;
let root: Root;
const gespeichert = () => ruf.mock.calls.filter(([b]) => b === "abschluss_entscheiden").map(([, a]) => a);
const knopf = (text: string) => [...box.querySelectorAll("button")].find((b) => b.textContent?.trim() === text)!;
const klick = (b: HTMLElement) => act(async () => b.click());
const waehle = (punkt: string, text: string) => {
  // Compared in JS: LaTeX in a CSS selector would need escaping.
  const gruppe = [...box.querySelectorAll('[role="group"]')].find((g) => g.getAttribute("aria-label") === `Lernziel für ${punkt}`)!;
  return klick([...gruppe.querySelectorAll("button")].find((b) => b.textContent === text)!);
};
const zeige = async (brett: string | null = "B1") => {
  await act(async () => root.render(<KachelPopup brett={brett} />));
  await act(async () => kachelPopup.oeffne("abschluss"));
};

beforeEach(() => {
  vorschlag = async () => VORSCHLAG;
  entscheiden = async () => ["K1"];
  ruf.mockReset();
  ruf.mockImplementation((b) => (b === "abschluss_vorschlag" ? vorschlag() : b === "abschluss_entscheiden" ? entscheiden() : Promise.resolve(null)));
  box = document.createElement("div");
  document.body.append(box);
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  kachelPopup.schliesse();
  mindmap.setze(null);
});

describe("Abschluss-Pop-up „Ins Gehirn übernehmen“ (0.9, WBB1P)", () => {
  it("opens from the Kopie tile and saves the choice through the core, with the real count", async () => {
    await act(async () =>
      root.render(
        <>
          <KopieKachel el={{ id: "k", popup: "abschluss" }} style={{}} />
          <KachelPopup brett="B1" />
        </>,
      ),
    );
    await klick(knopf("Auswahl öffnen"));
    expect(ruf).toHaveBeenCalledWith("abschluss_vorschlag", { brett: "B1" });
    await waehle(VORSCHLAG.merken[1], "Weglassen");
    await waehle(karte.frage, "Auswendig");
    await waehle(VORSCHLAG.formeln[0].formel, "Auswendig");
    expect(gespeichert()).toEqual([]);
    await klick(knopf("Ins Gehirn übernehmen"));
    expect(gespeichert()).toEqual([
      {
        brett: "B1",
        plan: "P1",
        entscheidung: {
          merken: ["Symmetrie zuerst."],
          karten: [karte],
          formeln: [
            { formel: "$A = 4\\pi r^2$", marke: "auswendig" },
            { formel: "$E = 0$", marke: "formelblatt" },
          ],
        },
      },
    ]);
    expect(box.querySelector('[role="status"]')?.textContent).toBe("Gespeichert: 1 Karte angelegt, 1 Merkpunkt behalten, 2 Formeln eingestuft.");
    expect(knopf("Ins Gehirn übernehmen")).toBeUndefined();
  });

  it("saves once on a double click and stays open until the core answered", async () => {
    let fertig!: (ids: string[]) => void;
    entscheiden = () => new Promise((ok) => (fertig = ok));
    await zeige();
    const b = knopf("Ins Gehirn übernehmen");
    await act(async () => {
      b.click();
      b.click();
    });
    expect(gespeichert()).toHaveLength(1);
    expect(box.querySelector('[role="status"]')).toBeNull();
    await klick(box.querySelector('[aria-label="Schließen"]')!);
    expect(box.querySelector('[role="dialog"]')).not.toBeNull();
    await act(async () => fertig([]));
    expect(box.querySelector('[role="status"]')?.textContent).toContain("0 Karten angelegt");
  });

  it("shows the core's error, keeps the choice and lets him try again", async () => {
    entscheiden = () => Promise.reject("Höchstens 5 Karten je Lektion.");
    await zeige();
    await waehle(karte.frage, "Auswendig");
    await klick(knopf("Ins Gehirn übernehmen"));
    expect(box.querySelector('[role="alert"]')?.textContent).toContain("Höchstens 5 Karten je Lektion.");
    expect(box.querySelector('[role="status"]')).toBeNull();
    entscheiden = async () => ["K1"];
    await klick(knopf("Ins Gehirn übernehmen"));
    expect((gespeichert()[1] as { entscheidung: { karten: unknown[] } }).entscheidung.karten).toEqual([karte]);
    expect(box.querySelector('[role="alert"]')).toBeNull();
    expect(box.querySelector('[role="status"]')?.textContent).toContain("1 Karte angelegt");
  });

  it("saves nothing when closed, and can be opened again", async () => {
    await zeige();
    await klick(knopf("Abbrechen"));
    expect(box.querySelector('[role="dialog"]')).toBeNull();
    await act(async () => kachelPopup.oeffne("abschluss"));
    expect(knopf("Ins Gehirn übernehmen").disabled).toBe(false);
    expect(gespeichert()).toEqual([]);
  });

  it("offers no saving without a proposal, after a decision, with nothing chosen or when loading fails", async () => {
    vorschlag = async () => null;
    await zeige();
    expect(box.textContent).toContain("noch keinen Abschluss-Vorschlag");
    expect(knopf("Ins Gehirn übernehmen")).toBeUndefined();
    await klick(knopf("Schließen"));

    vorschlag = async () => ({ ...VORSCHLAG, entschieden: true });
    await act(async () => kachelPopup.oeffne("abschluss"));
    expect(box.textContent).toContain("schon ins Gehirn übernommen");
    expect(knopf("Ins Gehirn übernehmen")).toBeUndefined();
    await klick(knopf("Schließen"));

    vorschlag = async () => ({ ...VORSCHLAG, merken: [], formeln: [] });
    await act(async () => kachelPopup.oeffne("abschluss"));
    expect(knopf("Ins Gehirn übernehmen").disabled).toBe(true);
    await klick(knopf("Abbrechen"));

    vorschlag = () => Promise.reject("Vault nicht lesbar");
    await act(async () => kachelPopup.oeffne("abschluss"));
    expect(box.querySelector('[role="alert"]')?.textContent).toContain("Vault nicht lesbar");
    expect(knopf("Ins Gehirn übernehmen")).toBeUndefined();
  });

  it("closes when the board changes, so a choice never lands on another board", async () => {
    await zeige();
    await act(async () => root.render(<KachelPopup brett="B2" />));
    expect(box.querySelector('[role="dialog"]')).toBeNull();
  });

  it("allows dropping derived or formula-sheet formulas, hides Weglassen on script formulas, and shows links & review date", async () => {
    const gemischt: Vorschlag = {
      ...VORSCHLAG,
      formeln: [
        { formel: "$A = 4\\pi r^2$", herkunft: "hergeleitet", marke: "hergeleitet", warum: "Hergeleitet." },
        { formel: "$E = 0$", herkunft: "hergeleitet", marke: "formelblatt", warum: "Steht am Blatt." },
        { formel: "$\\Phi = Q/\\varepsilon_0$", herkunft: { pdf: "Skript.pdf", seite: 12 }, marke: "auswendig", warum: "Kernformel." },
      ],
    };
    vorschlag = async () => gemischt;
    await zeige();

    const gruppe = (punkt: string) =>
      [...box.querySelectorAll('[role="group"]')].find((g) => g.getAttribute("aria-label") === `Lernziel für ${punkt}`)!;
    expect(gruppe("$A = 4\\pi r^2$").textContent).toContain("Weglassen");
    expect(gruppe("$E = 0$").textContent).toContain("Weglassen");
    expect(gruppe("$\\Phi = Q/\\varepsilon_0$").textContent).not.toContain("Weglassen");

    expect(box.textContent).toContain("Neu verknüpft");
    expect(box.textContent).toContain("Elektrodynamik · Gaußsches Gesetz");
    // Before ticking a card, no next review preview is shown.
    expect(box.textContent).not.toContain("Nächste Wiederholung");

    await waehle(karte.frage, "Auswendig");
    expect(box.textContent).toContain("Nächste Wiederholung");
    expect(box.textContent).toContain("Heute");

    await waehle("$A = 4\\pi r^2$", "Weglassen");
    vorschlag = async () => ({ ...gemischt, entschieden: true, naechste_wiederholung: "2026-12-30" });
    await klick(knopf("Ins Gehirn übernehmen"));

    expect(gespeichert()).toEqual([
      {
        brett: "B1",
        plan: "P1",
        entscheidung: {
          merken: VORSCHLAG.merken,
          karten: [karte],
          formeln: [
            { formel: "$E = 0$", marke: "formelblatt" },
            { formel: "$\\Phi = Q/\\varepsilon_0$", marke: "auswendig" },
          ],
        },
      },
    ]);
    expect(box.textContent).toContain("30.12.2026");
  });

  it("shows Rückblick, Feynman open points, inline edits, card select-all, and Zur Übersicht", async () => {
    ruf.mockImplementation((b) => {
      if (b === "abschluss_vorschlag") return vorschlag();
      if (b === "abschluss_entscheiden") return entscheiden();
      if (b === "abschluss_feynman_offen") return Promise.resolve([{ aufgabe: "Aufgabe 1", punkte: ["Q = -W"] }]);
      if (b === "wb_verlauf")
        return Promise.resolve([
          {
            art: "wb_abschluss",
            brett: "B1",
            allein: ["Symmetrie"],
            mit_hilfe: [],
            offen: ["Randbedingung"],
            gedankenbild: "Kugelschale",
          },
        ]);
      if (b === "brett_aufraeumen")
        return Promise.resolve({ mitte: "Gauß", kiste: [0, 0, 10, 5], aeste: [], ausgeblendet: [], eingeklappt: [] });
      return Promise.resolve(null);
    });
    await zeige();

    expect(box.querySelector('[data-testid="ende-rueckblick"]')?.textContent).toContain("1/2 sitzen");
    expect(box.querySelector('[data-testid="ende-rueckblick"]')?.textContent).toContain("Kugelschale");
    expect(box.querySelector('[data-testid="ende-feynman"]')?.textContent).toContain("Q = -W");

    await klick(knopf("Alle auswählen"));
    expect(box.textContent).toContain("2 gewählt");
    await klick(knopf("Keine auswählen"));
    expect(box.textContent).toContain("0 gewählt");

    // Edit Merkpunkt 1
    await klick(box.querySelector<HTMLButtonElement>('[aria-label="Merkpunkt 1 bearbeiten"]')!);
    const mFeld = box.querySelector<HTMLTextAreaElement>('textarea[aria-label="Merkpunkt 1"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(mFeld, "Symmetrie immer prüfen.");
      mFeld.dispatchEvent(new Event("input", { bubbles: true }));
    });

    // Expand & edit card 1
    await klick(box.querySelector<HTMLButtonElement>(".kachel-popup-karte-titel")!);
    const kFeld = box.querySelector<HTMLTextAreaElement>('textarea[aria-label="Frage der Karte 1"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(kFeld, "Wann gilt Gauß?");
      kFeld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await waehle("Wann gilt Gauß?", "Auswendig");

    await klick(knopf("Ins Gehirn übernehmen"));
    expect(gespeichert()).toEqual([
      {
        brett: "B1",
        plan: "P1",
        entscheidung: {
          merken: ["Symmetrie immer prüfen.", "Außen wie eine Punktladung."],
          karten: [{ ...karte, frage: "Wann gilt Gauß?" }],
          formeln: [
            { formel: "$A = 4\\pi r^2$", marke: "hergeleitet" },
            { formel: "$E = 0$", marke: "formelblatt" },
          ],
        },
      },
    ]);

    await klick(knopf("Zur Übersicht"));
    expect(ruf).toHaveBeenCalledWith("brett_aufraeumen", { brett: "B1" });
    expect(box.querySelector('[role="dialog"]')).toBeNull();
    expect(kachelPopup.zustand()).toBeNull();

    // Closing the mindmap after saving must not bring the finished dialog back.
    await act(async () => mindmap.setze(null));
    expect(box.querySelector('[role="dialog"]')).toBeNull();
  });

  it("opens from KopieKachel while the mindmap is active and keeps unsaved edits intact", async () => {
    ruf.mockImplementation((b) => {
      if (b === "abschluss_vorschlag") return vorschlag();
      if (b === "brett_aufraeumen")
        return Promise.resolve({ mitte: "Gauß", kiste: [0, 0, 10, 5], aeste: [], ausgeblendet: [], eingeklappt: [] });
      return Promise.resolve(null);
    });
    await act(async () =>
      root.render(
        <>
          <KopieKachel el={{ id: "k", popup: "abschluss" }} brett="B1" style={{}} />
          <KachelPopup brett="B1" />
        </>,
      ),
    );
    await act(async () => mindmap.setze({ brett: "B1", karte: { mitte: "Gauß", kiste: [0, 0, 10, 5], aeste: [], ausgeblendet: [], eingeklappt: [] }, auf: [] }));

    // Opening directly via the Kopie tile button closes the mindmap and shows the dialog.
    await klick(knopf("Auswahl öffnen"));
    expect(mindmap.zustand()).toBeNull();
    expect(box.querySelector('[role="dialog"]')).not.toBeNull();

    await klick(box.querySelector<HTMLButtonElement>('[aria-label="Merkpunkt 1 bearbeiten"]')!);
    const mFeld = box.querySelector<HTMLTextAreaElement>('textarea[aria-label="Merkpunkt 1"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(mFeld, "Unverändert behalten");
      mFeld.dispatchEvent(new Event("input", { bubbles: true }));
    });

    await klick(knopf("Zur Übersicht"));
    expect(mindmap.zustand()?.brett).toBe("B1");
    expect(box.querySelector('[role="dialog"]')).toBeNull();

    // Clicking "Auswahl öffnen" on the Kopie tile while hidden behind the mindmap restores the edits.
    await klick(knopf("Auswahl öffnen"));
    expect(mindmap.zustand()).toBeNull();
    expect(box.querySelector('[role="dialog"]')).not.toBeNull();
    expect(box.querySelector<HTMLTextAreaElement>('textarea[aria-label="Merkpunkt 1"]')!.value).toBe("Unverändert behalten");
  });

  it("preserves unsaved edits across Zur Übersicht and closing the mindmap", async () => {
    ruf.mockImplementation((b) => {
      if (b === "abschluss_vorschlag") return vorschlag();
      if (b === "brett_aufraeumen")
        return Promise.resolve({ mitte: "Gauß", kiste: [0, 0, 10, 5], aeste: [], ausgeblendet: [], eingeklappt: [] });
      return Promise.resolve(null);
    });
    await zeige();

    await klick(box.querySelector<HTMLButtonElement>('[aria-label="Merkpunkt 1 bearbeiten"]')!);
    const mFeld = box.querySelector<HTMLTextAreaElement>('textarea[aria-label="Merkpunkt 1"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(mFeld, "Mein Merksatz");
      mFeld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await waehle(karte.frage, "Auswendig");

    await klick(knopf("Zur Übersicht"));
    expect(ruf).toHaveBeenCalledWith("brett_aufraeumen", { brett: "B1" });
    expect(box.querySelector('[role="dialog"]')).toBeNull();

    // Closing the mindmap brings the popup back with all edits and selections intact.
    await act(async () => mindmap.setze(null));
    expect(box.querySelector('[role="dialog"]')).not.toBeNull();
    expect(box.querySelector<HTMLTextAreaElement>('textarea[aria-label="Merkpunkt 1"]')!.value).toBe("Mein Merksatz");
    const gruppe = [...box.querySelectorAll('[role="group"]')].find((g) => g.getAttribute("aria-label") === `Lernziel für ${karte.frage}`)!;
    expect([...gruppe.querySelectorAll("button")].find((b) => b.textContent === "Auswendig")?.getAttribute("aria-pressed")).toBe("true");
  });

  it("reloads automatically when a newer proposal revision arrives while open", async () => {
    const P2: Vorschlag = {
      ...VORSCHLAG,
      plan: "P2",
      merken: ["Zweite Abschluss-Runde."],
      karten: [],
      formeln: [],
    };
    let log: Record<string, unknown>[] = [{ ...VORSCHLAG, art: "wb_abschluss_vorschlag", brett: "B1" }];
    let aktuell = VORSCHLAG;
    let wbCb: (() => void) | null = null;
    vi.mocked(listen).mockImplementation(async (ev, cb) => {
      if (ev === "wb") wbCb = () => cb({ event: "wb", id: 1, payload: undefined });
      return () => {
        if (ev === "wb") wbCb = null;
      };
    });
    ruf.mockImplementation((b) => {
      if (b === "wb_verlauf") return Promise.resolve([...log]);
      if (b === "abschluss_vorschlag") return Promise.resolve(aktuell);
      if (b === "abschluss_entscheiden") return Promise.resolve([]);
      return Promise.resolve(null);
    });
    await zeige();
    expect(box.textContent).toContain("Symmetrie zuerst.");

    // Tutor posts a second proposal on the free board while the popup is open.
    aktuell = P2;
    log = [...log, { ...P2, art: "wb_abschluss_vorschlag", brett: "B1" }];
    await act(async () => {
      wbCb?.();
      await Promise.resolve();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(box.textContent).toContain("Zweite Abschluss-Runde.");
    await klick(knopf("Ins Gehirn übernehmen"));
    expect(gespeichert()).toEqual([
      {
        brett: "B1",
        plan: "P2",
        entscheidung: {
          merken: ["Zweite Abschluss-Runde."],
          karten: [],
          formeln: [],
        },
      },
    ]);
  });
});

describe("Einstieg-Kurz-Check Pop-up (0.9, AT0864-EK)", () => {
  const F1 = {
    art: "wb_frage",
    brett: "B1",
    frage: "F1",
    plan: "P1",
    form: "einstieg",
    text: "Wie hängt $E$ innen von $r$ ab?",
    optionen: [
      { text: "linear", erklaerung: "Ladung wächst mit r³." },
      { text: "1/r²", erklaerung: "Das gilt außen." },
    ],
    richtig: [0],
  };
  const F2 = {
    art: "wb_frage",
    brett: "B1",
    frage: "F2",
    plan: "P1",
    form: "einstieg",
    text: "Was gilt im Faraday-Käfig?",
    optionen: [{ text: "E = 0" }, { text: "E = const ≠ 0" }],
    richtig: [0],
  };

  let log: Record<string, unknown>[];
  let verlauf: () => Promise<Record<string, unknown>[]>;
  let protokoll: (ereignis: Record<string, unknown>) => Promise<void>;
  let wbHoerer: (() => void) | null;
  const protokolliert = () =>
    ruf.mock.calls
      .filter(([b]) => b === "wb_protokoll")
      .map(([, a]) => (a as { ereignis: Record<string, unknown> }).ereignis);

  const haengeInsLog = (ereignis: Record<string, unknown>) => {
    if (ereignis.art === "wb_frage_beantwortet" && typeof ereignis.gewaehlt === "number") {
      const frage = log.find((e) => e.art === "wb_frage" && e.frage === ereignis.frage);
      const richtigListe = Array.isArray(frage?.richtig) ? frage.richtig : [0];
      log.push({ ...ereignis, richtig: richtigListe.includes(ereignis.gewaehlt) });
    } else {
      log.push({ ...ereignis });
    }
  };

  beforeEach(() => {
    log = [{ art: "wb_plan", brett: "B1", plan: "P1" }, F1, F2];
    verlauf = async () => [...log];
    protokoll = async (ereignis) => {
      haengeInsLog(ereignis);
    };
    wbHoerer = null;
    vi.mocked(listen).mockReset();
    vi.mocked(listen).mockImplementation(async (ev, cb) => {
      if (ev === "wb") wbHoerer = () => cb({ event: "wb", id: 1, payload: undefined });
      return () => {
        if (ev === "wb") wbHoerer = null;
      };
    });
    ruf.mockImplementation((b, a) => {
      if (b === "wb_verlauf") return verlauf();
      if (b === "wb_protokoll") return protokoll((a as { ereignis: Record<string, unknown> }).ereignis);
      return Promise.resolve(null);
    });
  });

  it("opens from KopieKachel, loads real Einstieg questions, persists answers + wb_einstieg and updates KopieKachel", async () => {
    await act(async () => {
      root.render(
        <>
          <KopieKachel el={{ id: "k-ein", popup: "einstieg" }} brett="B1" style={{}} />
          <KachelPopup brett="B1" />
        </>,
      );
      await Promise.resolve();
    });
    expect(box.querySelector('[data-testid="kachel-kopie-einstieg"]')?.textContent).toContain("2 Fragen offen");

    await klick(knopf("Kurz-Check öffnen"));
    expect(ruf).toHaveBeenCalledWith("wb_verlauf", { id: "B1" });
    expect(box.textContent).not.toContain("Kein Kurz-Check geladen.");
    expect(box.textContent).toContain("Wie hängt");
    expect(knopf("Einstieg speichern").disabled).toBe(true);

    // Question 1: mark as "Geraten", choose correct option "linear"
    await klick(knopf("Geraten"));
    const optLinear = [...box.querySelectorAll<HTMLButtonElement>(".kachel-std-optionen button")].find((b) =>
      b.textContent?.includes("linear"),
    )!;
    await klick(optLinear);
    expect(knopf("Einstieg speichern").disabled).toBe(false);

    // Question 2: click "Weiter →", then "Weiß ich nicht"
    await klick(knopf("Weiter →"));
    await klick(knopf("Weiß ich nicht"));

    await klick(knopf("Einstieg speichern"));
    expect(protokolliert()).toEqual([
      { art: "wb_frage_beantwortet", brett: "B1", frage: "F1", gewaehlt: 0, geraten: true },
      { art: "wb_frage_uebergangen", brett: "B1", frage: "F2", weiss_nicht: true },
      { art: "wb_einstieg", brett: "B1", fragen: ["F1", "F2"], plan: "P1" },
    ]);
    expect(box.querySelector('p[role="status"]')?.textContent).toBe("Kurz-Check abgeschlossen: 1 von 2 richtig.");
    expect(knopf("Einstieg speichern")).toBeUndefined();
    expect(box.querySelector('[data-testid="kachel-kopie-einstieg"]')?.textContent).toContain(
      "Kurz-Check abgeschlossen: 1 von 2 richtig.",
    );
  });

  it("shows option erklaerung on a wrong answer and keeps the first attempt after clicking Nochmal", async () => {
    log = [{ art: "wb_plan", brett: "B1", plan: "P1" }, F1];
    await act(async () => root.render(<KachelPopup brett="B1" />));
    await act(async () => kachelPopup.oeffne("einstieg"));

    // Choose wrong option "1/r²" (index 1)
    const optFalsch = [...box.querySelectorAll<HTMLButtonElement>(".kachel-std-optionen button")].find((b) =>
      b.textContent?.includes("1/r²"),
    )!;
    await klick(optFalsch);

    // Real `erklaerung` text from the log must be shown
    const erklaerung = box.querySelector(".kachel-std-erklaerung")?.textContent ?? "";
    expect(erklaerung).toContain("Das gilt außen.");
    expect(erklaerung).toContain("Ladung wächst mit r³.");

    // Retry with "Nochmal" and choose correct option "linear" (index 0)
    await klick(knopf("Nochmal"));
    const optRichtig = [...box.querySelectorAll<HTMLButtonElement>(".kachel-std-optionen button")].find((b) =>
      b.textContent?.includes("linear"),
    )!;
    await klick(optRichtig);

    await klick(knopf("Einstieg speichern"));
    expect(protokolliert()).toEqual([
      { art: "wb_frage_beantwortet", brett: "B1", frage: "F1", gewaehlt: 1 },
      { art: "wb_einstieg", brett: "B1", fragen: ["F1"], plan: "P1" },
    ]);
    expect(box.querySelector('p[role="status"]')?.textContent).toBe("Kurz-Check abgeschlossen: 0 von 1 richtig.");
  });

  it("prefers already logged answers over local clicks and reads the authoritative result from wb_verlauf", async () => {
    log = [
      { art: "wb_plan", brett: "B1", plan: "P1" },
      F1,
      { art: "wb_frage_beantwortet", brett: "B1", frage: "F1", gewaehlt: 1, richtig: false },
    ];
    await act(async () => root.render(<KachelPopup brett="B1" />));
    await act(async () => kachelPopup.oeffne("einstieg"));

    // Even if the user clicks the correct option locally, the logged wrong answer must win
    const optRichtig = [...box.querySelectorAll<HTMLButtonElement>(".kachel-std-optionen button")].find((b) =>
      b.textContent?.includes("linear"),
    )!;
    await klick(optRichtig);
    await klick(knopf("Einstieg speichern"));

    expect(protokolliert()).toEqual([{ art: "wb_einstieg", brett: "B1", fragen: ["F1"], plan: "P1" }]);
    expect(box.querySelector('p[role="status"]')?.textContent).toBe("Kurz-Check abgeschlossen: 0 von 1 richtig.");
  });

  it("guards double clicks while saving and blocks closing until persistence completes", async () => {
    let fertig!: () => void;
    protokoll = (e) =>
      new Promise<void>((ok) => {
        fertig = () => {
          haengeInsLog(e);
          ok();
        };
      });
    await act(async () => root.render(<KachelPopup brett="B1" />));
    await act(async () => kachelPopup.oeffne("einstieg"));
    await klick(knopf("Weiß ich nicht"));

    const b = knopf("Einstieg speichern");
    await act(async () => {
      b.click();
      b.click();
    });
    expect(protokolliert()).toHaveLength(1);
    await klick(box.querySelector('[aria-label="Schließen"]')!);
    expect(box.querySelector('[role="dialog"]')).not.toBeNull();

    // Resolve remaining sequential writes
    protokoll = async (e) => {
      haengeInsLog(e);
    };
    await act(async () => fertig());
    expect(box.querySelector('p[role="status"]')?.textContent).toBe("Kurz-Check abgeschlossen: 0 von 2 richtig.");
  });

  it("shows core error on persistence failure and retries without duplicating already-saved questions", async () => {
    let failOnEinstieg = true;
    protokoll = async (e) => {
      if (failOnEinstieg && e.art === "wb_einstieg") throw "Vault gesperrt";
      haengeInsLog(e);
    };
    await act(async () => root.render(<KachelPopup brett="B1" />));
    await act(async () => kachelPopup.oeffne("einstieg"));
    const optLinear = [...box.querySelectorAll<HTMLButtonElement>(".kachel-std-optionen button")].find((b) =>
      b.textContent?.includes("linear"),
    )!;
    await klick(optLinear);
    await klick(knopf("Einstieg speichern"));

    expect(box.querySelector('[role="alert"]')?.textContent).toContain("Vault gesperrt");
    expect(protokolliert().map((e) => e.art)).toEqual(["wb_frage_beantwortet", "wb_frage_uebergangen", "wb_einstieg"]);

    failOnEinstieg = false;
    await klick(knopf("Einstieg speichern"));
    // Retry must only send wb_einstieg, not duplicate F1/F2
    expect(protokolliert().map((e) => e.art)).toEqual([
      "wb_frage_beantwortet",
      "wb_frage_uebergangen",
      "wb_einstieg",
      "wb_einstieg",
    ]);
    expect(box.querySelector('[role="alert"]')).toBeNull();
    expect(box.querySelector('p[role="status"]')?.textContent).toBe("Kurz-Check abgeschlossen: 1 von 2 richtig.");
  });

  it("treats a second round of Einstieg questions without wb_plan as open until saved", async () => {
    const f1OhnePlan = { ...F1, plan: undefined };
    const f2OhnePlan = { ...F2, plan: undefined };
    log = [
      f1OhnePlan,
      { art: "wb_frage_beantwortet", brett: "B1", frage: "F1", gewaehlt: 0, richtig: true },
      { art: "wb_einstieg", brett: "B1", fragen: ["F1"] },
      f2OhnePlan,
    ];
    await act(async () => root.render(<KachelPopup brett="B1" />));
    await act(async () => kachelPopup.oeffne("einstieg"));

    // Second round (F2) is open, not marked completed by the earlier wb_einstieg
    expect(box.textContent).toContain("Faraday-Käfig");
    expect(box.textContent).not.toContain("Kurz-Check abgeschlossen");
    expect(knopf("Einstieg speichern")).toBeDefined();

    const optNull = [...box.querySelectorAll<HTMLButtonElement>(".kachel-std-optionen button")].find((b) =>
      b.textContent?.includes("E = 0"),
    )!;
    await klick(optNull);
    await klick(knopf("Einstieg speichern"));

    expect(protokolliert()).toEqual([
      { art: "wb_frage_beantwortet", brett: "B1", frage: "F2", gewaehlt: 0 },
      { art: "wb_einstieg", brett: "B1", fragen: ["F2"] },
    ]);
    expect(box.querySelector('p[role="status"]')?.textContent).toBe("Kurz-Check abgeschlossen: 1 von 1 richtig.");
  });

  it("renders honest empty, skipped (even with questions), completed and error states without a save button", async () => {
    // Empty board (or newer plan without Einstieg questions)
    verlauf = async () => [{ art: "wb_plan", brett: "B1", plan: "P0" }, F1, { art: "wb_plan", brett: "B1", plan: "P2" }];
    await act(async () => root.render(<KachelPopup brett="B1" />));
    await act(async () => kachelPopup.oeffne("einstieg"));
    expect(box.textContent).toContain("keinen Einstieg-Kurz-Check");
    expect(knopf("Einstieg speichern")).toBeUndefined();
    await klick(knopf("Schließen"));

    // Skipped Einstieg with existing questions must still report skipped, not "0 von 2 richtig"
    verlauf = async () => [
      { art: "wb_plan", brett: "B1", plan: "P2" },
      F1,
      F2,
      { art: "wb_einstieg", brett: "B1", plan: "P2", uebersprungen: true },
    ];
    await act(async () => kachelPopup.oeffne("einstieg"));
    expect(box.textContent).toContain("Einstieg für diese Lektion übersprungen.");
    expect(box.textContent).not.toContain("0 von 2 richtig");
    expect(knopf("Einstieg speichern")).toBeUndefined();
    await klick(knopf("Schließen"));

    // Already completed Einstieg
    verlauf = async () => [
      { art: "wb_plan", brett: "B1", plan: "P1" },
      F1,
      F2,
      { art: "wb_frage_beantwortet", brett: "B1", frage: "F1", gewaehlt: 0, richtig: true },
      { art: "wb_frage_uebergangen", brett: "B1", frage: "F2", weiss_nicht: true },
      { art: "wb_einstieg", brett: "B1", plan: "P1", fragen: ["F1", "F2"] },
    ];
    await act(async () => kachelPopup.oeffne("einstieg"));
    expect(box.querySelector('[role="status"]')?.textContent).toContain("Kurz-Check abgeschlossen: 1 von 2 richtig.");
    expect(knopf("Einstieg speichern")).toBeUndefined();
    await klick(knopf("Schließen"));

    // Load failure
    verlauf = () => Promise.reject("Verlauf nicht lesbar");
    await act(async () => kachelPopup.oeffne("einstieg"));
    expect(box.querySelector('[role="alert"]')?.textContent).toContain("Verlauf nicht lesbar");
    expect(knopf("Einstieg speichern")).toBeUndefined();
  });

  it("updates KopieKachel reactively on wb history events and closes pop-up when the board changes", async () => {
    log = [];
    await act(async () => {
      root.render(
        <>
          <KopieKachel el={{ id: "k-ein", popup: "einstieg" }} brett="B1" style={{}} />
          <KachelPopup brett="B1" />
        </>,
      );
      await Promise.resolve();
    });
    expect(box.querySelector('[data-testid="kachel-kopie-einstieg"]')?.textContent).toContain(
      "Kein Einstieg-Kurz-Check für dieses Whiteboard.",
    );

    // Tutor posts Einstieg question externally; shell emits "wb" event -> KopieKachel refreshes via useVerlauf
    log = [{ art: "wb_plan", brett: "B1", plan: "P1" }, F1];
    await act(async () => {
      wbHoerer?.();
      await Promise.resolve();
    });
    expect(box.querySelector('[data-testid="kachel-kopie-einstieg"]')?.textContent).toContain("1 Frage offen");

    await act(async () => kachelPopup.oeffne("einstieg"));
    expect(box.querySelector('[role="dialog"]')).not.toBeNull();
    await act(async () => root.render(<KachelPopup brett="B2" />));
    expect(box.querySelector('[role="dialog"]')).toBeNull();
  });
});
