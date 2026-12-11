import { describe, expect, it } from "vitest";
import { de, deTex } from "./zahl";

describe("de / deTex", () => {
  it("writes a decimal comma and a real minus sign in plain text", () => {
    expect(de(1.25, 1)).toBe("1,3");
    expect(de(-0.5, 2)).toBe("−0,50");
    expect(de(56, 0)).toBe("56");
  });

  it("braces the comma for KaTeX and keeps the ASCII minus KaTeX expects", () => {
    expect(deTex(0.666, 2)).toBe("0{,}67");
    expect(deTex(-3, 1)).toBe("-3{,}0");
  });

  it("never shows a negative zero", () => {
    expect(de(-0.001, 2)).toBe("0,00");
    expect(deTex(-0.04, 1)).toBe("0{,}0");
  });
});
