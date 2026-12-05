import { describe, expect, it } from "vitest";
import { updateLage } from "./neuerungen";
const rel = (version) => ({
    version,
    date: null,
    pageUrl: `https://github.com/Oisela/lernplattform-releases/releases/tag/v${version}`,
    assets: { linux: `https://github.com/Oisela/lernplattform-releases/releases/download/v${version}/a.AppImage` },
});
describe("updateLage", () => {
    it("says test build before anything else, even with a newer release", () => {
        const ergebnis = { current: "0.4.12", releases: [rel("0.5.0")], privateRepo: false, stale: false };
        expect(updateLage(false, ergebnis, "linux")).toEqual({ art: "kein-kanal" });
    });
    it("finds an update, says up to date, or says it does not know", () => {
        expect(updateLage(true, null, "linux")).toEqual({ art: "nicht-gesucht" });
        expect(updateLage(true, { current: "0.4.12", releases: [rel("0.5.0")], privateRepo: false, stale: false }, "linux")).toEqual({
            art: "update",
            version: "0.5.0",
        });
        expect(updateLage(true, { current: "0.4.12", releases: [rel("0.4.12")], privateRepo: false, stale: false }, "linux")).toEqual({
            art: "aktuell",
            version: "0.4.12",
        });
        expect(updateLage(true, { current: null, releases: [], privateRepo: false, stale: false }, "linux")).toEqual({ art: "unbekannt" });
        expect(updateLage(true, { current: "0.4.12", releases: [], privateRepo: true, stale: false }, "linux")).toEqual({ art: "privat" });
    });
    it("says unknown when the last check failed, never up to date or private", () => {
        expect(updateLage(true, { current: "0.4.12", releases: [rel("0.4.12")], privateRepo: false, stale: true }, "linux")).toEqual({
            art: "unbekannt",
        });
        expect(updateLage(true, { current: "0.4.12", releases: [rel("0.5.0")], privateRepo: false, stale: true }, "linux")).toEqual({
            art: "unbekannt",
        });
        expect(updateLage(true, { current: null, releases: [], privateRepo: true, stale: true }, "linux")).toEqual({
            art: "unbekannt",
        });
    });
});
