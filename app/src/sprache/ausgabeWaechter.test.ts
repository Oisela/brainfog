// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import {
  ausgabeGeaendert,
  starteAusgabeWaechter,
  type AudioGeraetInfo,
  type MediaDevicesLike,
} from "./ausgabeWaechter";

function fakeMediaDevices(initial: AudioGeraetInfo[]) {
  let liste = initial;
  let wirft = false;
  const hoerer = new Set<() => void>();
  const media: MediaDevicesLike & {
    setze: (neu: AudioGeraetInfo[]) => void;
    fehler: (an: boolean) => void;
    feuere: () => void;
    anzahlHoerer: () => number;
  } = {
    enumerateDevices: vi.fn(async () => {
      if (wirft) throw new Error("Geräteliste nicht lesbar");
      return liste;
    }),
    addEventListener: vi.fn((art: string, cb: () => void) => {
      if (art === "devicechange") hoerer.add(cb);
    }),
    removeEventListener: vi.fn((art: string, cb: () => void) => {
      if (art === "devicechange") hoerer.delete(cb);
    }),
    setze(neu) {
      liste = neu;
    },
    fehler(an) {
      wirft = an;
    },
    feuere() {
      for (const cb of [...hoerer]) cb();
    },
    anzahlHoerer: () => hoerer.size,
  };
  return media;
}

const LAUTSPRECHER: AudioGeraetInfo = {
  deviceId: "speaker-1",
  kind: "audiooutput",
  label: "Built-in Speakers",
  groupId: "g-sys",
};
const KOPFHOERER: AudioGeraetInfo = {
  deviceId: "bt-1",
  kind: "audiooutput",
  label: "Bluetooth Kopfhörer",
  groupId: "g-bt",
};
const MIKRO: AudioGeraetInfo = {
  deviceId: "mic-1",
  kind: "audioinput",
  label: "USB Mikrofon",
  groupId: "g-mic",
};

describe("ausgabeGeaendert", () => {
  it("detects removal of an audiooutput device", () => {
    expect(ausgabeGeaendert([LAUTSPRECHER, KOPFHOERER], [LAUTSPRECHER])).toBe(true);
    expect(ausgabeGeaendert([KOPFHOERER], [])).toBe(true);
  });

  it("ignores adding an audiooutput or audioinput device", () => {
    expect(ausgabeGeaendert([LAUTSPRECHER], [LAUTSPRECHER, KOPFHOERER])).toBe(false);
    expect(ausgabeGeaendert([LAUTSPRECHER], [LAUTSPRECHER, MIKRO])).toBe(false);
    expect(ausgabeGeaendert([LAUTSPRECHER, MIKRO], [LAUTSPRECHER])).toBe(false);
  });

  it("returns false when output devices are unchanged or both empty", () => {
    expect(ausgabeGeaendert([LAUTSPRECHER, KOPFHOERER], [LAUTSPRECHER, KOPFHOERER])).toBe(false);
    expect(ausgabeGeaendert([], [])).toBe(false);
  });

  it("detects default output switch by label or groupId", () => {
    const defHp: AudioGeraetInfo = { deviceId: "default", kind: "audiooutput", label: "Kopfhörer", groupId: "g-bt" };
    const defSpk: AudioGeraetInfo = { deviceId: "default", kind: "audiooutput", label: "Lautsprecher", groupId: "g-sys" };
    expect(ausgabeGeaendert([defHp], [defSpk])).toBe(true);

    const defSameGroup: AudioGeraetInfo = { deviceId: "default", kind: "audiooutput", label: "", groupId: "g-bt" };
    const defOtherGroup: AudioGeraetInfo = { deviceId: "default", kind: "audiooutput", label: "", groupId: "g-sys" };
    expect(ausgabeGeaendert([defSameGroup], [defOtherGroup])).toBe(true);
    expect(ausgabeGeaendert([defHp], [defHp])).toBe(false);
  });

  it("detects removal even when deviceId is empty by comparing labels", () => {
    const a: AudioGeraetInfo = { deviceId: "", kind: "audiooutput", label: "Lautsprecher" };
    const b: AudioGeraetInfo = { deviceId: "", kind: "audiooutput", label: "Kopfhörer" };
    expect(ausgabeGeaendert([a, b], [a])).toBe(true);
    expect(ausgabeGeaendert([a], [a, b])).toBe(false);
  });
});

