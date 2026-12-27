// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NavigationKontext, type Navigation } from "../../layout/navigation";
import type { Stunde } from "../../steuerung/api";
import { sitzungswahl } from "../sitzungswahl";
import { gruss, Startkarte, uebenFrage, wegZeile } from "./Startkarte";

const heuteWeiter = vi.hoisted(() => vi.fn());
vi.mock("../../api", () => ({ heuteWeiter, gehirnSchrittOeffnen: vi.fn(), alleBlaetter: vi.fn().mockResolvedValue([]) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KNOTEN = [
  { id: "a", titel: "Snellius" },
  { id: "b", titel: "Totalreflexion" },
];
const STUNDE: Stunde = {
  weiter: { lektion: "l1", titel: "Brechungsgesetz", schritt: "s4", nummer: 4, schritte: 6, sicher: false },
  blatt: { blatt: "b4", titel: "Blatt 4", fach: "optik", fach_titel: "Optik", frist: { bis: "2026-11-13", ab: null, tage: 1 }, offen: 2 },
  dran: { ziel: { art: "thema", thema: "t1", titel: "Brechung" }, grund: "Noch nicht erklärt." },
  wege: [{ art: "weiter" }, { art: "blatt" }, { art: "ueben", knoten: KNOTEN }],
  pruefung: null,
  hinweise: ["Seit 3 Tagen nicht gelernt: mit etwas Bekanntem anfangen."],
};

describe("start card texts", () => {
  it("greets by the time of day and words the ways", () => {
    expect([gruss(7), gruss(12), gruss(20)]).toEqual(["Guten Morgen", "Guten Tag", "Guten Abend"]);
    expect(uebenFrage(KNOTEN)).toBe("Frag mich ab zu Snellius und Totalreflexion.");
    expect(uebenFrage(KNOTEN.slice(0, 1))).toBe("Frag mich ab zu Snellius.");
    expect(wegZeile({ art: "weiter" }, STUNDE)).toEqual({ titel: "Weiter lernen", text: "Brechungsgesetz, Schritt 4 von 6" });
    expect(wegZeile({ art: "blatt" }, STUNDE)).toEqual({ titel: "Übungsblatt rechnen", text: "Blatt 4, Abgabe morgen" });
    expect(wegZeile({ art: "blatt" }, { ...STUNDE, blatt: null })).toBeNull();
  });
});

describe("start card", () => {
  let root: Root;
  let box: HTMLDivElement;
  const nav = { geheZu: vi.fn(), oeffneFach: vi.fn(), lernpfad: vi.fn() };
  const onUeben = vi.fn();

  beforeEach(() => {
    heuteWeiter.mockReset().mockResolvedValue({});
    Object.values(nav).forEach((f) => f.mockReset());
    onUeben.mockReset();
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
  });

  afterEach(async () => {
    sitzungswahl.setze(null);
    await act(async () => root.unmount());
    box.remove();
  });

  async function zeige(stunde: Stunde = STUNDE) {
    await act(async () => {
      root.render(
        <NavigationKontext.Provider value={nav as unknown as Navigation}>
          <input data-testid="feld" />
          <Startkarte stunde={stunde} onUeben={onUeben} />
        </NavigationKontext.Provider>,
      );
    });
  }

  async function taste(key: string, ziel: EventTarget = document.body) {
    await act(async () => {
      ziel.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    });
  }

  it("shows what is next, the notes and the ways in order", async () => {
    await zeige();
    const text = box.textContent ?? "";
    expect(text).toContain("Brechung: Noch nicht erklärt.");
    expect(text).toContain("Seit 3 Tagen nicht gelernt");
    expect([...box.querySelectorAll(".hans-weg b")].map((b) => b.textContent)).toEqual(["Weiter lernen", "Übungsblatt rechnen", "Einfach üben"]);
  });

  it("Enter takes the main way; 2, 3 and O the others", async () => {
    await zeige();
    await taste("Enter");
    expect(heuteWeiter).toHaveBeenCalled();
    expect(nav.geheZu).toHaveBeenCalledWith("lernen");
    await taste("2");
    expect(nav.oeffneFach).toHaveBeenCalledWith({ fach: "optik", reiter: "aufgaben", blatt: "b4" });
    await taste("3");
    expect(onUeben).toHaveBeenCalledWith("Frag mich ab zu Snellius und Totalreflexion.");
    await taste("o");
    expect(nav.geheZu).toHaveBeenLastCalledWith("dateien");
  });

  it("U and L open „Gleich hineinspringen“ on Übung or Lektion (0.8.21, A4)", async () => {
    await zeige();
    await taste("u");
    const dialog = () => document.querySelector('[aria-label="Gleich hineinspringen"]');
    expect(dialog()?.querySelector('[aria-pressed="true"]')?.textContent).toBe("Übung");
    await act(async () => dialog()!.querySelector<HTMLButtonElement>('[aria-label="Schließen"]')!.click());
    expect(dialog()).toBeNull();
    const lektion = [...box.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Lektion"))!;
    await act(async () => lektion.click());
    expect(dialog()?.querySelector('[aria-pressed="true"]')?.textContent).toBe("Lektion");
  });

  it("leaves keys typed into a field alone", async () => {
    await zeige();
    const feld = box.querySelector('[data-testid="feld"]')!;
    await taste("1", feld);
    await taste("Enter", feld);
    await taste("o", feld);
    expect(heuteWeiter).not.toHaveBeenCalled();
    expect(nav.geheZu).not.toHaveBeenCalled();
  });

  it("is calm when nothing is up", async () => {
    await zeige({ ...STUNDE, weiter: null, blatt: null, dran: null, wege: [], hinweise: [] });
    expect(box.textContent).toContain("Gerade steht nichts an.");
    await taste("Enter");
    expect(heuteWeiter).not.toHaveBeenCalled();
  });

  it("hides the self-link to /sitzung when sitzungswahl is open and removes the empty header indent (#1732)", async () => {
    sitzungswahl.setze("alle");
    await zeige();
    expect(box.textContent).not.toContain("Geführte Sitzung oder frühere Sitzungen");
    const css = readFileSync("src/tutor/frei/hans-leiste.css", "utf8");
    expect(css).toContain(".shell:has(> .hans-unten.hans-seite) .hans-karte.hans-start > .hans-karte-kopf");
  });

  it("FB3031: provides hover tooltips including keyboard shortcuts on start-card buttons", async () => {
    await zeige();
    for (const b of box.querySelectorAll<HTMLButtonElement>(".hans-weg")) {
      expect(b.title).toBeTruthy();
    }
    expect(box.querySelector<HTMLButtonElement>('button[aria-keyshortcuts="U"]')?.title).toContain("(U)");
    expect(box.querySelector<HTMLButtonElement>('button[aria-keyshortcuts="L"]')?.title).toContain("(L)");
    expect(box.querySelector<HTMLButtonElement>('button[aria-keyshortcuts="O"]')?.title).toContain("(O)");
  });
});
