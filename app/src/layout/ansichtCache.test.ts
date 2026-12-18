import { beforeEach, describe, expect, it } from "vitest";
import { ansichtCache } from "./ansichtCache";

describe("ansichtCache (#2408)", () => {
  beforeEach(() => {
    ansichtCache.leere();
  });

  it("returns undefined on miss and stores values per key", () => {
    expect(ansichtCache.lies("gehirn:v1")).toBeUndefined();
    const a = { count: 1, items: ["x"] };
    const gespeichert = ansichtCache.speichere("gehirn:v1", a);
    expect(gespeichert).toEqual({ geaendert: true, wert: a });
    expect(ansichtCache.lies("gehirn:v1")).toBe(a);
    expect(ansichtCache.lies("gehirn:v2")).toBeUndefined();
  });

  it("detects structurally unchanged data and keeps the cached reference to skip re-renders", () => {
    const erst = { faecher: [{ id: "F1", titel: "E4" }] };
    ansichtCache.speichere("faecher:v1", erst);

    const gleich = { faecher: [{ id: "F1", titel: "E4" }] };
    const unveraendert = ansichtCache.speichere("faecher:v1", gleich);
    expect(unveraendert.geaendert).toBe(false);
    expect(unveraendert.wert).toBe(erst);

    const neu = { faecher: [{ id: "F1", titel: "E4" }, { id: "F2", titel: "T3" }] };
    const geaendert = ansichtCache.speichere("faecher:v1", neu);
    expect(geaendert.geaendert).toBe(true);
    expect(geaendert.wert).toBe(neu);
    expect(ansichtCache.lies("faecher:v1")).toBe(neu);
  });

  it("clears entries by prefix or completely", () => {
    ansichtCache.speichere("faecher:v1", { a: 1 });
    ansichtCache.speichere("gehirn:v1", { b: 2 });
    ansichtCache.leere("faecher:");
    expect(ansichtCache.lies("faecher:v1")).toBeUndefined();
    expect(ansichtCache.lies("gehirn:v1")).toEqual({ b: 2 });
    ansichtCache.leere();
    expect(ansichtCache.lies("gehirn:v1")).toBeUndefined();
  });
});
