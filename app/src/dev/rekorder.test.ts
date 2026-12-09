import { describe, expect, it, vi } from "vitest";
import {
  bestimmeSprachZiel,
  darfMetaMikroStarten,
  DEV_META_BESITZER,
  findeSnapshotFuerFrage,
  neuerDevRekorder,
  parseRueckkanal,
  REKORDER_PAKET_KEY,
  REKORDER_RUECKKANAL_KEY,
  sammleTutorChat,
  type DevRekorderTeile,
  type MikrofonLage,
} from "./rekorder";

function testSpeicher() {
  const daten = new Map<string, string>();
  return {
    daten,
    lies: (k: string) => daten.get(k) ?? null,
    schreib: (k: string, v: string) => {
      daten.set(k, v);
    },
    loesche: (k: string) => {
      daten.delete(k);
    },
  };
}

function testTeile(override: Partial<DevRekorderTeile> = {}) {
  let zeit = 1_000_000;
  let snapNr = 0;
  const speicher = testSpeicher();
  let callbacks: Parameters<DevRekorderTeile["beobachte"]>[0] | null = null;
  let abgemeldet = false;
  const mikro: MikrofonLage = {
    tutorLiveAn: false,
    tutorStimme: null,
    aufnahmePhase: "ruhe",
    aufnahmeBesitzer: null,
  };
  const teile: DevRekorderTeile = {
    jetzt: () => zeit,
    kontext: () => ({ ansicht: "tutor", lektion: "l-1", schritt: "s-2", stufe: null, letzte_eingabe: null }),
    chatStand: () => ({
      verlauf: [
        {
          frage: "Erkläre den Satz von Gauß",
          antwort: "*Werkzeug: `zeig_tafel`*\n*Werkzeug schreibt: `notiz_neu`*\nDer Fluss durch eine Fläche ist proportional zur Ladung.",
        },
      ],
      frage: null,
      live: null,
    }),
    fehler: () => ["12:00:01 TypeError: demo"],
    mikroLage: () => ({ ...mikro }),
    nimmSnapshot: vi.fn(async () => ({
      dataUrl: `data:image/png;base64,SNAP_${++snapNr}`,
      hinweis: null,
    })),
    beobachte: (cb) => {
      callbacks = cb;
      abgemeldet = false;
      return () => {
        abgemeldet = true;
        callbacks = null;
      };
    },
    speicher,
    ...override,
  };
  return {
    teile,
    speicher,
    mikro,
    vorwaerts: (ms: number) => {
      zeit += ms;
    },
    cb: () => callbacks,
    istAbgemeldet: () => abgemeldet,
  };
}

describe("Mikrofon-Zuordnung (kein Konflikt mit Tutor-Mikro)", () => {
  it("ordnet Sprache dem Tutor zu, solange das Tutor-Mikrofon aktiv ist", () => {
    const liveAn: MikrofonLage = { tutorLiveAn: true, tutorStimme: "hoert", aufnahmePhase: "ruhe", aufnahmeBesitzer: null };
    expect(bestimmeSprachZiel(liveAn, false)).toBe("tutor");
    expect(bestimmeSprachZiel(liveAn, true)).toBe("tutor");
    expect(darfMetaMikroStarten(liveAn).erlaubt).toBe(false);

    const tutorDiktat: MikrofonLage = { tutorLiveAn: false, tutorStimme: null, aufnahmePhase: "hoert", aufnahmeBesitzer: "hans" };
    expect(bestimmeSprachZiel(tutorDiktat, true)).toBe("tutor");
    expect(darfMetaMikroStarten(tutorDiktat).erlaubt).toBe(false);
  });

  it("ordnet Sprache dem Meta-Feedback zu, wenn das Tutor-Mikrofon aus ist", () => {
    const ruhe: MikrofonLage = { tutorLiveAn: false, tutorStimme: null, aufnahmePhase: "ruhe", aufnahmeBesitzer: null };
    expect(bestimmeSprachZiel(ruhe, false)).toBe("meta");
    expect(bestimmeSprachZiel(ruhe, true)).toBe("meta");
    expect(darfMetaMikroStarten(ruhe)).toEqual({ erlaubt: true, grund: null });
  });

  it("blockiert Meta-Mikro nicht während eigener Aufnahme, aber beim Verschriftlichen", () => {
    const metaHoert: MikrofonLage = {
      tutorLiveAn: false,
      tutorStimme: null,
      aufnahmePhase: "hoert",
      aufnahmeBesitzer: DEV_META_BESITZER,
    };
    expect(darfMetaMikroStarten(metaHoert).erlaubt).toBe(true);

    const metaSchreibt: MikrofonLage = {
      tutorLiveAn: false,
      tutorStimme: null,
      aufnahmePhase: "schreibt",
      aufnahmeBesitzer: DEV_META_BESITZER,
    };
    expect(darfMetaMikroStarten(metaSchreibt).erlaubt).toBe(false);
  });
});

describe("Tutor-Chat & Werkzeug-Extraktion", () => {
  it("trennt Werkzeug-Aufrufe sauber vom Antworttext und nimmt laufende Fragen mit", () => {
    const eintraege = sammleTutorChat(
      [
        {
          frage: "Was ist ein Vektorfeld?",
          antwort: "*Werkzeug: `suche`*\n*Werkzeug schreibt: `tafel`*\nEin Feld aus Vektoren.",
        },
      ],
      "Und Rotation?",
      "*Werkzeug: `beispiel`*\nDie Rotation misst Wirbel.",
    );
    expect(eintraege).toEqual([
      {
        nr: 1,
        frage: "Was ist ein Vektorfeld?",
        antwort: "Ein Feld aus Vektoren.",
        werkzeuge: ["suche", "tafel (schreibt)"],
      },
      {
        nr: 2,
        frage: "Und Rotation?",
        antwort: "Die Rotation misst Wirbel.",
        werkzeuge: ["beispiel"],
      },
    ]);
  });
});

