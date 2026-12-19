import { describe, expect, it } from "vitest";
import {
  STANDARD_ECKEN,
  istGueltigesViereck,
  kameraFehlerAusAusnahme,
  naechsteDrehung,
  normiereWert,
  statusAnzeige,
  type Ecken,
} from "./typen";

describe("kamera/typen", () => {
  it("validates convex quads and rejects crossed, concave, or out-of-range corners", () => {
    expect(istGueltigesViereck(STANDARD_ECKEN)).toBe(true);
    const trapez: Ecken = [
      [0.15, 0.1],
      [0.85, 0.12],
      [0.95, 0.9],
      [0.05, 0.88],
    ];
    expect(istGueltigesViereck(trapez)).toBe(true);

    const gekreuzt: Ecken = [
      [0.1, 0.1],
      [0.9, 0.1],
      [0.1, 0.9],
      [0.9, 0.9],
    ];
    expect(istGueltigesViereck(gekreuzt)).toBe(false);

    const konkav: Ecken = [
      [0.1, 0.1],
      [0.9, 0.1],
      [0.2, 0.2],
      [0.1, 0.9],
    ];
    expect(istGueltigesViereck(konkav)).toBe(false);

    const ausserhalb: Ecken = [
      [-0.05, 0.1],
      [0.9, 0.1],
      [0.9, 0.9],
      [0.1, 0.9],
    ];
    expect(istGueltigesViereck(ausserhalb)).toBe(false);
  });

  it("clamps and rounds normalized corner values", () => {
    expect(normiereWert(-0.2)).toBe(0);
    expect(normiereWert(1.5)).toBe(1);
    expect(normiereWert(Number.NaN)).toBe(0);
    expect(normiereWert(0.123456)).toBe(0.1235);
  });

  it("cycles rotations through 0, 90, 180, 270", () => {
    expect(naechsteDrehung(0)).toBe(90);
    expect(naechsteDrehung(90)).toBe(180);
    expect(naechsteDrehung(180)).toBe(270);
    expect(naechsteDrehung(270)).toBe(0);
  });

  it("maps every KameraStatus to a German label and base.css status class", () => {
    expect(statusAnzeige("aus")).toEqual({ text: "Aus", klasse: "status status-offen" });
    expect(statusAnzeige("bereit")).toEqual({ text: "Bereit", klasse: "status status-geloest" });
    expect(statusAnzeige("bewegung")).toEqual({
      text: "Bewegung – warte …",
      klasse: "status status-hilfe",
    });
    expect(statusAnzeige("neu")).toEqual({ text: "Neues erkannt", klasse: "status status-laeuft" });
    expect(statusAnzeige("gesendet")).toEqual({
      text: "Gesendet",
      klasse: "status status-geloest",
    });
    expect(statusAnzeige("gesendet", 8)).toEqual({
      text: "Gesendet vor 8 s",
      klasse: "status status-geloest",
    });
  });

  it("maps WebKitGTK/browser camera exceptions to clear German guidance", () => {
    const denied = kameraFehlerAusAusnahme({ name: "NotAllowedError" });
    expect(denied.meldung).toContain("verweigert");
    expect(denied.hinweis).toContain("Berechtigung");

    const missing = kameraFehlerAusAusnahme({ name: "NotFoundError" });
    expect(missing.meldung).toContain("Keine Kamera");

    const busy = kameraFehlerAusAusnahme({ name: "NotReadableError" });
    expect(busy.meldung).toContain("anderen App");

    const overconstrained = kameraFehlerAusAusnahme("OverconstrainedError");
    expect(overconstrained.meldung).toContain("Auflösung");

    const unsupported = kameraFehlerAusAusnahme("NichtUnterstuetzt");
    expect(unsupported.hinweis).toContain("PipeWire");

    const fallback = kameraFehlerAusAusnahme({ name: "UnknownError" });
    expect(fallback.hinweis).toContain("Erneut prüfen");
  });
});
