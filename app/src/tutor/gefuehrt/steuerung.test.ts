import { describe, expect, it } from "vitest";
import type { GefuehrtApi, GefuehrtStand, QuelleZeile, SitzungsAnsicht, TutorTreffer, Wunsch } from "./api";
import { GefuehrtSteuerung } from "./steuerung";

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function stand(): GefuehrtStand {
  return {
    bereit: true,
    grund: null,
    key_da: true,
    budget: {
      budget_usd: 10,
      ausgegeben_usd: 0,
      rest_usd: 10,
      zeitraum: null,
      zeitraum_start: 1,
      erneuert_am: null,
      budget_je_verbindung: {},
      ausgegeben_je_verbindung: {},
    },
    modelle: [{ id: "claude-opus-5-5", name: "Claude Opus 5.5", hinweis: "Standard" }],
    modell: "claude-opus-5-5",
    aufwaende: ["low", "medium", "high"],
    aufwand: "medium",
    sitzungen: [],
    fortschritt: { sitzungen: 0, beendet: 0, schritte_verstanden: 0, aufgaben: 0, aufgaben_richtig: 0 },
    quellen: [],
  };
}

function ansicht(teil: Partial<SitzungsAnsicht> = {}): SitzungsAnsicht {
  return {
    id: "S1",
    thema: "Federpendel",
    modus: "lehren",
    verbindung: null,
    modell: "claude-opus-5-5",
    aufwand: "medium",
    phase: "probe",
    teil: null,
    plan: [],
    nachrichten: [],
    aufgabe: null,
    vault_aufgaben: 0,
    zug_offen: false,
    eingabe_moeglich: true,
    kernaussage: null,
    vorschlaege: [],
    vorschlaege_moeglich: false,
    quellen: [],
    kosten_usd: 0,
    angebote: [],
    seite: null,
    seite_moeglich: false,
    last_moeglich_min: 21,
    last_vorschlaege_min: 3,
    pdf: null,
    ...teil,
  };
}

const WUNSCH: Wunsch = { thema: "Federpendel", modus: "lehren", modell: "claude-opus-5-5", aufwand: "medium" };

function basisApi(ueberschreiben: Partial<GefuehrtApi> = {}): GefuehrtApi {
  return {
    stand: async () => stand(),
    suche: async () => [],
    start: async () => ansicht(),
    laden: async () => ansicht(),
    aktion: async () => ansicht(),
    zug: async () => ({
      antwort: { text: "Antwort", abgelehnt: false, kosten_usd: 0.01, warnungen: [] },
      ansicht: ansicht(),
    }),
    gehirnbild: async () => ({
      fach: null,
      themen: [],
      knoten: [],
      sitzt: [],
      wackelig: [],
      fehlt: [],
      voraussetzungen: [],
      hakt: [],
      muster: [],
      uebungen: [],
      verwechslungen: [],
      material: [],
    }),
    quelleLesen: async (datei) => ({ id: "Q1", datei, titel: "Skript", seiten: 1, mit_text: true, vorhanden: true }),
    abbrechen: async () => {},
    ...ueberschreiben,
  };
}

