import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../api";
import { NavigationKontext } from "../layout/navigation";
import { LeseplanListe } from "./Leseplan";
import { LeseZeile } from "./LeseZeile";
import { seitenText, standText, umfangText } from "./leseplan-darstellung";
vi.mock("../api", async (original) => ({
    ...(await original()),
    weiterlesen: vi.fn(async () => null),
    abschnittAbhaken: vi.fn(async () => { }),
    abschnittOeffnen: vi.fn(async () => { }),
}));
vi.mock("../vault", () => ({ useVault: () => ({ vault: { root: "v" } }) }));
const abschnitt = (nr, mehr = {}) => ({
    nr,
    titel: `Abschnitt ${nr}`,
    art: "lesen",
    quelle: null,
    seiten: null,
    link: null,
    minuten: null,
    themen: [],
    optional: false,
    gelesen: false,
    am: null,
    ...mehr,
});
const weiter = (mehr = {}) => ({
    fach: "F1",
    fach_titel: "Optik",
    abschnitt: abschnitt("4.2", { titel: "Linsen", seiten: "81-94", minuten: 25, link: "skript.pdf", ...mehr }),
    offen: 3,
});
const plan = (mehr = {}) => ({
    fach: "F1",
    titel: "Skript",
    abschnitte: [
        abschnitt("1", { gelesen: true, am: "2026-11-02" }),
        abschnitt("2", {
            link: "https://example.org/v",
            art: "video",
            quelle: "Vorlesung 3",
            seiten: "81",
            minuten: 40,
            themen: [{ id: "T1", titel: "Linsen" }],
        }),
        abschnitt("3", { optional: true }),
    ],
    naechster: "2",
    offen: 1,
    offen_optional: 1,
    gelesen: 1,
    minuten_offen: 40,
    kaputt: [],
    ...mehr,
});
const oeffneFach = vi.fn();
const navigation = { oeffneFach };
async function zeige(el) {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    const root = createRoot(wurzel);
    await act(async () => root.render(_jsx(NavigationKontext.Provider, { value: navigation, children: el })));
    return wurzel;
}
function knopf(wurzel, text) {
    const b = [...wurzel.querySelectorAll("button")].find((x) => x.textContent?.includes(text));
    if (!b)
        throw new Error(`no button ${text}`);
    return b;
}
beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.weiterlesen).mockResolvedValue(null);
    vi.mocked(api.abschnittAbhaken).mockResolvedValue(undefined);
    vi.mocked(api.abschnittOeffnen).mockResolvedValue(undefined);
});
describe("the texts", () => {
    it("say pages and minutes as far as they are known", () => {
        expect(seitenText("81-94")).toBe("S. 81–94");
        expect(seitenText("Anhang B")).toBe("Anhang B");
        expect(umfangText({ seiten: "81", minuten: 25 })).toBe("S. 81 · 25 min");
        expect(umfangText({ seiten: null, minuten: null })).toBe("");
    });
    it("count what is required", () => {
        expect(standText(plan())).toBe("1 von 2 · 40 min offen");
        expect(standText(plan({ minuten_offen: 0 }))).toBe("1 von 2");
    });
});
describe("the line on Heute", () => {
    it("shows nothing without something to read", async () => {
        const w = await zeige(_jsx(LeseZeile, {}));
        expect(w.querySelector('[data-testid="lese-zeile"]')).toBeNull();
    });
    it("names the section and opens it through the core", async () => {
        vi.mocked(api.weiterlesen).mockResolvedValue(weiter());
        const w = await zeige(_jsx(LeseZeile, {}));
        const zeile = w.querySelector('[data-testid="lese-zeile"]');
        expect(zeile.textContent).toContain("Linsen");
        expect(zeile.textContent).toContain("S. 81–94 · 25 min");
        await act(async () => knopf(w, "Weiterlesen").click());
        expect(api.abschnittOeffnen).toHaveBeenCalledWith("F1", "4.2");
        await act(async () => knopf(w, "Linsen").click());
        expect(oeffneFach).toHaveBeenCalledWith({ fach: "F1", reiter: "lesen" });
    });
    it("has no button to open a section without a link, and a tick goes on to the next", async () => {
        vi.mocked(api.weiterlesen).mockResolvedValueOnce(weiter({ link: null }));
        const w = await zeige(_jsx(LeseZeile, {}));
        expect(w.textContent).not.toContain("Weiterlesen");
        vi.mocked(api.weiterlesen).mockResolvedValueOnce(weiter({ nr: "4.3", titel: "Prismen" }));
        await act(async () => knopf(w, "Gelesen").click());
        expect(api.abschnittAbhaken).toHaveBeenCalledWith("F1", "4.2", true);
        expect(w.textContent).toContain("Prismen");
    });
    it("takes a tick back, also after the last section", async () => {
        vi.mocked(api.weiterlesen).mockResolvedValueOnce(weiter());
        const w = await zeige(_jsx(LeseZeile, {}));
        vi.mocked(api.weiterlesen).mockResolvedValueOnce(null);
        await act(async () => knopf(w, "Gelesen").click());
        expect(w.textContent).not.toContain("Linsen");
        vi.mocked(api.weiterlesen).mockResolvedValueOnce(weiter());
        await act(async () => knopf(w, "Zurücknehmen").click());
        expect(api.abschnittAbhaken).toHaveBeenLastCalledWith("F1", "4.2", false);
        expect(w.textContent).toContain("Linsen");
        expect(w.textContent).not.toContain("Zurücknehmen");
    });
    it("says why a file does not open and stays usable", async () => {
        vi.mocked(api.weiterlesen).mockResolvedValue(weiter());
        vi.mocked(api.abschnittOeffnen).mockRejectedValue("skript.pdf liegt nicht auf diesem Gerät.");
        const w = await zeige(_jsx(LeseZeile, {}));
        await act(async () => knopf(w, "Weiterlesen").click());
        expect(w.querySelector('[role="alert"]').textContent).toContain("skript.pdf");
        expect(knopf(w, "Gelesen").disabled).toBe(false);
    });
});
describe("the table of a subject", () => {
    it("lists every section with ticks and marks the next one", async () => {
        const w = await zeige(_jsx(LeseplanListe, { plan: plan(), onThema: () => { }, onGeaendert: () => { } }));
        const zeilen = [...w.querySelectorAll('[data-testid="lese-abschnitt"]')];
        expect(zeilen).toHaveLength(3);
        expect(zeilen[1].classList.contains("lese-naechster")).toBe(true);
        expect(zeilen[2].textContent).toContain("optional");
        const haken = [...w.querySelectorAll('input[type="checkbox"]')];
        expect(haken.map((h) => h.checked)).toEqual([true, false, false]);
    });
    it("ticks, takes back, opens and leads to the topic", async () => {
        const geaendert = vi.fn();
        const thema = vi.fn();
        const w = await zeige(_jsx(LeseplanListe, { plan: plan(), onThema: thema, onGeaendert: geaendert }));
        const haken = [...w.querySelectorAll('input[type="checkbox"]')];
        await act(async () => haken[1].click());
        expect(api.abschnittAbhaken).toHaveBeenCalledWith("F1", "2", true);
        await act(async () => haken[0].click());
        expect(api.abschnittAbhaken).toHaveBeenCalledWith("F1", "1", false);
        expect(geaendert).toHaveBeenCalledTimes(2);
        await act(async () => knopf(w, "Abschnitt 2").click());
        expect(api.abschnittOeffnen).toHaveBeenCalledWith("F1", "2");
        await act(async () => knopf(w, "Linsen").click());
        expect(thema).toHaveBeenCalledWith("T1");
    });
    it("names what it could not read", async () => {
        const w = await zeige(_jsx(LeseplanListe, { plan: plan({ kaputt: ["Abschnitt 4: `nr` fehlt"] }), onThema: () => { }, onGeaendert: () => { } }));
        expect(w.textContent).toContain("Abschnitt 4: `nr` fehlt");
    });
});
