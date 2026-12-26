// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";

const STIL_KEY = "lern.formel.stil";
const DETAIL_KEY = "lern.formel.detail";

describe("formelWahl", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.resetModules();
  });

  it("defaults to auto and voll when localStorage is empty or has invalid values", async () => {
    const { formelWahl } = await import("./wahl");
    expect(formelWahl.stil()).toBe("auto");
    expect(formelWahl.detail()).toBe("voll");

    localStorage.setItem(STIL_KEY, "ungueltig");
    localStorage.setItem(DETAIL_KEY, "ungueltig");
    vi.resetModules();
    const { formelWahl: wahl2 } = await import("./wahl");
    expect(wahl2.stil()).toBe("auto");
    expect(wahl2.detail()).toBe("voll");
  });

  it("restores valid persisted values from localStorage on module load", async () => {
    localStorage.setItem(STIL_KEY, "cursor");
    localStorage.setItem(DETAIL_KEY, "kurz");
    const { formelWahl } = await import("./wahl");
    expect(formelWahl.stil()).toBe("cursor");
    expect(formelWahl.detail()).toBe("kurz");
  });

  it("updates stil and detail, persists them, and notifies active subscribers", async () => {
    const { formelWahl } = await import("./wahl");
    const a = vi.fn();
    const b = vi.fn();
    const offA = formelWahl.abonniere(a);
    const offB = formelWahl.abonniere(b);

    formelWahl.setzeStil("blend");
    expect(formelWahl.stil()).toBe("blend");
    expect(localStorage.getItem(STIL_KEY)).toBe("blend");
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);

    offA();
    offA(); // Unsubscribing twice is safe.

    formelWahl.setzeDetail("kurz");
    expect(formelWahl.detail()).toBe("kurz");
    expect(localStorage.getItem(DETAIL_KEY)).toBe("kurz");
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(2);

    offB();
    formelWahl.setzeStil("auto");
    expect(formelWahl.stil()).toBe("auto");
    expect(b).toHaveBeenCalledTimes(2);
  });
});
