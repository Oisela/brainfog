import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act, useEffect, useImperativeHandle, useRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { invoke } from "@tauri-apps/api/core";
import { notizBestand } from "../notizen/bestand";
import { ZAEHLEN_MS } from "./SchreibSeite";
import { Schreiben } from "./Schreiben";
import { ZULETZT_KEY } from "./zuletzt";
const zeile = (id, titel, pfad) => ({
    id,
    titel,
    pfad,
    fach: null,
    themen: [],
    knoten: [],
    text: "",
    geaendert: null,
    gedanke: false,
    erstellt: null,
});
const NOTIZEN = [
    zeile("N1", "Protokoll Fadenpendel", "notizen/Labor/N1-protokoll-fadenpendel.md"),
    zeile("N2", "Optik Blatt 8", "notizen/N2-optik-blatt-8.md"),
];
const seite = (id, text) => ({
    id,
    titel: NOTIZEN.find((n) => n.id === id)?.titel ?? "Ohne Titel",
    pfad: NOTIZEN.find((n) => n.id === id)?.pfad ?? `notizen/${id}-ohne-titel.md`,
    text,
    stand: "s1",
    fach: null,
    themen: [],
    knoten: [],
});
const backend = vi.hoisted(() => ({ notizen: [], neu: null }));
vi.mock("@tauri-apps/api/core", () => ({
    isTauri: () => false,
    invoke: vi.fn(async (befehl, args) => {
        switch (befehl) {
            case "notizen_liste":
                return { notizen: backend.notizen, papierkorb: [], kaputt: [], ordner: [], doppelte: [], fach_ordner: {} };
            case "faecher_uebersicht":
                return { faecher: [] };
            case "notiz_seite_lesen":
                return backend.neu?.id === args.id ? backend.neu : seite(String(args.id), "Die Zeit haben wir gemessen.");
            case "notiz_seite_anlegen":
                return backend.neu;
            case "notiz_seite_speichern":
                return { art: "ok", stand: "s2", knoten: [] };
            case "verweis_ziele":
            case "notiz_vorschlaege":
                return befehl === "verweis_ziele" ? [] : { eintraege: [] };
            case "schreiben_marken":
                return {
                    marken: [{ start: 0, end: 3, word: "Die", art: "wort", frage: "", right: "Dié" }, { start: 4, end: 8, word: "Zeit", art: "gross", frage: "", right: "" }],
                    wortliste: false,
                    fehler: "/c/wortliste.fst: kaputt",
                };
            case "schreiben_auftrag":
                return args.text === "N2"
                    ? {
                        auftrag: { id: "A1", zu: "N2", titel: "Auftrag: x", pfad: "p", stand: "s", aufgabe: "", punkte: ["Einwand"], woerter_min: 300, woerter_max: 800, faellig: null },
                        woerter: { words: 5, without_references: 5 },
                        woerter_erfuellt: false,
                        punkte: [{ punkt: "Einwand", stand: null, frage: null, veraltet: false }],
                    }
                    : null;
            case "schreiben_ueben":
                return [{ falsch: "dan", richtig: "dann", mal: 2, mit_loesung: 0 }];
            case "schreiben_zaehlen": {
                const n = String(args.text).split(/\s+/).filter(Boolean).length;
                return { words: n, without_references: n };
            }
            default:
                return null;
        }
    }),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => { }) }));
