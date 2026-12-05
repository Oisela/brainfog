import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Karte } from "../karten";
import { tempo } from "../tempo";
import { hoereVorlagen, setzeTutorAnfragenZurueck } from "../../tutor/anfrage";
import { FORMEL_DAUER, FormelSpiel } from "./Rechenzeile";
import { bausteine, gesetzt, umformung } from "./umformung";
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
describe("bausteine", () => {
    it("cuts a formula into the pieces that come and go as one", () => {
        expect(bausteine(String.raw `E \cdot 4\pi r^2 = \frac{Q}{\varepsilon_0}`)).toEqual(["E", String.raw `\cdot`, "4", String.raw `\pi`, "r^2", "=", String.raw `\frac{Q}{\varepsilon_0}`]);
        // A command keeps its arguments, with or without braces, a base its scripts, a number its digits.
        expect(bausteine(String.raw `\oint \vec E\cdot d\vec{A}`)).toEqual([String.raw `\oint`, String.raw `\vec E`, String.raw `\cdot`, "d", String.raw `\vec{A}`]);
        expect(bausteine(String.raw `\int_0^{\infty} x_i'^2 \frac12 \sqrt[3]{x}`)).toEqual([String.raw `\int_0^{\infty}`, "x_i'^2", String.raw `\frac12`, String.raw `\sqrt[3]{x}`]);
        expect(bausteine(String.raw `12 + 1{,}5 - 0.25^2`)).toEqual(["12", "+", "1{,}5", "-", "0.25^2"]);
        // What only sets as a whole stays whole: a mark, brackets that grow, an environment.
        expect(bausteine(String.raw `\htmlClass{t-e}{E} \left( a + \left(b\right) \right)^2 \begin{pmatrix}1\\2\end{pmatrix} x`)).toEqual([
            String.raw `\htmlClass{t-e}{E}`,
            String.raw `\left( a + \left(b\right) \right)^2`,
            String.raw `\begin{pmatrix}1\\2\end{pmatrix}`,
            "x",
        ]);
    });
    it("ends on anything, also on what does not close, and loses nothing", () => {
        for (const kaputt of ["{a", String.raw `\left( a`, String.raw `\begin{x} a`, "a^", "\\", String.raw `\frac{1}{`, "}", "a__", String.raw `\right) \end`]) {
            expect(bausteine(kaputt).join("").replace(/ /g, "")).toBe(kaputt.replace(/ /g, ""));
        }
    });
});
describe("umformung", () => {
    const u = (l0, r0, l1, r1, warum) => umformung({ links: l0, rechts: r0 }, { links: l1, rechts: r1 }, warum);
    it("marks what goes away in the old line and what is new in the new one", () => {
        const x = u(String.raw `E \oint dA`, "Q", String.raw `E \cdot 4\pi r^2`, "Q");
        expect(x.alt.links).toBe(String.raw `E \htmlClass{f-weg}{\oint d A}`);
        expect(x.neu.links).toBe(String.raw `E \htmlClass{f-neu}{\cdot 4 \pi r^2}`);
        expect([x.alt.rechts, x.neu.rechts, x.weg, x.kommt]).toEqual(["Q", "Q", true, true]);
        // Replaced in place: fading, no cursor.
        expect(x.cursor).toBe(false);
    });
    it("takes the cursor where it is about where to: over to the other side, inserted, or said so", () => {
        expect(u(String.raw `E \cdot 4\pi r^2`, String.raw `\frac{Q}{\varepsilon_0}`, "E", String.raw `\frac{Q}{4\pi\varepsilon_0 r^2}`).cursor).toBe(true);
        const ein = u("a", "b", "a + c", "b + c");
        expect([ein.cursor, ein.weg, ein.kommt, ein.alt.links]).toEqual([true, false, true, "a"]);
        expect(u("ab + ac", "0", "a(b + c)", "0", "ausklammern").cursor).toBe(true);
        expect(u("x", "2 + 3", "x", "5", "ausrechnen").cursor).toBe(false);
    });
    it("marks the whole side when the pieces alone would not set", () => {
        // A mark around `y` alone would stand where `\underbrace` wants its plain argument.
        const x = u(String.raw `\underbrace x`, "0", String.raw `\underbrace y`, "0");
        expect(x.alt.links).toBe(String.raw `\htmlClass{f-weg}{\underbrace x}`);
        expect(x.neu.links).toBe(String.raw `\htmlClass{f-neu}{\underbrace y}`);
        for (const s of [x.alt, x.neu])
            expect(gesetzt(s.links, "umformung")).not.toBeNull();
    });
    it("leaves equal lines alone", () => {
        const x = u("a", "b", "a", "b");
        expect([x.weg, x.kommt, x.alt.links, x.neu.rechts]).toEqual([false, false, "a", "b"]);
    });
});
describe("gesetzt", () => {
    it("gives the set formula, or nothing for what KaTeX cannot set", () => {
        expect(gesetzt(String.raw `\frac{Q}{\varepsilon_0}`, "marken")).toContain("katex");
        expect(gesetzt(String.raw `\htmlClass{t-e}{E}`, "marken")).toContain("t-e");
        // The first two pass the core (braces closed); only KaTeX knows the command is none.
        for (const kaputt of [String.raw `\fraq{1}{2}`, String.raw `\begin{nix}a\end{nix}`, "a^b^c", String.raw `\frac{1}{`])
            expect(gesetzt(kaputt, "marken")).toBeNull();
    });
});
describe("Kachel Rechnung", () => {
    let box;
    let root;
    beforeEach(() => {
        vi.useFakeTimers();
        tempo.setze(1);
        box = document.createElement("div");
        document.body.appendChild(box);
        root = createRoot(box);
    });
    afterEach(async () => {
        await act(async () => root.unmount());
        box.remove();
        setzeTutorAnfragenZurueck();
        vi.restoreAllMocks();
        vi.useRealTimers();
    });
    const R = {
        art: "rechnung", id: "R1", x: 2, y: 3, titel: "Feld einer Punktladung", wer: "tutor",
        zeilen: [
            { links: String.raw `$\oint \vec E\cdot d\vec A$`, rechts: String.raw `$\frac{Q}{\varepsilon_0}$` },
            { links: String.raw `$\htmlClass{t-e}{E} \oint dA$`, rechts: String.raw `$\frac{Q}{\varepsilon_0}$`, warum: "E vors Integral" },
            { links: String.raw `$E$`, rechts: String.raw `$1{,}5$`, zeichen: String.raw `\approx`, warum: "ausrechnen" },
        ],
    };
    const bis = (n) => ({ ...R, zeilen: R.zeilen.slice(0, n) });
    const zeige = (el, spiel = null) => act(async () => root.render(_jsx(FormelSpiel.Provider, { value: spiel && { kachel: el.id, ...spiel }, children: _jsx(Karte, { el: el }) })));
    // In small slices: each phase sets its timer only once the one before has run out.
    const vor = async (ms) => {
        for (let t = 0; t < ms; t += 50)
            await act(async () => vi.advanceTimersByTime(50));
    };
    const reihe = (n) => box.querySelector(`[data-id="R1"] [data-zeile="${n}"]`);
    const tex = (n) => [...n.querySelectorAll("annotation")].map((a) => a.textContent);
    const BEWEGT = ".f-weg, .f-neu, .tippt, .verborgen, .brett-rz-cursor";
    it("sets every line at its sign, with its note, findable for the tutor's signs", async () => {
        await zeige(R);
        const kachel = box.querySelector('[data-id="R1"]');
        // As wide as its widest line, at least `b`, with a note column wide enough for a few words
        // (finding 4: no formula runs into the note, no word breaks in the middle).
        expect(kachel.style.cssText).toContain("left: 20px; top: 30px; width: max-content; min-height: 150px; min-width: 400px; --rz-warum: minmax(110px, 220px)");
        expect(kachel.querySelector(".brett-rechnung-titel").textContent).toBe("Feld einer Punktladung");
        expect(kachel.querySelectorAll("[data-zeile]").length).toBe(3);
        // The same four cells in every line, so the sign stands in the same column.
        for (const n of [0, 1, 2])
            expect([...reihe(n).children].map((c) => c.className)).toEqual(["brett-rz-l", "brett-rz-q", "brett-rz-r", "brett-rz-w"]);
        expect(tex(reihe(0))[1]).toBe("=");
        expect(tex(reihe(2))[1]).toBe(String.raw `\approx`);
        expect(reihe(1).querySelector(".brett-rz-w").textContent).toBe("E vors Integral");
        // The term mark stays in the markup; nothing of the engine's own marks is left.
        expect(reihe(1).querySelector(".t-e")).not.toBeNull();
        expect(kachel.querySelector(BEWEGT + ", .katex-error")).toBeNull();
    });
    it("types the first line: left side, sign, right side", async () => {
        await zeige(bis(1), { zeile: 0, schritt: "B:1" });
        const sichtbar = () => ["l", "q", "r"].map((c) => !reihe(0).querySelector(`.brett-rz-${c}`).classList.contains("verborgen"));
        expect(sichtbar()).toEqual([true, false, false]);
        expect(reihe(0).querySelector(".brett-rz-l").classList.contains("tippt")).toBe(true);
        await vor(1000);
        expect(sichtbar()).toEqual([true, true, true]);
        expect(reihe(0).querySelector(".brett-rz-r").classList.contains("tippt")).toBe(true);
        await vor(FORMEL_DAUER);
        expect(reihe(0).querySelector(BEWEGT)).toBeNull();
    });
    it("writes a new line as the one above and changes it there; the old lines stay", async () => {
        await zeige(bis(2), { zeile: 1, schritt: "B:2" });
        // The line above stands untouched, the new one starts as its copy.
        expect(tex(reihe(0))[0]).toBe(String.raw `\displaystyle \oint \vec E\cdot d\vec A`);
        expect(reihe(0).querySelector(BEWEGT)).toBeNull();
        expect(reihe(1).querySelector(".f-weg")).not.toBeNull();
        expect(reihe(1).querySelector(".f-neu, .t-e")).toBeNull();
        await vor(FORMEL_DAUER / 2);
        expect(reihe(1).querySelector(".f-neu")).not.toBeNull();
        expect(reihe(1).querySelector(".f-weg")).toBeNull();
        await vor(FORMEL_DAUER);
        expect(reihe(1).querySelector(BEWEGT)).toBeNull();
        expect(tex(reihe(1))[0]).toBe(String.raw `\displaystyle \htmlClass{t-e}{E} \oint dA`);
    });
    it("shows the old sign until the line changes", async () => {
        await zeige(R, { zeile: 2, schritt: "B:3" });
        expect(tex(reihe(2))[1]).toBe("=");
        await vor(FORMEL_DAUER);
        expect(tex(reihe(2))[1]).toBe(String.raw `\approx`);
    });
    it("runs by the tempo", async () => {
        tempo.setze(2);
        await zeige(bis(2), { zeile: 1, schritt: "B:2" });
        await vor(FORMEL_DAUER / 2);
        expect(reihe(1).querySelector(BEWEGT)).toBeNull();
    });
    it("stands at once with animations off, and when no block plays the line", async () => {
        const still = vi.spyOn(window, "matchMedia").mockReturnValue({ matches: true });
        await zeige(R, { zeile: 2, schritt: "B:3" });
        expect(box.querySelector(BEWEGT)).toBeNull();
        still.mockRestore();
        await zeige(R);
        expect(box.querySelector(BEWEGT)).toBeNull();
    });
    it("shows nothing broken: a line KaTeX cannot set says so, and the tutor's field gets the error", async () => {
        const vorlagen = [];
        const kennungen = [];
        hoereVorlagen((t, k) => (vorlagen.push(t), kennungen.push(k)));
        const kaputt = { ...R, zeilen: [R.zeilen[0], { links: "$E$", rechts: String.raw `$\fraq{Q}{4\pi}$` }, { links: "$E$", rechts: "$Q$" }] };
        await zeige(kaputt);
        expect(reihe(1).textContent).toBe("Diese Zeile lässt sich nicht setzen.");
        expect(box.querySelector(".katex-error")).toBeNull();
        expect(box.textContent).not.toContain("fraq");
        // Only lying there it asks nothing; played by a block it hands the tutor the error.
        expect(vorlagen).toEqual([]);
        await zeige(kaputt, { zeile: 1, schritt: "B:2" });
        expect(vorlagen.length).toBe(1);
        expect(vorlagen[0]).toContain("“: Zeile 2 ");
        expect(vorlagen[0]).toContain("fraq");
        // The ID goes with it unseen, so the tutor knows which tile to write anew (finding 6).
        expect(kennungen[0]).toBe("R1");
        // The line after a broken one has nothing to start from: it is typed.
        await zeige(kaputt, { zeile: 2, schritt: "B:3" });
        expect(reihe(2).querySelector(".tippt")).not.toBeNull();
        expect(vorlagen.length).toBe(1);
    });
    it("shows nothing broken in a note or the title: a hint instead, and the tutor's field gets the error", async () => {
        const vorlagen = [];
        hoereVorlagen((t) => vorlagen.push(t));
        const z = R.zeilen;
        const kaputt = { ...R, titel: String.raw `Fluss $\Phy$`, zeilen: [z[0], { ...z[1], warum: String.raw `mit $\vec E\cdot\dA$` }] };
        await zeige(kaputt);
        // The line itself still stands; only the broken formula of the note gives way to the hint.
        expect(reihe(1).querySelector(".brett-rz-l .katex")).not.toBeNull();
        expect(reihe(1).querySelector(".brett-rz-w").textContent).toBe("mit Diese Formel lässt sich nicht setzen.");
        expect(box.querySelector(".brett-rechnung-titel").textContent).toBe("Fluss Diese Formel lässt sich nicht setzen.");
        expect(box.querySelector(".katex-error")).toBeNull();
        expect(box.textContent).not.toMatch(/cdot\\dA|Phy/);
        expect(vorlagen).toEqual([]);
        await zeige(kaputt, { zeile: 1, schritt: "B:2" });
        expect(vorlagen.length).toBe(1);
        expect(vorlagen[0]).toContain("“: Die Anmerkung zu Zeile 2 ");
        expect(vorlagen[0]).toContain("dA");
        // The title comes with the first line.
        await zeige(kaputt, { zeile: 0, schritt: "B:1" });
        expect(vorlagen.length).toBe(2);
        expect(vorlagen[1]).toContain("“: Der Titel ");
        expect(vorlagen[1]).toContain("Phy");
    });
    it("shows nothing broken in a single formula either", async () => {
        await zeige({ art: "formel", id: "R1", x: 0, y: 0, formel: String.raw `$\fraq{1}{2}$`, wer: "tutor" });
        expect(box.querySelector('[data-id="R1"]').textContent).toBe("Diese Formel lässt sich nicht setzen.");
        expect(box.querySelector(".katex-error")).toBeNull();
    });
});
