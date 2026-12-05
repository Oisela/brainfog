import { describe, expect, it } from "vitest";
import faelle from "../../../docs/format/link-ziele.json";
import { linkZiel } from "./link-ziel";
describe("linkZiel", () => {
    it.each(faelle)("reads $inhalt like the core", ({ inhalt, ziel }) => {
        expect(linkZiel(inhalt)).toBe(ziel);
    });
});