describe("starteAusgabeWaechter", () => {
  it("calls onTrennung when an audiooutput device disappears on devicechange", async () => {
    const media = fakeMediaDevices([LAUTSPRECHER, KOPFHOERER]);
    const onTrennung = vi.fn();
    const stopp = starteAusgabeWaechter(onTrennung, media);
    await vi.waitFor(() => expect(media.enumerateDevices).toHaveBeenCalledTimes(1));

    media.setze([LAUTSPRECHER]);
    media.feuere();
    await vi.waitFor(() => expect(onTrennung).toHaveBeenCalledTimes(1));
    stopp();
    expect(media.anzahlHoerer()).toBe(0);
  });

  it("does not call onTrennung when only a new audiooutput device is added", async () => {
    const media = fakeMediaDevices([LAUTSPRECHER]);
    const onTrennung = vi.fn();
    const stopp = starteAusgabeWaechter(onTrennung, media);
    await vi.waitFor(() => expect(media.enumerateDevices).toHaveBeenCalledTimes(1));

    media.setze([LAUTSPRECHER, KOPFHOERER]);
    media.feuere();
    await vi.waitFor(() => expect(media.enumerateDevices).toHaveBeenCalledTimes(2));
    expect(onTrennung).not.toHaveBeenCalled();

    // Disconnecting the newly added headphones afterwards must trigger onTrennung.
    media.setze([LAUTSPRECHER]);
    media.feuere();
    await vi.waitFor(() => expect(onTrennung).toHaveBeenCalledTimes(1));
    stopp();
  });

  it("calls onTrennung when default output switches on devicechange", async () => {
    const media = fakeMediaDevices([
      { deviceId: "default", kind: "audiooutput", label: "Bluetooth Headset", groupId: "g-bt" },
    ]);
    const onTrennung = vi.fn();
    const stopp = starteAusgabeWaechter(onTrennung, media);
    await vi.waitFor(() => expect(media.enumerateDevices).toHaveBeenCalledTimes(1));

    media.setze([
      { deviceId: "default", kind: "audiooutput", label: "Built-in Audio", groupId: "g-sys" },
    ]);
    media.feuere();
    await vi.waitFor(() => expect(onTrennung).toHaveBeenCalledTimes(1));
    stopp();
  });

  it("fails safe and calls onTrennung when enumerateDevices throws on devicechange", async () => {
    const media = fakeMediaDevices([LAUTSPRECHER, KOPFHOERER]);
    const onTrennung = vi.fn();
    const stopp = starteAusgabeWaechter(onTrennung, media);
    await vi.waitFor(() => expect(media.enumerateDevices).toHaveBeenCalledTimes(1));

    media.fehler(true);
    media.feuere();
    await vi.waitFor(() => expect(onTrennung).toHaveBeenCalledTimes(1));
    stopp();
  });

  it("ignores late devicechange events after cleanup", async () => {
    const media = fakeMediaDevices([LAUTSPRECHER, KOPFHOERER]);
    const onTrennung = vi.fn();
    const stopp = starteAusgabeWaechter(onTrennung, media);
    await vi.waitFor(() => expect(media.enumerateDevices).toHaveBeenCalledTimes(1));

    stopp();
    media.setze([LAUTSPRECHER]);
    media.feuere();
    await Promise.resolve();
    expect(onTrennung).not.toHaveBeenCalled();
  });

  it("no-ops safely when mediaDevices is absent", () => {
    const onTrennung = vi.fn();
    const stopp = starteAusgabeWaechter(onTrennung, null);
    expect(() => stopp()).not.toThrow();
    expect(onTrennung).not.toHaveBeenCalled();
  });
});
