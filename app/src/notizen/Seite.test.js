import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act, useImperativeHandle } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NavigationKontext } from "../layout/navigation";
import { notizBestand } from "./bestand";
import { AUSSEN_MS, Seite, standWort } from "./Seite";
const api = vi.hoisted(() => ({
    notizSeiteLesen: vi.fn(),
    notizSeiteAnlegen: vi.fn(),
    notizSeiteSpeichern: vi.fn(),
    notizTitelSetzen: vi.fn(),
    notizZuordnen: vi.fn(),
    notizLoeschen: vi.fn(),
    notizVerschieben: vi.fn(),
    notizVerschiebenZurueck: vi.fn(),
    ordnerFuerFach: vi.fn(),
    notizenListe: vi.fn(),
    faecherUebersicht: vi.fn(),
    notizRueckverweise: vi.fn(async () => []),
    verweisZiele: vi.fn(),
}));
vi.mock("../api", () => api);
const editor = vi.hoisted(() => ({
    neuLaden: vi.fn(),
    zuZeile: vi.fn(),
    props: {},
    ohneGriff: false,
}));
// CodeMirror needs real layout; a plain field stands in for it, with the same handle.
vi.mock("./SeitenEditor", () => ({
    default: (props) => {
        editor.props = props;
        // `ohneGriff`: like the lazy editor before it stands, there is no handle yet.
        useImperativeHandle(props.griff, () => editor.ohneGriff
            ? null
            : {
                setzeText: props.onAendern,
                neuLaden: (t) => {
                    editor.neuLaden(t);
                    const feld = document.querySelector('[data-testid="editor"]');
                    if (feld)
                        feld.value = t;
                },
                fokus: () => { },
                einfuegen: props.onAendern,
                wurzel: () => null,
                ansicht: () => null,
                zuZeile: editor.zuZeile,
            });
        return _jsx("textarea", { "data-testid": "editor", defaultValue: props.anfang, onChange: (e) => props.onAendern(e.target.value) });
    },
}));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const SEITE = {
    id: "N1",
    titel: "Bloch",
    pfad: "notizen/N1-bloch.md",
    text: "Mein Text",
    stand: "s1",
    fach: null,
    themen: [],
    knoten: [],
};
describe("Seite", () => {
    let ziel;
    let root;
    beforeEach(() => {
        vi.useFakeTimers();
        localStorage.clear();
        for (const f of Object.values(api))
            f.mockReset();
        editor.neuLaden.mockReset();
        editor.zuZeile.mockReset();
        editor.ohneGriff = false;
        api.notizSeiteLesen.mockResolvedValue(SEITE);
        api.verweisZiele.mockResolvedValue([]);
        api.notizSeiteSpeichern.mockResolvedValue({ art: "ok", stand: "s2", knoten: [] });
        api.notizTitelSetzen.mockResolvedValue(undefined);
        ziel = document.createElement("div");
        document.body.appendChild(ziel);
        root = createRoot(ziel);
    });
    afterEach(async () => {
        await act(async () => root.unmount());
        ziel.remove();
        vi.useRealTimers();
    });
    async function zeit(ms) {
        await act(async () => {
            await vi.advanceTimersByTimeAsync(ms);
        });
    }
    async function zeige(props = {}) {
        const nav = { lernpfad: vi.fn(), oeffneFach: vi.fn(), oeffneKnoten: vi.fn() };
        await act(async () => {
            root.render(_jsx(NavigationKontext.Provider, { value: nav, children: _jsx(Seite, { id: "N1", faecher: [], onZurueck: () => { }, onOeffne: () => { }, onGeloescht: () => { }, ...props }) }));
        });
        await zeit(0);
    }
    const per = (id) => ziel.querySelector(`[data-testid="${id}"]`);
    function tippe(text) {
        const feld = per("editor");
        const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(feld), "value").set;
        setter.call(feld, text);
        feld.dispatchEvent(new Event("input", { bubbles: true }));
    }
    it("is one field: title as heading, properties, text; no separate preview, the source behind the three dots", async () => {
        await zeige();
        expect(ziel.querySelector("h1 input")).toBe(per("notiz-titel"));
        expect(per("notiz-bezug").textContent).toContain("Freie Notiz");
        expect(ziel.querySelector("[data-ansicht]")).toBeNull();
        expect(per("notiz-vorschau")).toBeNull();
        expect(editor.props.quelltext).toBe(false);
        await act(async () => per("notiz-mehr").click());
        await act(async () => per("notiz-quelltext").click());
        expect(editor.props.quelltext).toBe(true);
        expect(localStorage.getItem("lern.notizen.ansicht")).toBe("quelltext");
        await act(async () => per("notiz-mehr").click());
        expect(per("notiz-quelltext").getAttribute("aria-checked")).toBe("true");
        await act(async () => per("notiz-quelltext").click());
        expect(editor.props.quelltext).toBe(false);
    });
    it("says Gespeichert all the time, with the time of the last write", async () => {
        await zeige();
        expect(per("notiz-status").textContent).toBe("Gespeichert");
        vi.setSystemTime(new Date(2026, 10, 11, 14, 7));
        tippe("Neu");
        expect(per("notiz-status").textContent).toBe("Speichert …");
        await zeit(800);
        expect(per("notiz-status").textContent).toBe("Gespeichert 14:07");
    });
    it("words the save state", () => {
        const um = new Date(2026, 10, 11, 9, 5);
        expect(standWort("ruhe", null, null, false)).toBe("Gespeichert");
        expect(standWort("gespeichert", um, null, false)).toBe("Gespeichert 09:05");
        expect(standWort("ruhe", um, null, true)).toBe("Von außen neu geladen");
        expect(standWort("fehler", um, "Platte voll", false)).toBe("Nicht gespeichert: Platte voll");
    });
    it("asks a fresh page for its title first, with the placeholder title selected", async () => {
        api.notizSeiteLesen.mockResolvedValue({ ...SEITE, titel: "Ohne Titel", text: "" });
        await zeige();
        const feld = per("notiz-titel");
        expect(document.activeElement).toBe(feld);
        expect([feld.selectionStart, feld.selectionEnd]).toEqual([0, "Ohne Titel".length]);
    });
    it("leaves the focus alone on a page that has a title", async () => {
        await zeige();
        expect(document.activeElement).not.toBe(per("notiz-titel"));
    });
    it("starts on the one field after the old reading mode", async () => {
        localStorage.setItem("lern.notizen.ansicht", "lesen");
        await zeige();
        expect(editor.props.quelltext).toBe(false);
        expect(per("editor")).not.toBeNull();
    });
    it("hands extra editor extensions through", async () => {
        const eigene = { extension: [] };
        const erweiterungen = [eigene];
        await zeige({ erweiterungen });
        // After the one of the suggestions (Vorschlaege), which the page adds itself.
        const bekommen = editor.props.erweiterungen;
        expect(bekommen).toHaveLength(2);
        expect(bekommen[1]).toBe(eigene);
    });
    it("reloads by itself when the file changed outside and nothing is unsaved", async () => {
        await zeige();
        api.notizSeiteLesen.mockResolvedValue({ ...SEITE, text: "Von Obsidian", stand: "s9", titel: "Bloch neu" });
        await zeit(AUSSEN_MS);
        expect(editor.neuLaden).toHaveBeenCalledWith("Von Obsidian");
        expect(per("notiz-status").textContent).toBe("Von außen neu geladen");
        expect(per("notiz-titel").value).toBe("Bloch neu");
        // Writing goes on from the new text, with its state.
        tippe("Von Obsidian, weiter");
        await zeit(800);
        expect(api.notizSeiteSpeichern).toHaveBeenLastCalledWith("N1", "Von Obsidian, weiter", "s9");
    });
    it("a reload before the lazy editor stands gives it the new text to start from", async () => {
        editor.ohneGriff = true;
        await zeige();
        api.notizSeiteLesen.mockResolvedValue({ ...SEITE, text: "Von Obsidian", stand: "s9" });
        await zeit(AUSSEN_MS);
        expect(per("notiz-status").textContent).toBe("Von außen neu geladen");
        // The editor that comes up now starts from the file's text, not the one read before.
        expect(editor.props.anfang).toBe("Von Obsidian");
    });
    it("does nothing while the file is unchanged", async () => {
        await zeige();
        await zeit(AUSSEN_MS * 3);
        expect(editor.neuLaden).not.toHaveBeenCalled();
        expect(per("notiz-status").textContent).toBe("Gespeichert");
    });
    it("looks again when the window comes back to the front", async () => {
        await zeige();
        api.notizSeiteLesen.mockResolvedValue({ ...SEITE, text: "Neu", stand: "s9" });
        await act(async () => window.dispatchEvent(new Event("focus")));
        await zeit(0);
        expect(editor.neuLaden).toHaveBeenCalledWith("Neu");
    });
    it("keeps own unsaved changes: saving stops at the other text and asks, as before", async () => {
        await zeige();
        api.notizSeiteLesen.mockResolvedValue({ ...SEITE, text: "Von Obsidian", stand: "s9" });
        api.notizSeiteSpeichern.mockResolvedValueOnce({ art: "geaendert", text: "Von Obsidian", stand: "s9" });
        tippe("Meins");
        await zeit(AUSSEN_MS);
        expect(editor.neuLaden).not.toHaveBeenCalled();
        expect(per("notiz-konflikt")).not.toBeNull();
        // While the question stands, nothing is loaded behind it.
        await zeit(AUSSEN_MS * 2);
        expect(editor.neuLaden).not.toHaveBeenCalled();
    });
    it("drops a read that is old by the time it answers", async () => {
        await zeige();
        let antworte = () => { };
        api.notizSeiteLesen.mockReturnValueOnce(new Promise((r) => (antworte = r)));
        await zeit(AUSSEN_MS);
        // Typed and saved while the read was on its way.
        tippe("Neuer");
        await zeit(800);
        expect(api.notizSeiteSpeichern).toHaveBeenLastCalledWith("N1", "Neuer", "s1");
        await act(async () => antworte({ ...SEITE, text: "Zwischendurch von außen", stand: "s7" }));
        await zeit(0);
        expect(editor.neuLaden).not.toHaveBeenCalled();
    });
    it("stops looking when the page closes", async () => {
        await zeige();
        await act(async () => root.unmount());
        root = createRoot(ziel);
        api.notizSeiteLesen.mockClear();
        await zeit(AUSSEN_MS * 2);
        expect(api.notizSeiteLesen).not.toHaveBeenCalled();
    });
    describe("drei-punkte-menue", () => {
        it("opens menu, focuses first item, cycles with arrow keys, and closes with escape restoring focus", async () => {
            await zeige();
            const knopf = per("notiz-mehr");
            expect(knopf.getAttribute("aria-expanded")).toBe("false");
            const menue = ziel.querySelector(".notiz-mehr-menue");
            expect(menue.hidden).toBe(true);
            // Open menu
            await act(async () => knopf.click());
            expect(knopf.getAttribute("aria-expanded")).toBe("true");
            expect(menue.hidden).toBe(false);
            const punkte = Array.from(menue.querySelectorAll('[role^="menuitem"]'));
            expect(punkte.map((p) => p.textContent)).toEqual([
                "Umbenennen",
                "Verschieben …",
                "Notiz suchen Strg O",
                "Ganzen Quelltext zeigen",
                "Lesen ",
                "Alle Notizen",
                "Löschen",
            ]);
            expect(document.activeElement).toBe(punkte[0]);
            // ArrowDown moves to next item
            await act(async () => {
                document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
            });
            expect(document.activeElement).toBe(punkte[1]);
            // ArrowUp moves back
            await act(async () => {
                document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
            });
            expect(document.activeElement).toBe(punkte[0]);
            // Escape closes and focuses button back
            await act(async () => {
                document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
            });
            expect(knopf.getAttribute("aria-expanded")).toBe("false");
            expect(menue.hidden).toBe(true);
            expect(document.activeElement).toBe(knopf);
        });
        it("closes menu on outside click", async () => {
            await zeige();
            const knopf = per("notiz-mehr");
            await act(async () => knopf.click());
            const menue = ziel.querySelector(".notiz-mehr-menue");
            expect(menue.hidden).toBe(false);
            // Click outside
            await act(async () => {
                document.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
            });
            expect(menue.hidden).toBe(true);
        });
        it("deletes note via menu and notifies callback", async () => {
            const onGeloescht = vi.fn();
            api.notizLoeschen.mockResolvedValue(undefined);
            await zeige({ onGeloescht });
            const knopf = per("notiz-mehr");
            await act(async () => knopf.click());
            const loeschenKnopf = per("notiz-loeschen");
            await act(async () => loeschenKnopf.click());
            await zeit(0);
            expect(api.notizLoeschen).toHaveBeenCalledWith("N1");
            expect(onGeloescht).toHaveBeenCalledWith("Bloch");
        });
        it("reads the finished page from the three dots, and Esc goes back to writing", async () => {
            api.notizSeiteLesen.mockResolvedValue({ ...SEITE, text: "| a | b |\n|---|---|\n| 1 | 2 |\n\nMein Text" });
            await zeige();
            expect(per("notiz-vorschau")).toBeNull();
            await act(async () => per("notiz-mehr").click());
            await act(async () => per("notiz-lesen").click());
            const lesen = per("notiz-vorschau");
            expect(lesen.querySelector("table")).not.toBeNull();
            expect(lesen.textContent).toContain("Mein Text");
            expect(ziel.querySelector(".notiz-text").hidden).toBe(true);
            await act(async () => per("notiz-mehr").click());
            expect(per("notiz-lesen").getAttribute("aria-checked")).toBe("true");
            // The first Esc closes the menu, the next one ends reading.
            await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
            expect(per("notiz-vorschau")).not.toBeNull();
            await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
            expect(per("notiz-vorschau")).toBeNull();
            expect(ziel.querySelector(".notiz-text").hidden).toBe(false);
        });
        it("the outline jumps to the right heading of the reading view too", async () => {
            const aufrufe = [];
            const spion = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function () {
                aufrufe.push(this);
            });
            api.notizSeiteLesen.mockResolvedValue({ ...SEITE, text: "# Teil 12\nText\n# Teil 1\n\n$$\n# kein Titel\n$$\n\n# B" });
            await zeige({ gliederung: true, onGliederung: () => { } });
            await act(async () => per("notiz-mehr").click());
            await act(async () => per("notiz-lesen").click());
            const titel = ziel.querySelectorAll(".notiz-lesen h1");
            expect(titel).toHaveLength(3);
            await act(async () => ziel.querySelectorAll(".notiz-info-link")[1].click());
            await zeit(50);
            expect(aufrufe[0]).toBe(titel[1]);
            expect(editor.zuZeile).not.toHaveBeenCalled();
            spion.mockRestore();
        });
        it("renames through the title field", async () => {
            await zeige();
            await act(async () => per("notiz-mehr").click());
            const umbenennen = [...ziel.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent === "Umbenennen");
            await act(async () => umbenennen.click());
            expect(document.activeElement).toBe(per("notiz-titel"));
        });
        it("moves the note only on the button, says where, and takes it back", async () => {
            api.notizVerschieben.mockResolvedValue({ id: "N1", von: "", fach: null });
            api.notizVerschiebenZurueck.mockResolvedValue(SEITE);
            api.notizenListe.mockResolvedValue({
                notizen: [{ id: "N1", titel: "Bloch", pfad: "notizen/N1-bloch.md", text: "", geaendert: null, erstellt: null }],
                papierkorb: [],
                kaputt: [],
                ordner: [{ pfad: "e4", titel: "E4", fach: null, gesperrt: false }],
                doppelte: [],
                fach_ordner: {},
            });
            await act(async () => notizBestand.laden());
            await zeige();
            await act(async () => per("notiz-mehr").click());
            const knopf = [...ziel.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent === "Verschieben …");
            await act(async () => knopf.click());
            const form = per("notiz-verschieben");
            const wahl = form.querySelector("select");
            const ziele = [...wahl.options].map((o) => o.textContent);
            const e4 = [...wahl.options].findIndex((o) => o.textContent === "E4");
            expect(ziele[0]).toBe("Ordner wählen");
            const knopfVerschieben = form.querySelector('button[type="submit"]');
            expect(knopfVerschieben.disabled).toBe(true);
            expect(ziele).toContain("E4");
            {
                await act(async () => {
                    wahl.value = wahl.options[e4].value;
                    wahl.dispatchEvent(new Event("change", { bubbles: true }));
                });
                expect(api.notizVerschieben).not.toHaveBeenCalled();
                await act(async () => knopfVerschieben.click());
                await zeit(0);
                expect(api.notizVerschieben).toHaveBeenCalledWith("N1", "e4");
                expect(per("notiz-gezogen").textContent).toBe("„Bloch“ liegt jetzt in E4.Rückgängig");
                await act(async () => per("notiz-gezogen").querySelector("button").click());
                await zeit(0);
                expect(api.notizVerschiebenZurueck).toHaveBeenCalledWith("N1", "", null);
            }
        });
        it("the outline beside the page jumps to the line of the heading in the one field", async () => {
            api.notizSeiteLesen.mockResolvedValue({ ...SEITE, text: "# A\n\n$$\n# kein Titel\n$$\n\n# B" });
            await zeige({ gliederung: true, onGliederung: () => { } });
            const links = ziel.querySelectorAll(".notiz-info-link");
            expect([...links].map((l) => l.textContent)).toEqual(["A", "B"]);
            await act(async () => links[1].click());
            await zeit(50);
            expect(editor.zuZeile).toHaveBeenCalledWith(7);
        });
        it("narrow, the jump gives the place back to the page", async () => {
            api.notizSeiteLesen.mockResolvedValue({ ...SEITE, text: "# A\n\n# B" });
            const vorher = window.matchMedia;
            window.matchMedia = ((q) => ({ matches: q.includes("860px") }));
            const onGliederung = vi.fn();
            try {
                await zeige({ gliederung: true, onGliederung });
                await act(async () => ziel.querySelectorAll(".notiz-info-link")[1].click());
                await zeit(50);
                expect(onGliederung).toHaveBeenCalledTimes(1);
                expect(editor.zuZeile).toHaveBeenCalledWith(3);
                // The way back without a jump.
                const zurueck = [...ziel.querySelectorAll(".notizen-zu")].find((b) => b.textContent?.startsWith("Zurück zur Seite"));
                await act(async () => zurueck.click());
                expect(onGliederung).toHaveBeenCalledTimes(2);
            }
            finally {
                window.matchMedia = vorher;
            }
        });
        it("shows the outline only on request", async () => {
            await zeige();
            expect(per("notiz-info")).toBeNull();
            expect(per("notiz-gliederung")).toBeNull();
            const onGliederung = vi.fn();
            await zeige({ gliederung: false, onGliederung });
            await act(async () => per("notiz-gliederung").click());
            expect(onGliederung).toHaveBeenCalled();
        });
    });
});
