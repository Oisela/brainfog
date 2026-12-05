import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STANDARD, wendeDarstellungAn } from "../einstellungen/darstellung";
import { NavigationKontext } from "../layout/navigation";
import { VaultContext } from "../vault";
import { Gehirn } from "./Gehirn";
import { HeuteBrain } from "./HeuteBrain";
import { heuteTag } from "./sternbild-regeln";
import { orteVon } from "./sternbild-lage";
import { ansicht, FACH1, FACH2, knoten, stand } from "./testdaten";
const daten = vi.hoisted(() => ({ aktuell: null, vorschlaege: [], tutor: { stand: { bereit: false } } }));
vi.mock("../api", async (original) => ({
    ...(await original()),
    gehirnAnsicht: vi.fn(async () => daten.aktuell),
    gehirnThemaAendern: vi.fn(async () => { }),
}));
vi.mock("../eingang/api", () => ({
    tauriEingangApi: { stand: vi.fn(async () => ({ vorschlaege: daten.vorschlaege })) },
}));
vi.mock("../tutor/frei/steuerung", () => ({
    freiSteuerung: { abonniere: () => () => { }, zustand: () => daten.tutor, lade: async () => { } },
}));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
function graph() {
    return {
        ...ansicht([
            knoten("a", {
                titel: "Gitter",
                aussage: "Ein Gitter ist periodisch.",
                stand: stand({
                    staerke: 0.75,
                    koennen: "sitzt",
                    vor_einer_woche: 0.5,
                    belege: 3,
                    tage: 3,
                    zuletzt: "2026-10-30",
                    herkunft: [
                        { tag: "2026-10-30", art: "karte", titel: "Gitter", wert: 1, gewicht: 1 },
                        { tag: "2026-10-28", art: "probe", titel: "Altprüfung, Teilaufgabe 2", wert: 0.5, gewicht: 0.3 },
                    ],
                }),
            }),
            knoten("b", { titel: "Basis", thema: "T12", stand: stand({ staerke: 0.4, koennen: "wackelig" }) }),
            knoten("c", { titel: "Übung zur Basis", art: "aufgabe", wissen: false }),
            // A subject with no exam and no date: nothing else in the view needs one.
            knoten("d", { titel: "Espresso", fach: "F2", thema: null }),
        ], [FACH1, FACH2]),
        kanten: [{ von: "a", nach: "b", art: "folgt", staerke: 0.3, gemeinsam: 1, seit: null, zuletzt: null, frische: "ruhig" }],
    };
}
describe("Gehirn as a constellation", () => {
    let ziel;
    let root;
    beforeEach(() => {
        localStorage.clear();
        orteVon("v").clear();
        daten.aktuell = graph();
        daten.vorschlaege = [];
        daten.tutor = { stand: { bereit: false } };
        ziel = document.createElement("div");
        document.body.appendChild(ziel);
        root = createRoot(ziel);
    });
    afterEach(() => {
        act(() => root.unmount());
        ziel.remove();
        vi.unstubAllGlobals();
    });
    const qs = (s) => ziel.querySelector(s);
    const punkte = () => [...ziel.querySelectorAll("canvas [data-knoten]")].map((k) => k.getAttribute("data-knoten"));
    const details = () => qs('[data-testid="gehirn-details"]');
    const tafel = () => qs('[data-testid="sternbild-tafel"]');
    const leinwand = () => qs('[data-testid="sternbild-leinwand"]');
    async function warte() {
        await act(async () => {
            await new Promise((r) => setTimeout(r, 0));
        });
    }
    async function zeige(ansichtElement = _jsx(Gehirn, {}), teil = {}) {
        const nav = {
            lernpfad: vi.fn(),
            lernZiel: null,
            alleLektionen: () => { },
            oeffneFach: () => { },
            fachZiel: null,
            oeffneKnoten: vi.fn(),
            knotenZiel: null,
            geheZu: vi.fn(),
            leistenKlick: 0,
            ...teil,
        };
        await act(async () => {
            root.render(_jsx(VaultContext.Provider, { value: { vault: { root: "C:/vault", id: "v", schema: 1, device: "pc", devices: [], stats: {} }, wechsle: () => { }, fehler: null }, children: _jsx(NavigationKontext.Provider, { value: nav, children: ansichtElement }) }));
        });
        await warte();
    }
    async function klicke(el, x = 0, y = 0) {
        await act(async () => {
            el.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: x, clientY: y }));
        });
        await warte();
    }
    /** Where the camera shows the single node: in the middle of what the header leaves free. */
    const mitte = () => [450, 328];
    function knopf(text) {
        const b = [...ziel.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(text));
        if (!b)
            throw new Error(`Kein Knopf ${text}`);
        return b;
    }
    it("opens as a constellation of what is known, without the exercises", async () => {
        await zeige();
        expect(qs("canvas")).not.toBeNull();
        // Only the drawn graph counts: the help marker is a symbol, not a graph.
        expect(qs("svg:not(.symbol)")).toBeNull();
        expect(punkte().sort()).toEqual(["a", "b", "d"]);
        expect(qs('canvas [data-knoten="a"]').textContent).toBe("Gitter, Sitzt");
    });
    it("counts the 0.8 star colors in the legend without a weekly bar", async () => {
        await zeige();
        // a = allein, b = gefuehrt, d = offen, plus T21 (Phononen) as pale topic star = offen.
        expect(qs('[data-testid="stern-allein"]').textContent).toBe("allein gekonnt 1");
        expect(qs('[data-testid="stern-gefuehrt"]').textContent).toBe("geführt 1");
        expect(qs('[data-testid="stern-offen"]').textContent).toBe("könntest du noch lernen 2");
        expect(qs('[data-testid="gehirn-wuchs"]')).toBeNull();
        expect(qs('canvas [data-thema-stern="T21"]')?.textContent).toContain("Phononen");
    });
    it("keeps the list as a second tab and remembers the choice", async () => {
        await zeige();
        await klicke(knopf("Liste"));
        expect(qs("canvas")).toBeNull();
        expect(qs("svg")).not.toBeNull();
        expect(ziel.querySelectorAll("svg [data-knoten]")).toHaveLength(4);
        expect(localStorage.getItem("lern.gehirn.reiter")).toBe("liste");
        await klicke(knopf("Sternbild"));
        expect(qs("canvas")).not.toBeNull();
    });
    it("keeps all of a node one click behind the panel", async () => {
        await zeige();
        await klicke(qs('canvas [data-knoten="a"]'));
        expect(details()).toBeNull();
        await klicke(knopf("Alle Details"));
        expect(tafel()).toBeNull();
        const d = details();
        expect(d.querySelector("h2")?.textContent).toBe("Gitter");
        expect(d.textContent).toContain("Ein Gitter ist periodisch.");
        expect(d.textContent).toContain("Sitzt");
        expect(d.textContent).toContain("3 Belege an 3 Tagen, zuletzt 30. 10.");
        expect(d.textContent).toContain("+25 seit letzter Woche");
        expect(d.textContent).toContain("Karte · gut");
        expect(d.textContent).toContain("Probeprüfung · mittel · indirekt");
        expect(d.textContent).toContain("Altprüfung, Teilaufgabe 2");
        const verbindung = [...d.querySelectorAll("section")].find((s) => s.querySelector("h3")?.textContent === "Verbindungen");
        expect(verbindung.textContent).toContain("Basis");
        expect(verbindung.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("Verbindung: 30 von 100");
    });
    it("says when a node has no evidence yet", async () => {
        await zeige();
        await klicke(qs('canvas [data-knoten="d"]'));
        await klicke(knopf("Alle Details"));
        expect(details().textContent).toContain("Noch nichts dazu in den Logs.");
        expect(details().textContent).not.toContain("Woher der Stand kommt");
    });
    it("works for a subject without exam, topics or date", async () => {
        await zeige();
        await klicke(knopf("Analysis"));
        expect(punkte()).toEqual(["d"]);
        expect(qs('select[aria-label="Thema"]')).toBeNull();
    });
    it("filters by topic, and a new subject clears the topic", async () => {
        await zeige();
        await klicke(knopf("E4"));
        const wahl = qs('select[aria-label="Thema"]');
        expect([...wahl.options].map((o) => o.textContent)).toEqual(["Alle Themen", "1.1 Gitter", "1.2 Beugung"]);
        await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set?.call(wahl, "T12");
            wahl.dispatchEvent(new Event("change", { bubbles: true }));
        });
        await warte();
        expect(punkte()).toEqual(["b"]);
        await klicke(knopf("Alle"));
        expect(punkte().sort()).toEqual(["a", "b", "d"]);
    });
    it("closes the details when the filter hides the node", async () => {
        await zeige();
        await klicke(qs('canvas [data-knoten="d"]'));
        expect(tafel()).not.toBeNull();
        await klicke(knopf("E4"));
        expect(tafel()).toBeNull();
    });
    it("says so when a choice has only exercises", async () => {
        daten.aktuell = ansicht([knoten("c", { art: "aufgabe", wissen: false })], []);
        await zeige();
        expect(qs('[data-testid="gehirn-keine-aussagen"]')).not.toBeNull();
        expect(qs("canvas")).toBeNull();
    });
    it("shows two circles, evidence count, sources, Was bei dir wirkt and one-click topic change", async () => {
        const { gehirnThemaAendern } = await import("../api");
        vi.mocked(gehirnThemaAendern).mockClear();
        daten.aktuell = {
            ...ansicht([], [FACH1]),
            themen: [
                {
                    thema: "T11",
                    staerke: 0.75,
                    vertrauen: 0.7,
                    knoten: 0,
                    kaum: 0,
                    wackelig: 0,
                    sitzt: 0,
                    schwaechste: [],
                    anfang: { allein: 3, mit_hilfe: 0, gesamt: 3, staerke: 0.75, zuletzt: "2026-11-20" },
                    durchgerechnet: { allein: 1, mit_hilfe: 1, gesamt: 2, staerke: 0.5, zuletzt: "2026-11-20" },
                    wirkt: {
                        arten: [
                            { art: "rechnen", titel: "Rechnen", fragen_allein: 2, fragen_gesamt: 2, daumen_hoch: 1, daumen_runter: 0 },
                            { art: "graph_lesen", titel: "Graph lesen", fragen_allein: 1, fragen_gesamt: 1, daumen_hoch: 0, daumen_runter: 0 },
                        ],
                        zeile: "Hinweis (kein Beweis): Rechnen, Graph lesen",
                    },
                },
            ],
            eintraege: [
                {
                    plan: "P1",
                    titel: "Blatt 5.pdf",
                    datum: "2026-11-24",
                    fach: "F1",
                    thema: "T11",
                    quellen: ["Blatt 5.pdf", "Skriptum.pdf · S. 38–46"],
                },
                {
                    plan: "P2",
                    titel: "Blatt 6.pdf",
                    datum: "2026-11-25",
                    fach: "F1",
                    thema: null,
                    quellen: ["Blatt 6.pdf"],
                },
                {
                    plan: "P3",
                    titel: "Feld $\\vec E$ der Kugel",
                    datum: "2026-11-25",
                    fach: "F1",
                    thema: null,
                    quellen: [],
                },
            ],
        };
        await zeige();
        // T11 is green (allein gekonnt), T12 and T21 are pale (könntest du noch lernen).
        expect(qs('[data-testid="stern-allein"]').textContent).toBe("allein gekonnt 1");
        expect(qs('[data-testid="stern-offen"]').textContent).toBe("könntest du noch lernen 2");
        await klicke(qs('canvas [data-thema-stern="T11"]'));
        const t = tafel();
        expect(t.textContent).toContain("Anfang allein · 3-mal");
        expect(t.textContent).toContain("Durchgerechnet · 1 von 2");
        expect(t.textContent).toContain("5 Belege");
        expect(t.textContent).toContain("Skriptum.pdf · S. 38–46");
        expect(t.textContent).toContain("Rechnen, Graph lesen");
        // Testpunkt 15: change topic of P1 with one click.
        const wahl = t.querySelector('select[aria-label="Thema ändern für Blatt 5.pdf"]');
        await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set?.call(wahl, "T12");
            wahl.dispatchEvent(new Event("change", { bubbles: true }));
        });
        await warte();
        expect(gehirnThemaAendern).toHaveBeenCalledWith("P1", "T12");
        // Unassigned entry under "Ohne Thema" can be assigned in one click too.
        await klicke(qs('[data-testid="gehirn-ohne-thema"]'));
        const ohne = qs('[data-testid="ohne-thema-tafel"]');
        // 0.8 F2, Befund 5: each entry with its day, a formula set instead of raw LaTeX.
        expect(ohne.textContent).toContain("Blatt 6.pdf · 25.11.2026");
        expect(ohne.querySelector(".sb-eintrag .katex")).not.toBeNull();
        expect(ohne.querySelector(".sb-eintrag span").textContent).not.toContain("$");
        const ohneWahl = ohne.querySelector('select[aria-label="Thema wählen für Blatt 6.pdf"]');
        await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set?.call(ohneWahl, "T21");
            ohneWahl.dispatchEvent(new Event("change", { bubbles: true }));
        });
        await warte();
        expect(gehirnThemaAendern).toHaveBeenCalledWith("P2", "T21");
    });
    const EIN_THEMA = { ...FACH1, themen: [FACH1.themen[0]] };
    it("selects a node by clicking on it in the picture and clears it beside it", async () => {
        daten.aktuell = ansicht([knoten("a", { titel: "Allein" })], [EIN_THEMA]);
        await zeige();
        const c = leinwand();
        const [x, y] = mitte();
        await klicke(c, x, y);
        expect(tafel().querySelector("h2")?.textContent).toBe("Allein");
        await klicke(c, 5, 5);
        expect(tafel()).toBeNull();
    });
    describe("dragging a node", () => {
        /** Happy-dom has no pointer events with coordinates, a mouse event carries the same fields. */
        const zeiger = async (c, art, x, y) => {
            await act(async () => {
                c.dispatchEvent(new MouseEvent(art, { bubbles: true, clientX: x, clientY: y, button: 0 }));
            });
        };
        it("is no click: a drag selects nothing", async () => {
            daten.aktuell = ansicht([knoten("a", { titel: "Allein" })], [EIN_THEMA]);
            await zeige();
            const c = leinwand();
            const [x, y] = mitte();
            await zeiger(c, "pointerdown", x, y);
            await zeiger(c, "pointermove", x + 30, y);
            await zeiger(c, "pointerup", x + 30, y);
            await klicke(c, x + 30, y);
            expect(tafel()).toBeNull();
        });
        it("stays a click below the first few pixels", async () => {
            daten.aktuell = ansicht([knoten("a", { titel: "Allein" })], [EIN_THEMA]);
            await zeige();
            const c = leinwand();
            const [x, y] = mitte();
            await zeiger(c, "pointerdown", x, y);
            await zeiger(c, "pointermove", x + 2, y);
            await zeiger(c, "pointerup", x + 2, y);
            await klicke(c, x, y);
            expect(tafel()).not.toBeNull();
            expect(localStorage.getItem("lern.brain.lage.v")).toBeNull();
        });
        it("does not swallow the next click where a device sent none after the drag", async () => {
            daten.aktuell = ansicht([knoten("a", { titel: "Allein" })], [EIN_THEMA]);
            await zeige();
            const c = leinwand();
            const [x, y] = mitte();
            await zeiger(c, "pointerdown", x, y);
            await zeiger(c, "pointermove", x + 30, y);
            await zeiger(c, "pointerup", x + 30, y);
            // No click came. The node stands near where it was let go.
            await zeiger(c, "pointerdown", x + 30, y);
            await zeiger(c, "pointerup", x + 30, y);
            await klicke(c, x + 30, y);
            expect(tafel()).not.toBeNull();
        });
        it("remembers where the point was let go, also after the view came back", async () => {
            daten.aktuell = ansicht([knoten("a", { titel: "Allein" })], [EIN_THEMA]);
            await zeige();
            const c = leinwand();
            const [x, y] = mitte();
            await zeiger(c, "pointerdown", x, y);
            await zeiger(c, "pointermove", x + 60, y + 20);
            await zeiger(c, "pointerup", x + 60, y + 20);
            const lage = localStorage.getItem("lern.brain.lage.v");
            expect(Object.keys(JSON.parse(lage))).toEqual(["a"]);
            act(() => root.unmount());
            root = createRoot(ziel);
            orteVon("v").clear();
            await zeige();
            expect(localStorage.getItem("lern.brain.lage.v")).toBe(lage);
            // Fitted anew around the point, which can be taken again.
            await klicke(leinwand(), ...mitte());
            expect(tafel()).not.toBeNull();
        });
        it("moves no background: a drag beside the points changes nothing", async () => {
            daten.aktuell = ansicht([knoten("a", { titel: "Allein" })], [EIN_THEMA]);
            await zeige();
            const c = leinwand();
            const [x, y] = mitte();
            await zeiger(c, "pointerdown", 5, 5);
            await zeiger(c, "pointermove", 200, 200);
            await zeiger(c, "pointerup", 200, 200);
            await klicke(c, x, y);
            expect(tafel()).not.toBeNull();
        });
    });
    it("keeps the zoom when the area changes size", async () => {
        daten.aktuell = ansicht([knoten("a", { titel: "Allein" })], [EIN_THEMA]);
        const melde = [];
        vi.stubGlobal("ResizeObserver", class {
            constructor(f) {
                melde.push(f);
            }
            observe() { }
            disconnect() { }
        });
        await zeige();
        const c = leinwand();
        await act(async () => {
            qs('[data-testid="sternbild-flaeche"]').dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true }));
        });
        await act(async () => melde.forEach((f) => f([], {})));
        // Zoomed around the middle, the node stays nearby: the camera was not fitted anew.
        await klicke(c, ...mitte());
        expect(tafel()).not.toBeNull();
        await act(async () => melde.forEach((f) => f([], {})));
        expect(tafel()).not.toBeNull();
    });
    it("walks from point to point with the keyboard and takes the shell's keys alone", async () => {
        await zeige();
        const f = qs('[data-testid="sternbild-flaeche"]');
        const taste = async (key, mods = {}) => {
            const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...mods });
            await act(async () => {
                f.dispatchEvent(e);
            });
            return e.defaultPrevented;
        };
        expect(await taste("+")).toBe(true);
        expect(await taste("0")).toBe(true);
        expect(await taste("+", { ctrlKey: true })).toBe(false);
        expect(await taste("ArrowDown")).toBe(true);
        expect(tafel()).not.toBeNull();
        expect(await taste("Escape")).toBe(true);
        expect(tafel()).toBeNull();
    });
    it("settles at once and asks for no further frames with „Weniger Bewegung“ on", async () => {
        wendeDarstellungAn({ ...STANDARD, wenigerBewegung: true });
        const bild = vi.spyOn(window, "requestAnimationFrame");
        await zeige();
        await warte();
        const zahl = bild.mock.calls.length;
        await act(async () => {
            await new Promise((r) => setTimeout(r, 60));
        });
        expect(bild.mock.calls.length).toBe(zahl);
        bild.mockRestore();
        wendeDarstellungAn(STANDARD);
    });
    it("draws nothing further once everything rests, and nothing while it cannot be seen", async () => {
        const bild = vi.spyOn(window, "requestAnimationFrame");
        await zeige();
        await warte();
        await act(async () => {
            await new Promise((r) => setTimeout(r, 40));
        });
        const zahl = bild.mock.calls.length;
        await act(async () => {
            await new Promise((r) => setTimeout(r, 60));
        });
        expect(bild.mock.calls.length).toBe(zahl);
        // A hidden window asks for no picture, even when something wants one.
        const verdeckt = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
        document.dispatchEvent(new Event("visibilitychange"));
        await act(async () => {
            qs('[data-testid="sternbild-flaeche"]').dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true }));
        });
        expect(bild.mock.calls.length).toBe(zahl);
        verdeckt.mockRestore();
        bild.mockRestore();
    });
    it("has no playing back and no time line", async () => {
        await zeige();
        expect(ziel.textContent).not.toContain("Abspielen");
        expect(qs('input[type="range"]')).toBeNull();
    });
    describe("the panel", () => {
        const heute = heuteTag();
        const vor = (tage) => {
            const d = new Date();
            d.setDate(d.getDate() - tage);
            return heuteTag(d);
        };
        function brain() {
            return {
                ...ansicht([
                    knoten("a", {
                        titel: "Gitter",
                        aussage: "Ein Gitter ist periodisch.",
                        wiederholen: true,
                        aufgabe: { lektion: "L9", titel: "Altaufgabe", thema: "T11" },
                        verweise: [
                            { art: "lektion", lektion: "L9", lektion_titel: "Altaufgabe", thema: "T11" },
                            { art: "lektion", lektion: "L1", lektion_titel: "Gitter lernen", thema: "T11" },
                        ],
                        stand: stand({ staerke: 0.8, koennen: "sitzt", zuletzt: vor(3) }),
                    }),
                    knoten("b", { titel: "Basis", folgt_aus: [["a", "c"]], stand: stand({ koennen: "wackelig", staerke: 0.4 }) }),
                    knoten("c", { titel: "Punktgruppe" }),
                ]),
                kanten: [
                    { von: "a", nach: "b", art: "folgt", staerke: 0.5, gemeinsam: 2, seit: null, zuletzt: null, frische: "ruhig" },
                    { von: "a", nach: "c", art: "verwechselbar", staerke: 0.2, gemeinsam: 0, seit: null, zuletzt: null, frische: "ruhig" },
                ],
            };
        }
        it("shows the state, the day, the reasons and only real jumps", async () => {
            daten.aktuell = brain();
            const nav = { lernpfad: vi.fn(), geheZu: vi.fn() };
            await zeige(_jsx(Gehirn, {}), nav);
            await klicke(qs('canvas [data-knoten="a"]'));
            const t = tafel();
            expect(t.textContent).toContain("Sitzt");
            expect(t.textContent).toContain("zuletzt vor 3 Tagen");
            expect(t.textContent).toContain("Basis");
            expect(t.textContent).toContain("folgt hieraus, zusammen mit Punktgruppe · an 2 Tagen zusammen geübt");
            expect(t.textContent).toContain("leicht zu verwechseln");
            // What belongs to the back of a card stays out of the panel.
            expect(t.textContent).not.toContain("Ein Gitter ist periodisch.");
            expect(t.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("Stärke: 80 von 100");
            await klicke(knopf("Karten wiederholen"));
            expect(nav.geheZu).toHaveBeenCalledWith("wiederholen");
            await klicke(knopf("Aufgabe dazu rechnen"));
            expect(nav.lernpfad).toHaveBeenCalledWith({ thema: "T11", titel: "Altaufgabe", lektion: "L9" });
            await klicke(knopf("Zur Lektion"));
            expect(nav.lernpfad).toHaveBeenCalledWith({ thema: "T11", titel: "Gitter lernen", lektion: "L1" });
            await klicke(knopf("Basis"));
            expect(tafel().querySelector("h2")?.textContent).toBe("Basis");
            expect(tafel().textContent).toContain("folgt daraus, zusammen mit Punktgruppe");
        });
        it("offers no jump to what is not there", async () => {
            daten.aktuell = brain();
            await zeige();
            await klicke(qs('canvas [data-knoten="c"]'));
            const t = tafel();
            expect(t.textContent).not.toContain("wiederholen");
            expect(t.textContent).not.toContain("Aufgabe");
            expect(t.textContent).not.toContain("Lektion");
            expect(t.textContent).not.toContain("Tutor");
            expect(t.textContent).toContain("noch nicht geübt");
        });
        it("leads to the tutor only when the tutor can answer", async () => {
            daten.aktuell = brain();
            daten.tutor = { stand: { bereit: true } };
            const geheZu = vi.fn();
            await zeige(_jsx(Gehirn, {}), { geheZu });
            await klicke(qs('canvas [data-knoten="c"]'));
            await klicke(knopf("Zum Tutor"));
            expect(geheZu).toHaveBeenCalledWith("tutor");
        });
        it("names what waits in the inbox on the topic of a point", async () => {
            daten.aktuell = brain();
            daten.vorschlaege = [{ id: "V1", titel: "Reziprokes Gitter", themen: [{ id: "T11", titel: "Gitter" }] }];
            const geheZu = vi.fn();
            await zeige(_jsx(Gehirn, {}), { geheZu });
            await klicke(qs('canvas [data-knoten="a"]'));
            const block = qs('[data-testid="sternbild-vorschlaege"]');
            expect(block.textContent).toContain("Reziprokes Gitter");
            await klicke(block.querySelector("button"));
            expect(geheZu).toHaveBeenCalledWith("eingang");
        });
        it("lists what fades by its rule and dims nothing when nothing does", async () => {
            daten.aktuell = ansicht([
                knoten("a", { titel: "Saß gut", stand: stand({ staerke: 0.66, koennen: "wackelig", zuletzt: vor(30), frische: "verblasst" }) }),
                knoten("b", { titel: "Frisch", stand: stand({ staerke: 0.9, koennen: "sitzt", zuletzt: vor(1) }) }),
            ]);
            await zeige();
            await klicke(knopf("Was verblasst"));
            expect(tafel().textContent).toContain("Saß gut");
            expect(tafel().textContent).toContain("30 Tage");
            expect(tafel().textContent).not.toContain("Frisch");
            await klicke(tafel().querySelector("button"));
            expect(tafel().querySelector("h2")?.textContent).toBe("Saß gut");
            await klicke(knopf("Überblick"));
            expect(tafel()).toBeNull();
            await klicke(knopf("Was verblasst"));
            act(() => root.unmount());
            root = createRoot(ziel);
            daten.aktuell = ansicht([knoten("b", { titel: "Frisch" })]);
            await zeige();
            await klicke(knopf("Was verblasst"));
            expect(tafel().textContent).toContain("Gerade nichts");
        });
        it("tells what came since the last visit, once per thing", async () => {
            const b = brain();
            b.knoten[2].stand = stand({ seit: heute });
            daten.aktuell = b;
            localStorage.setItem("lern.brain.besuch.v", JSON.stringify({ tag: vor(2), gezeigt: [] }));
            await zeige();
            expect(qs('[data-testid="sternbild-neu"]').textContent).toBe("Seit deinem letzten Besuch: 1 neuer Punkt");
            act(() => root.unmount());
            root = createRoot(ziel);
            await zeige();
            expect(qs('[data-testid="sternbild-neu"]')).toBeNull();
        });
        it("shows nothing new on the very first visit", async () => {
            const b = brain();
            b.knoten[2].stand = stand({ seit: heute });
            daten.aktuell = b;
            await zeige();
            expect(qs('[data-testid="sternbild-neu"]')).toBeNull();
            expect(JSON.parse(localStorage.getItem("lern.brain.besuch.v"))).toEqual({ tag: heute, gezeigt: ["c"] });
        });
    });
    describe("on the sky of Heute", () => {
        it("loads its own data, leaves the keyboard alone and leads to the whole brain", async () => {
            const oeffneKnoten = vi.fn();
            await zeige(_jsx(HeuteBrain, {}), { oeffneKnoten });
            expect(qs("h2")?.textContent).toBe("Dein Brain");
            expect(punkte().sort()).toEqual(["a", "b", "d"]);
            expect(document.activeElement).toBe(document.body);
            expect(qs(".sternbild-zoom")).toBeNull();
            await klicke(qs('canvas [data-knoten="a"]'));
            await klicke(knopf("Im Gehirn öffnen"));
            expect(oeffneKnoten).toHaveBeenCalledWith("a");
        });
        it("stays calm in an empty vault", async () => {
            daten.aktuell = ansicht([]);
            await zeige(_jsx(HeuteBrain, {}));
            expect(qs('[data-testid="sternbild-leer"]')?.textContent).toContain("sobald es Knoten gibt");
            expect(qs("canvas")).toBeNull();
        });
        it("says so when the data does not come", async () => {
            const { gehirnAnsicht } = await import("../api");
            vi.mocked(gehirnAnsicht).mockRejectedValueOnce("Kaputt");
            await zeige(_jsx(HeuteBrain, {}));
            expect(qs('[data-testid="sternbild-fehler"]')).not.toBeNull();
            expect(ziel.textContent).not.toContain("Kaputt");
        });
    });
});
