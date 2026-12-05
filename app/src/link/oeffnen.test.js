import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { Markdown } from "../markdown/Markdown";
import { linkOeffnen } from "./oeffnen";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => undefined) }));
const quellen = (ordner) => readdirSync(ordner).flatMap((n) => {
    const p = join(ordner, n);
    if (statSync(p).isDirectory())
        return quellen(p);
    return /\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : [];
});
describe("linkOeffnen", () => {
    it("opens through the shell's command and rejects with a readable message", async () => {
        await linkOeffnen("https://example.org/a");
        expect(invoke).toHaveBeenCalledWith("buehne_link_oeffnen", { url: "https://example.org/a" });
        vi.mocked(invoke).mockRejectedValueOnce("`url` muss ein Weblink sein");
        await expect(linkOeffnen("file:///x")).rejects.toThrow("Link ließ sich nicht öffnen: `url` muss ein Weblink sein");
    });
    // The opener's JS API only opens URLs listed in the capability and failed quietly for every
    // other one (Karte 1343). With one path for all links no list can fall behind again.
    it("is the only way the app opens a link: no opener JS API, no opener URL list", () => {
        const nutzer = quellen("src").filter((p) => readFileSync(p, "utf-8").includes("@tauri-apps/plugin-opener"));
        expect(nutzer).toEqual([]);
        const rechte = readFileSync("src-tauri/capabilities/default.json", "utf-8");
        expect(rechte).not.toContain("opener:");
    });
    it("opens a web link in Markdown without onExtern and shows when that fails", async () => {
        const ziel = document.createElement("div");
        document.body.appendChild(ziel);
        const root = createRoot(ziel);
        await act(async () => root.render(_jsx(Markdown, { text: "Siehe [Wiki](https://de.wikipedia.org/wiki/Optik)." })));
        const link = ziel.querySelector("a.extern");
        vi.mocked(invoke).mockClear();
        await act(async () => link.click());
        expect(invoke).toHaveBeenCalledWith("buehne_link_oeffnen", { url: "https://de.wikipedia.org/wiki/Optik" });
        vi.mocked(invoke).mockRejectedValueOnce("kein Browser");
        await act(async () => link.click());
        expect(ziel.querySelector("[role=alert]")?.textContent).toBe("Link ließ sich nicht öffnen: kein Browser");
        act(() => root.unmount());
        ziel.remove();
    });
});
