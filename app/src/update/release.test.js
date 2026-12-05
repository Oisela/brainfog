import { describe, expect, it } from "vitest";
import { detectPlatform, downloadUrl, findUpdate, isReleaseUrl, parseReleases } from "./release";
const base = "https://github.com/Oisela/lernplattform-releases/releases";
function raw(version, extra = {}) {
    return {
        tag_name: `v${version}`,
        html_url: `${base}/tag/v${version}`,
        published_at: "2026-11-01T10:00:00Z",
        draft: false,
        prerelease: false,
        assets: [
            { name: `Brainfog_${version}_x64-setup.exe`, browser_download_url: `${base}/download/v${version}/setup.exe` },
            { name: `Brainfog_${version}_amd64.AppImage`, browser_download_url: `${base}/download/v${version}/app.AppImage` },
        ],
        ...extra,
    };
}
describe("isReleaseUrl", () => {
    it("accepts release pages and downloads of this project", () => {
        expect(isReleaseUrl(`${base}/tag/v0.2.0`)).toBe(true);
        expect(isReleaseUrl(`${base}/download/v0.2.0/app.AppImage`)).toBe(true);
        expect(isReleaseUrl("https://github.com/Oisela/brainfog/releases/download/v0.8.16/latest.json")).toBe(true);
    });
    it("rejects other hosts, paths, schemes and non-strings", () => {
        for (const bad of [
            "https://example.com/Oisela/lernplattform-releases/releases/x",
            "https://github.com/Oisela/other/releases/x",
            "https://github.com/Oisela/lernplattform/issues/1",
            "https://github.com/Oisela/brainfog/issues/1",
            "https://github.com/Oisela/brainfog-alt/releases/x",
            "https://github.com.evil.com/Oisela/lernplattform-releases/releases/x",
            "http://github.com/Oisela/lernplattform-releases/releases/x",
            "https://user@github.com/Oisela/lernplattform-releases/releases/x",
            "not a url",
            "",
        ]) {
            expect(isReleaseUrl(bad), bad).toBe(false);
        }
        expect(isReleaseUrl(null)).toBe(false);
        expect(isReleaseUrl(5)).toBe(false);
    });
    it("rejects path traversal, also percent-encoded", () => {
        expect(isReleaseUrl(`${base}/../../evil/x`)).toBe(false);
        expect(isReleaseUrl(`${base}/%2e%2e/%2e%2e/evil/x`)).toBe(false);
        expect(isReleaseUrl(`${base}/%2E%2E/x`)).toBe(false);
        expect(isReleaseUrl(`${base}/tag/./v1`)).toBe(false);
    });
});
describe("parseReleases", () => {
    it("returns stable releases newest first, regardless of API order", () => {
        const list = parseReleases([raw("0.2.0"), raw("0.10.0"), raw("0.9.1")]);
        expect(list.map((r) => r.version)).toEqual(["0.10.0", "0.9.1", "0.2.0"]);
    });
    it("carries date, page and assets per platform", () => {
        expect(parseReleases([raw("0.2.0")])).toEqual([
            {
                version: "0.2.0",
                date: "2026-11-01T10:00:00Z",
                pageUrl: `${base}/tag/v0.2.0`,
                assets: { windows: `${base}/download/v0.2.0/setup.exe`, linux: `${base}/download/v0.2.0/app.AppImage` },
            },
        ]);
    });
    it("drops drafts, pre-releases and pre-release tags", () => {
        const list = parseReleases([
            raw("0.4.0", { draft: true }),
            raw("0.3.0", { prerelease: true }),
            raw("0.3.0-rc.1"),
            raw("0.2.0"),
        ]);
        expect(list.map((r) => r.version)).toEqual(["0.2.0"]);
    });
    it("drops malformed entries and foreign links, keeps the rest", () => {
        const list = parseReleases([
            null,
            "x",
            { message: "boom" },
            raw("0.5.0", { tag_name: 5 }),
            raw("0.4.0", { html_url: "https://example.com/x" }),
            raw("0.1.0"),
        ]);
        expect(list.map((r) => r.version)).toEqual(["0.1.0"]);
    });
    it("ignores foreign asset links and tolerates missing assets or date", () => {
        const [r] = parseReleases([
            raw("0.2.0", {
                published_at: undefined,
                assets: [{ name: "x.AppImage", browser_download_url: "https://example.com/x.AppImage" }, null],
            }),
        ]);
        expect(r.assets).toEqual({});
        expect(r.date).toBeNull();
        expect(parseReleases([raw("0.2.0", { assets: undefined })])[0].assets).toEqual({});
    });
    it("gives an empty list for anything that is not a list", () => {
        expect(parseReleases(null)).toEqual([]);
        expect(parseReleases({ message: "Not Found" })).toEqual([]);
        expect(parseReleases([])).toEqual([]);
    });
    it("deduplicates versions and merges per-platform installers across duplicate entries", () => {
        const empty = raw("0.2.0", { assets: [] });
        const onlyWin = raw("0.2.0", {
            assets: [{ name: "Brainfog_0.2.0_x64-setup.exe", browser_download_url: `${base}/download/v0.2.0/setup.exe` }],
        });
        const onlyLinux = raw("0.2.0", {
            assets: [{ name: "Brainfog_0.2.0_amd64.AppImage", browser_download_url: `${base}/download/v0.2.0/app.AppImage` }],
        });
        const merged = parseReleases([onlyWin, onlyLinux]);
        expect(merged).toHaveLength(1);
        expect(merged[0].assets).toEqual({
            windows: `${base}/download/v0.2.0/setup.exe`,
            linux: `${base}/download/v0.2.0/app.AppImage`,
        });
        expect(parseReleases([empty, onlyLinux])[0].assets).toEqual({
            linux: `${base}/download/v0.2.0/app.AppImage`,
        });
        expect(parseReleases([empty, empty])[0].assets).toEqual({});
    });
});
describe("downloadUrl and findUpdate", () => {
    const releases = parseReleases([raw("0.2.0"), raw("0.1.0")]);
    it("picks the installer per platform, else the release page", () => {
        expect(downloadUrl(releases[0], "windows")).toBe(`${base}/download/v0.2.0/setup.exe`);
        expect(downloadUrl(releases[0], "linux")).toBe(`${base}/download/v0.2.0/app.AppImage`);
        expect(downloadUrl(releases[0], "other")).toBe(`${base}/tag/v0.2.0`);
        expect(downloadUrl({ ...releases[0], assets: {} }, "linux")).toBe(`${base}/tag/v0.2.0`);
    });
    it("offers the newest stable release if it is newer than the running app", () => {
        expect(findUpdate(releases, "0.1.0", "windows")).toEqual({
            version: "0.2.0",
            url: `${base}/download/v0.2.0/setup.exe`,
        });
    });
    it("offers an update from a running pre-release to its release", () => {
        expect(findUpdate(releases, "0.2.0-rc.1", "linux")?.version).toBe("0.2.0");
    });
    it("offers nothing if the app is current, ahead, or there are no releases", () => {
        expect(findUpdate(releases, "0.2.0", "linux")).toBeNull();
        expect(findUpdate(releases, "0.3.0", "linux")).toBeNull();
        expect(findUpdate([], "0.1.0", "linux")).toBeNull();
    });
    // Linux is released from the PC alone; Windows follows later or not at all (docs/RELEASES.md).
    it("offers nothing if the newest release has no installer for this platform", () => {
        const nurLinux = [{ ...releases[0], assets: { linux: releases[0].assets.linux } }, releases[1]];
        expect(findUpdate(nurLinux, "0.1.0", "windows")).toBeNull();
        expect(findUpdate(nurLinux, "0.1.0", "linux")?.version).toBe("0.2.0");
        expect(findUpdate(nurLinux, "0.1.0", "other")?.url).toBe(`${base}/tag/v0.2.0`);
    });
});
describe("detectPlatform", () => {
    it("recognises Windows, macOS, Linux, and categorises Android/unknown as other", () => {
        expect(detectPlatform("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("windows");
        expect(detectPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe("macos");
        expect(detectPlatform("Mozilla/5.0 (X11; Linux x86_64)")).toBe("linux");
        expect(detectPlatform("Mozilla/5.0 (Linux; Android 14; Pixel 8)")).toBe("other");
        expect(detectPlatform("")).toBe("other");
    });
});
