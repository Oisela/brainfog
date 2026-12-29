// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chat, meldeSprecher, spricht } from "../brett/chat";
import { ansichtStand } from "../layout/ansichtStand";
import { FreiSteuerung, type FreiZustand } from "../tutor/frei/steuerung";
import type { FreiApi } from "../tutor/frei/api";
import { neueAufnahme } from "./aufnahme";
import {
  AUSGABE_GETRENNT,
  AUSGABE_GETRENNT_EREIGNIS,
  MAX_TTS_WARTESCHLANGE,
  neueLeiste,
  saetze,
  VORLESEN_KEY,
} from "./leiste";
import { LIVE_REGELN_KEY, merkeRegeln, neuerLive, type LiveApi, type LiveMeldung } from "./live";

const tauriEvents = vi.hoisted(() => ({
  handlers: new Map<string, () => void>(),
  unlisten: vi.fn(),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (event: string, cb: () => void) => {
    tauriEvents.handlers.set(event, cb);
    return () => {
      tauriEvents.handlers.delete(event);
      tauriEvents.unlisten(event);
    };
  }),
}));

/** The shell without speakers: `fertig` ends the sentence that is spoken. */
function stimme() {
  const a = {
    hoert: (_m: LiveMeldung) => {},
    gesprochen: [] as string[],
    fertig: () => {},
    fehlt: false,
    start: vi.fn(async (_r: unknown, melde: (m: LiveMeldung) => void) => {
      a.hoert = melde;
    }),
    stopp: vi.fn(async () => {}),
    still: vi.fn(async () => a.fertig()),
    sprich: vi.fn((satz: string) => {
      if (a.fehlt) return Promise.reject("Für die Stimme fehlt eine Verbindung zu ElevenLabs.");
      a.gesprochen.push(satz);
      return new Promise<void>((ja) => (a.fertig = ja));
    }),
    vorladen: vi.fn(async (_satz: string) => {}),
    pause: vi.fn(async (_an: boolean) => {}),
  };
  return a satisfies LiveApi;
}

function mikrofon() {
  return { start: vi.fn(async () => {}), stopp: vi.fn(async () => "Hallo"), abbruch: vi.fn(async () => {}) };
}

/** The free tutor as far as the bar reads it. */
function tutor() {
  let z: FreiZustand = {
    stand: { bereit: true, grund: null, budget: null, verlauf: [], laeuft: false },
    frage: null,
    live: null,
    karten: [],
    vorhaben: [],
    blatt: null,
    zeile: null,
  };
  const hoerer = new Set<() => void>();
  return {
    zustand: () => z,
    abonniere: (f: () => void) => {
      hoerer.add(f);
      return () => hoerer.delete(f);
    },
    fragt(frage: string) {
      z = { ...z, frage, live: null };
      for (const f of hoerer) f();
    },
    /** The answer so far, as it streams. */
    schreibt(live: string) {
      z = { ...z, live };
      for (const f of hoerer) f();
    },
    /** Fails: the talk does not grow. */
    scheitert() {
      z = { ...z, frage: null, zeile: "Keine Verbindung." };
      for (const f of hoerer) f();
    },
    antwortet(antwort: string) {
      const verlauf = [...z.stand!.verlauf, { frage: z.frage!, antwort }];
      z = { ...z, frage: null, live: null, stand: { ...z.stand!, verlauf } };
      for (const f of hoerer) f();
    },
  };
}

const RUHE = { satz: null, frage: null, angehalten: false, spielt: null, weiter: null, stimme: null };
const BLOCK = { brett: "b", block: "k1", kachel: "t1" };

function baue() {
  const api = stimme();
  const live = neuerLive(api, () => true);
  const aufnahme = neueAufnahme(mikrofon());
  const steuerung = tutor();
  const leiste = neueLeiste({ api, live, aufnahme, steuerung });
  return { api, live, aufnahme, steuerung, leiste };
}

beforeEach(() => {
  localStorage.clear();
  chat.setze(RUHE);
});
afterEach(() => {
  meldeSprecher(null);
  chat.setze(RUHE);
});

