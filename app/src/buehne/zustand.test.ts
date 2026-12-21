import { afterEach, describe, expect, it } from "vitest";
import { loescheLektionKontext, setzeKontext } from "../feedback/kontext";
import { Bruecke } from "../applet/bruecke";
import { testFeder } from "../applet/test-applet";
import { anmelden } from "./live";
import {
  appZustand,
  gezeigtesBrett,
  meldeBrett,
  meldeBuehne,
  meldeGeteilt,
  meldeKisten,
  meldePdf,
  meldeSeite,
  meldeSpieler,
  meldeStartseite,
  meldeWartet,
} from "./zustand";

describe("appZustand", () => {
  afterEach(() => {
    meldeBuehne(null);
    meldeBuehne(null, true);
    meldeSeite(null);
    meldeBrett("B-FENSTER", null);
    meldeBrett("B-LINKS", null);
    meldeBrett("B-SEITE", null);
    meldeKisten("B-FENSTER", null);
    meldeKisten("B-SEITE", null);
    meldeWartet(null);
    meldeWartet(null, true);
    meldePdf(null);
    meldePdf(null, true);
    meldePdf(null, "links");
    meldeGeteilt(false);
    meldeSpieler(false);
    meldeStartseite(null);
    loescheLektionKontext();
  });

  it("names what the stage shows", () => {
    expect(appZustand().buehne).toBeNull();
    meldeBuehne({ art: "applet", key: "gauss", titel: "Gauß" });
    expect(appZustand().buehne).toEqual({ art: "applet", key: "gauss", titel: "Gauß" });
    meldeBuehne({ art: "tafel", tafel: "01JC8Z5Q6V3T9X0M2K4N7R8S1A", titel: "Gitter" });
    expect(appZustand().buehne).toEqual({ art: "tafel", tafel: "01JC8Z5Q6V3T9X0M2K4N7R8S1A", titel: "Gitter" });
  });

  it("names the page the learner turned to in a PDF on the stage", () => {
    meldeBuehne({ art: "pdf", datei: "optik.pdf", seite: 12 });
    meldePdf({ datei: "optik.pdf", seite: 14 }, true);
    expect(appZustand().buehne).toEqual({ art: "pdf", datei: "optik.pdf", seite: 14 });
    // Another PDF open in the view under it says nothing about the stage's.
    meldePdf({ datei: "andere.pdf", seite: 3 });
    expect(appZustand()).toMatchObject({ pdf: { datei: "optik.pdf", seite: 14 }, buehne: { seite: 14 } });
  });

  it("names a running lesson only while its player is on screen", () => {
    setzeKontext({ lektion: "L-ALT", schritt: "s-1" });
    expect(appZustand().lektion).toBeNull();
    meldeSpieler(true);
    expect(appZustand().lektion).toEqual({ id: "L-ALT", schritt: "s-1" });
  });

  it("names the lesson of an open start page, before another running one", () => {
    setzeKontext({ lektion: "L-ALT", schritt: "s-1" });
    meldeSpieler(true);
    expect(appZustand().lektion).toEqual({ id: "L-ALT", schritt: "s-1" });
    meldeStartseite("L-NEU");
    expect(appZustand().lektion).toEqual({ id: "L-NEU", schritt: null });
    meldeStartseite(null);
    expect(appZustand().lektion).toEqual({ id: "L-ALT", schritt: "s-1" });
  });

  it("reports the tutor window and only what it shows", () => {
    setzeKontext({ ansicht: "lernen", lektion: "L-ALT", schritt: "s-1" });
    meldeSpieler(true);
    meldePdf({ datei: "blatt.pdf", seite: 2 });
    meldeBuehne({ art: "applet", key: "gauss", titel: "Gauß" });
    expect(appZustand()).toMatchObject({ ansicht: "tutor", pdf: null, lektion: null, buehne: { art: "applet" } });
    // A lesson in the window is its player, as in "Lernen".
    meldeBuehne({ art: "lektion", lektion: "L-ALT", titel: "Federpendel", thema: null, schritt: null });
    expect(appZustand()).toMatchObject({ ansicht: "tutor", pdf: null, lektion: { id: "L-ALT", schritt: "s-1" }, buehne: null });
    meldeBuehne(null);
    expect(appZustand()).toMatchObject({ ansicht: "lernen", pdf: { datei: "blatt.pdf", seite: 2 } });
    // The app's tutor page is not the window.
    setzeKontext({ ansicht: "tutor" });
    expect(appZustand().ansicht).toBe("tutor-seite");
  });

  it("beside the window also reports the view on screen (BUEHNE-10)", () => {
    meldeGeteilt(true);
    const tafel = { art: "tafel", tafel: "01JC8Z5Q6V3T9X0M2K4N7R8S1A", titel: "Gitter" } as const;
    // Lesson left, tafel right: the lesson counts.
    setzeKontext({ ansicht: "lernen", lektion: "L-ALT", schritt: "s-1" });
    meldeSpieler(true);
    meldeBuehne(tafel);
    expect(appZustand()).toMatchObject({ ansicht: "tutor", lektion: { id: "L-ALT", schritt: "s-1" }, buehne: tafel, split: true });
    meldeSpieler(false);
    // Sheet left, tafel right: the sheet's PDF counts.
    meldePdf({ datei: "blatt.pdf", seite: 2 });
    expect(appZustand()).toMatchObject({ pdf: { datei: "blatt.pdf", seite: 2 }, buehne: tafel });
    // Sheet left, PDF right: the window's PDF wins, whichever reported last or went first.
    meldeBuehne({ art: "pdf", datei: "skript.pdf", seite: 5 });
    meldePdf({ datei: "skript.pdf", seite: 6 }, true);
    meldePdf({ datei: "blatt.pdf", seite: 3 });
    expect(appZustand()).toMatchObject({ pdf: { datei: "skript.pdf", seite: 6 }, buehne: { datei: "skript.pdf", seite: 6 } });
    meldePdf(null);
    expect(appZustand().pdf).toEqual({ datei: "skript.pdf", seite: 6 });
  });

  it("reports the left side apart, and the view under it no more (BUEHNE-10)", () => {
    meldeGeteilt(true);
    const tafel = { art: "tafel", tafel: "01JC8Z5Q6V3T9X0M2K4N7R8S1A", titel: "Gitter" } as const;
    meldeBuehne(tafel);
    meldePdf({ datei: "eigenes.pdf", seite: 1 });
    meldeBuehne({ art: "pdf", datei: "blatt.pdf", seite: 2 }, true);
    meldePdf({ datei: "blatt.pdf", seite: 3 }, "links");
    expect(appZustand()).toMatchObject({
      ansicht: "tutor",
      pdf: null,
      buehne: tafel,
      links: { buehne: { art: "pdf", datei: "blatt.pdf", seite: 3 }, pdf: { datei: "blatt.pdf", seite: 3 }, applet: null, buehne_wartet: null },
    });
    meldeBuehne(null, true);
    expect(appZustand()).toMatchObject({ pdf: { datei: "eigenes.pdf", seite: 1 }, links: null });
  });

  it("prioritizes gezeigtesBrett (buehne > links > seite), merges kisten, and hides seite when covered", () => {
    const sicht = (id: string, schritt: number) => ({ id, schritt, schritte: 5 });
    const kiste: Record<string, [number, number, number, number]> = { k1: [10, 20, 100, 50] };
    meldeSeite({ art: "brett", brett: "B-SEITE", titel: "Seite" });
    meldeBrett("B-SEITE", sicht("B-SEITE", 1));
    meldeKisten("B-SEITE", kiste);
    expect(gezeigtesBrett()).toEqual({ id: "B-SEITE", schritt: 1, schritte: 5, kisten: kiste });
    expect(appZustand().brett).toEqual({ id: "B-SEITE", schritt: 1, schritte: 5, kisten: kiste });

    // Opening a non-split stage hides seite.
    meldeBuehne({ art: "applet", key: "gauss", titel: "Gauß" });
    expect(gezeigtesBrett()).toBeNull();
    // Split stage reveals seite again, unless left side covers it.
    meldeGeteilt(true);
    expect(gezeigtesBrett()?.id).toBe("B-SEITE");

    meldeBuehne({ art: "brett", brett: "B-LINKS", titel: "Links" }, true);
    meldeBrett("B-LINKS", sicht("B-LINKS", 2));
    expect(gezeigtesBrett()?.id).toBe("B-LINKS");

    meldeBuehne({ art: "brett", brett: "B-FENSTER", titel: "Fenster" });
    meldeBrett("B-FENSTER", sicht("B-FENSTER", 3));
    expect(gezeigtesBrett()?.id).toBe("B-FENSTER");
  });

  it("reports waiting commands on right and left sides even when links itself is null", () => {
    const w = { befehl: { art: "applet", key: "gauss", titel: "Gauß" } as const, seit: "2026-12-21T17:00:00Z" };
    meldeWartet(w);
    meldeWartet(w, true);
    expect(appZustand()).toMatchObject({
      buehne_wartet: w,
      links: { buehne: null, pdf: null, applet: null, buehne_wartet: w, brett: null },
    });
  });
});

describe("appZustand applet (BUEHNE-8)", () => {
  it("names the applet on screen with its live values", () => {
    expect(appZustand().applet).toBeNull();
    const el = { isConnected: true, closest: () => null } as unknown as HTMLElement;
    const abmelden = anmelden(el, testFeder.meta, new Bruecke({ postMessage() {} }), () => false);
    expect(appZustand().applet).toMatchObject({ key: "test-feder", werte: {} });
    abmelden();
    expect(appZustand().applet).toBeNull();
  });
});
