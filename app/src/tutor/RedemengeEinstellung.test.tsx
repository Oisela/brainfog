// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Redemenge } from "../../../typen/Redemenge";
import { GespeichertRahmen } from "../einstellungen/gespeichert";
import { RedemengeEinstellung } from "./RedemengeEinstellung";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => undefined), Channel: class {} }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let ziel: HTMLDivElement | null = null;
afterEach(() => {
  ziel?.remove();
  ziel = null;
});

async function zeige(api: { lies: () => Promise<Redemenge>; setze: (r: Redemenge) => Promise<void> }) {
  ziel = document.createElement("div");
  document.body.append(ziel);
  const root = createRoot(ziel);
  await act(async () => {
    root.render(
      <GespeichertRahmen>
        <RedemengeEinstellung api={api} />
      </GespeichertRahmen>,
    );
  });
  return ziel;
}

describe("RedemengeEinstellung", () => {
  it("shows both levels and stores a change at once", async () => {
    const setze = vi.fn(async () => undefined);
    const d = await zeige({ lies: async () => ({ aktion: "kurz", erklaerung: "normal" }), setze });
    const aktion = d.querySelector<HTMLSelectElement>('select[aria-label="Redemenge bei Aktionen"]')!;
    const erklaerung = d.querySelector<HTMLSelectElement>('select[aria-label="Redemenge beim Erklären"]')!;
    expect(aktion.value).toBe("kurz");
    expect(erklaerung.value).toBe("normal");
    expect(erklaerung.textContent).toContain("Ausführlich");
    await act(async () => {
      erklaerung.value = "ausfuehrlich";
      erklaerung.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(setze).toHaveBeenCalledWith({ aktion: "kurz", erklaerung: "ausfuehrlich" });
    await act(async () => {
      aktion.value = "normal";
      aktion.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(setze).toHaveBeenLastCalledWith({ aktion: "normal", erklaerung: "ausfuehrlich" });
  });
});
