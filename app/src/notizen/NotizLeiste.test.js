import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notizBestand } from "./bestand";
import { NotizLeiste } from "./NotizLeiste";
import { notizTabs } from "./tabs";
const api = vi.hoisted(() => ({
    faecherUebersicht: vi.fn(),
    notizenListe: vi.fn(),
    notizSeiteAnlegen: vi.fn(),
    notizVerschieben: vi.fn(),
    notizVerschiebenZurueck: vi.fn(),
    ordnerAnlegen: vi.fn(),
    ordnerUmbenennen: vi.fn(),
    ordnerFachSetzen: vi.fn(),
    ordnerFuerFach: vi.fn(),
    ordnerAlsBereich: vi.fn(),
    ordnerBereichZurueck: vi.fn(),
}));
vi.mock("../api", () => api);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
function liste(felder = {}) {
    const ordner = felder.ordner ?? [];
    const fach_ordner = { ...felder.fach_ordner };
    for (const o of ordner) {
        if (o.fach && !fach_ordner[o.fach]) {
            fach_ordner[o.fach] = o.pfad;
        }
    }
    return { notizen: [], papierkorb: [], kaputt: [], doppelte: [], ordner, fach_ordner, ...felder };
}
function zeile(id, titel, felder = {}) {
    return {
        id,
        titel,
        pfad: "",
        fach: null,
        themen: [],
        knoten: [],
        text: "",
        geaendert: null,
        gedanke: false,
        erstellt: null,
        ...felder,
    };
}
const fach = (id, titel, felder = {}) => ({
    id,
    titel,
    kurz: null,
    datum: null,
    tage_bis: null,
    themen: [],
    ...felder,
});
const KLAVIER = fach("F1", "Klavier", { gebiet: true });
const E4 = fach("F2", "Experimentalphysik 4", { kurz: "E4", datum: "2026-11-13" });
const ORDNER = [
    { pfad: "Mechanik", titel: "Mechanik", fach: "F1", gesperrt: false },
    { pfad: "Mechanik/Wellen", titel: "Wellen", fach: null, gesperrt: false },
    { pfad: "gedanken", titel: "gedanken", fach: null, gesperrt: true },
];
const NOTIZEN = [
    zeile("a", "Bloch", { pfad: "notizen/Mechanik/a.md" }),
    zeile("b", "Frei", { pfad: "notizen/b.md" }),
    zeile("g", "Warum", { pfad: "notizen/gedanken/g.md", gedanke: true, erstellt: "2026-11-01T10:00:00+01:00" }),
];
describe("NotizLeiste", () => {
    let ziel;
    let root;
    const onZeige = vi.fn();
    const onFachSeite = vi.fn();
    beforeEach(() => {
        localStorage.clear();
        notizTabs.vonVorn();
        notizBestand.vonVorn();
        for (const f of [...Object.values(api), onZeige, onFachSeite])
            f.mockReset();
        api.faecherUebersicht.mockResolvedValue({ faecher: [KLAVIER], kaputt: [] });
        api.notizenListe.mockResolvedValue(liste({ ordner: ORDNER, notizen: NOTIZEN }));
        ziel = document.createElement("div");
        document.body.appendChild(ziel);
        root = createRoot(ziel);
    });
    afterEach(async () => {
        await act(async () => root.unmount());
        ziel.remove();
    });
    async function warte() {
        await act(async () => {
            for (let i = 0; i < 12; i++)
                await Promise.resolve();
            await new Promise((r) => setTimeout(r, 0));
        });
    }
    async function zeige() {
        await act(async () => {
            root.render(_jsx(NotizLeiste, { onZeige: onZeige, onFachSeite: onFachSeite }));
        });
        await warte();
    }
    const per = (id) => ziel.querySelector(`[data-testid="${id}"]`);
    const alle = (id) => [...ziel.querySelectorAll(`[data-testid="${id}"]`)];
    const notizKnopf = (titel) => alle("baum-notiz").find((b) => b.textContent === titel);
    const ordnerTitel = () => alle("baum-ordner").map((o) => o.querySelector(".baum-titel").textContent);
    function tippe(feld, text) {
        const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(feld), "value").set;
        setter.call(feld, text);
        feld.dispatchEvent(new Event("input", { bubbles: true }));
    }
    async function menueVon(titel) {
        const knopf = ziel.querySelector(`[aria-label="Mehr zu ${titel}"]`);
        await act(async () => knopf.click());
    }
    const menueKnopf = (wort) => [...ziel.querySelectorAll(".baum-menue button")].find((b) => b.textContent === wort);
    function waehle(feld, wert) {
        const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(feld), "value").set;
        setter.call(feld, wert);
        feld.dispatchEvent(new Event("change", { bubbles: true }));
    }
    async function benenne(name) {
        await act(async () => tippe(per("baum-name"), name));
        await act(async () => {
            per("baum-name").closest("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        });
        await warte();
    }
    function zeiger(art, el, felder = {}) {
        return act(async () => el.dispatchEvent(new MouseEvent(art, { bubbles: true, button: 0, ...felder })));
    }
    async function ziehe(griff, auf) {
        document.elementFromPoint = () => auf;
        await zeiger("pointerdown", griff);
        await zeiger("pointermove", griff);
        await zeiger("pointerup", griff);
        await warte();
    }
    it("shows real folders with their notes, thoughts on top, and opens a note in the tab on screen", async () => {
        await zeige();
        expect(ordnerTitel()).toEqual(["Mechanik", "Wellen"]);
        expect(per("baum-gedanken").textContent).toContain("Warum");
        // The folder of thoughts is that place, not a second one in the tree.
        expect(ordnerTitel()).not.toContain("gedanken");
        await act(async () => notizKnopf("Bloch").click());
        expect(notizTabs.zustand()).toEqual({ tabs: ["a"], aktiv: "a" });
        expect(onZeige).toHaveBeenCalled();
        expect(notizKnopf("Bloch").getAttribute("aria-current")).toBe("page");
        // A click replaces the note of the tab, Ctrl+click and the middle button open one beside it.
        await act(async () => notizKnopf("Frei").click());
        expect(notizTabs.zustand()).toEqual({ tabs: ["b"], aktiv: "b" });
        await zeiger("click", notizKnopf("Bloch"), { ctrlKey: true });
        expect(notizTabs.zustand()).toEqual({ tabs: ["b", "a"], aktiv: "a" });
        await zeiger("auxclick", notizKnopf("Warum"), { button: 1 });
        expect(notizTabs.zustand()).toEqual({ tabs: ["b", "a", "g"], aktiv: "g" });
    });
    it("folds a folder and remembers it", async () => {
        await zeige();
        const mechanik = alle("baum-ordner")[0].querySelector(".baum-ordner");
        expect(mechanik.getAttribute("aria-expanded")).toBe("true");
        await act(async () => mechanik.click());
        expect(mechanik.getAttribute("aria-expanded")).toBe("false");
        expect(notizKnopf("Bloch")).toBeUndefined();
        expect(JSON.parse(localStorage.getItem("lern.notizen.zu"))).toEqual(["Mechanik"]);
        await act(async () => root.unmount());
        root = createRoot(ziel);
        await zeige();
        expect(alle("baum-ordner")[0].querySelector(".baum-ordner").getAttribute("aria-expanded")).toBe("false");
    });
    describe("subjects and fields as folders", () => {
        beforeEach(() => {
            api.faecherUebersicht.mockResolvedValue({ faecher: [KLAVIER, E4], kaputt: [] });
            api.notizenListe.mockResolvedValue(liste({
                ordner: ORDNER,
                notizen: [...NOTIZEN, zeile("c", "Bändermodell", { pfad: "notizen/c.md", fach: "F2" })],
            }));
        });
        it("shows a subject without a folder as one, with its loose notes, the subject first", async () => {
            await zeige();
            expect(ordnerTitel()).toEqual(["E4", "Mechanik", "Wellen"]);
            const e4 = alle("baum-ordner")[0];
            expect(e4.dataset.ablage).toBe("fach:F2");
            expect(e4.textContent).toContain("Bändermodell");
            // Only shown: nothing was written to the disk for it.
            expect(api.ordnerAnlegen).not.toHaveBeenCalled();
            expect(api.ordnerFachSetzen).not.toHaveBeenCalled();
        });
        it("leads from the folder of a subject to its page with one click", async () => {
            await zeige();
            await act(async () => alle("baum-fachseite")[0].click());
            expect(onFachSeite).toHaveBeenCalledWith("F2");
            expect(alle("baum-fachseite")).toHaveLength(2);
        });
        it("makes the folder of a subject the first time a note goes into it, and the move sets the subject", async () => {
            api.ordnerFuerFach.mockResolvedValue({ pfad: "E4", titel: "E4", fach: "F2", gesperrt: false });
            api.notizVerschieben.mockResolvedValue({ id: "b", pfad: "notizen/E4/b.md", von: "", fach: "F2" });
            api.notizVerschiebenZurueck.mockResolvedValue({});
            await zeige();
            const griff = alle("baum-griff").find((g) => g.getAttribute("aria-label") === "Frei verschieben");
            await ziehe(griff, alle("baum-ordner")[0].querySelector(".baum-ordner"));
            expect(api.ordnerFuerFach).toHaveBeenCalledWith("F2");
            expect(api.notizVerschieben).toHaveBeenCalledWith("b", "E4");
            const gezogen = per("notiz-gezogen");
            expect(gezogen.textContent).toContain("„Frei“ liegt jetzt in E4 und gehört zu E4.");
            await act(async () => gezogen.querySelector("button").click());
            await warte();
            expect(api.notizVerschiebenZurueck).toHaveBeenCalledWith("b", "", "F2");
        });
        it("makes the folder of a subject for a new note in it", async () => {
            api.ordnerFuerFach.mockResolvedValue({ pfad: "E4", titel: "E4", fach: "F2", gesperrt: false });
            api.notizSeiteAnlegen.mockResolvedValue({ id: "N", titel: "Neu" });
            await zeige();
            await menueVon("E4");
            // A folder still to make cannot be renamed or get a subfolder.
            expect(menueKnopf("Umbenennen")).toBeUndefined();
            expect(menueKnopf("Neuer Ordner hier")).toBeUndefined();
            await act(async () => menueKnopf("Neue Notiz hier").click());
            await warte();
            expect(api.ordnerFuerFach).toHaveBeenCalledWith("F2");
            expect(api.notizSeiteAnlegen).toHaveBeenCalledWith("Ohne Titel", null, [], [], "E4");
            expect(notizTabs.zustand().aktiv).toBe("N");
        });
        it("gives the folder of a subject a free name when a plain folder has it", async () => {
            api.notizenListe.mockResolvedValue(liste({ ordner: [...ORDNER, { pfad: "e4", titel: "e4", fach: null, gesperrt: false }], notizen: NOTIZEN }));
            api.ordnerFuerFach.mockResolvedValue({ pfad: "E4 2", titel: "E4 2", fach: "F2", gesperrt: false });
            api.notizVerschieben.mockResolvedValue({ id: "b", pfad: "notizen/E4 2/b.md", von: "", fach: null });
            await zeige();
            await menueVon("Frei");
            await act(async () => waehle(per("baum-verschieben"), "ziel:fach:F2"));
            await warte();
            expect(api.ordnerFuerFach).toHaveBeenCalledWith("F2");
            expect(api.notizVerschieben).toHaveBeenCalledWith("b", "E4 2");
        });
        it("makes a field of a plain folder in one step, and takes it back", async () => {
            api.ordnerAlsBereich.mockResolvedValue({ pfad: "Mechanik/Wellen", fach: "F9", titel: "Wellen", gesperrt: false });
            api.ordnerBereichZurueck.mockResolvedValue({ pfad: "Mechanik/Wellen", fach: null, titel: "Wellen", gesperrt: false });
            await zeige();
            await menueVon("Mechanik");
            // Mechanik has a subject already.
            expect(menueKnopf("Als Bereich führen")).toBeUndefined();
            await menueVon("Wellen");
            await act(async () => menueKnopf("Als Bereich führen").click());
            await warte();
            expect(api.ordnerAlsBereich).toHaveBeenCalledWith("Mechanik/Wellen");
            expect(api.faecherUebersicht.mock.calls.length).toBeGreaterThan(1);
            const hinweis = per("notiz-bereich");
            expect(hinweis.textContent).toContain("„Wellen“ ist jetzt ein Bereich.");
            await act(async () => hinweis.querySelector("button").click());
            await warte();
            expect(api.ordnerBereichZurueck).toHaveBeenCalledWith("Mechanik/Wellen", "F9");
        });
        it("leaves no field behind when the folder cannot take it", async () => {
            api.ordnerAlsBereich.mockRejectedValue("no folder Mechanik/Wellen");
            await zeige();
            await menueVon("Wellen");
            await act(async () => menueKnopf("Als Bereich führen").click());
            await warte();
            expect(per("notiz-baum").textContent).toContain("no folder Mechanik/Wellen");
            expect(per("notiz-bereich")).toBeNull();
        });
    });
    it("opens the menu of a row with the right mouse button too", async () => {
        await zeige();
        await act(async () => {
            notizKnopf("Frei").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
        });
        expect(per("baum-verschieben")).not.toBeNull();
    });
    it("moves a note by its menu and takes it back, with the subject it got", async () => {
        api.notizVerschieben.mockResolvedValue({ id: "b", pfad: "notizen/Mechanik/b.md", von: "", fach: "F1" });
        api.notizVerschiebenZurueck.mockResolvedValue({});
        await zeige();
        await menueVon("Frei");
        await act(async () => waehle(per("baum-verschieben"), "ziel:Mechanik"));
        await warte();
        expect(api.notizVerschieben).toHaveBeenCalledWith("b", "Mechanik");
        const gezogen = per("notiz-gezogen");
        expect(gezogen.textContent).toContain("„Frei“ liegt jetzt in Mechanik und gehört zu Klavier.");
        await act(async () => gezogen.querySelector("button").click());
        await warte();
        expect(api.notizVerschiebenZurueck).toHaveBeenCalledWith("b", "", "F1");
        expect(per("notiz-gezogen")).toBeNull();
    });
    it("moves a note to the top by its menu", async () => {
        api.notizVerschieben.mockResolvedValue({ id: "a", pfad: "notizen/a.md", von: "Mechanik", fach: null });
        await zeige();
        await menueVon("Bloch");
        await act(async () => waehle(per("baum-verschieben"), "ziel:"));
        await warte();
        expect(api.notizVerschieben).toHaveBeenCalledWith("a", "");
    });
    it("drags a note into a folder; Esc or a place outside moves nothing", async () => {
        api.notizVerschieben.mockResolvedValue({ id: "b", pfad: "notizen/Mechanik/b.md", von: "", fach: null });
        await zeige();
        const griff = alle("baum-griff").find((g) => g.getAttribute("aria-label") === "Frei verschieben");
        const ordnerZeile = alle("baum-ordner")[0].querySelector(".baum-ordner");
        document.elementFromPoint = () => ordnerZeile;
        await zeiger("pointerdown", griff);
        await zeiger("pointermove", griff);
        expect(alle("baum-ordner")[0].querySelector(".abwurf")).not.toBeNull();
        await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
        await zeiger("pointerup", griff);
        await warte();
        expect(api.notizVerschieben).not.toHaveBeenCalled();
        await ziehe(griff, document.body);
        expect(api.notizVerschieben).not.toHaveBeenCalled();
        await ziehe(griff, ordnerZeile);
        expect(api.notizVerschieben).toHaveBeenCalledWith("b", "Mechanik");
    });
    it("does nothing when a note lands where it already is", async () => {
        await zeige();
        await menueVon("Bloch");
        await act(async () => waehle(per("baum-verschieben"), "ziel:Mechanik"));
        await warte();
        expect(api.notizVerschieben).not.toHaveBeenCalled();
    });
    it("makes a folder and a note, at the top and in a folder, and renames a folder", async () => {
        api.ordnerAnlegen.mockResolvedValue(ORDNER[0]);
        api.ordnerUmbenennen.mockResolvedValue(ORDNER[0]);
        api.notizSeiteAnlegen.mockResolvedValue({ id: "N1", titel: "x" });
        await zeige();
        await act(async () => per("ordner-neu").click());
        await benenne("Optik");
        expect(api.ordnerAnlegen).toHaveBeenCalledWith("Optik");
        // No form, as in Obsidian: the note is made at once, its title is written on the page.
        await act(async () => per("baum-notiz-neu").click());
        await warte();
        expect(per("baum-name")).toBeNull();
        expect(api.notizSeiteAnlegen).toHaveBeenCalledWith("Ohne Titel", null, [], [], "");
        await menueVon("Mechanik");
        await act(async () => menueKnopf("Neuer Ordner hier").click());
        await benenne("Wärme");
        expect(api.ordnerAnlegen).toHaveBeenLastCalledWith("Mechanik/Wärme");
        await menueVon("Mechanik");
        await act(async () => menueKnopf("Umbenennen").click());
        expect(per("baum-name").value).toBe("Mechanik");
        await benenne("Klassik");
        expect(api.ordnerUmbenennen).toHaveBeenCalledWith("Mechanik", "Klassik");
        await menueVon("Mechanik");
        await act(async () => menueKnopf("Neue Notiz hier").click());
        await warte();
        expect(per("baum-name")).toBeNull();
        expect(api.notizSeiteAnlegen).toHaveBeenLastCalledWith("Ohne Titel", null, [], [], "Mechanik");
        expect(notizTabs.zustand().aktiv).toBe("N1");
        expect(onZeige).toHaveBeenCalled();
    });
    it("makes a new note in the folder of the open note, and opens a closed folder for it", async () => {
        api.notizSeiteAnlegen.mockResolvedValue({ id: "N2", titel: "Ohne Titel" });
        notizTabs.oeffne("a");
        await zeige();
        await act(async () => per("baum-notiz-neu").click());
        await warte();
        expect(api.notizSeiteAnlegen).toHaveBeenCalledWith("Ohne Titel", null, [], [], "Mechanik");
        const mechanik = () => alle("baum-ordner").find((o) => o.dataset.ablage === "Mechanik");
        await act(async () => mechanik().querySelector(".baum-ordner").click());
        expect(mechanik().querySelector(".baum-ordner").getAttribute("aria-expanded")).toBe("false");
        await menueVon("Mechanik");
        await act(async () => menueKnopf("Neue Notiz hier").click());
        await warte();
        expect(mechanik().querySelector(".baum-ordner").getAttribute("aria-expanded")).toBe("true");
    });
    it("shows an error when creating a note in the tree fails", async () => {
        api.notizSeiteAnlegen.mockRejectedValue(new Error("Platte voll"));
        await zeige();
        await act(async () => per("baum-notiz-neu").click());
        await warte();
        expect(ziel.querySelector('[role="alert"]')?.textContent).toContain("Platte voll");
    });
    it("offers no third level", async () => {
        await zeige();
        await menueVon("Wellen");
        expect(ziel.querySelector(".baum-menue").textContent).not.toContain("Neuer Ordner hier");
    });
    it("gives a folder a subject and takes it away", async () => {
        api.ordnerFachSetzen.mockResolvedValue(ORDNER[0]);
        await zeige();
        await menueVon("Wellen");
        const wahl = ziel.querySelector('[aria-label="Fach oder Bereich von Wellen"]');
        await act(async () => waehle(wahl, "F1"));
        await warte();
        expect(api.ordnerFachSetzen).toHaveBeenCalledWith("Mechanik/Wellen", "F1");
    });
    it("says why the tree refused something, and stays", async () => {
        api.ordnerAnlegen.mockRejectedValue("Diesen Ordner gibt es schon.");
        await zeige();
        await act(async () => per("ordner-neu").click());
        await benenne("Mechanik");
        expect(per("notiz-baum").textContent).toContain("Diesen Ordner gibt es schon.");
    });
    it("shows both notes of one ID", async () => {
        api.notizenListe.mockResolvedValue(liste({
            ordner: ORDNER,
            notizen: [zeile("a", "Bloch", { pfad: "notizen/a.md" }), zeile("a", "Bloch", { pfad: "notizen/Mechanik/a.md" })],
            doppelte: [{ id: "a", pfade: ["notizen/Mechanik/a.md", "notizen/a.md"] }],
        }));
        await zeige();
        expect(alle("baum-notiz")).toHaveLength(2);
    });
    it("looks as before in a vault without subjects and without ordner.md", async () => {
        api.faecherUebersicht.mockResolvedValue({ faecher: [], kaputt: [] });
        api.notizenListe.mockResolvedValue(liste({
            ordner: [{ pfad: "Zoo", titel: "Zoo", fach: null, gesperrt: false }],
            notizen: [zeile("x", "Oben", { pfad: "notizen/x.md", fach: "WEG" }), zeile("z", "Affe", { pfad: "notizen/Zoo/z.md" })],
        }));
        await zeige();
        expect(ordnerTitel()).toEqual(["Zoo"]);
        expect(alle("baum-notiz").map((n) => n.textContent)).toEqual(["Affe", "Oben"]);
        expect(alle("baum-fachseite")).toHaveLength(0);
    });
});
