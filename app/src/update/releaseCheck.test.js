import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/app", () => ({ getVersion: vi.fn(async () => "0.1.0") }));
import { getVersion } from "@tauri-apps/api/app";
import { updateLage } from "../bau/neuerungen";
import { RELEASE_QUELLEN } from "./release";
import { CHECK_INTERVAL_MS, RETRY_INTERVAL_MS, checkReleases, resetReleaseCheck } from "./releaseCheck";
const base = "https://github.com/Oisela/lernplattform-releases/releases";
const release = (version, assets = []) => ({
    tag_name: `v${version}`,
    html_url: `${base}/tag/v${version}`,
    draft: false,
    prerelease: false,
    assets,
});
const ok = (body) => new Response(JSON.stringify(body), { status: 200 });
// Every check asks list and latest of each releases repo.
const N = 2 * RELEASE_QUELLEN.length;
const istLatest = (url) => RELEASE_QUELLEN.some((q) => q.latest === String(url));
// Serves the same answer for every repo; the merge deduplicates by version.
const mockEndpoints = (versions, latest = versions[0] ?? null) => async (url) => {
    if (istLatest(url)) {
        return latest ? ok(release(latest)) : new Response("{}", { status: 404 });
    }
    return ok(versions.map((v) => release(v)));
};
let fetchMock;
beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-01T10:00:00Z"));
    resetReleaseCheck();
    vi.mocked(getVersion).mockResolvedValue("0.1.0");
    fetchMock = vi.fn(mockEndpoints(["0.2.0"]));
    vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});
