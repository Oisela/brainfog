// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";
import RueckfallHinweis, { resetRueckfallMeldung } from "./RueckfallHinweis";
import { resetStartBericht } from "./sicherheit";

let antworten: Record<string, unknown>;

beforeEach(() => {
  resetStartBericht();
  resetRueckfallMeldung();
  antworten = { start_ok: { von: "0.8.16", nach: "0.8.15" }, feedback_senden: "p", rueckfall_quittieren: null };
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockImplementation(async (cmd: string) => {
    const a = antworten[cmd];
    if (a instanceof Error) throw a;
    return a;
  });
});

let aufraeumen: (() => void) | null = null;
afterEach(() => {
  aufraeumen?.();
  aufraeumen = null;
});

async function zeige() {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  const root = createRoot(wurzel);
  await act(async () => root.render(<RueckfallHinweis />));
  await act(async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
  });
  aufraeumen = () => {
    act(() => root.unmount());
    wurzel.remove();
  };
  return wurzel;
}

const aufrufe = (cmd: string) => vi.mocked(invoke).mock.calls.filter((c) => c[0] === cmd);

describe("RueckfallHinweis", () => {
  it("shows the way back, reports it once as feedback and forgets it", async () => {
    const w = await zeige();
    expect(w.textContent).toContain("v0.8.16 startete nicht, zurück auf v0.8.15");
    expect(w.textContent).toContain("unter Dateien & Daten");
    expect(w.textContent).not.toContain("unter Daten");
    expect(w.textContent).toContain("Ins Feedback eingetragen.");
    aufraeumen?.();
    await zeige();
    expect(aufrufe("start_ok")).toHaveLength(1);
    expect(aufrufe("feedback_senden")).toHaveLength(1);
    expect(aufrufe("rueckfall_quittieren")).toHaveLength(1);
  });

  it("keeps the way back for the next start when no vault takes the feedback", async () => {
    antworten.feedback_senden = new Error("Kein Vault geöffnet.");
    const w = await zeige();
    expect(w.textContent).toContain("sobald ein Vault offen ist");
    expect(aufrufe("rueckfall_quittieren")).toHaveLength(0);
  });

  it("shows nothing after a normal start", async () => {
    antworten.start_ok = null;
    const w = await zeige();
    expect(w.querySelector("[data-testid=rueckfall-hinweis]")).toBeNull();
    expect(aufrufe("feedback_senden")).toHaveLength(0);
  });
});
