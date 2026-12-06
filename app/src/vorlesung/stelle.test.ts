import { describe, expect, it, vi } from "vitest";
import { minute, spieleStelle, type Spieler } from "./stelle";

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