describe("checkReleases", () => {
    it("asks both releases endpoints with no-store and returns stable releases", async () => {
        const r = await checkReleases();
        expect(fetchMock).toHaveBeenCalledTimes(N);
        expect(fetchMock.mock.calls.map((c) => String(c[0]))).toEqual(RELEASE_QUELLEN.flatMap((q) => [q.liste, q.latest]));
        for (const call of fetchMock.mock.calls) {
            expect(call[1].cache).toBe("no-store");
        }
        expect(r.current).toBe("0.1.0");
        expect(r.releases.map((x) => x.version)).toEqual(["0.2.0"]);
        expect(r.stale).toBe(false);
    });
    it("includes /releases/latest when GitHub omits it from the list, deduplicated and newest first", async () => {
        fetchMock.mockImplementation(mockEndpoints(["0.8.12", "0.8.11"], "0.8.13"));
        const r = await checkReleases();
        expect(r.releases.map((x) => x.version)).toEqual(["0.8.13", "0.8.12", "0.8.11"]);
    });
    it("merges Linux AppImage from /releases/latest when /releases lists the same version without assets", async () => {
        vi.mocked(getVersion).mockResolvedValue("0.8.12");
        const appImage = {
            name: "Brainfog_0.8.13_amd64.AppImage",
            browser_download_url: `${base}/download/v0.8.13/Brainfog_0.8.13_amd64.AppImage`,
        };
        fetchMock.mockImplementation(async (url) => {
            if (istLatest(url))
                return ok(release("0.8.13", [appImage]));
            return ok([release("0.8.13", []), release("0.8.12", [])]);
        });
        const r = await checkReleases();
        expect(r.releases[0].version).toBe("0.8.13");
        expect(r.releases[0].assets.linux).toBe(appImage.browser_download_url);
        expect(updateLage(true, r, "linux")).toEqual({ art: "update", version: "0.8.13" });
    });
    it("merges brainfog and the old repo: the bridge is in both, older ones only in the old repo", async () => {
        const [neu, alt] = RELEASE_QUELLEN;
        fetchMock.mockImplementation(async (url) => {
            const u = String(url);
            if (u === neu.liste)
                return ok([release("0.8.17"), release("0.8.16")]);
            if (u === alt.liste)
                return ok([release("0.8.16"), release("0.8.15")]);
            if (u === neu.latest)
                return ok(release("0.8.17"));
            return ok(release("0.8.16"));
        });
        const r = await checkReleases();
        expect(r.releases.map((x) => x.version)).toEqual(["0.8.17", "0.8.16", "0.8.15"]);
    });
    it("is not private while only brainfog is missing, and private when every repo is", async () => {
        const [neu] = RELEASE_QUELLEN;
        const nurAlt = mockEndpoints(["0.8.15"]);
        fetchMock.mockImplementation(async (url) => String(url) === neu.liste || String(url) === neu.latest ? new Response("{}", { status: 404 }) : nurAlt(url));
        const r = await checkReleases();
        expect(r.privateRepo).toBe(false);
        expect(r.releases.map((x) => x.version)).toEqual(["0.8.15"]);
    });
    it("handles a public repo with no releases (empty list + 404 on latest)", async () => {
        fetchMock.mockImplementation(mockEndpoints([], null));
        const r = await checkReleases();
        expect(r.releases).toEqual([]);
        expect(r.privateRepo).toBe(false);
        expect(r.stale).toBe(false);
    });
    it("shares one request between simultaneous callers", async () => {
        const [a, b, c] = await Promise.all([checkReleases(), checkReleases(), checkReleases()]);
        expect(fetchMock).toHaveBeenCalledTimes(N);
        expect(b).toBe(a);
        expect(c).toBe(a);
    });
    it("does not ask again shortly after, but does after 6 hours", async () => {
        await checkReleases();
        vi.advanceTimersByTime(60_000);
        await checkReleases();
        vi.advanceTimersByTime(CHECK_INTERVAL_MS - 120_000);
        await checkReleases();
        expect(fetchMock).toHaveBeenCalledTimes(N);
        vi.advanceTimersByTime(120_000);
        fetchMock.mockImplementation(mockEndpoints(["0.3.0"]));
        const r = await checkReleases();
        expect(fetchMock).toHaveBeenCalledTimes(2 * N);
        expect(r.releases[0].version).toBe("0.3.0");
    });
    it.each([
        ["offline", () => Promise.reject(new TypeError("Failed to fetch"))],
        ["404", async () => new Response("{}", { status: 404 })],
        ["403", async () => new Response("{}", { status: 403 })],
        ["bad json", async () => new Response("<html>", { status: 200 })],
    ])("stays silent on %s", async (_name, impl) => {
        fetchMock.mockImplementation(impl);
        const r = await checkReleases();
        expect(r.releases).toEqual([]);
    });
    it("marks a 404 as a private repository and asks again only after 6 hours", async () => {
        fetchMock.mockImplementation(async () => new Response("{}", { status: 404 }));
        const r = await checkReleases();
        expect(r.privateRepo).toBe(true);
        expect(r.current).toBeNull();
        vi.advanceTimersByTime(RETRY_INTERVAL_MS + 1000);
        await checkReleases();
        expect(fetchMock).toHaveBeenCalledTimes(N);
        vi.advanceTimersByTime(CHECK_INTERVAL_MS);
        fetchMock.mockImplementation(mockEndpoints(["0.2.0"]));
        const later = await checkReleases();
        expect(fetchMock).toHaveBeenCalledTimes(2 * N);
        expect(later.privateRepo).toBe(false);
    });
    it.each([
        ["offline", () => Promise.reject(new TypeError("Failed to fetch"))],
        ["403", async () => new Response("{}", { status: 403 })],
    ])("does not call %s a private repository", async (_name, impl) => {
        fetchMock.mockImplementation(impl);
        expect((await checkReleases()).privateRepo).toBe(false);
    });
    it("retries a failed check only after the retry pause", async () => {
        fetchMock.mockImplementation(() => Promise.reject(new TypeError("offline")));
        await checkReleases();
        vi.advanceTimersByTime(RETRY_INTERVAL_MS - 1000);
        await checkReleases();
        expect(fetchMock).toHaveBeenCalledTimes(N);
        vi.advanceTimersByTime(2000);
        fetchMock.mockImplementation(mockEndpoints(["0.2.0"]));
        const r = await checkReleases();
        expect(fetchMock).toHaveBeenCalledTimes(2 * N);
        expect(r.releases.map((x) => x.version)).toEqual(["0.2.0"]);
    });
    it.each([403, 404])("keeps the last good result when a later check gets %i", async (status) => {
        await checkReleases();
        vi.advanceTimersByTime(CHECK_INTERVAL_MS + 1000);
        fetchMock.mockImplementation(async () => new Response("{}", { status }));
        const r = await checkReleases();
        expect(fetchMock).toHaveBeenCalledTimes(2 * N);
        expect(r.releases.map((x) => x.version)).toEqual(["0.2.0"]);
        expect(r.current).toBe("0.1.0");
        expect(r.privateRepo).toBe(status === 404);
        expect(r.stale).toBe(status !== 404);
    });
    it("sets stale after a failed check following a good result and clears it on success", async () => {
        const first = await checkReleases();
        expect(first.stale).toBe(false);
        fetchMock.mockImplementation(async () => new Response("{}", { status: 429 }));
        const failed = await checkReleases(true);
        expect(failed.stale).toBe(true);
        expect(failed.current).toBe("0.1.0");
        expect(failed.releases.map((x) => x.version)).toEqual(["0.2.0"]);
        fetchMock.mockImplementation(mockEndpoints(["0.3.0"]));
        const recovered = await checkReleases(true);
        expect(recovered.stale).toBe(false);
        expect(recovered.releases.map((x) => x.version)).toEqual(["0.3.0"]);
    });
    it("reports unknown when a 404 is followed by a manual 429 retry, and private again on a fresh 404", async () => {
        fetchMock.mockImplementation(async () => new Response("{}", { status: 404 }));
        const priv = await checkReleases();
        expect(updateLage(true, priv, "linux")).toEqual({ art: "privat" });
        fetchMock.mockImplementation(async () => new Response("{}", { status: 429 }));
        const rateLimited = await checkReleases(true);
        expect(rateLimited.stale).toBe(true);
        expect(updateLage(true, rateLimited, "linux")).toEqual({ art: "unbekannt" });
        fetchMock.mockImplementation(async () => new Response("{}", { status: 404 }));
        const freshPriv = await checkReleases(true);
        expect(freshPriv.stale).toBe(false);
        expect(updateLage(true, freshPriv, "linux")).toEqual({ art: "privat" });
    });
    it("treats a failing getVersion like a failed check", async () => {
        vi.mocked(getVersion).mockRejectedValue(new Error("no tauri"));
        const r = await checkReleases();
        expect(r.releases).toEqual([]);
        expect(r.stale).toBe(true);
        expect(fetchMock).not.toHaveBeenCalled();
    });
});
