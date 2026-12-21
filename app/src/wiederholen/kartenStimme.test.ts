// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveApi, LiveMeldung } from "../sprache/live";
import { neueKartenStimme, type KartenStimmeApi, type StimmeKarte, type StimmeRunde, type Wort } from "./kartenStimme";

const karte = (n: number): StimmeKarte => ({
  id: `K${n}`,
  thema_titel: null,
  frage: `Frage ${n}?`,
  auftrag: "Sag es in einem Satz.",
  antwort: `Antwort ${n}.`,
});
const runde = (k: StimmeKarte | null, extra: Partial<StimmeRunde> = {}): StimmeRunde => ({
  sitzung: "S1",
  karte: k,
  uebrig: 0,
  am_bildschirm: 0,
  wirkung: null,
  ...extra,
});

/** The core with two cards; every call is noted. */
function kern(karten: StimmeKarte[]) {
  const offen = [...karten];
  const bewertet: [string, number][] = [];
  // The words as the core reads them (tested in Rust): here only the few of these tests.
  const woerter: Record<string, Wort> = {
    nochmal: { art: "note", note: 1 },
    gut: { art: "note", note: 3 },
    leicht: { art: "note", note: 4 },
    stopp: { art: "ende" },
  };
  const api: KartenStimmeApi = {
    wort: vi.fn(async (text) => woerter[text.toLowerCase()] ?? { art: "unklar" }),
    naechste: vi.fn(async (_s, beenden) =>
      beenden ? runde(null, { wirkung: { karten: bewertet.length, haelt_tage: 21, gewusst: bewertet.length, muehe: 0, nicht_gewusst: 0, hakte: [] } }) : runde(offen.shift() ?? null),
    ),
    bewerten: vi.fn(async (_s, k, note) => {
      bewertet.push([k, note]);
    }),
  };
  return { api, bewertet };
}

/** The shell without microphone and speakers: it says everything at once. */
function attrappe() {
  const a = {
    hoert: (_m: LiveMeldung) => {},
    gesprochen: [] as string[],
    start: vi.fn(async (_r: unknown, melde: (m: LiveMeldung) => void) => {
      a.hoert = melde;
    }),
    stopp: vi.fn(async () => {}),
    still: vi.fn(async () => {}),
    sprich: vi.fn(async (satz: string) => {
      a.gesprochen.push(satz);
    }),
  };
  return a satisfies LiveApi;
}

const tick = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

beforeEach(() => localStorage.clear());

