// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrettStand } from "../../../typen/BrettStand";
import { neueId, type BrettApi } from "./api";
import { BEISPIEL } from "./beispiel";
import { BrettProbe, probeEreignisse } from "./BrettProbe";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KOPF = { id: BEISPIEL.id, titel: "Brewster-Winkel", ordner: "bretter/x" };

/** A shell that answers from memory; `sende` plays the watch. */
function falscheHuelle() {
  let hoerer: ((s: BrettStand) => void) | null = null;
  const api = {
    liste: vi.fn(async () => [KOPF]),
    lesen: vi.fn(async () => BEISPIEL),
    anlegen: vi.fn(async (titel: string) => ({ id: "NEU", titel, ordner: "bretter/neu" })),
    anhaengen: vi.fn(async () => BEISPIEL),
    wache: vi.fn(async () => {}),
    verlauf: vi.fn(async () => []),
    beiVerlauf: vi.fn(async () => () => {}),
    bei: vi.fn(async (bei: (s: BrettStand) => void) => {
      hoerer = bei;
      return () => (hoerer = null);
    }),
  } satisfies BrettApi;
  return { api, sende: (s: BrettStand) => act(async () => hoerer?.(s)), hoert: () => hoerer !== null };
}

describe("neueId", () => {
  it("makes ULIDs that sort by time", () => {
    const a = neueId(1_700_000_000_000);
    expect(a).toMatch(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
    expect(a.slice(0, 10)).toBe("01HF7YAT00");
    expect(neueId(1_700_000_000_001) > a).toBe(true);
    expect(neueId()).not.toBe(neueId());
  });
});

describe("BrettProbe mit echten Brettern", () => {
  let box: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
  });
  const knopf = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(text))!;
  const ids = () => [...document.querySelectorAll<HTMLElement>(".brett-welt > [data-id]")].map((n) => n.dataset.id);

  it("lists the boards, opens one live and closes its watch", async () => {
    const { api, sende, hoert } = falscheHuelle();
    await act(async () => root.render(<BrettProbe api={api} />));
    expect(knopf("Brewster-Winkel öffnen")).toBeTruthy();

    await act(async () => knopf("Brewster-Winkel öffnen").click());
    expect(api.wache).toHaveBeenLastCalledWith(BEISPIEL.id);
    expect(ids()).toEqual(BEISPIEL.elemente.map((e) => e.id));

    // A line appended outside: the watch brings the new state, a state of another board is ignored.
    const neu = { ...BEISPIEL, elemente: [...BEISPIEL.elemente, { art: "text" as const, id: "NEU1", text: "von außen", wer: "tutor" as const, x: 0, y: 50 }] };
    await sende({ ...neu, id: "ANDERES" });
    expect(ids()).not.toContain("NEU1");
    await sende(neu);
    expect(ids()).toContain("NEU1");

    await act(async () => knopf("Schließen").click());
    expect(api.wache).toHaveBeenLastCalledWith(null);
    expect(hoert()).toBe(false);
  });

  it("creates the probe board and appends its lines one by one", async () => {
    vi.useFakeTimers();
    try {
      const { api } = falscheHuelle();
      await act(async () => root.render(<BrettProbe api={api} />));
      await act(async () => knopf("Probe-Brett anlegen").click());
      expect(api.anlegen).toHaveBeenCalledWith("Probe-Brett");
      expect(api.wache).toHaveBeenLastCalledWith("NEU");
      await act(async () => vi.advanceTimersByTimeAsync(10_000));
      expect(api.anhaengen.mock.calls.map((c) => (c as unknown[])[1])).toHaveLength(probeEreignisse().length);
      expect(api.anhaengen).toHaveBeenCalledWith("NEU", expect.objectContaining({ art: "brett_verbinde", wer: "ich" }));
    } finally {
      vi.useRealTimers();
    }
  });

  it("TE4: the series draws 50, 200 and 500 elements and writes its line to the app log", async () => {
    const { api } = falscheHuelle();
    const messung = await import("../layout/messung");
    const senden = vi.spyOn(messung, "schreibeMessung").mockResolvedValue();
    await act(async () => root.render(<BrettProbe api={api} />));
    await act(async () => knopf("Brett-Probe öffnen").click());
    await act(async () => knopf("Messreihe 50/200/500").click());
    await vi.waitFor(() => expect(senden).toHaveBeenCalledTimes(1), { timeout: 5000 });
    const [was, text] = senden.mock.calls[0];
    expect(was).toBe("Brett-Probe");
    expect(text).toMatch(/^erstes Bild: 50 Elemente \d+ ms, 200 Elemente \d+ ms, 500 Elemente \d+ ms$/);
    expect(document.querySelector('[data-testid="brett-reihe"]')?.textContent).toBe(text);
    senden.mockRestore();
  });

  it("shows the core's message when it refuses", async () => {
    const { api } = falscheHuelle();
    api.anhaengen.mockRejectedValueOnce("`brett_lege` abgelehnt: `x` liegt außerhalb.");
    vi.useFakeTimers();
    try {
      await act(async () => root.render(<BrettProbe api={api} />));
      await act(async () => knopf("Probe-Brett anlegen").click());
      await act(async () => vi.advanceTimersByTimeAsync(10_000));
    } finally {
      vi.useRealTimers();
    }
    expect(document.querySelector("[role=alert]")?.textContent).toContain("`brett_lege` abgelehnt");
  });

  it("blocks double-click on Probe-Brett anlegen while in flight and stops on unmount (#2623)", async () => {
    const { api } = falscheHuelle();
    let loese!: (v: { id: string; titel: string; ordner: string }) => void;
    api.anlegen.mockImplementationOnce(() => new Promise((r) => (loese = r)));
    vi.useFakeTimers();
    try {
      await act(async () => root.render(<BrettProbe api={api} />));
      const btn = knopf("Probe-Brett anlegen");
      await act(async () => btn.click());
      expect(btn.disabled).toBe(true);
      await act(async () => btn.click());
      expect(api.anlegen).toHaveBeenCalledTimes(1);
      await act(async () => loese({ id: "NEU", titel: "Probe-Brett", ordner: "" }));
      act(() => root.unmount());
      await act(async () => vi.advanceTimersByTimeAsync(10_000));
      expect(api.anhaengen).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
