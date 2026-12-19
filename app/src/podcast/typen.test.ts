import { describe, expect, it } from "vitest";
import {
  aktiverTurnIndex,
  berechneVorschauLokal,
  formatiereKosten,
  formatiereZeit,
  fortschrittProzent,
  type PodcastKapitel,
} from "./typen";

const kapitelBeispiel: PodcastKapitel[] = [
  {
    titel: "Einzelspalt",
    start_s: 0,
    ende_s: 20,
    turns: [
      {
        sprecher: "Frage",
        text: "Wann liegt ein Minimum vor?",
        start_s: 0,
        ende_s: 4,
        pause_nach_s: 7,
      },
      {
        sprecher: "Antwort",
        text: "Bei b mal sin alpha gleich n mal lambda.",
        start_s: 11,
        ende_s: 20,
      },
    ],
  },
];

describe("podcast helper logic", () => {
  it("formats durations cleanly", () => {
    expect(formatiereZeit(0)).toBe("0:00");
    expect(formatiereZeit(65)).toBe("1:05");
    expect(formatiereZeit(3661)).toBe("1:01:01");
    expect(formatiereZeit(-5)).toBe("0:00");
    expect(formatiereZeit(Number.NaN)).toBe("0:00");
  });

  it("formats costs cleanly", () => {
    expect(formatiereKosten(0)).toBe("0,00 $");
    expect(formatiereKosten(0.032)).toBe("0,03 $");
    expect(formatiereKosten(0.004)).toBe("< 0,01 $");
  });

  it("calculates progress percentage clamped to 0–100", () => {
    expect(fortschrittProzent(0, 0)).toBe(0);
    expect(fortschrittProzent(30, 120)).toBe(25);
    expect(fortschrittProzent(200, 120)).toBe(100);
    expect(fortschrittProzent(-10, 120)).toBe(0);
  });

  it("finds active transcript turn for playback position including pause window", () => {
    expect(aktiverTurnIndex(kapitelBeispiel, 0)).toEqual({ kapitel: 0, turn: 0 });
    expect(aktiverTurnIndex(kapitelBeispiel, 2.5)).toEqual({ kapitel: 0, turn: 0 });
    expect(aktiverTurnIndex(kapitelBeispiel, 8.0)).toEqual({ kapitel: 0, turn: 0 });
    expect(aktiverTurnIndex(kapitelBeispiel, 12.0)).toEqual({ kapitel: 0, turn: 1 });
    expect(aktiverTurnIndex(kapitelBeispiel, 99.0)).toEqual({ kapitel: 0, turn: 1 });
  });

  it("computes cost preview excluding drill silence from billed characters", () => {
    const gemini = berechneVorschauLokal(kapitelBeispiel, "gemini_tts");
    const el = berechneVorschauLokal(kapitelBeispiel, "eleven_labs");
    const zeichen =
      "Wann liegt ein Minimum vor?".length + "Bei b mal sin alpha gleich n mal lambda.".length;
    expect(gemini.zeichen).toBe(zeichen);
    expect(gemini.stille_s).toBe(7);
    expect(gemini.dauer_s).toBeCloseTo(zeichen / 15 + 7, 6);
    expect(el.kosten_usd).toBeGreaterThan(gemini.kosten_usd);
  });
});
