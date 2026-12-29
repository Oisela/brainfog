import { describe, expect, it, vi } from "vitest";
import type { TutorApi } from "./api";
import { TutorSteuerung } from "./steuerung";
import type { PanelAntwort, PanelStand } from "./typen";

const STAND: PanelStand = { bereit: true, grund: null, budget: null, verlauf: [], laeuft: false };

function fakeRaf() {
  const queue = new Map<number, FrameRequestCallback>();
  let nextId = 1;
  const origRaf = globalThis.requestAnimationFrame;
  const origCancel = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => {
    const id = nextId++;
    queue.set(id, cb);
    return id;
  });
  globalThis.cancelAnimationFrame = vi.fn((id: number) => {
    queue.delete(id);
  });
  return {
    pending: () => queue.size,
    step: () => {
      const entries = [...queue.entries()];
      queue.clear();
      for (const [, cb] of entries) cb(16);
    },
    restore: () => {
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCancel;
    },
  };
}

describe("TutorSteuerung rAF-Stream-Puffer (Karte 3298)", () => {
  it("bündelt 100 Chunks innerhalb eines Frames auf <= 2 Store-Benachrichtigungen ohne Zeichenverlust", async () => {
    const raf = fakeRaf();
    try {
      let stueckFn: (t: string) => void = () => {};
      let loese: (a: PanelAntwort) => void = () => {};
      const api: TutorApi = {
        stand: async () => STAND,
        frage: (_f, stueck) => {
          stueckFn = stueck;
          return new Promise((ok) => {
            loese = ok;
          });
        },
        keyDa: async () => true,
        keySetzen: async () => {},
        keyEntfernen: async () => {},
      };
      const s = new TutorSteuerung(api);
      await s.lade();
      const lauf = s.frage("Warum?");

      const lauscher = vi.fn();
      const weg = s.abonniere(lauscher);
      const erwartet = Array.from({ length: 100 }, (_, i) => `p${i} `).join("");
      for (let i = 0; i < 100; i++) stueckFn(`p${i} `);

      expect(lauscher.mock.calls.length).toBeLessThanOrEqual(1);
      raf.step();
      expect(lauscher.mock.calls.length).toBeLessThanOrEqual(2);
      expect(s.zustand().live).toBe(erwartet);
      weg();

      loese({ text: erwartet, abgelehnt: false, hinweis_angeboten: null, applet_angeboten: null, kosten_usd: 0, warnungen: [] });
      await lauf;
      expect(s.zustand().live).toBeNull();
    } finally {
      raf.restore();
    }
  });

  it("spült gepufferte Chunks bei Turn-Ende und neueLektion() synchron ohne Zeichenverlust", async () => {
    const raf = fakeRaf();
    try {
      let stueckFn: (t: string) => void = () => {};
      let loese: (a: PanelAntwort) => void = () => {};
      const api: TutorApi = {
        stand: async () => STAND,
        frage: (_f, stueck) => {
          stueckFn = stueck;
          return new Promise((ok) => {
            loese = ok;
          });
        },
        keyDa: async () => true,
        keySetzen: async () => {},
        keyEntfernen: async () => {},
      };
      const s = new TutorSteuerung(api);
      await s.lade();

      // Turn end before rAF fires
      const lauf1 = s.frage("Frage 1");
      const gesehen1: (string | null)[] = [];
      const weg1 = s.abonniere(() => gesehen1.push(s.zustand().live));
      const erwartet1 = Array.from({ length: 100 }, (_, i) => `m${i}`).join("");
      for (let i = 0; i < 100; i++) stueckFn(`m${i}`);
      expect(raf.pending()).toBe(1);
      loese({ text: erwartet1, abgelehnt: false, hinweis_angeboten: null, applet_angeboten: null, kosten_usd: 0, warnungen: [] });
      await lauf1;
      weg1();
      expect(gesehen1).toContain(erwartet1);
      expect(raf.pending()).toBe(0);
      expect(s.zustand().live).toBeNull();

      // neueLektion() (reset/abort) before rAF fires
      const lauf2 = s.frage("Frage 2");
      const gesehen2: (string | null)[] = [];
      const weg2 = s.abonniere(() => gesehen2.push(s.zustand().live));
      const erwartet2 = Array.from({ length: 100 }, (_, i) => `n${i}`).join("");
      for (let i = 0; i < 100; i++) stueckFn(`n${i}`);
      await s.neueLektion();
      weg2();
      expect(gesehen2).toContain(erwartet2);
      expect(raf.pending()).toBe(0);
      expect(s.zustand().live).toBeNull();
      loese({ text: "Spät", abgelehnt: false, hinweis_angeboten: null, applet_angeboten: null, kosten_usd: 0, warnungen: [] });
      await lauf2;
    } finally {
      raf.restore();
    }
  });
});
