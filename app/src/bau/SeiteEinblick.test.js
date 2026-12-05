import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bereinige, EinblickAnzeige, usdText } from "./SeiteEinblick";
vi.mock("@tauri-apps/api/app", () => ({ getVersion: vi.fn(async () => "1.0.0") }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
function stand(teil = {}) {
    return {
        vault: "C:/vault",
        geraet: "pc",
        objekte: [
            { typ: "knoten", anzahl: 114 },
            { typ: "notiz", anzahl: 1 },
        ],
        logs: [
            { ordner: "sitzungen", ereignisse: 39, unlesbar: 0, zuletzt: "2026-10-31T10:00:00+01:00" },
            { ordner: "bruecke", ereignisse: 0, unlesbar: 0, zuletzt: null },
        ],
        sync_zuletzt: null,
        bruecke: { schreiben: false, aktionen: 0, letzte: [] },
        ki: { budget_usd: 10, zeitraum: null, ausgegeben_usd: 0, aufrufe: 0, offen: 0, posten: [], letzte: [] },
        fehler: [],
        fehler_weitere: 0,
        ...teil,
    };
}
describe("the page Einblick", () => {
    let ziel;
    let root;
    const jetzt = new Date(2026, 9, 31, 12);
    beforeEach(() => {
        ziel = document.createElement("div");
        document.body.appendChild(ziel);
        root = createRoot(ziel);
    });
    afterEach(() => {
        act(() => root.unmount());
        ziel.remove();
    });
    function zeige(e, konsole = []) {
        act(() => root.render(_jsx(EinblickAnzeige, { e: e, version: "1.0.0", konsole: konsole, jetzt: jetzt })));
    }
    it("counts what is in the vault and names version and folder", () => {
        zeige(stand());
        expect(ziel.textContent).toContain("Knoten114");
        expect(ziel.textContent).toContain("Notizen1");
        expect(ziel.textContent).toContain("v1.0.0");
        expect(ziel.querySelector('[data-testid="einblick-vault"]').textContent).toBe("C:/vault");
        expect(ziel.textContent).toContain("39 Einträge, zuletzt heute 10:00");
        expect(ziel.textContent).toContain("noch nichts");
    });
    it("has no control: it is only there to be read", () => {
        zeige(stand());
        expect(ziel.querySelectorAll("button, input, select")).toHaveLength(0);
    });
    it("stays quiet when nothing was paid and nothing went wrong", () => {
        zeige(stand());
        expect(ziel.textContent).toContain("Noch keine.");
        expect(ziel.textContent).toContain("Nichts aufgefallen.");
        expect(ziel.querySelector('[data-testid="einblick-bruecke"]').textContent).toBe("KIs dürfen nur lesen. Bisher hat keine etwas geschrieben.");
    });
    it("shows paid calls with their cost and says when one has no end", () => {
        zeige(stand({
            ki: {
                budget_usd: 10,
                zeitraum: null,
                ausgegeben_usd: 1.5,
                aufrufe: 3,
                offen: 1,
                posten: [{ zweck: "gefuehrt", modell: "claude-opus-5-5", aufrufe: 3, kosten_usd: 1.5 }],
                letzte: [{ t: "2026-10-31T10:00:00+01:00", zweck: "gefuehrt", modell: "claude-opus-5-5", kosten_usd: 0.5, offen: true }],
            },
        }));
        expect(ziel.querySelector('[data-testid="einblick-ki"]').textContent).toBe("3 Aufrufe, zusammen 1,50 $ von 10,00 $ Budget.");
        expect(ziel.textContent).toContain("Geführter Tutor");
        expect(ziel.textContent).toContain("3-mal, 1,50 $, claude-opus-5-5");
        expect(ziel.textContent).toContain("heute 10:00, 0,50 $, ohne Abschluss");
    });
    it("lists writes of the bridge", () => {
        zeige(stand({
            bruecke: {
                schreiben: true,
                aktionen: 2,
                letzte: [{ t: "2026-10-31T09:00:00+01:00", werkzeug: "notiz_schreiben", aktion: "neu", pfad: "notizen/a.md", client: "Claude" }],
            },
        }));
        expect(ziel.textContent).toContain("KIs dürfen schreiben. 2 Schreibaktionen bisher.");
        expect(ziel.textContent).toContain("notizen/a.md");
        expect(ziel.textContent).toContain("Claude");
    });
    it("names errors of the vault and of this run, without addresses and keys", () => {
        zeige(stand({ fehler: [{ ort: "reviews/a.jsonl", text: "Zeile 3 ist unlesbar." }], fehler_weitere: 4 }), ["12:00:00 Fehler bei https://nutzer:geheim@example.org/kalender.ics mit sk-ant-abcdefghijkl"]);
        const fehler = ziel.querySelector('[data-testid="einblick-fehler"]').textContent;
        expect(fehler).toContain("reviews/a.jsonl: Zeile 3 ist unlesbar.");
        expect(fehler).toContain("[Adresse]");
        expect(fehler).toContain("[Schlüssel]");
        expect(fehler).not.toContain("geheim");
        expect(ziel.textContent).toContain("Und 4 weitere.");
    });
    it("words amounts and masks secrets on their own", () => {
        expect(usdText(0.126)).toBe("0,13 $");
        expect(bereinige("ohne alles")).toBe("ohne alles");
        expect(bereinige("git@host fehlt, webcal://a.b/c?token=x")).toBe("git@host fehlt, [Adresse]");
    });
});
