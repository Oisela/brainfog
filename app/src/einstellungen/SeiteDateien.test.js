import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SeiteDateien } from "./SeiteDateien";
vi.mock("../pdfquellen/PdfOrdner", () => ({ PdfOrdner: () => null }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(async () => "/neu") }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root;
let wurzel;
function api() {
    const schalter = {};
    const s = (o) => (schalter[o] ??= { cortex: false, lesen: true, ablegen: false, verschieben: false });
    const a = {
        vaults: vi.fn(async () => [{ id: "a", name: "Studium", pfad: "/uni" }]),
        einrichten: vi.fn(async () => ({ id: "b", schon_bekannt: false })),
        entfernen: vi.fn(async () => { }),
        einlesen: vi.fn(async () => ({ gesamt: 0, neu: [], verschoben: 0 })),
        baum: vi.fn(async () => ({
            dateien: [],
            ordner: ["T3", "T3/Blaetter"],
            cortex: Object.entries(schalter).filter(([, x]) => x.cortex).map(([o]) => o),
            verschieben: [],
        })),
        schalter: vi.fn(async (_v, o) => ({ ...s(o) })),
        schalterSetzen: vi.fn(async (_v, o, k, an) => {
            s(o)[k] = an;
        }),
        einordnenVorschlagen: vi.fn(async () => ({
            vorschlaege: [
                { kennung: "k1", pfad: "T3/Skript.pdf", art: "skript", herkunft: "Prof. Huber" },
                { kennung: "k2", pfad: "T3/Blatt 1.pdf", art: "uebungsblatt", herkunft: null },
            ],
            mehr: 0,
            kosten_usd: 0,
            warnungen: [],
        })),
        einordnenBestaetigen: vi.fn(async () => { }),
        driveBefehl: vi.fn(async () => ["systemctl", "--user", "start", "rclone-gdrive-bisync.service"]),
        driveBefehlSetzen: vi.fn(async () => { }),
    };
    return a;
}
async function zeige(a) {
    await act(async () => root.render(_jsx(SeiteDateien, { api: a })));
}
const knopf = (text) => [...wurzel.querySelectorAll("button")].find((b) => b.textContent === text || b.getAttribute("aria-label") === text);
const klick = (text) => act(async () => knopf(text).click());
const schalterVon = (titel) => [...wurzel.querySelectorAll("[role=switch]")].find((b) => b.textContent === titel);
beforeEach(() => {
    wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    root = createRoot(wurzel);
});
afterEach(() => {
    act(() => root.unmount());
    wurzel.remove();
});
describe("Einstellungen › Dateien", () => {
    it("adds and removes a vault", async () => {
        const a = api();
        await zeige(a);
        expect(wurzel.textContent).toContain("Studium");
        await klick("Ordner hinzufügen");
        expect(a.einrichten).toHaveBeenCalledWith("/neu");
        expect(a.einlesen).toHaveBeenCalledWith("b");
        await klick("Studium entfernen");
        expect(a.entfernen).not.toHaveBeenCalled();
        expect(wurzel.textContent).toContain("Es wird nichts gelöscht");
        await klick("Behalten");
        expect(a.entfernen).not.toHaveBeenCalled();
        await klick("Studium entfernen");
        await klick("Auf allen Geräten entfernen");
        expect(a.entfernen).toHaveBeenCalledWith("a");
    });
    it("shows the switches of the first folder without a click, also after removing and adding the vault again", async () => {
        const a = api();
        let da = true;
        a.vaults.mockImplementation(async () => (da ? [{ id: "a", name: "Studium", pfad: "/uni" }] : []));
        a.einrichten.mockImplementation(async () => ({ id: "a", schon_bekannt: true }));
        await zeige(a);
        da = false;
        await klick("Studium entfernen");
        await klick("Auf allen Geräten entfernen");
        expect(schalterVon("Tutor darf hier lesen")).toBeUndefined();
        da = true;
        await klick("Ordner hinzufügen");
        expect(wurzel.querySelector(".dateien-ordner-feld h3").textContent).toBe("T3");
        for (const titel of ["Ist ein Cortex", "Tutor darf hier lesen", "Tutor darf hier ablegen", "Verschieben erlaubt"]) {
            expect(schalterVon(titel), titel).toBeDefined();
        }
        await act(async () => schalterVon("Tutor darf hier lesen").click());
        expect(a.schalterSetzen).toHaveBeenCalledWith("a", "T3", "lesen", false);
        expect(schalterVon("Tutor darf hier lesen").getAttribute("aria-checked")).toBe("false");
    });
    it("explains the Drive command behind an info symbol", async () => {
        await zeige(api());
        const zeichen = wurzel.querySelector('button[aria-label="Erklärung zu „Abgleich mit Google Drive“"]');
        expect(zeichen).not.toBeNull();
        const text = document.getElementById(zeichen.getAttribute("aria-describedby")).textContent;
        expect(text).toContain("startet zuerst diesen Befehl");
        expect(text).toContain("systemctl --user start");
        expect(text).toContain("liest sie nur ein");
    });
    it("labels each switch once: the name on the left, the switch itself only for screen readers", async () => {
        await zeige(api());
        await klick("T3");
        const zeile = schalterVon("Tutor darf hier lesen").closest(".einstellung");
        expect(zeile.querySelector(".einstellung-name").textContent).toBe("Tutor darf hier lesen");
        expect(zeile.querySelector(".schalter-text .visuell-verborgen").textContent).toBe("Tutor darf hier lesen");
    });
    it("sets the Drive command, split into program and arguments, and empty for no Drive step", async () => {
        const a = api();
        await zeige(a);
        const feld = wurzel.querySelector("#drive-befehl");
        expect(feld.value).toBe("systemctl --user start rclone-gdrive-bisync.service");
        const tippe = (text) => act(async () => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(feld, text);
            feld.dispatchEvent(new Event("input", { bubbles: true }));
            feld.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
        });
        await tippe("  rclone bisync  gdrive:Uni /uni ");
        expect(a.driveBefehlSetzen).toHaveBeenLastCalledWith(["rclone", "bisync", "gdrive:Uni", "/uni"]);
        await tippe("");
        expect(a.driveBefehlSetzen).toHaveBeenLastCalledWith([]);
    });
    it("switches Cortex on and back off, and only top-level folders have it", async () => {
        const a = api();
        await zeige(a);
        await klick("Blaetter");
        expect(schalterVon("Ist ein Cortex")).toBeUndefined();
        await klick("T3");
        await act(async () => schalterVon("Ist ein Cortex").click());
        expect(a.schalterSetzen).toHaveBeenCalledWith("a", "T3", "cortex", true);
        expect(schalterVon("Ist ein Cortex").getAttribute("aria-checked")).toBe("true");
        expect(wurzel.querySelector(".dateien-ordner-liste").textContent).toContain("Cortex");
        await act(async () => schalterVon("Ist ein Cortex").click());
        expect(a.schalterSetzen).toHaveBeenLastCalledWith("a", "T3", "cortex", false);
        expect(wurzel.querySelector(".dateien-ordner-liste").textContent).not.toContain("Cortex");
    });
    it("files nothing before the yes, and says when a proposal was changed", async () => {
        const a = api();
        await zeige(a);
        await klick("T3");
        await klick("Ordner einordnen lassen");
        expect(a.einordnenVorschlagen).toHaveBeenCalledWith("a", "T3");
        expect(a.einordnenBestaetigen).not.toHaveBeenCalled();
        expect(wurzel.textContent).toContain("Blatt 1.pdf");
        const art = wurzel.querySelector('[aria-label="Art von T3/Blatt 1.pdf"]');
        await act(async () => {
            art.value = "altpruefung";
            art.dispatchEvent(new Event("change", { bubbles: true }));
        });
        await klick("T3/Skript.pdf bestätigen");
        expect(a.einordnenBestaetigen).toHaveBeenCalledWith("a", "k1", "skript", "Prof. Huber", false);
        await klick("Alle bestätigen");
        expect(a.einordnenBestaetigen).toHaveBeenLastCalledWith("a", "k2", "altpruefung", null, true);
        expect(wurzel.textContent).toContain("2 eingetragen.");
    });
});