describe("a round of cards by voice", () => {
  it("says the question, hears the answer, says the card's answer and writes the grade", async () => {
    const { api, bewertet } = kern([karte(1), karte(2)]);
    const ohr = attrappe();
    const tutor = { aus: vi.fn(async () => {}) };
    const k = neueKartenStimme(api, ohr, tutor);
    const lauf = k.schalte();
    await tick();
    expect(tutor.aus).toHaveBeenCalled();
    expect(ohr.start).toHaveBeenCalledWith(null, expect.any(Function), "kette");
    expect(ohr.gesprochen[0]).toBe("Frage 1? Sag es in einem Satz.");
    expect(k.zustand()).toMatchObject({ an: true, phase: "hoert", frage: "Frage 1?" });

    // His own try first: the answer is said only after it.
    expect(ohr.gesprochen.join(" ")).not.toContain("Antwort 1");
    ohr.hoert({ art: "gehoert", text: "Ich glaube, das ist so." });
    await tick();
    // The answer is read as an answer: only a bare call to stop would end the round.
    expect(api.wort).toHaveBeenCalledWith("Ich glaube, das ist so.", true);
    expect(ohr.gesprochen[1]).toContain("Antwort 1.");
    ohr.hoert({ art: "gehoert", text: "gut" });
    await tick();
    expect(bewertet).toEqual([["K1", 3]]);
    expect(ohr.gesprochen[2]).toBe("Frage 2? Sag es in einem Satz.");

    ohr.hoert({ art: "gehoert", text: "Weiß ich nicht." });
    await tick();
    ohr.hoert({ art: "gehoert", text: "nochmal" });
    await tick();
    await lauf;
    expect(bewertet).toEqual([["K1", 3], ["K2", 1]]);
    expect(api.naechste).toHaveBeenLastCalledWith("S1", true);
    expect(ohr.stopp).toHaveBeenCalled();
    expect(k.zustand()).toMatchObject({ an: false, phase: "aus" });
    expect(k.zustand().hinweis).toBeTruthy();
  });

  it("asks again for a grade it cannot read, then ends without writing one", async () => {
    const { api, bewertet } = kern([karte(1)]);
    const ohr = attrappe();
    const k = neueKartenStimme(api, ohr, { aus: async () => {} });
    const lauf = k.schalte();
    await tick();
    ohr.hoert({ art: "gehoert", text: "Das ist so." });
    await tick();
    for (let i = 0; i < 3; i++) {
      ohr.hoert({ art: "gehoert", text: "hmm" });
      await tick();
    }
    await lauf;
    expect(bewertet).toEqual([]);
    expect(ohr.gesprochen.filter((s) => s.startsWith("Das habe ich nicht verstanden"))).toHaveLength(3);
    expect(k.zustand().an).toBe(false);
  });

  it("ends at once on stop and says nothing about a card nobody graded", async () => {
    const { api, bewertet } = kern([karte(1), karte(2)]);
    const ohr = attrappe();
    const k = neueKartenStimme(api, ohr, { aus: async () => {} });
    const lauf = k.schalte();
    await tick();
    ohr.hoert({ art: "gehoert", text: "Stopp" });
    await tick();
    await lauf;
    expect(bewertet).toEqual([]);
    expect(api.naechste).toHaveBeenLastCalledWith("S1", true);
    expect(k.zustand().an).toBe(false);
  });

  it("ends by the button, closes the round and keeps what was graded", async () => {
    const { api, bewertet } = kern([karte(1), karte(2)]);
    const ohr = attrappe();
    const k = neueKartenStimme(api, ohr, { aus: async () => {} });
    const lauf = k.schalte();
    await tick();
    ohr.hoert({ art: "gehoert", text: "so" });
    await tick();
    ohr.hoert({ art: "gehoert", text: "leicht" });
    await tick();
    await k.schalte();
    await lauf;
    expect(bewertet).toEqual([["K1", 4]]);
    expect(api.naechste).toHaveBeenLastCalledWith("S1", true);
    expect(k.zustand().an).toBe(false);
  });

  it("says so when no card can be said, and opens no round", async () => {
    const { api } = kern([]);
    (api.naechste as ReturnType<typeof vi.fn>).mockImplementationOnce(async () => runde(null, { sitzung: null }));
    const ohr = attrappe();
    const k = neueKartenStimme(api, ohr, { aus: async () => {} });
    await k.schalte();
    expect(k.zustand().hinweis).toContain("Keine Karte");
    expect(api.naechste).toHaveBeenCalledTimes(1);
    expect(ohr.stopp).toHaveBeenCalled();
  });

  it("stops the voice when he starts to talk over it, and shows a failing ear", async () => {
    const { api } = kern([karte(1)]);
    const ohr = attrappe();
    let frei: () => void = () => {};
    ohr.sprich = vi.fn(
      (satz: string) =>
        new Promise<void>((ja) => {
          ohr.gesprochen.push(satz);
          frei = ja;
        }),
    ) as never;
    ohr.still = vi.fn(async () => frei()) as never;
    const k = neueKartenStimme(api, ohr, { aus: async () => {} });
    const lauf = k.schalte();
    await tick();
    ohr.hoert({ art: "beginnt" });
    await tick();
    expect(ohr.still).toHaveBeenCalled();
    expect(k.zustand().phase).toBe("hoert");
    ohr.hoert({ art: "fehler", text: "Kein Mikrofon." });
    await lauf;
    expect(k.zustand().fehler).toBe("Kein Mikrofon.");
    expect(k.zustand().an).toBe(false);
  });

  it("waits for pending cleanup on rapid stop and restart without stopping the new round", async () => {
    const { api } = kern([karte(1), karte(2)]);
    const origNaechste = api.naechste;
    let schliesseFrei: () => void = () => {};
    let ersterAbschluss = true;
    api.naechste = vi.fn(async (sitzung, beenden) => {
      if (beenden && ersterAbschluss) {
        ersterAbschluss = false;
        await new Promise<void>((ja) => {
          schliesseFrei = ja;
        });
      }
      return origNaechste(sitzung, beenden);
    });
    const ohr = attrappe();
    const k = neueKartenStimme(api, ohr, { aus: async () => {} });

    const lauf1 = k.schalte();
    await tick();
    expect(k.zustand()).toMatchObject({ an: true, phase: "hoert", frage: "Frage 1?" });

    // Rapid off -> on while round 1 is still waiting for api.naechste(..., true).
    await k.schalte();
    const lauf2 = k.schalte();
    await tick();
    expect(ohr.start).toHaveBeenCalledTimes(1);

    schliesseFrei();
    await lauf1;
    await tick();

    expect(k.zustand()).toMatchObject({ an: true, phase: "hoert", frage: "Frage 2?" });
    expect(ohr.start).toHaveBeenCalledTimes(2);
    expect(ohr.stopp).toHaveBeenCalledTimes(1);
    expect(ohr.stopp.mock.invocationCallOrder[0]).toBeLessThan(ohr.start.mock.invocationCallOrder[1]);

    await k.schalte();
    await lauf2;
    expect(k.zustand()).toMatchObject({ an: false, phase: "aus" });
  });

  it("stops cleanly without calling bewerten if naechste returns a card without a session id (#2622)", async () => {
    const { api } = kern([karte(1)]);
    (api.naechste as ReturnType<typeof vi.fn>).mockImplementationOnce(async () => runde(karte(1), { sitzung: null }));
    const ohr = attrappe();
    const k = neueKartenStimme(api, ohr, { aus: async () => {} });
    const lauf = k.schalte();
    await tick();
    ohr.hoert({ art: "gehoert", text: "Antwort." });
    await tick();
    ohr.hoert({ art: "gehoert", text: "gut" });
    await tick();
    await lauf;
    expect(api.bewerten).not.toHaveBeenCalled();
    expect(k.zustand()).toMatchObject({ an: false, phase: "aus", gemacht: 0 });
  });
});
