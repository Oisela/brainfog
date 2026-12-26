import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { HAENGT_AB_S, THEORIE_STILLE_AB_S, haengtAb, machtGerade, modellKurz, pauseNach } from "./warten";

describe("Statuszeile der Vorbereitung (T6j)", () => {
  it("warnt ab 180 s, bei einem langsamen Modell erst ab der doppelten längsten Pause", () => {
    expect(HAENGT_AB_S).toBe(180);
    expect(haengtAb(0)).toBe(180);
    expect(haengtAb(74_000)).toBe(180);
    expect(haengtAb(100_000)).toBe(200);
  });

  it("spiegelt das Theorie-Stille-Limit (120 s) aus tutor_uebung.rs", () => {
    expect(THEORIE_STILLE_AB_S).toBe(120);
    const rs = readFileSync(resolve(process.cwd(), "src-tauri/src/tutor_uebung.rs"), "utf8");
    expect(rs).toMatch(/stille:\s*Duration::from_secs\(120\)/);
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

  it("zeigt Schrittnummer, Timeout/Hinweis und nächsten Schritt an (FB2986)", () => {
    expect(
      machtGerade({
        was: "Aufgaben planen",
        zeichen: 0,
        stilleS: 41,
        modell: "Gemini 4 Neon",
        schrittNr: 2,
        schritteGesamt: 3,
        timeoutS: 180,
        fristArt: "hinweis",
        danach: "Theorie vorbereiten",
      }),
    ).toBe("Schritt 2/3: Aufgaben planen · 41 s · Hinweis ab 180 s · wartet auf Gemini 4 Neon · danach: Theorie vorbereiten");
    expect(
      machtGerade({
        was: "Theorie vorbereiten",
        zeichen: 0,
        stilleS: 12,
        modell: "Gemini 4 Neon",
        schrittNr: 3,
        schritteGesamt: 3,
        timeoutS: 120,
        fristArt: "timeout",
        danach: "Startbereit („Los“)",
      }),
    ).toBe("Schritt 3/3: Theorie vorbereiten · 12 s · Timeout bei 120 s · wartet auf Gemini 4 Neon · danach: Startbereit („Los“)");
    expect(
      machtGerade({
        was: "Aufgaben planen",
        zeichen: 85,
        stilleS: 0,
        modell: "Gemini 4 Neon",
        schrittNr: 2,
        schritteGesamt: 3,
        timeoutS: 180,
        fristArt: "hinweis",
        danach: "Theorie vorbereiten",
      }),
    ).toBe("Schritt 2/3: Aufgaben planen · Gemini 4 Neon schreibt (85 Zeichen) · danach: Theorie vorbereiten");
  });
});
