// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hoereTutorAnfragen, setzeTutorAnfragenZurueck } from "../tutor/anfrage";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { ueberarbeiteKachel, ueberarbeitungen, vonHierWeiter } from "./ueberarbeiten";

const mocks = vi.hoisted(() => ({ protokolliere: vi.fn(async () => {}) }));
vi.mock("./api", async (orig) => ({ ...(await orig<typeof import("./api")>()), protokolliere: mocks.protokolliere }));

const e = (kachel: string, zustand: string) => ({ art: "wb_ueberarbeitung", brett: "B1", kachel, zustand });

describe("Kachel überarbeiten (KU1)", () => {
  it("reads the last state of each tile from the log", () => {
    const v = [e("K1", "laeuft"), e("K2", "laeuft"), e("K1", "fertig"), { art: "wb_weiter" }, e("K2", "fertig"), e("K2", "weiter")];
    expect([...ueberarbeitungen(v)]).toEqual([["K1", "fertig"]]);
    expect(ueberarbeitungen([e("K1", "laeuft")]).get("K1")).toBe("laeuft");
    expect(ueberarbeitungen([]).size).toBe(0);
  });

  describe("asking and going on", () => {
    let gesendet: { text: string }[];
    beforeEach(() => {
      gesendet = [];
      mocks.protokolliere.mockClear();
      hoereTutorAnfragen((a) => gesendet.push(a));
    });
    afterEach(() => {
      setzeTutorAnfragenZurueck();
      vi.restoreAllMocks();
    });

    it("logs 'laeuft' at once and 'fertig' when his round ends", async () => {
      let arbeitet = false;
      const hoerer = new Set<() => void>();
      vi.spyOn(freiSteuerung, "laeuft").mockImplementation(() => arbeitet);
      vi.spyOn(freiSteuerung, "abonniere").mockImplementation((l) => (hoerer.add(l), () => hoerer.delete(l)));
      expect(ueberarbeiteKachel("B1", "K1", "Zeichne neu")).toBe(true);
      expect(gesendet.map((a) => a.text)).toEqual(["Zeichne neu"]);
      expect(mocks.protokolliere.mock.calls.map((c) => (c as unknown[])[0])).toEqual([e("K1", "laeuft")]);
      // The round starts, then ends.
      arbeitet = true;
      hoerer.forEach((l) => l());
      expect(mocks.protokolliere).toHaveBeenCalledTimes(1);
      arbeitet = false;
      hoerer.forEach((l) => l());
      expect(mocks.protokolliere.mock.calls.map((c) => (c as unknown[])[0])).toEqual([e("K1", "laeuft"), e("K1", "fertig")]);
      expect(hoerer.size).toBe(0);
    });

    it("logs nothing when no tutor listens", () => {
      setzeTutorAnfragenZurueck();
      expect(ueberarbeiteKachel("B1", "K1", "x")).toBe(false);
      expect(vonHierWeiter("B1", "K1")).toBe(false);
      expect(mocks.protokolliere).not.toHaveBeenCalled();
    });

    it("'Von hier weiter' asks him to go on from the tile and takes the mark off", () => {
      expect(vonHierWeiter("B1", "K1")).toBe(true);
      expect(gesendet[0].text).toContain("K1");
      expect(mocks.protokolliere.mock.calls.map((c) => (c as unknown[])[0])).toEqual([e("K1", "weiter")]);
    });
  });
});