describe("GefuehrtSteuerung In-Flight-Guard (VF-15)", () => {
  it("blockiert doppeltes pruefe waehrend api.suche laeuft und gibt nach Fehler wieder frei", async () => {
    let suchen = 0;
    let starts = 0;
    const ersteSuche = deferred<TutorTreffer[]>();
    const fehlerSuche = deferred<TutorTreffer[]>();

    const s = new GefuehrtSteuerung(
      basisApi({
        suche: () => {
          suchen++;
          return suchen === 1 ? ersteSuche.promise : fehlerSuche.promise;
        },
        start: async () => {
          starts++;
          return ansicht({ zug_offen: false });
        },
      }),
    );
    await s.lade();

    const p1 = s.pruefe(WUNSCH);
    const p2 = s.pruefe(WUNSCH);
    expect(suchen).toBe(1);

    ersteSuche.resolve([]);
    await Promise.all([p1, p2]);
    expect(suchen).toBe(1);
    expect(starts).toBe(1);

    // Nach Fehler in api.suche muss der Guard wieder frei sein.
    const p3 = s.pruefe(WUNSCH);
    const p4 = s.pruefe(WUNSCH);
    expect(suchen).toBe(2);
    fehlerSuche.reject(new Error("Suche kaputt"));
    await Promise.all([p3, p4]);
    expect(s.zustand().zeile).toBe("Suche kaputt");

    // Danach wieder frei.
    await s.starte(WUNSCH, []);
    expect(starts).toBe(2);
  });

  it("blockiert doppeltes starte/oeffneNeue waehrend api.start laeuft und gibt nach Fehler wieder frei", async () => {
    let starts = 0;
    const d1 = deferred<SitzungsAnsicht>();
    const d2 = deferred<SitzungsAnsicht>();

    const s = new GefuehrtSteuerung(
      basisApi({
        start: () => {
          starts++;
          return starts === 1 ? d1.promise : d2.promise;
        },
      }),
    );
    await s.lade();

    const p1 = s.starte(WUNSCH, []);
    const p2 = s.starte(WUNSCH, []);
    expect(starts).toBe(1);

    d1.reject(new Error("Start fehlgeschlagen"));
    await Promise.all([p1, p2]);
    expect(s.zustand().zeile).toBe("Start fehlgeschlagen");

    // Nach Fehler wieder frei; neuer Doppelaufruf laesst wieder nur 1x durch.
    const p3 = s.starte(WUNSCH, []);
    const p4 = s.starte(WUNSCH, []);
    expect(starts).toBe(2);

    d2.resolve(ansicht({ id: "S2", zug_offen: false }));
    await Promise.all([p3, p4]);
    expect(s.zustand().ansicht?.id).toBe("S2");
  });

  it("blockiert doppelte aktion/planOk waehrend api.aktion laeuft und gibt nach Fehler wieder frei", async () => {
    let aktionen = 0;
    const d1 = deferred<SitzungsAnsicht>();
    const d2 = deferred<SitzungsAnsicht>();

    const s = new GefuehrtSteuerung(
      basisApi({
        aktion: () => {
          aktionen++;
          return aktionen === 1 ? d1.promise : d2.promise;
        },
      }),
    );
    await s.lade();
    await s.starte(WUNSCH, []);

    const p1 = s.aktion({ art: "plan_ok" });
    const p2 = s.aktion({ art: "plan_ok" });
    expect(aktionen).toBe(1);

    d1.reject(new Error("Aktion fehlgeschlagen"));
    expect(await p1).toBe(false);
    expect(await p2).toBe(false);
    expect(s.zustand().zeile).toBe("Aktion fehlgeschlagen");

    // Nach Fehler wieder frei; paralleles planOk darf nur 1x schreiben.
    const p3 = s.planOk();
    const p4 = s.planOk();
    expect(aktionen).toBe(2);

    d2.resolve(ansicht({ phase: "schritt", zug_offen: false }));
    await Promise.all([p3, p4]);
    expect(s.zustand().ansicht?.phase).toBe("schritt");
  });

  it("blockiert doppeltes pruefe im Quellenmodus ohne Selbst-Deadlock", async () => {
    let gelesen = 0;
    let starts = 0;
    let aktionen = 0;
    let zuege = 0;
    const lese = deferred<QuelleZeile>();
    const quelle: QuelleZeile = { id: "Q1", datei: "skript.pdf", titel: "Skript", seiten: 3, mit_text: false, vorhanden: true };

    const s = new GefuehrtSteuerung(
      basisApi({
        quelleLesen: () => {
          gelesen++;
          return lese.promise;
        },
        start: async () => {
          starts++;
          return ansicht({ modus: "quelle", phase: "frage", zug_offen: false });
        },
        aktion: async () => {
          aktionen++;
          return ansicht({ modus: "quelle", phase: "frage", zug_offen: true });
        },
        zug: async () => {
          zuege++;
          return {
            antwort: { text: "Aus dem Skript", abgelehnt: false, kosten_usd: 0.01, warnungen: [] },
            ansicht: ansicht({ modus: "quelle", phase: "frage", zug_offen: false }),
          };
        },
      }),
    );
    await s.lade();

    const wunsch: Wunsch = { ...WUNSCH, modus: "quelle", quelle };
    const p1 = s.pruefe(wunsch);
    const p2 = s.pruefe(wunsch);
    expect(gelesen).toBe(1);

    lese.resolve({ ...quelle, mit_text: true });
    await Promise.all([p1, p2]);

    expect(gelesen).toBe(1);
    expect(starts).toBe(1);
    expect(aktionen).toBe(1);
    expect(zuege).toBe(1);
  });
});

