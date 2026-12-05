import { describe, expect, it } from "vitest";
import { compareVersions, isNewer, parseVersion } from "./version";
describe("parseVersion", () => {
    it("accepts plain and v-prefixed versions", () => {
        expect(parseVersion("1.2.3")).toEqual({ major: 1, minor: 2, patch: 3, pre: [] });
        expect(parseVersion("v0.10.4")).toEqual({ major: 0, minor: 10, patch: 4, pre: [] });
        expect(parseVersion("V2.0.0")).not.toBeNull();
    });
    it("reads pre-release identifiers and ignores build metadata", () => {
        expect(parseVersion("0.2.0-rc.1")?.pre).toEqual(["rc", "1"]);
        expect(parseVersion("1.0.0+build.5")).toEqual({ major: 1, minor: 0, patch: 0, pre: [] });
        expect(parseVersion("1.0.0-beta+x")?.pre).toEqual(["beta"]);
    });
    it("rejects anything that is not semver", () => {
        for (const bad of ["", "v", "1", "1.2", "1.2.3.4", "a.b.c", "01.2.3", "1.2.3-", "1.2.3-a..b", "latest"]) {
            expect(parseVersion(bad), bad).toBeNull();
        }
    });
    it("tolerates surrounding whitespace", () => {
        expect(parseVersion(" v1.0.0\n")).not.toBeNull();
    });
});
describe("compareVersions", () => {
    it("orders by major, minor, patch numerically", () => {
        expect(compareVersions("1.0.0", "1.0.1")).toBeLessThan(0);
        expect(compareVersions("1.10.0", "1.9.0")).toBeGreaterThan(0);
        expect(compareVersions("2.0.0", "1.99.99")).toBeGreaterThan(0);
        expect(compareVersions("v1.2.3", "1.2.3")).toBe(0);
    });
    it("ranks a pre-release below its release", () => {
        expect(compareVersions("0.2.0-rc.1", "0.2.0")).toBeLessThan(0);
        expect(compareVersions("0.2.0", "0.2.0-rc.1")).toBeGreaterThan(0);
    });
    it("follows the semver pre-release precedence rules", () => {
        const ordered = ["1.0.0-alpha", "1.0.0-alpha.1", "1.0.0-alpha.beta", "1.0.0-beta", "1.0.0-beta.2", "1.0.0-beta.11", "1.0.0-rc.1", "1.0.0"];
        for (let i = 0; i + 1 < ordered.length; i++) {
            expect(compareVersions(ordered[i], ordered[i + 1]), `${ordered[i]} < ${ordered[i + 1]}`).toBeLessThan(0);
            expect(compareVersions(ordered[i + 1], ordered[i])).toBeGreaterThan(0);
        }
    });
    it("returns null when a side cannot be parsed", () => {
        expect(compareVersions("nightly", "1.0.0")).toBeNull();
        expect(compareVersions("1.0.0", "")).toBeNull();
    });
});
describe("isNewer", () => {
    it("is true only for a strictly newer candidate", () => {
        expect(isNewer("v0.2.0", "0.1.0")).toBe(true);
        expect(isNewer("0.1.0", "0.1.0")).toBe(false);
        expect(isNewer("0.1.0", "0.2.0")).toBe(false);
    });
    it("treats the release as newer than a running pre-release of it", () => {
        expect(isNewer("0.2.0", "0.2.0-rc.1")).toBe(true);
        expect(isNewer("0.2.0-rc.2", "0.2.0-rc.1")).toBe(true);
    });
    it("is false for unparsable input, so nothing is shown", () => {
        expect(isNewer("garbage", "0.1.0")).toBe(false);
        expect(isNewer("0.2.0", "garbage")).toBe(false);
    });
});
