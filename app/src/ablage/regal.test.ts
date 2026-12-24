import { describe, expect, it } from "vitest";
import type { Blatt, Leseplan, PruefungKurz } from "../api";
import type { LektionKurz } from "../lernen/typen";
import { filtereRegal, KEINE_DATEN, regal, type Ding, type FachDaten } from "./regal";

const lektion = (id: string, thema: string | null, x: Partial<LektionKurz> = {}): LektionKurz => ({
  id,
  titel: `Lektion ${id}`,
  fach: "F",
  thema,
  dauer_min: 15,
  stufe: "C",
  begonnen: false,
  abgeschlossen: false,
  zuletzt: null,
  ...x,
});
const plan: Leseplan = {
  fach: "F",
  titel: "Skript Optik",
  naechster: "3.2",
  offen: 2,
  offen_optional: 0,
  gelesen: 1,
  minuten_offen: 0,
  kaputt: [],
  abschnitte: [
    { nr: "3.1", titel: "Fermat", art: "lesen", quelle: null, seiten: "38-40", link: "optik.pdf#page=38", minuten: null, themen: [{ id: "T1", titel: "Fermat" }], optional: false, gelesen: true, am: null },
    { nr: "3.2", titel: "Brechung", art: "lesen", quelle: null, seiten: "41", link: "optik.pdf#page=41", minuten: null, themen: [{ id: "T2", titel: "Brechung" }], optional: false, gelesen: false, am: null },
  ],
};
const teil = (nr: string, themen: string[], stand: "offen" | "allein" | "hilfe") => ({
  nr,
  titel: null,
  punkte: 2,
  abgabe: null,
  abgabe_ab: null,
  stand,
  uebung: "offen" as const,
  zweck: "koennen" as const,
  am: null,
  wieder: false,
  themen,
  quelle: null,
  link: null,
  hinweise: [],
  lektionen: [],
  notizen: [],
  ansatz: null,
});
const blatt: Blatt = {
  id: "B4",
  titel: "Blatt 4",
  fach: "F",
  abgabe: null,
  abgabe_ab: null,
  link: "blatt-04.pdf",
  zweck: "koennen",
  frist: null,
  teile: [teil("1", ["T2"], "allein"), teil("2", [], "offen")],
  offen: 1,
  allein: 1,
  hilfe: 0,
};
const pruefung = (id: string, unberuehrt: boolean): PruefungKurz => ({
  id,
  titel: `Prüfung ${id}`,
  datum: null,
  art: "pruefung",
  dauer_min: 90,
  max: 20,
  unberuehrt,
  teilaufgaben: unberuehrt ? null : [],
  link: unberuehrt ? null : "alt.pdf#page=2",
});
const daten: FachDaten = {
  lektionen: [lektion("L1", "T2", { begonnen: true }), lektion("L2", "T2", { rolle: "uebung", abgeschlossen: true }), lektion("L3", null)],
  anschauen: [
    { thema: "T2", eintraege: [{ art: "tafel", ziel: "TA", titel: "Brechung", datum: "2026-11-10", kaputt: null }, { art: "applet", ziel: "ap", titel: "Grenzfläche", datum: null, kaputt: "meta.json fehlt" }] },
    { thema: null, eintraege: [{ art: "tafel", ziel: "TF", titel: "Frei", datum: null, kaputt: null }] },
  ],
  plan,
  blaetter: [blatt],
  pruefungen: [pruefung("P1", false), pruefung("P2", true), { ...pruefung("B4", false), art: "uebung" }],
};

