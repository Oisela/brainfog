// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { strukturBus } from "../strukturBus";
import { HansKachelBuehne } from "./HansKachelBuehne";
import { hansKachelBus } from "./hansKachelBus";

vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (pfad: string) => pfad }));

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
    expect(zu.title).toBe("Kachel-Bühne schließen");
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

  it("transfers funktion slider state and mc tile type accurately via '↓ In Lektion' (#1705)", async () => {
    strukturBus.oeffne("lektion", { kapitelIdx: 0 });
    hansKachelBus.oeffne(0, { kontext: "tutor" });
    const render = () =>
      act(async () => {
        root.render(<HansKachelBuehne stand={hansKachelBus.standFuer("tutor")} kontext="tutor" />);
      });

    await render();
    const regler = box.querySelectorAll<HTMLInputElement>('input[type="range"]');
    expect(regler.length).toBeGreaterThanOrEqual(2);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(regler[0], "2.2");
      regler[0].dispatchEvent(new Event("input", { bubbles: true }));
    });
    const inLektion = () =>
      [...box.querySelectorAll<HTMLButtonElement>("button")].find((b) => /In Lektion/.test(b.textContent ?? ""))!;
    await act(async () => {
      inLektion().click();
    });

    // Switch to tile 5/5 (MC) and transfer too
    await act(async () => {
      hansKachelBus.waehle(4, "tutor");
    });
    await render();
    await act(async () => {
      inLektion().click();
    });

    const uebernommen = strukturBus.stand().uebernommen[0] ?? [];
    expect(uebernommen).toHaveLength(2);
    expect(uebernommen[0].id).not.toBe(uebernommen[1].id);
    expect(uebernommen[0].tafel?.art).toBe("funktion");
    expect(uebernommen[0].tafel?.regler?.[0]).toBe(2.2);
    expect(uebernommen[1].tafel?.art).toBe("mc");
  });

  it("defaults Tafel height to roughly one third (~34%) of the Tutor column leaving ~2/3 for chat (KT1830)", async () => {
    localStorage.removeItem("lern.hansKachelHoehe");
    hansKachelBus.oeffne(0, { kontext: "tutor" });
    await act(async () => {
      root.render(<HansKachelBuehne stand={hansKachelBus.standFuer("tutor")} kontext="tutor" />);
    });
    const buehne = box.querySelector<HTMLElement>('[data-testid="hans-kachel-buehne"]')!;
    const hoeheStr = buehne.style.getPropertyValue("--hans-kachel-h");
    const prozent = Number.parseFloat(hoeheStr);
    expect(prozent).toBeGreaterThanOrEqual(30);
    expect(prozent).toBeLessThanOrEqual(38);

    const css = readFileSync(resolve(__dirname, "./hans-leiste.css"), "utf8");
    expect(css).toMatch(/flex:\s*0\s+0\s+var\(--hans-kachel-h,\s*3[0-8]%\)/);
  });

  it("shows a clean empty Tafel at ~1/3 height (never Optik demo at 65%) in a real Vault lesson/exercise until a real sketch arrives (#1894)", async () => {
    localStorage.setItem("lern.hansKachelHoehe", "65");
    localStorage.removeItem("lern.hansKachelHoehe.v2");
    strukturBus.oeffne("lektion", { brettId: "B-ECHT-QM", titel: "Quantenmechanik", kapitelIdx: 0 });
    hansKachelBus.umschalten("tutor");

    const render = () =>
      act(async () => {
        root.render(<HansKachelBuehne stand={hansKachelBus.standFuer("tutor")} kontext="tutor" />);
      });
    await render();

    const buehne = box.querySelector<HTMLElement>('[data-testid="hans-kachel-buehne"]')!;
    expect(buehne).not.toBeNull();
    const prozent = Number.parseFloat(buehne.style.getPropertyValue("--hans-kachel-h"));
    expect(prozent).toBeGreaterThanOrEqual(30);
    expect(prozent).toBeLessThanOrEqual(38);
    expect(box.textContent).toContain("Noch keine Tafel-Skizze");
    expect(box.textContent).not.toContain("Brechung & Verlauf interaktiv");
    expect(box.textContent).not.toContain("1.4");
    expect(box.querySelector('[data-testid="hans-kachel-leer"]')).not.toBeNull();

    // Once the tutor sends a real HTML sketch, it renders that sketch instead of the empty state
    await act(async () => {
      hansKachelBus.setzeKacheln(
        [{ id: "T-QM-1", kurz: "Potentialtopf", titel: "Potentialtopf Skizze", art: "html", html: "<div>Psi(x)</div>" }],
        0,
        "tutor",
      );
    });
    await render();
    expect(box.querySelector('[data-testid="hans-kachel-leer"]')).toBeNull();
    expect(box.textContent).toContain("Potentialtopf Skizze");
    const iframe = box.querySelector<HTMLIFrameElement>("iframe.hans-kachel-iframe")!;
    expect(iframe).not.toBeNull();
    expect(iframe.getAttribute("srcdoc")).toBeNull();
    expect(iframe.getAttribute("src")).toMatch(/\/applet\/kachel\.html$/);
    const gesendet: unknown[] = [];
    const fakeWin = { postMessage: (m: unknown) => gesendet.push(m) } as unknown as Window;
    Object.defineProperty(iframe, "contentWindow", { value: fakeWin, configurable: true });
    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", { source: fakeWin, origin: "null", data: { typ: "kachel-bereit" } }));
    });
    expect(JSON.stringify(gesendet)).toContain("Psi(x)");
    localStorage.removeItem("lern.hansKachelHoehe");
    localStorage.removeItem("lern.hansKachelHoehe.v2");
  });

  it("renders full geruest:1 Vault tafeln via AppletRahmen with Erklaer runtime and reveals all steps on ready (#2002)", async () => {
    const gesendet: Array<Record<string, unknown>> = [];
    const fakeWin = { postMessage: (msg: Record<string, unknown>) => gesendet.push(msg) } as unknown as Window;
    const echt = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "contentWindow");
    Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", { configurable: true, get: () => fakeWin });
    try {
      strukturBus.oeffne("lektion", { brettId: "B-ECHT-QM", titel: "Quantenmechanik", kapitelIdx: 0 });
      await act(async () => {
        hansKachelBus.setzeKacheln(
          [
            {
              id: "T-GERUEST-1",
              kurz: "Zeitentwicklung",
              titel: "Zeitentwicklung",
              art: "html",
              html: '<div data-schritt="1">$i\\hbar\\partial_t\\psi = \\hat{H}\\psi$</div>',
              tafelDaten: {
                tafel: { id: "T-GERUEST-1", titel: "Zeitentwicklung", geruest: 1 },
                html: '<div data-schritt="1">$i\\hbar\\partial_t\\psi = \\hat{H}\\psi$</div>',
                skript: "/vault/tafeln/T-GERUEST-1/tafel.js",
                daten: null,
              },
            },
          ],
          0,
          "tutor",
        );
      });

      await act(async () => {
        root.render(<HansKachelBuehne stand={hansKachelBus.standFuer("tutor")} kontext="tutor" />);
      });

      const iframe = box.querySelector<HTMLIFrameElement>("iframe")!;
      expect(iframe).not.toBeNull();
      const src = iframe.getAttribute("src") ?? "";
      expect(src).toContain("/applet/tafel.html#");
      const hashDaten = JSON.parse(decodeURIComponent(src.split("#")[1] ?? "{}")) as {
        skripte?: string[];
        stile?: string[];
      };
      expect(hashDaten.skripte?.some((u) => u.includes("katex"))).toBe(true);
      expect(hashDaten.skripte?.some((u) => u.includes("erklaer.js"))).toBe(true);
      expect(hashDaten.stile?.some((u) => u.includes("erklaer.css"))).toBe(true);

      await act(async () => {
        window.dispatchEvent(
          new MessageEvent("message", {
            source: fakeWin,
            origin: "null",
            data: { protokoll: 1, typ: "bereit", key: "T-GERUEST-1", version: 1, parameter: [], presets: [], messgroessen: [] },
          }),
        );
      });

      expect(
        gesendet.some(
          (m) => m.protokoll === 1 && m.typ === "befehl" && (m.befehl as { ende?: boolean })?.ende === true,
        ),
      ).toBe(true);
    } finally {
      if (echt) Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", echt);
      else delete (HTMLIFrameElement.prototype as { contentWindow?: unknown }).contentWindow;
    }
  });
});
