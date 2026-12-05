// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chat, meldeSprecher, spricht } from "../brett/chat";
import { neueAufnahme } from "./aufnahme";
import { neueLeiste, saetze, VORLESEN_KEY } from "./leiste";
import { LIVE_REGELN_KEY, merkeRegeln, neuerLive } from "./live";
/** The shell without speakers: `fertig` ends the sentence that is spoken. */
function stimme() {
    const a = {
        hoert: (_m) => { },
        gesprochen: [],
        fertig: () => { },
        fehlt: false,
        start: vi.fn(async (_r, melde) => {
            a.hoert = melde;
        }),
        stopp: vi.fn(async () => { }),
        still: vi.fn(async () => a.fertig()),
        sprich: vi.fn((satz) => {
            if (a.fehlt)
                return Promise.reject("Für die Stimme fehlt eine Verbindung zu ElevenLabs.");
            a.gesprochen.push(satz);
            return new Promise((ja) => (a.fertig = ja));
        }),
        vorladen: vi.fn(async (_satz) => { }),
        pause: vi.fn(async (_an) => { }),
    };
    return a;
}
function mikrofon() {
    return { start: vi.fn(async () => { }), stopp: vi.fn(async () => "Hallo"), abbruch: vi.fn(async () => { }) };
}
/** The free tutor as far as the bar reads it. */
function tutor() {
    let z = {
        stand: { bereit: true, grund: null, budget: null, verlauf: [], laeuft: false },
        frage: null,
        live: null,
        karten: [],
        vorhaben: [],
        blatt: null,
        zeile: null,
    };
    const hoerer = new Set();
    return {
        zustand: () => z,
        abonniere: (f) => {
            hoerer.add(f);
            return () => hoerer.delete(f);
        },
        fragt(frage) {
            z = { ...z, frage, live: null };
            for (const f of hoerer)
                f();
        },
        /** The answer so far, as it streams. */
        schreibt(live) {
            z = { ...z, live };
            for (const f of hoerer)
                f();
        },
        /** Fails: the talk does not grow. */
        scheitert() {
            z = { ...z, frage: null, zeile: "Keine Verbindung." };
            for (const f of hoerer)
                f();
        },
        antwortet(antwort) {
            const verlauf = [...z.stand.verlauf, { frage: z.frage, antwort }];
            z = { ...z, frage: null, live: null, stand: { ...z.stand, verlauf } };
            for (const f of hoerer)
                f();
        },
    };
}
const RUHE = { satz: null, frage: null, angehalten: false, spielt: null, weiter: null, stimme: null };
const BLOCK = { brett: "b", block: "k1", kachel: "t1" };
function baue() {
    const api = stimme();
    const live = neuerLive(api, () => true);
    const aufnahme = neueAufnahme(mikrofon());
    const steuerung = tutor();
    const leiste = neueLeiste({ api, live, aufnahme, steuerung });
    return { api, live, aufnahme, steuerung, leiste };
}
beforeEach(() => {
    localStorage.clear();
    chat.setze(RUHE);
});
afterEach(() => {
    meldeSprecher(null);
    chat.setze(RUHE);
});
describe("reading aloud", () => {
    it("is off at first, and its state stays after a restart", () => {
        const { leiste } = baue();
        expect(leiste.zustand().vorlesen).toBe(false);
        leiste.schalteVorlesen();
        expect(localStorage.getItem(VORLESEN_KEY)).toBe("an");
        expect(baue().leiste.zustand().vorlesen).toBe(true);
        leiste.schalteVorlesen();
        expect(baue().leiste.zustand().vorlesen).toBe(false);
    });
    it("speaks the steps of the whiteboard while on, and only then", async () => {
        const { api, leiste } = baue();
        void spricht("Ohne Stimme.");
        expect(api.sprich).not.toHaveBeenCalled();
        leiste.schalteVorlesen();
        void spricht("Das Feld zeigt nach außen.");
        await Promise.resolve();
        expect(api.gesprochen).toEqual(["Das Feld zeigt nach außen."]);
        expect(chat.zustand().stimme).toBe("spricht");
        leiste.schalteVorlesen();
        expect(api.still).toHaveBeenCalled();
    });
    it("reads an answer without a block, but not one that put a block on the whiteboard", async () => {
        const { api, leiste, steuerung } = baue();
        leiste.schalteVorlesen();
        steuerung.fragt("Was ist ein Fluss?");
        steuerung.antwortet("**Der Fluss** ist, was durch die Fläche geht.\n\n*Werkzeug: `brett_lies`*");
        await Promise.resolve();
        expect(api.gesprochen).toEqual(["Der Fluss ist, was durch die Fläche geht."]);
        api.fertig();
        steuerung.fragt("Zeig es mir.");
        chat.setze({ spielt: BLOCK });
        steuerung.antwortet("Steht auf dem Whiteboard.");
        await Promise.resolve();
        expect(api.gesprochen).toHaveLength(1);
    });
    it("reads the answer to a question in between, though the old block still holds", async () => {
        const { api, live, steuerung } = baue();
        chat.setze({ spielt: BLOCK });
        await live.ein();
        steuerung.fragt("Moment, und bei einer offenen Fläche?");
        chat.setze({ angehalten: true });
        steuerung.antwortet("Dann zählt nicht die ganze Ladung.");
        await Promise.resolve();
        expect(api.gesprochen).toEqual(["Dann zählt nicht die ganze Ladung."]);
        expect(api.still).not.toHaveBeenCalled();
        expect(chat.zustand().stimme).toBe("spricht");
        // The board goes on, then he presses "Anhalten": the reading stops.
        chat.setze({ angehalten: false });
        chat.setze({ angehalten: true });
        expect(api.still).toHaveBeenCalled();
    });
    it("stops an answer read aloud when told to be still (Dateien, 0.8.13)", async () => {
        const { api, leiste, steuerung } = baue();
        leiste.schalteVorlesen();
        steuerung.fragt("Was steht auf Seite 2?");
        steuerung.antwortet("Das Gaußsche Gesetz.");
        await Promise.resolve();
        expect(chat.zustand().stimme).toBe("spricht");
        leiste.schweige();
        expect(api.still).toHaveBeenCalled();
        await Promise.resolve();
        expect(chat.zustand().stimme).toBeNull();
    });
    // VP1 (feedback Dateien): pause holds the sentence on its word; "Weiter" goes on from there.
    it("pauses an answer read aloud and goes on with the same sentence", async () => {
        const { api, leiste, steuerung } = baue();
        leiste.schalteVorlesen();
        steuerung.fragt("Was steht auf Seite 2?");
        steuerung.antwortet("Das Gaußsche Gesetz.");
        await Promise.resolve();
        leiste.pausiere();
        expect(api.pause).toHaveBeenLastCalledWith(true);
        expect(leiste.zustand().pausiert).toBe(true);
        expect(api.still).not.toHaveBeenCalled();
        expect(chat.zustand().stimme).toBe("spricht");
        leiste.pausiere();
        expect(api.pause).toHaveBeenLastCalledWith(false);
        expect(api.sprich).toHaveBeenCalledTimes(1);
        // Paused again and then stopped: nothing stays paused for the next answer.
        leiste.pausiere();
        leiste.schweige();
        await Promise.resolve();
        expect(chat.zustand().stimme).toBeNull();
        expect(leiste.zustand().pausiert).toBe(false);
    });
    it("reads nothing when the question failed, nor while reading aloud is off", async () => {
        const { api, leiste, steuerung } = baue();
        steuerung.fragt("Aus?");
        steuerung.antwortet("Nur Text.");
        leiste.schalteVorlesen();
        steuerung.fragt("Nur Text.");
        steuerung.scheitert();
        await Promise.resolve();
        expect(api.sprich).not.toHaveBeenCalled();
    });
    it("says once in a sentence when the voice is missing", async () => {
        const { api, leiste } = baue();
        api.fehlt = true;
        leiste.schalteVorlesen();
        void spricht("Hallo.");
        await vi.waitFor(() => expect(leiste.zustand().fehler).toBe("Für die Stimme fehlt eine Verbindung zu ElevenLabs."));
    });
    // Test 29. 11.: the keychain failed on every spoken sentence, so the message came back after each one.
    it("closes its failure, and the same cause does not bring it back until the voice worked again", async () => {
        const { api, leiste } = baue();
        const fehlt = "Für die Stimme fehlt eine Verbindung zu ElevenLabs.";
        api.fehlt = true;
        leiste.schalteVorlesen();
        // A failed sentence waits its reading time, so only the voice's answer is awaited here.
        const ruhe = () => new Promise((r) => setTimeout(r));
        void spricht("Eins.");
        await ruhe();
        expect(leiste.zustand().fehler).toBe(fehlt);
        leiste.vergissFehler();
        expect(leiste.zustand().fehler).toBeNull();
        void spricht("Zwei.");
        void spricht("Drei.");
        await ruhe();
        expect(leiste.zustand().fehler).toBeNull();
        // The cause changes: the voice works, then fails anew.
        api.fehlt = false;
        void spricht("Vier.");
        await ruhe();
        api.fertig();
        await ruhe();
        api.fehlt = true;
        void spricht("Fünf.");
        await ruhe();
        expect(leiste.zustand().fehler).toBe(fehlt);
    });
});
describe("live mode in the bar", () => {
    it("reads aloud while on, even when reading aloud is off, and gives the voice back after", async () => {
        const { api, live, leiste } = baue();
        await leiste.schalteLive();
        expect(live.zustand().an).toBe(true);
        void spricht("Im Live-Modus.");
        await Promise.resolve();
        expect(api.gesprochen).toEqual(["Im Live-Modus."]);
        api.fertig();
        await leiste.schalteLive();
        expect(live.zustand().an).toBe(false);
        void spricht("Danach stumm.");
        await Promise.resolve();
        expect(api.gesprochen).toHaveLength(1);
    });
    it("goes off when dictation starts, and does not start while dictating", async () => {
        const { live, leiste, aufnahme } = baue();
        await leiste.schalteLive();
        await aufnahme.starte("diktat", () => { });
        expect(live.zustand().an).toBe(false);
        expect(chat.zustand().stimme).toBe("nimmt_auf");
        await leiste.schalteLive();
        expect(live.zustand().an).toBe(false);
        await aufnahme.beende();
        expect(chat.zustand().stimme).toBe(null);
    });
    it("passes remembered live rules to start when switching live mode on", async () => {
        const { api, leiste } = baue();
        merkeRegeln({ geduld: "geduldig", woerter: ["denn"], aus_nach_s: 120 });
        await leiste.schalteLive();
        expect(api.start.mock.calls[0][0]).toEqual({ geduld: "geduldig", woerter: ["denn"], aus_nach_s: 120 });
        localStorage.removeItem(LIVE_REGELN_KEY);
    });
});
describe("the tutor column of a lesson", () => {
    it("reads the answers of the talk that has the bar, and the free tutor's again after", async () => {
        const { api, leiste, steuerung } = baue();
        const spalte = tutor();
        leiste.schalteVorlesen();
        const zurueck = leiste.nimm(spalte);
        steuerung.fragt("Frei?");
        steuerung.antwortet("Nicht vorlesen.");
        spalte.fragt("In der Lektion?");
        spalte.antwortet("Aus der Spalte.");
        await Promise.resolve();
        expect(api.gesprochen).toEqual(["Aus der Spalte."]);
        api.fertig();
        zurueck();
        spalte.fragt("Noch da?");
        spalte.antwortet("Weg.");
        steuerung.fragt("Wieder frei?");
        steuerung.antwortet("Wieder vorlesen.");
        await Promise.resolve();
        expect(api.gesprochen).toEqual(["Aus der Spalte.", "Wieder vorlesen."]);
    });
    it("turns live mode off once no live button is left to turn it off", async () => {
        const { live, leiste } = baue();
        const leisteWeg = leiste.zeige();
        await leiste.schalteLive();
        // The column takes over: its button comes as the bar's goes.
        const spalteWeg = leiste.zeige();
        leisteWeg();
        await new Promise((r) => setTimeout(r));
        expect(live.zustand().an).toBe(true);
        spalteWeg();
        await vi.waitFor(() => expect(live.zustand().an).toBe(false));
    });
});
describe("an answer sentence by sentence (LF1)", () => {
    it("hands the first sentence to the voice before the answer is done, and each sentence once", async () => {
        const { api, leiste, steuerung } = baue();
        leiste.schalteVorlesen();
        steuerung.fragt("Was ist ein Fluss?");
        steuerung.schreibt("**Der Fluss** ist, was durch");
        await Promise.resolve();
        expect(api.gesprochen).toEqual([]);
        steuerung.schreibt("**Der Fluss** ist, was durch die Fläche geht. Zum Beispiel");
        await Promise.resolve();
        expect(api.gesprochen).toEqual(["Der Fluss ist, was durch die Fläche geht."]);
        steuerung.schreibt("**Der Fluss** ist, was durch die Fläche geht. Zum Beispiel z. B. Licht.\n\n*Werkzeug: `brett_li");
        steuerung.antwortet("**Der Fluss** ist, was durch die Fläche geht. Zum Beispiel z. B. Licht.\n\n*Werkzeug: `brett_lies`*\n\nMehr nicht");
        await Promise.resolve();
        expect(api.gesprochen).toHaveLength(1);
        api.fertig();
        await vi.waitFor(() => expect(api.gesprochen).toHaveLength(2));
        api.fertig();
        await vi.waitFor(() => expect(api.gesprochen).toHaveLength(3));
        expect(api.gesprochen.slice(1)).toEqual(["Zum Beispiel z. B. Licht.", "Mehr nicht"]);
    });
    it("drops what is left once a block of the whiteboard takes over", async () => {
        const { api, leiste, steuerung } = baue();
        leiste.schalteVorlesen();
        steuerung.fragt("Zeig es mir.");
        steuerung.schreibt("Ich zeichne es dir auf. Erst die Fläche. Dann");
        await Promise.resolve();
        expect(api.gesprochen).toEqual(["Ich zeichne es dir auf."]);
        chat.setze({ spielt: BLOCK });
        steuerung.antwortet("Ich zeichne es dir auf. Erst die Fläche. Dann der Fluss.");
        api.fertig();
        await new Promise((r) => setTimeout(r));
        expect(api.gesprochen).toEqual(["Ich zeichne es dir auf."]);
    });
    it("splits at sentence ends, not after short words like abbreviations", () => {
        // "Ja." at the very end may still go on; "so." is short, so it waits for more.
        expect(saetze("Das ist z. B. Licht. Und 3. Ordnung? Ja.")).toEqual({
            fertig: ["Das ist z. B. Licht.", "Und 3. Ordnung?"],
            rest: "Ja.",
        });
        expect(saetze("Es ist so. Danach kommt mehr.")).toEqual({ fertig: [], rest: "Es ist so. Danach kommt mehr." });
        expect(saetze("Erste Zeile ohne Punkt\nZweiter Satz noch offen")).toEqual({
            fertig: ["Erste Zeile ohne Punkt"],
            rest: "Zweiter Satz noch offen",
        });
    });
    it("resets the spoken sentence counter when a follow-up question cuts off a running round", async () => {
        const { api, leiste, steuerung } = baue();
        leiste.schalteVorlesen();
        steuerung.fragt("Erste Frage");
        steuerung.schreibt("Das ist der erste Satz. Das ist der zweite Satz. Mehr");
        await Promise.resolve();
        expect(api.gesprochen).toEqual(["Das ist der erste Satz."]);
        // Follow-up arrives while the first round is still active (`frage` changes, `live` resets).
        steuerung.fragt("Zweite Frage");
        steuerung.schreibt("");
        steuerung.schreibt("Neue Antwort sofort. Und noch ein Satz.");
        await vi.waitFor(() => expect(api.gesprochen).toContain("Neue Antwort sofort."));
    });
    it("aborts remaining queued sentences when the learner starts talking without a board playing", async () => {
        const { api, live, steuerung } = baue();
        await live.ein();
        steuerung.fragt("Erklär mal.");
        steuerung.schreibt("Erster Satz läuft schon. Zweiter Satz wartet noch. Dritter");
        await Promise.resolve();
        expect(api.gesprochen).toEqual(["Erster Satz läuft schon."]);
        // Learner interrupts: Rust stops sentence 1 (resolving its promise) and reports `beginnt`.
        api.hoert({ art: "beginnt" });
        api.fertig();
        await new Promise((r) => setTimeout(r));
        expect(api.gesprochen).toEqual(["Erster Satz läuft schon."]);
    });
    it("prefetches the next queued sentence while the current sentence is playing", async () => {
        const { api, leiste, steuerung } = baue();
        leiste.schalteVorlesen();
        steuerung.fragt("Erklär den Fluss.");
        steuerung.schreibt("Der erste Satz wird jetzt gesprochen. Der zweite Satz soll schon vorgeladen sein. Weiter");
        await Promise.resolve();
        expect(api.gesprochen).toEqual(["Der erste Satz wird jetzt gesprochen."]);
        expect(api.vorladen).toHaveBeenCalledWith("Der zweite Satz soll schon vorgeladen sein.");
    });
    it("prefetches only the sentence right behind the playing one, each at most once", async () => {
        const { api, leiste, steuerung } = baue();
        leiste.schalteVorlesen();
        steuerung.fragt("Erklär den Fluss.");
        steuerung.schreibt("Der erste Satz wird jetzt gesprochen. Der zweite Satz ist als Nächster dran. Der dritte Satz kommt viel später. Der vierte Satz kommt ganz zuletzt. Weiter");
        await Promise.resolve();
        expect(api.vorladen).toHaveBeenCalledTimes(1);
        expect(api.vorladen).toHaveBeenCalledWith("Der zweite Satz ist als Nächster dran.");
    });
});
