import { describe, expect, it, vi } from "vitest";
import {
  minute,
  sekundeAusZeitmarke,
  spieleStelle,
  sprungStelle,
  zeitmarkeLabel,
  type Spieler,
} from "./stelle";

function fake() {
  const f: Record<string, () => void> = {};
  const s = {
    currentTime: 0,
    src: "",
    play: vi.fn(() => Promise.resolve()),
    pause: vi.fn(),
    addEventListener: (art: string, g: () => void) => {
      f[art] = g;
    },
  } as unknown as Spieler & {
    play: ReturnType<typeof vi.fn>;
    pause: ReturnType<typeof vi.fn>;
  };
  return { s, f };
}

describe("spieleStelle", () => {
  it("starts at the second and stops at the end of the place, once", () => {
    const { s, f } = fake();
    spieleStelle("a.flac", 1270, 1360, () => s);
    expect(s.currentTime).toBe(1270);
    expect(s.play).toHaveBeenCalledTimes(1);
    s.currentTime = 1300;
    f.timeupdate();
    expect(s.pause).not.toHaveBeenCalled();
    s.currentTime = 1361;
    f.timeupdate();
    f.timeupdate();
    expect(s.pause).toHaveBeenCalledTimes(1);
  });

  it("can be stopped by the next place and when the file ends", () => {
    const { s, f } = fake();
    const lauf = spieleStelle("a.flac", 0, 60, () => s);
    lauf.stopp();
    lauf.stopp();
    f.ended();
    expect(s.pause).toHaveBeenCalledTimes(1);
  });

  it("stops when playing is refused", async () => {
    const { s } = fake();
    s.play.mockRejectedValue(new Error("nein"));
    spieleStelle("a.flac", 0, 60, () => s);
    await Promise.resolve();
    await Promise.resolve();
    expect(s.pause).toHaveBeenCalled();
  });
});

describe("minute", () => {
  it("writes h:mm:ss", () => {
    expect(minute(0)).toBe("0:00:00");
    expect(minute(3725)).toBe("1:02:05");
  });
});

describe("Zeitmarken (FL10A)", () => {
  it("formats exact millisecond timestamps and falls back to seconds", () => {
    expect(zeitmarkeLabel({ sekunde: 125 })).toBe("0:02:05");
    expect(zeitmarkeLabel({ sekunde: 125, ton_ms: 125_000 })).toBe("0:02:05");
    expect(zeitmarkeLabel({ sekunde: 125, ton_ms: 125_400 })).toBe("0:02:05.400");
    expect(zeitmarkeLabel({ sekunde: 0, ton_ms: 0 })).toBe("0:00:00");
    expect(zeitmarkeLabel({ sekunde: 0, ton_ms: -10 })).toBe("");
  });

  it("returns the exact jump target and rejects negative or out-of-range times", () => {
    expect(sekundeAusZeitmarke({ sekunde: 10, ton_ms: 10_250 })).toBe(10.25);
    expect(sekundeAusZeitmarke({ sekunde: 10, ton_ms: 0 })).toBe(0);
    expect(sekundeAusZeitmarke({ sekunde: 10, ton_ms: -1 })).toBeNull();
    expect(sekundeAusZeitmarke({ sekunde: 10, ton_ms: 10.5 })).toBeNull();
    expect(sekundeAusZeitmarke({ sekunde: 10, ton_ms: Number.NaN })).toBeNull();
    expect(sekundeAusZeitmarke({ sekunde: -5 })).toBeNull();

    expect(sprungStelle({ sekunde: 125, ton_ms: 125_400 }, 3600)).toEqual({
      von: 125.4,
      bis: 185.4,
    });
    expect(sprungStelle({ sekunde: 590 }, 600)).toEqual({ von: 590, bis: 600 });
    expect(sprungStelle({ sekunde: 0, ton_ms: 0 }, 0)).toEqual({ von: 0, bis: 60 });
    expect(sprungStelle({ sekunde: 601 }, 600)).toBeNull();
    expect(sprungStelle({ sekunde: 10, ton_ms: -500 }, 600)).toBeNull();
    expect(sprungStelle({ sekunde: 10 }, -1)).toBeNull();
  });

  it("jumps the player to the exact millisecond when playing a linked marker", () => {
    const { s } = fake();
    const sprung = sprungStelle({ sekunde: 125, ton_ms: 125_400 }, 3600)!;
    spieleStelle("a.flac", sprung.von, sprung.bis, () => s);
    expect(s.currentTime).toBe(125.4);
  });
});
