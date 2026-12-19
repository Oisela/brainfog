// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  LIVEBLICK_EINSTELLUNGEN_KEY,
  STANDARD_LIVEBLICK_EINSTELLUNGEN,
  ladeLiveBlickEinstellungen,
  parsePauseSekunden,
  speichereLiveBlickEinstellungen,
} from "./einstellungen";

describe("liveblick einstellungen", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it("returns defaults when nothing or broken JSON is stored", () => {
    expect(ladeLiveBlickEinstellungen()).toEqual(STANDARD_LIVEBLICK_EINSTELLUNGEN);
    localStorage.setItem(LIVEBLICK_EINSTELLUNGEN_KEY, "{kaputt");
    expect(ladeLiveBlickEinstellungen()).toEqual(STANDARD_LIVEBLICK_EINSTELLUNGEN);
    localStorage.setItem(LIVEBLICK_EINSTELLUNGEN_KEY, JSON.stringify(["nicht", "objekt"]));
    expect(ladeLiveBlickEinstellungen()).toEqual(STANDARD_LIVEBLICK_EINSTELLUNGEN);
  });

  it("persists valid settings and sanitizes invalid source or pause values", () => {
    speichereLiveBlickEinstellungen({ standardQuelle: "boox", pauseSekunden: 5 });
    expect(ladeLiveBlickEinstellungen()).toEqual({ standardQuelle: "boox", pauseSekunden: 5 });

    speichereLiveBlickEinstellungen({ pauseSekunden: 2 });
    expect(ladeLiveBlickEinstellungen()).toEqual({ standardQuelle: "boox", pauseSekunden: 2 });

    localStorage.setItem(
      LIVEBLICK_EINSTELLUNGEN_KEY,
      JSON.stringify({ standardQuelle: "unbekannt", pauseSekunden: 99 }),
    );
    expect(ladeLiveBlickEinstellungen()).toEqual({ standardQuelle: "blatt", pauseSekunden: 30 });

    localStorage.setItem(
      LIVEBLICK_EINSTELLUNGEN_KEY,
      JSON.stringify({ standardQuelle: null, pauseSekunden: 0 }),
    );
    expect(ladeLiveBlickEinstellungen()).toEqual({ standardQuelle: null, pauseSekunden: 1 });
  });

  it("parses whole pause seconds strictly in 1..30", () => {
    expect(parsePauseSekunden("1")).toBe(1);
    expect(parsePauseSekunden(" 12 ")).toBe(12);
    expect(parsePauseSekunden("30")).toBe(30);
    expect(parsePauseSekunden("0")).toBeNull();
    expect(parsePauseSekunden("31")).toBeNull();
    expect(parsePauseSekunden("2.5")).toBeNull();
    expect(parsePauseSekunden("abc")).toBeNull();
    expect(parsePauseSekunden("")).toBeNull();
  });
});
