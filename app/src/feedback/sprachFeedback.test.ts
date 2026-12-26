// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FeedbackSprache } from "../../../typen/FeedbackSprache";
import { feedbackSenden } from "../api";
import { chat } from "../brett/chat";
import { meldeBuehne, meldePdf } from "../buehne/zustand";
import { merkeFehler } from "./konsole";
import { setzeKontext, setzeKontextZurueck } from "./kontext";
import { FEEDBACK_UI } from "./markierung";
import { markeZeile, merkeSpur, merkeTutorAufruf, merkeTutorNachricht, setzeRingpufferZurueck } from "./ringpuffer";
import * as screenshot from "./screenshot";
import {
  MAX_MS,
  SCHNITT_MS,
  beobachteApp,
  klickZeile,
  neuesSprachFeedback,
  sendeSprachFeedback,
  type SprachFeedbackApi,
} from "./sprachFeedback";

vi.mock("../api", () => ({ feedbackSenden: vi.fn(async () => "eingang/feedback/s.md") }));

function aufbau(woerter: string[] = ["eins", "zwei", "drei"]) {
  const liste = [...woerter];
  const api: SprachFeedbackApi = {
    start: vi.fn(async () => {}),
    schnitt: vi.fn(async () => liste.shift() ?? ""),
    stopp: vi.fn(async () => liste.shift() ?? ""),
    abbruch: vi.fn(async () => {}),
  };
  const gesendet: { aufnahme: FeedbackSprache; gerettet: boolean }[] = [];
  let gespeichert: string | null = null;
  let melde: (z: string) => void = () => {};
  const sf = neuesSprachFeedback({
    api,
    jetzt: () => Date.now(),
    beobachte: (m) => {
      melde = m;
      return () => {
        melde = () => {};
      };
    },
    sende: async (aufnahme, gerettet) => {
      gesendet.push({ aufnahme, gerettet });
    },
    entwurf: {
      lies: () => gespeichert,
      schreib: (w) => {
        gespeichert = w;
      },
      loesche: () => {
        gespeichert = null;
      },
    },
  });
  return {
    sf,
    api,
    gesendet,
    entwurf: () => gespeichert,
    setzeEntwurf: (w: string) => {
      gespeichert = w;
    },
    vergeht: async (ms: number) => {
      await vi.advanceTimersByTimeAsync(ms);
    },
    melde: (z: string) => melde(z),
  };
}

