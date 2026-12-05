import { describe, expect, it } from "vitest";
import { brettMit, PROBE_STUFEN } from "./beispiel";
import { messreihe } from "./probeReihe";

describe("Messreihe der Brett-Probe (TE4)", () => {
  it("draws the stages one after the other and says each time in one line", async () => {
    const gezeichnet: number[] = [];
    const zeit: Record<number, number> = { 50: 12.4, 200: 80.6, 500: 301 };
    const text = await messreihe(PROBE_STUFEN, async (n) => {
      gezeichnet.push(n);
      return zeit[n];
    });
    expect(gezeichnet).toEqual([50, 200, 500]);
    expect(text).toBe("erstes Bild: 50 Elemente 12 ms, 200 Elemente 81 ms, 500 Elemente 301 ms");
  });

  it("makes boards with about the asked number of elements", () => {
    for (const n of PROBE_STUFEN) {
      const e = brettMit(n).elemente.length;
      expect(e).toBeGreaterThanOrEqual(n);
      expect(e).toBeLessThan(n + 6);
    }
  });
});