describe("reading aloud", () => {
  it("is off at first, and its state stays after a restart", () => {
    const { leiste } = baue();
    expect(leiste.zustand().vorlesen).toBe(false);
    leiste.schalteVorlesen();
    expect(localStorage.getItem(VORLESEN_KEY)).toBe("an");
    expect(baue().leiste.zustand().vorlesen).toBe(true);
    leiste.schalteVorlesen();
    expect(baue().leiste.zustand().vorlesen).toBe(false);
  });

  it("speaks the steps of the whiteboard while on, and only then", async () => {
    const { api, leiste } = baue();
    void spricht("Ohne Stimme.");
    expect(api.sprich).not.toHaveBeenCalled();
    leiste.schalteVorlesen();
    void spricht("Das Feld zeigt nach außen.");
    await Promise.resolve();
    expect(api.gesprochen).toEqual(["Das Feld zeigt nach außen."]);
    expect(chat.zustand().stimme).toBe("spricht");
    leiste.schalteVorlesen();
    expect(api.still).toHaveBeenCalled();
  });

  it("SL2: every turn that began on Tutor stays silent while he is on another page, a free question there is read", async () => {
    const { api, leiste, steuerung } = baue();
    leiste.schalteVorlesen();
    // Two turns of the board, one after the other: he leaves in the first, neither is said.
    ansichtStand.setze("tutor");
    steuerung.fragt("Weiter.");
    ansichtStand.setze("heute");
    steuerung.antwortet("Erster Zug.");
    ansichtStand.setze("tutor");
    steuerung.fragt("Weiter.");
    ansichtStand.setze("heute");
    steuerung.antwortet("Zweiter Zug.");
    await Promise.resolve();
    expect(api.gesprochen).toEqual([]);
    // A free question asked in the bar of that page is his own and is read.
    steuerung.fragt("Was ist ein Fluss?");
    steuerung.antwortet("Das ist ein Fluss.");
    await Promise.resolve();
    expect(api.gesprochen).toEqual(["Das ist ein Fluss."]);
    api.fertig();
    await Promise.resolve();
    ansichtStand.setze("tutor");
  });

  it("reads an answer without a block, but not one that put a block on the whiteboard", async () => {
    const { api, leiste, steuerung } = baue();
    leiste.schalteVorlesen();
    steuerung.fragt("Was ist ein Fluss?");
    steuerung.antwortet("**Der Fluss** ist, was durch die Fläche geht.\n\n*Werkzeug: `brett_lies`*");
    await Promise.resolve();
    expect(api.gesprochen).toEqual(["Der Fluss ist, was durch die Fläche geht."]);
    api.fertig();

    steuerung.fragt("Zeig es mir.");
    chat.setze({ spielt: BLOCK });
    steuerung.antwortet("Steht auf dem Whiteboard.");
    await Promise.resolve();
    expect(api.gesprochen).toHaveLength(1);
  });

  it("reads the answer to a question in between, though the old block still holds", async () => {
    const { api, live, steuerung } = baue();
    chat.setze({ spielt: BLOCK });
    await live.ein();
    steuerung.fragt("Moment, und bei einer offenen Fläche?");
    chat.setze({ angehalten: true });
    steuerung.antwortet("Dann zählt nicht die ganze Ladung.");
    await Promise.resolve();
    expect(api.gesprochen).toEqual(["Dann zählt nicht die ganze Ladung."]);
    expect(api.still).not.toHaveBeenCalled();
    expect(chat.zustand().stimme).toBe("spricht");
    // The board goes on, then he presses "Anhalten": the reading stops.
    chat.setze({ angehalten: false });
    chat.setze({ angehalten: true });
    expect(api.still).toHaveBeenCalled();
  });

  it("stops an answer read aloud when told to be still (Dateien, 0.8.13)", async () => {
    const { api, leiste, steuerung } = baue();
    leiste.schalteVorlesen();
    steuerung.fragt("Was steht auf Seite 2?");
    steuerung.antwortet("Das Gaußsche Gesetz.");
    await Promise.resolve();
    expect(chat.zustand().stimme).toBe("spricht");
    leiste.schweige();
    expect(api.still).toHaveBeenCalled();
    await Promise.resolve();
    expect(chat.zustand().stimme).toBeNull();
  });

  // VP1 (feedback Dateien): pause holds the sentence on its word; "Weiter" goes on from there.
  it("pauses an answer read aloud and goes on with the same sentence", async () => {
    const { api, leiste, steuerung } = baue();
    leiste.schalteVorlesen();
    steuerung.fragt("Was steht auf Seite 2?");
    steuerung.antwortet("Das Gaußsche Gesetz.");
    await Promise.resolve();
    leiste.pausiere();
    expect(api.pause).toHaveBeenLastCalledWith(true);
    expect(leiste.zustand().pausiert).toBe(true);
    expect(api.still).not.toHaveBeenCalled();
    expect(chat.zustand().stimme).toBe("spricht");
    leiste.pausiere();
    expect(api.pause).toHaveBeenLastCalledWith(false);
    expect(api.sprich).toHaveBeenCalledTimes(1);
    // Paused again and then stopped: nothing stays paused for the next answer.
    leiste.pausiere();
    leiste.schweige();
    await Promise.resolve();
    expect(chat.zustand().stimme).toBeNull();
    expect(leiste.zustand().pausiert).toBe(false);
  });

  it("reads nothing when the question failed, nor while reading aloud is off", async () => {
    const { api, leiste, steuerung } = baue();
    steuerung.fragt("Aus?");
    steuerung.antwortet("Nur Text.");
    leiste.schalteVorlesen();
    steuerung.fragt("Nur Text.");
    steuerung.scheitert();
    await Promise.resolve();
    expect(api.sprich).not.toHaveBeenCalled();
  });

  it("says once in a sentence when the voice is missing", async () => {
    const { api, leiste } = baue();
    api.fehlt = true;
    leiste.schalteVorlesen();
    void spricht("Hallo.");
    await vi.waitFor(() => expect(leiste.zustand().fehler).toBe("Für die Stimme fehlt eine Verbindung zu ElevenLabs."));
  });

  // Test 29. 11.: the keychain failed on every spoken sentence, so the message came back after each one.
  it("closes its failure, and the same cause does not bring it back until the voice worked again", async () => {
    const { api, leiste } = baue();
    const fehlt = "Für die Stimme fehlt eine Verbindung zu ElevenLabs.";
    api.fehlt = true;
    leiste.schalteVorlesen();
    // A failed sentence waits its reading time, so only the voice's answer is awaited here.
    const ruhe = () => new Promise((r) => setTimeout(r));
    void spricht("Eins.");
    await ruhe();
    expect(leiste.zustand().fehler).toBe(fehlt);
    leiste.vergissFehler();
    expect(leiste.zustand().fehler).toBeNull();
    void spricht("Zwei.");
    void spricht("Drei.");
    await ruhe();
    expect(leiste.zustand().fehler).toBeNull();

    // The cause changes: the voice works, then fails anew.
    api.fehlt = false;
    void spricht("Vier.");
    await ruhe();
    api.fertig();
    await ruhe();
    api.fehlt = true;
    void spricht("Fünf.");
    await ruhe();
    expect(leiste.zustand().fehler).toBe(fehlt);
  });
});

