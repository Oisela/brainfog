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

  it("renders English labels and options in RedemengeEinstellung and RedemengeSchalter when EN is active (EN-06)", async () => {
    const { setzeAppSprache } = await import("../einstellungen/appSprache");
    const { RedemengeSchalter } = await import("./RedemengeEinstellung");
    setzeAppSprache("en");
    try {
      const api = { lies: async () => ({ aktion: "kurz" as const, erklaerung: "normal" as const }), setze: vi.fn(async () => undefined) };
      const d = await zeige(api);
      const aktion = d.querySelector<HTMLSelectElement>('select[aria-label="Verbosity for actions"]')!;
      const erklaerung = d.querySelector<HTMLSelectElement>('select[aria-label="Verbosity for explanations"]')!;
      expect([...aktion.options].map((o) => o.text)).toEqual(["Short, one sentence", "Normal"]);
      expect([...erklaerung.options].map((o) => o.text)).toEqual(["Concise", "Normal", "Detailed"]);

      const box = document.createElement("div");
      document.body.append(box);
      await act(async () => {
        createRoot(box).render(<RedemengeSchalter api={api} />);
      });
      expect(box.textContent).toContain("Verbosity");
      expect([...box.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Concise", "Normal", "Detailed"]);
      box.remove();
    } finally {
      setzeAppSprache("de");
    }
  });
});
