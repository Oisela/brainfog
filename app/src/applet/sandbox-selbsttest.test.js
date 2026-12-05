import { describe, expect, it, vi } from "vitest";
import { Bruecke } from "./bruecke";
import { PROTOKOLL } from "./protokoll";
import { erwarteSonde, meldeNachweis, parseSondenBericht } from "./sandbox-selbsttest";
const sauber = {
    sonde: 1,
    origin: "null",
    eingebettet: true,
    eltern_zugriff: false,
    geprueft: ["__TAURI_INTERNALS__", "ipc", "chrome.webview", "webkit.messageHandlers"],
    gefunden: [],
    ua: "Test",
};
/** A fake frame that answers `init` like `sonde.js` would, or with whatever `antwort` gives. */
function rahmen(antwort) {
    // The bridge is created after the fake window, so it is looked up lazily.
    const halter = { bruecke: null };
    const ziel = {
        postMessage(n) {
            if (n.typ !== "init")
                return;
            queueMicrotask(() => antwort((d) => halter.bruecke.annehmen(ziel, { protokoll: PROTOKOLL, ...d })));
        },
    };
    halter.bruecke = new Bruecke(ziel);
    return halter.bruecke;
}
const bereit = { typ: "bereit", key: "sandbox-sonde", version: 1, parameter: [], presets: [], messgroessen: [] };
describe("parseSondenBericht", () => {
    it("accepts a well-formed report and drops unknown fields", () => {
        expect(parseSondenBericht({ ...sauber, extra: 1 })).toEqual(sauber);
    });
    it("keeps the frame-only fields and validates them", () => {
        const voll = {
            ...sauber,
            gehaertet: true,
            nicht_entfernbar: ["__TAURI_INTERNALS__"],
            verschachtelt: [],
            verschachtelt_hinweis: "erstellt",
            worker: "geblockt",
            einbruch: [{ weg: "invoke", ergebnis: "abgelehnt: x", extra: 1 }],
            kanarien: ["fetch"],
            schriften: "lokal",
            dauer_ms: 120,
        };
        expect(parseSondenBericht(voll)).toEqual({ ...voll, einbruch: [{ weg: "invoke", ergebnis: "abgelehnt: x" }] });
        expect(parseSondenBericht({ ...sauber, einbruch: [{ weg: 1 }] })).toBeNull();
        expect(parseSondenBericht({ ...sauber, gehaertet: "ja" })).toBeNull();
        expect(parseSondenBericht({ ...sauber, nicht_entfernbar: "ipc" })).toBeNull();
        expect(parseSondenBericht({ ...sauber, kanarien: [1] })).toBeNull();
        expect(parseSondenBericht({ ...sauber, schriften: 1 })).toBeNull();
        expect(parseSondenBericht({ ...sauber, dauer_ms: "120" })).toBeNull();
    });
    it("rejects anything malformed", () => {
        expect(parseSondenBericht(null)).toBeNull();
        expect(parseSondenBericht({ ...sauber, gefunden: "ipc" })).toBeNull();
        expect(parseSondenBericht({ ...sauber, eingebettet: "ja" })).toBeNull();
        expect(parseSondenBericht({ ...sauber, sonde: "1" })).toBeNull();
        const { origin: _o, ...ohneOrigin } = sauber;
        expect(parseSondenBericht(ohneOrigin)).toBeNull();
    });
});
describe("meldeNachweis", () => {
    const nachweis = { rahmen: sauber, rahmen_roh: sauber, tafel: sauber, hauptfenster: sauber, tafeln: [], hinweis: null };
    it("sends the evidence once if the shell takes it", async () => {
        const gesendet = [];
        await meldeNachweis(nachweis, async (n) => void gesendet.push(n));
        expect(gesendet).toEqual([nachweis]);
    });
    it("logs a rejected report and sends the cause as a bare hint instead", async () => {
        const fehler = vi.spyOn(console, "error").mockImplementation(() => { });
        const gesendet = [];
        await meldeNachweis(nachweis, async (n) => {
            gesendet.push(n);
            if (gesendet.length === 1)
                throw "invalid args `nachweis`";
        });
        expect(fehler).toHaveBeenCalled();
        expect(gesendet[1]).toEqual({
            rahmen: null,
            rahmen_roh: null,
            tafel: null,
            hauptfenster: null,
            tafeln: [],
            hinweis: "selbsttest_melden fehlgeschlagen: invalid args `nachweis`",
        });
        fehler.mockRestore();
    });
    it("does not throw if even the bare hint is rejected", async () => {
        const fehler = vi.spyOn(console, "error").mockImplementation(() => { });
        await expect(meldeNachweis(nachweis, async () => Promise.reject(new Error("weg")))).resolves.toBeUndefined();
        expect(fehler).toHaveBeenCalledTimes(2);
        fehler.mockRestore();
    });
});
describe("erwarteSonde", () => {
    it("returns the report the frame sends after init", async () => {
        const b = rahmen((sende) => {
            sende(bereit);
            sende({ typ: "ereignis", name: "sandbox-sonde", daten: sauber });
        });
        expect(await erwarteSonde(b, 200)).toEqual({ rahmen: sauber, hinweis: null });
    });
    it("ignores other events and keeps waiting for the probe", async () => {
        const b = rahmen((sende) => {
            sende({ typ: "ereignis", name: "regler", daten: { name: "m", wert: 1 } });
            setTimeout(() => sende({ typ: "ereignis", name: "sandbox-sonde", daten: sauber }), 10);
        });
        expect((await erwarteSonde(b, 200)).rahmen).toEqual(sauber);
    });
    it("explains a timeout without bereit (scripts in the frame did not run)", async () => {
        const b = rahmen(() => { });
        const r = await erwarteSonde(b, 30);
        expect(r.rahmen).toBeNull();
        expect(r.hinweis).toMatch(/kein bereit/);
    });
    it("explains a timeout after bereit", async () => {
        const b = rahmen((sende) => sende(bereit));
        const r = await erwarteSonde(b, 30);
        expect(r.rahmen).toBeNull();
        expect(r.hinweis).toMatch(/bereit kam, aber kein Bericht/);
    });
    it("reports an unreadable probe report instead of passing it on", async () => {
        const b = rahmen((sende) => sende({ typ: "ereignis", name: "sandbox-sonde", daten: { gefunden: 3 } }));
        const r = await erwarteSonde(b, 200);
        expect(r.rahmen).toBeNull();
        expect(r.hinweis).toMatch(/unlesbar/);
    });
    it("measures duration until bereit when start time is provided", async () => {
        const start = performance.now() - 50;
        const b = rahmen((sende) => {
            sende(bereit);
            sende({ typ: "ereignis", name: "sandbox-sonde", daten: sauber });
        });
        const r = await erwarteSonde(b, 200, start);
        expect(r.rahmen?.dauer_ms).toBeGreaterThanOrEqual(40);
    });
});
