// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPodcastPlayerStore, type AudioElementLike } from "./playerStore";
import type { PodcastFolge } from "./typen";

function folge(slug = "optik-1"): PodcastFolge {
  return {
    schema: 1,
    id: "01TEST",
    slug,
    titel: "Beugung am Einzelspalt",
    format: "gespraech",
    laenge: "kurz",
    tiefe: "ueberblick",
    sprache: "de",
    anbieter: "gemini_tts",
    quellen: ["thema:1"],
    audio_datei: `${slug}.wav`,
    dauer_s: 120,
    gehoert_s: 15,
    erstellt_am: "2026-12-19T00:00:00Z",
    kapitel: [
      {
        titel: "Einstieg",
        start_s: 0,
        ende_s: 120,
        turns: [{ sprecher: "Moderator", text: "Hallo!", start_s: 0, ende_s: 120 }],
      },
    ],
    lesezeichen: [],
  };
}

class FakeAudio implements AudioElementLike {
  src: string;
  currentTime = 0;
  duration = 120;
  playbackRate = 1;
  paused = true;
  private listeners = new Map<string, Set<() => void>>();

  constructor(src: string) {
    this.src = src;
  }

  addEventListener(event: string, cb: () => void) {
    const set = this.listeners.get(event) ?? new Set();
    set.add(cb);
    this.listeners.set(event, set);
  }

  removeEventListener(event: string, cb: () => void) {
    this.listeners.get(event)?.delete(cb);
  }

  emit(event: string) {
    for (const cb of this.listeners.get(event) ?? []) cb();
  }

  async play() {
    this.paused = false;
    this.emit("play");
  }

  pause() {
    this.paused = true;
    this.emit("pause");
  }
}

describe("podcast player store", () => {
  let audio: FakeAudio | null = null;
  let speicherSpy: ReturnType<
    typeof vi.fn<(fach: string, slug: string, gehoertS: number) => Promise<void>>
  >;

  beforeEach(() => {
    audio = null;
    speicherSpy = vi.fn<(fach: string, slug: string, gehoertS: number) => Promise<void>>(
      async () => {},
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("loads episode, seeks to remembered position, plays, pauses and saves progress", async () => {
    const store = createPodcastPlayerStore({
      audioErstellen: (url) => {
        audio = new FakeAudio(url);
        return audio;
      },
      positionSpeichern: speicherSpy,
    });

    await store.oeffnen("optik", folge(), "asset:///optik-1.wav", true);
    expect(store.zustand().folge?.slug).toBe("optik-1");
    expect(store.zustand().laeuft).toBe(true);
    expect(store.zustand().positionS).toBe(15);
    expect(audio?.currentTime).toBe(15);

    store.springeZu(42);
    expect(store.zustand().positionS).toBe(42);
    expect(speicherSpy).toHaveBeenCalledWith("optik", "optik-1", 42);

    store.versetze(15);
    expect(store.zustand().positionS).toBe(57);

    store.versetze(-100);
    expect(store.zustand().positionS).toBe(0);

    store.tempoSetzen(1.5);
    expect(store.zustand().tempo).toBe(1.5);
    expect(audio?.playbackRate).toBe(1.5);

    store.pausieren();
    expect(store.zustand().laeuft).toBe(false);
    expect(speicherSpy).toHaveBeenCalled();

    store.schliessen();
    expect(store.zustand().folge).toBeNull();
  });

  it("clamps tempo to 0.75–2.0 and notifies subscribers", async () => {
    const store = createPodcastPlayerStore({
      audioErstellen: (url) => new FakeAudio(url),
      positionSpeichern: speicherSpy,
    });
    const cb = vi.fn();
    const unsub = store.abonniere(cb);

    await store.oeffnen("optik", folge(), "asset:///optik-1.wav", false);
    store.tempoSetzen(0.2);
    expect(store.zustand().tempo).toBe(0.75);
    store.tempoSetzen(4.0);
    expect(store.zustand().tempo).toBe(2.0);
    expect(cb).toHaveBeenCalled();

    unsub();
  });
});
