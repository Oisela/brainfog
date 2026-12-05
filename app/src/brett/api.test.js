import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { neueId } from "./api";
import { BEISPIEL } from "./beispiel";
import { BrettProbe, probeEreignisse } from "./BrettProbe";
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const KOPF = { id: BEISPIEL.id, titel: "Brewster-Winkel", ordner: "bretter/x" };
/** A shell that answers from memory; `sende` plays the watch. */
function falscheHuelle() {
    let hoerer = null;
    const api = {
        liste: vi.fn(async () => [KOPF]),
        lesen: vi.fn(async () => BEISPIEL),
        anlegen: vi.fn(async (titel) => ({ id: "NEU", titel, ordner: "bretter/neu" })),
        anhaengen: vi.fn(async () => BEISPIEL),
        wache: vi.fn(async () => { }),
        verlauf: vi.fn(async () => []),
        beiVerlauf: vi.fn(async () => () => { }),
        bei: vi.fn(async (bei) => {
            hoerer = bei;
            return () => (hoerer = null);
        }),
    };
    return { api, sende: (s) => act(async () => hoerer?.(s)), hoert: () => hoerer !== null };
}
describe("neueId", () => {
    it("makes ULIDs that sort by time", () => {
        const a = neueId(1_700_000_000_000);
        expect(a).toMatch(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
        expect(a.slice(0, 10)).toBe("01HF7YAT00");
        expect(neueId(1_700_000_000_001) > a).toBe(true);
        expect(neueId()).not.toBe(neueId());
    });
});
describe("BrettProbe mit echten Brettern", () => {
    let box;
    let root;
    beforeEach(() => {
        box = document.createElement("div");
        document.body.appendChild(box);
        root = createRoot(box);
    });
    afterEach(async () => {
        await act(async () => root.unmount());
        box.remove();
    });
    const knopf = (text) => [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(text));
    const ids = () => [...document.querySelectorAll(".brett-welt > [data-id]")].map((n) => n.dataset.id);
    it("lists the boards, opens one live and closes its watch", async () => {
        const { api, sende, hoert } = falscheHuelle();
        await act(async () => root.render(_jsx(BrettProbe, { api: api })));
        expect(knopf("Brewster-Winkel öffnen")).toBeTruthy();
        await act(async () => knopf("Brewster-Winkel öffnen").click());
        expect(api.wache).toHaveBeenLastCalledWith(BEISPIEL.id);
        expect(ids()).toEqual(BEISPIEL.elemente.map((e) => e.id));
        // A line appended outside: the watch brings the new state, a state of another board is ignored.
        const neu = { ...BEISPIEL, elemente: [...BEISPIEL.elemente, { art: "text", id: "NEU1", text: "von außen", wer: "tutor", x: 0, y: 50 }] };
        await sende({ ...neu, id: "ANDERES" });
        expect(ids()).not.toContain("NEU1");
        await sende(neu);
        expect(ids()).toContain("NEU1");
        await act(async () => knopf("Schließen").click());
        expect(api.wache).toHaveBeenLastCalledWith(null);
        expect(hoert()).toBe(false);
    });
    it("creates the probe board and appends its lines one by one", async () => {
        vi.useFakeTimers();
        try {
            const { api } = falscheHuelle();
            await act(async () => root.render(_jsx(BrettProbe, { api: api })));
            await act(async () => knopf("Probe-Brett anlegen").click());
            expect(api.anlegen).toHaveBeenCalledWith("Probe-Brett");
            expect(api.wache).toHaveBeenLastCalledWith("NEU");
            await act(async () => vi.advanceTimersByTimeAsync(10_000));
            expect(api.anhaengen.mock.calls.map((c) => c[1])).toHaveLength(probeEreignisse().length);
            expect(api.anhaengen).toHaveBeenCalledWith("NEU", expect.objectContaining({ art: "brett_verbinde", wer: "ich" }));
        }
        finally {
            vi.useRealTimers();
        }
    });
    it("shows the core's message when it refuses", async () => {
        const { api } = falscheHuelle();
        api.anhaengen.mockRejectedValueOnce("`brett_lege` abgelehnt: `x` liegt außerhalb.");
        vi.useFakeTimers();
        try {
            await act(async () => root.render(_jsx(BrettProbe, { api: api })));
            await act(async () => knopf("Probe-Brett anlegen").click());
            await act(async () => vi.advanceTimersByTimeAsync(10_000));
        }
        finally {
            vi.useRealTimers();
        }
        expect(document.querySelector("[role=alert]")?.textContent).toContain("`brett_lege` abgelehnt");
    });
});
