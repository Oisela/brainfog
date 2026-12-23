// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { KopieKachel } from "./KachelRahmen";
import { KachelPopup, kachelPopup } from "./KachelPopup";
import type { Vorschlag } from "../../../../typen/AbschlussVorschlag";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const karte = { art: "formel", thema: "T1", frage: "Wie lautet das Gaußsche Gesetz?", loesung: "$\\Phi = Q/\\varepsilon_0$", warum: "Grundlage." };
const VORSCHLAG: Vorschlag = {
  plan: "P1",
  merken: ["Symmetrie zuerst.", "Außen wie eine Punktladung."],
  karten: [karte, { ...karte, frage: "Was gilt innen?" }],
  formeln: [
    { formel: "$A = 4\\pi r^2$", herkunft: "hergeleitet", marke: "hergeleitet", warum: "Hergeleitet." },
    { formel: "$E = 0$", herkunft: "hergeleitet", marke: "formelblatt", warum: "Steht am Blatt." },
  ],
  entschieden: false,
};

const ruf = vi.mocked(invoke);
let vorschlag: () => Promise<Vorschlag | null>;
let entscheiden: () => Promise<string[]>;
let box: HTMLDivElement;
let root: Root;
const gespeichert = () => ruf.mock.calls.filter(([b]) => b === "abschluss_entscheiden").map(([, a]) => a);
const knopf = (text: string) => [...box.querySelectorAll("button")].find((b) => b.textContent?.trim() === text)!;
const klick = (b: HTMLElement) => act(async () => b.click());
const waehle = (punkt: string, text: string) => {
  // Compared in JS: LaTeX in a CSS selector would need escaping.
  const gruppe = [...box.querySelectorAll('[role="group"]')].find((g) => g.getAttribute("aria-label") === `Lernziel für ${punkt}`)!;
  return klick([...gruppe.querySelectorAll("button")].find((b) => b.textContent === text)!);
};
const zeige = async (brett: string | null = "B1") => {
  await act(async () => root.render(<KachelPopup brett={brett} />));
  await act(async () => kachelPopup.oeffne("abschluss"));
};

beforeEach(() => {
  vorschlag = async () => VORSCHLAG;
  entscheiden = async () => ["K1"];
  ruf.mockReset();
  ruf.mockImplementation((b) => (b === "abschluss_vorschlag" ? vorschlag() : b === "abschluss_entscheiden" ? entscheiden() : Promise.resolve(null)));
  box = document.createElement("div");
  document.body.append(box);
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  kachelPopup.schliesse();
});

describe("Abschluss-Pop-up „Ins Gehirn übernehmen“ (0.9, WBB1P)", () => {
  it("opens from the Kopie tile and saves the choice through the core, with the real count", async () => {
    await act(async () =>
      root.render(
        <>
          <KopieKachel el={{ id: "k", popup: "abschluss" }} style={{}} />
          <KachelPopup brett="B1" />
        </>,
      ),
    );
    await klick(knopf("Auswahl öffnen"));
    expect(ruf).toHaveBeenCalledWith("abschluss_vorschlag", { brett: "B1" });
    await waehle(VORSCHLAG.merken[1], "Weglassen");
    await waehle(karte.frage, "Auswendig");
    await waehle(VORSCHLAG.formeln[0].formel, "Auswendig");
    expect(gespeichert()).toEqual([]);
    await klick(knopf("Ins Gehirn übernehmen"));
    expect(gespeichert()).toEqual([
      {
        brett: "B1",
        plan: "P1",
        entscheidung: {
          merken: ["Symmetrie zuerst."],
          karten: [karte],
          formeln: [
            { formel: "$A = 4\\pi r^2$", marke: "auswendig" },
            { formel: "$E = 0$", marke: "formelblatt" },
          ],
        },
      },
    ]);
    expect(box.querySelector('[role="status"]')?.textContent).toBe("Gespeichert: 1 Karte angelegt, 1 Merkpunkt behalten, 2 Formeln eingestuft.");
    expect(knopf("Ins Gehirn übernehmen")).toBeUndefined();
  });

  it("saves once on a double click and stays open until the core answered", async () => {
    let fertig!: (ids: string[]) => void;
    entscheiden = () => new Promise((ok) => (fertig = ok));
    await zeige();
    const b = knopf("Ins Gehirn übernehmen");
    await act(async () => {
      b.click();
      b.click();
    });
    expect(gespeichert()).toHaveLength(1);
    expect(box.querySelector('[role="status"]')).toBeNull();
    await klick(box.querySelector('[aria-label="Schließen"]')!);
    expect(box.querySelector('[role="dialog"]')).not.toBeNull();
    await act(async () => fertig([]));
    expect(box.querySelector('[role="status"]')?.textContent).toContain("0 Karten angelegt");
  });

  it("shows the core's error, keeps the choice and lets him try again", async () => {
    entscheiden = () => Promise.reject("Höchstens 5 Karten je Lektion.");
    await zeige();
    await waehle(karte.frage, "Auswendig");
    await klick(knopf("Ins Gehirn übernehmen"));
    expect(box.querySelector('[role="alert"]')?.textContent).toContain("Höchstens 5 Karten je Lektion.");
    expect(box.querySelector('[role="status"]')).toBeNull();
    entscheiden = async () => ["K1"];
    await klick(knopf("Ins Gehirn übernehmen"));
    expect((gespeichert()[1] as { entscheidung: { karten: unknown[] } }).entscheidung.karten).toEqual([karte]);
    expect(box.querySelector('[role="alert"]')).toBeNull();
    expect(box.querySelector('[role="status"]')?.textContent).toContain("1 Karte angelegt");
  });

  it("saves nothing when closed, and can be opened again", async () => {
    await zeige();
    await klick(knopf("Abbrechen"));
    expect(box.querySelector('[role="dialog"]')).toBeNull();
    await act(async () => kachelPopup.oeffne("abschluss"));
    expect(knopf("Ins Gehirn übernehmen").disabled).toBe(false);
    expect(gespeichert()).toEqual([]);
  });

  it("offers no saving without a proposal, after a decision, with nothing chosen or when loading fails", async () => {
    vorschlag = async () => null;
    await zeige();
    expect(box.textContent).toContain("noch keinen Abschluss-Vorschlag");
    expect(knopf("Ins Gehirn übernehmen")).toBeUndefined();
    await klick(knopf("Schließen"));

    vorschlag = async () => ({ ...VORSCHLAG, entschieden: true });
    await act(async () => kachelPopup.oeffne("abschluss"));
    expect(box.textContent).toContain("schon ins Gehirn übernommen");
    expect(knopf("Ins Gehirn übernehmen")).toBeUndefined();
    await klick(knopf("Schließen"));

    vorschlag = async () => ({ ...VORSCHLAG, merken: [], formeln: [] });
    await act(async () => kachelPopup.oeffne("abschluss"));
    expect(knopf("Ins Gehirn übernehmen").disabled).toBe(true);
    await klick(knopf("Abbrechen"));

    vorschlag = () => Promise.reject("Vault nicht lesbar");
    await act(async () => kachelPopup.oeffne("abschluss"));
    expect(box.querySelector('[role="alert"]')?.textContent).toContain("Vault nicht lesbar");
    expect(knopf("Ins Gehirn übernehmen")).toBeUndefined();
  });

  it("closes when the board changes, so a choice never lands on another board", async () => {
    await zeige();
    await act(async () => root.render(<KachelPopup brett="B2" />));
    expect(box.querySelector('[role="dialog"]')).toBeNull();
  });
});