describe("live mode in the bar", () => {
  it("reads aloud while on, even when reading aloud is off, and gives the voice back after", async () => {
    const { api, live, leiste } = baue();
    await leiste.schalteLive();
    expect(live.zustand().an).toBe(true);
    void spricht("Im Live-Modus.");
    await Promise.resolve();
    expect(api.gesprochen).toEqual(["Im Live-Modus."]);
    api.fertig();
    await leiste.schalteLive();
    expect(live.zustand().an).toBe(false);
    void spricht("Danach stumm.");
    await Promise.resolve();
    expect(api.gesprochen).toHaveLength(1);
  });

  it("goes off when dictation starts, and does not start while dictating", async () => {
    const { live, leiste, aufnahme } = baue();
    await leiste.schalteLive();
    await aufnahme.starte("diktat", () => {});
    expect(live.zustand().an).toBe(false);
    expect(chat.zustand().stimme).toBe("nimmt_auf");
    await leiste.schalteLive();
    expect(live.zustand().an).toBe(false);
    await aufnahme.beende();
    expect(chat.zustand().stimme).toBe(null);
  });

  it("passes remembered live rules to start when switching live mode on", async () => {
    const { api, leiste } = baue();
    merkeRegeln({ geduld: "geduldig", woerter: ["denn"], aus_nach_s: 120 });
    await leiste.schalteLive();
    expect(api.start.mock.calls[0][0]).toEqual({ geduld: "geduldig", woerter: ["denn"], aus_nach_s: 120 });
    localStorage.removeItem(LIVE_REGELN_KEY);
  });
});

describe("the tutor column of a lesson", () => {
  it("reads the answers of the talk that has the bar, and the free tutor's again after", async () => {
    const { api, leiste, steuerung } = baue();
    const spalte = tutor();
    leiste.schalteVorlesen();
    const zurueck = leiste.nimm(spalte);
    steuerung.fragt("Frei?");
    steuerung.antwortet("Nicht vorlesen.");
    spalte.fragt("In der Lektion?");
    spalte.antwortet("Aus der Spalte.");
    await Promise.resolve();
    expect(api.gesprochen).toEqual(["Aus der Spalte."]);
    api.fertig();

    zurueck();
    spalte.fragt("Noch da?");
    spalte.antwortet("Weg.");
    steuerung.fragt("Wieder frei?");
    steuerung.antwortet("Wieder vorlesen.");
    await Promise.resolve();
    expect(api.gesprochen).toEqual(["Aus der Spalte.", "Wieder vorlesen."]);
  });

  it("turns live mode off once no live button is left to turn it off", async () => {
    const { live, leiste } = baue();
    const leisteWeg = leiste.zeige();
    await leiste.schalteLive();
    // The column takes over: its button comes as the bar's goes.
    const spalteWeg = leiste.zeige();
    leisteWeg();
    await new Promise((r) => setTimeout(r));
    expect(live.zustand().an).toBe(true);
    spalteWeg();
    await vi.waitFor(() => expect(live.zustand().an).toBe(false));
  });
});

