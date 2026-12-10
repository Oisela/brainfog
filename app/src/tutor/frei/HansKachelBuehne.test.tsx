// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HansKachelBuehne } from "./HansKachelBuehne";
import { hansKachelBus } from "./hansKachelBus";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("HansKachelBuehne (real tile stage inside Tutor side column)", () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    hansKachelBus.zuruecksetzen();
    box = document.createElement("div");
    document.body.append(box);
    root = createRoot(box);
  });

  afterEach(() => {
    act(() => root.unmount());
    box.remove();
    hansKachelBus.zuruecksetzen();
  });

  it("switches tiles via the vertical dots on the right edge and closes cleanly", async () => {
    hansKachelBus.oeffne(0);
    const render = () =>
      act(async () => {
        root.render(<HansKachelBuehne stand={hansKachelBus.stand()} />);
      });

    await render();
    const punkte = box.querySelectorAll<HTMLButtonElement>(".hans-kachel-punkt");
    expect(punkte).toHaveLength(5);
    expect(punkte[0].getAttribute("aria-current")).toBe("step");

    await act(async () => {
      punkte[2].click();
    });
    await render();
    expect(box.querySelector('[data-testid="hans-kachel-loesung"]')).not.toBeNull();
    expect(box.querySelector(".hans-kachel-zaehler")?.textContent).toContain("3 / 5");

    await act(async () => {
      punkte[4].click();
    });
    await render();
    expect(box.querySelector('[data-testid="hans-kachel-mc"]')).not.toBeNull();

    const zu = box.querySelector<HTMLButtonElement>('button[aria-label="Kachel-Bühne schließen"]')!;
    await act(async () => {
      zu.click();
    });
    expect(hansKachelBus.stand().offen).toBe(false);
  });

  it("steps forward/back with ‹/› and keeps PDF and Lektion Tafel strictly isolated by context", async () => {
    hansKachelBus.oeffne(1, { zeiger: true, kontext: "dateien" });
    expect(hansKachelBus.standFuer("dateien").offen).toBe(true);
    expect(hansKachelBus.standFuer("tutor").offen).toBe(false);

    const render = () =>
      act(async () => {
        root.render(<HansKachelBuehne stand={hansKachelBus.standFuer("dateien")} kontext="dateien" />);
      });

    await render();
    expect(document.body.querySelector('[data-testid="hans-kachel-zeiger"]')).not.toBeNull();

    const weiter = box.querySelector<HTMLButtonElement>('button[aria-label="Nächste Kachel"]')!;
    await act(async () => {
      weiter.click();
    });
    await render();
    expect(hansKachelBus.standFuer("dateien").index).toBe(2);

    const zurueck = box.querySelector<HTMLButtonElement>('button[aria-label="Vorherige Kachel"]')!;
    await act(async () => {
      zurueck.click();
    });
    await render();
    expect(hansKachelBus.standFuer("dateien").index).toBe(1);

    await act(async () => {
      hansKachelBus.setzeFokus(true, "dateien");
    });
    await render();
    expect(box.querySelector(".hans-kachel-buehne.fokus")).not.toBeNull();
  });
});
