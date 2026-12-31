// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chat, meldeSprecher, spricht } from "../brett/chat";
import {
  AUS_NACH_STILLE,
  LIVE_REGELN_KEY,
  MAX_WARTENDE_FRAGE_ZEICHEN,
  QUITTUNG_KEY,
  QUITTUNGEN,
  QUITTUNG_NACH_MS,
  gemerkteRegeln,
  gemerkterGespraechsweg,
  merkeGespraechsweg,
  merkeRegeln,
  neuerLive,
  stimmeSprecher,
  type LiveApi,
  type LiveMeldung,
} from "./live";

/** The shell without microphone and speakers: `hoert` plays what the ear would report. */
function attrappe() {
  const a = {
    hoert: (_m: LiveMeldung) => {},
    gesprochen: [] as string[],
    fertig: () => {},
    start: vi.fn(async (_r: unknown, melde: (m: LiveMeldung) => void) => {
      a.hoert = melde;
    }),
    stopp: vi.fn(async () => {}),
    still: vi.fn(async () => {
      a.fertig();
    }),
    sprich: vi.fn(
      (satz: string, _seitMs?: number) =>
        new Promise<void>((ja) => {
          a.gesprochen.push(satz);
          a.fertig = ja;
        }),
    ),
  };
  return a satisfies LiveApi;
}

const RUHE = { satz: null, frage: null, angehalten: false, spielt: null, weiter: null, stimme: null };

beforeEach(() => {
  localStorage.clear();
  chat.setze(RUHE);
});
afterEach(() => {
  meldeSprecher(null);
  chat.setze(RUHE);
});