describe("Dev-Sitzungsrekorder (Start, mehrfaches Senden, Stopp, Paket, Rückkanal)", () => {
  it("startet Aufnahme, nimmt Event-Snapshots auf und erlaubt mehrfaches Senden mitten im Test", async () => {
    const h = testTeile();
    const r = neuerDevRekorder(h.teile);

    await r.starte();
    expect(r.zustand().phase).toBe("laeuft");
    expect(r.zustand().snapshots).toHaveLength(1);
    expect(r.zustand().snapshots[0].ausloeser).toBe("start");

    // New tutor step triggers an immediate snapshot
    h.vorwaerts(2000);
    await h.cb()!.onTutorSchritt("Neuer Schritt: Feldlinien");
    expect(r.zustand().snapshots).toHaveLength(2);
    expect(r.zustand().snapshots[1].ausloeser).toBe("tutor_schritt");

    // Rapid clicks are throttled to avoid snapshot spam
    h.vorwaerts(300);
    await h.cb()!.onEreignis("klick", "Klick: button „Weiter“");
    h.vorwaerts(200);
    await h.cb()!.onEreignis("zoom", "Zoom: 120%");
    expect(r.zustand().snapshots).toHaveLength(2);

    // After throttle window, zoom creates a snapshot
    h.vorwaerts(2000);
    await h.cb()!.onEreignis("zoom", "Zoom: 150%");
    expect(r.zustand().snapshots).toHaveLength(3);
    expect(r.zustand().snapshots[2].ausloeser).toBe("zoom");

    // First send mid-session: keeps recording running!
    h.vorwaerts(1000);
    const p1 = await r.sende();
    expect(r.zustand().phase).toBe("laeuft");
    expect(p1?.paketNr).toBe(1);
    expect(p1?.chat).toHaveLength(1);
    expect(p1?.chat[0].werkzeuge).toEqual(["zeig_tafel", "notiz_neu (schreibt)"]);
    expect(p1?.logs).toContain("12:00:01 TypeError: demo");
    expect(JSON.parse(h.speicher.daten.get(REKORDER_PAKET_KEY)!).paketNr).toBe(1);

    // Add meta comment and send a second time mid-session
    h.vorwaerts(3000);
    await r.kommentarHinzufuegen("Schrift in der Kachel ist zu klein", "text");
    const p2 = await r.sende();
    expect(r.zustand().phase).toBe("laeuft");
    expect(p2?.paketNr).toBe(2);
    expect(p2?.kommentare).toHaveLength(1);
    expect(p2?.kommentare[0].quelle).toBe("meta");
    expect(p2?.kommentare[0].snapshotId).toBeTruthy();

    // Stop ends recording and unsubscribes listeners
    h.vorwaerts(1000);
    await r.stoppe();
    expect(r.zustand().phase).toBe("ruhe");
    expect(h.istAbgemeldet()).toBe(true);
    expect(r.zustand().letztesPaket?.paketNr).toBe(3);
  });

  it("klassifiziert Sprach-Kommentar automatisch als 'tutor' wenn Tutor-Mikro aktiv ist", async () => {
    const h = testTeile();
    const r = neuerDevRekorder(h.teile);
    await r.starte();
    h.mikro.tutorLiveAn = true;
    await r.kommentarHinzufuegen("Kannst du das noch mal herleiten?", "sprache");
    expect(r.zustand().kommentare[0].quelle).toBe("tutor");
    expect(r.zustand().kommentare[0].art).toBe("sprache");
  });

  it("verknüpft Rückkanal-Fragen mit dem zugehörigen Snapshot und räumt bei Erledigt/Löschen alles auf", async () => {
    const h = testTeile();
    const r = neuerDevRekorder(h.teile);
    await r.starte();
    const snapId = r.zustand().snapshots[0].id;
    await r.sende();

    r.setzeRueckkanal({
      fixes: [{ id: "fix-1", titel: "Kachel-Schrift vergrößert" }],
      fragen: [{ id: "q-1", text: "Soll die Legende oben rechts bleiben?", snapshotId: snapId }],
    });

    expect(r.zustand().rueckkanal.fixes).toHaveLength(1);
    expect(r.zustand().rueckkanal.fragen).toHaveLength(1);
    const bild = findeSnapshotFuerFrage(r.zustand().rueckkanal.fragen[0], r.zustand().snapshots, r.zustand().letztesPaket);
    expect(bild.snapshot?.id).toBe(snapId);
    expect(bild.bildUrl).toContain("data:image/png;base64,SNAP_1");

    // Cleanup removes local package + feedback channel
    r.erledigeUndLoesche();
    expect(r.zustand().phase).toBe("ruhe");
    expect(r.zustand().snapshots).toHaveLength(0);
    expect(r.zustand().letztesPaket).toBeNull();
    expect(r.zustand().rueckkanal).toEqual({ fixes: [], fragen: [] });
    expect(h.speicher.daten.has(REKORDER_PAKET_KEY)).toBe(false);
    expect(h.speicher.daten.has(REKORDER_RUECKKANAL_KEY)).toBe(false);
  });

  it("ignoriert kaputtes Rückkanal-JSON sicher", () => {
    expect(parseRueckkanal("{kaputt")).toEqual({ fixes: [], fragen: [] });
    expect(parseRueckkanal(null)).toEqual({ fixes: [], fragen: [] });
  });
});
