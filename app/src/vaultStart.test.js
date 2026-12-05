import { describe, expect, it, vi } from "vitest";
import { starteVault } from "./vaultStart";
const vault = { root: "/v", id: "01X", schema: 1, device: null, devices: [], stats: {} };
function quellen(teil) {
    return {
        info: async () => null,
        open: async () => vault,
        letzterPfad: () => null,
        vergiss: vi.fn(),
        ...teil,
    };
}
describe("starteVault", () => {
    it("prefers the vault the backend already holds", async () => {
        const open = vi.fn();
        const r = await starteVault(quellen({ info: async () => vault, open, letzterPfad: () => "/alt" }));
        expect(r).toEqual({ vault, hinweis: null });
        expect(open).not.toHaveBeenCalled();
    });
    it("reopens the last path", async () => {
        const open = vi.fn(async () => vault);
        const r = await starteVault(quellen({ letzterPfad: () => "/v", open }));
        expect(r).toEqual({ vault, hinweis: null });
        expect(open).toHaveBeenCalledWith("/v");
    });
    it("discards a late failure once the user has picked, without forgetting", async () => {
        let gewaehlt = false;
        let gestartet = false;
        let scheitern;
        const q = quellen({
            letzterPfad: () => "/alt",
            open: () => new Promise((_, reject) => {
                gestartet = true;
                scheitern = reject;
            }),
            ueberholt: () => gewaehlt,
        });
        const laeuft = starteVault(q);
        await vi.waitFor(() => expect(gestartet).toBe(true));
        // The user picks a new folder while the old path is still being opened.
        gewaehlt = true;
        scheitern(new Error("drive missing"));
        expect(await laeuft).toBeNull();
        expect(q.vergiss).not.toHaveBeenCalled();
    });
    it("discards a late success once the user has picked", async () => {
        let gewaehlt = false;
        let gestartet = false;
        let fertig;
        const laeuft = starteVault(quellen({
            letzterPfad: () => "/alt",
            open: () => new Promise((resolve) => {
                gestartet = true;
                fertig = resolve;
            }),
            ueberholt: () => gewaehlt,
        }));
        await vi.waitFor(() => expect(gestartet).toBe(true));
        gewaehlt = true;
        fertig(vault);
        expect(await laeuft).toBeNull();
    });
    it("shows the picker quietly when nothing is remembered", async () => {
        expect(await starteVault(quellen({}))).toEqual({ vault: null, hinweis: null });
    });
    it("forgets a vault that cannot be opened and says so once", async () => {
        const q = quellen({
            letzterPfad: () => "/weg",
            open: async () => {
                throw new Error("not a vault");
            },
        });
        const r = await starteVault(q);
        expect(r?.vault).toBeNull();
        expect(r?.hinweis).toContain("/weg");
        expect(q.vergiss).toHaveBeenCalledOnce();
    });
    it("treats a failing backend query like no vault", async () => {
        const r = await starteVault(quellen({
            info: async () => {
                throw new Error("ipc");
            },
        }));
        expect(r).toEqual({ vault: null, hinweis: null });
    });
});