describe("the live mode", () => {
  it("keeps the chain as default and speaks the answers after Gemini fell back", async () => {
    expect(gemerkterGespraechsweg()).toBe("kette");
    const chainApi = attrappe();
    const chainLive = neuerLive(chainApi, () => true);
    await chainLive.ein();
    expect(chainApi.start).toHaveBeenCalledWith(null, expect.any(Function), "kette");
    await chainLive.aus();

    merkeGespraechsweg("gemini_live");
    expect(gemerkterGespraechsweg()).toBe("gemini_live");
    const api = attrappe();
    const send = vi.fn(() => true);
    const live = neuerLive(api, send);
    await live.ein();
    expect(api.start).toHaveBeenCalledWith(null, expect.any(Function), "gemini_live");
    api.hoert({ art: "teil", text: "Wie viel?" });
    expect(send).not.toHaveBeenCalled();
    const ansage = "Weiter mit der Spracherkennung auf diesem Gerät.";
    api.hoert({ art: "hinweis", text: ansage });
    expect(live.zustand().hinweis).toBe(ansage);
    api.hoert({ art: "gehoert", text: "Zweite Frage" });
    expect(send).toHaveBeenCalledExactlyOnceWith("Zweite Frage");
    // The answer of the fallback is spoken while live is on, not only after it was switched off.
    void spricht("Die Antwort.");
    await Promise.resolve();
    expect(api.gesprochen).toEqual(["Die Antwort."]);
    await live.aus();
  });

  it("speaks the steps of the whiteboard and the step waits until the sentence is said", async () => {
    const api = attrappe();
    const live = neuerLive(api, () => true);
    await live.ein();
    expect(chat.zustand().stimme).toBe("hoert");
    let gesagt = false;
    const schritt = spricht("Das Feld zeigt nach außen.").then(() => (gesagt = true));
    await Promise.resolve();
    expect(api.gesprochen).toEqual(["Das Feld zeigt nach außen."]);
    expect(chat.zustand().stimme).toBe("spricht");
    expect(gesagt).toBe(false);
    api.fertig();
    await schritt;
    expect(chat.zustand().stimme).toBe("hoert");
  });

  it("stops the voice when the step is cut off", async () => {
    const api = attrappe();
    const live = neuerLive(api, () => true);
    await live.ein();
    const ende = new AbortController();
    void spricht("Ein langer Satz.", ende.signal);
    await Promise.resolve();
    ende.abort();
    expect(api.still).toHaveBeenCalled();
  });

  it("halts the whiteboard when he talks in and sends what he said", async () => {
    const api = attrappe();
    const gesendet: string[] = [];
    const live = neuerLive(api, (t) => (gesendet.push(t), true));
    await live.ein({ geduld: "geduldig", woerter: ["weil"], aus_nach_s: 60 });
    expect(api.start.mock.calls[0][0]).toEqual({ geduld: "geduldig", woerter: ["weil"], aus_nach_s: 60 });
    chat.setze({ spielt: { brett: "b", block: "k", kachel: "1" } });
    api.hoert({ art: "beginnt" });
    expect(chat.zustand().angehalten).toBe(true);
    expect(chat.zustand().stimme).toBe("nimmt_auf");
    api.hoert({ art: "gehoert", text: "Warum zeigt es nach außen?" });
    expect(gesendet).toEqual(["Warum zeigt es nach außen?"]);
    expect(chat.zustand().stimme).toBe("hoert");
    // The question in between takes over from here and lets the board go on after the answer.
    expect(chat.zustand().angehalten).toBe(true);
  });

  it("lets the whiteboard go on when it was only noise", async () => {
    const api = attrappe();
    const live = neuerLive(api, () => true);
    await live.ein();
    chat.setze({ spielt: { brett: "b", block: "k", kachel: "1" } });
    api.hoert({ art: "beginnt" });
    api.hoert({ art: "nichts" });
    expect(chat.zustand().angehalten).toBe(false);
  });

  it("never lets go of a pause it did not make", async () => {
    const api = attrappe();
    const live = neuerLive(api, () => true);
    await live.ein();
    chat.setze({ angehalten: true });
    api.hoert({ art: "beginnt" });
    api.hoert({ art: "nichts" });
    expect(chat.zustand().angehalten).toBe(true);
  });

  it("starts the set way again after the silence switched it off (LW1)", async () => {
    merkeGespraechsweg("gemini_live");
    const api = attrappe();
    const live = neuerLive(api, () => true);
    await live.ein();
    api.hoert({ art: "aus" });
    expect(live.zustand().hinweis).toBe(AUS_NACH_STILLE);
    await live.ein();
    expect(api.start).toHaveBeenLastCalledWith(null, expect.any(Function), "gemini_live");
    expect(live.zustand().hinweis).toBe(null);
  });

  it("goes off after the silence and says why", async () => {
    const api = attrappe();
    const live = neuerLive(api, () => true);
    await live.ein();
    api.hoert({ art: "aus" });
    expect(live.zustand()).toEqual({ an: false, grund: "stille", teil: null, hinweis: AUS_NACH_STILLE, fehler: null });
    expect(chat.zustand().stimme).toBe(null);
    // Without the voice a step waits for its reading time again.
    const ende = new AbortController();
    ende.abort();
    void spricht("Noch ein Satz.", ende.signal);
    expect(api.sprich).not.toHaveBeenCalled();
  });

  it("goes off by the button and tells the shell", async () => {
    const api = attrappe();
    const live = neuerLive(api, () => true);
    await live.ein();
    await live.aus();
    expect(api.stopp).toHaveBeenCalled();
    expect(live.zustand()).toEqual({ an: false, grund: "knopf", teil: null, hinweis: null, fehler: null });
    api.hoert({ art: "gehoert", text: "zu spät" });
    expect(live.zustand().an).toBe(false);
  });

  it("says why it could not start and stays off", async () => {
    const api = attrappe();
    api.start.mockRejectedValueOnce("Das Sprachmodell fehlt.");
    const live = neuerLive(api, () => true);
    await live.ein();
    expect(live.zustand()).toEqual({
      an: false,
      grund: "fehler",
      teil: null,
      hinweis: null,
      fehler: "Das Sprachmodell fehlt.",
    });
    expect(chat.zustand().stimme).toBe(null);
  });

  it("closes a leaked stream when aus() runs while api.start() is still pending", async () => {
    let loeseStart!: () => void;
    const vorbereiten = vi.fn(async (_s: string[]) => {});
    const api = Object.assign(attrappe(), {
      start: vi.fn(() => new Promise<void>((r) => (loeseStart = r))),
      vorbereiten,
    });
    const live = neuerLive(api, () => true);

    const startLauf = live.ein();
    await live.aus();
    expect(api.stopp).toHaveBeenCalledTimes(1);
    expect(api.still).toHaveBeenCalledTimes(1);

    loeseStart();
    await startLauf;

    expect(live.zustand().an).toBe(false);
    expect(live.zustand().grund).toBe("knopf");
    expect(api.stopp).toHaveBeenCalledTimes(2);
    expect(vorbereiten).not.toHaveBeenCalled();
  });

  it("ignores a stale start() rejection after aus() already stopped the session", async () => {
    let scheitereStart!: (e: unknown) => void;
    const api = Object.assign(attrappe(), {
      start: vi.fn(() => new Promise<void>((_r, reject) => (scheitereStart = reject))),
    });
    const live = neuerLive(api, () => true);

    const startLauf = live.ein();
    await live.aus();

    scheitereStart("Mikrofon getrennt");
    await startLauf;

    expect(live.zustand()).toEqual({
      an: false,
      grund: "knopf",
      teil: null,
      hinweis: null,
      fehler: null,
    });
  });

  it("does not stop a newer active session when an older pending start() resolves late", async () => {
    let loeseStart1!: () => void;
    let aufruf = 0;
    const api = Object.assign(attrappe(), {
      start: vi.fn(() => {
        aufruf++;
        if (aufruf === 1) return new Promise<void>((r) => (loeseStart1 = r));
        return Promise.resolve();
      }),
    });
    const live = neuerLive(api, () => true);

    const start1 = live.ein();
    await live.aus();
    expect(api.stopp).toHaveBeenCalledTimes(1);

    await live.ein();
    expect(live.zustand().an).toBe(true);

    loeseStart1();
    await start1;

    expect(live.zustand().an).toBe(true);
    expect(api.stopp).toHaveBeenCalledTimes(1);
  });

  it("streams live partial text while speaking and shows a fallback notice", async () => {
    const api = attrappe();
    const live = neuerLive(api, () => true);
    await live.ein();
    api.hoert({ art: "beginnt" });
    api.hoert({ art: "teil", text: "Was ist ein" });
    expect(live.zustand().teil).toBe("Was ist ein");
    api.hoert({ art: "gehoert", text: "Was ist ein Feld?" });
    expect(live.zustand().teil).toBeNull();
    api.hoert({ art: "hinweis", text: "ElevenLabs Scribe nicht verfügbar (kein Schlüssel) – höre lokal." });
    expect(live.zustand().hinweis).toContain("höre lokal");
    expect(live.zustand().an).toBe(true);
  });

  it("says so when no tutor listens", async () => {
    const api = attrappe();
    const live = neuerLive(api, () => false);
    await live.ein();
    api.hoert({ art: "beginnt" });
    api.hoert({ art: "gehoert", text: "Hallo?" });
    expect(live.zustand().fehler).toBe("Der Tutor ist hier gerade nicht da.");
    expect(live.zustand().an).toBe(true);
  });

  it("remembers live rules as JSON and returns null when missing or broken", () => {
    expect(gemerkteRegeln()).toBeNull();
    localStorage.setItem(LIVE_REGELN_KEY, "{kaputt");
    expect(gemerkteRegeln()).toBeNull();
    localStorage.setItem(LIVE_REGELN_KEY, "[]");
    expect(gemerkteRegeln()).toBeNull();
    merkeRegeln({
      geduld: "geduldig",
      woerter: ["weil"],
      aus_nach_s: 60,
      unterbrechen: "leicht",
      unterbrechen_erlaubt: false,
    });
    expect(gemerkteRegeln()).toEqual({
      geduld: "geduldig",
      woerter: ["weil"],
      aus_nach_s: 60,
      unterbrechen: "leicht",
      unterbrechen_erlaubt: false,
    });
    localStorage.setItem(LIVE_REGELN_KEY, JSON.stringify({ unterbrechen: "laut", unterbrechen_erlaubt: "ja" }));
    expect(gemerkteRegeln()).toBeNull();
  });
});