describe("voice feedback", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("cuts every minute, keeps a draft and saves one feedback with timestamps", async () => {
    const t = aufbau();
    await t.sf.starte();
    expect(t.sf.zustand().phase).toBe("laeuft");
    await t.vergeht(5000);
    t.melde("Ansicht: lernen");
    await t.vergeht(SCHNITT_MS - 5000);
    expect(t.api.schnitt).toHaveBeenCalledTimes(1);
    expect(JSON.parse(t.entwurf()!).transkript).toEqual([{ sek: 0, text: "eins" }]);
    await t.vergeht(SCHNITT_MS + 30_000);
    await t.sf.stoppe();
    expect(t.gesendet).toHaveLength(1);
    const a = t.gesendet[0].aufnahme;
    expect(a.dauer_sek).toBe(150);
    expect(a.transkript).toEqual([
      { sek: 0, text: "eins" },
      { sek: 60, text: "zwei" },
      { sek: 120, text: "drei" },
    ]);
    expect(a.spur).toEqual([
      { sek: 5, text: "Ansicht: lernen" },
      { sek: 150, text: "Stopp" },
    ]);
    expect(t.entwurf()).toBeNull();
    expect(t.sf.zustand().meldung?.art).toBe("ok");
  });

  it("does not stack overlapping schnitt() calls when transcription takes longer than a minute", async () => {
    const t = aufbau();
    let loeseErsten!: (text: string) => void;
    let aufrufe = 0;
    (t.api.schnitt as ReturnType<typeof vi.fn>).mockImplementation(() => {
      aufrufe += 1;
      if (aufrufe === 1) {
        return new Promise<string>((resolve) => {
          loeseErsten = resolve;
        });
      }
      return Promise.resolve(`schnitt ${aufrufe}`);
    });

    await t.sf.starte();
    // Minute 1 triggers the first (slow) cut.
    await t.vergeht(SCHNITT_MS);
    expect(t.api.schnitt).toHaveBeenCalledTimes(1);

    // Minutes 2 and 3 arrive while cut 1 is still running: must not pile up.
    await t.vergeht(SCHNITT_MS * 2);
    expect(t.api.schnitt).toHaveBeenCalledTimes(1);

    // Cut 1 finishes; minute 4 can cut again and keeps timestamp 0 for cut 1.
    loeseErsten("erster teil");
    await Promise.resolve();
    await Promise.resolve();
    await t.vergeht(SCHNITT_MS);
    expect(t.api.schnitt).toHaveBeenCalledTimes(2);

    await t.sf.stoppe();
    expect(t.gesendet).toHaveLength(1);
    expect(t.gesendet[0].aufnahme.transkript[0]).toEqual({ sek: 0, text: "erster teil" });
    expect(t.gesendet[0].aufnahme.transkript[1]).toEqual({ sek: 60, text: "schnitt 2" });
  });

  it("stops by itself after 30 minutes and saves", async () => {
    const t = aufbau(Array.from({ length: 40 }, (_, i) => `teil ${i}`));
    await t.sf.starte();
    await t.vergeht(MAX_MS);
    await vi.runOnlyPendingTimersAsync();
    expect(t.api.stopp).toHaveBeenCalledTimes(1);
    expect(t.gesendet).toHaveLength(1);
    const a = t.gesendet[0].aufnahme;
    expect(a.dauer_sek).toBe(30 * 60);
    expect(a.spur.map((s) => s.text)).toContain("Nach 30 Minuten von selbst gestoppt");
  });

  it("saves nothing when no word was understood", async () => {
    const t = aufbau([]);
    await t.sf.starte();
    await t.vergeht(10_000);
    await t.sf.stoppe();
    expect(t.gesendet).toHaveLength(0);
    expect(t.sf.zustand().meldung?.art).toBe("fehler");
  });

  it("a failed start says why and records nothing", async () => {
    const t = aufbau();
    vi.mocked(t.api.start).mockRejectedValueOnce("Das Sprachmodell fehlt.");
    await t.sf.starte();
    expect(t.sf.zustand()).toMatchObject({ phase: "ruhe", meldung: { art: "fehler", text: "Das Sprachmodell fehlt." } });
  });

  it("a draft left by a crash is saved once, marked as rescued", async () => {
    const t = aufbau();
    t.setzeEntwurf(JSON.stringify({ dauer_sek: 70, transkript: [{ sek: 0, text: "eins" }], spur: [] }));
    await t.sf.rette();
    await t.sf.rette();
    expect(t.gesendet).toEqual([{ aufnahme: { dauer_sek: 70, transkript: [{ sek: 0, text: "eins" }], spur: [] }, gerettet: true }]);
    expect(t.entwurf()).toBeNull();
  });

  it("discarding stops the microphone and drops the draft", async () => {
    const t = aufbau();
    await t.sf.starte();
    await t.vergeht(SCHNITT_MS);
    await t.sf.breche();
    expect(t.api.abbruch).toHaveBeenCalled();
    expect(t.entwurf()).toBeNull();
    expect(t.gesendet).toHaveLength(0);
  });

  it("ignores a late schnitt resolution after discarding so no ghost draft is written", async () => {
    let schnittFertig!: (t: string) => void;
    const t = aufbau();
    vi.mocked(t.api.schnitt).mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          schnittFertig = resolve;
        }),
    );
    await t.sf.starte();
    await t.vergeht(SCHNITT_MS);
    await t.sf.breche();
    schnittFertig("verworfenes Wort");
    await Promise.resolve();
    expect(t.entwurf()).toBeNull();
  });

  it("ignores stoppe() while breche() is still awaiting api.abbruch()", async () => {
    let abbruchFertig!: () => void;
    const t = aufbau();
    vi.mocked(t.api.abbruch).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          abbruchFertig = resolve;
        }),
    );
    await t.sf.starte();
    const p = t.sf.breche();
    await t.sf.stoppe();
    expect(t.api.stopp).not.toHaveBeenCalled();
    abbruchFertig();
    await p;
    expect(t.sf.zustand().phase).toBe("ruhe");
  });

  it("keeps a rescued draft if sending fails transiently", async () => {
    let versuche = 0;
    const gesendet: FeedbackSprache[] = [];
    let gespeichert: string | null = JSON.stringify({
      dauer_sek: 70,
      transkript: [{ sek: 0, text: "wichtig" }],
      spur: [],
    });
    const sf = neuesSprachFeedback({
      api: { start: vi.fn(), schnitt: vi.fn(), stopp: vi.fn(), abbruch: vi.fn() },
      jetzt: () => Date.now(),
      beobachte: () => () => {},
      sende: async (aufnahme) => {
        versuche++;
        if (versuche === 1) throw new Error("Vault noch zu");
        gesendet.push(aufnahme);
      },
      entwurf: {
        lies: () => gespeichert,
        schreib: (w) => {
          gespeichert = w;
        },
        loesche: () => {
          gespeichert = null;
        },
      },
    });
    await sf.rette();
    expect(gespeichert).not.toBeNull();
    expect(gesendet).toHaveLength(0);
    await sf.rette();
    expect(gespeichert).toBeNull();
    expect(gesendet).toHaveLength(1);
  });

  it("writes a timestamped MARKE entry with compact appZustand() and takes no extra screenshot (#2251)", async () => {
    setzeKontextZurueck();
    setzeKontext({ ansicht: "tutor" });
    meldeBuehne({ art: "pdf", datei: "skript.pdf", seite: 14 });
    meldePdf({ datei: "skript.pdf", seite: 14 }, true);
    const bildSpy = vi.spyOn(screenshot, "nimmBildschirm");
    const t = aufbau(["erster satz"]);
    try {
      expect(t.sf.marke()).toBe(false);
      await t.sf.starte();
      await t.vergeht(12_000);
      expect(t.sf.marke()).toBe(true);
      expect(t.sf.zustand().marken).toBe(1);
      expect(bildSpy).not.toHaveBeenCalled();
      expect(JSON.parse(t.entwurf()!).spur).toEqual([
        { sek: 12, text: "MARKE | Ansicht: tutor, Bühne: pdf (skript.pdf, S. 14), PDF: skript.pdf S. 14" },
      ]);
      await t.vergeht(8_000);
      await t.sf.stoppe();
      expect(t.gesendet[0].aufnahme.spur).toEqual([
        { sek: 12, text: "MARKE | Ansicht: tutor, Bühne: pdf (skript.pdf, S. 14), PDF: skript.pdf S. 14" },
        { sek: 20, text: "Stopp" },
      ]);
      expect(bildSpy).not.toHaveBeenCalled();
    } finally {
      meldeBuehne(null);
      meldePdf(null, true);
      bildSpy.mockRestore();
    }
  });
});

