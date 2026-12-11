// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { strukturBus } from "../strukturBus";
import { HansKachelBuehne } from "./HansKachelBuehne";
import { hansKachelBus } from "./hansKachelBus";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("HansKachelBuehne (real tile stage inside Tutor side column)", () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    strukturBus.schliesse();
    hansKachelBus.zuruecksetzen();
    box = document.createElement("div");
    document.body.append(box);
    root = createRoot(box);
  });

  afterEach(() => {
    act(() => root.unmount());
    box.remove();
    hansKachelBus.zuruecksetzen();
    strukturBus.schliesse();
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

  it("hides Lektion badge and '↓ In Lektion' on plain Tutor without active Lektion/Übung and puts title on full-width row (#1690)", async () => {
    hansKachelBus.oeffne(1, { kontext: "tutor" });
    await act(async () => {
      root.render(<HansKachelBuehne stand={hansKachelBus.standFuer("tutor")} kontext="tutor" />);
    });

    expect(box.querySelector(".hans-kachel-kontext")).toBeNull();
    expect(box.textContent).not.toContain("Lektion / Übung");
    expect(box.textContent).not.toContain("↓ In Lektion");
    // Title sits outside .hans-kachel-kopf-oben so controls never crush it to "G…".
    const titel = box.querySelector(".hans-kachel-titel")!;
    expect(titel.textContent).toBe("Grenzfläche & Brewster-Winkel");
    expect(titel.closest(".hans-kachel-kopf-oben")).toBeNull();

    // Activate Lektion -> Lektion badge and "↓ In Lektion" appear.
    await act(async () => {
      strukturBus.oeffne("lektion", { kapitelIdx: 0 });
    });
    expect(box.querySelector(".hans-kachel-kontext")?.textContent).toBe("Lektion");
    expect(box.textContent).toContain("↓ In Lektion");

    // Switch to Übung -> Übung badge shows without "↓ In Lektion".
    await act(async () => {
      strukturBus.oeffne("uebung", { aufgabeIdx: 0 });
    });
    expect(box.querySelector(".hans-kachel-kontext")?.textContent).toBe("Übung");
    expect(box.textContent).not.toContain("↓ In Lektion");

    const css = readFileSync(resolve(__dirname, "./hans-leiste.css"), "utf8");
    expect(css).toMatch(/\.hans-kachel-kopf\s*\{[^}]*flex-direction:\s*column;/s);
    expect(css).toMatch(/\.hans-kachel-titel\s*\{[^}]*display:\s*block;/s);
  });
});
