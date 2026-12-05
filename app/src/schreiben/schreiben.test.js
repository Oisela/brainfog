// @vitest-environment happy-dom
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { beforeEach, describe, expect, it } from "vitest";
import { geaendertWort } from "./Schreiben";
import { startStufe, merkeStartStufe, woerterText } from "./stufe";
import { textMelder } from "./textMelder";
import { merke, ordnerVon, ZULETZT_KEY, ZULETZT_MAX, zuletzt, zuletztZeilen } from "./zuletzt";
const zeile = (id, pfad = `notizen/${id}.md`) => ({
    id,
    titel: id,
    pfad,
    fach: null,
    themen: [],
    knoten: [],
    text: "",
    geaendert: null,
    gedanke: false,
    erstellt: null,
});
beforeEach(() => localStorage.clear());
describe("zuletzt", () => {
    it("keeps the newest first, each text once, at most eight", () => {
        for (let i = 0; i < 10; i++)
            merke(`N${i}`);
        merke("N5");
        const ids = zuletzt();
        expect(ids).toHaveLength(ZULETZT_MAX);
        expect(ids.slice(0, 3)).toEqual(["N5", "N9", "N8"]);
        expect(ids.filter((x) => x === "N5")).toHaveLength(1);
    });
    it("starts empty with nothing or rubbish stored", () => {
        expect(zuletzt()).toEqual([]);
        localStorage.setItem(ZULETZT_KEY, "{kaputt");
        expect(zuletzt()).toEqual([]);
        localStorage.setItem(ZULETZT_KEY, '["A", 3, null]');
        expect(zuletzt()).toEqual(["A"]);
    });
    it("shows only texts the vault still has, in the order last opened", () => {
        expect(zuletztZeilen(["B", "weg", "A"], [zeile("A"), zeile("B")]).map((n) => n.id)).toEqual(["B", "A"]);
    });
    it("names the folder below notizen/", () => {
        expect(ordnerVon("notizen/N1-a.md")).toBe("");
        expect(ordnerVon("notizen/Labor/N1-a.md")).toBe("Labor");
        expect(ordnerVon("notizen/Uni/Optik/N1-a.md")).toBe("Uni/Optik");
    });
});
describe("Stufe und Wörter", () => {
    it("remembers the stage on this device, Wörter at first", () => {
        expect(startStufe()).toBe("woerter");
        merkeStartStufe("saetze");
        expect(startStufe()).toBe("saetze");
        localStorage.setItem("lern.schreiben.stufe", "quatsch");
        expect(startStufe()).toBe("woerter");
    });
    it("says the words, and without the references only when they differ", () => {
        expect(woerterText(null)).toBe("");
        expect(woerterText({ words: 1, without_references: 1 })).toBe("1 Wort");
        expect(woerterText({ words: 52, without_references: 52 })).toBe("52 Wörter");
        expect(woerterText({ words: 60, without_references: 52 })).toBe("60 Wörter, 52 ohne Literaturverzeichnis");
    });
    it("dates the rows as in the design", () => {
        const jetzt = new Date(2026, 11, 3, 9, 0);
        expect(geaendertWort(null, jetzt)).toBe("");
        expect(geaendertWort(new Date(2026, 11, 3, 0, 5).toISOString(), jetzt)).toBe("heute");
        expect(geaendertWort(new Date(2026, 11, 2, 23, 0).toISOString(), jetzt)).toBe("gestern");
        expect(geaendertWort(new Date(2026, 10, 28, 12, 0).toISOString(), jetzt)).toBe("28. 11.");
    });
});
describe("textMelder", () => {
    it("tells the text when the editor starts and after each change, not on a mere cursor move", () => {
        const gemeldet = [];
        const parent = document.createElement("div");
        document.body.append(parent);
        const view = new EditorView({
            parent,
            state: EditorState.create({ doc: "Ein Satz", extensions: [textMelder((t) => gemeldet.push(t))] }),
        });
        view.dispatch({ changes: { from: 8, insert: "." } });
        view.dispatch({ selection: { anchor: 0 } });
        expect(gemeldet).toEqual(["Ein Satz", "Ein Satz."]);
        view.destroy();
    });
});
