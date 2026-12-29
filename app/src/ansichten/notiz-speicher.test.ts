import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notizSpeicher, weitereHinweis, zustandText, type SpeicherZustand } from "./notiz-speicher";

/** A write that answers only when the test says so. */
function schreiber() {
  const aufrufe: { text: string; antworte: () => void; scheitere: (e: string) => void }[] = [];
  const schreibe = vi.fn(
    (text: string) =>
      new Promise<void>((ok, nein) => aufrufe.push({ text, antworte: ok, scheitere: (e) => nein(new Error(e)) })),
  );
  return { schreibe, aufrufe };
}

/** Let resolved promises run their continuations. */
async function ticks() {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

describe("notizSpeicher", () => {
  let zustaende: SpeicherZustand[];
  const onZustand = (z: SpeicherZustand) => zustaende.push(z);

  beforeEach(() => {
    vi.useFakeTimers();
    zustaende = [];
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("waits for a pause of 800 ms after the last change, then writes once", async () => {
    const { schreibe, aufrufe } = schreiber();
    const s = notizSpeicher(schreibe, { anfang: "", onZustand });
    s.aendern("H");
    vi.advanceTimersByTime(500);
    s.aendern("Ho");
    vi.advanceTimersByTime(799);
    expect(schreibe).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(schreibe).toHaveBeenCalledTimes(1);
    expect(schreibe).toHaveBeenLastCalledWith("Ho");
    aufrufe[0].antworte();
    await ticks();
    expect(zustaende.at(-1)).toBe("gespeichert");
    expect(s.offen()).toBe(false);
  });

  it("never starts a write before the previous one answered, and the last text wins", async () => {
    const { schreibe, aufrufe } = schreiber();
    const s = notizSpeicher(schreibe, { anfang: "", onZustand });
    s.aendern("a");
    vi.advanceTimersByTime(800);
    expect(aufrufe.map((a) => a.text)).toEqual(["a"]);

    // Two more changes while "a" is still on its way: no second write in parallel.
    s.aendern("ab");
    vi.advanceTimersByTime(800);
    s.aendern("abc");
    vi.advanceTimersByTime(800);
    expect(schreibe).toHaveBeenCalledTimes(1);

    aufrufe[0].antworte();
    await ticks();
    // Only the latest text follows; "ab" is skipped.
    expect(aufrufe.map((a) => a.text)).toEqual(["a", "abc"]);
    expect(zustaende.at(-1)).toBe("speichert");
    aufrufe[1].antworte();
    await ticks();
    expect(schreibe).toHaveBeenCalledTimes(2);
    expect(zustaende.at(-1)).toBe("gespeichert");
  });

  it("a change typed during a write waits for its own pause", async () => {
    const { schreibe, aufrufe } = schreiber();
    const s = notizSpeicher(schreibe, { anfang: "", onZustand });
    s.aendern("a");
    vi.advanceTimersByTime(800);
    s.aendern("ab");
    aufrufe[0].antworte();
    await ticks();
    expect(schreibe).toHaveBeenCalledTimes(1);
    expect(zustaende.at(-1)).toBe("ungespeichert");
    vi.advanceTimersByTime(800);
    expect(aufrufe.map((a) => a.text)).toEqual(["a", "ab"]);
  });

  it("writes at once when leaving, without waiting for the pause", async () => {
    const { schreibe, aufrufe } = schreiber();
    const s = notizSpeicher(schreibe, { anfang: "alt", onZustand });
    s.aendern("neu");
    const fertig = s.sofort();
    expect(schreibe).toHaveBeenCalledWith("neu");
    aufrufe[0].antworte();
    await fertig;
    // The pause that was running does not write a second time.
    vi.advanceTimersByTime(2000);
    expect(schreibe).toHaveBeenCalledTimes(1);
  });

  it("leaving during a write still writes the latest text after it", async () => {
    const { schreibe, aufrufe } = schreiber();
    const s = notizSpeicher(schreibe, { anfang: "", onZustand });
    s.aendern("eins");
    vi.advanceTimersByTime(800);
    s.aendern("zwei");
    const fertig = s.sofort();
    expect(schreibe).toHaveBeenCalledTimes(1);
    aufrufe[0].antworte();
    await ticks();
    expect(aufrufe.map((a) => a.text)).toEqual(["eins", "zwei"]);
    aufrufe[1].antworte();
    await fertig;
    expect(s.offen()).toBe(false);
  });

  it("does not write unchanged text", async () => {
    const { schreibe } = schreiber();
    const s = notizSpeicher(schreibe, { anfang: "gleich", onZustand });
    s.aendern("gleich");
    vi.advanceTimersByTime(800);
    await s.sofort();
    expect(schreibe).not.toHaveBeenCalled();
  });

  it("takes over a text from outside only while nothing is open", async () => {
    const { schreibe, aufrufe } = schreiber();
    const s = notizSpeicher(schreibe, { anfang: "alt", onZustand });
    expect(s.uebernehmen("von außen")).toBe(true);
    // Typing the old text again is a change now, it must reach the file.
    s.aendern("alt");
    expect(s.uebernehmen("noch einmal")).toBe(false);
    vi.advanceTimersByTime(800);
    expect(schreibe).toHaveBeenLastCalledWith("alt");
    expect(s.uebernehmen("noch einmal")).toBe(false);
    aufrufe[0].antworte();
    await ticks();
    expect(s.uebernehmen("noch einmal")).toBe(true);
  });

  it("after a failed write it reports the error and tries again on the next save", async () => {
    const { schreibe, aufrufe } = schreiber();
    const fehler: (string | undefined)[] = [];
    const s = notizSpeicher(schreibe, {
      anfang: "",
      onZustand: (z, f) => {
        zustaende.push(z);
        fehler.push(f);
      },
    });
    s.aendern("x");
    vi.advanceTimersByTime(800);
    aufrufe[0].scheitere("Platte voll");
    await ticks();
    expect(zustaende.at(-1)).toBe("fehler");
    expect(fehler.at(-1)).toContain("Platte voll");
    // No retry loop on its own.
    vi.advanceTimersByTime(5000);
    expect(schreibe).toHaveBeenCalledTimes(1);
    const fertig = s.sofort();
    expect(aufrufe.map((a) => a.text)).toEqual(["x", "x"]);
    aufrufe[1].antworte();
    await fertig;
    expect(zustaende.at(-1)).toBe("gespeichert");
  });

  it("retries newer text once when an in-flight write fails during sofort()", async () => {
    const { schreibe, aufrufe } = schreiber();
    const s = notizSpeicher(schreibe, { anfang: "", onZustand });
    s.aendern("v1");
    vi.advanceTimersByTime(800);
    s.aendern("v2");
    const fertig = s.sofort();
    expect(schreibe).toHaveBeenCalledTimes(1);

    aufrufe[0].scheitere("Netz weg");
    await ticks();
    expect(aufrufe.map((a) => a.text)).toEqual(["v1", "v2"]);
    aufrufe[1].antworte();
    await fertig;
    expect(s.offen()).toBe(false);
    expect(zustaende.at(-1)).toBe("gespeichert");
  });

  it("does not retry unchanged text when an in-flight write fails during sofort()", async () => {
    const { schreibe, aufrufe } = schreiber();
    const s = notizSpeicher(schreibe, { anfang: "", onZustand });
    s.aendern("v1");
    vi.advanceTimersByTime(800);
    const fertig = s.sofort();

    aufrufe[0].scheitere("Platte voll");
    await fertig;
    expect(schreibe).toHaveBeenCalledTimes(1);
    expect(zustaende.at(-1)).toBe("fehler");
    expect(s.offen()).toBe(true);
  });

  it("reports error without looping when the fallback write in sofort() also fails", async () => {
    const { schreibe, aufrufe } = schreiber();
    const fehler: (string | undefined)[] = [];
    const s = notizSpeicher(schreibe, {
      anfang: "",
      onZustand: (z, f) => {
        zustaende.push(z);
        fehler.push(f);
      },
    });
    s.aendern("v1");
    vi.advanceTimersByTime(800);
    s.aendern("v2");
    const fertig = s.sofort();

    aufrufe[0].scheitere("Fehler 1");
    await ticks();
    expect(aufrufe.map((a) => a.text)).toEqual(["v1", "v2"]);
    aufrufe[1].scheitere("Fehler 2");
    await fertig;
    expect(schreibe).toHaveBeenCalledTimes(2);
    expect(zustaende.at(-1)).toBe("fehler");
    expect(fehler.at(-1)).toContain("Fehler 2");
    expect(s.offen()).toBe(true);
  });

  it("coalesces parallel sofort() calls when an in-flight write fails with newer text", async () => {
    const { schreibe, aufrufe } = schreiber();
    const s = notizSpeicher(schreibe, { anfang: "", onZustand });
    s.aendern("v1");
    vi.advanceTimersByTime(800);
    s.aendern("v2");
    const p1 = s.sofort();
    const p2 = s.sofort();

    aufrufe[0].scheitere("Fehler 1");
    await ticks();
    expect(aufrufe.map((a) => a.text)).toEqual(["v1", "v2"]);
    aufrufe[1].antworte();
    await Promise.all([p1, p2]);
    expect(schreibe).toHaveBeenCalledTimes(2);
    expect(s.offen()).toBe(false);
    expect(zustaende.at(-1)).toBe("gespeichert");
  });
});

describe("texts", () => {
  it("names the saving state quietly", () => {
    expect(zustandText("ruhe")).toBe("");
    expect(zustandText("ungespeichert")).toBe("Speichert …");
    expect(zustandText("gespeichert")).toBe("Gespeichert");
    expect(zustandText("fehler")).toBe("Nicht gespeichert");
  });

  it("points out further notes only when there are some", () => {
    expect(weitereHinweis(0)).toBeNull();
    expect(weitereHinweis(1)).toContain("noch eine weitere Notiz");
    expect(weitereHinweis(2)).toContain("noch 2 weitere Notizen");
  });
});