describe("regal", () => {
  it("puts a topic's things in the four compartments, each with its word from the core", () => {
    const [pfade, tafeln, applets, unterlagen] = regal(daten, "T2");
    expect(pfade.map((d) => [d.titel, d.zusatz, d.status.wort])).toEqual([
      ["Lektion L1", "Lernpfad, 15 Minuten", "begonnen"],
      ["Lektion L2", "Übung, 15 Minuten", "abgeschlossen"],
    ]);
    expect(pfade[0].ziel).toEqual({ art: "lektion", ziel: "L1", titel: "Lektion L1" });
    expect(tafeln.map((d) => [d.titel, d.status.wort, d.ziel?.ziel])).toEqual([["Brechung", KEINE_DATEN, "TA"]]);
    // A broken applet says why and cannot be opened.
    expect(applets.map((d) => [d.zusatz, d.status.wort, d.ziel])).toEqual([["Lässt sich nicht öffnen: meta.json fehlt", "kaputt", null]]);
    // The plan with only this topic's section, and the sheet with only its parts of this topic.
    expect(unterlagen.map((d) => [d.titel, d.teile?.map((t) => [t.titel, t.zusatz, t.status.wort])])).toEqual([
      ["Skript Optik", [["3.2 Brechung", "S. 41", "offen"]]],
      ["Blatt 4", [["Aufgabe 1", null, "allein"]]],
    ]);
    expect(unterlagen[0].teile![0].ziel).toEqual({ art: "pdf", ziel: "optik.pdf#page=41", titel: "Brechung" });
  });

  it("keeps compartments in place when a topic has nothing", () => {
    expect(regal(daten, "T9")).toEqual([[], [], [], []]);
  });

  it("shows the whole subject: what has no topic, every Unterlage, a held-back exam covered", () => {
    const [pfade, tafeln, applets, unterlagen] = regal(daten, null);
    expect(pfade.map((d) => d.titel)).toEqual(["Lektion L3"]);
    expect(tafeln.map((d) => d.titel)).toEqual(["Frei"]);
    expect(applets).toEqual([]);
    expect(unterlagen.map((d) => [d.titel, d.status.wort, d.ziel?.ziel ?? null, d.teile?.length ?? null])).toEqual([
      ["Skript Optik", "läuft", "optik.pdf#page=41", null],
      ["Blatt 4", "läuft", "blatt-04.pdf", 2],
      ["Prüfung P1", KEINE_DATEN, "alt.pdf#page=2", null],
      ["Prüfung P2", "unberührt", null, null],
    ]);
    expect(unterlagen[3].zusatz).toBe("Altprüfung, bleibt unberührt für die Probeprüfung");
  });
});

describe("filtereRegal", () => {
  it("returns all entries unchanged for empty or whitespace queries", () => {
    const voll = regal(daten, "T2");
    expect(filtereRegal(voll, "")).toEqual(voll);
    expect(filtereRegal(voll, "   ")).toEqual(voll);
  });

  it("filters case-insensitively by titel, zusatz, and status", () => {
    const voll = regal(daten, "T2");
    const [pfade, tafeln, applets, unterlagen] = filtereRegal(voll, "BRECHUNG");
    expect(pfade).toEqual([]);
    expect(tafeln.map((d) => d.titel)).toEqual(["Brechung"]);
    expect(applets).toEqual([]);
    // Parent "Skript Optik" is kept with its matching section "3.2 Brechung".
    expect(unterlagen.map((d) => [d.titel, d.teile?.map((t) => t.titel)])).toEqual([
      ["Skript Optik", ["3.2 Brechung"]],
    ]);

    const nachZusatz = filtereRegal(voll, "übung");
    expect(nachZusatz[0].map((d) => d.titel)).toEqual(["Lektion L2"]);
    expect(nachZusatz[3].map((d) => d.titel)).toEqual(["Blatt 4"]);

    const nachStatus = filtereRegal(voll, "kaputt");
    expect(nachStatus[2].map((d) => d.titel)).toEqual(["Grenzfläche"]);
  });

  it("finds umlauts and ß without typing them, in titles, status and parts", () => {
    const voll = regal({ ...daten, lektionen: [lektion("L9", "T2", { titel: "Größe messen" })] }, "T2");
    for (const suche of ["grosse", "GRÖSSE", "größe"]) {
      expect(filtereRegal(voll, suche)[0].map((d) => d.titel)).toEqual(["Größe messen"]);
    }
    expect(filtereRegal(voll, "ubung")[3].map((d) => d.titel)).toEqual(["Blatt 4"]);
    expect(filtereRegal(voll, "grenzflache")[2].map((d) => d.titel)).toEqual(["Grenzfläche"]);
    const teil: Ding = { id: "t", titel: "Aufgabe 1: Lösung", zusatz: null, status: { wort: "offen", klasse: "offen" }, ziel: null };
    const blatt: Ding = { ...teil, id: "b", titel: "Blatt", status: { wort: "läuft", klasse: "laeuft" }, teile: [teil, { ...teil, id: "u", titel: "Aufgabe 2" }] };
    expect(filtereRegal([[], [], [], [blatt]], "losung")[3][0].teile).toEqual([teil]);
    expect(filtereRegal([[], [], [], [blatt]], "lauft")[3]).toEqual([blatt]);
  });

  it("keeps all child teile when the parent matches, and only matching teile otherwise", () => {
    const ganz = regal(daten, null);
    const nachBlatt = filtereRegal(ganz, "blatt 4");
    expect(nachBlatt[3][0].teile?.length).toBe(2);

    const nachAufgabe = filtereRegal(ganz, "aufgabe 2");
    expect(nachAufgabe[3].map((d) => [d.titel, d.teile?.map((t) => t.titel)])).toEqual([
      ["Blatt 4", ["Aufgabe 2"]],
    ]);
  });
});

