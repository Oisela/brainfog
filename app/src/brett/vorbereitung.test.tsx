// @vitest-environment happy-dom
// VH1: the preparation of a lesson or an exercise goes on in the background. The list comes from
// the core's fixed steps, and a run comes back after a reload or a restart, until Go takes it.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { lektionFenster, vorbereitungZurueck } from "./lektion";
import { LektionFenster } from "./LektionFenster";
import { StartFenster } from "./StartFenster";
import type { Vorbereitung } from "../../../typen/Vorbereitung";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ writeText: vi.fn(async () => {}) }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: (p: string) => p,
  Channel: class {
    onmessage?: (m: unknown) => void;
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ruf = vi.mocked(invoke);
const zwischenablage = vi.mocked(writeText);
let befehle: Record<string, (a: Record<string, unknown>) => unknown>;
const aufrufe = (cmd: string) => ruf.mock.calls.filter((c) => c[0] === cmd).map((c) => c[1] as Record<string, unknown>);
const WUNSCH = { cortex: null, quellen: ["D1"], was: "Linsen", stil: { sprache: "einfach", naehe: "genau", genauigkeit: "normal" } };
const ERGEBNIS = {
  plan: { titel: "Linsen", schritte: [{ titel: "Brennweite" }] },
  gelesen: ["Skript.pdf"],
  antwort: { text: "" },
  chat: null,
  abschnitte: null,
};
const bereit: Vorbereitung = {
  id: "01JF00000000000000000VB001",
  was: "lektion",
  art: "bereit",
  zeilen: [
    { schritt: "lesen", text: "Gelesen: Skript.pdf", stand: "fertig" },
    { schritt: "planen", text: "Gliederung geplant", stand: "fertig" },
    { schritt: "schreiben", text: "Schritte geschrieben", stand: "fertig" },
  ],
  wunsch: WUNSCH,
  ergebnis: ERGEBNIS,
  fehler: null,
};

let ziel: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  ruf.mockReset();
  befehle = {
    tutor_lektion_start: () => ({ quellen: [{ datei: "D1", pfad: "Skript.pdf", gewaehlt: true }], cortex: null }),
    tutor_frei_stand: () => ({ bereit: true, grund: null, budget: null, laeuft: false, verlauf: [] }),
  };
  ruf.mockImplementation(async (cmd: string, args?: unknown) => {
    const a = befehle[cmd];
    return a ? a((args ?? {}) as Record<string, unknown>) : null;
  });
  ziel = document.createElement("div");
  document.body.append(ziel);
  root = createRoot(ziel);
});
afterEach(() => {
  act(() => root.unmount());
  ziel.remove();
  lektionFenster.leere();
  vi.useRealTimers();
});
const warte = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const knopf = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text)!;

