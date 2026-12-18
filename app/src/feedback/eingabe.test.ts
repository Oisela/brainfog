import { describe, expect, it } from "vitest";
import type { Taste } from "../layout/tastatur";
import { feedbackTaste, kannSenden } from "./eingabe";

function taste(key: string, mods: Partial<Taste> = {}): Taste {
  return { key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods };
}

describe("feedbackTaste", () => {
  it("sends with Ctrl+Enter and Cmd+Enter", () => {
    expect(feedbackTaste(taste("Enter", { ctrlKey: true }))).toBe("senden");
    expect(feedbackTaste(taste("Enter", { metaKey: true }))).toBe("senden");
  });

  it("keeps plain Enter and Shift+Enter as line breaks", () => {
    expect(feedbackTaste(taste("Enter"))).toBeNull();
    expect(feedbackTaste(taste("Enter", { shiftKey: true }))).toBeNull();
  });

  it("closes with a bare Escape", () => {
    expect(feedbackTaste(taste("Escape"))).toBe("schliessen");
    expect(feedbackTaste(taste("Escape", { ctrlKey: true }))).toBeNull();
  });

  it("ignores typing", () => {
    expect(feedbackTaste(taste("a"))).toBeNull();
    expect(feedbackTaste(taste("m"))).toBeNull();
  });

  it("starts marking with Alt+M, also as Option+M on a Mac, but never on AltGr+M (µ) (#2466)", () => {
    expect(feedbackTaste(taste("m", { altKey: true }))).toBe("markieren");
    expect(feedbackTaste(taste("M", { altKey: true }))).toBe("markieren");
    expect(feedbackTaste(taste("µ", { altKey: true }))).toBe("markieren");
    expect(feedbackTaste(taste("m", { altKey: true, ctrlKey: true }))).toBeNull();
    expect(feedbackTaste(taste("µ", { altKey: true, ctrlKey: true }))).toBeNull();
    expect(feedbackTaste({ ...taste("µ"), getModifierState: (m: string) => m === "AltGraph" })).toBeNull();
  });
});

describe("kannSenden", () => {
  it("needs text and no running send", () => {
    expect(kannSenden("Hallo", false)).toBe(true);
    expect(kannSenden("   \n", false)).toBe(false);
    expect(kannSenden("", false)).toBe(false);
    expect(kannSenden("Hallo", true)).toBe(false);
  });
});
