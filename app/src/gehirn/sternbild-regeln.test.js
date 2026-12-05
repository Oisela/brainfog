import { describe, expect, it } from "vitest";
import { aenderungenSatz, aenderungenSeit, besuchVon, grundVon, heuteTag, sprungText, sprungZiele, tageSeit, verbindungenVon, verblasst, vorschlaegeZu, zuletztWort, } from "./sternbild-regeln";
import { knoten, stand } from "./testdaten";
import { kantenSchluessel } from "./wolke-kraefte";
const HEUTE = "2026-11-02";
function kante(von, nach, teil = {}) {
    return { von, nach, art: "folgt", staerke: 0.5, gemeinsam: 0, seit: null, zuletzt: null, frische: "ruhig", ...teil };
}
describe("days", () => {
    it("counts the local calendar day and whole days across a change of clocks", () => {
        expect(heuteTag(new Date(2026, 0, 5, 23, 30))).toBe("2026-01-05");
        expect(tageSeit("2026-10-24", "2026-10-26")).toBe(2);
        expect(tageSeit("2026-03-28", "2026-03-30")).toBe(2);
    });
    it("says when something was last seen", () => {
        expect(zuletztWort(null, HEUTE)).toBe("noch nicht geübt");
        expect(zuletztWort(HEUTE, HEUTE)).toBe("zuletzt heute");
        expect(zuletztWort("2026-11-01", HEUTE)).toBe("zuletzt gestern");
        expect(zuletztWort("2026-10-23", HEUTE)).toBe("zuletzt vor 10 Tagen");
    });
});
describe("what fades", () => {
    const alt = (id, staerke, zuletzt, frische = "verblasst") => knoten(id, { stand: stand({ staerke, zuletzt, frische }) });
    it("is what used to sit and has not been seen for weeks", () => {
        const liste = verblasst([
            alt("gut", 0.66, "2026-10-01"),
            alt("frisch", 0.9, "2026-10-30", "ruhig"),
            alt("schwach", 0.39, "2026-10-01"),
            // Long in the brain, but it never was used: nothing to lose.
            alt("nie", 0.6, null),
        ], HEUTE);
        expect(liste.map((v) => v.knoten.id)).toEqual(["gut"]);
        expect(liste[0].tage).toBe(32);
    });
    it("names what was held best and left longest first, and only a few", () => {
        const ks = ["a", "b", "c", "d", "e", "f", "g"].map((id, i) => alt(id, 0.5 + i / 100, "2026-09-01"));
        ks.push(alt("alt", 0.9, "2026-05-01"));
        const liste = verblasst(ks, HEUTE);
        expect(liste).toHaveLength(5);
        expect(liste[0].knoten.id).toBe("alt");
        expect(liste[1].knoten.id).toBe("g");
    });
});
describe("what changed since the last visit", () => {
    const ks = [
        knoten("alt", { stand: stand({ seit: "2026-10-01" }) }),
        knoten("gestern", { stand: stand({ seit: "2026-11-01" }) }),
        knoten("heute", { stand: stand({ seit: HEUTE }) }),
        knoten("ohne", { stand: stand({ seit: null }) }),
    ];
    const ls = [kante("alt", "ohne"), kante("alt", "gestern", { seit: "2026-11-01" }), kante("alt", "heute", { seit: HEUTE })];
    it("lights up nothing on the first visit: there is nothing to compare with", () => {
        const a = aenderungenSeit(ks, ls, null);
        expect(a.knoten.size + a.kanten.size).toBe(0);
        expect(aenderungenSatz(a)).toBeNull();
    });
    it("finds new points and lines", () => {
        const a = aenderungenSeit(ks, ls, { tag: "2026-10-20", gezeigt: [] });
        expect([...a.knoten].sort()).toEqual(["gestern", "heute"]);
        expect([...a.kanten].sort()).toEqual([kantenSchluessel(ls[1]), kantenSchluessel(ls[2])].sort());
        expect(aenderungenSatz(a)).toBe("Seit deinem letzten Besuch: 2 neue Punkte, 2 neue Verbindungen");
    });
    it("shows on a second look of the day only what came after the first", () => {
        const besuch = besuchVon(ks.slice(0, 3), ls.slice(0, 2), HEUTE);
        expect(besuch).toEqual({ tag: HEUTE, gezeigt: ["heute"] });
        const a = aenderungenSeit(ks, ls, besuch);
        expect([...a.knoten]).toEqual([]);
        expect([...a.kanten]).toEqual([kantenSchluessel(ls[2])]);
        expect(aenderungenSatz(a)).toBe("Seit deinem letzten Besuch: 1 neue Verbindung");
    });
    it("is quiet when nothing came", () => {
        const a = aenderungenSeit(ks, ls, besuchVon(ks, ls, HEUTE));
        expect(a.knoten.size + a.kanten.size).toBe(0);
    });
});
describe("why two points are connected", () => {
    const alle = new Map([
        knoten("a", { titel: "Gitter" }),
        knoten("b", { titel: "Basis" }),
        knoten("c", { titel: "Kristall", folgt_aus: [["a", "b"]] }),
        knoten("d", { titel: "Vier", folgt_aus: [["a"]] }),
        knoten("e", { titel: "Fünf" }),
        knoten("f", { titel: "Sechs", folgt_aus: [["a", "b", "c", "d", "e"]] }),
    ].map((k) => [k.id, k]));
    it("comes from the premise set, seen from either end", () => {
        expect(grundVon(kante("a", "c"), "c", alle)).toBe("folgt daraus, zusammen mit Basis");
        expect(grundVon(kante("a", "c"), "a", alle)).toBe("folgt hieraus, zusammen mit Basis");
        expect(grundVon(kante("a", "d"), "d", alle)).toBe("folgt daraus");
        expect(grundVon(kante("a", "f"), "f", alle)).toContain("zusammen mit Basis, Kristall und 2 weiteren");
    });
    it("names a mix-up and the days both were used", () => {
        expect(grundVon(kante("a", "b", { art: "verwechselbar" }), "a", alle)).toBe("leicht zu verwechseln");
        expect(grundVon(kante("a", "d", { gemeinsam: 1 }), "d", alle)).toBe("folgt daraus · an einem Tag zusammen geübt");
        expect(grundVon(kante("a", "d", { gemeinsam: 4 }), "d", alle)).toBe("folgt daraus · an 4 Tagen zusammen geübt");
    });
    it("lists the strongest lines first and leaves out what is gone", () => {
        const liste = verbindungenVon("a", [kante("a", "c", { staerke: 0.2 }), kante("a", "d", { staerke: 0.7 }), kante("a", "weg")], alle);
        expect(liste.map((v) => v.andere.id)).toEqual(["d", "c"]);
    });
});
describe("where a point leads", () => {
    const aufgabe = { lektion: "L9", titel: "Altaufgabe", thema: null };
    it("leads nowhere that is not there", () => {
        expect(sprungZiele(knoten("a"), false)).toEqual([]);
    });
    it("offers repetition, task, lesson and tutor, each only with its target", () => {
        const k = knoten("a", {
            wiederholen: true,
            aufgabe,
            verweise: [
                { art: "herkunft", text: "x" },
                { art: "lektion", lektion: "L9", lektion_titel: "Altaufgabe", thema: null },
                { art: "schritt", lektion: "L1", lektion_titel: "Pfad", thema: null, schritt: "s", schritt_titel: "S" },
            ],
        });
        const ziele = sprungZiele(k, true);
        expect(ziele.map((s) => s.art)).toEqual(["wiederholen", "aufgabe", "lektion", "tutor"]);
        expect(ziele.map(sprungText)).toEqual(["Karten wiederholen", "Aufgabe dazu rechnen", "Zum Schritt in der Lektion", "Zum Tutor"]);
    });
    it("does not offer the same lesson twice", () => {
        const k = knoten("a", { aufgabe, verweise: [{ art: "lektion", lektion: "L9", lektion_titel: "Altaufgabe", thema: null }] });
        expect(sprungZiele(k, false).map((s) => s.art)).toEqual(["aufgabe"]);
    });
    it("finds proposals of the same topic only", () => {
        const v = (id, thema) => ({ id, titel: id, themen: [{ id: thema, titel: "T" }] });
        const liste = [v("a", "T11"), v("b", "T12")];
        expect(vorschlaegeZu(knoten("k"), liste).map((x) => x.id)).toEqual(["a"]);
        expect(vorschlaegeZu(knoten("k", { thema: null }), liste)).toEqual([]);
    });
});
