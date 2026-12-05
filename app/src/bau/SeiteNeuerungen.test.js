import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkReleases } from "../update/releaseCheck";
import { hoereFeedbackAnfragen, setzeAnfragenZurueck } from "../feedback/anfrage";
import { SeiteNeuerungen } from "./SeiteNeuerungen";
const kanal = vi.hoisted(() => ({ wert: false }));
// Own entries, so the release editing the real list does not break these tests.
vi.mock("../neu/neuigkeiten", () => ({
    NEUIGKEITEN: {
        "0.4.12": [
            { id: "verbindungen", titel: "Verbindungen", satz: "Mehrere API-Schlüssel.", ziel: "einstellungen/verbindungen" },
            {
                id: "bau-bereich",
                titel: "Bau als eigener Bereich",
                satz: "Unter Bau siehst du, woran gerade gebaut wird.",
                ziel: "bau/stand",
                probier: "Schau unter Bau › Stand nach, welche Agenten gerade laufen.",
            },
        ],
    },
}));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: vi.fn(async () => "0.4.12") }));
vi.mock("../einstellungen/befehle", () => ({ updateKanal: vi.fn(async () => kanal.wert) }));
vi.mock("../update/releaseCheck", () => ({
    checkReleases: vi.fn(async () => ({ current: "0.4.12", releases: [], privateRepo: false, stale: false })),
}));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
describe("SeiteNeuerungen", () => {
    let ziel;
    let root;
    beforeEach(() => {
        kanal.wert = false;
        vi.mocked(checkReleases).mockClear();
        vi.mocked(checkReleases).mockResolvedValue({ current: "0.4.12", releases: [], privateRepo: false, stale: false });
        setzeAnfragenZurueck();
        ziel = document.createElement("div");
        document.body.appendChild(ziel);
        root = createRoot(ziel);
    });
    afterEach(() => {
        act(() => root.unmount());
        ziel.remove();
    });
    const knopf = (text) => [...ziel.querySelectorAll("button")].find((b) => b.textContent === text);
    it("says honestly that a test build has no update channel and never searches", async () => {
        await act(async () => root.render(_jsx(SeiteNeuerungen, {})));
        expect(ziel.textContent).toContain("Testbuild, kein Update-Kanal.");
        expect(knopf("Nach Update suchen")).toBeUndefined();
        expect(checkReleases).not.toHaveBeenCalled();
    });
    it("searches right away on the button, past the 6 h wait", async () => {
        kanal.wert = true;
        await act(async () => root.render(_jsx(SeiteNeuerungen, {})));
        await act(async () => knopf("Nach Update suchen").click());
        expect(checkReleases).toHaveBeenCalledWith(true);
        expect(ziel.textContent).toContain("Du hast die neueste Version, v0.4.12.");
        expect(knopf("Aktualisieren")).toBeUndefined();
    });
    it("offers the update notice's own button as Aktualisieren when there is one", async () => {
        kanal.wert = true;
        vi.mocked(checkReleases).mockResolvedValue({
            current: "0.4.12",
            releases: [
                {
                    version: "0.5.0",
                    date: null,
                    pageUrl: "https://github.com/Oisela/lernplattform-releases/releases/tag/v0.5.0",
                    assets: {
                        windows: "https://github.com/Oisela/lernplattform-releases/releases/download/v0.5.0/setup.exe",
                        linux: "https://github.com/Oisela/lernplattform-releases/releases/download/v0.5.0/a.AppImage",
                    },
                },
            ],
            privateRepo: false,
            stale: false,
        });
        await act(async () => root.render(_jsx(SeiteNeuerungen, {})));
        await act(async () => knopf("Nach Update suchen").click());
        expect(ziel.textContent).toContain("v0.5.0 ist da.");
        expect(knopf("Aktualisieren")).toBeDefined();
    });
    it("shows what to try and opens the feedback with the novelty as reference", async () => {
        const anfragen = [];
        const weg = hoereFeedbackAnfragen((a) => anfragen.push(a));
        await act(async () => root.render(_jsx(SeiteNeuerungen, {})));
        const zeile = ziel.querySelector('[data-id="bau-bereich"]');
        expect(zeile.textContent).toContain("Probier das, teste das, gib Feedback. Schau unter Bau › Stand");
        // An entry without its own sentence still asks to be tried.
        expect(ziel.querySelector('[data-id="verbindungen"]').textContent).toContain("Probier das, teste das, gib Feedback.");
        await act(async () => zeile.querySelector("button").click());
        expect(anfragen).toHaveLength(1);
        expect(anfragen[0].neuerung).toBe("bau-bereich");
        expect(anfragen[0].markierung?.zitat).toBe("Neu in v0.4.12: Bau als eigener Bereich");
        weg();
    });
});
