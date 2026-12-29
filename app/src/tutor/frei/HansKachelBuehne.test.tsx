// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { tutorBrett } from "../../brett/seite";
import { plan } from "../../brett/lektion";
import { HansKachelBuehne } from "./HansKachelBuehne";
import { hansKachelBus } from "./hansKachelBus";

vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (pfad: string) => pfad, invoke: vi.fn(async () => null) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("HansKachelBuehne (real tile stage inside Tutor side column)", () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    plan.leere();
    tutorBrett.setze(null);
    hansKachelBus.zuruecksetzen();
    box = document.createElement("div");
    document.body.append(box);
    root = createRoot(box);
  });

  afterEach(() => {
    act(() => root.unmount());
    box.remove();
    hansKachelBus.zuruecksetzen();
    plan.leere();
    tutorBrett.setze(null);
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
    hansKachelBus.setzeKacheln(
      [
        { id: "T-D-1", kurz: "Kachel 1", titel: "Skizze 1", art: "html", html: "<p>Eins</p>" },
        {
          id: "T-D-2",
          kurz: "Kachel 2",
          titel: "Skizze 2",
          art: "html",
          html: "<p>Zwei</p>",
          zeiger: [{ ziel: "kachel", x: 50, y: 50, text: "Punkt 1" }],
        },
        { id: "T-D-3", kurz: "Kachel 3", titel: "Skizze 3", art: "html", html: "<p>Drei</p>" },
      ],
      1,
      "dateien",
    );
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
    hansKachelBus.setzeKacheln(
      [{ id: "T-1690", kurz: "Hamilton", titel: "Hamilton-Operator", art: "html", html: "<p>H</p>" }],
      0,
      "tutor",
    );
    await act(async () => {
      root.render(<HansKachelBuehne stand={hansKachelBus.standFuer("tutor")} kontext="tutor" />);
    });

    expect(box.querySelector(".hans-kachel-kontext")).toBeNull();
    expect(box.textContent).not.toContain("Lektion / Übung");
    expect(box.textContent).not.toContain("↓ In Lektion");
    // Title sits outside .hans-kachel-kopf-oben so controls never crush it to "G…".
    const titel = box.querySelector(".hans-kachel-titel")!;
    expect(titel.textContent).toBe("Hamilton-Operator");
    expect(titel.closest(".hans-kachel-kopf-oben")).toBeNull();

    const css = readFileSync(resolve(__dirname, "./hans-leiste.css"), "utf8");
    expect(css).toMatch(/\.hans-kachel-kopf\s*\{[^}]*flex-direction:\s*column;/s);
    expect(css).toMatch(/\.hans-kachel-titel\s*\{[^}]*display:\s*block;/s);
  });

  it("never leaks Brewster/Snellius demo tiles in real dateien or free-whiteboard tutor sessions (BF-T22)", async () => {
    for (const kontext of ["dateien", "tutor"] as const) {
      hansKachelBus.zuruecksetzen();
      hansKachelBus.oeffne(1, { kontext });
      await act(async () => {
        root.render(<HansKachelBuehne stand={hansKachelBus.standFuer(kontext)} kontext={kontext} />);
      });
      expect(box.querySelector('[data-testid="hans-kachel-leer"]')).not.toBeNull();
      expect(box.textContent).not.toContain("Brewster");
      expect(box.textContent).not.toContain("Snellius");
    }

    // Loading html placeholder (before tafel_quelle resolves) also shows clean loading state, never Brewster.
    hansKachelBus.setzeKacheln([{ id: "T-QM", kurz: "Hamilton", titel: "Hamilton", art: "html" }], 0, "dateien");
    await act(async () => {
      root.render(<HansKachelBuehne stand={hansKachelBus.standFuer("dateien")} kontext="dateien" />);
    });
    expect(box.querySelector(".hans-kachel-titel")?.textContent).toBe("Hamilton");
    expect(box.querySelector('[data-testid="hans-kachel-leer"]')).not.toBeNull();
    expect(box.textContent).not.toContain("Brewster");
    expect(box.textContent).not.toContain("Snellius");
  });

  it("shows a clean empty Tafel at ~1/3 height when no tafel sketch is loaded yet", async () => {
    vi.mocked(invoke).mockResolvedValue({
      plan: "P-QM",
      ablauf: "lektion",
      fertig: false,
      schritte: [{ titel: "S1", stand: "aktuell", teile: [] }],
    });
    await plan.lies("B-ECHT-QM");
    tutorBrett.setze({ art: "brett", brett: "B-ECHT-QM", titel: "Quantenmechanik" }, { ablauf: "lektion" });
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
      tutorBrett.setze({ art: "brett", brett: "B-ECHT-QM", titel: "Quantenmechanik" }, { ablauf: "lektion" });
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
