import { describe, expect, it } from "vitest";
import {
  berechneCortexFortschritt,
  findePassendenOrdner,
  gruppiereAufgabenModus,
  gruppiereMultiQuellen,
  gruppiereNachKapiteln,
  multiQuellenTypLabel,
  ordneMaterialZuThema,
  passtCortexName,
  type CortexAufgabeEintrag,
  type CortexLektionRef,
  type CortexPruefungEintrag,
  type CortexThemaPunkt,
  type CortexWhiteboardRef,
} from "./cortexZentrale";

describe("cortexZentrale", () => {
  describe("berechneCortexFortschritt", () => {
    it("returns 0% cleanly for empty inputs", () => {
      const f = berechneCortexFortschritt([], [], []);
      expect(f).toEqual({
        prozent: 0,
        anteil: 0,
        erledigt: 0,
        gesamt: 0,
        themen: { erledigt: 0, gesamt: 0 },
        aufgaben: { erledigt: 0, gesamt: 0 },
        lektionen: { erledigt: 0, gesamt: 0 },
      });
    });

    it("computes deterministic progress across topics, exercises and lessons", () => {
      const f = berechneCortexFortschritt(
        [
          { id: "t1", kaestchen: "sitzt" },
          { id: "t2", anfang: true },
          { id: "t3", stand: "mit_hilfe" },
        ],
        [
          { titel: "Aufgabe 1", stand: "allein" },
          { titel: "Aufgabe 2", uebung: "gerechnet" },
          { titel: "Aufgabe 3", uebung: "offen" },
        ],
        [
          { id: "l1", status: "erledigt" },
          { id: "l2", status: "bereit" },
        ],
      );
      expect(f.themen).toEqual({ erledigt: 2, gesamt: 3 });
      expect(f.aufgaben).toEqual({ erledigt: 2, gesamt: 3 });
      expect(f.lektionen).toEqual({ erledigt: 1, gesamt: 2 });
      expect(f.erledigt).toBe(5);
      expect(f.gesamt).toBe(8);
      expect(f.prozent).toBe(63);
      expect(f.anteil).toBeCloseTo(5 / 8);
    });
  });

  describe("gruppiereMultiQuellen", () => {
    it("groups PDFs, notes, speech/lectures and whiteboards with counts and deduplication", () => {
      const res = gruppiereMultiQuellen(
        [
          { kennung: "f1", pfad: "Elektrostatik/skript.pdf", art: "hauptskriptum" },
          { kennung: "f2", pfad: "Elektrostatik/blatt1.pdf", art: "uebungsblatt" },
          { kennung: "f3", pfad: "Elektrostatik/formeln.md", art: null },
          { kennung: "f4", pfad: "Elektrostatik/vorlesung-01.m4a", art: null },
          // duplicate ID should not be double-counted
          { kennung: "f1", pfad: "Elektrostatik/skript.pdf", art: "hauptskriptum" },
        ],
        [
          { id: "n1", titel: "Gauss-Zusammenfassung", gedanke: false },
          { id: "n2", titel: "Sprachnotiz Potential", gedanke: true },
        ],
        [{ id: "v1", titel: "VL 02 Maxwell-Gleichungen" }],
        [{ id: "wb1", titel: "Tafel Gauss-Satz", cortex: "Elektrostatik" }],
      );

      expect(res.zaehler).toEqual({
        pdf: 2,
        notiz: 2,
        sprache: 3,
        whiteboard: 1,
      });
      expect(res.gesamt).toBe(8);
      expect(res.gruppen.map((g) => g.typ)).toEqual(["pdf", "notiz", "sprache", "whiteboard"]);
      expect(multiQuellenTypLabel("sprache", "de")).toBe("Sprache");
      expect(multiQuellenTypLabel("sprache", "en")).toBe("Audio");
    });

    it("omits empty groups while keeping zeroed counters", () => {
      const res = gruppiereMultiQuellen([{ kennung: "f1", pfad: "skript.pdf" }]);
      expect(res.gesamt).toBe(1);
      expect(res.gruppen).toHaveLength(1);
      expect(res.gruppen[0].typ).toBe("pdf");
      expect(res.zaehler).toEqual({ pdf: 1, notiz: 0, sprache: 0, whiteboard: 0 });
    });
  });

  describe("ordneMaterialZuThema", () => {
    const themen: CortexThemaPunkt[] = [
      { id: "t-gauss", titel: "Gaußscher Satz" },
      { id: "t-pot", titel: "Elektrisches Potential" },
    ];

    it("maps whiteboards and lessons by ID or normalized title and collects unmatched in Weitere", () => {
      const whiteboards: CortexWhiteboardRef[] = [
        { id: "wb1", titel: "Skizze 1", themaId: "t-gauss" },
        { id: "wb2", titel: "Übung: Elektrisches Potential" },
        { id: "wb3", titel: "Freie Notiztafel" },
      ];
      const lektionen: CortexLektionRef[] = [
        { id: "l1", titel: "Lektion Gaussscher Satz", themaTitel: "Gaußscher Satz", status: "bereit" },
        { id: "l2", titel: "Allgemeiner Einstieg", status: "offen" },
      ];

      const gruppen = ordneMaterialZuThema(themen, whiteboards, lektionen);
      expect(gruppen).toHaveLength(3);
      expect(gruppen[0].id).toBe("t-gauss");
      expect(gruppen[0].whiteboards.map((w) => w.id)).toEqual(["wb1"]);
      expect(gruppen[0].lektionen.map((l) => l.id)).toEqual(["l1"]);
      expect(gruppen[1].id).toBe("t-pot");
      expect(gruppen[1].whiteboards.map((w) => w.id)).toEqual(["wb2"]);
      expect(gruppen[2].istFallback).toBe(true);
      expect(gruppen[2].titel).toBe("Weitere");
      expect(gruppen[2].whiteboards.map((w) => w.id)).toEqual(["wb3"]);
      expect(gruppen[2].lektionen.map((l) => l.id)).toEqual(["l2"]);
    });

    it("omits fallback group when all items match a topic", () => {
      const gruppen = ordneMaterialZuThema(
        themen,
        [{ id: "wb1", titel: "Skizze", themaId: "t-gauss" }],
        [],
      );
      expect(gruppen).toHaveLength(2);
      expect(gruppen.some((g) => g.istFallback)).toBe(false);
    });
  });

  describe("gruppiereAufgabenModus", () => {
    it("places exams before exercise sheets, splits open/done tasks and links sub-topics", () => {
      const themen: CortexThemaPunkt[] = [
        { id: "t-gauss", titel: "Gaußscher Satz" },
        { id: "t-pot", titel: "Elektrisches Potential" },
        { id: "t-kap", titel: "Kapazität" },
      ];
      const pruefungen: CortexPruefungEintrag[] = [
        { id: "b1", titel: "Übungsblatt 1", art: "uebung", themenIds: ["t-gauss"] },
        { id: "p1", titel: "Klausur 2024", art: "altpruefung", aufgespart: true },
        { id: "pp1", titel: "Probeprüfung 1", art: "probepruefung", themenIds: ["t-kap"] },
      ];
      const aufgaben: CortexAufgabeEintrag[] = [
        { id: "a1", titel: "Aufgabe 1a", pruefung: "b1", themaId: "t-pot", stand: "offen" },
        { id: "a2", titel: "Aufgabe 1b", pruefung: "b1", themaId: "t-gauss", stand: "allein" },
        { id: "a3", titel: "Klausuraufgabe 2", pruefung: "p1", themaTitel: "Elektrisches Potential", stand: "mit_hilfe" },
        { id: "a4", titel: "Bonusaufgabe", themaId: "t-kap", stand: "offen" },
      ];

      const modus = gruppiereAufgabenModus(pruefungen, aufgaben, themen);
      expect(modus.map((m) => m.id)).toEqual(["pp1", "p1", "b1", "__weitere_aufgaben__"]);

      const klausur = modus[1];
      expect(klausur.aufgespart).toBe(true);
      expect(klausur.offeneAufgaben.map((a) => a.id)).toEqual(["a3"]);
      expect(klausur.verknuepfteThemen.map((t) => t.id)).toEqual(["t-pot"]);

      const blatt = modus[2];
      expect(blatt.offeneAufgaben.map((a) => a.id)).toEqual(["a1"]);
      expect(blatt.erledigteAufgaben.map((a) => a.id)).toEqual(["a2"]);
      expect(blatt.verknuepfteThemen.map((t) => t.id)).toEqual(["t-gauss", "t-pot"]);

      const rest = modus[3];
      expect(rest.offeneAufgaben.map((a) => a.id)).toEqual(["a4"]);
      expect(rest.verknuepfteThemen.map((t) => t.id)).toEqual(["t-kap"]);
    });
  });

  describe("findePassendenOrdner & passtCortexName", () => {
    const ordner = [
      { ordner: "10-Quantenmechanik" },
      { ordner: "04-E4-Festkoerper" },
      { ordner: "Optik" },
      { ordner: "T4_Statistische_Physik" },
    ];

    it("matches exact, numeric-prefix-stripped, kurz-token and substring folders robustly", () => {
      expect(findePassendenOrdner({ id: "F-OPTIK", titel: "Optik" }, ordner)?.ordner).toBe("Optik");
      expect(findePassendenOrdner({ id: "F-T3", titel: "T3 Quantenmechanik", kurz: "T3" }, ordner)?.ordner).toBe(
        "10-Quantenmechanik",
      );
      expect(findePassendenOrdner({ id: "F-E4", titel: "E4 Festkörperphysik", kurz: "E4" }, ordner)?.ordner).toBe(
        "04-E4-Festkoerper",
      );
      expect(findePassendenOrdner({ id: "F-T4", titel: "Thermodynamik", kurz: "T4" }, ordner)?.ordner).toBe(
        "T4_Statistische_Physik",
      );
      expect(findePassendenOrdner({ id: "F-BIO", titel: "Biologie", kurz: "B1" }, ordner)).toBeNull();
    });

    it("matches Cortex tags regardless of case or leading numeric prefix", () => {
      expect(passtCortexName("e4", ["E4 Festkörperphysik", "E4"])).toBe(true);
      expect(passtCortexName("10-Quantenmechanik", ["Quantenmechanik"])).toBe(true);
      expect(passtCortexName("Optik", ["Thermodynamik"])).toBe(false);
    });
  });

  describe("gruppiereNachKapiteln", () => {
    it("groups subject chapters with per-chapter progress and enriches from SkriptCache.toc", () => {
      const gruppen = gruppiereNachKapiteln(
        [
          { id: "t1", titel: "Gitter", kapitel: 1, kapitelTitel: "Kristalle", stand: "allein" },
          { id: "t2", titel: "Bravais", kapitel: 1, stand: "offen" },
          { id: "t3", titel: "Phononen", kapitel: 2, stand: "offen" },
        ],
        [
          { id: "a1", titel: "Blatt 1.1", themaId: "t1", stand: "allein" },
          { id: "a2", titel: "Blatt 2.1", themaId: "t3", stand: "offen" },
        ],
        [{ id: "wb1", titel: "Tafel Gitter", themaId: "t1" }],
        [{ id: "l1", titel: "Lektion Gitter", themaId: "t1", status: "erledigt" }],
        [
          { titel: "1. Kristallstruktur", ebene: 1, von: 1, bis: 20 },
          { titel: "2. Gitterschwingungen", ebene: 1, von: 21, bis: 45 },
          { titel: "3. Elektronen im Festkörper", ebene: 1, von: 46, bis: 72 },
        ],
      );

      expect(gruppen.map((g) => g.id)).toEqual(["kap-1", "kap-2", "toc-3"]);
      // Chapter 1: t1 (done) + t2 (open) + a1 (done) + l1 (done) => 3/4 = 75%
      expect(gruppen[0].titel).toBe("Kristalle");
      expect(gruppen[0].seiteVon).toBe(1);
      expect(gruppen[0].seiteBis).toBe(20);
      expect(gruppen[0].fortschritt.prozent).toBe(75);
      expect(gruppen[0].punkte[0].aufgaben.map((a) => a.id)).toEqual(["a1"]);

      // Chapter 2 gets missing title from TOC
      expect(gruppen[1].titel).toBe("2. Gitterschwingungen");
      expect(gruppen[1].fortschritt.prozent).toBe(0);

      // Chapter 3 comes from TOC with 0% progress
      expect(gruppen[2].titel).toBe("3. Elektronen im Festkörper");
      expect(gruppen[2].seiteVon).toBe(46);
    });

    it("builds chapters from SkriptCache.toc when topics have no chapter numbers yet", () => {
      const gruppen = gruppiereNachKapiteln(
        [{ id: "t1", titel: "Elektrostatik Einführung", stand: "allein" }],
        [],
        [],
        [],
        [
          { titel: "1. Elektrostatik", ebene: 1, von: 1, bis: 30 },
          { titel: "2. Magnetostatik", ebene: 1, von: 31, bis: 60 },
        ],
      );
      expect(gruppen.map((g) => g.id)).toEqual(["toc-1", "toc-2"]);
      expect(gruppen[0].punkte.map((p) => p.id)).toEqual(["t1"]);
      expect(gruppen[0].fortschritt.prozent).toBe(100);
      expect(gruppen[1].punkte).toHaveLength(0);
    });

    it("sorts subject and PDF-TOC chapters numerically even when chapter 1 is missing in subject topics", () => {
      const gruppen = gruppiereNachKapiteln(
        [{ id: "t2", titel: "Wellen", kapitel: 2, kapitelTitel: "Wellenoptik", stand: "offen" }],
        [],
        [],
        [],
        [
          { titel: "1. Geometrische Optik", ebene: 1, von: 1, bis: 15 },
          { titel: "2. Wellenoptik", ebene: 1, von: 16, bis: 35 },
          { titel: "3. Quantenoptik", ebene: 1, von: 36, bis: 50 },
        ],
      );
      expect(gruppen.map((g) => g.id)).toEqual(["toc-1", "kap-2", "toc-3"]);
    });
  });
});


