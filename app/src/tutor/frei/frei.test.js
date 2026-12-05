import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { lernpfadSchritt } from "../../lernen/lernpfad";
import { formelTeile } from "../../markdown/render";
import { Formeltext } from "../../markdown/Formeltext";
import { BlattVorschauKarte } from "./BlattBereich";
import { FreiPanel, KarteZeile } from "./FreiPanel";
import { FreiSteuerung } from "./steuerung";
import { hoereVorlagen } from "../anfrage";
import { lesezeit } from "../../brett/block";
import { chat } from "../../brett/chat";
import { invoke } from "@tauri-apps/api/core";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null), Channel: class {
    } }));
const STAND = { bereit: true, grund: null, budget: null, verlauf: [], laeuft: false };
const KONTEXT = { ansicht: "heute", fach: null, blatt: null };
function api(teil = {}) {
    return {
        stand: async () => STAND,
        frage: async () => ({ text: "Ja.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] }),
        leeren: async () => { },
        oeffnen: async () => { },
        loeschen: async () => { },
        vorhabenAusfuehren: async () => { },
        vorhabenVerwerfen: async () => { },
        blattLesen: async () => {
            throw new Error("nicht erwartet");
        },
        blattEintragen: async () => ({ blatt: "B", fach: "F" }),
        abbrechen: async () => { },
        ...teil,
    };
}
const VORSCHAU = {
    schluessel: "S",
    kosten_usd: 0.01,
    warnungen: [],
    vorschau: {
        fach: null,
        titel: "Blatt 3",
        abgabe: null,
        abgabe_ab: null,
        teile: [{ nr: "1a", titel: null, abgabe: null, abgabe_ab: null }],
        fehlt: ["fach"],
        bestehend: null,
        faecher: [{ id: "F", titel: "Optik" }],
        hinweise: [],
    },
};
describe("Formeln in Titeln", () => {
    it("trennt Text und Formel nach derselben Regel wie der Lesetext", () => {
        expect(formelTeile("Blatt $\\gamma$-Zerfall")).toEqual([
            { formel: false, wert: "Blatt " },
            { formel: true, wert: "\\gamma" },
            { formel: false, wert: "-Zerfall" },
        ]);
        expect(formelTeile("kostet $5 und $6")).toEqual([{ formel: false, wert: "kostet $5 und $6" }]);
        // Display math works everywhere; LaTeX \(...\) / \[...\] only when latexKlammern is set (0.7, Z4-A).
        expect(formelTeile("Gilt $$G=U+TS-pV$$ hier")).toEqual([
            { formel: false, wert: "Gilt " },
            { formel: true, wert: "G=U+TS-pV" },
            { formel: false, wert: " hier" },
        ]);
        expect(formelTeile("siehe \\[3\\]")).toEqual([{ formel: false, wert: "siehe \\[3\\]" }]);
        expect(formelTeile("siehe \\[3\\]", true)).toEqual([
            { formel: false, wert: "siehe " },
            { formel: true, wert: "3" },
        ]);
        expect(formelTeile("Mit \\(G=U+TS-pV\\) und \\[F=U-TS\\]", true)).toEqual([
            { formel: false, wert: "Mit " },
            { formel: true, wert: "G=U+TS-pV" },
            { formel: false, wert: " und " },
            { formel: true, wert: "F=U-TS" },
        ]);
    });
    it("zeigt keinen rohen Quelltext mehr", () => {
        const h = renderToStaticMarkup(_jsx(Formeltext, { text: "Zerfall $\\gamma$" }));
        expect(h).toContain("katex");
        expect(h).toContain("Zerfall ");
        expect(h).not.toContain("$");
    });
    it("lässt HTML im Titel Text bleiben", () => {
        expect(renderToStaticMarkup(_jsx(Formeltext, { text: "<b>x</b>" }))).toContain("&lt;b&gt;");
    });
});
describe("Frei fragen", () => {
    it("trägt Karten und Vorschläge aus der Antwort ein, ohne etwas zu öffnen", async () => {
        const karte = { ziel: { art: "karten" }, warum: null, stufe: null };
        const v = { id: "V", titel: "Idee", art: "eingang", vorschau: "x" };
        const s = new FreiSteuerung(api({
            frage: async (_f, _k, stueck) => {
                stueck("Ja");
                return { text: "Ja", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [karte], vorhaben: [v] };
            },
        }));
        await s.lade();
        expect(await s.frage("Was jetzt?", KONTEXT)).toBe(true);
        expect(s.zustand().karten).toEqual([karte]);
        expect(s.zustand().vorhaben).toEqual([v]);
        expect(s.zustand().frage).toBeNull();
    });
    it("nimmt eine Frage mitten in der Runde an, hält an und spielt nach der Antwort weiter (K3)", async () => {
        const ANTWORT = { text: "Weil r wächst.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] };
        let brichAb = (_) => { };
        const fragen = [];
        const s = new FreiSteuerung(api({
            frage: (f, _k, stueck) => {
                fragen.push(f);
                // The shell ends the first round when the second arrives.
                if (fragen.length === 1) {
                    return new Promise((_, nein) => {
                        brichAb = nein;
                        stueck("Zuerst ");
                    });
                }
                brichAb("Abgebrochen.");
                stueck("Weil");
                return new Promise((ja) => setTimeout(() => ja(ANTWORT)));
            },
        }));
        await s.lade();
        const erste = s.frage("Zeig mir Gauß", KONTEXT);
        expect(s.zustand().live).toBe("Zuerst ");
        const zweite = s.frage("Wieso 4π?", KONTEXT);
        expect(chat.zustand().angehalten).toBe(true);
        expect(s.zustand().frage).toBe("Wieso 4π?");
        // The one cut off is not a failure: no line, and its text does not come back into the field.
        expect(await erste).toBe(true);
        expect(s.zustand().zeile).toBeNull();
        expect(s.zustand().live).toBe("Weil");
        expect(chat.zustand().angehalten).toBe(true);
        vi.useFakeTimers();
        // The answer comes with the shell's own timer.
        vi.advanceTimersByTime(0);
        expect(await zweite).toBe(true);
        expect(fragen).toEqual(["Zeig mir Gauß", "Wieso 4π?"]);
        expect(s.zustand().frage).toBeNull();
        // The answer stands its reading time first (N4), then the board plays on.
        vi.advanceTimersByTime(lesezeit(ANTWORT.text, 1) - 1);
        expect(chat.zustand().angehalten).toBe(true);
        vi.advanceTimersByTime(1);
        expect(chat.zustand().angehalten).toBe(false);
        vi.useRealTimers();
        // The shell logs a round it cuts off; the window does not write a second line.
        expect(invoke).not.toHaveBeenCalled();
    });
    it("hält einen Block an, der noch spielt, auch wenn keine Runde mehr läuft, und schreibt es ins Log (Testbefund 4)", async () => {
        // Abo: the round is over, its block still plays on the whiteboard.
        chat.setze({ spielt: { brett: "B1", block: "BL1", kachel: "R1" } });
        let antworte = () => { };
        const s = new FreiSteuerung(api({
            frage: () => new Promise((ja) => (antworte = () => ja({ text: "Eine Konstante.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] }))),
        }));
        await s.lade();
        const frage = s.frage("Was ist epsilon null?", KONTEXT);
        expect(chat.zustand().angehalten).toBe(true);
        expect(invoke).toHaveBeenCalledWith("wb_protokoll", { ereignis: { art: "wb_unterbrochen", brett: "B1", block: "BL1", kachel: "R1" } });
        vi.useFakeTimers();
        antworte();
        expect(await frage).toBe(true);
        // Answered: what stood still plays on by itself, once the answer could be read (N4).
        vi.advanceTimersByTime(lesezeit("Eine Konstante.", 1) - 1);
        expect(chat.zustand().angehalten).toBe(true);
        vi.advanceTimersByTime(1);
        expect(chat.zustand().angehalten).toBe(false);
        vi.useRealTimers();
        chat.setze({ spielt: null });
    });
    it("schreibt erst beim Klick, und nur per ID", async () => {
        const ausfuehren = vi.fn(async () => { });
        const s = new FreiSteuerung(api({
            vorhabenAusfuehren: ausfuehren,
            frage: async () => ({
                text: "x",
                abgelehnt: false,
                kosten_usd: 0,
                warnungen: [],
                karten: [],
                vorhaben: [{ id: "V", titel: "T", art: "eingang", vorschau: "" }],
            }),
        }));
        await s.lade();
        await s.frage("x", KONTEXT);
        expect(ausfuehren).not.toHaveBeenCalled();
        await s.vorhabenAusfuehren("V");
        expect(ausfuehren).toHaveBeenCalledWith("V");
        expect(s.zustand().vorhaben).toEqual([]);
    });
    it("ohne Schlüssel bleibt der Text im Feld und nichts wird gesendet", async () => {
        const frage = vi.fn(api().frage);
        const s = new FreiSteuerung(api({ frage, stand: async () => ({ ...STAND, bereit: false, grund: "Ohne Schlüssel" }) }));
        await s.lade();
        expect(await s.frage("x", KONTEXT)).toBe(false);
        expect(frage).not.toHaveBeenCalled();
    });
    it("ein Fehler landet als eine Zeile, die App läuft weiter", async () => {
        const s = new FreiSteuerung(api({
            frage: async () => {
                throw "Keine Verbindung.";
            },
        }));
        await s.lade();
        expect(await s.frage("x", KONTEXT)).toBe(false);
        expect(s.zustand().zeile).toBe("Keine Verbindung.");
        expect(s.zustand().hinweis).toBe(false);
    });
    it("eine Warnung der Runde ist nur ein Hinweis", async () => {
        const s = new FreiSteuerung(api({ frage: async () => ({ text: "Ja.", abgelehnt: false, kosten_usd: 0, warnungen: ["Gekürzt."], karten: [], vorhaben: [] }) }));
        await s.lade();
        await s.frage("x", KONTEXT);
        expect(s.zustand()).toMatchObject({ zeile: "Gekürzt.", hinweis: true });
    });
    it("hält das gemeldete Modell der Antwort fest und leert es mit der nächsten Frage (MA1)", async () => {
        const meldung = { gemeldet: "claude-sonnet-5-5", gewaehlt: "claude-opus-5-5", aufwand: "medium", weicht_ab: true };
        let weiter = () => { };
        let n = 0;
        const s = new FreiSteuerung(api({
            frage: () => ++n === 1
                ? Promise.resolve({ text: "Ja.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [], meldung })
                : new Promise((ja) => (weiter = () => ja({ text: "Nein.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] }))),
        }));
        await s.lade();
        await s.frage("x", KONTEXT);
        expect(s.zustand().meldung).toEqual(meldung);
        const zweite = s.frage("y", KONTEXT);
        expect(s.zustand().meldung).toBeNull();
        weiter();
        await zweite;
        expect(s.zustand().meldung).toBeNull();
    });
});
describe("Frühere Chats", () => {
    const VERLAUF = [{ frage: "Was ist ein Gitter?", antwort: "Eine Anordnung." }];
    /** A chat with something on the screen, as the shell left it. */
    async function mitKarte(teil) {
        const karte = { ziel: { art: "karten" }, warum: null, stufe: null };
        const s = new FreiSteuerung(api({
            frage: async () => ({ text: "Ja", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [karte], vorhaben: [] }),
            ...teil,
        }));
        await s.lade();
        await s.frage("x", KONTEXT);
        expect(s.zustand().karten).toHaveLength(1);
        return s;
    }
    it("öffnet einen Chat mit seinem Verlauf, ohne das Modell zu rufen", async () => {
        const frage = vi.fn(api().frage);
        const oeffnen = vi.fn(async () => { });
        const s = new FreiSteuerung(api({ frage, oeffnen, stand: async () => ({ ...STAND, verlauf: VERLAUF }) }));
        expect(await s.oeffnen("C1")).toBe(true);
        expect(oeffnen).toHaveBeenCalledWith("C1");
        expect(frage).not.toHaveBeenCalled();
        expect(s.zustand().stand?.verlauf).toEqual(VERLAUF);
    });
    it("Karten und Vorschläge bleiben beim alten Gespräch", async () => {
        const s = await mitKarte({});
        await s.oeffnen("C1");
        expect(s.zustand().karten).toEqual([]);
        expect(s.zustand().vorhaben).toEqual([]);
    });
    it("wechselt nicht, solange eine Antwort läuft", async () => {
        let fertig = () => { };
        const warten = new Promise((r) => (fertig = r));
        const oeffnen = vi.fn(async () => { });
        const loeschen = vi.fn(async () => { });
        const leeren = vi.fn(async () => { });
        const s = new FreiSteuerung(api({
            oeffnen,
            loeschen,
            leeren,
            frage: async () => {
                await warten;
                return { text: "Ja", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] };
            },
        }));
        await s.lade();
        const laufend = s.frage("x", KONTEXT);
        expect(await s.oeffnen("C1")).toBe(false);
        await s.loeschen("C1");
        await s.leeren();
        expect(oeffnen).not.toHaveBeenCalled();
        expect(loeschen).not.toHaveBeenCalled();
        expect(leeren).not.toHaveBeenCalled();
        fertig();
        await laufend;
    });
    it("ein gelöschter oder fehlender Chat wird eine ruhige Zeile", async () => {
        const s = new FreiSteuerung(api({
            oeffnen: async () => {
                throw "Diese Sitzung gibt es nicht.";
            },
        }));
        await s.lade();
        expect(await s.oeffnen("C1")).toBe(false);
        expect(s.zustand().zeile).toBe("Diese Sitzung gibt es nicht.");
    });
    it("läuft das Sichern schief, bleibt der Chat offen und sagt es", async () => {
        const s = await mitKarte({
            leeren: async () => {
                throw "Der Chat ließ sich nicht sichern.";
            },
        });
        await s.leeren();
        expect(s.zustand().zeile).toBe("Der Chat ließ sich nicht sichern.");
        expect(s.zustand().karten).toHaveLength(1);
    });
    it("löschen schickt nur die ID", async () => {
        const loeschen = vi.fn(async () => { });
        const s = new FreiSteuerung(api({ loeschen }));
        await s.loeschen("C1");
        expect(loeschen).toHaveBeenCalledWith("C1");
        expect(s.zustand().zeile).toBeNull();
    });
});
describe("Abbrechen", () => {
    it("beendet nur eine laufende Frage, und die Frage endet mit ihrer Zeile", async () => {
        const abbrechen = vi.fn(async () => { });
        let fertig = () => { };
        const s = new FreiSteuerung(api({
            abbrechen,
            frage: () => new Promise((_, nein) => (fertig = nein)),
        }));
        await s.lade();
        s.abbrechen();
        expect(abbrechen).not.toHaveBeenCalled();
        const laufend = s.frage("Was ist dran?", KONTEXT);
        s.abbrechen();
        expect(abbrechen).toHaveBeenCalledOnce();
        fertig("Abgebrochen.");
        expect(await laufend).toBe(false);
        expect(s.zustand().zeile).toBe("Abgebrochen.");
    });
});
describe("Blatt über den Tutor", () => {
    it("führt von der Datei über die Vorschau zum Eintrag", async () => {
        const eintragen = vi.fn(async () => ({ blatt: "B", fach: "F" }));
        const s = new FreiSteuerung(api({ blattLesen: async () => VORSCHAU, blattEintragen: eintragen }));
        await s.blattGeben("blatt.pdf", async () => ({ name: "blatt.pdf", text: "Blatt 3", fotos: [] }));
        expect(s.zustand().blatt?.art).toBe("vorschau");
        expect(eintragen).not.toHaveBeenCalled();
        await s.blattEintragen({ fach: "F", titel: "Blatt 3", abgabe: "", abgabe_ab: "" });
        expect(eintragen).toHaveBeenCalledWith("S", { fach: "F", titel: "Blatt 3", abgabe: "", abgabe_ab: "" });
        expect(s.zustand().blatt?.art).toBe("fertig");
    });
    it("fragt nur, was fehlt: ohne Fach bleibt der Knopf aus", () => {
        const h = renderToStaticMarkup(_jsx(BlattVorschauKarte, { gelesen: VORSCHAU, onEintragen: () => { }, onZu: () => { } }));
        expect(h).toContain("Wählen");
        expect(h).toMatch(/<button class="primaer" disabled="">Eintragen/);
    });
    it("ein Blatt mit diesem Namen wird geändert statt doppelt angelegt", () => {
        const gelesen = { ...VORSCHAU, vorschau: { ...VORSCHAU.vorschau, fach: "F", bestehend: "B", fehlt: [] } };
        const h = renderToStaticMarkup(_jsx(BlattVorschauKarte, { gelesen: gelesen, onEintragen: () => { }, onZu: () => { } }));
        expect(h).toContain("Blatt ändern");
    });
});
describe("Klick-Karten", () => {
    const l = (stufe) => ({ id: "L", stufe });
    const laufend = { lektion: "M", ansicht: { phase: "schritt" } };
    it("startet auf der Stufe der Karte, ohne Rückfall auf C", () => {
        expect(lernpfadSchritt([l("H")], null, "H")).toEqual({ art: "starte", id: "L", stufe: "H" });
        expect(lernpfadSchritt([l("A")], null, "H")).toEqual({ art: "starte", id: "L", stufe: "A" });
        expect(lernpfadSchritt([l("C")], null, "A")).toEqual({ art: "starte", id: "L", stufe: "A" });
    });
    it("beendet nie still eine laufende Lektion", () => {
        expect(lernpfadSchritt([l("H")], laufend, "H")).toEqual({ art: "waehle", id: "L" });
    });
    it("ohne Stufe bleibt die Wahl", () => {
        expect(lernpfadSchritt([l("H")], null)).toEqual({ art: "waehle", id: "L" });
    });
    it("zeigt Stufe und Formel im Namen", () => {
        const karte = {
            ziel: { art: "lektion", lektion: "L", titel: "$\\gamma$", thema: null, schritt: null, aufgabe: false },
            warum: "Steht auf Stufe H.",
            stufe: "H",
        };
        const h = renderToStaticMarkup(_jsx(KarteZeile, { karte: karte }));
        expect(h).toContain("katex");
        expect(h).toContain("Lektion öffnen");
        expect(h).toContain(" H");
    });
});
describe("FreiPanel Wissensbasis & Start-Info", () => {
    it("zeigt Hilfetext und Vorschlag-Chips zur App, wenn der Verlauf leer ist", async () => {
        const s = new FreiSteuerung(api());
        await s.lade();
        const h = renderToStaticMarkup(_jsx(FreiPanel, { steuerung: s }));
        expect(h).toContain("tutor-start-info");
        expect(h).toContain("Bedienung der App");
        expect(h).toContain("Welche Tastenkürzel gibt es?");
        expect(h).toContain("Wie funktioniert das Wiederholen?");
        expect(h).toContain("Wie reiche ich ein Übungsblatt ein?");
    });
    it("nennt unauffällig, worüber der Tutor läuft", async () => {
        const s = new FreiSteuerung(api({ stand: async () => ({ ...STAND, verbindung: "Claude-Abo · Opus 5.5", abbrechbar: true }) }));
        await s.lade();
        const h = renderToStaticMarkup(_jsx(FreiPanel, { steuerung: s }));
        expect(h).toContain("Claude-Abo · Opus 5.5");
        const ohne = new FreiSteuerung(api());
        await ohne.lade();
        expect(renderToStaticMarkup(_jsx(FreiPanel, { steuerung: ohne }))).not.toContain("frei-verbindung");
    });
    it("jede Antwort nennt ihr Modell aus dem Log, auch nach Neustart (MA2)", async () => {
        const m = (gemeldet, weicht_ab = false) => ({ gemeldet, gewaehlt: "claude-opus-5-5", aufwand: "medium", weicht_ab });
        const s = new FreiSteuerung(api({
            stand: async () => ({
                ...STAND,
                verlauf: [
                    { frage: "Eins", antwort: "A1" },
                    { frage: "Zwei", antwort: "A2" },
                    { frage: "Drei", antwort: "A3" },
                ],
                // The first answer is from before the log had the field.
                meldungen: [null, m("claude-sonnet-5-5", true), m(null)],
            }),
        }));
        await s.lade();
        const h = renderToStaticMarkup(_jsx(FreiPanel, { steuerung: s }));
        expect(h.match(/data-testid="modell-zeile"/g)).toHaveLength(2);
        expect(h).toContain("Gewählt war claude-opus-5-5, geantwortet hat claude-sonnet-5-5");
        expect(h).toContain("Modell unbekannt");
    });
    it("Klick auf Vorschlag-Chip legt die Frage in Hans' Leiste, ohne sie zu senden", async () => {
        const s = new FreiSteuerung(api());
        await s.lade();
        const vorgelegt = vi.fn();
        const aus = hoereVorlagen(vorgelegt);
        const container = document.createElement("div");
        document.body.appendChild(container);
        const root = createRoot(container);
        await act(async () => {
            root.render(_jsx(FreiPanel, { steuerung: s }));
        });
        const chip = container.querySelector(".tutor-vorschlag-chip");
        expect(chip).not.toBeNull();
        expect(container.querySelector("input")).toBeNull();
        await act(async () => {
            chip.click();
        });
        expect(vorgelegt).toHaveBeenCalledWith("Welche Tastenkürzel gibt es?", undefined);
        aus();
        root.unmount();
        container.remove();
    });
});
