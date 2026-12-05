// A tafel animation may only hold itself up: the frame runs its `requestAnimationFrame` callbacks
// at most 30 times a second and pauses a tafel whose frames take too long ("Tafel pausiert",
// button "Weiter"). The browser's frame clock and the time are stand-ins the test drives.
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { beforeEach, describe, expect, it } from "vitest";
const skript = readFileSync(new URL("./tafel-rahmen.js", import.meta.url), "utf8");
describe("tafel-rahmen: frame rate and pause", () => {
    let win;
    let rahmen;
    let jetzt;
    beforeEach(() => {
        win = new Window();
        rahmen = [];
        jetzt = 0;
        // The display's frame clock: callbacks wait here until the test sends a frame.
        win.requestAnimationFrame = (f) => rahmen.push(f);
        win.performance = { now: () => jetzt };
        win.eval(skript);
    });
    /** One display frame at `t` ms; the frame callbacks of the page that ran take `dauer` ms. */
    function anzeigeBild(t) {
        const f = rahmen.splice(0);
        f.forEach((fn) => fn(t));
    }
    const pause = () => win.document.querySelector(".tafel-pause");
    it("runs the page's frames at most every 33 ms, however often the display asks", () => {
        const gezeichnet = [];
        const schritt = (t) => {
            gezeichnet.push(t);
            win.requestAnimationFrame(schritt);
        };
        win.requestAnimationFrame(schritt);
        for (let t = 0; t <= 100; t += 8)
            anzeigeBild(t);
        // 8-ms display frames (125 Hz): the page sees 0, 40, 80.
        expect(gezeichnet).toEqual([0, 40, 80]);
    });
    it("cancels a frame request", () => {
        let n = 0;
        const nr = win.requestAnimationFrame(() => n++);
        win.cancelAnimationFrame(nr);
        anzeigeBild(0);
        anzeigeBild(50);
        expect(n).toBe(0);
    });
    it("an error in one callback does not stop the others", () => {
        let zweite = false;
        win.requestAnimationFrame(() => {
            throw new Error("kaputt");
        });
        win.requestAnimationFrame(() => (zweite = true));
        anzeigeBild(0);
        expect(zweite).toBe(true);
    });
    it("pauses after one very long frame, says so, and goes on with the button", () => {
        let gezeichnet = 0;
        const schritt = () => {
            gezeichnet++;
            jetzt += 900;
            win.requestAnimationFrame(schritt);
        };
        win.requestAnimationFrame(schritt);
        anzeigeBild(0);
        expect(pause().textContent).toContain("Tafel pausiert");
        expect(pause().getAttribute("role")).toBe("status");
        anzeigeBild(100);
        anzeigeBild(200);
        expect(gezeichnet).toBe(1);
        // "Weiter": the next frame runs again.
        pause().querySelector("button").click();
        anzeigeBild(300);
        expect(gezeichnet).toBe(2);
        expect(pause()).not.toBeNull();
    });
    it("pauses only when heavy frames repeat; a light one in between starts over", () => {
        let dauer = 150;
        const schritt = () => {
            jetzt += dauer;
            win.requestAnimationFrame(schritt);
        };
        win.requestAnimationFrame(schritt);
        anzeigeBild(0);
        anzeigeBild(100);
        expect(pause()).toBeNull();
        dauer = 10;
        anzeigeBild(200);
        dauer = 150;
        anzeigeBild(300);
        anzeigeBild(400);
        expect(pause()).toBeNull();
        anzeigeBild(500);
        expect(pause()).not.toBeNull();
    });
    it("a light animation is never paused", () => {
        const schritt = () => {
            jetzt += 5;
            win.requestAnimationFrame(schritt);
        };
        win.requestAnimationFrame(schritt);
        for (let t = 0; t < 2000; t += 40)
            anzeigeBild(t);
        expect(pause()).toBeNull();
    });
});
