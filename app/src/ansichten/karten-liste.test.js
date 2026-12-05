import { describe, expect, it } from "vitest";
import { artText, faelligHeute, standText } from "./karten-liste";
const z = (teil) => ({
    id: "K",
    art: "formel",
    frage: "F",
    suchtext: "",
    thema: null,
    thema_titel: null,
    gesperrt: false,
    bearbeitet: false,
    faellig_am: null,
    wackelig: false,
    ...teil,
});
describe("Stand einer Karte (0.8.20, S5)", () => {
    it("says when a card is due and whether it is shaky", () => {
        expect(standText(z({ faellig_am: "2026-12-01", wackelig: true }), "2026-12-02")).toBe("heute fällig · wackelig");
        expect(standText(z({ faellig_am: "2026-12-03" }), "2026-12-02")).toBe("morgen");
        expect(standText(z({ faellig_am: "2026-12-05" }), "2026-12-02")).toBe("in 3 Tagen");
        expect(standText(z({}), "2026-12-02")).toBe("neu");
        expect(standText(z({ art: "fallen" }), "2026-12-02")).toBeNull();
    });
    it("counts what is due today, never a locked card", () => {
        const zeilen = [
            z({ faellig_am: "2026-12-02" }),
            z({ faellig_am: "2026-11-30" }),
            z({ faellig_am: "2026-12-01", gesperrt: true }),
            z({ faellig_am: "2026-12-09" }),
            z({}),
        ];
        expect(faelligHeute(zeilen, "2026-12-02")).toBe(2);
    });
    it("names variants", () => {
        expect(artText("variante")).toBe("Variante");
    });
});
