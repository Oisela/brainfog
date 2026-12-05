import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Explorer } from "./Explorer";
import { offeneDatei } from "../tutor/frei/api";
import { lektionFenster } from "../brett/lektion";
import { NavigationKontext } from "../layout/navigation";
// The editor comes in lazily; loaded here, with the file, it does not eat into one test's 5 s on a busy PC.
import "../notizen/SeitenEditor";
// pdf.js does not run in happy-dom; the stand-in shows which file it got and reads its bytes.
vi.mock("../ansichten/PdfFenster", () => ({
    PdfFenster: ({ datei, lesen, schreiben, kopf, }) => {
        void lesen(datei);
        return (_jsxs(_Fragment, { children: [_jsx("section", { "data-testid": "pdf", children: datei }), kopf, schreiben && (_jsx("button", { type: "button", "data-testid": "pdf-speichern", onClick: () => void schreiben(datei, new Uint8Array([37, 80, 68, 70]), "s1"), children: "speichern" }))] }));
    },
}));
let root;
let wurzel;
afterEach(() => {
    act(() => root.unmount());
    wurzel.remove();
    sessionStorage.clear();
});
const datei = (pfad, da = true) => ({ kennung: `id-${pfad}`, pfad, art: null, cortex: null, herkunft: null, da });
function api(texte = {}) {
    const baum = {
        dateien: [datei("T3/Blatt 5.pdf"), datei("T3/alt.md"), datei("T3/fehlt.pdf", false)],
        ordner: ["T3", "00_Inbox"],
        cortex: ["T3"],
        verschieben: ["T3"],
    };
    let vorschlaege = [];
    const fang = { abwurf: null };
    const a = {
        fang,
        vaults: vi.fn(async () => [
            { id: "a", name: "Studium", pfad: "/uni" },
            { id: "b", name: "anderswo", pfad: null },
        ]),
        baum: vi.fn(async () => baum),
        lesen: vi.fn(async () => new ArrayBuffer(1)),
        pdfSchreiben: vi.fn(async () => { }),
        pdfNotizen: vi.fn(async () => []),
        pdfNotizSetzen: vi.fn(async () => [{ notiz: "N1", seite: 1, x: 0.5, y: 0.5, text: "", wer: "ich" }, null]),
        textLesen: vi.fn(async (_v, d) => texte[d] ?? ""),
        lektion: vi.fn(async (_v, d) => ({ id: d, titel: "Lektion", text: texte[d] ?? "" })),
        whiteboards: vi.fn(async () => [{ id: "B1", titel: "Gauß", cortex: "T3", zuletzt: "2026-12-01T10:00:00" }]),
        brettOeffnen: vi.fn(async (_id) => { }),
        textSchreiben: vi.fn(async () => { }),
        notizAnlegen: vi.fn(async (_v, pfad) => {
            baum.dateien = [...baum.dateien, datei(pfad)];
            return `id-${pfad}`;
        }),
        ordnerAnlegen: vi.fn(async () => { }),
        geoeffnet: vi.fn(async () => { }),
        abgleichen: vi.fn(async () => {
            // The test's Drive brings a new file.
            baum.dateien = [...baum.dateien.filter((d) => d.pfad !== "00_Inbox/Blatt 5.pdf"), datei("00_Inbox/Blatt 5.pdf")];
            vorschlaege = [{ vault: "a", kennung: "id-00_Inbox/Blatt 5.pdf", pfad: "00_Inbox/Blatt 5.pdf", art: "uebungsblatt", cortex: "T3" }];
            // Local wall time like the core (chrono::Local); toISOString alone is UTC and says "gestern" around midnight.
            const zeit = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 19);
            return { zeit, neu: vorschlaege, fehler: [], gedaechtnis_aus: null };
        }),
        vorschlaege: vi.fn(async () => vorschlaege),
        uebernehmen: vi.fn(async (_v, kennung, art, cortex) => {
            vorschlaege = [];
            baum.dateien = baum.dateien.map((d) => (d.kennung === kennung ? { ...d, art, cortex } : d));
        }),
        einordnen: vi.fn(async (_v, kennung, art, cortex) => {
            baum.dateien = baum.dateien.map((d) => (d.kennung === kennung ? { ...d, art, cortex } : d));
        }),
        alleZustimmen: vi.fn(async (_v, _ordner) => 0),
        verschieben: vi.fn(async (_v, kennung, nach) => {
            baum.dateien = baum.dateien.map((d) => (d.kennung === kennung ? { ...d, pfad: nach } : d));
        }),
        verweis: vi.fn(async (_v, _von, ziel) => baum.dateien.find((d) => d.pfad.endsWith(`/${ziel}.md`))?.kennung ?? null),
        rueckverweise: vi.fn(async (_v, _d) => []),
        hineinlegen: vi.fn(async (_v, quelle, ordner) => {
            const pfad = `${ordner ? `${ordner}/` : ""}${quelle.slice(quelle.lastIndexOf("/") + 1)}`;
            baum.dateien = [...baum.dateien, datei(pfad)];
            return `id-${pfad}`;
        }),
        // Tauri's drop of files from outside, with the point in CSS pixels.
        abwurf: vi.fn((melde) => {
            fang.abwurf = melde;
            return () => { };
        }),
    };
    return a;
}
async function render(a) {
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root.render(_jsx(Explorer, { api: a })));
}
const knopf = (text) => [...wurzel.querySelectorAll("button")].find((b) => b.textContent?.startsWith(text) || b.getAttribute("aria-label") === text);
async function klick(el) {
    await act(async () => el.click());
}
const warte = (ms) => act(() => new Promise((r) => setTimeout(r, ms)));
/** The editor comes in lazily. */
async function editor() {
    for (let i = 0; i < 100 && !wurzel.querySelector(".cm-editor"); i++)
        await warte(20);
    return wurzel.querySelector(".cm-editor");
}
describe("Explorer", () => {
    it("puts app things first, shows a whiteboard as a preview on click and opens its board on double click (EX2)", async () => {
        const a = api({ "id-T3/Whiteboards/Gauß.whiteboard": '{"brett":"B1","schema":1}' });
        const b = await a.baum("a");
        b.dateien = [
            ...b.dateien,
            { ...datei("T3/Whiteboards/Gauß.whiteboard"), kennung: "id-T3/Whiteboards/Gauß.whiteboard", art: "whiteboard", cortex: "T3" },
        ];
        b.ordner = [...b.ordner, "T3/Whiteboards", "T3/Skripte"];
        a.baum.mockResolvedValue(b);
        const geheZu = vi.fn();
        wurzel = document.createElement("div");
        document.body.append(wurzel);
        root = createRoot(wurzel);
        await act(async () => root.render(_jsx(NavigationKontext.Provider, { value: { geheZu }, children: _jsx(Explorer, { api: a }) })));
        await klick(knopf("T3"));
        const namen = [...wurzel.querySelectorAll(".explorer-vault li > div > button:first-of-type")].map((x) => x.textContent ?? "");
        const ort = (n) => namen.findIndex((t) => t.includes(n));
        expect(ort("Whiteboards")).toBeLessThan(ort("Skripte"));
        expect(ort("Skripte")).toBeLessThan(ort("alt.md"));
        await klick(knopf("Whiteboards"));
        await klick(knopf("Gauß.whiteboard"));
        expect(wurzel.querySelector("[aria-label='Vorschau Whiteboard']")?.textContent).toContain("Gauß");
        expect(a.brettOeffnen).not.toHaveBeenCalled();
        await act(async () => {
            knopf("Gauß.whiteboard").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
        });
        await warte(10);
        expect(a.brettOeffnen).toHaveBeenCalledWith("B1");
        expect(geheZu).toHaveBeenCalledWith("tutor");
    });
    it("starts a lesson at a file of a Cortex: the window on the tutor page, this file ticked (0.7, A5, test point 1)", async () => {
        const a = api();
        const b = await a.baum("a");
        b.dateien = b.dateien.map((d) => (d.pfad === "T3/Blatt 5.pdf" ? { ...d, cortex: "T3" } : d));
        const geheZu = vi.fn();
        wurzel = document.createElement("div");
        document.body.append(wurzel);
        root = createRoot(wurzel);
        await act(async () => root.render(_jsx(NavigationKontext.Provider, { value: { geheZu }, children: _jsx(Explorer, { api: a }) })));
        await klick(knopf("T3"));
        await klick(knopf("alt.md"));
        // Outside a Cortex there is no lesson to start, and a sentence says why (0.7, Z3-A, point 1).
        expect(knopf("Lektion daraus")).toBeUndefined();
        expect(wurzel.querySelector(".explorer-inhalt")?.textContent).toContain("Cortex");
        await klick(knopf("Blatt 5.pdf"));
        // In the PDF's bar they are symbols only, the name is the label.
        expect(knopf("Lektion daraus").textContent).toBe("");
        expect(knopf("Übung daraus")).toBeTruthy();
        await klick(knopf("Lektion daraus"));
        expect(lektionFenster.zustand()).toEqual({ datei: "id-T3/Blatt 5.pdf" });
        expect(geheZu).toHaveBeenCalledWith("tutor");
        // Beside it the exercise, this file the sheet (0.7, A7, test point 31).
        await klick(knopf("Übung daraus"));
        expect(lektionFenster.zustand()).toEqual({ datei: "id-T3/Blatt 5.pdf", uebung: true });
        lektionFenster.schliesse();
    });
    it("explains why Lektion daraus is missing in a fresh vault before Neu is accepted, and updates once accepted (0.7, Z3-A / Z4-A, point 1)", async () => {
        const a = api();
        let angenommen = false;
        a.vorschlaege = vi.fn(async () => angenommen ? [] : [{ vault: "a", kennung: "id-T3/Blatt 5.pdf", pfad: "T3/Blatt 5.pdf", art: "blatt", cortex: "T3" }]);
        a.baum = vi.fn(async () => ({
            dateien: [{ kennung: "id-T3/Blatt 5.pdf", pfad: "T3/Blatt 5.pdf", art: angenommen ? "blatt" : null, cortex: angenommen ? "T3" : null, herkunft: null, da: true }],
            ordner: ["T3"],
            cortex: ["T3"],
            verschieben: [],
        }));
        a.alleZustimmen = vi.fn(async () => {
            angenommen = true;
            return 1;
        });
        await render(a);
        // Even before clicking a file, the empty right pane mentions Neu (1).
        expect(wurzel.querySelector(".explorer-inhalt")?.textContent).toContain("Neu (1)");
        await klick(knopf("T3"));
        await klick(knopf("Blatt 5.pdf"));
        expect(knopf("Lektion daraus")).toBeUndefined();
        // In the PDF's bar the reason is the name of the greyed-out symbol.
        expect(knopf("Lektion daraus: erst unter „Neu (1)“ zustimmen").disabled).toBe(true);
        // Accepting Neu refreshes the already open file so "Lektion daraus" appears right away.
        await klick(knopf("Neu (1)"));
        await klick(knopf("Alle zustimmen"));
        expect(knopf("Lektion daraus")).toBeTruthy();
    });
    it("shows each vault on this device as a tree with Cortex, folds folders and opens a PDF", async () => {
        const a = api();
        await render(a);
        expect(wurzel.querySelector("h2")?.textContent).toBe("Studium");
        expect(wurzel.textContent).not.toContain("anderswo");
        expect(knopf("T3").textContent).toContain("Cortex");
        expect(knopf("00_Inbox").textContent).not.toContain("Cortex");
        expect(wurzel.textContent).not.toContain("Blatt 5.pdf");
        await klick(knopf("T3"));
        expect(knopf("T3").getAttribute("aria-expanded")).toBe("true");
        expect(knopf("fehlt.pdf").textContent).toContain("kommt noch");
        // Clicking it is harmless: it says so, reads nothing and logs no opening.
        await klick(knopf("fehlt.pdf"));
        expect(wurzel.querySelector(".explorer-inhalt")?.textContent).toContain("kommt noch");
        expect(a.lesen).not.toHaveBeenCalled();
        expect(a.geoeffnet).not.toHaveBeenCalled();
        await klick(knopf("Blatt 5.pdf"));
        expect(wurzel.querySelector("[data-testid=pdf]")?.textContent).toBe("T3/Blatt 5.pdf");
        expect(a.lesen).toHaveBeenCalledWith("a", "id-T3/Blatt 5.pdf");
        expect(a.geoeffnet).toHaveBeenCalledWith("a", "id-T3/Blatt 5.pdf");
        await klick(knopf("T3"));
        expect(wurzel.querySelector("[data-testid=explorer-baum]")?.textContent).not.toContain("Blatt 5.pdf");
    });
    it("opens a plain Markdown file in the editor and saves exactly what was typed", async () => {
        const a = api({ "id-T3/alt.md": "# Spin\n$x$ und [[Verweis]]\n" });
        await render(a);
        await klick(knopf("T3"));
        await klick(knopf("alt.md"));
        const cm = await editor();
        expect(cm).not.toBeNull();
        const view = EditorView.findFromDOM(cm);
        expect(view.state.doc.toString()).toBe("# Spin\n$x$ und [[Verweis]]\n");
        act(() => view.dispatch({ changes: { from: view.state.doc.length, insert: "neu" } }));
        await warte(900);
        expect(a.textSchreiben).toHaveBeenCalledWith("a", "id-T3/alt.md", "# Spin\n$x$ und [[Verweis]]\n", "# Spin\n$x$ und [[Verweis]]\nneu");
        act(() => view.dispatch({ changes: { from: view.state.doc.length, insert: "!" } }));
        await warte(900);
        // The next write names the text just saved, so the core can spot a change from outside.
        expect(a.textSchreiben).toHaveBeenLastCalledWith("a", "id-T3/alt.md", "# Spin\n$x$ und [[Verweis]]\nneu", "# Spin\n$x$ und [[Verweis]]\nneu!");
        expect(a.geoeffnet).toHaveBeenCalledWith("a", "id-T3/alt.md");
    });
    /** A disk like the core's: a write whose `vorher` is not what the file holds is refused. */
    function platte(a, anfang) {
        const p = { "id-T3/alt.md": anfang };
        a.textLesen.mockImplementation(async (_v, d) => p[d] ?? "");
        a.textSchreiben.mockImplementation(async (_v, d, vorher, text) => {
            if ((p[d] ?? "") !== vorher)
                throw "wurde außerhalb der App geändert";
            p[d] = text;
        });
        return p;
    }
    async function tippeNachAenderungVonAussen(a) {
        const p = platte(a, "alt");
        await render(a);
        await klick(knopf("T3"));
        await klick(knopf("alt.md"));
        const view = EditorView.findFromDOM(await editor());
        p["id-T3/alt.md"] = "von Drive";
        act(() => view.dispatch({ changes: { from: view.state.doc.length, insert: " meins" } }));
        return { p, view };
    }
    it("asks when the file changed outside the app, and keeping the own text makes saving work again", async () => {
        const a = api();
        const { p, view } = await tippeNachAenderungVonAussen(a);
        await warte(900);
        const frage = wurzel.querySelector("[data-testid=md-konflikt]");
        expect(frage.getAttribute("role")).toBe("alert");
        expect(p["id-T3/alt.md"]).toBe("von Drive");
        await klick(knopf("Meine Fassung behalten"));
        expect(p["id-T3/alt.md"]).toBe("alt meins");
        expect(wurzel.querySelector("[data-testid=md-konflikt]")).toBeNull();
        // Not stuck: the next keystroke is saved like any other.
        act(() => view.dispatch({ changes: { from: view.state.doc.length, insert: "!" } }));
        await warte(900);
        expect(p["id-T3/alt.md"]).toBe("alt meins!");
    });
    it("loads the other text on request and saves on top of it afterwards", async () => {
        const a = api();
        const { p, view } = await tippeNachAenderungVonAussen(a);
        await warte(900);
        await klick(knopf("Andere Fassung laden"));
        expect(view.state.doc.toString()).toBe("von Drive");
        expect(wurzel.querySelector("[data-testid=md-konflikt]")).toBeNull();
        act(() => view.dispatch({ changes: { from: view.state.doc.length, insert: "!" } }));
        await warte(900);
        expect(p["id-T3/alt.md"]).toBe("von Drive!");
    });
    it("keeps the typed text in a copy when the file changed outside and the user clicks away", async () => {
        const a = api();
        const { p } = await tippeNachAenderungVonAussen(a);
        await klick(knopf("Blatt 5.pdf"));
        await warte(50);
        expect(p["id-T3/alt.md"]).toBe("von Drive");
        const kopie = a.notizAnlegen.mock.calls[0][1];
        expect(kopie).toMatch(/^T3\/alt \(Konfliktkopie [^/]+\)\.md$/);
        expect(p[`id-${kopie}`]).toBe("alt meins");
        // The tree shows the copy, so the user finds it.
        expect(knopf(kopie.slice(3))).toBeDefined();
    });
    it("makes a note in a folder through its plus and opens it", async () => {
        const a = api();
        await render(a);
        await klick(knopf("Neu in 00_Inbox"));
        await klick(knopf("Notiz"));
        const feld = wurzel.querySelector("[data-testid=baum-name]");
        await act(async () => {
            const setze = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
            setze.call(feld, "Idee");
            feld.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => feld.form.requestSubmit());
        await warte(50);
        expect(a.notizAnlegen).toHaveBeenCalledWith("a", "00_Inbox/Idee.md");
        expect(wurzel.querySelector("[aria-current=page]")?.textContent).toBe("Idee.md");
        expect(await editor()).not.toBeNull();
    });
    it("makes a folder from the symbol at the top, in the vault's top level", async () => {
        const a = api();
        await render(a);
        await klick(knopf("Neuer Ordner"));
        const feld = wurzel.querySelector("[data-testid=baum-name]");
        await act(async () => {
            const setze = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
            setze.call(feld, "Neu");
            feld.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => feld.form.requestSubmit());
        expect(a.ordnerAnlegen).toHaveBeenCalledWith("a", "Neu");
    });
    it("says so when the memory cannot be read, and tries again", async () => {
        const a = api();
        a.vaults.mockRejectedValueOnce("kaputt");
        await render(a);
        expect(wurzel.querySelector("[role=alert]")?.textContent).toContain("kaputt");
        await klick(knopf("Erneut versuchen"));
        expect(wurzel.querySelector("h2")?.textContent).toBe("Studium");
    });
    it("syncs on a click, shows the new file with its proposal and a dot, and files it", async () => {
        const a = api();
        await render(a);
        expect(wurzel.querySelector("[data-testid=abgleich-punkt]")).toBeNull();
        await klick(knopf("Abgleich"));
        expect(a.abgleichen).toHaveBeenCalledWith(false, expect.any(Function));
        expect(wurzel.querySelector("[data-testid=abgleich-punkt]")).not.toBeNull();
        // 4. 12.: the sync line only shows up on an error.
        expect(wurzel.querySelector("[data-testid=abgleich-zeile]")).toBeNull();
        const neu = wurzel.querySelector("[aria-label='Neue Dateien']");
        expect(neu.textContent).toContain("Blatt 5.pdf");
        expect(neu.textContent).toContain("in 00_Inbox → T3, Übung");
        await klick(knopf("Zustimmen"));
        expect(a.uebernehmen).toHaveBeenCalledWith("a", "id-00_Inbox/Blatt 5.pdf", "uebungsblatt", "T3");
        expect(wurzel.querySelector("[aria-label='Neue Dateien']")).toBeNull();
        expect(wurzel.querySelector("[data-testid=abgleich-punkt]")).toBeNull();
        await klick(knopf("00_Inbox"));
        expect(knopf("Blatt 5.pdf").textContent).toBe("Blatt 5.pdf");
        expect(knopf("Blatt 5.pdf").querySelector("[data-art=uebungsblatt]")?.getAttribute("aria-label")).toBe("Übung");
    });
    it("agrees to all proposals of one folder, or to all, and the dot goes", async () => {
        const a = api();
        const p = (pfad) => ({ vault: "a", kennung: `id-${pfad}`, pfad, art: "skript", cortex: null });
        let offen = [p("00_Inbox/a.pdf"), p("00_Inbox/b.pdf"), p("T3/c.pdf")];
        a.vorschlaege.mockImplementation(async () => offen);
        a.alleZustimmen.mockImplementation(async (_v, ordner) => {
            offen = offen.filter((x) => ordner !== null && x.pfad.slice(0, x.pfad.lastIndexOf("/")) !== ordner);
            return 0;
        });
        await render(a);
        await klick(knopf("Neu (3)"));
        await klick(knopf("Alle in 00_Inbox zustimmen"));
        expect(a.alleZustimmen).toHaveBeenCalledWith("a", "00_Inbox");
        expect(knopf("Neu (1)")).toBeTruthy();
        expect(wurzel.querySelector("[aria-label='Neue Dateien']")?.textContent).not.toContain("a.pdf");
        await klick(knopf("Allen neuen Dateien zustimmen"));
        expect(a.alleZustimmen).toHaveBeenLastCalledWith("a", null);
        expect(wurzel.querySelector("[aria-label='Neue Dateien']")).toBeNull();
        expect(wurzel.querySelector("[data-testid=abgleich-punkt]")).toBeNull();
    });
    it("shows the origin of a filed file beside its kind", async () => {
        const a = api();
        const b = await a.baum("a");
        b.dateien = b.dateien.map((d) => (d.pfad === "T3/Blatt 5.pdf" ? { ...d, art: "skript", herkunft: "Prof. Huber" } : d));
        a.baum.mockResolvedValue(b);
        await render(a);
        await klick(knopf("T3"));
        expect(knopf("Blatt 5.pdf").textContent).toBe("Blatt 5.pdf Prof. Huber");
        expect(knopf("Blatt 5.pdf").querySelector("[role=img]")?.getAttribute("aria-label")).toBe("Skript");
    });
    it("files a proposal as changed", async () => {
        const a = api();
        await render(a);
        await klick(knopf("Abgleich"));
        await klick(knopf("Ändern"));
        const art = wurzel.querySelector("[aria-label='Art von Blatt 5.pdf']");
        const cortex = wurzel.querySelector("[aria-label='Cortex von Blatt 5.pdf']");
        await act(async () => {
            art.value = "altpruefung";
            art.dispatchEvent(new Event("change", { bubbles: true }));
            cortex.value = "";
            cortex.dispatchEvent(new Event("change", { bubbles: true }));
        });
        await klick(knopf("Speichern"));
        expect(a.uebernehmen).toHaveBeenCalledWith("a", "id-00_Inbox/Blatt 5.pdf", "altpruefung", null);
    });
    it("shows a failed step red beside the symbol and keeps the tree", async () => {
        const a = api();
        a.abgleichen.mockResolvedValueOnce({
            zeit: "2026-11-13T10:00:00",
            neu: [],
            fehler: [{ schritt: "drive", text: "kein Netz" }],
            gedaechtnis_aus: null,
        });
        await render(a);
        await klick(knopf("Abgleich"));
        const zeile = wurzel.querySelector("[data-testid=abgleich-zeile]");
        expect(zeile.textContent).toBe("Fehler: Google Drive");
        expect(zeile.className).toContain("fehler");
        expect(zeile.getAttribute("title")).toBe("Google Drive: kein Netz");
        expect(wurzel.querySelector("h2")?.textContent).toBe("Studium");
    });
    it("offers no move button or menu item on files; dragging moves them", async () => {
        const a = api();
        await render(a);
        await klick(knopf("T3"));
        expect(knopf("alt.md verschieben")).toBeUndefined();
        expect(knopf("Blatt 5.pdf verschieben")).toBeUndefined();
        expect(knopf("Verschieben")).toBeUndefined();
    });
    it("changes the kind of an already filed file among the six kinds", async () => {
        const a = api();
        const b = await a.baum("a");
        b.dateien = [
            ...b.dateien.map((d) => (d.pfad === "T3/alt.md" ? { ...d, art: "notiz", cortex: "T3" } : d)),
            { ...datei("T3/Lektionen/intro.md"), art: "lektion", cortex: "T3" },
            { ...datei("T3/Whiteboards/skizze.json"), art: "whiteboard", cortex: "T3" },
            { ...datei("T3/Applets/welle.html"), art: "applet", cortex: "T3" },
        ];
        a.baum.mockResolvedValue(b);
        await render(a);
        await klick(knopf("T3"));
        expect(knopf("alt.md").querySelector("[data-art=notiz]")?.getAttribute("aria-label")).toBe("Notiz");
        // Unfiled files and app kinds (Lektion, Whiteboard, Applet) have no kind-change button.
        expect(knopf("Art von Blatt 5.pdf ändern")).toBeUndefined();
        await klick(knopf("Lektionen"));
        await klick(knopf("Whiteboards"));
        await klick(knopf("Applets"));
        expect(knopf("Art von intro.md ändern")).toBeUndefined();
        expect(knopf("Art von skizze.json ändern")).toBeUndefined();
        expect(knopf("Art von welle.html ändern")).toBeUndefined();
        await klick(knopf("Art von alt.md ändern"));
        const wahl = wurzel.querySelector("[aria-label='Art von alt.md']");
        expect([...wahl.options].map((o) => o.textContent)).toEqual(["Skript", "Übung", "Prüfung", "Notiz", "Buch", "Sonstiges"]);
        await act(async () => {
            wahl.value = "skript";
            wahl.dispatchEvent(new Event("change", { bubbles: true }));
        });
        await klick(knopf("Speichern"));
        expect(a.einordnen).toHaveBeenCalledWith("a", "id-T3/alt.md", "skript", "T3");
        expect(knopf("alt.md").querySelector("[data-art=skript]")?.getAttribute("aria-label")).toBe("Skript");
    });
    it("names a file with its kind and origin in the tooltip, as long names are cut", async () => {
        const a = api();
        const b = await a.baum("a");
        b.dateien = b.dateien.map((d) => (d.pfad === "T3/Blatt 5.pdf" ? { ...d, art: "skript", herkunft: "Prof. Huber" } : d));
        a.baum.mockResolvedValue(b);
        await render(a);
        await klick(knopf("T3"));
        expect(knopf("Blatt 5.pdf").title).toBe("Blatt 5.pdf · Skript · Prof. Huber");
        expect(knopf("fehlt.pdf").title).toBe("fehlt.pdf · kommt noch");
        expect(knopf("T3").title).toBe("T3 · Cortex");
    });
    it("marks the folders the app fills in a Cortex, and only there", async () => {
        const a = api();
        const b = await a.baum("a");
        b.ordner = [...b.ordner, "T3/Lektionen", "T3/Skriptum", "00_Inbox/Lektionen"];
        a.baum.mockResolvedValue(b);
        await render(a);
        await klick(knopf("T3"));
        await klick(knopf("00_Inbox"));
        const [sonst, imCortex] = [...wurzel.querySelectorAll("button")].filter((k) => k.textContent?.startsWith("Lektionen"));
        expect(sonst.textContent).toBe("Lektionen");
        expect(imCortex.textContent).toBe("LektionenApp");
        expect(imCortex.title).toBe("Lektionen · von der App verwaltet");
        expect(imCortex.querySelector(".explorer-app-zeichen [data-art='lektion']")).toBeTruthy();
        expect(sonst.querySelector(".explorer-app-zeichen")).toBeNull();
        expect(knopf("Skriptum").querySelector(".explorer-app-zeichen")).toBeNull();
    });
    it("lets the tree column be made wider", async () => {
        await render(api());
        const griff = wurzel.querySelector("[aria-label='Breite des Baums anpassen']");
        const breite = () => wurzel.querySelector(".explorer").style.getPropertyValue("--baum-breite");
        expect(breite()).toBe("320px");
        await act(async () => griff.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
        expect(breite()).toBe("340px");
    });
    it("drags the tree column wider with the pointer and sets it back with a double click", async () => {
        await render(api());
        const griff = wurzel.querySelector("[aria-label='Breite des Baums anpassen']");
        const breite = () => wurzel.querySelector(".explorer").style.getPropertyValue("--baum-breite");
        const zeiger = (art, x) => griff.dispatchEvent(new MouseEvent(art, { clientX: x, button: 0, bubbles: true }));
        // The width of the test before is kept on this device: start from the default.
        await act(async () => griff.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
        await act(async () => {
            zeiger("pointerdown", 320);
            zeiger("pointermove", 420);
            zeiger("pointerup", 420);
        });
        expect(breite()).toBe("420px");
        await act(async () => griff.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
        expect(breite()).toBe("320px");
    });
    it("keeps open folders and the open file over a change of page", async () => {
        const a = api();
        await render(a);
        await klick(knopf("T3"));
        await klick(knopf("Blatt 5.pdf"));
        act(() => root.unmount());
        root = createRoot(wurzel);
        await act(async () => root.render(_jsx(Explorer, { api: a })));
        expect(knopf("T3").getAttribute("aria-expanded")).toBe("true");
        expect(wurzel.querySelector("[data-testid=pdf]")?.textContent).toBe("T3/Blatt 5.pdf");
    });
    it("shows the new files behind a small symbol with their number, in a pop-up", async () => {
        const a = api();
        await render(a);
        expect(knopf("Neu (1)")).toBeUndefined();
        await klick(knopf("Abgleich"));
        const neu = knopf("Neu (1)");
        expect(neu.closest(".explorer-symbole")).not.toBeNull();
        expect(neu.textContent).toBe("1");
        expect(wurzel.querySelector("[role=dialog][aria-label='Neue Dateien']")).not.toBeNull();
        // Esc closes it, the symbol opens it again.
        const dialog = wurzel.querySelector("[role=dialog]");
        await act(async () => dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
        expect(wurzel.querySelector("[role=dialog]")).toBeNull();
        await klick(neu);
        expect(wurzel.querySelector("[role=dialog]")?.textContent).toContain("Blatt 5.pdf");
        await klick(knopf("Zustimmen"));
        expect(knopf("Neu (1)")).toBeUndefined();
    });
    it("moves a file by dragging it onto another folder or the vault's top", async () => {
        const a = api();
        await render(a);
        await klick(knopf("T3"));
        await klick(knopf("00_Inbox"));
        const zieh = async (von, auf) => {
            await act(async () => {
                von.dispatchEvent(new Event("dragstart", { bubbles: true }));
                auf.dispatchEvent(new Event("dragover", { bubbles: true, cancelable: true }));
                auf.dispatchEvent(new Event("drop", { bubbles: true, cancelable: true }));
            });
        };
        expect(knopf("alt.md").getAttribute("draggable")).toBe("true");
        expect(knopf("fehlt.pdf").getAttribute("draggable")).toBe("false");
        await zieh(knopf("alt.md"), knopf("00_Inbox"));
        expect(a.verschieben).toHaveBeenCalledWith("a", "id-T3/alt.md", "00_Inbox/alt.md");
        await zieh(knopf("alt.md"), wurzel.querySelector(".explorer-vault-name"));
        // The ID stays when a file moves.
        expect(a.verschieben).toHaveBeenLastCalledWith("a", "id-T3/alt.md", "alt.md");
        // Dropped where it lies: nothing happens.
        await zieh(knopf("Blatt 5.pdf"), knopf("T3"));
        expect(a.verschieben).toHaveBeenCalledTimes(2);
    });
    it("copies files dropped from outside into the folder under the pointer", async () => {
        const a = api();
        await render(a);
        const unter = vi.fn(() => knopf("00_Inbox"));
        document.elementFromPoint = unter;
        await act(async () => a.fang.abwurf(["/home/a/Downloads/Skript.pdf"], 10, 20));
        expect(unter).toHaveBeenCalledWith(10, 20);
        expect(a.hineinlegen).toHaveBeenCalledWith("a", "/home/a/Downloads/Skript.pdf", "00_Inbox");
        expect(knopf("00_Inbox").getAttribute("aria-expanded")).toBe("true");
        expect(knopf("Skript.pdf")).toBeDefined();
        // Outside the tree a drop does nothing.
        unter.mockReturnValue(wurzel.querySelector(".explorer-inhalt"));
        await act(async () => a.fang.abwurf(["/x.pdf"], 900, 20));
        expect(a.hineinlegen).toHaveBeenCalledTimes(1);
    });
    it("renames a Markdown file from its name above the editor, shown without .md", async () => {
        const a = api({ "id-T3/alt.md": "Text\n" });
        await render(a);
        await klick(knopf("T3"));
        await klick(knopf("alt.md"));
        await editor();
        const name = () => wurzel.querySelector(".explorer-md-name button");
        const feld = () => wurzel.querySelector(".explorer-md [data-testid=baum-name]");
        expect(name().textContent).toBe("alt");
        await klick(name());
        expect(feld().value).toBe("alt");
        // Esc keeps the name.
        await act(async () => feld().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
        expect(a.verschieben).not.toHaveBeenCalled();
        await klick(name());
        await act(async () => {
            const setze = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
            setze.call(feld(), "Spin");
            feld().dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => feld().form.requestSubmit());
        expect(a.verschieben).toHaveBeenCalledWith("a", "id-T3/alt.md", "T3/Spin.md");
        expect(name().textContent).toBe("Spin");
        expect(wurzel.querySelector("[aria-current=page]")?.textContent).toBe("Spin.md");
    });
    it("follows a [[link]] to the file of that name and shows the links back", async () => {
        const a = api({ "id-T3/alt.md": "Siehe [[Ziel]] und [[Fehlt]].\n" });
        const b = await a.baum("a");
        b.dateien = [...b.dateien, datei("T3/Ziel.md")];
        a.rueckverweise.mockImplementation(async (_v, d) => (d === "id-T3/Ziel.md" ? [datei("T3/alt.md")] : []));
        await render(a);
        await klick(knopf("T3"));
        await klick(knopf("alt.md"));
        await editor();
        expect(wurzel.querySelector(".explorer-md")?.textContent).toContain("Keine Rückverweise");
        const link = (text) => [...wurzel.querySelectorAll(".cm-verweis")].find((l) => l.textContent === text);
        await klick(link("Fehlt"));
        expect(a.verweis).toHaveBeenLastCalledWith("a", "id-T3/alt.md", "Fehlt");
        expect(wurzel.querySelector(".explorer-md [role=status].fehler")?.textContent).toBe("„Fehlt“ gibt es in diesem Vault nicht.");
        await klick(link("Ziel"));
        expect(wurzel.querySelector("[aria-current=page]")?.textContent).toBe("Ziel.md");
        await warte(20);
        const zurueck = wurzel.querySelector("[data-testid=md-rueckverweis]");
        expect(zurueck.textContent).toBe("alt.md");
        await klick(zurueck);
        expect(wurzel.querySelector("[aria-current=page]")?.textContent).toBe("alt.md");
    });
    it("suggests vault files on [[ and inserts the link on Enter", async () => {
        const a = api({ "id-T3/alt.md": "Siehe " });
        const b = await a.baum("a");
        b.dateien = [...b.dateien, { ...datei("T3/Gauss.md"), art: "skript" }];
        await render(a);
        await klick(knopf("T3"));
        await klick(knopf("alt.md"));
        const cm = await editor();
        const view = EditorView.findFromDOM(cm);
        const tippe = (text) => {
            for (const z of text) {
                const { from, to } = view.state.selection.main;
                const einfuegen = () => view.state.update({ changes: { from, to, insert: z }, selection: { anchor: from + z.length }, userEvent: "input.type" });
                if (!view.state.facet(EditorView.inputHandler).some((h) => h(view, from, to, z, einfuegen)))
                    view.dispatch(einfuegen());
            }
        };
        act(() => {
            view.dispatch({ selection: { anchor: view.state.doc.length } });
            tippe("[[Gau");
        });
        for (let i = 0; i < 40 && !wurzel.querySelector(".cm-tooltip-autocomplete [role=option]"); i++)
            await warte(20);
        const optionen = [...wurzel.querySelectorAll(".cm-tooltip-autocomplete [role=option]")].map((o) => o.textContent);
        expect(optionen.some((o) => o?.includes("Gauss"))).toBe(true);
        // CodeMirror ignores Enter within `interactionDelay` (75 ms) after the popup opens.
        await warte(100);
        await act(async () => {
            const e = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
            Object.defineProperty(e, "keyCode", { value: 13 });
            view.contentDOM.dispatchEvent(e);
        });
        expect(view.state.doc.toString()).toBe("Siehe [[Gauss]]");
    });
    it("reports the open Markdown file to the tutor and clears it for a PDF or on unmount", async () => {
        const a = api({ "id-T3/alt.md": "Inhalt\n" });
        await render(a);
        expect(offeneDatei()).toBeNull();
        await klick(knopf("T3"));
        await klick(knopf("alt.md"));
        expect(offeneDatei()).toBe("id-T3/alt.md");
        await klick(knopf("Blatt 5.pdf"));
        expect(offeneDatei()).toBeNull();
        await klick(knopf("alt.md"));
        expect(offeneDatei()).toBe("id-T3/alt.md");
        act(() => root.unmount());
        expect(offeneDatei()).toBeNull();
    });
    it("writes PDF annotations through the opened Datei-Vault and file ID when two vaults share a name", async () => {
        const a = api();
        a.vaults.mockResolvedValue([
            { id: "a", name: "Vault-A", pfad: "/a" },
            { id: "b", name: "Vault-B", pfad: "/b" },
        ]);
        a.baum.mockImplementation(async (vault) => ({
            dateien: [{ kennung: `id-${vault}-Uebung.pdf`, pfad: "Uebung.pdf", art: null, cortex: null, herkunft: null, da: true }],
            ordner: [],
            cortex: [],
            verschieben: [],
        }));
        await render(a);
        const knoepfe = [...wurzel.querySelectorAll("button")].filter((b) => b.textContent?.startsWith("Uebung.pdf"));
        expect(knoepfe).toHaveLength(2);
        await klick(knoepfe[1]);
        await klick(wurzel.querySelector("[data-testid='pdf-speichern']"));
        expect(a.lesen).toHaveBeenLastCalledWith("b", "id-b-Uebung.pdf");
        expect(a.pdfSchreiben).toHaveBeenCalledTimes(1);
        expect(a.pdfSchreiben).toHaveBeenLastCalledWith("b", "id-b-Uebung.pdf", new Uint8Array([37, 80, 68, 70]), "s1");
    });
    it("opens a lesson in LektionDatei and plain markdown in MdDatei", async () => {
        const a = api({ "id-T3/Notiz.md": "Freier Notiztext" });
        const lektionDatei = {
            kennung: "id-T3/Lektionen/Gaußsches Gesetz.md",
            pfad: "T3/Lektionen/Gaußsches Gesetz.md",
            art: "lektion",
            cortex: "T3",
            herkunft: null,
            da: true,
        };
        const ohneKopf = {
            kennung: "id-T3/Lektionen/Ohne Kopf.md",
            pfad: "T3/Lektionen/Ohne Kopf.md",
            art: "lektion",
            cortex: "T3",
            herkunft: null,
            da: true,
        };
        a.baum.mockResolvedValue({
            dateien: [lektionDatei, ohneKopf, datei("T3/Notiz.md")],
            ordner: ["T3", "T3/Lektionen"],
            cortex: ["T3"],
            verschieben: ["T3"],
        });
        a.lektion.mockImplementation(async (_v, d) => {
            if (d === lektionDatei.kennung) {
                return {
                    id: "01M7FC1Z788ZHBFX87S7E5DDQB",
                    titel: "Gaußsches Gesetz",
                    text: "## Kugeloberfläche und Fluss\n\nKernaussage sichtbar.",
                };
            }
            throw new Error("Lektions-Kopf fehlt");
        });
        await render(a);
        await klick(knopf("T3"));
        await klick(knopf("Lektionen"));
        await klick(knopf("Gaußsches Gesetz.md"));
        expect(a.lektion).toHaveBeenCalledWith("a", lektionDatei.kennung);
        expect(wurzel.querySelector(".explorer-md-name")?.textContent).toBe("Gaußsches Gesetz");
        expect(wurzel.textContent).toContain("Kernaussage sichtbar.");
        expect(wurzel.querySelector(".cm-editor")).toBeNull();
        await klick(knopf("Notiz.md"));
        expect(a.textLesen).toHaveBeenCalledWith("a", "id-T3/Notiz.md");
        expect(wurzel.querySelector(".cm-editor")).not.toBeNull();
        // Missing lesson header falls back cleanly to MdDatei
        a.textLesen.mockResolvedValue("Ohne YAML-Kopf");
        await klick(knopf("Ohne Kopf.md"));
        expect(a.lektion).toHaveBeenCalledWith("a", ohneKopf.kennung);
        expect(a.textLesen).toHaveBeenCalledWith("a", ohneKopf.kennung);
        expect(wurzel.querySelector(".cm-editor")).not.toBeNull();
    });
});
