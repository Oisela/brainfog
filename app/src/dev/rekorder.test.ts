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
    expect(bestimmeSprachZiel(liveAn)).toBe("tutor");
    expect(darfMetaMikroStarten(liveAn).erlaubt).toBe(false);

    const tutorDiktat: MikrofonLage = { tutorLiveAn: false, tutorStimme: null, aufnahmePhase: "hoert", aufnahmeBesitzer: "hans" };
    expect(bestimmeSprachZiel(tutorDiktat)).toBe("tutor");
    expect(darfMetaMikroStarten(tutorDiktat).erlaubt).toBe(false);
  });

  it("ordnet Sprache dem Meta-Feedback zu, wenn das Tutor-Mikrofon aus ist", () => {
    const ruhe: MikrofonLage = { tutorLiveAn: false, tutorStimme: null, aufnahmePhase: "ruhe", aufnahmeBesitzer: null };
    expect(bestimmeSprachZiel(ruhe)).toBe("meta");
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
  it("protokolliert Start, Klick, Zoom, Ort und Tutor-Schritt ohne Screenshots und erlaubt mehrfaches Senden", async () => {
    const h = testTeile();
    const r = neuerDevRekorder(h.teile);

    await r.starte();
    expect(r.zustand().phase).toBe("laeuft");
    h.vorwaerts(2000);
    await h.cb()!.onTutorSchritt("Neuer Schritt: Feldlinien");
    await h.cb()!.onEreignis("klick", "Klick: Weiter");
    h.vorwaerts(2000);
    await h.cb()!.onEreignis("zoom", "Zoom: 150%");
    await h.cb()!.onEreignis("ort", "Ort: Übung");
    expect(h.teile.nimmSnapshot).not.toHaveBeenCalled();
    expect(r.zustand().snapshots).toEqual([]);
    expect(r.zustand().ereignisse).toEqual([
      { sek: 0, art: "start", text: expect.stringContaining("Start") },
      { sek: 2, art: "tutor_schritt", text: "Neuer Schritt: Feldlinien" },
      { sek: 2, art: "klick", text: "Klick: Weiter" },
      { sek: 4, art: "zoom", text: "Zoom: 150%" },
      { sek: 4, art: "ort", text: "Ort: Übung" },
    ]);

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
    expect(r.zustand().snapshots.map((s) => s.ausloeser)).toEqual(["senden", "kommentar", "senden", "stopp"]);
  });

  it("nimmt beim ersten ausdrücklichen Meta-Kommentar auch ohne vorherigen Start ein Bild auf", async () => {
    const h = testTeile();
    const r = neuerDevRekorder(h.teile);

    const kommentar = await r.kommentarHinzufuegen("PDF und Kachel sind offen", "text", "meta");

    expect(r.zustand().phase).toBe("laeuft");
    expect(r.zustand().snapshots).toMatchObject([
      { id: kommentar?.snapshotId, ausloeser: "kommentar", dataUrl: "data:image/png;base64,SNAP_1" },
    ]);
  });

  it("klassifiziert Sprach-Kommentar automatisch als 'tutor' wenn Tutor-Mikro aktiv ist", async () => {
    const h = testTeile();
    const r = neuerDevRekorder(h.teile);
    await r.starte();
    h.mikro.tutorLiveAn = true;
    await r.kommentarHinzufuegen("Kannst du das noch mal herleiten?", "sprache");
    expect(r.zustand().kommentare[0].quelle).toBe("tutor");
    expect(r.zustand().kommentare[0].art).toBe("sprache");
    expect(h.teile.nimmSnapshot).not.toHaveBeenCalled();
  });

  it("verknüpft Rückkanal-Fragen mit dem zugehörigen Snapshot und räumt bei Erledigt/Löschen alles auf", async () => {
    const h = testTeile();
    const r = neuerDevRekorder(h.teile);
    await r.starte();
    await r.sende();
    const snapId = r.zustand().snapshots[0].id;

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

  it("kürzt Bilder bei QuotaExceededError auf max. 6 Bilder bzw. ohne Bilder", async () => {
    const quotaError = () => new DOMException("Quota exceeded", "QuotaExceededError");
    const daten = new Map<string, string>();
    let versuche = 0;
    const h = testTeile({
      speicher: {
        lies: (k) => daten.get(k) ?? null,
        schreib: (k, v) => {
          versuche++;
          const parsed = JSON.parse(v) as { snapshots: { dataUrl: string | null }[] };
          const mitBild = parsed.snapshots.filter((s) => s.dataUrl !== null).length;
          if (mitBild > 6) throw quotaError();
          daten.set(k, v);
        },
        loesche: (k) => {
          daten.delete(k);
        },
      },
    });
    const r = neuerDevRekorder(h.teile);
    await r.starte();
    for (let i = 0; i < 7; i++) {
      h.vorwaerts(2000);
      await r.kommentarHinzufuegen(`Schritt ${i + 1}`, "text");
    }

    await r.stoppe();
    expect(versuche).toBe(2);
    const gespeichert = JSON.parse(daten.get(REKORDER_PAKET_KEY)!) as { snapshots: { dataUrl: string | null }[] };
    expect(gespeichert.snapshots).toHaveLength(8);
    expect(gespeichert.snapshots.filter((s) => s.dataUrl !== null)).toHaveLength(6);
    expect(r.zustand().meldung).toContain("lokal gespeichert");

    // Fallback to 0 images when 6 images still exceed quota
    daten.clear();
    const hOhne = testTeile({
      speicher: {
        lies: (k) => daten.get(k) ?? null,
        schreib: (k, v) => {
          const parsed = JSON.parse(v) as { snapshots: { dataUrl: string | null }[] };
          if (parsed.snapshots.some((s) => s.dataUrl !== null)) throw quotaError();
          daten.set(k, v);
        },
        loesche: (k) => {
          daten.delete(k);
        },
      },
    });
    const rOhne = neuerDevRekorder(hOhne.teile);
    await rOhne.starte();
    await rOhne.stoppe();
    const ohneBilder = JSON.parse(daten.get(REKORDER_PAKET_KEY)!) as { snapshots: { dataUrl: string | null }[] };
    expect(ohneBilder.snapshots.every((s) => s.dataUrl === null)).toBe(true);
    expect(rOhne.zustand().meldung).toContain("lokal gespeichert");
  });

  it("meldet bei komplettem QuotaExceededError-Fehlschlag in stoppe() einen Speicherfehler", async () => {
    const h = testTeile({
      speicher: {
        lies: () => null,
        schreib: () => {
          throw new DOMException("Quota exceeded", "QuotaExceededError");
        },
        loesche: () => {},
      },
    });
    const r = neuerDevRekorder(h.teile);
    await r.starte();
    const paket = await r.stoppe();

    expect(paket).not.toBeNull();
    expect(r.zustand().phase).toBe("ruhe");
    expect(r.zustand().meldung).toContain("Speicherlimit erreicht");
    expect(r.zustand().meldung).not.toContain("Paket #1 lokal gespeichert");
  });

  it("verwirft verspätete Snapshots nach erledigeUndLoesche() und verhindert Doppelklick-Race bei stoppe()", async () => {
    const resolver: Array<(v: { dataUrl: string | null; hinweis: string | null }) => void> = [];
    const h = testTeile({
      nimmSnapshot: vi.fn(
        () =>
          new Promise<{ dataUrl: string | null; hinweis: string | null }>((resolve) => {
            resolver.push(resolve);
          }),
      ),
    });
    const r = neuerDevRekorder(h.teile);

    await r.starte();
    const kommentar = r.kommentarHinzufuegen("Langsamer Kommentar", "text");
    r.erledigeUndLoesche();
    resolver.shift()!({ dataUrl: "data:image/png;base64,LATE", hinweis: null });
    await kommentar;
    expect(r.zustand().snapshots).toHaveLength(0);
    expect(r.zustand().ereignisse).toHaveLength(0);
    expect(r.zustand().kommentare).toHaveLength(0);

    await r.starte();
    const stopp1 = r.stoppe();
    const stopp2 = r.stoppe();
    expect(resolver).toHaveLength(1);
    resolver.shift()!({ dataUrl: "data:image/png;base64,STOPP", hinweis: null });

    const [p1, p2] = await Promise.all([stopp1, stopp2]);
    expect(p1?.paketNr).toBe(1);
    expect(p2).toBeNull();
    expect(r.zustand().phase).toBe("ruhe");
    expect(r.zustand().gesendet).toBe(1);
    expect(r.zustand().snapshots.filter((s) => s.ausloeser === "stopp")).toHaveLength(1);
  });
});
