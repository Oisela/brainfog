import { beforeEach, describe, expect, it } from "vitest";
import { tafelReiter } from "./tafelReiter";
const t = (id) => ({ art: "tafel", tafel: id, titel: `Tafel ${id}` });
describe("tafelReiter", () => {
    beforeEach(() => tafelReiter.leere());
    it("follows the newest tafel and marks it new until it is seen", () => {
        expect(tafelReiter.stand()).toEqual({ tafeln: [], pos: null, neu: false });
        tafelReiter.nimm(t("A"));
        tafelReiter.nimm(t("B"));
        expect(tafelReiter.stand()).toEqual({ tafeln: [t("A"), t("B")], pos: null, neu: true });
        tafelReiter.gesehen();
        expect(tafelReiter.stand().neu).toBe(false);
    });
    it("stays on an older tafel he picked until a new one comes", () => {
        tafelReiter.nimm(t("A"));
        tafelReiter.nimm(t("B"));
        tafelReiter.waehle(0);
        expect(tafelReiter.stand().pos).toBe(0);
        tafelReiter.nimm(t("C"));
        expect(tafelReiter.stand().pos).toBeNull();
    });
    it("puts the tafeln of earlier today in front, keeping his pick and the mark", () => {
        tafelReiter.nimm(t("B"));
        tafelReiter.waehle(0);
        tafelReiter.frueher([t("A")]);
        expect(tafelReiter.stand()).toEqual({ tafeln: [t("A"), t("B")], pos: 1, neu: true });
    });
    it("moves a tafel that comes again to the end and counts it, so the frame loads its newest version", () => {
        tafelReiter.nimm(t("A"));
        tafelReiter.nimm(t("B"));
        expect(tafelReiter.fassung("A")).toBe(0);
        tafelReiter.nimm({ ...t("A"), titel: "A, weiter" });
        expect(tafelReiter.stand().tafeln.map((x) => x.titel)).toEqual(["Tafel B", "A, weiter"]);
        expect(tafelReiter.fassung("A")).toBe(1);
        expect(tafelReiter.fassung("B")).toBe(0);
        tafelReiter.leere();
        expect(tafelReiter.fassung("A")).toBe(0);
    });
});
