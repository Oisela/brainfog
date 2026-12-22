// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AbfrageKachel } from "./Abfrage";
import { AnwendungKachel, KopieKachel } from "./KachelRahmen";
import { KachelPopup, kachelPopup } from "./KachelPopup";
import { VORWISSEN_SATZ } from "../../zettel/zettel.api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let box: HTMLDivElement;
let root: Root;

beforeEach(() => {
  kachelPopup.schliesse();
  box = document.createElement("div");
  document.body.append(box);
  root = createRoot(box);
});

afterEach(() => {
  act(() => root.unmount());
  box.remove();
  kachelPopup.schliesse();
});

describe("WB-B1 productive tiles, pop-ups, Vorwissen & max width", () => {
  it("renders MC abfrage with confidence and instant check without extra button", async () => {
    await act(async () =>
      root.render(
        <AbfrageKachel
          el={{
            id: "q1",
            abfrage: "mc",
            titel: "Kugel innen",
            daten: {
              frage: "Wie hängt $E$ innen von $r$ ab?",
              antworten: [
                { text: "linear", warum: "Q_ein ~ r³, A ~ r²." },
                { text: "1/r²", warum: "Das gilt außen." },
              ],
              richtig: 0,
            },
          }}
          style={{ width: 560 }}
        />,
      ),
    );
    expect(box.textContent).toContain("Wie sicher?");
    expect(box.textContent).toContain("Weiß ich nicht");
    const opt = [...box.querySelectorAll<HTMLButtonElement>(".kachel-std-optionen button")][0];
    await act(async () => opt.click());
    expect(box.querySelector('[role="status"]')?.textContent).toContain("Richtig.");
  });

  it("renders Feynman 2x2 with numbered questions, green checkmarks and transcript", async () => {
    await act(async () =>
      root.render(
        <AbfrageKachel
          el={{
            id: "f1",
            abfrage: "feynman",
            titel: "Gauß",
            daten: {
              thema: "Gauß",
              fragen: ["Was zählt der Fluss?", "Warum r³?"],
              kernpunkte: ["Fluss durch Fläche", "Ladung innen"],
            },
          }}
          style={{ width: 1160 }}
        />,
      ),
    );
    expect(box.querySelector(".kachel-feynman-spalten")).not.toBeNull();
    expect(box.querySelectorAll(".kachel-feynman-frage")).toHaveLength(2);
    expect(box.querySelector("textarea")).not.toBeNull();
  });

  it("renders Anwendung and Kopie tiles and opens Abschluss pop-up („Was willst du lernen?“)", async () => {
    await act(async () =>
      root.render(
        <>
          <AnwendungKachel el={{ id: "a1", titel: "Faraday-Käfig", text: "Innen gilt $E = 0$." }} style={{ width: 560 }} />
          <KopieKachel el={{ id: "k1", popup: "abschluss" }} style={{ width: 560 }} />
          <KachelPopup />
        </>,
      ),
    );
    expect(box.querySelector('[data-testid="kachel-anwendung"]')?.textContent).toContain("Faraday-Käfig");
    const oeffnen = box.querySelector<HTMLButtonElement>('[data-testid="kachel-kopie-abschluss"] button.primaer')!;
    await act(async () => oeffnen.click());
    expect(document.body.textContent).toContain("Abschluss · Was willst du lernen?");
  });

  it("keeps VORWISSEN_SATZ free of wrong directional text and caps tile max-width at 2 matrix cells (1160px)", () => {
    expect(VORWISSEN_SATZ.toLowerCase()).not.toContain("rechts steht");
    const css = readFileSync(resolve(__dirname, "./standard.css"), "utf8");
    expect(css).toContain("max-width: 1160px;");
  });
});
