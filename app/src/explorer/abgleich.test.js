import { describe, expect, it } from "vitest";
import { abgleichText } from "./abgleich";
const jetzt = new Date("2026-11-13T15:00:00");
const ergebnis = { zeit: "2026-11-13T14:02:00+01:00", neu: [], fehler: [], gedaechtnis_aus: null };
describe("abgleichText", () => {
    it("shows nothing before the first sync, then its time", () => {
        expect(abgleichText({ laeuft: false, ergebnis: null, fehler: null }, jetzt)).toBeNull();
        expect(abgleichText({ laeuft: false, ergebnis, fehler: null }, jetzt)).toMatchObject({
            text: "Abgeglichen heute 14:02",
            fehler: false,
        });
    });
    it("names a guarded memory step without calling it an error", () => {
        const s = { laeuft: false, ergebnis: { ...ergebnis, gedaechtnis_aus: "live_kopie" }, fehler: null };
        expect(abgleichText(s, jetzt)).toMatchObject({ fehler: false, titel: "Gedächtnis nicht abgeglichen: Kopie des Vaults" });
    });
    it("is red for failed steps and for a sync that could not start", () => {
        const zwei = { ...ergebnis, fehler: [{ schritt: "drive", text: "x" }, { schritt: "gedaechtnis", text: "y" }] };
        expect(abgleichText({ laeuft: false, ergebnis: zwei, fehler: null }, jetzt)).toMatchObject({
            text: "Fehler: Google Drive, Gedächtnis",
            fehler: true,
        });
        expect(abgleichText({ laeuft: false, ergebnis: null, fehler: "Kein Vault" }, jetzt)).toMatchObject({ fehler: true, titel: "Kein Vault" });
        expect(abgleichText({ laeuft: true, ergebnis: null, fehler: "alt" }, jetzt)?.text).toBe("Gleicht ab …");
    });
    it("shows the running step and how many files are read", () => {
        const lauf = (schritt, fertig = 0, gesamt = 0) => abgleichText({ laeuft: true, ergebnis: null, fehler: null, schritt: { schritt, fertig, gesamt } }, jetzt)?.text;
        expect(lauf("drive")).toBe("Gleicht ab: Google Drive …");
        expect(lauf("gedaechtnis")).toBe("Gleicht ab: Gedächtnis …");
        expect(lauf("einlesen", 0, 0)).toBe("Gleicht ab: Einlesen …");
        expect(lauf("einlesen", 120, 800)).toBe("Abgleich: 120 von 800 Dateien");
    });
});
