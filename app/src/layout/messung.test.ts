import { beforeEach, describe, expect, it, vi } from "vitest";
import { meldeAnsicht, vergissMessung } from "./messung";

/** A clock the test moves and a frame that fires at once, so the times are exact. */
function uhr() {
  let t = 0;
  return { jetzt: () => t, vor: (ms: number) => (t += ms), takt: (f: () => void) => f() };
}

describe("Messung der Ansichten (TE4)", () => {
  beforeEach(() => vergissMessung());

  it("logs the time from the start to the first view, then each change until it is drawn", async () => {
    const u = uhr();
    const senden = vi.fn(async () => {});
    u.vor(1234);
    meldeAnsicht("heute", { ...u, senden });
    await Promise.resolve();
    expect(senden).toHaveBeenLastCalledWith("Start", "erste Ansicht „heute“ nach 1234 ms");

    // The frame takes 87 ms: the clock moves while it is drawn.
    meldeAnsicht("faecher", { jetzt: u.jetzt, senden, takt: (f) => (u.vor(87), f()) });
    await Promise.resolve();
    expect(senden).toHaveBeenLastCalledWith("Ansicht", "heute → faecher: 87 ms bis gezeichnet");
    expect(senden).toHaveBeenCalledTimes(2);
  });

  it("keeps a line the app could not write (no vault yet) and sends it with the next", async () => {
    const u = uhr();
    const senden = vi.fn(async (_w: string, _t: string) => {});
    senden.mockRejectedValueOnce("Kein Vault geöffnet.");
    u.vor(900);
    meldeAnsicht("heute", { ...u, senden });
    await vi.waitFor(() => expect(senden).toHaveBeenCalledTimes(1));
    meldeAnsicht("notizen", { ...u, senden });
    await vi.waitFor(() => expect(senden).toHaveBeenCalledTimes(3));
    expect(senden.mock.calls.map((c) => c[0])).toEqual(["Start", "Start", "Ansicht"]);
  });

  it("never throws into the page when writing fails", async () => {
    const u = uhr();
    const senden = vi.fn(async () => {
      throw new Error("weg");
    });
    expect(() => meldeAnsicht("heute", { ...u, senden })).not.toThrow();
    await Promise.resolve();
  });
});
