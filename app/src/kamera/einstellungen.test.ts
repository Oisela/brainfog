// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import {
  KAMERA_EINSTELLUNGEN_KEY,
  ladeKameraEinstellungen,
  speichereKameraEinstellungen,
} from "./einstellungen";

describe("kamera/einstellungen", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("returns calm defaults when nothing is stored", () => {
    expect(ladeKameraEinstellungen()).toEqual({
      standardKamera: "",
      standardModus: "manuell",
    });
  });

  it("persists standard camera and mode updates cleanly", () => {
    const neu = speichereKameraEinstellungen({ standardKamera: "cam-usb", standardModus: "auto" });
    expect(neu).toEqual({ standardKamera: "cam-usb", standardModus: "auto" });
    expect(ladeKameraEinstellungen()).toEqual(neu);

    const live = speichereKameraEinstellungen({ standardModus: "live" });
    expect(live).toEqual({ standardKamera: "cam-usb", standardModus: "live" });
    expect(JSON.parse(localStorage.getItem(KAMERA_EINSTELLUNGEN_KEY)!)).toEqual(live);
  });

  it("falls back safely on corrupted or unknown stored values", () => {
    localStorage.setItem(KAMERA_EINSTELLUNGEN_KEY, "{kaputt");
    expect(ladeKameraEinstellungen()).toEqual({
      standardKamera: "",
      standardModus: "manuell",
    });

    localStorage.setItem(
      KAMERA_EINSTELLUNGEN_KEY,
      JSON.stringify({ standardKamera: 123, standardModus: "unbekannt" }),
    );
    expect(ladeKameraEinstellungen()).toEqual({
      standardKamera: "",
      standardModus: "manuell",
    });
  });
});