describe("an answer sentence by sentence (LF1)", () => {
  it("hands the first sentence to the voice before the answer is done, and each sentence once", async () => {
    const { api, leiste, steuerung } = baue();
    leiste.schalteVorlesen();
    steuerung.fragt("Was ist ein Fluss?");
    steuerung.schreibt("**Der Fluss** ist, was durch");
    await Promise.resolve();
    expect(api.gesprochen).toEqual([]);
    steuerung.schreibt("**Der Fluss** ist, was durch die Fläche geht. Zum Beispiel");
    await Promise.resolve();
    expect(api.gesprochen).toEqual(["Der Fluss ist, was durch die Fläche geht."]);
    steuerung.schreibt("**Der Fluss** ist, was durch die Fläche geht. Zum Beispiel z. B. Licht.\n\n*Werkzeug: `brett_li");
    steuerung.antwortet(
      "**Der Fluss** ist, was durch die Fläche geht. Zum Beispiel z. B. Licht.\n\n*Werkzeug: `brett_lies`*\n\nMehr nicht",
    );
    await Promise.resolve();
    expect(api.gesprochen).toHaveLength(1);
    api.fertig();
    await vi.waitFor(() => expect(api.gesprochen).toHaveLength(2));
    api.fertig();
    await vi.waitFor(() => expect(api.gesprochen).toHaveLength(3));
    expect(api.gesprochen.slice(1)).toEqual(["Zum Beispiel z. B. Licht.", "Mehr nicht"]);
  });

  it("drops what is left once a block of the whiteboard takes over", async () => {
    const { api, leiste, steuerung } = baue();
    leiste.schalteVorlesen();
    steuerung.fragt("Zeig es mir.");
    steuerung.schreibt("Ich zeichne es dir auf. Erst die Fläche. Dann");
    await Promise.resolve();
    expect(api.gesprochen).toEqual(["Ich zeichne es dir auf."]);
    chat.setze({ spielt: BLOCK });
    steuerung.antwortet("Ich zeichne es dir auf. Erst die Fläche. Dann der Fluss.");
    api.fertig();
    await new Promise((r) => setTimeout(r));
    expect(api.gesprochen).toEqual(["Ich zeichne es dir auf."]);
  });

  it("splits at sentence ends, not after short words like abbreviations", () => {
    // "Ja." at the very end may still go on; "so." is short, so it waits for more.
    expect(saetze("Das ist z. B. Licht. Und 3. Ordnung? Ja.")).toEqual({
      fertig: ["Das ist z. B. Licht.", "Und 3. Ordnung?"],
      rest: "Ja.",
    });
    expect(saetze("Es ist so. Danach kommt mehr.")).toEqual({ fertig: [], rest: "Es ist so. Danach kommt mehr." });
    expect(saetze("Erste Zeile ohne Punkt\nZweiter Satz noch offen")).toEqual({
      fertig: ["Erste Zeile ohne Punkt"],
      rest: "Zweiter Satz noch offen",
    });
  });

  it("#2343: keeps abbreviations, decimals and formulas whole", () => {
    expect(saetze("Nimm bspw. die Linse (ca. 5 cm), inkl. Fassung. Dann vgl. Abb. 3 genau. Weiter").fertig).toEqual([
      "Nimm bspw. die Linse (ca. 5 cm), inkl. Fassung.",
      "Dann vgl. Abb. 3 genau.",
    ]);
    expect(saetze("Licht bzw. Schall, Nr. 4 usw. kommen vor. Gut").fertig).toEqual(["Licht bzw. Schall, Nr. 4 usw. kommen vor."]);
    expect(saetze("Es gilt g = 9.81 m/s², also 3,14 grob. Nun weiter.").fertig).toEqual([
      "Es gilt g = 9.81 m/s², also 3,14 grob.",
    ]);
    expect(saetze("Setze $a = b. c$ hier ein. Danach $$x\n= y$$ als Zeile. Ende")).toEqual({
      fertig: ["Setze $a = b. c$ hier ein.", "Danach $$x\n= y$$ als Zeile."],
      rest: "Ende",
    });
  });

  it("#2343: a stream cut anywhere, even mid-word or into empty chunks, gives each sentence once and whole", () => {
    const text = "Der Strahl bricht z. B. am Glas. Mit $n = 1.5$ wird es enger! Gilt das bzgl. Luft? Ja, so ist es";
    const ganz = saetze(text);
    for (const groesse of [1, 2, 3, 7, 13]) {
      let bisher = "";
      let gesagt = 0;
      const gehoert: string[] = [];
      for (let i = 0; i <= text.length; i += groesse) {
        for (const stueck of [text.slice(i, i + groesse), ""]) {
          bisher += stueck;
          const neu = saetze(bisher).fertig.slice(gesagt);
          gesagt += neu.length;
          gehoert.push(...neu);
        }
      }
      const rest = saetze(bisher).rest;
      expect([...gehoert, rest]).toEqual([...ganz.fertig, ganz.rest]);
    }
    expect(ganz.fertig).toEqual(["Der Strahl bricht z. B. am Glas.", "Mit $n = 1.5$ wird es enger!", "Gilt das bzgl. Luft?"]);
  });

  it("resets the spoken sentence counter when a follow-up question cuts off a running round", async () => {
    const { api, leiste, steuerung } = baue();
    leiste.schalteVorlesen();
    steuerung.fragt("Erste Frage");
    steuerung.schreibt("Das ist der erste Satz. Das ist der zweite Satz. Mehr");
    await Promise.resolve();
    expect(api.gesprochen).toEqual(["Das ist der erste Satz."]);

    // Follow-up arrives while the first round is still active (`frage` changes, `live` resets).
    steuerung.fragt("Zweite Frage");
    steuerung.schreibt("");
    steuerung.schreibt("Neue Antwort sofort. Und noch ein Satz.");
    await vi.waitFor(() => expect(api.gesprochen).toContain("Neue Antwort sofort."));
  });

  it("aborts remaining queued sentences when the learner starts talking without a board playing", async () => {
    const { api, live, steuerung } = baue();
    await live.ein();
    steuerung.fragt("Erklär mal.");
    steuerung.schreibt("Erster Satz läuft schon. Zweiter Satz wartet noch. Dritter");
    await Promise.resolve();
    expect(api.gesprochen).toEqual(["Erster Satz läuft schon."]);

    // Learner interrupts: Rust stops sentence 1 (resolving its promise) and reports `beginnt`.
    api.hoert({ art: "beginnt" });
    api.fertig();
    await new Promise((r) => setTimeout(r));
    expect(api.gesprochen).toEqual(["Erster Satz läuft schon."]);
  });

  it("prefetches the next queued sentence while the current sentence is playing", async () => {
    const { api, leiste, steuerung } = baue();
    leiste.schalteVorlesen();
    steuerung.fragt("Erklär den Fluss.");
    steuerung.schreibt("Der erste Satz wird jetzt gesprochen. Der zweite Satz soll schon vorgeladen sein. Weiter");
    await Promise.resolve();
    expect(api.gesprochen).toEqual(["Der erste Satz wird jetzt gesprochen."]);
    expect(api.vorladen).toHaveBeenCalledWith("Der zweite Satz soll schon vorgeladen sein.");
  });

  it("prefetches only the sentence right behind the playing one, each at most once", async () => {
    const { api, leiste, steuerung } = baue();
    leiste.schalteVorlesen();
    steuerung.fragt("Erklär den Fluss.");
    steuerung.schreibt(
      "Der erste Satz wird jetzt gesprochen. Der zweite Satz ist als Nächster dran. Der dritte Satz kommt viel später. Der vierte Satz kommt ganz zuletzt. Weiter",
    );
    await Promise.resolve();
    expect(api.vorladen).toHaveBeenCalledTimes(1);
    expect(api.vorladen).toHaveBeenCalledWith("Der zweite Satz ist als Nächster dran.");
  });

  it("queues spoken follow-ups against the active lesson conversation instead of the idle free tutor", async () => {
    const api = stimme();
    const gesendet: string[] = [];
    const frei = tutor();
    const lektion = tutor();
    const live = neuerLive(api, (text) => {
      gesendet.push(text);
      lektion.fragt(text);
      return true;
    });
    const leiste = neueLeiste({ api, live, aufnahme: neueAufnahme(mikrofon()), steuerung: frei });
    const zurueck = leiste.nimm(lektion);
    await live.ein();

    lektion.fragt("Erste Lektionsfrage");
    expect(leiste.zustand().verarbeitet).toBe(true);
    api.hoert({ art: "gehoert", text: "Nachfrage in der Lektion" });
    expect(gesendet).toEqual([]);

    lektion.antwortet("");
    expect(leiste.zustand().verarbeitet).toBe(true);
    expect(gesendet).toEqual(["Nachfrage in der Lektion"]);
    zurueck();
    await live.aus();
  });

  it("waits until all sentences of a finished answer have been spoken before flushing a queued follow-up", async () => {
    const api = stimme();
    const gesendet: string[] = [];
    const steuerung = tutor();
    const live = neuerLive(api, (text) => {
      gesendet.push(text);
      steuerung.fragt(text);
      return true;
    });
    neueLeiste({ api, live, aufnahme: neueAufnahme(mikrofon()), steuerung });
    await live.ein();

    steuerung.fragt("Erste Frage");
    steuerung.schreibt("Der erste Satz läuft noch. Der zweite");
    await Promise.resolve();
    expect(api.gesprochen).toEqual(["Der erste Satz läuft noch."]);

    api.hoert({ art: "gehoert", text: "Eingereihte Nachfrage" });
    expect(gesendet).toEqual([]);

    // Text answer finishes while sentence 1 is still playing and sentence 2 is appended.
    steuerung.antwortet("Der erste Satz läuft noch. Der zweite Satz kommt direkt danach.");
    await Promise.resolve();
    expect(gesendet).toEqual([]);
    expect(api.still).not.toHaveBeenCalled();

    // Sentence 1 ends -> sentence 2 starts playing; queued follow-up still waits.
    api.fertig();
    await vi.waitFor(() =>
      expect(api.gesprochen).toEqual(["Der erste Satz läuft noch.", "Der zweite Satz kommt direkt danach."]),
    );
    expect(gesendet).toEqual([]);

    // Sentence 2 ends -> queued follow-up flushes exactly once.
    api.fertig();
    await vi.waitFor(() => expect(gesendet).toEqual(["Eingereihte Nachfrage"]));
    await live.aus();
  });

  it("keeps speaking subsequent sentences when the first sentence rejects, and reports the error", async () => {
    vi.useFakeTimers();
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      const { api, leiste, steuerung } = baue();
      let versuch = 0;
      api.sprich.mockImplementation((satz: string) => {
        versuch++;
        if (versuch === 1) return Promise.reject("Netzwerk kurz weg");
        api.gesprochen.push(satz);
        return new Promise<void>((ja) => (api.fertig = ja));
      });
      leiste.schalteVorlesen();

      steuerung.fragt("Erklär den Fluss.");
      steuerung.antwortet("Erster langer Satz hier. Zweiter langer Satz danach.");

      await vi.advanceTimersByTimeAsync(0);
      expect(leiste.zustand().fehler).toBe("Netzwerk kurz weg");

      await vi.runAllTimersAsync();
      expect(api.gesprochen).toEqual(["Zweiter langer Satz danach."]);
      expect(leiste.zustand().fehler).toBe("Netzwerk kurz weg");

      api.fertig();
      await vi.runAllTimersAsync();
      expect(leiste.zustand().fehler).toBeNull();
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
      vi.useRealTimers();
    }
  });

  it("#2640: caps queued TTS sentences at MAX_TTS_WARTESCHLANGE so long answers never grow unboundedly", async () => {
    vi.useFakeTimers();
    try {
      const { api, leiste, steuerung } = baue();
      leiste.schalteVorlesen();
      const gesamt = MAX_TTS_WARTESCHLANGE + 20;
      const text = Array.from({ length: gesamt }, (_, i) => `Dies ist Satz Nummer ${i + 1} hier.`).join(" ");
      steuerung.fragt("Erklär das ausführlich.");
      steuerung.antwortet(text);

      // Drain every queued sentence one by one (including pauseNachStimme between sentences).
      for (let i = 0; i < gesamt + 5; i++) {
        api.fertig();
        await vi.runAllTimersAsync();
      }

      expect(api.gesprochen.length).toBe(MAX_TTS_WARTESCHLANGE + 1);
      expect(api.gesprochen[0]).toBe("Dies ist Satz Nummer 1 hier.");
      expect(api.gesprochen.at(-1)).toBe(`Dies ist Satz Nummer ${MAX_TTS_WARTESCHLANGE + 1} hier.`);
      leiste.zerstoere();
    } finally {
      vi.useRealTimers();
    }
  });

  it("#2640: rapid double barge-in drops remaining sentences atomically even after antwortet() finished", async () => {
    const { api, live, steuerung, leiste } = baue();
    await live.ein();

    steuerung.fragt("Frage eins");
    steuerung.antwortet("Erster langer Satz eins. Zweiter langer Satz eins. Dritter langer Satz eins.");
    await Promise.resolve();
    expect(api.gesprochen).toEqual(["Erster langer Satz eins."]);

    // First barge-in while sentence 1 is active and sentences 2 & 3 are queued.
    api.hoert({ art: "beginnt" });
    api.hoert({ art: "gehoert", text: "Zweite Frage" });
    steuerung.fragt("Zweite Frage");
    steuerung.schreibt("Antwort zwei Satz eins. Antwort zwei Satz zwei. Mehr");
    await Promise.resolve();

    // Second rapid barge-in immediately after.
    api.hoert({ art: "beginnt" });
    api.fertig();
    await new Promise((r) => setTimeout(r));

    expect(api.gesprochen).not.toContain("Zweiter langer Satz eins.");
    expect(api.gesprochen).not.toContain("Dritter langer Satz eins.");
    expect(api.gesprochen).not.toContain("Antwort zwei Satz zwei.");
    leiste.zerstoere();
    await live.aus();
  });

  it("#2640: zerstoere() and zeige() remount cancel pending timers and detach listeners cleanly", async () => {
    vi.useFakeTimers();
    try {
      const { api, live, steuerung, leiste } = baue();
      leiste.schalteVorlesen();
      await leiste.schalteLive();

      // Unmount then immediate remount cancels pending live.aus() timer; double-dispose is idempotent.
      const weg1 = leiste.zeige();
      weg1();
      weg1();
      const weg2 = leiste.zeige();
      await vi.runAllTimersAsync();
      expect(live.zustand().an).toBe(true);

      // Unmount + zerstoere() cancels pending timer and stops reacting to store updates.
      weg2();
      leiste.zerstoere();
      await vi.runAllTimersAsync();
      expect(live.zustand().an).toBe(true);

      steuerung.fragt("Nach Unmount");
      steuerung.antwortet("Das darf nicht mehr vorgelesen werden.");
      await Promise.resolve();
      expect(api.gesprochen).toEqual([]);
      await live.aus();
    } finally {
      vi.useRealTimers();
    }
  });

  it("#3049: recovers cleanly after a failed tutor turn in Kette mode without a stray acknowledgement", async () => {
    vi.useFakeTimers();
    try {
      const api = stimme();
      const gesendet: string[] = [];
      const steuerung = tutor();
      const live = neuerLive(api, (text) => {
        gesendet.push(text);
        steuerung.fragt(text);
        return true;
      });
      const leiste = neueLeiste({ api, live, aufnahme: neueAufnahme(mikrofon()), steuerung });
      await live.ein();

      api.hoert({ art: "gehoert", text: "Erste Frage" });
      expect(leiste.zustand().verarbeitet).toBe(true);

      vi.advanceTimersByTime(400);
      steuerung.scheitert();
      expect(leiste.zustand().verarbeitet).toBe(false);
      expect(live.zustand().an).toBe(true);

      // No delayed acknowledgement plays after the failed turn.
      await vi.advanceTimersByTimeAsync(5000);
      expect(api.gesprochen).toEqual([]);

      // Next spoken turn immediately works and is spoken.
      api.hoert({ art: "gehoert", text: "Zweite Frage" });
      expect(gesendet).toEqual(["Erste Frage", "Zweite Frage"]);
      expect(leiste.zustand().verarbeitet).toBe(true);
      steuerung.antwortet("Antwort auf die zweite Frage.");
      await vi.advanceTimersByTimeAsync(0);
      expect(leiste.zustand().verarbeitet).toBe(false);
      expect(api.gesprochen).toEqual(["Antwort auf die zweite Frage."]);
      leiste.zerstoere();
      await live.aus();
    } finally {
      vi.useRealTimers();
    }
  });

  it("#3049: surfaces TTS failure in live Kette mode and leaves verarbeitet cleared", async () => {
    const api = stimme();
    api.fehlt = true;
    const steuerung = tutor();
    const live = neuerLive(api, (text) => {
      steuerung.fragt(text);
      return true;
    });
    const leiste = neueLeiste({ api, live, aufnahme: neueAufnahme(mikrofon()), steuerung });
    await live.ein();

    api.hoert({ art: "gehoert", text: "Was ist ein Feld?" });
    steuerung.antwortet("Ein Feld ordnet jedem Punkt einen Wert zu.");
    await vi.waitFor(() =>
      expect(live.zustand().fehler).toBe("Für die Stimme fehlt eine Verbindung zu ElevenLabs."),
    );
    expect(live.zustand().an).toBe(true);
    expect(leiste.zustand().verarbeitet).toBe(false);
    leiste.zerstoere();
    await live.aus();
  });

  it("#3049: speaks the background announcement (or keeps waiting acknowledgement) when a question moves to BG2", async () => {
    vi.useFakeTimers();
    try {
      const api = stimme();
      let beendeBg!: (v: Awaited<ReturnType<FreiApi["vorbereiten"]>>) => void;
      const frei = new FreiSteuerung({
        stand: async () => ({ bereit: true, grund: null, budget: null, verlauf: [], laeuft: false }),
        frage: async () => ({ text: "", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] }),
        hintergrundAnsage: async () => "Ich bereite das vor, einen Moment.",
        vorbereiten: () => new Promise((r) => (beendeBg = r)),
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
      });
      await frei.lade();
      const live = neuerLive(api, (text) => {
        void frei.frage(text, { ansicht: "heute", fach: null, blatt: null });
        return true;
      });
      const leiste = neueLeiste({ api, live, aufnahme: neueAufnahme(mikrofon()), steuerung: frei });
      await live.ein();

      api.hoert({ art: "gehoert", text: "Erkläre den Satz von Gauß ausführlich." });
      await vi.advanceTimersByTimeAsync(0);
      expect(frei.zustand().hintergrund).toBeTruthy();

      await vi.advanceTimersByTimeAsync(8000);
      expect(api.gesprochen.length).toBeGreaterThan(0);
      expect(api.gesprochen).toEqual(["Ich bereite das vor, einen Moment."]);
      expect(leiste.zustand().verarbeitet).toBe(false);

      beendeBg({ text: "Fertig.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] });
      await vi.advanceTimersByTimeAsync(0);
      leiste.zerstoere();
      await live.aus();
    } finally {
      vi.useRealTimers();
    }
  });

  it("#3049: preserves seitMs on the first spoken sentence when an answer is only spoken at turn end", async () => {
    vi.useFakeTimers();
    try {
      const api = stimme();
      const steuerung = tutor();
      const live = neuerLive(api, (text) => {
        steuerung.fragt(text);
        return true;
      });
      const leiste = neueLeiste({ api, live, aufnahme: neueAufnahme(mikrofon()), steuerung });
      await live.ein();

      api.hoert({ art: "gehoert", text: "Was ist ein Fluss?" });
      vi.advanceTimersByTime(500);
      steuerung.antwortet("Ein Fluss geht durch eine Fläche.");
      await vi.advanceTimersByTimeAsync(0);

      expect(api.gesprochen).toEqual(["Ein Fluss geht durch eine Fläche."]);
      expect(api.sprich).toHaveBeenCalledTimes(1);
      expect(api.sprich.mock.calls[0]).toEqual(["Ein Fluss geht durch eine Fläche.", 500]);

      api.fertig();
      await vi.advanceTimersByTimeAsync(0);
      leiste.zerstoere();
      await live.aus();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("headphone disconnect safety (FB3064)", () => {
  beforeEach(() => {
    tauriEvents.handlers.clear();
    tauriEvents.unlisten.mockClear();
  });

  const feuereTrennung = async () => {
    await vi.waitFor(() => expect(tauriEvents.handlers.has(AUSGABE_GETRENNT_EREIGNIS)).toBe(true));
    tauriEvents.handlers.get(AUSGABE_GETRENNT_EREIGNIS)?.();
  };

  it("stops active TTS and turns Vorlesen off with a notice on native ausgabe-getrennt event", async () => {
    const { api, steuerung, leiste } = baue();
    try {
      leiste.schalteVorlesen();
      steuerung.fragt("Erkläre Gauß.");
      steuerung.schreibt("Das Feld geht nach außen. Und weiter");
      await Promise.resolve();
      expect(api.gesprochen).toEqual(["Das Feld geht nach außen."]);
      expect(chat.zustand().stimme).toBe("spricht");

      await feuereTrennung();
      expect(leiste.zustand().vorlesen).toBe(false);
      expect(api.still).toHaveBeenCalled();
      expect(localStorage.getItem(VORLESEN_KEY)).toBe("aus");
      expect(leiste.zustand().hinweis).toBe(AUSGABE_GETRENNT);
      expect(chat.zustand().stimme).toBeNull();

      // Next tutor reply must NOT start speaking over the built-in speakers.
      api.gesprochen.length = 0;
      steuerung.antwortet("Ein zweiter Satz über Lautsprecher.");
      await Promise.resolve();
      expect(api.gesprochen).toEqual([]);

      leiste.vergissHinweis();
      expect(leiste.zustand().hinweis).toBeNull();
    } finally {
      leiste.zerstoere();
    }
    expect(tauriEvents.unlisten).toHaveBeenCalledWith(AUSGABE_GETRENNT_EREIGNIS);
  });

  it("stops active live tutor mode on native ausgabe-getrennt event", async () => {
    const { api, live, leiste } = baue();
    try {
      await live.ein();
      expect(live.zustand().an).toBe(true);

      await feuereTrennung();
      await vi.waitFor(() => expect(live.zustand().an).toBe(false));
      expect(api.stopp).toHaveBeenCalled();
      expect(api.still).toHaveBeenCalled();
      expect(leiste.zustand().hinweis).toBe(AUSGABE_GETRENNT);
    } finally {
      leiste.zerstoere();
    }
  });

  it("stays quiet when no TTS or live session is active on ausgabe-getrennt", async () => {
    const { api, leiste } = baue();
    try {
      await feuereTrennung();
      expect(leiste.zustand().hinweis).toBeNull();
      expect(api.still).not.toHaveBeenCalled();
    } finally {
      leiste.zerstoere();
    }
  });
});

describe("identical follow-up questions and BG2 completion TTS", () => {
  it("recognizes an identical follow-up question via zugId and resets spoken/aborted state", async () => {
    const api = stimme();
    let zug = 0;
    const loeser: ((v: Awaited<ReturnType<FreiApi["frage"]>>) => void)[] = [];
    const stuecke: ((t: string) => void)[] = [];
    const frei = new FreiSteuerung({
      stand: async () => ({ bereit: true, grund: null, budget: null, verlauf: [], laeuft: false }),
      frage: (_f, _k, stueck) => {
        zug++;
        stuecke.push(stueck);
        return new Promise((r) => loeser.push(r));
      },
      hintergrundAnsage: async () => null,
      vorbereiten: async () => ({ text: "", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] }),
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
    });
    await frei.lade();
    const live = neuerLive(api, () => true);
    const leiste = neueLeiste({ api, live, aufnahme: neueAufnahme(mikrofon()), steuerung: frei });
    try {
      leiste.schalteVorlesen();

      // First turn with "Weiter." streams a sentence and gets interrupted via schweige().
      const p1 = frei.frage("Weiter.", { ansicht: "heute", fach: null, blatt: null });
      await new Promise((r) => setTimeout(r, 0));
      stuecke[0]("Erster Satz der ersten Runde. Zweiter");
      await Promise.resolve();
      expect(api.gesprochen).toEqual(["Erster Satz der ersten Runde."]);
      leiste.schweige();
      await Promise.resolve();

      // Identical follow-up "Weiter." starts while first turn is still running -> must get fresh TTS round.
      const p2 = frei.frage("Weiter.", { ansicht: "heute", fach: null, blatt: null });
      await new Promise((r) => setTimeout(r, 0));
      expect(zug).toBe(2);
      stuecke[1]("Erster Satz der zweiten Runde. Weiter");
      await Promise.resolve();
      expect(api.gesprochen).toEqual(["Erster Satz der ersten Runde.", "Erster Satz der zweiten Runde."]);

      loeser[0]({ text: "Alt.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] });
      loeser[1]({ text: "Erster Satz der zweiten Runde. Schluss.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] });
      await Promise.all([p1, p2]);
    } finally {
      leiste.zerstoere();
    }
  });

  it("reads finished BG2 answers aloud once vorbereiten resolves (after announcement finished)", async () => {
    const api = stimme();
    let beendeBg!: (v: Awaited<ReturnType<FreiApi["vorbereiten"]>>) => void;
    const verlauf: { frage: string; antwort: string }[] = [];
    const frei = new FreiSteuerung({
      stand: async () => ({ bereit: true, grund: null, budget: null, verlauf: [...verlauf], laeuft: false }),
      frage: async () => ({ text: "", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] }),
      hintergrundAnsage: async () => "Ich bereite das vor, einen Moment.",
      vorbereiten: () => new Promise((r) => (beendeBg = r)),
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
    });
    await frei.lade();
    const live = neuerLive(api, (text) => {
      void frei.frage(text, { ansicht: "heute", fach: null, blatt: null });
      return true;
    });
    const leiste = neueLeiste({ api, live, aufnahme: neueAufnahme(mikrofon()), steuerung: frei });
    try {
      await live.ein();

      api.hoert({ art: "gehoert", text: "Erkläre den Satz von Gauß ausführlich." });
      await new Promise((r) => setTimeout(r, 0));
      expect(api.gesprochen).toEqual(["Ich bereite das vor, einen Moment."]);

      // Announcement finishes playing before BG2 completes.
      api.fertig();
      await new Promise((r) => setTimeout(r, 0));

      // BG2 finishes -> finished answer must be read aloud.
      verlauf.push(
        { frage: "Erkläre den Satz von Gauß ausführlich.", antwort: "Ich bereite das vor, einen Moment." },
        { frage: "Fertig: Erkläre den Satz von Gauß ausführlich.", antwort: "Der Fluss entspricht der eingeschlossenen Ladung." },
      );
      beendeBg({
        text: "Der Fluss entspricht der eingeschlossenen Ladung.",
        abgelehnt: false,
        kosten_usd: 0,
        warnungen: [],
        karten: [],
        vorhaben: [],
      });
      await vi.waitFor(() =>
        expect(api.gesprochen).toEqual([
          "Ich bereite das vor, einen Moment.",
          "Der Fluss entspricht der eingeschlossenen Ladung.",
        ]),
      );
      api.fertig();
    } finally {
      leiste.zerstoere();
      await live.aus();
    }
  });
});