describe("trace of the app", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    setzeKontextZurueck();
  });

  it("a click names the button, never typed text", () => {
    document.body.innerHTML = `
      <div data-ansicht="lernen">
        <button class="primaer"><span>Weiter</span></button>
        <textarea aria-label="Deine Antwort">geheime Rechnung</textarea>
        <div contenteditable="true"><p>Meine Notiz</p></div>
        <p class="antwort">Was ich vorhin schrieb</p>
        <div ${FEEDBACK_UI}><button>Stopp</button></div>
      </div>`;
    const q = (s: string) => document.querySelector(s)!;
    expect(klickZeile(q("button.primaer span"))).toBe('Klick: div[data-ansicht="lernen"] > button.primaer „Weiter“');
    const feld = klickZeile(q("textarea"))!;
    expect(feld).toContain("„Deine Antwort“");
    expect(feld).not.toContain("geheim");
    expect(klickZeile(q("[contenteditable] p"))).not.toContain("Meine Notiz");
    expect(klickZeile(q("p.antwort"))).not.toContain("vorhin");
    expect(klickZeile(q(`[${FEEDBACK_UI}] button`))).toBeNull();
  });

  it("collects view changes, clicks, tutor voice and errors until stopped", () => {
    setzeKontext({ ansicht: "heute" });
    document.body.innerHTML = `<button aria-label="Lernen">L</button>`;
    const zeilen: string[] = [];
    const stopp = beobachteApp((z) => zeilen.push(z));
    setzeKontext({ ansicht: "lernen", lektion: "L1" });
    setzeKontext({ letzte_eingabe: "getippt" });
    (document.querySelector("button") as HTMLButtonElement).click();
    chat.setze({ stimme: "spricht" });
    chat.setze({ stimme: null });
    merkeFehler("TypeError: x is undefined");
    stopp();
    setzeKontext({ ansicht: "plan" });
    expect(zeilen).toEqual([
      "Start, Ansicht: heute",
      "Ansicht: lernen, Lektion: L1",
      'Klick: button[aria-label="Lernen"] „Lernen“',
      "Tutor spricht",
      "Tutor still",
      "Fehler: TypeError: x is undefined",
    ]);
  });

  it("attaches ## Kontext snapshot when sending voice feedback", async () => {
    setzeKontextZurueck();
    setzeRingpufferZurueck();
    vi.mocked(feedbackSenden).mockClear();
    setzeKontext({ ansicht: "tutor" });
    merkeSpur('Klick: button „Weiter“');
    await sendeSprachFeedback({ dauer_sek: 12, transkript: [{ sek: 0, text: "Test" }], spur: [] }, true);
    expect(feedbackSenden).toHaveBeenCalledTimes(1);
    const [text] = vi.mocked(feedbackSenden).mock.calls[0];
    expect(text).toContain("## Debug\n\n");
    expect(text).toContain("## Kontext\n\n- Ansicht: tutor-seite");
    expect(text).toContain('Klick: button „Weiter“');
  });

  it("formats MARKE line with Ansicht, Bühne, PDF+Seite, Applet and redacts sensitive data (#2251)", () => {
    const zeile = markeZeile({
      ansicht: "tutor",
      split: true,
      buehne: { art: "applet", key: "gitter-sim", titel: "Gitter" },
      pdf: { datei: "/home/alice/skript.pdf", seite: 7 },
      lektion: null,
      applet: { key: "gitter-sim", preset: null, werte: {}, messwerte: {}, t: null },
      buehne_wartet: null,
      links: null,
      brett: null,
      t: null,
    });
    expect(zeile).toContain("MARKE | Ansicht: tutor (Split)");
    expect(zeile).toContain("Bühne: applet (gitter-sim)");
    expect(zeile).toContain("PDF: ~/skript.pdf S. 7");
    expect(zeile).toContain("Applet: gitter-sim");
    expect(zeile).not.toContain("/home/alice");
  });

  it("records sanitized tutor replies, tool calls, and spoken sentences in ## Spur while running (#2251)", () => {
    setzeRingpufferZurueck();
    chat.setze({ satz: null, stimme: null });
    const zeilen: string[] = [];
    const stopp = beobachteApp((z) => zeilen.push(z));
    try {
      merkeTutorNachricht("Schau dir sk-ant-12345678901234567890 und alice@example.org bei /home/alice/skript.pdf an.");
      merkeTutorAufruf({ name: "zeige_pdf", abgelehnt: false, modell: "claude-sonnet" });
      merkeTutorAufruf({ name: "notiz_schreiben", abgelehnt: true });
      chat.setze({ satz: "Die Wellenfronten überlagern sich konstruktiv." });
    } finally {
      stopp();
      chat.setze({ satz: null, stimme: null });
    }
    // After stopp(), no more tutor events may reach this trace.
    merkeTutorNachricht("Nach dem Stopp");
    merkeTutorAufruf({ name: "nach_stopp", abgelehnt: false });

    const tutorZeile = zeilen.find((z) => z.startsWith("Tutor: "));
    expect(tutorZeile).toBeDefined();
    expect(tutorZeile).not.toContain("sk-ant-");
    expect(tutorZeile).not.toContain("alice@example.org");
    expect(tutorZeile).not.toContain("/home/alice");
    expect(zeilen).toContain("Tool-Call: zeige_pdf (ok, claude-sonnet)");
    expect(zeilen).toContain("Tool-Call: notiz_schreiben (abgelehnt)");
    expect(zeilen).toContain("Tutor-Satz: Die Wellenfronten überlagern sich konstruktiv.");
    expect(zeilen.some((z) => z.includes("Nach dem Stopp") || z.includes("nach_stopp"))).toBe(false);
  });
});
