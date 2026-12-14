import { describe, expect, it, vi } from "vitest";
import { schlussSignal } from "./schlussSignal";

describe("schlussSignal", () => {
  it("hält das Signal vor, bis Home gemountet ist und verbraucht es genau einmal", () => {
    schlussSignal.ausloesen();
    expect(schlussSignal.verbrauche()).toBe(true);
    expect(schlussSignal.verbrauche()).toBe(false);
  });

  it("benachrichtigt bereits gemountete Abonnenten sofort", () => {
    const fn = vi.fn();
    const weg = schlussSignal.abonniere(fn);
    schlussSignal.ausloesen();
    expect(fn).toHaveBeenCalledTimes(1);
    expect(schlussSignal.verbrauche()).toBe(true);
    weg();
  });
});
