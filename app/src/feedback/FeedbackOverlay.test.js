import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readImage } from "@tauri-apps/plugin-clipboard-manager";
import { feedbackSenden } from "../api";
import { tauriAufnahmeApi } from "../sprache/api";
import { fordereFeedbackAn, setzeAnfragenZurueck } from "./anfrage";
import { FeedbackOverlay, baueAnhang, bildText, feedbackText, kannFeedbackSenden } from "./FeedbackOverlay";
import { FeedbackSymbol } from "./FeedbackSymbol";
import { nimmMit } from "./screenshot";
const abwurf = vi.hoisted(() => ({ melde: (_a) => { }, weg: vi.fn() }));
vi.mock("../api", async (original) => ({
    ...(await original()),
    feedbackSenden: vi.fn(async () => "eingang/feedback/x.md"),
    feedbackBildPruefen: vi.fn(async () => undefined),
    feedbackBildLesen: vi.fn(async () => "data:image/png;base64,R0VaT0dFTg=="),
    hoereBildAbwurf: (melde) => {
        abwurf.melde = melde;
        return abwurf.weg;
    },
}));
vi.mock("../sprache/api", async (original) => ({
    ...(await original()),
    tauriAufnahmeApi: {
        start: vi.fn(async () => { }),
        stopp: vi.fn(async () => ""),
        abbruch: vi.fn(async () => { }),
    },
}));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({
    readText: vi.fn(async () => ""),
    readImage: vi.fn(async () => {
        throw new Error("No image");
    }),
}));
// happy-dom decodes no pictures; the size logic has its own tests in bilder.test.ts.
vi.mock("./screenshot", async (original) => ({
    ...(await original()),
    ladeBild: vi.fn(async () => ({ naturalWidth: 100, naturalHeight: 100 })),
}));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const BILD = {
    dataUrl: "data:image/png;base64,QUJD",
    skala: 1,
    breite: 1280,
    hoehe: 800,
    hinweis: "Applet-Flächen (iframe) bleiben im Screenshot leer.",
};
const mark = (nr, text) => ({ nr, text, ziel: "#a", rahmen: { x: 1, y: 2, b: 3, h: 4 } });
describe("feedbackText", () => {
    it("puts the sentence first, then console errors, then the Debug section", () => {
        const t = feedbackText("Knopf zu hoch", [], ["12:00:00 Fehler"], { zeilen: ["Fenster: 1280x800"] });
        expect(t).toBe("Knopf zu hoch\n\n## Konsolenfehler\n\n- `12:00:00 Fehler`\n\n## Debug\n\n- Fenster: 1280x800\n");
    });
    it("uses the mark comments when there is no sentence", () => {
        expect(feedbackText("  ", [mark(1, ""), mark(2, "zu eng")], [], null)).toBe("2. zu eng");
        expect(kannFeedbackSenden("", [mark(1, " ")], false)).toBe(false);
        expect(kannFeedbackSenden("", [mark(1, "x")], false)).toBe(true);
        expect(kannFeedbackSenden("", [mark(1, "x")], true)).toBe(false);
    });
});
describe("baueAnhang", () => {
    it("sends the plain screenshot and the hint without marks", async () => {
        const a = await baueAnhang("fehler", true, { bild: BILD, fehler: null }, []);
        expect(a).toEqual({
            art: "fehler",
            markierungen: [],
            screenshot: "QUJD",
            screenshot_hinweis: BILD.hinweis,
        });
    });
    it("sends the marked picture as screenshot and the original as screenshot_roh", async () => {
        const markiere = vi.fn(async () => "data:image/png;base64,TUFSSw==");
        const a = await baueAnhang(null, true, { bild: BILD, fehler: null }, [mark(1, "hier")], markiere);
        expect(markiere).toHaveBeenCalledWith(BILD, [mark(1, "hier")]);
        expect(a.screenshot).toBe("TUFSSw==");
        expect(a.screenshot_roh).toBe("QUJD");
        expect(a.art).toBeUndefined();
    });
    it("draws only marks of the pictured scene and says which are left out", async () => {
        const markiere = vi.fn(async () => "data:image/png;base64,TUFSSw==");
        const alt = { ...mark(1, "alt"), lage: "heute|" };
        const neu = { ...mark(2, "neu"), lage: "lernen|" };
        const a = await baueAnhang(null, true, { bild: { ...BILD, hinweis: null }, fehler: null, lage: "lernen|" }, [alt, neu], markiere);
        expect(markiere).toHaveBeenCalledWith(expect.anything(), [neu]);
        expect(a.screenshot_hinweis).toBe("Markierung 1 stammt aus einer anderen Ansicht und ist nicht eingezeichnet.");
        // Both stay in the file, without the app's scene note.
        expect(a.markierungen.map((m) => m.nr)).toEqual([1, 2]);
        expect(a.markierungen.some((m) => "lage" in m)).toBe(false);
        const keine = await baueAnhang(null, true, { bild: { ...BILD, hinweis: null }, fehler: null, lage: "x" }, [alt], markiere);
        expect(keine.screenshot).toBe("QUJD");
        expect(keine.screenshot_roh).toBeUndefined();
    });
    it("sends no picture when unticked, and a reason when the capture failed", async () => {
        expect(await baueAnhang(null, false, { bild: BILD, fehler: null }, [])).toEqual({ markierungen: [] });
        const a = await baueAnhang(null, true, { bild: null, fehler: "Screenshot zu groß" }, []);
        expect(a.screenshot).toBeUndefined();
        expect(a.screenshot_hinweis).toBe("Kein Screenshot: Screenshot zu groß.");
    });
});
describe("bildText", () => {
    it("says what the picture is, with the marks or without", () => {
        expect(bildText(false)).toBe("Screenshot dieser Ansicht mitschicken");
        expect(bildText(true)).toBe("Screenshot mit den Stellen mitschicken");
    });
});
describe("dialog and round button", () => {
    let root;
    let box;
    // What is on screen; the capture shows the scene of the moment it runs.
    let szene = "QUJD";
    const aufnahme = vi.fn(async () => ({ ...BILD, dataUrl: `data:image/png;base64,${szene}` }));
    function Huelle() {
        const [offen, setOffen] = useState(false);
        return (_jsxs(_Fragment, { children: [_jsx("main", { children: "Lektion" }), _jsx(FeedbackOverlay, { offen: offen, onOeffne: () => setOffen(true), onSchliesse: () => setOffen(false), aufnahme: aufnahme }), _jsx(FeedbackSymbol, {})] }));
    }
    beforeEach(async () => {
        setzeAnfragenZurueck();
        vi.mocked(feedbackSenden).mockClear();
        vi.mocked(readImage).mockClear();
        aufnahme.mockClear();
        szene = "QUJD";
        box = document.createElement("div");
        document.body.appendChild(box);
        root = createRoot(box);
        await act(async () => root.render(_jsx(Huelle, {})));
    });
    afterEach(async () => {
        await act(async () => root.unmount());
        box.remove();
    });
    const knopf = (name) => Array.from(document.querySelectorAll("button")).find((b) => b.textContent?.trim().startsWith(name) || b.getAttribute("aria-label") === name);
    it("renders the round button, opens the dialog with the field ready and no capture yet", async () => {
        const symbol = document.querySelector(".feedback-symbol");
        expect(symbol).not.toBeNull();
        expect(nimmMit(symbol)).toBe(false);
        await act(async () => symbol.click());
        expect(document.querySelector(".feedback")).not.toBeNull();
        // The capture blocks the page for a while (html-to-image); typing must not wait for it.
        expect(document.activeElement).toBe(document.querySelector(".feedback textarea"));
        expect(aufnahme).not.toHaveBeenCalled();
        // The button steps aside while the dialog is open, and the dialog is not in the picture.
        expect(document.querySelector(".feedback-symbol")).toBeNull();
        expect(nimmMit(document.querySelector(".feedback"))).toBe(false);
    });
    it("a draft opened again later gets the picture of now, not the one of its first opening", async () => {
        const symbol = () => document.querySelector(".feedback-symbol");
        const tippe = (text) => act(async () => {
            const feld = document.querySelector(".feedback textarea");
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(feld, text);
            feld.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => symbol().click());
        await tippe("Entwurf");
        await act(async () => knopf("Schließen").click());
        szene = "TkVV";
        await act(async () => symbol().click());
        await act(async () => knopf("Senden").click());
        expect(vi.mocked(feedbackSenden).mock.calls[0][3]?.screenshot).toBe("TkVV");
        // And the next feedback gets its own scene too.
        await act(async () => new Promise((r) => setTimeout(r, 1600)));
        szene = "RFJJVFQ=";
        await act(async () => symbol().click());
        await tippe("Zweites");
        await act(async () => knopf("Senden").click());
        expect(vi.mocked(feedbackSenden).mock.calls[1][3]?.screenshot).toBe("RFJJVFQ=");
    });
    it("sends kind, debug section and screenshot", async () => {
        await act(async () => document.querySelector(".feedback-symbol").click());
        await act(async () => knopf("Aussehen").click());
        const feld = document.querySelector(".feedback textarea");
        await act(async () => {
            const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
            setter.call(feld, "Knöpfe ungleich hoch");
            feld.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => knopf("Senden").click());
        expect(aufnahme).toHaveBeenCalledTimes(1);
        expect(feedbackSenden).toHaveBeenCalledTimes(1);
        const [text, sperrt, kontext, anhang] = vi.mocked(feedbackSenden).mock.calls[0];
        expect(text.startsWith("Knöpfe ungleich hoch\n\n## Debug\n\n- Zeit: ")).toBe(true);
        expect(sperrt).toBe(false);
        expect(kontext.fenster).toMatch(/^\d+x\d+$/);
        expect(anhang).toMatchObject({ art: "aussehen", screenshot: "QUJD", markierungen: [] });
    });
    it("a request about a novelty sends its id once, and the next feedback goes without it", async () => {
        const ziel = { ziel: "#a", rahmen: { x: 1, y: 2, b: 3, h: 4 }, zitat: "Neu in v0.4.12: Bau" };
        await act(async () => void fordereFeedbackAn({ markierung: ziel, neuerung: "bau-bereich" }));
        expect(document.querySelectorAll(".feedback-markierungen li")).toHaveLength(1);
        const feld = () => document.querySelector(".feedback textarea");
        const tippe = (text) => act(async () => {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(feld(), text);
            feld().dispatchEvent(new Event("input", { bubbles: true }));
        });
        await tippe("Klappt");
        await act(async () => knopf("Senden").click());
        expect(vi.mocked(feedbackSenden).mock.calls[0][2].neuerung).toBe("bau-bereich");
        // The thank-you closes the dialog after a moment; a new one from the round button has no reference.
        await act(async () => new Promise((r) => setTimeout(r, 1600)));
        await act(async () => document.querySelector(".feedback-symbol").click());
        await tippe("Anderes");
        await act(async () => knopf("Senden").click());
        expect(vi.mocked(feedbackSenden).mock.calls[1][2].neuerung).toBeNull();
    });
    it("a second click on the kind takes it back; the switch is a real switch", async () => {
        await act(async () => document.querySelector(".feedback-symbol").click());
        await act(async () => knopf("Fehler").click());
        expect(knopf("Fehler").getAttribute("aria-pressed")).toBe("true");
        await act(async () => knopf("Fehler").click());
        expect(knopf("Fehler").getAttribute("aria-pressed")).toBe("false");
        const schalter = document.querySelector('[role="switch"]');
        expect(schalter.getAttribute("aria-checked")).toBe("false");
        await act(async () => schalter.click());
        expect(schalter.getAttribute("aria-checked")).toBe("true");
    });
    it("Esc cancels active dictation without closing the dialog, second Esc closes", async () => {
        await act(async () => document.querySelector(".feedback-symbol").click());
        expect(document.querySelector(".feedback")).not.toBeNull();
        const diktat = document.querySelector('[data-testid="diktat-knopf"]');
        expect(diktat).not.toBeNull();
        await act(async () => diktat.click());
        expect(diktat.getAttribute("aria-pressed")).toBe("true");
        const taste = (key) => act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
        await taste("Escape");
        expect(tauriAufnahmeApi.abbruch).toHaveBeenCalledOnce();
        expect(diktat.getAttribute("aria-pressed")).toBe("false");
        expect(document.querySelector(".feedback")).not.toBeNull();
        await taste("Escape");
        expect(document.querySelector(".feedback")).toBeNull();
    });
    it("right click on the round button goes straight to marking", async () => {
        const symbol = document.querySelector(".feedback-symbol");
        await act(async () => symbol.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
        expect(document.querySelector(".markier-ebene")).not.toBeNull();
        expect(document.querySelector(".feedback")).toBeNull();
        expect(nimmMit(document.querySelector(".markier-ebene"))).toBe(false);
        await act(async () => knopf("Fertig").click());
        expect(document.querySelector(".feedback")).not.toBeNull();
    });
    it("marking takes no picture; the one taken on sending has the marks drawn in", async () => {
        await act(async () => document.querySelector(".feedback-symbol").click());
        await act(async () => knopf("Stelle markieren").click());
        await act(async () => knopf("Fertig").click());
        await act(async () => knopf("Stelle markieren").click());
        const ziel = document.querySelector("main");
        const flaeche = document.querySelector("[data-testid='markier-flaeche']");
        Object.assign(document, { elementsFromPoint: () => [flaeche, ziel] });
        await act(async () => flaeche.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 5, clientY: 5 })));
        await act(async () => flaeche.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, button: 0, clientX: 5, clientY: 5 })));
        expect(document.querySelectorAll(".markier-nadel")).toHaveLength(1);
        await act(async () => knopf("Fertig").click());
        expect(aufnahme).not.toHaveBeenCalled();
        expect(document.querySelectorAll(".feedback-markierungen li")).toHaveLength(1);
        // The number of the pin in words, and what the tick sends.
        expect(document.querySelector(".feedback-nadel")?.textContent).toBe("Stelle 1");
        expect(document.querySelector(".feedback-bild")?.textContent).toBe("Screenshot mit den Stellen mitschicken");
        await act(async () => {
            const feld = document.querySelector(".feedback-markierungen input");
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(feld, "hier");
            feld.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => knopf("Senden").click());
        expect(aufnahme).toHaveBeenCalledTimes(1);
        expect(vi.mocked(feedbackSenden).mock.calls[0][3]?.markierungen).toHaveLength(1);
    });
    describe("own pictures", () => {
        const oeffne = () => act(async () => document.querySelector(".feedback-symbol").click());
        const png = (name) => new File(["ABC"], name, { type: "image/png" });
        /** Waits for the picture chain. Short `act`s: React only renders when one ends, and FileReader needs real ticks. */
        const warte = (bedingung) => vi.waitFor(async () => {
            await act(() => new Promise((fertig) => setTimeout(fertig, 5)));
            expect(bedingung()).toBe(true);
        });
        function fuegeEin(dateien, text = "") {
            const e = new Event("paste", { bubbles: true, cancelable: true });
            const items = dateien.map((d) => ({ kind: "file", getAsFile: () => d }));
            Object.assign(e, { clipboardData: { getData: () => text, items } });
            document.querySelector(".feedback textarea").dispatchEvent(e);
            return e;
        }
        function waehle(dateien) {
            const eingabe = document.querySelector("[data-testid='feedback-dateiwahl']");
            Object.defineProperty(eingabe, "files", { configurable: true, value: dateien });
            eingabe.dispatchEvent(new Event("change", { bubbles: true }));
        }
        async function schreibe(text) {
            const feld = document.querySelector(".feedback textarea");
            await act(async () => {
                const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
                setter.call(feld, text);
                feld.dispatchEvent(new Event("input", { bubbles: true }));
            });
        }
        const vorschauen = () => document.querySelectorAll(".feedback-anhaenge img");
        const status = () => document.querySelector("[data-testid='feedback-status']")?.textContent;
        it("takes a pasted picture, with a preview and without touching the screenshot", async () => {
            await oeffne();
            let ereignis;
            await act(async () => {
                ereignis = fuegeEin([png("image.png")]);
            });
            await warte(() => vorschauen().length === 1);
            expect(ereignis.defaultPrevented).toBe(true);
            expect(vorschauen()[0].getAttribute("src")).toBe("data:image/png;base64,QUJD");
            await schreibe("So soll es aussehen");
            await act(async () => knopf("Senden").click());
            await warte(() => vi.mocked(feedbackSenden).mock.calls.length === 1);
            expect(vi.mocked(feedbackSenden).mock.calls[0][3]).toMatchObject({ screenshot: "QUJD", anhaenge: ["QUJD"] });
        });
        it("leaves pasted text alone and does not query the clipboard plugin", async () => {
            await oeffne();
            const ereignis = fuegeEin([png("zelle.png")], "Zelle A1");
            expect(ereignis.defaultPrevented).toBe(false);
            await act(async () => { });
            expect(vorschauen()).toHaveLength(0);
            expect(readImage).not.toHaveBeenCalled();
            fuegeEin([], "Reiner Text");
            await act(async () => { });
            expect(readImage).not.toHaveBeenCalled();
        });
        it("falls back to reading the Tauri clipboard when WebKitGTK gives empty clipboardData", async () => {
            const mockImg = {
                size: async () => ({ width: 10, height: 10 }),
                rgba: async () => new Uint8Array(400),
                close: vi.fn(async () => { }),
            };
            vi.mocked(readImage).mockResolvedValueOnce(mockImg);
            const origCreate = document.createElement.bind(document);
            document.createElement = ((tag, options) => {
                const el = origCreate(tag, options);
                if (tag === "canvas") {
                    el.getContext = (() => ({
                        createImageData: () => ({ data: new Uint8ClampedArray(400) }),
                        putImageData: () => { },
                    }));
                    el.toDataURL = () => "data:image/png;base64,QUJD";
                }
                return el;
            });
            try {
                await oeffne();
                await act(async () => {
                    fuegeEin([]);
                });
                await warte(() => vorschauen().length === 1);
                expect(vorschauen()[0].getAttribute("src")).toBe("data:image/png;base64,QUJD");
                expect(mockImg.close).toHaveBeenCalled();
            }
            finally {
                document.createElement = origCreate;
            }
        });
        it("reads a pasted screenshot through the async clipboard when WebKitGTK gives empty clipboardData", async () => {
            const lies = vi.fn(async () => [{ types: ["text/html", "image/png"], getType: async () => new Blob(["ABC"], { type: "image/png" }) }]);
            Object.defineProperty(navigator, "clipboard", { configurable: true, value: { read: lies } });
            try {
                await oeffne();
                await act(async () => {
                    fuegeEin([]);
                });
                await warte(() => vorschauen().length === 1);
                expect(vorschauen()[0].getAttribute("src")).toBe("data:image/png;base64,QUJD");
                expect(lies).toHaveBeenCalledOnce();
                expect(readImage).not.toHaveBeenCalled();
            }
            finally {
                delete navigator.clipboard;
            }
        });
        it("waits for a picture pasted right before sending", async () => {
            await oeffne();
            await schreibe("Schnell");
            await act(async () => {
                fuegeEin([png("image.png")]);
                knopf("Senden").click();
            });
            await warte(() => vi.mocked(feedbackSenden).mock.calls.length === 1);
            expect(vi.mocked(feedbackSenden).mock.calls[0][3]?.anhaenge).toEqual(["QUJD"]);
        });
        it("takes picked files; removing one gives the focus back to the text", async () => {
            await oeffne();
            await act(async () => waehle([png("a.png"), png("b.png")]));
            await warte(() => vorschauen().length === 2);
            await act(async () => knopf("a.png entfernen").click());
            expect(vorschauen()).toHaveLength(1);
            expect(document.activeElement).toBe(document.querySelector(".feedback textarea"));
        });
        it("takes a file dragged into the window and shows that it can be dropped", async () => {
            await oeffne();
            await act(async () => abwurf.melde({ art: "kommt" }));
            expect(document.querySelector(".feedback")?.hasAttribute("data-zieht")).toBe(true);
            expect(status()).toBe("Loslassen hängt das Bild an.");
            await act(async () => abwurf.melde({ art: "weg" }));
            expect(document.querySelector(".feedback")?.hasAttribute("data-zieht")).toBe(false);
            await act(async () => abwurf.melde({ art: "da", pfade: ["C:\\Bilder\\obsidian.png"] }));
            await warte(() => vorschauen().length === 1);
            expect(vorschauen()[0].getAttribute("alt")).toBe("Vorschau von obsidian.png");
        });
        it("ignores drops while marking", async () => {
            await oeffne();
            await act(async () => knopf("Stelle markieren").click());
            await act(async () => abwurf.melde({ art: "da", pfade: ["C:\\x.png"] }));
            await act(async () => knopf("Fertig").click());
            expect(vorschauen()).toHaveLength(0);
        });
        it("stops at four, also for pictures that arrive at the same moment", async () => {
            await oeffne();
            await act(async () => {
                waehle([png("1.png"), png("2.png"), png("3.png")]);
                waehle([png("4.png"), png("5.png")]);
            });
            await warte(() => vorschauen().length === 4);
            await warte(() => status() === "Höchstens 4 Bilder.");
            expect(knopf("Bild anhängen").disabled).toBe(true);
        });
        it("names a refused file briefly and keeps the text", async () => {
            await oeffne();
            await schreibe("Mein Satz");
            await act(async () => waehle([new File(["x"], "film.gif", { type: "image/gif" })]));
            await warte(() => status() === "film.gif: nur PNG, JPG oder WebP.");
            expect(document.querySelector(".feedback textarea")?.value).toBe("Mein Satz");
            expect(vorschauen()).toHaveLength(0);
        });
        it("treats pictures as a draft: they survive closing; the screenshot waits for sending", async () => {
            await oeffne();
            await act(async () => waehle([png("a.png")]));
            await warte(() => vorschauen().length === 1);
            await act(async () => knopf("Schließen").click());
            expect(document.querySelector(".feedback")).toBeNull();
            await oeffne();
            expect(vorschauen()).toHaveLength(1);
            expect(aufnahme).not.toHaveBeenCalled();
        });
        it("leaves `anhaenge` out without pictures", async () => {
            await oeffne();
            await schreibe("Nur Text");
            await act(async () => knopf("Senden").click());
            await warte(() => vi.mocked(feedbackSenden).mock.calls.length === 1);
            expect(vi.mocked(feedbackSenden).mock.calls[0][3]).not.toHaveProperty("anhaenge");
        });
        it("stops listening when the dialog closes", async () => {
            abwurf.weg.mockClear();
            await oeffne();
            await act(async () => knopf("Schließen").click());
            expect(abwurf.weg).toHaveBeenCalledTimes(1);
            expect(document.querySelector(".feedback")).toBeNull();
        });
    });
});