// A real CodeMirror with the extensions the page passes, but without the live preview and its layout.
const editor = vi.hoisted(() => ({ view: null }));
vi.mock("../notizen/SeitenEditor", () => ({
    default: (props) => {
        const wurzel = useRef(null);
        useEffect(() => {
            const view = new EditorView({
                parent: wurzel.current,
                state: EditorState.create({ doc: props.anfang, extensions: [...(props.erweiterungen ?? [])] }),
            });
            editor.view = view;
            return () => view.destroy();
        }, []);
        useImperativeHandle(props.griff, () => null);
        return _jsx("div", { "data-testid": "notiz-editor", ref: wurzel });
    },
}));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
describe("Schreiben", () => {
    let ziel;
    let root;
    beforeEach(() => {
        vi.useFakeTimers();
        localStorage.clear();
        notizBestand.vonVorn();
        backend.notizen = NOTIZEN;
        backend.neu = null;
        vi.mocked(invoke).mockClear();
        ziel = document.createElement("div");
        document.body.appendChild(ziel);
        root = createRoot(ziel);
    });
    afterEach(async () => {
        // Back to the start page, so the next test does not begin with a text open.
        const zurueck = [...ziel.querySelectorAll(".schreiben-kopf button")].find((b) => b.textContent === "Schreiben");
        if (zurueck)
            await act(async () => zurueck.click());
        await act(async () => root.unmount());
        ziel.remove();
        document.body.innerHTML = "";
        vi.useRealTimers();
    });
    async function zeit(ms) {
        await act(async () => {
            await vi.advanceTimersByTimeAsync(ms);
        });
    }
    async function zeige() {
        await act(async () => root.render(_jsx(Schreiben, {})));
        await zeit(0);
    }
    const per = (id) => document.querySelector(`[data-testid="${id}"]`);
    const knopf = (text) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
    it("starts with Neuer Text, Datei öffnen and the texts last opened", async () => {
        localStorage.setItem(ZULETZT_KEY, JSON.stringify(["N2", "weg", "N1"]));
        await zeige();
        expect(knopf("Neuer Text").classList.contains("primaer")).toBe(true);
        expect(knopf("Datei öffnen").classList.contains("primaer")).toBe(false);
        expect(document.querySelectorAll("button.primaer")).toHaveLength(1);
        const reihen = [...document.querySelectorAll('[data-testid="schreiben-zuletzt"]')].map((r) => r.querySelector("b").textContent);
        expect(reihen).toEqual(["Optik Blatt 8", "Protokoll Fadenpendel"]);
        expect(document.querySelectorAll('[data-testid="schreiben-zuletzt"]')[1].textContent).toContain("Labor");
    });
    it("opens a text as a page with the file name on top and the coach line below, counting in the core", async () => {
        localStorage.setItem(ZULETZT_KEY, JSON.stringify(["N1"]));
        await zeige();
        await act(async () => per("schreiben-zuletzt").click());
        await zeit(0);
        expect(per("schreiben-datei").textContent).toBe("Protokoll Fadenpendel.md");
        expect(per("notiz-seite").closest(".schreiben")).not.toBeNull();
        const coach = per("coach-zeile");
        expect([...coach.querySelectorAll(".auswahl > button")].map((b) => b.textContent)).toEqual(["Aus", "Wörter", "Sätze"]);
        // Nothing in the line before it works: "Überdenken" is there with A4, "Auftrag" with A5.
        expect(knopf("Überdenken")).toBeDefined();
        expect(knopf("Auftrag")).toBeDefined();
        await zeit(ZAEHLEN_MS);
        expect(per("coach-woerter").textContent).toBe("5 Wörter");
        await act(async () => editor.view.dispatch({ changes: { from: editor.view.state.doc.length, insert: " Dann noch eins." } }));
        expect(vi.mocked(invoke).mock.calls.filter((c) => c[0] === "schreiben_zaehlen")).toHaveLength(1);
        await zeit(ZAEHLEN_MS);
        expect(per("coach-woerter").textContent).toBe("8 Wörter");
    });
    it("shows the marks, the jump key and the legend in the coach line; Aus hides them", async () => {
        localStorage.setItem(ZULETZT_KEY, JSON.stringify(["N1"]));
        await zeige();
        await act(async () => per("schreiben-zuletzt").click());
        await zeit(200);
        expect(per("coach-marken").textContent).toBe("2 Marken, springen §");
        expect(per("coach-legende").textContent).toBe("abc Rechtschreibungabc Grammatik");
        expect(per("coach-ohne-liste").textContent).toContain("scripts/wortliste/laden.sh");
        expect(per("coach-ohne-liste").textContent).toContain("/c/wortliste.fst: kaputt");
        await act(async () => knopf("Aus").click());
        await zeit(0);
        expect(per("coach-marken")).toBeNull();
        expect(per("coach-legende")).toBeNull();
    });
    it("makes a new text and puts it first in the list", async () => {
        backend.neu = seite("N9", "");
        await zeige();
        await act(async () => knopf("Neuer Text").click());
        await zeit(0);
        expect(vi.mocked(invoke)).toHaveBeenCalledWith("notiz_seite_anlegen", expect.objectContaining({ titel: "Ohne Titel" }));
        expect(per("coach-zeile")).not.toBeNull();
        expect(JSON.parse(localStorage.getItem(ZULETZT_KEY))[0]).toBe("N9");
        // The fresh page asks for its title first.
        expect(document.activeElement).toBe(per("notiz-titel"));
    });
    it("opens with the stage from the settings; the coach line changes only this text", async () => {
        localStorage.setItem(ZULETZT_KEY, JSON.stringify(["N1"]));
        localStorage.setItem("lern.schreiben.stufe", "aus");
        await zeige();
        await act(async () => per("schreiben-zuletzt").click());
        await zeit(0);
        expect(knopf("Aus").getAttribute("aria-pressed")).toBe("true");
        await act(async () => knopf("Sätze").click());
        expect(knopf("Sätze").getAttribute("aria-pressed")).toBe("true");
        expect(localStorage.getItem("lern.schreiben.stufe")).toBe("aus");
    });
    it("opens a file through its own picker, in Schreiben, and goes back to the start", async () => {
        await zeige();
        await act(async () => knopf("Datei öffnen").click());
        await zeit(0);
        const treffer = [...document.querySelectorAll('[data-testid="wechsler-treffer"]')];
        expect(treffer.map((t) => t.querySelector(".wechsler-titel").textContent)).toContain("Optik Blatt 8");
        await act(async () => treffer.find((t) => t.textContent?.includes("Optik")).click());
        await zeit(0);
        expect(per("wechsler")).toBeNull();
        expect(per("schreiben-datei").textContent).toBe("Optik Blatt 8.md");
        await act(async () => knopf("Schreiben").click());
        expect(per("schreiben-start")).not.toBeNull();
        expect(per("coach-zeile")).toBeNull();
    });
    it("opens the assignment and the words to practise at the margin, and shows what the assignment asks in the line", async () => {
        localStorage.setItem(ZULETZT_KEY, JSON.stringify(["N2"]));
        await zeige();
        await act(async () => per("schreiben-zuletzt").click());
        await zeit(ZAEHLEN_MS);
        expect(per("auftrag")).toBeNull();
        expect(knopf("Üben (1)")).toBeDefined();
        expect(per("coach-woerter").textContent).toBe("5 Wörter, verlangt: 300 bis 800 Wörter ohne Literaturverzeichnis");
        await act(async () => knopf("Auftrag").click());
        expect(per("auftrag").textContent).toContain("Einwand");
        expect(per("auftrag").textContent).toContain("noch nicht geprüft");
        // The page keeps its place beside the margin.
        expect(per("notiz-seite").closest(".schreiben-flaeche").classList.contains("mit-rand")).toBe(true);
        await act(async () => knopf("Üben (1)").click());
        expect(per("auftrag")).toBeNull();
        expect(per("ueben").textContent).toContain("dan → dann");
        await act(async () => knopf("Üben (1)").click());
        expect(per("ueben")).toBeNull();
    });
});