describe("GefuehrtSteuerung rAF-Stream-Puffer (Karte 3298)", () => {
  function fakeRaf() {
    const queue = new Map<number, FrameRequestCallback>();
    let nextId = 1;
    const origRaf = globalThis.requestAnimationFrame;
    const origCancel = globalThis.cancelAnimationFrame;
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      const id = nextId++;
      queue.set(id, cb);
      return id;
    }) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = ((id: number) => {
      queue.delete(id);
    }) as typeof cancelAnimationFrame;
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

  it("bündelt 100 Chunks innerhalb eines Frames auf <= 2 Store-Benachrichtigungen ohne Zeichenverlust", async () => {
    const raf = fakeRaf();
    try {
      const zug = deferred<{ antwort: { text: string; abgelehnt: boolean; kosten_usd: number; warnungen: string[] }; ansicht: SitzungsAnsicht }>();
      let stueckFn: (t: string) => void = () => {};
      const s = new GefuehrtSteuerung(
        basisApi({
          zug: (_id, _art, stueck) => {
            stueckFn = stueck;
            return zug.promise;
          },
        }),
      );
      await s.lade();
      await s.oeffne("S1");
      const lauf = s.hole("weiter");

      let benachrichtigungen = 0;
      const weg = s.abonniere(() => {
        benachrichtigungen++;
      });
      const erwartet = Array.from({ length: 100 }, (_, i) => `k${i} `).join("");
      for (let i = 0; i < 100; i++) stueckFn(`k${i} `);

      expect(benachrichtigungen).toBeLessThanOrEqual(1);
      raf.step();
      expect(benachrichtigungen).toBeLessThanOrEqual(2);
      expect(s.zustand().live).toBe(erwartet);
      weg();

      zug.resolve({ antwort: { text: erwartet, abgelehnt: false, kosten_usd: 0.01, warnungen: [] }, ansicht: ansicht() });
      await lauf;
      expect(s.zustand().live).toBeNull();
    } finally {
      raf.restore();
    }
  });

  it("spült gepufferte Chunks bei Turn-Ende und schliesse() synchron ohne Zeichenverlust", async () => {
    const raf = fakeRaf();
    try {
      let zug = deferred<{ antwort: { text: string; abgelehnt: boolean; kosten_usd: number; warnungen: string[] }; ansicht: SitzungsAnsicht }>();
      let stueckFn: (t: string) => void = () => {};
      const s = new GefuehrtSteuerung(
        basisApi({
          zug: (_id, _art, stueck) => {
            stueckFn = stueck;
            return zug.promise;
          },
        }),
      );
      await s.lade();
      await s.oeffne("S1");

      // Turn end before rAF fires
      const lauf1 = s.hole("weiter");
      const gesehen1: (string | null)[] = [];
      const weg1 = s.abonniere(() => gesehen1.push(s.zustand().live));
      const erwartet1 = Array.from({ length: 100 }, (_, i) => `x${i}`).join("");
      for (let i = 0; i < 100; i++) stueckFn(`x${i}`);
      expect(raf.pending()).toBe(1);
      zug.resolve({ antwort: { text: erwartet1, abgelehnt: false, kosten_usd: 0.01, warnungen: [] }, ansicht: ansicht() });
      await lauf1;
      weg1();
      expect(gesehen1).toContain(erwartet1);
      expect(raf.pending()).toBe(0);
      expect(s.zustand().live).toBeNull();

      // schliesse() (abort/reset) before rAF fires
      zug = deferred();
      const lauf2 = s.hole("weiter");
      const gesehen2: (string | null)[] = [];
      const weg2 = s.abonniere(() => gesehen2.push(s.zustand().live));
      const erwartet2 = Array.from({ length: 100 }, (_, i) => `y${i}`).join("");
      for (let i = 0; i < 100; i++) stueckFn(`y${i}`);
      await s.schliesse();
      weg2();
      expect(gesehen2).toContain(erwartet2);
      expect(raf.pending()).toBe(0);
      expect(s.zustand().live).toBeNull();
      zug.resolve({ antwort: { text: "Spät", abgelehnt: false, kosten_usd: 0.01, warnungen: [] }, ansicht: ansicht() });
      await lauf2;
    } finally {
      raf.restore();
    }
  });
});
