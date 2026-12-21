import { describe, expect, it } from "vitest";
import { LruCache } from "./cache";

describe("LruCache", () => {
  it("drops the least recently used entry beyond its limit", () => {
    const c = new LruCache<string>(3);
    c.set("a", "1");
    c.set("b", "2");
    c.set("c", "3");
    expect(c.get("a")).toBe("1"); // a is now the most recent
    c.set("d", "4");
    expect(c.size).toBe(3);
    expect(c.get("b")).toBeUndefined();
    expect(c.get("a")).toBe("1");
    expect(c.get("d")).toBe("4");
  });

  it("overwrites an existing key without growing", () => {
    const c = new LruCache<string>(2);
    c.set("a", "1");
    c.set("a", "2");
    expect(c.size).toBe(1);
    expect(c.get("a")).toBe("2");
  });

  it("caches null values and refreshes them on hit", () => {
    const c = new LruCache<string | null>(2);
    c.set("ok", null);
    c.set("err", "parse error");
    expect(c.get("ok")).toBeNull();
    c.set("other", "x");
    expect(c.get("ok")).toBeNull();
    expect(c.get("err")).toBeUndefined();
  });
});
