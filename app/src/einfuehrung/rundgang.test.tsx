// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setzeAppSprache } from "../einstellungen/appSprache";
import { TastaturHilfe } from "../tastatur/TastaturHilfe";
import { einfuehrungSchritte } from "./rundgang.daten";
import {
  istEinfuehrungGesehen,
  LEKTION_TUTORIAL_GESEHEN_KEY,
  markiereEinfuehrungGesehen,
  RUNDGANG_GESEHEN_KEY,
  setzeEinfuehrungZurueck,
} from "./rundgang.speicher";
import { RundgangDialog } from "./RundgangDialog";

const rundgangCss = readFileSync("src/einfuehrung/rundgang.css", "utf8");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Einfuehrung (RundgangDialog & Speicher)", () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    setzeAppSprache("de");
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
    document.body.innerHTML = "";
    setzeAppSprache("de");
    localStorage.clear();
  });

  async function zeige(ui: React.ReactNode) {
    await act(async () => root.render(ui));
  }

  const findeDialog = () => document.body.querySelector<HTMLElement>('[role="dialog"].rundgang-dialog');

  function findeKnopf(text: string): HTMLButtonElement {
    const dialog = findeDialog();
    if (!dialog) throw new Error("RundgangDialog nicht offen");
    const treffer = [...dialog.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.trim() === text,
    );
    if (!treffer) throw new Error(`Knopf nicht gefunden: ${text}`);
    return treffer;
  }

  it("provides 4 App-Rundgang steps with targets and 3 Lektion-Tutorial steps in DE and EN", () => {
    for (const sprache of ["de", "en"] as const) {
      const rundgang = einfuehrungSchritte("rundgang", sprache);
      expect(rundgang).toHaveLength(4);
      expect(rundgang.map((s) => s.ziel)).toEqual(["heute", "dateien", "tutor", "wiederholen"]);
      for (const s of rundgang) {
        expect(s.titel.length).toBeGreaterThan(0);
        expect(s.nutzen.length).toBeGreaterThan(0);
        expect(s.tipps).toHaveLength(2);
      }

      const lektion = einfuehrungSchritte("lektion", sprache);
      expect(lektion).toHaveLength(3);
      for (const s of lektion) {
        expect(s.titel.length).toBeGreaterThan(0);
        expect(s.nutzen.length).toBeGreaterThan(0);
        expect(s.beispiel?.length).toBeGreaterThan(0);
        expect(s.tipps).toHaveLength(2);
      }
    }
  });

  it("persists seen flags separately per mode in localStorage", () => {
    expect(istEinfuehrungGesehen("rundgang")).toBe(false);
    expect(istEinfuehrungGesehen("lektion")).toBe(false);

    markiereEinfuehrungGesehen("rundgang");
    expect(localStorage.getItem(RUNDGANG_GESEHEN_KEY)).toBe("1");
    expect(istEinfuehrungGesehen("rundgang")).toBe(true);
    expect(istEinfuehrungGesehen("lektion")).toBe(false);

    markiereEinfuehrungGesehen("lektion");
    expect(localStorage.getItem(LEKTION_TUTORIAL_GESEHEN_KEY)).toBe("1");
    expect(istEinfuehrungGesehen("lektion")).toBe(true);

    setzeEinfuehrungZurueck("rundgang");
    expect(istEinfuehrungGesehen("rundgang")).toBe(false);
    expect(istEinfuehrungGesehen("lektion")).toBe(true);

    setzeEinfuehrungZurueck();
    expect(istEinfuehrungGesehen("lektion")).toBe(false);
  });

  it("navigates steps forward and back in DE and marks tour seen on Fertig", async () => {
    const onSchliessen = vi.fn();
    await zeige(<RundgangDialog offen onSchliessen={onSchliessen} onOeffneBereich={vi.fn()} />);

    const dialog = findeDialog()!;
    expect(dialog.querySelector(".rundgang-schritt-stand")?.textContent).toBe("1 / 4");
    expect(dialog.querySelector(".rundgang-schritt-titel")?.textContent).toBe("Home & Tagesplan");
    expect(findeKnopf("Zurück").disabled).toBe(true);

    await act(async () => findeKnopf("Weiter").click());
    expect(dialog.querySelector(".rundgang-schritt-stand")?.textContent).toBe("2 / 4");
    expect(dialog.querySelector(".rundgang-schritt-titel")?.textContent).toBe("Dateien & Cortex");
    expect(findeKnopf("Zurück").disabled).toBe(false);

    await act(async () => findeKnopf("Zurück").click());
    expect(dialog.querySelector(".rundgang-schritt-stand")?.textContent).toBe("1 / 4");

    await act(async () => findeKnopf("Weiter").click());
    await act(async () => findeKnopf("Weiter").click());
    await act(async () => findeKnopf("Weiter").click());
    expect(dialog.querySelector(".rundgang-schritt-stand")?.textContent).toBe("4 / 4");
    expect(dialog.querySelector(".rundgang-schritt-titel")?.textContent).toBe("Wiederholen & Gehirn");

    await act(async () => findeKnopf("Fertig").click());
    expect(onSchliessen).toHaveBeenCalledTimes(1);
    expect(istEinfuehrungGesehen("rundgang")).toBe(true);
    expect(istEinfuehrungGesehen("lektion")).toBe(false);
  });

  it("switches between App-Rundgang and Lektion-Tutorial, resets step index and persists lektion key", async () => {
    const onSchliessen = vi.fn();
    await zeige(<RundgangDialog offen onSchliessen={onSchliessen} onOeffneBereich={vi.fn()} />);

    await act(async () => findeKnopf("Weiter").click());
    expect(findeDialog()?.querySelector(".rundgang-schritt-stand")?.textContent).toBe("2 / 4");

    const lektionKnopf = findeKnopf("Lektion-Tutorial");
    await act(async () => lektionKnopf.click());

    const dialog = findeDialog()!;
    expect(lektionKnopf.getAttribute("aria-pressed")).toBe("true");
    expect(dialog.querySelector(".rundgang-schritt-stand")?.textContent).toBe("1 / 3");
    expect(dialog.querySelector(".rundgang-beispiel")?.textContent).toContain("Mini-Beispiel:");
    expect(
      [...dialog.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Bereich öffnen"),
    ).toBe(false);

    await act(async () => findeKnopf("Überspringen").click());
    expect(onSchliessen).toHaveBeenCalledTimes(1);
    expect(istEinfuehrungGesehen("lektion")).toBe(true);
    expect(istEinfuehrungGesehen("rundgang")).toBe(false);
  });

  it("jumps directly to the featured section and marks tour seen", async () => {
    const onSchliessen = vi.fn();
    const onOeffneBereich = vi.fn();
    await zeige(<RundgangDialog offen onSchliessen={onSchliessen} onOeffneBereich={onOeffneBereich} />);

    await act(async () => findeKnopf("Weiter").click());
    await act(async () => findeKnopf("Bereich öffnen").click());

    expect(onOeffneBereich).toHaveBeenCalledWith("dateien");
    expect(onSchliessen).toHaveBeenCalledTimes(1);
    expect(istEinfuehrungGesehen("rundgang")).toBe(true);
  });

  it("localizes dialog labels, mode switcher and steps in EN mode", async () => {
    setzeAppSprache("en");
    const onSchliessen = vi.fn();
    await zeige(<RundgangDialog offen onSchliessen={onSchliessen} onOeffneBereich={vi.fn()} />);

    const dialog = findeDialog()!;
    expect(dialog.querySelector(".rundgang-titel")?.textContent).toBe("App tour");
    expect(dialog.querySelector(".rundgang-schritt-titel")?.textContent).toBe("Home & Daily Plan");
    expect(findeKnopf("Open section")).toBeTruthy();
    expect(findeKnopf("Skip")).toBeTruthy();
    expect(findeKnopf("Back").disabled).toBe(true);
    expect(findeKnopf("Next")).toBeTruthy();

    await act(async () => findeKnopf("Lesson tutorial").click());
    expect(dialog.querySelector(".rundgang-titel")?.textContent).toBe("Lesson tutorial");
    expect(dialog.querySelector(".rundgang-schritt-stand")?.textContent).toBe("1 / 3");
    expect(dialog.querySelector(".rundgang-beispiel")?.textContent).toContain("Mini example:");

    await act(async () => findeKnopf("Next").click());
    await act(async () => findeKnopf("Next").click());
    await act(async () => findeKnopf("Done").click());
    expect(onSchliessen).toHaveBeenCalledTimes(1);
  });

  it("opens walkthrough quietly from TastaturHilfe in DE and EN", async () => {
    const onOeffneRundgang = vi.fn();
    await zeige(<TastaturHilfe initialOffen onOeffneRundgang={onOeffneRundgang} />);

    const hilfeKnopfDe = document.body.querySelector<HTMLButtonElement>(".tastatur-hilfe-rundgang");
    expect(hilfeKnopfDe?.textContent).toBe("App-Rundgang & Lektion-Tutorial");

    await act(async () => hilfeKnopfDe!.click());
    expect(onOeffneRundgang).toHaveBeenCalledTimes(1);
    expect(document.body.querySelector('[role="dialog"].tastatur-hilfe')).toBeNull();

    setzeAppSprache("en");
    await zeige(<TastaturHilfe key="en" initialOffen onOeffneRundgang={onOeffneRundgang} />);
    const hilfeKnopfEn = document.body.querySelector<HTMLButtonElement>(".tastatur-hilfe-rundgang");
    expect(hilfeKnopfEn?.textContent).toBe("App tour & lesson tutorial");
  });

  it("uses only design tokens in rundgang.css and keeps scrollbar-gutter stable", () => {
    const ohneKommentare = rundgangCss.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(ohneKommentare).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(ohneKommentare).toContain("scrollbar-gutter: stable;");
  });
});