describe("the acknowledgement while the tutor thinks (LF1)", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function bereit() {
    vi.useFakeTimers();
    // The same object: `start` hands its ear to it.
    const api = Object.assign(attrappe(), { vorbereiten: vi.fn(async (_s: string[]) => {}) });
    const live = neuerLive(api, () => true);
    await live.ein();
    return { api, live };
  }

  it("uses only neutral acknowledgements without question-specific phrasing", () => {
    expect(QUITTUNGEN.length).toBeGreaterThan(0);
    for (const q of QUITTUNGEN) {
      expect(q.trim().length).toBeGreaterThan(0);
      expect(q).not.toMatch(/gute\s+frage|good\s+question|\bfrage\b|\bquestion\b/i);
    }
  });

  it("comes only after the threshold, prepared at the start, and never twice the same in a row", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const { api } = await bereit();
    expect(api.vorbereiten).toHaveBeenCalledWith(QUITTUNGEN);
    api.hoert({ art: "gehoert", text: "Was ist der Fluss?" });
    vi.advanceTimersByTime(QUITTUNG_NACH_MS - 1);
    expect(api.gesprochen).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(api.gesprochen).toEqual([QUITTUNGEN[0]]);
    // The time since his sentence ended goes along, for the log.
    expect(api.sprich.mock.calls[0][1]).toBeGreaterThanOrEqual(QUITTUNG_NACH_MS);
    api.fertig();
    await vi.runAllTimersAsync();

    api.hoert({ art: "gehoert", text: "Und warum?" });
    vi.advanceTimersByTime(QUITTUNG_NACH_MS);
    expect(api.gesprochen).toEqual([QUITTUNGEN[0], QUITTUNGEN[1]]);
  });

  it("is left out when the answer comes first, and the answer's first sound is measured", async () => {
    const { api } = await bereit();
    api.hoert({ art: "gehoert", text: "Was ist der Fluss?" });
    vi.advanceTimersByTime(500);
    void spricht("Der Fluss geht durch die Fläche.");
    vi.advanceTimersByTime(2000);
    expect(api.gesprochen).toEqual(["Der Fluss geht durch die Fläche."]);
    expect(api.sprich.mock.calls[0][1]).toBe(500);
    api.fertig();
    await vi.runAllTimersAsync();
    void spricht("Der zweite Satz.");
    await vi.runAllTimersAsync();
    expect(api.sprich.mock.calls[1][1]).toBeUndefined();
  });

  it("is dropped when he talks on, and lets an answer play right behind it", async () => {
    const { api } = await bereit();
    api.hoert({ art: "gehoert", text: "Also" });
    vi.advanceTimersByTime(500);
    api.hoert({ art: "beginnt" });
    vi.advanceTimersByTime(2000);
    expect(api.gesprochen).toEqual([]);

    api.hoert({ art: "gehoert", text: "Also, was ist der Fluss?" });
    vi.advanceTimersByTime(QUITTUNG_NACH_MS);
    expect(api.gesprochen).toHaveLength(1);
    void spricht("Der Fluss geht durch die Fläche.");
    await vi.advanceTimersByTimeAsync(0);
    expect(api.gesprochen).toHaveLength(1);
    api.fertig();
    await vi.advanceTimersByTimeAsync(0);
    expect(api.gesprochen.at(-1)).toBe("Der Fluss geht durch die Fläche.");
  });

  it("stays silent when switched off", async () => {
    localStorage.setItem(QUITTUNG_KEY, "aus");
    const { api } = await bereit();
    expect(api.vorbereiten).not.toHaveBeenCalled();
    api.hoert({ art: "gehoert", text: "Was ist der Fluss?" });
    vi.advanceTimersByTime(5000);
    expect(api.gesprochen).toEqual([]);
  });

  it("waits more than 2.5s and plays at most one filler per running turn (#1997)", async () => {
    expect(QUITTUNG_NACH_MS).toBeGreaterThan(2500);
    vi.useFakeTimers();
    const api = attrappe();
    let denkt = false;
    const gesendet: string[] = [];
    const live = neuerLive(
      api,
      (t) => {
        gesendet.push(t);
        denkt = true;
        return true;
      },
      () => denkt,
      () => () => {},
    );
    await live.ein();
    api.hoert({ art: "gehoert", text: "Erklär mir den Oszillator." });
    vi.advanceTimersByTime(2500);
    expect(api.gesprochen).toEqual([]);
    vi.advanceTimersByTime(QUITTUNG_NACH_MS - 2500);
    expect(api.gesprochen).toHaveLength(1);
    // A brief hesitation while thinking must neither abort nor trigger a second filler.
    api.hoert({ art: "beginnt", text: "Äh.", pegel_db: -31 });
    api.hoert({ art: "gehoert", text: "Äh." });
    api.hoert({ art: "beginnt", text: "Nee.", pegel_db: -31 });
    api.hoert({ art: "gehoert", text: "Nee." });
    vi.advanceTimersByTime(5000);
    expect(gesendet).toEqual(["Erklär mir den Oszillator."]);
    expect(api.gesprochen).toHaveLength(1);
  });

  it("queues a substantive follow-up until the running turn finishes instead of aborting it (#1997)", async () => {
    const api = attrappe();
    let denkt = false;
    const hoerer = new Set<() => void>();
    const gesendet: string[] = [];
    const live = neuerLive(
      api,
      (t) => {
        gesendet.push(t);
        denkt = true;
        return true;
      },
      () => denkt,
      (f) => {
        hoerer.add(f);
        return () => hoerer.delete(f);
      },
    );
    await live.ein();
    api.hoert({ art: "gehoert", text: "Was ist ein Eigenzustand?" });
    expect(gesendet).toEqual(["Was ist ein Eigenzustand?"]);
    api.hoert({ art: "gehoert", text: "Und zeig bitte ein Beispiel." });
    expect(gesendet).toEqual(["Was ist ein Eigenzustand?"]);
    // Previous turn finishes -> queued follow-up flushes automatically.
    denkt = false;
    for (const f of hoerer) f();
    expect(gesendet).toEqual(["Was ist ein Eigenzustand?", "Und zeig bitte ein Beispiel."]);
  });

  it("#2640: rapid double barge-in aborts active acknowledgement and drops queued speech behind it", async () => {
    const { api } = await bereit();
    api.hoert({ art: "gehoert", text: "Was ist ein Feld?" });
    vi.advanceTimersByTime(QUITTUNG_NACH_MS);
    expect(api.gesprochen).toHaveLength(1);
    expect(chat.zustand().stimme).toBe("spricht");

    // An answer sentence queues right behind the running acknowledgement.
    const antwortLauf = spricht("Veraltete Antwort.");
    // Rapid double barge-in before the acknowledgement settles.
    api.hoert({ art: "beginnt" });
    api.hoert({ art: "beginnt" });
    await vi.runAllTimersAsync();
    await antwortLauf;

    expect(api.still).toHaveBeenCalledTimes(1);
    expect(api.gesprochen).toHaveLength(1);
    expect(api.gesprochen).not.toContain("Veraltete Antwort.");
    expect(chat.zustand().stimme).toBe("nimmt_auf");
  });

  it("#2640: stale settled speech promise never clobbers a newer speech turn's status", async () => {
    const loeser: (() => void)[] = [];
    const api = Object.assign(attrappe(), {
      sprich: vi.fn((satz: string) => {
        api.gesprochen.push(satz);
        return new Promise<void>((r) => loeser.push(r));
      }),
    });
    const sp = stimmeSprecher(api, () => "hoert");
    const ac1 = new AbortController();
    const p1 = sp("Alter Satz.", ac1.signal);
    ac1.abort();
    const p2 = sp("Neuer Satz.");
    expect(chat.zustand().stimme).toBe("spricht");

    // Old speech settles late: must not overwrite status of the newer speech.
    loeser[0]();
    await p1;
    expect(chat.zustand().stimme).toBe("spricht");

    // Newer speech settles: status transitions cleanly.
    loeser[1]();
    await p2;
    expect(chat.zustand().stimme).toBe("hoert");
  });

  it("#2640: caps queued follow-up utterances at MAX_WARTENDE_FRAGE_ZEICHEN and ignores stale channel events", async () => {
    const callbacks: ((m: LiveMeldung) => void)[] = [];
    const api = Object.assign(attrappe(), {
      start: vi.fn(async (_r: unknown, melde: (m: LiveMeldung) => void) => {
        callbacks.push(melde);
        api.hoert = melde;
      }),
    });
    let denkt = false;
    const hoerer = new Set<() => void>();
    const gesendet: string[] = [];
    const live = neuerLive(
      api,
      (t) => {
        gesendet.push(t);
        denkt = true;
        return true;
      },
      () => denkt,
      (f) => {
        hoerer.add(f);
        return () => hoerer.delete(f);
      },
    );
    await live.ein();
    const alterKanal = callbacks[0];
    await live.aus();
    await live.ein();

    // Events from the old channel must be ignored after restart.
    alterKanal({ art: "gehoert", text: "Alter Kanal" });
    expect(gesendet).toEqual([]);

    api.hoert({ art: "gehoert", text: "Erste Frage" });
    for (let i = 0; i < 60; i++) {
      api.hoert({ art: "gehoert", text: `Nachfrage-${i}-${"x".repeat(60)}` });
    }
    denkt = false;
    for (const f of hoerer) f();
    expect(gesendet).toHaveLength(2);
    expect(gesendet[1].length).toBeLessThanOrEqual(MAX_WARTENDE_FRAGE_ZEICHEN);
    expect(gesendet[1]).toContain("Nachfrage-59");
    await live.aus();
  });

  it("#3049: surfaces TTS failures in Kette mode once per cause without ending the session, and clears on recovery", async () => {
    vi.useFakeTimers();
    const fehlt = "Für die Stimme fehlt eine Verbindung zu ElevenLabs.";
    let scheitern = true;
    const api = Object.assign(attrappe(), {
      sprich: vi.fn((satz: string) => {
        if (scheitern) return Promise.reject(fehlt);
        api.gesprochen.push(satz);
        return Promise.resolve();
      }),
    });
    const live = neuerLive(api, () => true);
    await live.ein();

    const s1 = spricht("Erster Satz.");
    await vi.runAllTimersAsync();
    await expect(s1).resolves.toBeUndefined();
    expect(live.zustand().an).toBe(true);
    expect(live.zustand().fehler).toBe(fehlt);
    expect(chat.zustand().stimme).toBe("hoert");

    // Closing the notice suppresses repeats of the same cause until the voice recovers.
    live.vergissFehler();
    expect(live.zustand().fehler).toBeNull();
    const s2 = spricht("Zweiter Satz.");
    await vi.runAllTimersAsync();
    await expect(s2).resolves.toBeUndefined();
    expect(live.zustand().fehler).toBeNull();

    // Recovery resets deduplication so a future failure is reported again.
    scheitern = false;
    const s3 = spricht("Dritter Satz.");
    await vi.runAllTimersAsync();
    await s3;
    expect(api.gesprochen).toEqual(["Dritter Satz."]);
    scheitern = true;
    const s4 = spricht("Vierter Satz.");
    await vi.runAllTimersAsync();
    await expect(s4).resolves.toBeUndefined();
    expect(live.zustand().fehler).toBe(fehlt);

    // Working again clears the active TTS error automatically.
    scheitern = false;
    const s5 = spricht("Fünfter Satz.");
    await vi.runAllTimersAsync();
    await s5;
    expect(live.zustand().fehler).toBeNull();
    await live.aus();
  });

  it("#3049: ignores a stale TTS rejection from a stopped session after restarting live mode", async () => {
    vi.useFakeTimers();
    let lehneAb!: (e: unknown) => void;
    let aufruf = 0;
    const api = Object.assign(attrappe(), {
      sprich: vi.fn((satz: string) => {
        aufruf++;
        if (aufruf === 1) return new Promise<void>((_r, reject) => (lehneAb = reject));
        api.gesprochen.push(satz);
        return Promise.resolve();
      }),
    });
    const live = neuerLive(api, () => true);
    await live.ein();
    const alterSatz = spricht("Alter Satz.");
    await live.aus();
    await live.ein();

    lehneAb("Alte Verbindung getrennt.");
    await vi.runAllTimersAsync();
    await alterSatz;
    expect(live.zustand().an).toBe(true);
    expect(live.zustand().fehler).toBeNull();
    await live.aus();
  });

  it("#3049: cancels the acknowledgement timer when the turn fails or finishes before QUITTUNG_NACH_MS", async () => {
    vi.useFakeTimers();
    const api = attrappe();
    let denkt = false;
    const hoerer = new Set<() => void>();
    const live = neuerLive(
      api,
      () => {
        denkt = true;
        return true;
      },
      () => denkt,
      (f) => {
        hoerer.add(f);
        return () => hoerer.delete(f);
      },
    );
    await live.ein();

    api.hoert({ art: "gehoert", text: "Was ist ein Feld?" });
    vi.advanceTimersByTime(500);
    // Underlying tutor turn fails before the acknowledgement threshold.
    denkt = false;
    for (const f of hoerer) f();

    vi.advanceTimersByTime(QUITTUNG_NACH_MS + 1000);
    expect(api.gesprochen).toEqual([]);
    await live.aus();
  });

  it("#3049: keeps the acknowledgement timer when a turn moves to a new background run, and cancels it when failing during an existing one", async () => {
    vi.useFakeTimers();
    const api = attrappe();
    let denkt = false;
    let hintergrund: string | null = null;
    const hoerer = new Set<() => void>();
    const live = neuerLive(
      api,
      () => {
        denkt = true;
        return true;
      },
      () => denkt,
      (f) => {
        hoerer.add(f);
        return () => hoerer.delete(f);
      },
      () => hintergrund,
    );
    await live.ein();

    // First turn hands off into a new background preparation (bg-1): acknowledgement still fires.
    api.hoert({ art: "gehoert", text: "Große Frage" });
    vi.advanceTimersByTime(100);
    denkt = false;
    hintergrund = "bg-1";
    for (const f of hoerer) f();
    vi.advanceTimersByTime(QUITTUNG_NACH_MS);
    expect(api.gesprochen).toHaveLength(1);
    expect(QUITTUNGEN).toContain(api.gesprochen[0]);
    api.fertig();
    await vi.runAllTimersAsync();

    // Second turn fails while bg-1 was already running: acknowledgement must be cancelled.
    api.hoert({ art: "gehoert", text: "Kaputte Frage" });
    vi.advanceTimersByTime(500);
    denkt = false;
    for (const f of hoerer) f();
    vi.advanceTimersByTime(QUITTUNG_NACH_MS + 1000);
    expect(api.gesprochen).toHaveLength(1);
    await live.aus();
  });

  it("#3049: verwerfeTurn cancels acknowledgement, releases pause, and surfaces the reason while staying on", async () => {
    vi.useFakeTimers();
    const api = attrappe();
    const live = neuerLive(api, () => true);
    await live.ein();
    chat.setze({ spielt: { brett: "b", block: "k", kachel: "1" } });
    api.hoert({ art: "beginnt" });
    api.hoert({ art: "gehoert", text: "Hallo?" });
    expect(chat.zustand().angehalten).toBe(true);

    live.verwerfeTurn("Der Tutor ist gerade nicht bereit.");
    expect(live.zustand().an).toBe(true);
    expect(live.zustand().fehler).toBe("Der Tutor ist gerade nicht bereit.");
    expect(chat.zustand().angehalten).toBe(false);
    vi.advanceTimersByTime(QUITTUNG_NACH_MS + 1000);
    expect(api.gesprochen).toEqual([]);

    // Once the tutor answers again with a real spoken sentence, the stale reason clears.
    const antwort = spricht("Hier ist die Antwort.");
    await Promise.resolve();
    api.fertig();
    await vi.runAllTimersAsync();
    await antwort;
    expect(live.zustand().fehler).toBeNull();

    // A pause set by the user (not by live mode) is preserved across verwerfeTurn.
    chat.setze({ angehalten: true });
    api.hoert({ art: "beginnt" });
    api.hoert({ art: "gehoert", text: "Noch eine Frage?" });
    live.verwerfeTurn("Kein Guthaben mehr.");
    expect(chat.zustand().angehalten).toBe(true);
    expect(live.zustand().fehler).toBe("Kein Guthaben mehr.");
    await live.aus();
  });

  it("aborts the running turn on spoken Stopp instead of sending an LLM turn", async () => {
    vi.useFakeTimers();
    const api = attrappe();
    let denkt = false;
    const hoerer = new Set<() => void>();
    const gesendet: string[] = [];
    const abbrechen = vi.fn(() => {
      denkt = false;
      for (const f of hoerer) f();
    });
    const live = neuerLive(
      api,
      (t) => {
        gesendet.push(t);
        denkt = true;
        return true;
      },
      () => denkt,
      (f) => {
        hoerer.add(f);
        return () => hoerer.delete(f);
      },
      () => null,
      abbrechen,
    );
    await live.ein();

    chat.setze({ spielt: { brett: "b", block: "k", kachel: "1" }, angehalten: false });
    api.hoert({ art: "gehoert", text: "Erkläre mir die Maxwell-Gleichungen." });
    expect(gesendet).toEqual(["Erkläre mir die Maxwell-Gleichungen."]);

    // Queue a substantive follow-up, then interrupt with "Stopp." while the turn is still running.
    api.hoert({ art: "gehoert", text: "Und zeig noch ein Beispiel." });
    api.hoert({ art: "beginnt" });
    expect(chat.zustand().angehalten).toBe(true);
    api.hoert({ art: "gehoert", text: "Stopp." });

    expect(abbrechen).toHaveBeenCalledTimes(1);
    expect(gesendet).toEqual(["Erkläre mir die Maxwell-Gleichungen."]);
    expect(api.still).toHaveBeenCalled();
    expect(chat.zustand().angehalten).toBe(false);

    // No delayed acknowledgement and no flushed queued follow-up after spoken Stopp.
    vi.advanceTimersByTime(QUITTUNG_NACH_MS + 1000);
    expect(api.gesprochen).toEqual([]);
    expect(gesendet).toEqual(["Erkläre mir die Maxwell-Gleichungen."]);
    await live.aus();
  });
});
