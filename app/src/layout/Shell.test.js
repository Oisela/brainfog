import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { tafelReiter } from "../buehne/tafelReiter";
import { Einstellungen } from "../ansichten/Einstellungen";
import { lektionFenster } from "../brett/lektion";
import { SEITE_KEY } from "../einstellungen/seiten";
import { notizWechsler } from "../notizen/Schnellwechsler";
import { VaultContext } from "../vault";
import { hoereFeedbackAnfragen } from "../feedback/anfrage";
import { FeedbackSymbol } from "../feedback/FeedbackSymbol";
import { ORTE } from "./ansichten";
import { Shell } from "./Shell";
vi.mock("@tauri-apps/api/event", () => ({
    listen: vi.fn(async () => () => { }),
}));
vi.mock("@tauri-apps/api/core", () => ({
    invoke: vi.fn(async (befehl) => {
        if (befehl === "feedback_liste")
            return [];
        throw `unbekannter Befehl ${befehl}`;
    }),
}));
vi.mock("../update/UpdateHinweis", () => ({ default: () => null, UpdateKnopf: () => null }));
vi.mock("../update/VersionInfo", () => ({ default: () => _jsx("p", { children: "Version" }) }));
vi.mock("../update/UpdateBereich", () => ({ default: () => null }));
vi.mock("../feedback/FeedbackOverlay", () => ({ FeedbackOverlay: () => null }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
describe("address #einstellungen/<seite>", () => {
    let ziel;
    let root;
    beforeEach(() => {
        tafelReiter.leere();
        localStorage.clear();
        // The last view of an older version was "Eingang", the last settings page "Darstellung".
        localStorage.setItem("lern.ansicht", "eingang");
        localStorage.setItem(SEITE_KEY, "darstellung");
        history.replaceState(null, "", "/");
        ziel = document.createElement("div");
        document.body.appendChild(ziel);
        root = createRoot(ziel);
    });
    afterEach(() => {
        act(() => root.unmount());
        ziel.remove();
        history.replaceState(null, "", "/");
    });
    async function warte() {
        await act(async () => {
            await new Promise((r) => setTimeout(r, 0));
        });
    }
    async function zeige() {
        await act(async () => {
            root.render(_jsx(VaultContext.Provider, { value: { vault: { root: "C:/vault", id: "v", schema: 1, device: "pc", devices: [], stats: {} }, wechsle: () => { }, fehler: null }, children: _jsx(Shell, { inhalt: (a) => (a === "einstellungen" ? _jsx(Einstellungen, {}) : _jsx("p", { "data-testid": "andere", children: a })) }) }));
        });
        await warte();
    }
    /** Like a link: the browser sets the hash and fires `hashchange`. */
    async function setzeHash(hash) {
        await act(async () => {
            const alt = location.href;
            history.replaceState(null, "", "/" + hash);
            window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL: alt, newURL: location.href }));
        });
        await warte();
    }
    const ansicht = () => ziel.querySelector(".shell")?.getAttribute("data-ansicht");
    const seite = () => ziel.querySelector('[role="tabpanel"]')?.getAttribute("data-seite");
    it("starts on the settings page named in the address, not on the last view", async () => {
        history.replaceState(null, "", "/#einstellungen/ueber");
        await zeige();
        expect(ansicht()).toBe("einstellungen");
        expect(seite()).toBe("ueber");
        expect(location.hash).toBe("#einstellungen/ueber");
    });
    it("leads the old settings addresses of the Bau pages and #bau/<seite> to Bau", async () => {
        history.replaceState(null, "", "/#einstellungen/feedback");
        await zeige();
        expect(ansicht()).toBe("bau");
        await klick("Tutor");
        await setzeHash("#bau/ideen");
        expect(ansicht()).toBe("bau");
        await klick("Tutor");
        await setzeHash("#einstellungen/einblick");
        expect(ansicht()).toBe("bau");
    });
    it("without a page in the address opens at Home, whatever was open last", async () => {
        await zeige();
        expect(ansicht()).toBe("heute");
        expect(ziel.querySelector('[data-testid="andere"]')?.textContent).toBe("heute");
        expect(ziel.querySelector('header button[aria-label="Home"]')?.getAttribute("aria-current")).toBe("page");
    });
    it("opens the settings on that page when the hash is set from another view", async () => {
        await zeige();
        expect(ansicht()).toBe("heute");
        await setzeHash("#einstellungen/ueber");
        expect(ansicht()).toBe("einstellungen");
        expect(seite()).toBe("ueber");
        expect(localStorage.getItem(SEITE_KEY)).toBe("ueber");
    });
    it("switches the page when the hash changes inside the settings", async () => {
        history.replaceState(null, "", "/#einstellungen/ueber");
        await zeige();
        await setzeHash("#einstellungen/darstellung");
        expect(ansicht()).toBe("einstellungen");
        expect(seite()).toBe("darstellung");
        expect(location.hash).toBe("#einstellungen/darstellung");
    });
    const klick = (name) => act(async () => ziel.querySelector(`button[aria-label="${name}"]`).click());
    const taste = (key) => act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey: true, cancelable: true }));
    });
    const ort = () => ziel.querySelector('header [aria-current="page"]')?.getAttribute("aria-label");
    it("switches between the places with a click, and marks the current one", async () => {
        await zeige();
        await act(async () => tafelReiter.nimm({ art: "tafel", tafel: "A", titel: "Gitter" })); // the tab Tafel exists only with a tafel (3. 12.)
        for (const [name, id] of [
            ["Tutor", "tutor"],
            ["Gehirn", "gehirn"],
            ["Cortex", "faecher"],
            ["Dateien", "dateien"],
            ["Tafel", "tafel"],
            ["Schreiben", "schreiben"],
            ["Bau", "bau"],
            ["Einstellungen", "einstellungen"],
            ["Home", "heute"],
        ]) {
            await klick(name);
            expect(ansicht()).toBe(id);
            expect(ort()).toBe(name);
        }
    });
    it("has Hans' bar below every place to learn but Tafel, after the main area, and none in the workshop", async () => {
        await zeige();
        await act(async () => tafelReiter.nimm({ art: "tafel", tafel: "A", titel: "Gitter" })); // the tab Tafel exists only with a tafel (3. 12.)
        for (const [name, da] of [
            ["Home", true],
            ["Tutor", true],
            ["Gehirn", true],
            ["Cortex", true],
            ["Dateien", true],
            // The tab Tafel is for the tutor outside the app: no tutor of the app beside it (0.8.11, B3).
            ["Tafel", false],
            // The coach line holds the bottom of Schreiben (0.8.30, A1).
            ["Schreiben", false],
            ["Bau", false],
            ["Einstellungen", false],
        ]) {
            await klick(name);
            const leiste = ziel.querySelector('[data-testid="hans-leiste"]');
            expect(!!leiste, name).toBe(da);
            if (leiste)
                expect(ziel.querySelector("main + .hans-unten"), name).not.toBeNull();
        }
    });
    it("switches the places with Ctrl+1..5, Ctrl+9 and Ctrl+comma", async () => {
        await zeige();
        for (const [key, id, name] of [
            ["2", "tutor", "Tutor"],
            ["3", "gehirn", "Gehirn"],
            ["4", "faecher", "Cortex"],
            ["5", "dateien", "Dateien"],
            ["9", "bau", "Bau"],
            [",", "einstellungen", "Einstellungen"],
            ["1", "heute", "Home"],
        ]) {
            await taste(key);
            expect(ansicht()).toBe(id);
            expect(ort()).toBe(name);
        }
    });
    it("reaches Wiederholen through Cortex, and keeps Eingang, Lernen, Ablage and Notizen out of the menu (0.8.7, A1)", async () => {
        await zeige();
        await klick("Cortex");
        await klick("Wiederholen");
        expect(ansicht()).toBe("wiederholen");
        expect(ort()).toBe("Cortex");
        for (const name of ["Eingang", "Lernen", "Ablage", "Notizen"]) {
            expect(ziel.querySelector(`button[aria-label="${name}"]`), name).toBeNull();
        }
        expect(ziel.querySelector("header.kopfzeile")).not.toBeNull();
    });
    // UI-FB-1: Hans' bar hid the round button (#294), then both showed in the workshop. Exactly one.
    it("shows exactly one feedback button, on every place, in focus mode and in a mock exam", async () => {
        const stil = document.createElement("style");
        // From the app folder: under happy-dom `?raw` gives CSS empty and import.meta.url is no file URL.
        stil.textContent = readFileSync("src/feedback/feedback.css", "utf8");
        document.head.appendChild(stil);
        const symbolBox = document.createElement("div");
        document.body.appendChild(symbolBox);
        const symbolRoot = createRoot(symbolBox);
        const weg = hoereFeedbackAnfragen(() => { });
        const sichtbar = () => [...document.querySelectorAll('button[aria-label="Feedback"]')].filter((b) => getComputedStyle(b).display !== "none");
        await zeige();
        await act(async () => tafelReiter.nimm({ art: "tafel", tafel: "A", titel: "Gitter" })); // the tab Tafel exists only with a tafel (3. 12.)
        await act(async () => symbolRoot.render(_jsx(FeedbackSymbol, {})));
        for (const o of ORTE) {
            await klick(o.titel);
            expect(sichtbar(), o.titel).toHaveLength(1);
            expect(sichtbar()[0].closest("header.kopfzeile"), o.titel).not.toBeNull();
        }
        const probe = document.createElement("div");
        probe.className = "probe";
        document.body.appendChild(probe);
        expect(sichtbar()).toHaveLength(2);
        probe.remove();
        await klick("Fokus-Modus");
        expect(sichtbar()).toHaveLength(1);
        expect(sichtbar()[0].classList.contains("feedback-symbol")).toBe(true);
        act(() => symbolRoot.unmount());
        symbolBox.remove();
        stil.remove();
        weg();
    });
    it("hides the header in focus mode and gives it back with Esc", async () => {
        await zeige();
        await klick("Fokus-Modus");
        expect(ziel.querySelector("header.kopfzeile")).toBeNull();
        await act(async () => {
            window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
        });
        expect(ziel.querySelector("header.kopfzeile")).not.toBeNull();
    });
    it("opens the quick switcher of the notes with Ctrl+O from any view", async () => {
        await zeige();
        await act(async () => {
            window.dispatchEvent(new KeyboardEvent("keydown", { key: "o", ctrlKey: true, cancelable: true }));
        });
        await warte();
        expect(ziel.querySelector('[data-testid="wechsler"]')).not.toBeNull();
        expect(ansicht()).toBe("heute");
        await act(async () => notizWechsler.schliesse());
    });
    it("ignores a hash that names no settings page", async () => {
        await zeige();
        await setzeHash("#einstellungen/gibtsnicht");
        expect(ansicht()).toBe("heute");
    });
    it("switches to Tutor and opens the lesson window when a chat line arrives on another view (0.7, A9)", async () => {
        let wb = [];
        vi.mocked(listen).mockImplementation(async (name, bei) => {
            const f = () => bei({ payload: null });
            if (name === "wb")
                wb.push(f);
            return () => void (wb = wb.filter((g) => g !== f));
        });
        let zeile = null;
        vi.mocked(invoke).mockImplementation(async (befehl) => {
            if (befehl === "feedback_liste")
                return [];
            if (befehl === "tutor_lektion_im_chat")
                return zeile;
            throw `unbekannter Befehl ${befehl}`;
        });
        lektionFenster.schliesse();
        await zeige();
        await klick("Dateien");
        expect(ansicht()).toBe("dateien");
        zeile = { dateien: ["D1"], was: "Gaußsches Gesetz", seite: "start", cortex: "T3", t: "SHELL-T1" };
        await act(async () => wb.forEach((f) => f()));
        await warte();
        expect(ansicht()).toBe("tutor");
        expect(lektionFenster.zustand()).toEqual({ cortex: "T3", dateien: ["D1"], was: "Gaußsches Gesetz", seite: "start" });
        lektionFenster.schliesse();
        vi.mocked(listen).mockImplementation(async () => () => { });
    });
});
