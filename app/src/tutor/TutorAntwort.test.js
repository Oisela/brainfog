import { describe, expect, it } from "vitest";
import { trenneWerkzeuge } from "./TutorAntwort";
describe("trenneWerkzeuge", () => {
    it("takes the tool lines of the subscription out of the text", () => {
        // As abo_motor.rs writes it (its test `stream_zeigt_werkzeuge`).
        const t = trenneWerkzeuge("Ich schaue.\n\n*Werkzeug: `lies`*\n\n*Werkzeug schreibt: `blatt_stand`*\n\nErledigt.");
        expect(t).toEqual({ text: "Ich schaue.\n\nErledigt.", werkzeuge: ["lies", "blatt_stand (schreibt)"] });
    });
    it("leaves an answer without tools as it is", () => {
        expect(trenneWerkzeuge("Das *Werkzeug: `x`* steht im Satz.")).toEqual({ text: "Das *Werkzeug: `x`* steht im Satz.", werkzeuge: [] });
    });
});
