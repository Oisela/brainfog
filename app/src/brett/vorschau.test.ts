import { beforeEach, describe, expect, it, vi } from "vitest";
import { stueckOderVorschau, vorschau, type Vorschau } from "./vorschau";

describe("stueckOderVorschau", () => {
  beforeEach(() => {
    vorschau.setze(null);
  });

  it("ignores empty text chunks (heartbeat / metadata without text)", () => {
    const stueck = vi.fn();
    stueckOderVorschau({ text: "" }, stueck);
    expect(stueck).not.toHaveBeenCalled();
    expect(vorschau.zustand()).toBeNull();
  });

  it("forwards non-empty text chunks", () => {
    const stueck = vi.fn();
    stueckOderVorschau({ text: "Hallo" }, stueck);
    expect(stueck).toHaveBeenCalledExactlyOnceWith("Hallo");
  });

  it("sets vorschau without calling stueck", () => {
    const stueck = vi.fn();
    const v = { stand: { schritte: [] }, block: { schritte: [] } } as unknown as Vorschau;
    stueckOderVorschau({ text: "", vorschau: v }, stueck);
    expect(stueck).not.toHaveBeenCalled();
    expect(vorschau.zustand()).toBe(v);
  });
});
