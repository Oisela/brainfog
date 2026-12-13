import { describe, expect, it } from "vitest";
import { HAENGT_AB_S, haengtAb, machtGerade, modellKurz, pauseNach } from "./warten";

describe("Statuszeile der Vorbereitung (T6j)", () => {
  it("warnt ab 180 s, bei einem langsamen Modell erst ab der doppelten längsten Pause", () => {
    expect(HAENGT_AB_S).toBe(180);
    expect(haengtAb(0)).toBe(180);
    expect(haengtAb(74_000)).toBe(180);
    expect(haengtAb(100_000)).toBe(200);
  });

  it("merkt sich die längste Pause", () => {
    expect(pauseNach({ letzteAktivitaet: 1_000 }, 31_000)).toBe(30_000);
    expect(pauseNach({ letzteAktivitaet: 1_000, pause: 50_000 }, 11_000)).toBe(50_000);
  });

  it("nennt das Modell statt „Anbieter“ und immer eine Zeit", () => {
    const m = modellKurz("Claude Opus 5.5 · Claude-Abo");
    expect(m).toBe("Claude Opus 5.5");
    expect(modellKurz(null)).toBe("das Modell");
    expect(machtGerade({ was: "Kachel 1 bauen", zeichen: 40, stilleS: 0, modell: m })).toBe(
      "macht gerade: Kachel 1 bauen · Claude Opus 5.5 schreibt (40 Zeichen)",
    );
    expect(machtGerade({ was: "Quellen lesen", zeichen: 0, stilleS: 0, modell: m })).toBe(
      "macht gerade: Quellen lesen · wartet seit 0 s auf Claude Opus 5.5",
    );
  });
});
