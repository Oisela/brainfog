import { describe, expect, it } from "vitest";
import { alsTex, parseAusdruck } from "./ausdruck";
const evalOk = (quelle, werte = {}, namen = Object.keys(werte)) => {
    const res = parseAusdruck(quelle, namen.length ? namen : ["x"]);
    if (typeof res === "string")
        throw new Error(`unexpected error for "${quelle}": ${res}`);
    return res(werte);
};
const fehler = (quelle, namen = ["x"]) => {
    const res = parseAusdruck(quelle, namen);
    expect(typeof res, `expected error for "${quelle}"`).toBe("string");
    return res;
};
describe("parseAusdruck", () => {
    it("handles precedence, parentheses, right-associative ^ and unary minus", () => {
        expect(evalOk("1 + 2 * 3")).toBe(7);
        expect(evalOk("(1 + 2) * 3")).toBe(9);
        expect(evalOk("2^3^2")).toBe(512);
        expect(evalOk("-x^2", { x: 3 })).toBe(-9);
        expect(evalOk("(-x)^2", { x: 3 })).toBe(9);
        expect(evalOk("x^-2", { x: 2 })).toBeCloseTo(0.25);
        expect(evalOk("10 - 3 - 2")).toBe(5);
        expect(evalOk("12 / 3 / 2")).toBe(2);
    });
    it("supports implicit multiplication only between a number and a name or (", () => {
        expect(evalOk("2x", { x: 4 })).toBe(8);
        expect(evalOk("-2x", { x: 4 })).toBe(-8);
        expect(evalOk("+2x", { x: 4 })).toBe(8);
        expect(evalOk("exp(-2x)", { x: 1 })).toBeCloseTo(Math.exp(-2));
        expect(evalOk("-3x^2", { x: 2 })).toBe(-12);
        expect(evalOk("-2(x+1)", { x: 4 })).toBe(-10);
        expect(evalOk("2(x+1)", { x: 4 })).toBe(10);
        expect(evalOk("2x^2", { x: 3 })).toBe(18);
        expect(evalOk("1.5(x + 0.5)", { x: 1.5 })).toBe(3);
        expect(evalOk("2sin(0)")).toBe(0);
        fehler("(x+1)(x+2)");
        fehler("x(x+1)");
    });
    it("evaluates every built-in function and constants pi and e", () => {
        expect(evalOk("pi")).toBeCloseTo(Math.PI);
        expect(evalOk("e")).toBeCloseTo(Math.E);
        expect(evalOk("2e")).toBeCloseTo(2 * Math.E);
        expect(evalOk("sin(pi/2)")).toBeCloseTo(1);
        expect(evalOk("cos(0)")).toBeCloseTo(1);
        expect(evalOk("tan(pi/4)")).toBeCloseTo(1);
        expect(evalOk("asin(1)")).toBeCloseTo(Math.PI / 2);
        expect(evalOk("acos(1)")).toBeCloseTo(0);
        expect(evalOk("atan(1)")).toBeCloseTo(Math.PI / 4);
        expect(evalOk("sinh(0)")).toBeCloseTo(0);
        expect(evalOk("cosh(0)")).toBeCloseTo(1);
        expect(evalOk("tanh(0)")).toBeCloseTo(0);
        expect(evalOk("exp(1)")).toBeCloseTo(Math.E);
        expect(evalOk("ln(e)")).toBeCloseTo(1);
        expect(evalOk("log(100)")).toBeCloseTo(2);
        expect(evalOk("sqrt(9)")).toBe(3);
        expect(evalOk("abs(-4.5)")).toBe(4.5);
    });
    it("uses custom variable names and slider names", () => {
        expect(evalOk("Q / r^2", { r: 2, Q: 8 }, ["r", "Q"])).toBe(2);
        // Explicit slider/variable names take precedence over built-in constants like `e`.
        expect(evalOk("2e", { e: 5 }, ["x", "e"])).toBe(10);
    });
    it("reads numbers in exponent notation as the core does (audit 19. 11.)", () => {
        expect(evalOk("1e-3*x", { x: 2 })).toBeCloseTo(0.002);
        expect(evalOk("1e3")).toBe(1000);
        expect(evalOk("2.5E+2")).toBe(250);
        expect(evalOk("6.6e-34x", { x: 1 })).toBeCloseTo(6.6e-34);
        // Without a digit after it `e` stays Euler's number.
        expect(evalOk("2e-x", { x: 1 })).toBeCloseTo(2 * Math.E - 1);
        // A declared name wins, as `is_symbol` does in the core.
        expect(evalOk("2e3", { e3: 5 }, ["x", "e3"])).toBe(10);
        expect(evalOk("2e-1", { e: 5 }, ["x", "e"])).toBe(9);
    });
    it("rejects unknown names, prototype keys, commas and incomplete input", () => {
        expect(fehler("y + 1", ["x"])).toContain("y");
        expect(fehler("constructor", ["x"])).toContain("constructor");
        expect(fehler("__proto__", ["x"])).toContain("__proto__");
        expect(fehler("1,5", ["x"])).toContain("Dezimalpunkt statt Komma");
        // A slider `e` keeps `2e3` from being a number, so it names the unknown `e3` (review PR #625).
        expect(fehler("2e3", ["x", "e"])).toContain("e3");
        fehler("");
        fehler("   ");
        fehler("1 +");
        fehler("(x + 1");
        fehler("x + 1)");
        fehler("sin");
        fehler("sin()");
        fehler("x(1)");
    });
});
describe("alsTex", () => {
    it("reads an expression as a formula for the legend (test Z1)", () => {
        expect(alsTex("-exp(-(x - vg*t)^2/4)")).toBe("-\\exp(-(x-\\mathit{vg}\\cdot t)^{2}/4)");
        expect(alsTex("sqrt(x^-2) + 2pi")).toBe("\\sqrt{x^{-2}}+2\\pi ");
        expect(alsTex("x +")).toBeNull();
        expect(alsTex("x,5")).toBeNull();
        expect(alsTex("1e-3*x")).toBe("0.001\\cdot x");
        // Very small or large numbers as a power of ten, not as `6.6 e − 34` (review PR #625).
        expect(alsTex("6.6e-34*x")).toBe("6.6\\cdot 10^{-34}\\cdot x");
        expect(alsTex("1e21")).toBe("1\\cdot 10^{21}");
        // A declared slider `e3` is a name, as the curve reads it.
        expect(alsTex("2e3", ["x", "e3"])).toBe("2\\mathit{e3}");
    });
});
