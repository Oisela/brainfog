import { describe, expect, it } from "vitest";
import { terminStand } from "./Einstellungen";

describe("PP2: Prüfungstermine als Stand", () => {
  const heute = new Date(2026, 11, 5);
  it("names the days to an exam", () => {
    expect(terminStand("2026-12-05", heute)).toBe("heute");
    expect(terminStand("2026-12-06", heute)).toBe("morgen");
    expect(terminStand("2026-12-17", heute)).toBe("in 12 Tagen");
    expect(terminStand("2026-12-04", heute)).toBe("vorbei");
    expect(terminStand("unklar", heute)).toBe("offen");
  });
});
