import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Nachrichten } from "./Nachrichten";
import { NachrichtenEinstellung } from "./NachrichtenEinstellung";
const befehle = vi.hoisted(() => ({
    nachrichtenStand: vi.fn(),
    nachrichtenAktualisieren: vi.fn(),
    nachrichtenAnSetzen: vi.fn(),
    nachrichtenAngebotWeg: vi.fn(),
    nachrichtenThemaSetzen: vi.fn(),
    nachrichtenQuelleHinzufuegen: vi.fn(),
    nachrichtenQuelleEntfernen: vi.fn(),
    nachrichtOeffnen: vi.fn(),
}));
vi.mock("./befehle", () => befehle);
const AUS = {
    an: false,
    angebot_weg: false,
    themen: [{ name: "Physik", an: true }],
    quellen: [{ name: "Testfeed", adresse: "https://a.example/feed", thema: "Physik", hakt: false }],
    meldungen: [],
};
const AN = {
    ...AUS,
    an: true,
    angebot_weg: true,
    themen: [
        { name: "Physik", an: true },
        { name: "Weltall", an: false },
    ],
    meldungen: [
        { titel: "Supraleiter bei hohem Druck", link: "https://a.example/1", grund: "passt zu Supraleitung" },
        { titel: "Neues Teleskop", link: "https://a.example/2", grund: "Testfeed" },
    ],
};
let root;
let wurzel;
beforeAll(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
    wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    root = createRoot(wurzel);
    befehle.nachrichtOeffnen.mockResolvedValue(undefined);
});
afterEach(async () => {
    await act(async () => root.unmount());
    wurzel.remove();
    vi.resetAllMocks();
});
async function zeige(stand) {
    befehle.nachrichtenStand.mockResolvedValue(stand);
    befehle.nachrichtenAktualisieren.mockResolvedValue(stand);
    await act(async () => root.render(_jsx(Nachrichten, {})));
}
function knopf(text) {
    const b = [...wurzel.querySelectorAll("button")].find((k) => k.textContent === text);
    if (!b)
        throw new Error(`kein Knopf ${text}: ${wurzel.innerHTML}`);
    return b;
}
async function klick(text) {
    await act(async () => knopf(text).click());
}
function tippe(name, text) {
    const feld = wurzel.querySelector(`[aria-label="${name}"]`);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(feld, text);
    feld.dispatchEvent(new Event("input", { bubbles: true }));
}
describe("Nachrichten", () => {
    it("shows only the offer while off and asks no server", async () => {
        await zeige(AUS);
        expect(wurzel.querySelector("aside")).not.toBeNull();
        expect(wurzel.querySelector("h2")).toBeNull();
        expect(befehle.nachrichtenAktualisieren).not.toHaveBeenCalled();
    });
    it("takes the offer away once", async () => {
        await zeige(AUS);
        befehle.nachrichtenAngebotWeg.mockResolvedValue({ ...AUS, angebot_weg: true });
        await klick("Nein danke");
        expect(wurzel.innerHTML).toBe("");
        expect(befehle.nachrichtenAnSetzen).not.toHaveBeenCalled();
        expect(befehle.nachrichtenAktualisieren).not.toHaveBeenCalled();
    });
    it("shows nothing at all after the offer is gone", async () => {
        await zeige({ ...AUS, angebot_weg: true });
        expect(wurzel.innerHTML).toBe("");
    });
    it("fetches only after the yes", async () => {
        await zeige(AUS);
        befehle.nachrichtenAnSetzen.mockResolvedValue(AN);
        befehle.nachrichtenAktualisieren.mockResolvedValue(AN);
        await klick("Einschalten");
        expect(befehle.nachrichtenAnSetzen).toHaveBeenCalledWith(true);
        expect(befehle.nachrichtenAktualisieren).toHaveBeenCalledTimes(1);
        expect(wurzel.textContent).toContain("Supraleiter bei hohem Druck");
    });
    it("shows title and reason and opens the link on click", async () => {
        await zeige(AN);
        expect(wurzel.querySelector("h2").textContent).toBe("Nachrichten");
        const zeile = knopf("Supraleiter bei hohem Druckpasst zu Supraleitung");
        expect(zeile.querySelector("small").textContent).toBe("passt zu Supraleitung");
        await act(async () => zeile.click());
        expect(befehle.nachrichtOeffnen).toHaveBeenCalledWith("https://a.example/1");
    });
    it("shows the newest state from the fetch", async () => {
        await zeige({ ...AN, meldungen: [] });
        expect(wurzel.textContent).toContain("Noch keine Meldungen");
        befehle.nachrichtenAktualisieren.mockResolvedValue(AN);
        await act(async () => root.unmount());
        root = createRoot(wurzel);
        befehle.nachrichtenStand.mockResolvedValue({ ...AN, meldungen: [] });
        await act(async () => root.render(_jsx(Nachrichten, {})));
        expect(wurzel.textContent).toContain("Neues Teleskop");
    });
    it("keeps the last state when the network fails", async () => {
        befehle.nachrichtenStand.mockResolvedValue(AN);
        befehle.nachrichtenAktualisieren.mockRejectedValue("Keine Antwort.");
        await act(async () => root.render(_jsx(Nachrichten, {})));
        expect(wurzel.textContent).toContain("Neues Teleskop");
        expect(wurzel.textContent).not.toContain("Keine Antwort");
    });
    it("renders text from a feed as text", async () => {
        const boese = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
        await zeige({
            ...AN,
            meldungen: [{ titel: boese, link: "https://a.example/3", grund: `<b>${boese}</b>` }],
        });
        expect(wurzel.querySelector("img, script, b")).toBeNull();
        expect(wurzel.querySelector(".nachrichten-liste span").textContent).toBe(boese);
    });
    it("offers no line with another kind of address", async () => {
        await zeige({
            ...AN,
            meldungen: [
                { titel: "Skript", link: "javascript:alert(1)", grund: "x" },
                { titel: "Klartext", link: "http://a.example/", grund: "x" },
            ],
        });
        expect(wurzel.querySelector(".nachrichten-liste")).toBeNull();
    });
    it("opens the topics as chips and switches one", async () => {
        await zeige(AN);
        expect(wurzel.querySelector(".nachrichten-chip")).toBeNull();
        expect(knopf("Einstellen").getAttribute("aria-expanded")).toBe("false");
        await klick("Einstellen");
        expect(knopf("Einstellen").getAttribute("aria-expanded")).toBe("true");
        expect(knopf("Physik").getAttribute("aria-pressed")).toBe("true");
        expect(knopf("Weltall").getAttribute("aria-pressed")).toBe("false");
        befehle.nachrichtenThemaSetzen.mockResolvedValue({ ...AN, themen: AN.themen.map((t) => ({ ...t, an: false })) });
        befehle.nachrichtenAktualisieren.mockClear();
        await klick("Physik");
        expect(befehle.nachrichtenThemaSetzen).toHaveBeenCalledWith("Physik", false);
        expect(knopf("Physik").getAttribute("aria-pressed")).toBe("false");
        expect(befehle.nachrichtenAktualisieren).not.toHaveBeenCalled();
    });
    it("says so when every topic is off", async () => {
        await zeige({ ...AN, meldungen: [], themen: [{ name: "Physik", an: false }] });
        expect(wurzel.textContent).toContain("Alle Themen sind aus");
    });
    it("draws nothing when the state cannot be read", async () => {
        befehle.nachrichtenStand.mockRejectedValue("kein Vault");
        await act(async () => root.render(_jsx(Nachrichten, {})));
        expect(wurzel.innerHTML).toBe("");
    });
});
describe("NachrichtenEinstellung", () => {
    async function einstellung(stand) {
        befehle.nachrichtenStand.mockResolvedValue(stand);
        await act(async () => root.render(_jsx(NachrichtenEinstellung, {})));
    }
    it("shows what the yes would open and fetches nothing", async () => {
        await einstellung(AUS);
        expect(wurzel.querySelector('[role="switch"]').getAttribute("aria-checked")).toBe("false");
        expect(wurzel.textContent).toContain("https://a.example/feed");
        expect(befehle.nachrichtenAktualisieren).not.toHaveBeenCalled();
    });
    it("switches on and off", async () => {
        await einstellung(AUS);
        befehle.nachrichtenAnSetzen.mockResolvedValue(AN);
        await act(async () => wurzel.querySelector('[role="switch"]').click());
        expect(befehle.nachrichtenAnSetzen).toHaveBeenCalledWith(true);
        expect(wurzel.querySelector('[role="switch"]').getAttribute("aria-checked")).toBe("true");
    });
    it("adds a source and empties the fields", async () => {
        await einstellung(AUS);
        expect(knopf("Hinzufügen").disabled).toBe(true);
        befehle.nachrichtenQuelleHinzufuegen.mockResolvedValue({
            ...AUS,
            quellen: [...AUS.quellen, { name: "Neu", adresse: "https://b.example/f", thema: "KI", hakt: false }],
        });
        await act(async () => {
            tippe("Name der Quelle", "Neu");
            tippe("Adresse des Feeds", "https://b.example/f");
            tippe("Thema", "KI");
        });
        await act(async () => {
            wurzel
                .querySelector('[data-testid="nachrichten-neu"]')
                .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        });
        expect(befehle.nachrichtenQuelleHinzufuegen).toHaveBeenCalledWith("Neu", "https://b.example/f", "KI");
        expect(wurzel.textContent).toContain("https://b.example/f");
        expect(wurzel.querySelector('[aria-label="Name der Quelle"]').value).toBe("");
    });
    it("names a wrong entry and keeps it for correcting", async () => {
        await einstellung(AUS);
        befehle.nachrichtenQuelleHinzufuegen.mockRejectedValue("Das geht nur mit einer vollständigen https-Adresse.");
        await act(async () => {
            tippe("Name der Quelle", "Neu");
            tippe("Adresse des Feeds", "http://b.example/f");
            tippe("Thema", "KI");
        });
        await act(async () => {
            wurzel
                .querySelector('[data-testid="nachrichten-neu"]')
                .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        });
        expect(wurzel.querySelector('[aria-live="polite"]').textContent).toContain("https");
        expect(wurzel.querySelector('[aria-label="Adresse des Feeds"]').value).toBe("http://b.example/f");
    });
    it("removes a source", async () => {
        await einstellung(AUS);
        befehle.nachrichtenQuelleEntfernen.mockResolvedValue({ ...AUS, quellen: [], themen: [] });
        await klick("Entfernen");
        expect(befehle.nachrichtenQuelleEntfernen).toHaveBeenCalledWith("https://a.example/feed");
        expect(wurzel.textContent).not.toContain("a.example");
    });
    it("names a source that brought no feed while on", async () => {
        await einstellung({ ...AN, quellen: [{ ...AN.quellen[0], hakt: true }] });
        expect(wurzel.textContent).toContain("kein Feed");
    });
});
