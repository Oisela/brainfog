// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { lernpfadSchritt } from "../../lernen/lernpfad";
import type { LektionKurz, Stand, Stufe } from "../../lernen/typen";
import { formelTeile } from "../../markdown/render";
import { Formeltext } from "../../markdown/Formeltext";
import type { BlattGelesen, FreiApi, KlickKarte } from "./api";
import { BlattVorschauKarte } from "./BlattBereich";
import { FreiPanel, KarteZeile } from "./FreiPanel";
import { FreiSteuerung } from "./steuerung";
import { statusZeile } from "./HansLeiste";
import { hoereVorlagen } from "../anfrage";
import { lesezeit } from "../../brett/block";
import { chat } from "../../brett/chat";
import { halten } from "../../brett/halten";
import { tutorBrett } from "../../brett/seite";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null), Channel: class {} }));

/** The core is asked once before a question goes out (BG2): one tick. */
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

const STAND = { bereit: true, grund: null, budget: null, verlauf: [], laeuft: false };
const KONTEXT = { ansicht: "heute", fach: null, blatt: null };

function api(teil: Partial<FreiApi> = {}): FreiApi {
  return {
    stand: async () => STAND,
    frage: async () => ({ text: "Ja.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] }),
    hintergrundAnsage: async () => null,
    vorbereiten: async () => ({ text: "Ja.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] }),
    leeren: async () => {},
    oeffnen: async () => {},
    loeschen: async () => {},
    vorhabenAusfuehren: async () => {},
    vorhabenVerwerfen: async () => {},
    blattLesen: async () => {
      throw new Error("nicht erwartet");
    },
    blattEintragen: async () => ({ blatt: "B", fach: "F" }),
    abbrechen: async () => {},
    ...teil,
  };
}

const VORSCHAU: BlattGelesen = {
  schluessel: "S",
  kosten_usd: 0.01,
  warnungen: [],
  vorschau: {
    fach: null,
    titel: "Blatt 3",
    abgabe: null,
    abgabe_ab: null,
    teile: [{ nr: "1a", titel: null, abgabe: null, abgabe_ab: null }],
    fehlt: ["fach"],
    bestehend: null,
    faecher: [{ id: "F", titel: "Optik" }],
    hinweise: [],
  },
};

describe("Formeln in Titeln", () => {
  it("trennt Text und Formel nach derselben Regel wie der Lesetext", () => {
    expect(formelTeile("Blatt $\\gamma$-Zerfall")).toEqual([
      { formel: false, wert: "Blatt " },
      { formel: true, wert: "\\gamma" },
      { formel: false, wert: "-Zerfall" },
    ]);
    expect(formelTeile("kostet $5 und $6")).toEqual([{ formel: false, wert: "kostet $5 und $6" }]);
    // Display math works everywhere; LaTeX \(...\) / \[...\] only when latexKlammern is set (0.7, Z4-A).
    expect(formelTeile("Gilt $$G=U+TS-pV$$ hier")).toEqual([
      { formel: false, wert: "Gilt " },
      { formel: true, wert: "G=U+TS-pV" },
      { formel: false, wert: " hier" },
    ]);
    expect(formelTeile("siehe \\[3\\]")).toEqual([{ formel: false, wert: "siehe \\[3\\]" }]);
    expect(formelTeile("siehe \\[3\\]", true)).toEqual([
      { formel: false, wert: "siehe " },
      { formel: true, wert: "3" },
    ]);
    expect(formelTeile("Mit \\(G=U+TS-pV\\) und \\[F=U-TS\\]", true)).toEqual([
      { formel: false, wert: "Mit " },
      { formel: true, wert: "G=U+TS-pV" },
      { formel: false, wert: " und " },
      { formel: true, wert: "F=U-TS" },
    ]);
  });

  it("zeigt keinen rohen Quelltext mehr", () => {
    const h = renderToStaticMarkup(<Formeltext text="Zerfall $\gamma$" />);
    expect(h).toContain("katex");
    expect(h).toContain("Zerfall ");
    expect(h).not.toContain("$");
  });

  it("lässt HTML im Titel Text bleiben", () => {
    expect(renderToStaticMarkup(<Formeltext text="<b>x</b>" />)).toContain("&lt;b&gt;");
  });
});

describe("Frei fragen", () => {
  it("trägt Karten und Vorschläge aus der Antwort ein, ohne etwas zu öffnen", async () => {
    const karte: KlickKarte = { ziel: { art: "karten" }, warum: null, stufe: null };
    const v = { id: "V", titel: "Idee", art: "eingang", vorschau: "x" };
    const s = new FreiSteuerung(
      api({
        frage: async (_f, _k, stueck) => {
          stueck("Ja");
          return { text: "Ja", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [karte], vorhaben: [v] };
        },
      }),
    );
    await s.lade();
    expect(await s.frage("Was jetzt?", KONTEXT)).toBe(true);
    expect(s.zustand().karten).toEqual([karte]);
    expect(s.zustand().vorhaben).toEqual([v]);
    expect(s.zustand().frage).toBeNull();
  });

  it("nimmt eine Frage mitten in der Runde an, hält an und spielt nach der Antwort weiter (K3)", async () => {
    const ANTWORT = { text: "Weil r wächst.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] };
    let brichAb = (_: unknown) => {};
    const fragen: string[] = [];
    const s = new FreiSteuerung(
      api({
        frage: (f, _k, stueck) => {
          fragen.push(f);
          // The shell ends the first round when the second arrives.
          if (fragen.length === 1) {
            return new Promise((_, nein) => {
              brichAb = nein;
              stueck("Zuerst ");
            });
          }
          brichAb("Abgebrochen.");
          stueck("Weil");
          return new Promise((ja) => setTimeout(() => ja(ANTWORT)));
        },
      }),
    );
    await s.lade();
    chat.setze({ spielt: null, angehalten: false });
    try {
      const erste = s.frage("Zeig mir Gauß", KONTEXT);
      await tick();
      expect(s.zustand().live).toBe("Zuerst ");
      chat.setze({ spielt: { brett: "B1", block: "BL1", kachel: "K1" } });
      const zweite = s.frage("Wieso 4π?", KONTEXT);
      await tick();
      expect(chat.zustand().angehalten).toBe(true);
      expect(s.zustand().frage).toBe("Wieso 4π?");
      // The one cut off is not a failure: no line, and its text does not come back into the field.
      expect(await erste).toBe(true);
      expect(s.zustand().zeile).toBeNull();
      expect(s.zustand().live).toBe("Weil");
      expect(chat.zustand().angehalten).toBe(true);
      vi.useFakeTimers();
      // The answer comes with the shell's own timer.
      vi.advanceTimersByTime(0);
      expect(await zweite).toBe(true);
      expect(fragen).toEqual(["Zeig mir Gauß", "Wieso 4π?"]);
      expect(s.zustand().frage).toBeNull();
      // The answer stands its reading time first (N4), then the board plays on.
      vi.advanceTimersByTime(lesezeit(ANTWORT.text, 1) - 1);
      expect(chat.zustand().angehalten).toBe(true);
      vi.advanceTimersByTime(1);
      expect(chat.zustand().angehalten).toBe(false);
      vi.useRealTimers();
      // The shell logs a round it cuts off; the window does not write a second line.
      expect(invoke).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      chat.setze({ spielt: null, angehalten: false });
    }
  });

  it("setzt angehalten bei schneller 2. Frage ohne laufendes Whiteboard nicht (#1700)", async () => {
    chat.setze({ spielt: null, angehalten: false });
    let brichAb = (_: unknown) => {};
    let loeseZweite = (_: { text: string; abgelehnt: boolean; kosten_usd: number; warnungen: string[]; karten: []; vorhaben: [] }) => {};
    const s = new FreiSteuerung(
      api({
        frage: (f) => {
          if (f === "Frage 1") return new Promise((_, nein) => { brichAb = nein; });
          brichAb("Abgebrochen.");
          return new Promise((ja) => { loeseZweite = ja; });
        },
      }),
    );
    await s.lade();
    const erste = s.frage("Frage 1", KONTEXT);
    await tick();
    const zweite = s.frage("Frage 2", KONTEXT);
    await tick();
    expect(s.zustand().frage).toBe("Frage 2");
    expect(chat.zustand().angehalten).toBe(false);
    expect(await erste).toBe(true);

    loeseZweite({ text: "Antwort 2.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] });
    expect(await zweite).toBe(true);
    expect(chat.zustand().angehalten).toBe(false);
  });

  it("setzt das Schild nach Übungsende, Abbruch, Fehler und hängender Antwort zurück (SH1)", async () => {
    const ende = { text: "Das war die Übung.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] };
    const ruhig = (s: FreiSteuerung) => {
      expect(s.laeuft()).toBe(false);
      expect(s.zustand().frage).toBeNull();
      expect(s.zustand().live).toBeNull();
      expect(statusZeile(s.zustand())).not.toMatch(/schreibt|denkt/);
    };
    // The last turn of an exercise: text streamed, then the end.
    let s = new FreiSteuerung(api({ frage: async (_f, _k, stueck) => (stueck("Das war "), ende) }));
    await s.lade();
    expect(await s.frage("Weiter", KONTEXT)).toBe(true);
    ruhig(s);
    // A failure with text already streamed.
    s = new FreiSteuerung(api({ frage: async (_f, _k, stueck) => (stueck("Halb"), Promise.reject(new Error("Netz weg"))) }));
    await s.lade();
    expect(await s.frage("Weiter", KONTEXT)).toBe(false);
    ruhig(s);
    // Cut off by the learner: the shell ends the call with its calm line.
    let breche = (_e: Error) => {};
    s = new FreiSteuerung(api({ frage: (_f, _k, stueck) => new Promise((_ja, nein) => (stueck("Ein"), (breche = nein))), abbrechen: async () => breche(new Error("Abgebrochen.")) }));
    await s.lade();
    const lauf = s.frage("Weiter", KONTEXT);
    await tick();
    expect(s.zustand().live).toBe("Ein");
    s.abbrechen();
    expect(await lauf).toBe(false);
    ruhig(s);
    // An answer whose handling throws after the call: the turn still ends.
    s = new FreiSteuerung(api({ frage: async () => ({ ...ende, vorhaben: undefined as never }) }));
    await s.lade();
    await s.frage("Weiter", KONTEXT);
    ruhig(s);
  });

  it("hält einen Block an, der noch spielt, auch wenn keine Runde mehr läuft, und schreibt es ins Log (Testbefund 4)", async () => {
    // Abo: the round is over, its block still plays on the whiteboard.
    chat.setze({ spielt: { brett: "B1", block: "BL1", kachel: "R1" } });
    let antworte = () => {};
    const s = new FreiSteuerung(
      api({
        frage: () => new Promise((ja) => (antworte = () => ja({ text: "Eine Konstante.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] }))),
      }),
    );
    await s.lade();
    const frage = s.frage("Was ist epsilon null?", KONTEXT);
    await tick();
    expect(chat.zustand().angehalten).toBe(true);
    expect(invoke).toHaveBeenCalledWith("wb_protokoll", { ereignis: { art: "wb_unterbrochen", brett: "B1", block: "BL1", kachel: "R1" } });
    vi.useFakeTimers();
    antworte();
    expect(await frage).toBe(true);
    // Answered: what stood still plays on by itself, once the answer could be read (N4).
    vi.advanceTimersByTime(lesezeit("Eine Konstante.", 1) - 1);
    expect(chat.zustand().angehalten).toBe(true);
    vi.advanceTimersByTime(1);
    expect(chat.zustand().angehalten).toBe(false);
    vi.useRealTimers();
    chat.setze({ spielt: null });
  });

  it("gibt angehalten nach zwei aufeinanderfolgenden Zwischenfragen frei und lässt überholten Lauf nicht die neue leseUhr löschen", async () => {
    chat.setze({ spielt: { brett: "B1", block: "BL1", kachel: "R1" }, angehalten: false });
    let beendeErste!: () => void;
    const s = new FreiSteuerung(
      api({
        frage: (f) => {
          if (f === "Frage 1") {
            return new Promise((ja) => {
              beendeErste = () => ja({ text: "Antwort 1.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] });
            });
          }
          return Promise.resolve({ text: "Antwort 2.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] });
        },
      }),
    );
    await s.lade();
    try {
      const erste = s.frage("Frage 1", KONTEXT);
      await tick();
      expect(chat.zustand().angehalten).toBe(true);

      // Second question starts while first is still running and finishes first, arming leseUhr.
      vi.useFakeTimers();
      const zweite = s.frage("Frage 2", KONTEXT);
      await vi.advanceTimersByTimeAsync(0);
      expect(await zweite).toBe(true);
      expect(chat.zustand().angehalten).toBe(true);

      // Superseded first question settles AFTER second question armed leseUhr: must not clear second's timer.
      beendeErste();
      expect(await erste).toBe(true);
      expect(chat.zustand().angehalten).toBe(true);

      // Second question's reading timer still fires and resumes playback.
      vi.advanceTimersByTime(lesezeit("Antwort 2.", 1));
      expect(chat.zustand().angehalten).toBe(false);
    } finally {
      vi.useRealTimers();
      chat.setze({ spielt: null, angehalten: false });
    }
  });

  it("hebt eine manuelle Pause (gestoppt) nach Ablauf der lesezeit nicht auf", async () => {
    chat.setze({ spielt: { brett: "B1", block: "BL1", kachel: "R1" }, angehalten: false });
    const s = new FreiSteuerung(
      api({
        frage: async () => ({ text: "Kurze Antwort.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] }),
      }),
    );
    await s.lade();
    try {
      vi.useFakeTimers();
      const p = s.frage("Zwischenfrage", KONTEXT);
      await vi.advanceTimersByTimeAsync(0);
      expect(await p).toBe(true);
      // User manually stops during reading pause.
      s.gestoppt = s.runde();
      vi.advanceTimersByTime(lesezeit("Kurze Antwort.", 1) + 10);
      expect(chat.zustand().angehalten).toBe(true);
    } finally {
      vi.useRealTimers();
      chat.setze({ spielt: null, angehalten: false });
    }
  });

  it("schreibt erst beim Klick, und nur per ID", async () => {
    const ausfuehren = vi.fn(async () => {});
    const s = new FreiSteuerung(
      api({
        vorhabenAusfuehren: ausfuehren,
        frage: async () => ({
          text: "x",
          abgelehnt: false,
          kosten_usd: 0,
          warnungen: [],
          karten: [],
          vorhaben: [{ id: "V", titel: "T", art: "eingang", vorschau: "" }],
        }),
      }),
    );
    await s.lade();
    await s.frage("x", KONTEXT);
    expect(ausfuehren).not.toHaveBeenCalled();
    await s.vorhabenAusfuehren("V");
    expect(ausfuehren).toHaveBeenCalledWith("V");
    expect(s.zustand().vorhaben).toEqual([]);
  });

  it("ohne Schlüssel bleibt der Text im Feld und nichts wird gesendet", async () => {
    const frage = vi.fn(api().frage);
    const s = new FreiSteuerung(api({ frage, stand: async () => ({ ...STAND, bereit: false, grund: "Ohne Schlüssel" }) }));
    await s.lade();
    expect(await s.frage("x", KONTEXT)).toBe(false);
    expect(frage).not.toHaveBeenCalled();
  });

  it("ein Fehler landet als eine Zeile, die App läuft weiter", async () => {
    const s = new FreiSteuerung(
      api({
        frage: async () => {
          throw "Keine Verbindung.";
        },
      }),
    );
    await s.lade();
    expect(await s.frage("x", KONTEXT)).toBe(false);
    expect(s.zustand().zeile).toBe("Keine Verbindung.");
    expect(s.zustand().hinweis).toBe(false);
  });

  it("eine Warnung der Runde ist nur ein Hinweis", async () => {
    const s = new FreiSteuerung(
      api({ frage: async () => ({ text: "Ja.", abgelehnt: false, kosten_usd: 0, warnungen: ["Gekürzt."], karten: [], vorhaben: [] }) }),
    );
    await s.lade();
    await s.frage("x", KONTEXT);
    expect(s.zustand()).toMatchObject({ zeile: "Gekürzt.", hinweis: true });
  });

  it("hält das gemeldete Modell der Antwort fest und leert es mit der nächsten Frage (MA1)", async () => {
    const meldung = { gemeldet: "claude-sonnet-5-5", gewaehlt: "claude-opus-5-5", aufwand: "medium", weicht_ab: true };
    let weiter: () => void = () => {};
    let n = 0;
    const s = new FreiSteuerung(
      api({
        frage: () =>
          ++n === 1
            ? Promise.resolve({ text: "Ja.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [], meldung })
            : new Promise((ja) => (weiter = () => ja({ text: "Nein.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] }))),
      }),
    );
    await s.lade();
    await s.frage("x", KONTEXT);
    expect(s.zustand().meldung).toEqual(meldung);
    const zweite = s.frage("y", KONTEXT);
    await tick();
    expect(s.zustand().meldung).toBeNull();
    weiter();
    await zweite;
    expect(s.zustand().meldung).toBeNull();
  });
});

describe("Frühere Chats", () => {
  const VERLAUF = [{ frage: "Was ist ein Gitter?", antwort: "Eine Anordnung." }];

  /** A chat with something on the screen, as the shell left it. */
  async function mitKarte(teil: Partial<FreiApi>) {
    const karte: KlickKarte = { ziel: { art: "karten" }, warum: null, stufe: null };
    const s = new FreiSteuerung(
      api({
        frage: async () => ({ text: "Ja", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [karte], vorhaben: [] }),
        ...teil,
      }),
    );
    await s.lade();
    await s.frage("x", KONTEXT);
    expect(s.zustand().karten).toHaveLength(1);
    return s;
  }

  it("öffnet einen Chat mit seinem Verlauf, ohne das Modell zu rufen", async () => {
    const frage = vi.fn(api().frage);
    const oeffnen = vi.fn(async () => {});
    const s = new FreiSteuerung(api({ frage, oeffnen, stand: async () => ({ ...STAND, verlauf: VERLAUF }) }));
    expect(await s.oeffnen("C1")).toBe(true);
    expect(oeffnen).toHaveBeenCalledWith("C1");
    expect(frage).not.toHaveBeenCalled();
    expect(s.zustand().stand?.verlauf).toEqual(VERLAUF);
  });

  it("Karten und Vorschläge bleiben beim alten Gespräch", async () => {
    const s = await mitKarte({});
    await s.oeffnen("C1");
    expect(s.zustand().karten).toEqual([]);
    expect(s.zustand().vorhaben).toEqual([]);
  });

  it("wechselt nicht, solange eine Antwort läuft", async () => {
    let fertig = (): void => {};
    const warten = new Promise<void>((r) => (fertig = r));
    const oeffnen = vi.fn(async () => {});
    const loeschen = vi.fn(async () => {});
    const leeren = vi.fn(async () => {});
    const s = new FreiSteuerung(
      api({
        oeffnen,
        loeschen,
        leeren,
        frage: async () => {
          await warten;
          return { text: "Ja", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] };
        },
      }),
    );
    await s.lade();
    const laufend = s.frage("x", KONTEXT);
    await tick();
    expect(await s.oeffnen("C1")).toBe(false);
    await s.loeschen("C1");
    await s.leeren();
    expect(oeffnen).not.toHaveBeenCalled();
    expect(loeschen).not.toHaveBeenCalled();
    expect(leeren).not.toHaveBeenCalled();
    fertig();
    await laufend;
  });

  it("ein gelöschter oder fehlender Chat wird eine ruhige Zeile", async () => {
    const s = new FreiSteuerung(
      api({
        oeffnen: async () => {
          throw "Diese Sitzung gibt es nicht.";
        },
      }),
    );
    await s.lade();
    expect(await s.oeffnen("C1")).toBe(false);
    expect(s.zustand().zeile).toBe("Diese Sitzung gibt es nicht.");
  });

  it("läuft das Sichern schief, bleibt der Chat offen und sagt es", async () => {
    const s = await mitKarte({
      leeren: async () => {
        throw "Der Chat ließ sich nicht sichern.";
      },
    });
    await s.leeren();
    expect(s.zustand().zeile).toBe("Der Chat ließ sich nicht sichern.");
    expect(s.zustand().karten).toHaveLength(1);
  });

  it("löschen schickt nur die ID", async () => {
    const loeschen = vi.fn(async () => {});
    const s = new FreiSteuerung(api({ loeschen }));
    await s.loeschen("C1");
    expect(loeschen).toHaveBeenCalledWith("C1");
    expect(s.zustand().zeile).toBeNull();
  });
});

describe("Abbrechen", () => {
  it("beendet nur eine laufende Frage, und die Frage endet mit ihrer Zeile", async () => {
    const abbrechen = vi.fn(async () => {});
    let fertig: (e: unknown) => void = () => {};
    const s = new FreiSteuerung(
      api({
        abbrechen,
        frage: () => new Promise((_, nein) => (fertig = nein)),
      }),
    );
    await s.lade();
    s.abbrechen();
    expect(abbrechen).not.toHaveBeenCalled();
    const laufend = s.frage("Was ist dran?", KONTEXT);
    await tick();
    s.abbrechen();
    expect(abbrechen).toHaveBeenCalledOnce();
    fertig("Abgebrochen.");
    expect(await laufend).toBe(false);
    expect(s.zustand().zeile).toBe("Abgebrochen.");
  });

  it("bricht auch eine freie Hintergrund-Vorbereitung sauber ab (#1747)", async () => {
    const abbrechen = vi.fn(async () => {});
    let abbrecheVorbereitung: (e: unknown) => void = () => {};
    const s = new FreiSteuerung(
      api({
        hintergrundAnsage: async () => "Das dauert einen Moment.",
        vorbereiten: () => new Promise((_, nein) => (abbrecheVorbereitung = nein)),
        abbrechen,
      }),
    );
    try {
      await s.lade();
      const lauf = s.frage("Erkläre den Satz von Gauß ausführlich", KONTEXT);
      await tick();

      const id = s.zustand().hintergrund;
      expect(typeof id).toBe("string");
      expect(s.laeuft()).toBe(false);
      expect(halten.zustand()).toMatchObject({ id, brett: "", art: "laeuft" });

      s.abbrechen();
      expect(abbrechen).toHaveBeenCalledWith(id);
      // Immediately clears the background state without waiting for the backend call to settle.
      expect(s.zustand().hintergrund).toBeNull();
      expect(s.zustand().zeile).toBe("Abgebrochen.");
      expect(halten.zustand()).toBeNull();

      abbrecheVorbereitung("Abgebrochen.");
      expect(await lauf).toBe(false);
      expect(s.zustand().hintergrund).toBeNull();
      expect(s.zustand().zeile).toBe("Abgebrochen.");
      expect(halten.zustand()).toBeNull();
    } finally {
      halten.leere();
    }
  });

  it("beendet Denken und Streaming sofort sichtbar und ignoriert verspätete Chunks und Antworten", async () => {
    const abbrechen = vi.fn(async () => {});
    let stueckFn: (t: string) => void = () => {};
    let antworte: (a: {
      text: string;
      abgelehnt: boolean;
      kosten_usd: number;
      warnungen: string[];
      karten: [];
      vorhaben: { id: string; art: string; titel: string; vorschau: string }[];
    }) => void = () => {};
    const s = new FreiSteuerung(
      api({
        abbrechen,
        frage: (_f, _k, stueck) => {
          stueckFn = stueck;
          return new Promise((ja) => {
            antworte = ja;
          });
        },
      }),
    );
    await s.lade();
    const lauf = s.frage("Was ist ein Dipol?", KONTEXT);
    await tick();
    stueckFn("Ein Dipol");
    expect(s.laeuft()).toBe(true);
    expect(s.zustand().live).toBe("Ein Dipol");

    // Clicking stop must leave thinking/streaming state synchronously, before the backend returns.
    s.abbrechen();
    expect(abbrechen).toHaveBeenCalledOnce();
    expect(s.laeuft()).toBe(false);
    expect(s.zustand().frage).toBeNull();
    expect(s.zustand().live).toBeNull();
    expect(s.zustand().zeile).toBe("Abgebrochen.");

    // A second click while already stopped is a no-op.
    s.abbrechen();
    expect(abbrechen).toHaveBeenCalledOnce();

    // Late chunks and a late resolved answer from the aborted call must not leak into UI state.
    stueckFn(" noch mehr Text");
    expect(s.zustand().live).toBeNull();
    antworte({
      text: "Späte Antwort.",
      abgelehnt: false,
      kosten_usd: 0,
      warnungen: [],
      karten: [],
      vorhaben: [{ id: "V1", art: "notiz", titel: "T", vorschau: "D" }],
    });
    expect(await lauf).toBe(false);
    expect(s.zustand().stand?.verlauf).toEqual([]);
    expect(s.zustand().vorhaben).toEqual([]);
    expect(s.zustand().zeile).toBe("Abgebrochen.");
  });

  it("erlaubt direkt nach Abbruch eine neue Frage, während der alte Call noch nachläuft", async () => {
    const abbrechen = vi.fn(async () => {});
    const verlauf: { frage: string; antwort: string }[] = [];
    let altAblehnen: (e: unknown) => void = () => {};
    let aufruf = 0;
    const s = new FreiSteuerung(
      api({
        abbrechen,
        stand: async () => ({ ...STAND, verlauf: [...verlauf] }),
        frage: (f) => {
          aufruf++;
          if (aufruf === 1) {
            return new Promise((_, nein) => {
              altAblehnen = nein;
            });
          }
          verlauf.push({ frage: f, antwort: "Neue Antwort." });
          return Promise.resolve({
            text: "Neue Antwort.",
            abgelehnt: false,
            kosten_usd: 0,
            warnungen: [],
            karten: [],
            vorhaben: [],
          });
        },
      }),
    );
    await s.lade();
    const alt = s.frage("Alte Frage", KONTEXT);
    await tick();
    s.abbrechen();
    expect(s.laeuft()).toBe(false);

    const neu = s.frage("Neue Frage", KONTEXT);
    altAblehnen(new Error("Abgebrochen."));
    expect(await alt).toBe(false);
    expect(await neu).toBe(true);
    expect(s.zustand().stand?.verlauf).toEqual([{ frage: "Neue Frage", antwort: "Neue Antwort." }]);
    expect(s.zustand().zeile).toBeNull();
  });
});

describe("Blatt über den Tutor", () => {
  it("führt von der Datei über die Vorschau zum Eintrag", async () => {
    const eintragen = vi.fn(async () => ({ blatt: "B", fach: "F" }));
    const s = new FreiSteuerung(api({ blattLesen: async () => VORSCHAU, blattEintragen: eintragen }));
    await s.blattGeben("blatt.pdf", async () => ({ name: "blatt.pdf", text: "Blatt 3", fotos: [] }));
    expect(s.zustand().blatt?.art).toBe("vorschau");
    expect(eintragen).not.toHaveBeenCalled();
    await s.blattEintragen({ fach: "F", titel: "Blatt 3", abgabe: "", abgabe_ab: "" });
    expect(eintragen).toHaveBeenCalledWith("S", { fach: "F", titel: "Blatt 3", abgabe: "", abgabe_ab: "" });
    expect(s.zustand().blatt?.art).toBe("fertig");
  });

  it("fragt nur, was fehlt: ohne Fach bleibt der Knopf aus", () => {
    const h = renderToStaticMarkup(<BlattVorschauKarte gelesen={VORSCHAU} onEintragen={() => {}} onZu={() => {}} />);
    expect(h).toContain("Wählen");
    expect(h).toMatch(/<button class="primaer" disabled="">Eintragen/);
  });

  it("ein Blatt mit diesem Namen wird geändert statt doppelt angelegt", () => {
    const gelesen = { ...VORSCHAU, vorschau: { ...VORSCHAU.vorschau, fach: "F", bestehend: "B", fehlt: [] } };
    const h = renderToStaticMarkup(<BlattVorschauKarte gelesen={gelesen} onEintragen={() => {}} onZu={() => {}} />);
    expect(h).toContain("Blatt ändern");
  });
});

describe("Klick-Karten", () => {
  const l = (stufe: Stufe): LektionKurz => ({ id: "L", stufe }) as LektionKurz;
  const laufend = { lektion: "M", ansicht: { phase: "schritt" } } as unknown as Stand;

  it("startet auf der Stufe der Karte, ohne Rückfall auf C", () => {
    expect(lernpfadSchritt([l("H")], null, "H")).toEqual({ art: "starte", id: "L", stufe: "H" });
    expect(lernpfadSchritt([l("A")], null, "H")).toEqual({ art: "starte", id: "L", stufe: "A" });
    expect(lernpfadSchritt([l("C")], null, "A")).toEqual({ art: "starte", id: "L", stufe: "A" });
  });

  it("beendet nie still eine laufende Lektion", () => {
    expect(lernpfadSchritt([l("H")], laufend, "H")).toEqual({ art: "waehle", id: "L" });
  });

  it("ohne Stufe bleibt die Wahl", () => {
    expect(lernpfadSchritt([l("H")], null)).toEqual({ art: "waehle", id: "L" });
  });

  it("zeigt Stufe und Formel im Namen", () => {
    const karte: KlickKarte = {
      ziel: { art: "lektion", lektion: "L", titel: "$\\gamma$", thema: null, schritt: null, aufgabe: false },
      warum: "Steht auf Stufe H.",
      stufe: "H",
    };
    const h = renderToStaticMarkup(<KarteZeile karte={karte} />);
    expect(h).toContain("katex");
    expect(h).toContain("Lektion öffnen");
    expect(h).toContain(" H");
  });
});

describe("FreiPanel Wissensbasis & Start-Info", () => {
  it("zeigt Hilfetext und Vorschlag-Chips zur App, wenn der Verlauf leer ist", async () => {
    const s = new FreiSteuerung(api());
    await s.lade();
    const h = renderToStaticMarkup(<FreiPanel steuerung={s} />);
    expect(h).toContain("tutor-start-info");
    expect(h).toContain("Bedienung der App");
    expect(h).toContain("Welche Tastenkürzel gibt es?");
    expect(h).toContain("Wie funktioniert das Wiederholen?");
    expect(h).toContain("Wie reiche ich ein Übungsblatt ein?");
  });

  it("nennt unauffällig, worüber der Tutor läuft", async () => {
    const s = new FreiSteuerung(api({ stand: async () => ({ ...STAND, verbindung: "Claude-Abo · Opus 5.5", abbrechbar: true }) }));
    await s.lade();
    const h = renderToStaticMarkup(<FreiPanel steuerung={s} />);
    expect(h).toContain("Claude-Abo · Opus 5.5");
    const ohne = new FreiSteuerung(api());
    await ohne.lade();
    expect(renderToStaticMarkup(<FreiPanel steuerung={ohne} />)).not.toContain("frei-verbindung");
  });

  it("jede Antwort nennt ihr Modell aus dem Log, auch nach Neustart (MA2)", async () => {
    const m = (gemeldet: string | null, weicht_ab = false) => ({ gemeldet, gewaehlt: "claude-opus-5-5", aufwand: "medium", weicht_ab });
    const s = new FreiSteuerung(
      api({
        stand: async () => ({
          ...STAND,
          verlauf: [
            { frage: "Eins", antwort: "A1" },
            { frage: "Zwei", antwort: "A2" },
            { frage: "Drei", antwort: "A3" },
          ],
          // The first answer is from before the log had the field.
          meldungen: [null, m("claude-sonnet-5-5", true), m(null)],
        }),
      }),
    );
    await s.lade();
    const h = renderToStaticMarkup(<FreiPanel steuerung={s} />);
    expect(h.match(/data-testid="modell-zeile"/g)).toHaveLength(2);
    expect(h).toContain("Gewählt war claude-opus-5-5, geantwortet hat claude-sonnet-5-5");
    expect(h).toContain("Modell unbekannt");
  });

  it("Klick auf Vorschlag-Chip legt die Frage in Hans' Leiste, ohne sie zu senden", async () => {
    const s = new FreiSteuerung(api());
    await s.lade();
    const vorgelegt = vi.fn();
    const aus = hoereVorlagen(vorgelegt);
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(<FreiPanel steuerung={s} />);
    });
    const chip = container.querySelector(".tutor-vorschlag-chip") as HTMLButtonElement;
    expect(chip).not.toBeNull();
    expect(container.querySelector("input")).toBeNull();
    await act(async () => {
      chip.click();
    });
    expect(vorgelegt).toHaveBeenCalledWith("Welche Tastenkürzel gibt es?", undefined);
    aus();
    root.unmount();
    container.remove();
  });

  it("verdeckt interne Karten-Verbesserungs-Aufträge samt ULID-JSON in FreiPanel (#1726)", async () => {
    const auftrag =
      'Diese Karten hat er beim Lernen als schlecht markiert; Antworte nur mit einem JSON-Array: [{"karte": "<ID>"}]';
    const ulidJson = '[{"karte":"01ARZ3NDEKTSV4RRFFQ69G5FAV","felder":{"vorderseite":"Klarer"}}]';
    const nurVerdeckt = new FreiSteuerung(api({ stand: async () => ({ ...STAND, verlauf: [{ frage: auftrag, antwort: ulidJson }] }) }));
    await nurVerdeckt.lade();
    const leerHtml = renderToStaticMarkup(<FreiPanel steuerung={nurVerdeckt} />);
    expect(leerHtml).toContain("tutor-start-info");
    expect(leerHtml).not.toContain("01ARZ3NDEKTSV4RRFFQ69G5FAV");

    const m = (gemeldet: string | null) => ({ gemeldet, gewaehlt: "claude-opus-5-5", aufwand: "medium", weicht_ab: false });
    const gemischt = new FreiSteuerung(
      api({
        stand: async () => ({
          ...STAND,
          verlauf: [
            { frage: "Was ist ein Gitter?", antwort: "Periodisch." },
            { frage: auftrag, antwort: ulidJson },
          ],
          meldungen: [m("claude-sonnet-5-5"), m("claude-opus-5-5")],
        }),
      }),
    );
    await gemischt.lade();
    const gemischtHtml = renderToStaticMarkup(<FreiPanel steuerung={gemischt} />);
    expect(gemischtHtml).toContain("Periodisch.");
    expect(gemischtHtml).toContain("claude-sonnet-5-5");
    expect(gemischtHtml).not.toContain("01ARZ3NDEKTSV4RRFFQ69G5FAV");
    expect(gemischtHtml).not.toContain("schlecht markiert");
  });

  it("leert bei frisch() und neuer Antwort alle alten Satz-/Streaming-/Modell-Puffer restlos (#1907)", async () => {
    const halter: {
      liefere: ((r: Awaited<ReturnType<FreiApi["frage"]>>) => void) | null;
      stueck: ((t: string) => void) | null;
    } = { liefere: null, stueck: null };
    const s = new FreiSteuerung(
      api({
        frage: async (_f, _k, onStueck) => {
          halter.stueck = onStueck;
          return new Promise((res) => {
            halter.liefere = res;
          });
        },
      }),
    );
    await s.lade();

    // Alter Lektions-Satz klebt im gemeinsamen Chat-Stand und ein laufender Stream ist aktiv.
    chat.setze({ satz: "Letzter Satz der alten Lektion.", spielt: null });
    const laufend = s.frage("Alte Frage", KONTEXT);
    await tick();
    halter.stueck?.("Alter Stream-Rest");
    expect(s.zustand().live).toBe("Alter Stream-Rest");

    // Wechsel / Start einer neuen Übung ruft frisch() auf: Satz, Stream, Frage und Modell müssen weg sein.
    chat.setze({ satz: "Letzter Satz der alten Lektion." });
    await s.frisch();
    expect(chat.zustand().satz).toBeNull();
    expect(s.zustand().frage).toBeNull();
    expect(s.zustand().live).toBeNull();
    expect(s.zustand().meldung).toBeNull();

    // Verspätetes Streaming / Ergebnis der alten Runde darf den frischen Zustand nicht mehr überschreiben.
    halter.stueck?.("Verspäteter Rest");
    halter.liefere?.({ text: "Alte Antwort", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] });
    await laufend;
    expect(s.zustand().live).toBeNull();
    expect(s.zustand().stand?.verlauf).toEqual([]);

    // Neue Frage bei noch vorhandenem altem chat.satz (ohne laufenden Block) muss den alten Satz löschen.
    const verlauf: { frage: string; antwort: string }[] = [];
    const s2 = new FreiSteuerung(
      api({
        stand: async () => ({ ...STAND, verlauf: [...verlauf] }),
        frage: async (f) => {
          verlauf.push({ frage: f, antwort: "Neue Opus-Antwort" });
          return {
            text: "Neue Opus-Antwort",
            abgelehnt: false,
            kosten_usd: 0,
            warnungen: [],
            karten: [],
            vorhaben: [],
            meldung: { gemeldet: "claude-opus-5-5", gewaehlt: "claude-opus-5-5", aufwand: "hoch", weicht_ab: false },
          };
        },
      }),
    );
    await s2.lade();
    chat.setze({ satz: "Alter Lektions-Rest ganz unten", spielt: null });
    await s2.frage("Hilfe zur neuen Übung", KONTEXT);
    expect(chat.zustand().satz).toBeNull();
    expect(s2.zustand().stand?.verlauf.at(-1)?.antwort).toBe("Neue Opus-Antwort");
  });

  it("drops stale stand() responses and does not append background answer into a newly cleared chat", async () => {
    let loeseAlt!: (s: Awaited<ReturnType<FreiApi["stand"]>>) => void;
    let aufruf = 0;
    const s = new FreiSteuerung(
      api({
        stand: () => {
          aufruf++;
          if (aufruf === 1) return new Promise((r) => (loeseAlt = r));
          return Promise.resolve({ ...STAND, verlauf: [{ frage: "Neu", antwort: "Aktuell" }] });
        },
      }),
    );
    const alt = s.lade();
    const neu = s.lade();
    await neu;
    expect(s.zustand().stand?.verlauf).toEqual([{ frage: "Neu", antwort: "Aktuell" }]);
    loeseAlt({ ...STAND, verlauf: [{ frage: "Alt", antwort: "Veraltet" }] });
    await alt;
    expect(s.zustand().stand?.verlauf).toEqual([{ frage: "Neu", antwort: "Aktuell" }]);

    // Background preparation started in chat 1 must not append "Fertig: ..." into chat 2 after leeren().
    let loeseBg!: (a: Awaited<ReturnType<FreiApi["vorbereiten"]>>) => void;
    let geleert = false;
    const sBg = new FreiSteuerung(
      api({
        hintergrundAnsage: async () => "Ich bereite vor …",
        stand: async () => ({ ...STAND, verlauf: geleert ? [] : [{ frage: "Alt", antwort: "Ich bereite vor …" }] }),
        leeren: async () => {
          geleert = true;
        },
        vorbereiten: () => new Promise((r) => (loeseBg = r)),
      }),
    );
    await sBg.lade();
    const bgRun = sBg.frage("Große Aufgabe", KONTEXT);
    await Promise.resolve();
    await Promise.resolve();
    await sBg.leeren();
    expect(sBg.zustand().stand?.verlauf).toEqual([]);
    loeseBg({ text: "Fertige Lösung", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] });
    await bgRun;
    expect(sBg.zustand().stand?.verlauf).toEqual([]);
  });

  it("keeps existing chat history when switching connections and even if stand() fails afterward", async () => {
    let verbindung = "Claude-Abo · Opus 5.5";
    let sollFehlen = false;
    const verlauf = [
      { frage: "Was ist Energie?", antwort: "Die Fähigkeit, Arbeit zu verrichten." },
      { frage: "Einheit?", antwort: "Joule." },
    ];
    const s = new FreiSteuerung(
      api({
        stand: async () => {
          if (sollFehlen) throw new Error("Verbindung vorübergehend nicht erreichbar.");
          return { ...STAND, chat_id: "chat-1", verbindung, verlauf };
        },
      }),
    );

    await s.lade();
    expect(s.zustand().stand?.verbindung).toBe("Claude-Abo · Opus 5.5");
    expect(s.zustand().stand?.verlauf).toEqual(verlauf);

    // Switch connection and reload stand: history stays intact.
    verbindung = "OpenAI · GPT";
    await s.lade();
    expect(s.zustand().stand?.verbindung).toBe("OpenAI · GPT");
    expect(s.zustand().stand?.verlauf).toEqual(verlauf);

    // Transient stand failure after switching must not wipe visible chat history.
    sollFehlen = true;
    await s.lade();
    expect(s.zustand().stand?.bereit).toBe(false);
    expect(s.zustand().stand?.chat_id).toBe("chat-1");
    expect(s.zustand().stand?.verlauf).toEqual(verlauf);
  });

  it("clears the active chat via frisch() on deletion so a subsequent stand() failure does not revive it", async () => {
    let sollFehlen = false;
    const verlauf = [{ frage: "Hallo", antwort: "Hi" }];
    const loeschen = vi.fn(async () => {});
    const s = new FreiSteuerung(
      api({
        loeschen,
        stand: async () => {
          if (sollFehlen) throw new Error("Stand fehlgeschlagen.");
          return { ...STAND, chat_id: "chat-offen", verlauf };
        },
      }),
    );

    await s.lade();
    expect(s.zustand().stand?.chat_id).toBe("chat-offen");
    expect(s.zustand().stand?.verlauf).toEqual(verlauf);

    // Deleting a different chat keeps the active chat visible even if stand() fails afterward.
    sollFehlen = true;
    await s.loeschen("chat-anderer");
    expect(loeschen).toHaveBeenCalledWith("chat-anderer");
    expect(s.zustand().stand?.chat_id).toBe("chat-offen");
    expect(s.zustand().stand?.verlauf).toEqual(verlauf);

    // Deleting the active chat clears it immediately before lade(), so stand() failure cannot revive it.
    await s.loeschen("chat-offen");
    expect(loeschen).toHaveBeenCalledWith("chat-offen");
    expect(s.zustand().stand?.chat_id).toBeNull();
    expect(s.zustand().stand?.verlauf).toEqual([]);
  });

  it("recovers cleanly after „Der Tutor antwortet noch. Einen Moment.“ so the next prompt succeeds (#2401)", async () => {
    let aufruf = 0;
    const s = new FreiSteuerung(
      api({
        frage: async (f) => {
          aufruf++;
          if (aufruf === 1) throw "Der Tutor antwortet noch. Einen Moment.";
          return { text: `Antwort auf ${f}`, abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] };
        },
        stand: async () => ({
          ...STAND,
          verlauf: aufruf >= 2 ? [{ frage: "Zweite Frage", antwort: "Antwort auf Zweite Frage" }] : [],
        }),
      }),
    );
    await s.lade();

    expect(await s.frage("Erste Frage", KONTEXT)).toBe(false);
    expect(s.laeuft()).toBe(false);
    expect(s.zustand().frage).toBeNull();
    expect(s.zustand().live).toBeNull();
    expect(s.zustand().zeile).toBe("Der Tutor antwortet noch. Einen Moment.");

    expect(await s.frage("Zweite Frage", KONTEXT)).toBe(true);
    expect(s.laeuft()).toBe(false);
    expect(s.zustand().zeile).toBeNull();
    expect(s.zustand().stand?.verlauf).toEqual([{ frage: "Zweite Frage", antwort: "Antwort auf Zweite Frage" }]);
  });

  it("keeps an open chat.frage for the currently open board during frisch() and clears foreign ones (#3079)", async () => {
    const s = new FreiSteuerung(api());
    await s.lade();
    const frage = {
      brett: "B-OPEN",
      frage: "F1",
      form: "kontrollfrage",
      text: "Was gilt?",
      optionen: [{ text: "A" }, { text: "B" }],
    };

    try {
      // Active board matches chat.frage.brett -> preserved.
      tutorBrett.setze({ art: "brett", brett: "B-OPEN", titel: "Wellen" });
      chat.setze({ satz: "Alter Satz", frage, angehalten: true, halt: true });
      await s.frisch();
      expect(chat.zustand().frage).toEqual(frage);
      expect(chat.zustand().satz).toBeNull();
      expect(chat.zustand().angehalten).toBe(false);
      expect(chat.zustand().halt).toBe(false);

      // Different active board -> cleared.
      tutorBrett.setze({ art: "brett", brett: "B-OTHER", titel: "Optik" });
      chat.setze({ frage });
      await s.frisch();
      expect(chat.zustand().frage).toBeNull();

      // No active board -> cleared.
      tutorBrett.setze(null);
      chat.setze({ frage });
      await s.frisch();
      expect(chat.zustand().frage).toBeNull();
    } finally {
      tutorBrett.setze(null);
      chat.setze({ frage: null, satz: null, angehalten: false, halt: false });
    }
  });

  it("blocks cross-chat leaks from hintergrund() (success and error) and blattGeben()", async () => {
    // 1) hintergrund() resolves after chat switch: vorhaben, zeile, hinweis, stand, bgFertig and lade() must not leak.
    let loeseBg1!: (a: Awaited<ReturnType<FreiApi["vorbereiten"]>>) => void;
    const stand1 = vi.fn(async () => ({ ...STAND, verlauf: [] }));
    const s1 = new FreiSteuerung(
      api({
        hintergrundAnsage: async () => "Ich bereite vor …",
        stand: stand1,
        vorbereiten: () => new Promise((r) => (loeseBg1 = r)),
      }),
    );
    await s1.lade();
    const bg1 = s1.frage("Große Aufgabe", KONTEXT);
    await tick();
    await s1.leeren();
    const standNachLeeren = stand1.mock.calls.length;

    loeseBg1({
      text: "Alte Lösung",
      abgelehnt: false,
      kosten_usd: 0,
      warnungen: ["Alte Warnung"],
      karten: [{ ziel: { art: "karten" }, warum: null, stufe: null }],
      vorhaben: [{ id: "V-ALT", art: "eingang", titel: "Alt", vorschau: "" }],
    });
    await bg1;
    expect(s1.zustand().hintergrund).toBeNull();
    expect(s1.zustand().vorhaben).toEqual([]);
    expect(s1.zustand().zeile).toBeNull();
    expect(s1.zustand().karten).toEqual([]);
    expect(s1.zustand().stand?.verlauf).toEqual([]);
    expect(s1.zustand().bgFertig ?? 0).toBe(0);
    expect(stand1).toHaveBeenCalledTimes(standNachLeeren);

    // 2) hintergrund() rejects after chat switch: error zeile and lade() must not leak.
    let lehneBg2!: (e: unknown) => void;
    const stand2 = vi.fn(async () => ({ ...STAND, verlauf: [] }));
    const s2 = new FreiSteuerung(
      api({
        hintergrundAnsage: async () => "Ich bereite vor …",
        stand: stand2,
        vorbereiten: () => new Promise((_r, reject) => (lehneBg2 = reject)),
      }),
    );
    await s2.lade();
    const bg2 = s2.frage("Noch eine Aufgabe", KONTEXT);
    await tick();
    await s2.oeffnen("C-NEU");
    const standNachOeffnen = stand2.mock.calls.length;

    lehneBg2(new Error("Alter Hintergrund-Fehler"));
    await bg2;
    expect(s2.zustand().hintergrund).toBeNull();
    expect(s2.zustand().zeile).toBeNull();
    expect(stand2).toHaveBeenCalledTimes(standNachOeffnen);

    // 3) blattGeben() settles after chat switch: blatt, zeile and lade() must not leak.
    let loeseBlatt!: (g: BlattGelesen) => void;
    const stand3 = vi.fn(async () => ({ ...STAND, verlauf: [] }));
    const s3 = new FreiSteuerung(
      api({
        stand: stand3,
        blattLesen: () => new Promise((r) => (loeseBlatt = r)),
      }),
    );
    await s3.lade();
    const blattLauf = s3.blattGeben("blatt.pdf", async () => ({ name: "blatt.pdf", text: "Blatt", fotos: [] }));
    await tick();
    // User closes sheet preview and switches chat while blattLesen is still in flight.
    s3.blattZu();
    await s3.leeren();
    const standNachBlattWechsel = stand3.mock.calls.length;

    loeseBlatt({ ...VORSCHAU, warnungen: ["Alte Blatt-Warnung"] });
    await blattLauf;
    expect(s3.zustand().blatt).toBeNull();
    expect(s3.zustand().zeile).toBeNull();
    expect(stand3).toHaveBeenCalledTimes(standNachBlattWechsel);
  });

  it("increments monotonic zugId on every frage() and bgFertig on same-chat BG2 completion", async () => {
    let loeseBg!: (a: Awaited<ReturnType<FreiApi["vorbereiten"]>>) => void;
    let alsBg = false;
    const s = new FreiSteuerung(
      api({
        hintergrundAnsage: async () => (alsBg ? "Moment bitte." : null),
        vorbereiten: () => new Promise((r) => (loeseBg = r)),
      }),
    );
    await s.lade();

    await s.frage("Weiter.", KONTEXT);
    const id1 = s.zustand().zugId;
    await s.frage("Weiter.", KONTEXT);
    const id2 = s.zustand().zugId;
    expect(typeof id1).toBe("number");
    expect(id2).toBeGreaterThan(id1!);

    alsBg = true;
    const bg = s.frage("Erkläre ausführlich.", KONTEXT);
    await tick();
    expect(s.zustand().bgFertig ?? 0).toBe(0);
    loeseBg({ text: "Fertige Erklärung.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] });
    await bg;
    expect(s.zustand().bgFertig).toBe(1);
  });

  it("keeps live null on empty stream chunks without extra notifications and sets live on real text (VX-07)", async () => {
    let stueckFn!: (t: string) => void;
    let loese!: (a: Awaited<ReturnType<FreiApi["frage"]>>) => void;
    let empfangeneMeldungen: unknown;
    const s = new FreiSteuerung(
      api({
        frage: (_f, _k, stueck, _b, meldungen) => {
          stueckFn = stueck;
          empfangeneMeldungen = meldungen;
          return new Promise((r) => (loese = r));
        },
      }),
    );
    await s.lade();

    const meldungen = { aktion: vi.fn(), lebt: vi.fn() };
    const lauf = s.frage("Was ist ein Dipol?", KONTEXT, undefined, undefined, meldungen);
    await tick();

    expect(s.zustand().frage).toBe("Was ist ein Dipol?");
    expect(s.zustand().live).toBeNull();
    expect(empfangeneMeldungen).toBe(meldungen);

    const lauscher = vi.fn();
    const weg = s.abonniere(lauscher);
    stueckFn("");
    stueckFn("");
    expect(s.zustand().live).toBeNull();
    expect(lauscher).not.toHaveBeenCalled();

    stueckFn("Zwei ");
    expect(s.zustand().live).toBe("Zwei ");
    expect(lauscher).toHaveBeenCalledTimes(1);

    stueckFn("");
    expect(s.zustand().live).toBe("Zwei ");
    expect(lauscher).toHaveBeenCalledTimes(1);

    stueckFn("Ladungen.");
    s.flush();
    expect(s.zustand().live).toBe("Zwei Ladungen.");
    expect(lauscher).toHaveBeenCalledTimes(2);
    weg();

    loese({ text: "Zwei Ladungen.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] });
    await lauf;
    expect(s.zustand().live).toBeNull();
  });
});

describe("FreiSteuerung rAF-Stream-Puffer (Karte 3298)", () => {
  function fakeRaf() {
    const queue = new Map<number, FrameRequestCallback>();
    let nextId = 1;
    const origRaf = globalThis.requestAnimationFrame;
    const origCancel = globalThis.cancelAnimationFrame;
    const cancelSpy = vi.fn((id: number) => {
      queue.delete(id);
    });
    globalThis.requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => {
      const id = nextId++;
      queue.set(id, cb);
      return id;
    });
    globalThis.cancelAnimationFrame = cancelSpy;
    return {
      cancelSpy,
      pending: () => queue.size,
      step: () => {
        const entries = [...queue.entries()];
        queue.clear();
        for (const [, cb] of entries) cb(16);
      },
      restore: () => {
        globalThis.requestAnimationFrame = origRaf;
        globalThis.cancelAnimationFrame = origCancel;
      },
    };
  }

  it("bündelt 100 Chunks innerhalb eines Frames auf <= 2 Store-Benachrichtigungen ohne Zeichenverlust", async () => {
    const raf = fakeRaf();
    try {
      let stueckFn: (t: string) => void = () => {};
      let loese: (a: { text: string; abgelehnt: boolean; kosten_usd: number; warnungen: string[]; karten: []; vorhaben: [] }) => void = () => {};
      const s = new FreiSteuerung(
        api({
          frage: (_f, _k, stueck) => {
            stueckFn = stueck;
            return new Promise((ok) => {
              loese = ok;
            });
          },
        }),
      );
      await s.lade();
      const lauf = s.frage("Erklär mir Maxwell.", KONTEXT);
      await tick();

      const lauscher = vi.fn();
      const weg = s.abonniere(lauscher);
      const erwartet = Array.from({ length: 100 }, (_, i) => `t${i} `).join("");
      for (let i = 0; i < 100; i++) stueckFn(`t${i} `);

      expect(lauscher.mock.calls.length).toBeLessThanOrEqual(1);
      raf.step();
      expect(lauscher.mock.calls.length).toBeLessThanOrEqual(2);
      expect(s.zustand().live).toBe(erwartet);
      weg();

      loese({ text: erwartet, abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] });
      await lauf;
      expect(s.zustand().live).toBeNull();
    } finally {
      raf.restore();
    }
  });

  it("spült gepufferte Chunks bei Turn-Ende und Abbruch synchron (0 Zeichenverlust, rAF abgebrochen)", async () => {
    const raf = fakeRaf();
    try {
      let stueckFn: (t: string) => void = () => {};
      let loese: (a: { text: string; abgelehnt: boolean; kosten_usd: number; warnungen: string[]; karten: []; vorhaben: [] }) => void = () => {};
      const s = new FreiSteuerung(
        api({
          frage: (_f, _k, stueck) => {
            stueckFn = stueck;
            return new Promise((ok) => {
              loese = ok;
            });
          },
        }),
      );
      await s.lade();

      // Turn end before rAF fires
      const lauf1 = s.frage("Erste Frage", KONTEXT);
      await tick();
      const gesehen1: (string | null)[] = [];
      const weg1 = s.abonniere(() => gesehen1.push(s.zustand().live));
      const erwartet1 = Array.from({ length: 100 }, (_, i) => `a${i}`).join("");
      for (let i = 0; i < 100; i++) stueckFn(`a${i}`);
      expect(raf.pending()).toBe(1);
      loese({ text: erwartet1, abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] });
      await lauf1;
      weg1();
      expect(gesehen1).toContain(erwartet1);
      expect(raf.cancelSpy).toHaveBeenCalled();
      expect(raf.pending()).toBe(0);
      raf.step();
      expect(s.zustand().live).toBeNull();

      // Abort before rAF fires
      const lauf2 = s.frage("Zweite Frage", KONTEXT);
      await tick();
      const gesehen2: (string | null)[] = [];
      const weg2 = s.abonniere(() => gesehen2.push(s.zustand().live));
      const erwartet2 = Array.from({ length: 100 }, (_, i) => `b${i}`).join("");
      for (let i = 0; i < 100; i++) stueckFn(`b${i}`);
      s.abbrechen();
      weg2();
      expect(gesehen2).toContain(erwartet2);
      expect(s.zustand().live).toBeNull();
      expect(raf.pending()).toBe(0);
      raf.step();
      expect(s.zustand().live).toBeNull();
      loese({ text: "Spät", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] });
      await lauf2;
    } finally {
      raf.restore();
    }
  });
});
