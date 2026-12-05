import { describe, expect, it } from "vitest";
import { chronikSatz, nachTagen, tagTitel, uhrzeit } from "./chronik-text";
function eintrag(teil) {
    return {
        t: "2026-10-31T18:04:11+01:00",
        art: "lektion",
        titel: "Gitter",
        anzahl: 1,
        aktion: null,
        wer: null,
        ziel: { art: "keins" },
        ...teil,
    };
}
describe("what happened, in words", () => {
    it("says what each thing was", () => {
        expect(chronikSatz(eintrag({}))).toBe("Lektion gelernt");
        expect(chronikSatz(eintrag({ art: "aufgabe" }))).toBe("Aufgabe gerechnet");
        expect(chronikSatz(eintrag({ art: "tutor" }))).toBe("Mit dem Tutor gelernt");
        expect(chronikSatz(eintrag({ art: "karten", anzahl: 12 }))).toBe("12 Karten wiederholt");
        expect(chronikSatz(eintrag({ art: "karten" }))).toBe("Eine Karte wiederholt");
        expect(chronikSatz(eintrag({ art: "probe", aktion: "abgegeben" }))).toBe("Probeprüfung abgegeben");
        expect(chronikSatz(eintrag({ art: "probe", aktion: "begonnen" }))).toBe("Probeprüfung begonnen");
        expect(chronikSatz(eintrag({ art: "notiz" }))).toBe("Neue Notiz");
        expect(chronikSatz(eintrag({ art: "bestaetigt" }))).toBe("Vorschlag bestätigt");
    });
    it("names who wrote over the bridge and how often", () => {
        expect(chronikSatz(eintrag({ art: "bruecke", aktion: "geaendert", wer: "Claude" }))).toBe("Über die Brücke erneuert (Claude)");
        expect(chronikSatz(eintrag({ art: "bruecke", aktion: "neu", anzahl: 3 }))).toBe("Über die Brücke 3 neu");
        expect(chronikSatz(eintrag({ art: "bruecke", aktion: "geantwortet" }))).toBe("Über die Brücke beantwortet");
    });
    it("keeps the day of the device that wrote it", () => {
        expect(uhrzeit("2026-10-31T23:59:00-05:00")).toBe("23:59");
        const jetzt = new Date(2026, 9, 31, 12);
        expect(tagTitel("2026-10-31", jetzt)).toBe("Heute");
        expect(tagTitel("2026-10-30", jetzt)).toBe("Gestern");
        expect(tagTitel("2026-10-05", jetzt)).toBe("5. 10. 2026");
    });
    it("groups by day and keeps the order", () => {
        const tage = nachTagen([
            eintrag({ t: "2026-10-31T18:00:00+01:00", titel: "c" }),
            eintrag({ t: "2026-10-31T08:00:00+01:00", titel: "b" }),
            eintrag({ t: "2026-10-29T08:00:00+01:00", titel: "a" }),
        ]);
        expect(tage.map((t) => [t.tag, t.eintraege.map((e) => e.titel)])).toEqual([
            ["2026-10-31", ["c", "b"]],
            ["2026-10-29", ["a"]],
        ]);
    });
});
