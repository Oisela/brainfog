import { afterEach, describe, expect, it } from "vitest";
import { loescheLektionKontext, setzeKontext } from "../feedback/kontext";
import { Bruecke } from "../applet/bruecke";
import { testFeder } from "../applet/test-applet";
import { anmelden } from "./live";
import { appZustand, meldeBuehne, meldeGeteilt, meldePdf, meldeSpieler, meldeStartseite } from "./zustand";
describe("appZustand", () => {
    afterEach(() => {
        meldeBuehne(null);
        meldeBuehne(null, true);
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
        const tafel = { art: "tafel", tafel: "01JC8Z5Q6V3T9X0M2K4N7R8S1A", titel: "Gitter" };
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
        const tafel = { art: "tafel", tafel: "01JC8Z5Q6V3T9X0M2K4N7R8S1A", titel: "Gitter" };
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
});
describe("appZustand applet (BUEHNE-8)", () => {
    it("names the applet on screen with its live values", () => {
        expect(appZustand().applet).toBeNull();
        const el = { isConnected: true, closest: () => null };
        const abmelden = anmelden(el, testFeder.meta, new Bruecke({ postMessage() { } }), () => false);
        expect(appZustand().applet).toMatchObject({ key: "test-feder", werte: {} });
        abmelden();
        expect(appZustand().applet).toBeNull();
    });
});
