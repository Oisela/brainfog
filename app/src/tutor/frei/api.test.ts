import { beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock, FakeChannel } = vi.hoisted(() => {
  class FakeChannel<T> {
    onmessage: ((msg: T) => void) | null = null;
  }
  return { invokeMock: vi.fn(), FakeChannel };
});

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  Channel: FakeChannel,
}));

import { vorschau, type Vorschau } from "../../brett/vorschau";
import { tauriFreiApi, type FreiErgebnis } from "./api";

const ERGEBNIS: FreiErgebnis = {
  text: "Fertig.",
  abgelehnt: false,
  kosten_usd: 0,
  warnungen: [],
  karten: [],
  vorhaben: [],
};

type FakeKanal = { onmessage: ((msg: Record<string, unknown>) => void) | null };

describe("tauriFreiApi.frage stream channel (VX-07)", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    vorschau.setze(null);
  });

  it("dispatches aktion, modell, lebt, gelesen, verbrauch without firing empty stueck('')", async () => {
    let empfaenger: FakeKanal | null = null;
    invokeMock.mockImplementationOnce(async (_cmd: string, args: { kanal: FakeKanal }) => {
      empfaenger = args.kanal;
      return ERGEBNIS;
    });

    const stueck = vi.fn();
    const aktion = vi.fn();
    const modell = vi.fn();
    const lebt = vi.fn();
    const gelesen = vi.fn();
    const verbrauch = vi.fn();

    await tauriFreiApi.frage(
      "Erkläre Gauß",
      { ansicht: "tutor", fach: null, blatt: null },
      stueck,
      undefined,
      { aktion, modell, lebt, gelesen, verbrauch },
    );

    expect(empfaenger).not.toBeNull();
    empfaenger!.onmessage?.({ text: "", lebt: true });
    empfaenger!.onmessage?.({ text: "", aktion: "Liest Quelle …" });
    empfaenger!.onmessage?.({ text: "", modell: "Claude Sonnet" });
    empfaenger!.onmessage?.({ text: "", gelesen: "Skript S. 12" });
    empfaenger!.onmessage?.({ text: "", verbrauch: { tokens_ein: 100, tokens_aus: 40 } });
    empfaenger!.onmessage?.({ text: "" });

    expect(stueck).not.toHaveBeenCalled();
    expect(lebt).toHaveBeenCalledTimes(1);
    expect(aktion).toHaveBeenCalledExactlyOnceWith("Liest Quelle …");
    expect(modell).toHaveBeenCalledExactlyOnceWith("Claude Sonnet");
    expect(gelesen).toHaveBeenCalledExactlyOnceWith("Skript S. 12");
    expect(verbrauch).toHaveBeenCalledExactlyOnceWith({ tokens_ein: 100, tokens_aus: 40 });

    const v = { stand: { schritte: [] }, block: { schritte: [] } } as unknown as Vorschau;
    empfaenger!.onmessage?.({ text: "", vorschau: v });
    expect(vorschau.zustand()).toBe(v);
    expect(stueck).not.toHaveBeenCalled();

    empfaenger!.onmessage?.({ text: "Fluss " });
    empfaenger!.onmessage?.({ text: "durch A." });
    expect(stueck).toHaveBeenNthCalledWith(1, "Fluss ");
    expect(stueck).toHaveBeenNthCalledWith(2, "durch A.");
  });

  it("silently absorbs metadata chunks when no meldungen callbacks are passed", async () => {
    let empfaenger: FakeKanal | null = null;
    invokeMock.mockImplementationOnce(async (_cmd: string, args: { kanal: FakeKanal }) => {
      empfaenger = args.kanal;
      return ERGEBNIS;
    });

    const stueck = vi.fn();
    await tauriFreiApi.frage("Hallo", { ansicht: "tutor", fach: null, blatt: null }, stueck);

    empfaenger!.onmessage?.({ text: "", lebt: true });
    empfaenger!.onmessage?.({ text: "", aktion: "Werkzeug" });
    empfaenger!.onmessage?.({ text: "", modell: "Sonnet" });
    expect(stueck).not.toHaveBeenCalled();

    empfaenger!.onmessage?.({ text: "Antwort" });
    expect(stueck).toHaveBeenCalledExactlyOnceWith("Antwort");
  });
});