describe("Vorbereitung im Hintergrund (VH1)", () => {
  it("Los gives the run an ID, and the list shows the core's fixed steps", async () => {
    befehle.tutor_lektion_vorbereiten = () => new Promise(() => {});
    befehle.tutor_vorbereitung_stand = (a) => ({
      ...bereit,
      id: a.id,
      art: "laeuft",
      ergebnis: null,
      zeilen: [
        { schritt: "lesen", text: "Gelesen: Skript.pdf", stand: "fertig" },
        { schritt: "planen", text: "Gliederung planen", stand: "laeuft" },
        { schritt: "schreiben", text: "Schritte schreiben", stand: "offen" },
      ],
    });
    lektionFenster.oeffne({ dateien: ["D1"], was: "Linsen", seite: "start" });
    await act(async () => root.render(<StartFenster />));
    await warte();
    await act(async () => knopf("Los").click());
    await warte(2000);
    const id = aufrufe("tutor_lektion_vorbereiten")[0].vorbereitung as string;
    expect(id).toMatch(/^[0-9A-Z]{26}$/);
    expect(aufrufe("tutor_vorbereitung_stand").at(-1)).toEqual({ id });
    const zeilen = [...document.querySelectorAll(".lektion-schritt")].map((z) => [z.textContent?.trim(), z.hasAttribute("data-fertig")]);
    // Only steps reached show: done with a tick, the one running turns; none still to come.
    expect(zeilen).toEqual([
      ["Gelesen: Skript.pdf", true],
      ["Gliederung planen …", false],
    ]);
    expect(lektionFenster.lauf()).toEqual({ was: "Lektion", art: "laeuft" });
  });

  it("a ready run comes back after a restart: the header says so, Go takes it with his wish of then", async () => {
    befehle.tutor_vorbereitungen = () => [bereit];
    befehle.tutor_lektion_go = () => ({ kopf: { id: "B1", titel: "Linsen" } });
    await act(async () => root.render(<StartFenster />));
    await act(async () => vorbereitungZurueck());
    await warte();
    expect(lektionFenster.klein()).toBe(true);
    expect(lektionFenster.lauf()).toEqual({ was: "Lektion", art: "bereit" });
    act(() => lektionFenster.setzeKlein(false));
    await act(async () => knopf("Go").click());
    await warte();
    expect(aufrufe("tutor_lektion_go")[0]).toMatchObject({ wunsch: WUNSCH, plan: ERGEBNIS.plan, vorbereitung: bereit.id });
    // Go took it: the core already knows, nothing is put away on top.
    expect(aufrufe("tutor_vorbereitung_weg")).toEqual([]);
  });

  it("closing a run that came back without Go puts it away, so it does not come again", async () => {
    befehle.tutor_vorbereitungen = () => [{ ...bereit, art: "unterbrochen", ergebnis: null, fehler: "Die App wurde beendet." }];
    await act(async () => root.render(<StartFenster />));
    await act(async () => vorbereitungZurueck());
    await warte();
    expect(lektionFenster.lauf()).toEqual({ was: "Lektion", art: "fehler" });
    act(() => lektionFenster.schliesse());
    await warte();
    expect(aufrufe("tutor_vorbereitung_weg")).toEqual([{ id: bereit.id }]);
  });

  // #2708: „PDF gelesen“ → „Aufgaben geplant“ → „Theorie vorbereiten“ → Go, or the theory hangs.
  const uebungslauf = async () => {
    let fertig!: (v: unknown) => void;
    let zeilen: unknown[] = [];
    let art = "laeuft";
    befehle.tutor_lektion_start = () => ({ quellen: [{ datei: "D5", pfad: "Blatt 5.pdf", gewaehlt: true }], cortex: null });
    befehle.tutor_uebung_vorbereiten = () => new Promise((ok) => (fertig = ok));
    befehle.tutor_vorbereitung_stand = (a) => ({ ...bereit, id: a.id, was: "uebung", art, ergebnis: null, zeilen });
    befehle.tutor_uebung_go = () => ({ kopf: { id: "B5", titel: "Blatt 5" }, plan: "P5" });
    lektionFenster.oeffne({ datei: "D5", uebung: true, theorie: true });
    await act(async () => root.render(<StartFenster />));
    await warte();
    await act(async () => knopf("Weiter").click());
    await act(async () => knopf("Los").click());
    const setze = async (theorie: [string, string]) => {
      zeilen = [
        { schritt: "lesen", text: "Gelesen: Blatt 5.pdf", stand: "fertig" },
        { schritt: "planen", text: "Aufgaben geplant", stand: "fertig" },
        { schritt: "schreiben", text: theorie[0], stand: theorie[1] },
      ];
      await warte(2000);
    };
    await setze(["Theorie vorbereiten", "laeuft"]);
    expect(document.querySelector(".lektion-schritte")?.textContent).toContain("Theorie vorbereiten …");
    expect(document.querySelector(".lektion-schritte .dreht")).not.toBeNull();
    return async (theorie: [string, string], warnungen: string[]) => {
      art = "bereit";
      zeilen = [...zeilen.slice(0, 2), { schritt: "schreiben", text: theorie[0], stand: theorie[1] }];
      await act(async () =>
        fertig({ plan: { titel: "Blatt 5", schritte: [{ titel: "Aufgabe 1" }] }, gelesen: ["Blatt 5.pdf"], antwort: { text: "", warnungen }, chat: null, abschnitte: null }),
      );
      await warte(100);
    };
  };

  it("#2708: an exercise with theory goes from the PDF through all steps to the started board", async () => {
    const ende = await uebungslauf();
    await ende(["Theorie geschrieben", "fertig"], []);
    expect(document.querySelector(".lektion-schritte .dreht")).toBeNull();
    await act(async () => knopf("Los").click());
    await warte();
    expect(aufrufe("tutor_uebung_go")[0]).toMatchObject({ wunsch: { blatt: "D5", theorie_zuerst: true }, plan: { titel: "Blatt 5" } });
    expect(lektionFenster.fenster()).toEqual([]);
  });

  it("#2708: a theory step that was stopped shows why instead of spinning, and Go still starts", async () => {
    const ende = await uebungslauf();
    const grund = "Theorie-Kacheln fehlgeschlagen (0 von 1 fertig): seit 120 Sekunden kam nichts Neues, ich habe abgebrochen.";
    await ende([grund, "fehler"], [grund]);
    expect(document.querySelector(".lektion-schritte .dreht")).toBeNull();
    expect(document.querySelector('.lektion-schritte [role="alert"]')?.textContent).toContain(grund);
    expect(knopf("Theorie erneut bauen")).toBeDefined();
    await act(async () => knopf("Los").click());
    await warte();
    expect(aufrufe("tutor_uebung_go")).toHaveLength(1);
  });

  it("two runs side by side (VH2): a second window does not end the first, each has its own mark and ID", async () => {
    // Never ends, so both stay running; each gets its own steps from the core by its ID.
    befehle.tutor_lektion_vorbereiten = () => new Promise(() => {});
    befehle.tutor_uebung_vorbereiten = () => new Promise(() => {});
    befehle.tutor_lektion_start = () => ({ quellen: [{ datei: "D1", pfad: "Skript.pdf", gewaehlt: true }], cortex: null });
    befehle.tutor_vorbereitung_stand = (a) => ({
      ...bereit,
      id: a.id,
      art: "laeuft",
      ergebnis: null,
      zeilen: [
        { schritt: "lesen", text: "Gelesen: Skript.pdf", stand: "fertig" },
        { schritt: "planen", text: "Gliederung planen", stand: "laeuft" },
      ],
    });
    lektionFenster.oeffne({ dateien: ["D1"], was: "Linsen", seite: "start" });
    await act(async () => root.render(<StartFenster />));
    await warte();
    await act(async () => knopf("Los").click());
    await warte(2000);
    // The first one is put away and runs on; the second window is the one shown.
    act(() => lektionFenster.setzeKlein(true));
    const zweite = lektionFenster.oeffne({ dateien: ["D1"], was: "Wellen", seite: "start", uebung: true });
    await warte();
    expect(lektionFenster.fenster()).toHaveLength(2);
    expect(lektionFenster.klein(zweite)).toBe(false);
    expect(lektionFenster.laeufe().map((l) => [l.was, l.art])).toEqual([["Lektion", "laeuft"]]);
    expect(aufrufe("tutor_vorbereitung_weg")).toEqual([]);
    expect(lektionFenster.laeufe()[0]).toMatchObject({ fertig: 1, gesamt: 2 });
    // The chat of the first one is not asked to stop by the second window's opening.
    expect(aufrufe("tutor_frei_abbrechen")).toEqual([]);
  });

  it("a window nobody ran in is gone when the next one opens; a ready one stays and waits in the header", () => {
    const leer = lektionFenster.oeffne({ was: "x" });
    const bereitFenster = lektionFenster.oeffne({ was: "y" });
    expect(lektionFenster.fenster().map((f) => f.key)).toEqual([bereitFenster]);
    lektionFenster.melde({ was: "Lektion", art: "bereit" }, bereitFenster, { vid: "V1", fertig: 3, gesamt: 3 });
    const neu = lektionFenster.oeffne({ was: "z" });
    expect(lektionFenster.fenster().map((f) => f.key)).toEqual([bereitFenster, neu]);
    expect(lektionFenster.klein(bereitFenster)).toBe(true);
    expect(leer).not.toBe(bereitFenster);
    // Bringing the ready one back puts the other away (it never ran, so it goes).
    lektionFenster.setzeKlein(false, bereitFenster);
    expect(lektionFenster.fenster().map((f) => f.key)).toEqual([bereitFenster]);
    expect(lektionFenster.zustand()).toEqual({ was: "y" });
  });

  it("all runs come back after a restart, each once", async () => {
    const zweite = { ...bereit, id: "01JF00000000000000000VB002", was: "uebung" as const };
    befehle.tutor_vorbereitungen = () => [zweite, bereit];
    await act(async () => root.render(<StartFenster />));
    await act(async () => vorbereitungZurueck());
    await act(async () => vorbereitungZurueck());
    await warte();
    expect(lektionFenster.fenster()).toHaveLength(2);
    expect(lektionFenster.laeufe().map((l) => l.was).sort()).toEqual(["Lektion", "Übung"]);
  });

  it("VB1: unexpected unmount keeps a running preparation as interrupted and Retry restarts it", async () => {
    befehle.tutor_lektion_vorbereiten = () => new Promise(() => {});
    lektionFenster.oeffne({ dateien: ["D1"], was: "Linsen", seite: "start" });
    await act(async () => root.render(<StartFenster />));
    await warte();
    await act(async () => knopf("Los").click());
    await warte();
    expect(aufrufe("tutor_lektion_vorbereiten")).toHaveLength(1);

    // Unexpected unmount (e.g. crash/reload): must NOT call tutor_vorbereitung_weg.
    act(() => root.unmount());
    expect(aufrufe("tutor_vorbereitung_weg")).toEqual([]);
    expect(lektionFenster.lauf()).toEqual({ was: "Lektion", art: "fehler" });

    // Remounting restores the interrupted run with Retry („Neu versuchen“).
    root = createRoot(ziel);
    await act(async () => root.render(<StartFenster />));
    await warte();
    const key = lektionFenster.laeufe()[0].key;
    expect(lektionFenster.laeufe()[0].fehler).toContain("unterbrochen");
    await act(async () => {
      expect(lektionFenster.nochmal(key)).toBe(true);
    });
    await warte();
    expect(aufrufe("tutor_lektion_vorbereiten")).toHaveLength(2);
  });

  it("VB1: reload recovery restores a running preparation from sessionStorage as interrupted with Retry", async () => {
    befehle.tutor_lektion_vorbereiten = () => new Promise(() => {});
    lektionFenster.oeffne({ dateien: ["D1"], was: "Linsen", seite: "start" });
    await act(async () => root.render(<StartFenster />));
    await warte();
    await act(async () => knopf("Los").click());
    await warte();

    // Simulate a hard page reload: in-memory store is wiped, sessionStorage survives, core returns empty.
    const gespeichert = sessionStorage.getItem("lern.vorbereitung.laufend");
    expect(gespeichert).toContain("Linsen");
    act(() => root.unmount());
    lektionFenster.leere();
    sessionStorage.setItem("lern.vorbereitung.laufend", gespeichert!);
    befehle.tutor_vorbereitungen = () => [];

    root = createRoot(ziel);
    await act(async () => root.render(<StartFenster />));
    await act(async () => vorbereitungZurueck());
    await warte();

    expect(lektionFenster.laeufe()).toHaveLength(1);
    expect(lektionFenster.laeufe()[0].art).toBe("fehler");
    expect(lektionFenster.laeufe()[0].fehler).toContain("unterbrochen");
    const key = lektionFenster.laeufe()[0].key;
    await act(async () => {
      expect(lektionFenster.nochmal(key)).toBe(true);
    });
    await warte();
    expect(aufrufe("tutor_lektion_vorbereiten")).toHaveLength(2);
  });

  it("#1745: ignores free background questions (was: frage) and tolerates results without plan.schritte", async () => {
    const frage: Vorbereitung = {
      id: "01JF00000000000000000VB009",
      was: "frage",
      art: "bereit",
      zeilen: [{ schritt: "schreiben", text: "Antwort fertig", stand: "fertig" }],
      wunsch: { frage: "Erklär mir die Theorie" },
      ergebnis: { text: "Fertige Antwort", karten: [], vorhaben: [], warnungen: [], abgelehnt: false },
      fehler: null,
    };
    befehle.tutor_vorbereitungen = () => [frage, bereit];
    await act(async () => root.render(<StartFenster />));
    await act(async () => vorbereitungZurueck());
    await warte();
    expect(lektionFenster.fenster()).toHaveLength(1);
    expect(lektionFenster.fenster()[0].wo.wieder?.id).toBe(bereit.id);

    // Defensive check in LektionFenster itself: malformed result without plan.schritte must not throw.
    await act(async () =>
      root.render(<LektionFenster wo={{ wieder: { ...frage, was: "lektion" } }} schluessel="defensiv" />),
    );
    await warte();
    expect(document.body.textContent).toContain("Lektion erstellen");
  });

  it("FB3087: Lektion und Übung zeigen dieselbe Live-Aktivitätsliste inkl. Assembler-Infos auch mit Kern-Schritten", async () => {
    for (const art of ["lektion", "uebung"] as const) {
      let kanal!: { onmessage?: (m: unknown) => void };
      let fertig!: (v: unknown) => void;
      const cmd = art === "lektion" ? "tutor_lektion_vorbereiten" : "tutor_uebung_vorbereiten";
      befehle[cmd] = (a) => {
        kanal = a.kanal as typeof kanal;
        return new Promise((ok) => (fertig = ok));
      };
      befehle.tutor_vorbereitung_stand = (a) => ({
        ...bereit,
        id: a.id,
        was: art,
        art: "laeuft",
        ergebnis: null,
        zeilen: [
          { schritt: "lesen", text: "Gelesen: Skript.pdf", stand: "fertig" },
          { schritt: "planen", text: art === "lektion" ? "Gliederung planen" : "Aufgaben planen", stand: "laeuft" },
        ],
      });
      lektionFenster.oeffne({ dateien: ["D1"], datei: "D1", was: "Gauß", seite: "start", uebung: art === "uebung" });
      await act(async () => root.render(<StartFenster />));
      await warte();
      await act(async () => knopf("Los").click());
      await warte(2000);
      await act(async () => {
        kanal.onmessage?.({ text: "", aktion: "Assembler · Kern & Vorlagen: 12 Bausteine, 21 Vorlagen" });
        kanal.onmessage?.({ text: "", aktion: "Assembler · Cortex-Wissen prüfen: Elektrostatik" });
        kanal.onmessage?.({ text: "", aktion: art === "lektion" ? "Gliederung planen" : "Aufgaben planen" });
      });

      const protokoll = document.querySelector(".lektion-live-protokoll");
      expect(protokoll, `${art}: Live-Protokoll fehlt`).not.toBeNull();
      const tags = [...protokoll!.querySelectorAll(".lektion-live-tag")].map((t) => t.textContent?.trim());
      expect(tags, `${art}: Assembler-Marken fehlen`).toEqual(["Assembler", "Assembler"]);
      const eintraege = [...protokoll!.querySelectorAll(".lektion-live-zeile")].map((z) => [
        z.querySelector(".lektion-live-text")?.textContent?.trim(),
        z.hasAttribute("data-fertig"),
      ]);
      expect(eintraege).toEqual([
        ["Assembler Kern & Vorlagen: 12 Bausteine, 21 Vorlagen", true],
        ["Assembler Cortex-Wissen geprüft: Elektrostatik", true],
        [art === "lektion" ? "Gliederung planen …" : "Aufgaben planen …", false],
      ]);

      await act(async () => fertig(ERGEBNIS));
      await warte(100);
      const fertigEintraege = [...document.querySelectorAll(".lektion-live-zeile")].map((z) =>
        z.hasAttribute("data-fertig"),
      );
      expect(fertigEintraege).toEqual([true, true, true]);
      act(() => lektionFenster.schliesse());
      await warte();
    }
  });

  it("AT0886-LEKTION-LIVE (#3093): abgeschlossene Gliederung bleibt in Live-Aktivität, macht gerade und Gesamt nicht bei Gliederung planen / 42 % stehen", async () => {
    let kanal!: { onmessage?: (m: unknown) => void };
    let fertig!: (v: unknown) => void;
    let standZeilen = [
      { schritt: "lesen", text: "Gelesen: Skript.pdf", stand: "fertig" },
      { schritt: "planen", text: "Gliederung planen", stand: "laeuft" },
      { schritt: "schreiben", text: "Schritte schreiben", stand: "offen" },
    ];
    befehle.tutor_lektion_vorbereiten = (a) => {
      kanal = a.kanal as typeof kanal;
      return new Promise((ok) => (fertig = ok));
    };
    befehle.tutor_vorbereitung_stand = (a) => ({
      ...bereit,
      id: a.id,
      was: "lektion",
      art: "laeuft",
      ergebnis: null,
      zeilen: standZeilen,
    });

    lektionFenster.oeffne({ dateien: ["D1"], was: "Gauß", seite: "start" });
    await act(async () => root.render(<StartFenster />));
    await warte();
    await act(async () => knopf("Los").click());
    await warte(1600);

    // Core sends gelesen, streamed 4-step plan, and "Gliederung planen"; no further "aktion" follows from the model.
    await act(async () => {
      kanal.onmessage?.({ text: "", gelesen: "Skript.pdf" });
      kanal.onmessage?.({ text: "1. Feldlinien\n2. Fluss\n3. Hülle\n4. Anwendung\n" });
      kanal.onmessage?.({ text: "", aktion: "Gliederung planen" });
    });
    await warte(100);
    expect(document.querySelector(".lektion-live-protokoll")?.textContent).toContain("Gliederung planen …");
    expect(document.body.textContent).toContain("Die Zahl wächst, bis die Gliederung fertig ist.");

    // Backend log advances to planning done and writing running with 4 steps finished.
    standZeilen = [
      { schritt: "lesen", text: "Gelesen: Skript.pdf", stand: "fertig" },
      { schritt: "planen", text: "Gliederung geplant", stand: "fertig" },
      { schritt: "schreiben", text: "Schritte schreiben: 4 fertig", stand: "laeuft" },
    ];
    await warte(1600);

    expect(document.body.textContent).not.toContain("Die Zahl wächst, bis die Gliederung fertig ist.");

    const liveEintraege = [...document.querySelectorAll(".lektion-live-zeile")].map((z) => [
      z.querySelector(".lektion-live-text")?.textContent?.trim(),
      z.hasAttribute("data-fertig"),
    ]);
    expect(liveEintraege).toEqual([
      ["Gliederung geplant", true],
      ["Schritte schreiben: 4 fertig …", false],
    ]);

    const statusText = [...document.querySelectorAll(".lektion-live")]
      .map((el) => el.textContent ?? "")
      .join(" ");
    expect(statusText).toContain("macht gerade: Schritte schreiben: 4 fertig");
    expect(statusText).not.toContain("macht gerade: Gliederung planen");

    // 4 Kachel events (e.g. revised tiles) must only mark writing started (schreibt = 1), never "4 von 4".
    // Mixing API ("Kachel 1 bauen") with the unnumbered log event ("Kachel bauen") must not duplicate the entry.
    await act(async () => {
      kanal.onmessage?.({ text: "", aktion: "Kachel 1 bauen" });
      kanal.onmessage?.({ text: "", aktion: "Kachel bauen" });
      kanal.onmessage?.({ text: "", aktion: "Kachel 2 bauen" });
      kanal.onmessage?.({ text: "", aktion: "Kachel 3 bauen" });
      kanal.onmessage?.({ text: "", aktion: "Kachel 4 bauen" });
      kanal.onmessage?.({ text: "", aktion: "Kachel bauen" });
    });
    await warte(100);
    expect(document.body.textContent).toContain("Schritte schreiben: 1 von 4");
    expect(document.body.textContent).not.toContain("Schritte schreiben: 4 von 4");
    const kachelZeilen = [...document.querySelectorAll(".lektion-live-zeile")].map((z) =>
      z.querySelector(".lektion-live-text")?.textContent?.trim(),
    );
    expect(kachelZeilen.filter((z) => z?.includes("Kachel bauen") || z?.includes("Kachel gebaut"))).toEqual([]);
    expect(kachelZeilen.at(-1)).toBe("Kachel 4 bauen …");
    const prozentText = document.querySelector(".lektion-prozent")?.textContent ?? "0 %";
    expect(Number.parseInt(prozentText, 10)).toBe(30);

    // Explicit step event advances the counter beyond 1.
    await act(async () => {
      kanal.onmessage?.({ text: "", aktion: "Schritt 2 schreiben" });
    });
    await warte(100);
    expect(document.body.textContent).toContain("Schritte schreiben: 2 von 4");
    expect(Number.parseInt(document.querySelector(".lektion-prozent")?.textContent ?? "0 %", 10)).toBe(42);

    await act(async () => fertig(ERGEBNIS));
    await warte(100);
    act(() => lektionFenster.schliesse());
    await warte();
  });

  it("FB3103-LIVE-AKTIVITAET-TOKENS (#3103): zeigt Code-vs.-KI-Badges, Token-Summen und kopiert strukturiertes Protokoll", async () => {
    zwischenablage.mockReset();
    zwischenablage.mockResolvedValue(undefined);
    let kanal!: { onmessage?: (m: unknown) => void };
    let fertig!: (v: unknown) => void;
    befehle.tutor_lektion_vorbereiten = (a) => {
      kanal = a.kanal as typeof kanal;
      return new Promise((ok) => (fertig = ok));
    };
    befehle.tutor_vorbereitung_stand = (a) => ({
      ...bereit,
      id: a.id,
      was: "lektion",
      art: "laeuft",
      ergebnis: null,
      zeilen: [
        { schritt: "lesen", text: "Gelesen: Skript.pdf", stand: "fertig" },
        { schritt: "planen", text: "Gliederung planen", stand: "laeuft" },
      ],
    });

    lektionFenster.oeffne({ dateien: ["D1"], was: "Gauß", seite: "start" });
    await act(async () => root.render(<StartFenster />));
    await warte();
    await act(async () => knopf("Los").click());
    await warte(1600);

    await act(async () => {
      kanal.onmessage?.({ text: "", aktion: "Quelle lesen" });
      kanal.onmessage?.({ text: "", aktion: "Assembler · Kern & Vorlagen: 12 Bausteine, 21 Vorlagen" });
      kanal.onmessage?.({ text: "", aktion: "Gliederung planen" });
    });
    await warte(50);

    // Before tokens arrive: honest running label instead of misleading "0 Tokens".
    const bilanzVorher = document.querySelector(".lektion-live-bilanz")?.textContent ?? "";
    expect(bilanzVorher).toContain("Code: 2 (0 Tokens)");
    expect(bilanzVorher).toContain("KI: 1 · läuft …");
    expect(bilanzVorher).not.toContain("KI: 1 · 0 Tokens");

    // Token usage arrives for the AI step and persists after preparation finishes.
    await act(async () => {
      kanal.onmessage?.({ text: "", verbrauch: { tokens_ein: 1200, tokens_aus: 300 } });
    });
    await act(async () => fertig(ERGEBNIS));
    await warte(100);

    const bilanzNachher = document.querySelector(".lektion-live-bilanz")?.textContent ?? "";
    expect(bilanzNachher).toContain("Code: 2 (0 Tokens)");
    expect(bilanzNachher).toContain("KI: 1 · 1.500 Tokens (1.200 In / 300 Out)");

    const quellen = [...document.querySelectorAll(".lektion-live-zeile")].map((z) => [
      z.getAttribute("data-quelle"),
      z.querySelector(".lektion-live-quelle")?.textContent?.trim(),
    ]);
    expect(quellen).toEqual([
      ["code", "Code · 0 Tokens"],
      ["code", "Code · 0 Tokens"],
      ["ki", "KI · 1.500 Tokens (1.200 In / 300 Out)"],
    ]);

    // Copy button copies structured log and shows confirmation.
    const kopierKnopf = document.querySelector<HTMLButtonElement>("button.lektion-live-kopieren");
    expect(kopierKnopf).not.toBeNull();
    expect(kopierKnopf?.textContent).toBe("Kopieren");
    await act(async () => kopierKnopf!.click());
    expect(zwischenablage).toHaveBeenCalledTimes(1);
    const kopiertText = zwischenablage.mock.calls[0]?.[0] ?? "";
    expect(kopiertText).toContain("Code: 2 (0 Tokens)");
    expect(kopiertText).toContain("Gesamt: 1.500 Tokens (1.200 In / 300 Out)");
    expect(kopiertText).toContain("[Code · 0 Tokens] Quelle gelesen");
    expect(kopiertText).toContain("[KI · 1.500 Tokens (1.200 In / 300 Out)] Gliederung geplant");
    expect(kopierKnopf?.textContent).toBe("Kopiert");

    // Error handling when clipboard write fails.
    zwischenablage.mockRejectedValueOnce(new Error("Clipboard gesperrt"));
    const originalClipboard = navigator.clipboard;
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    try {
      await act(async () => kopierKnopf!.click());
      expect(kopierKnopf?.textContent).toBe("Kopieren fehlgeschlagen");
    } finally {
      Object.defineProperty(navigator, "clipboard", { value: originalClipboard, configurable: true });
    }

    act(() => lektionFenster.schliesse());
    await warte();
  });

  it("FB3446: behält im selben Tick gemeldete Tokens bei Fertigstellung und zeigt ohne Angabe keine 0 Tokens", async () => {
    let kanal!: { onmessage?: (m: unknown) => void };
    let fertig!: (v: unknown) => void;
    befehle.tutor_lektion_vorbereiten = (a) => {
      kanal = a.kanal as typeof kanal;
      return new Promise((ok) => (fertig = ok));
    };
    befehle.tutor_vorbereitung_stand = (a) => ({
      ...bereit,
      id: a.id,
      was: "lektion",
      art: "laeuft",
      ergebnis: null,
      zeilen: [
        { schritt: "lesen", text: "Gelesen: Skript.pdf", stand: "fertig" },
        { schritt: "planen", text: "Gliederung planen", stand: "laeuft" },
      ],
    });

    lektionFenster.oeffne({ dateien: ["D1"], was: "Gauß", seite: "start" });
    await act(async () => root.render(<StartFenster />));
    await warte();
    await act(async () => knopf("Los").click());
    await warte(1600);

    // Token event and completion arrive in the exact same React batch (Tauri IPC race).
    await act(async () => {
      kanal.onmessage?.({ text: "", aktion: "Quelle lesen" });
      kanal.onmessage?.({ text: "", aktion: "Gliederung planen" });
      kanal.onmessage?.({ text: "", verbrauch: { tokens_ein: 900, tokens_aus: 200 } });
      fertig(ERGEBNIS);
    });
    await warte(100);

    const bilanz = document.querySelector(".lektion-live-bilanz")?.textContent ?? "";
    expect(bilanz).toContain("Code: 1 (0 Tokens)");
    expect(bilanz).toContain("KI: 1 · 1.100 Tokens (900 In / 200 Out)");

    // Second run: finishes without any token event -> honest "keine Token-Angabe", never "0 Tokens".
    act(() => lektionFenster.schliesse());
    await warte();
    lektionFenster.oeffne({ dateien: ["D1"], was: "Gauß 2", seite: "start" });
    await warte();
    await act(async () => knopf("Los").click());
    await warte(1600);

    await act(async () => {
      kanal.onmessage?.({ text: "", aktion: "Quelle lesen" });
      kanal.onmessage?.({ text: "", aktion: "Gliederung planen" });
      fertig(ERGEBNIS);
    });
    await warte(100);

    const bilanzOhne = document.querySelector(".lektion-live-bilanz")?.textContent ?? "";
    expect(bilanzOhne).toContain("Code: 1 (0 Tokens)");
    expect(bilanzOhne).toContain("KI: 1 · keine Token-Angabe");
    expect(bilanzOhne).not.toContain("KI: 1 · 0 Tokens");

    act(() => lektionFenster.schliesse());
    await warte();
  });
});
