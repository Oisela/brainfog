// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AbfrageKachel, mische } from "./Abfrage";
import { AnwendungKachel, KachelRahmen, KopieKachel } from "./KachelRahmen";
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
    expect(box.querySelectorAll("ol.kachel-feynman-fragen .kachel-feynman-frage")).toHaveLength(2);
    expect(box.querySelectorAll('ul[aria-label="Kernpunkte"] li')).toHaveLength(2);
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
    expect(css).not.toContain(".kachel-feynman-sub");
    expect(css).not.toContain(".lb-korrektur-leiste");
    expect(css).not.toContain(".lb-korrektur-notiz");
    expect(css).toContain(".brett-el.brett-loesungsblatt");
    expect(css).toContain(".brett-el.brett-dreid");
  });

  it("renders fallback instead of crashing on malformed abfrage payloads", async () => {
    const kaputt = [
      { abfrage: "mc", daten: { frage: "Ohne Antworten" } },
      { abfrage: "luecke", daten: { vor: "a =" } },
      { abfrage: "zuordnen", daten: { warum: "x" } },
      { abfrage: "reihenfolge", daten: { warum: "x" } },
      { abfrage: "einsortieren", daten: { gruppen: ["A"], warum: "x" } },
      { abfrage: "fehler", daten: { zeilen: ["a"], falsch: 5, richtig: "b", warum: "x" } },
      { abfrage: "vorhersage", daten: { frage: "?", richtig: 0, ergebnis: "e", warum: "w" } },
      { abfrage: "feynman", daten: { thema: "Gauß" } },
      { abfrage: "kurzcheck", daten: { fragen: [{ art: "mc", frage: "kaputt" }] } },
    ];
    for (const [idx, k] of kaputt.entries()) {
      await act(async () =>
        root.render(<AbfrageKachel el={{ id: `bad-${idx}`, abfrage: k.abfrage, daten: k.daten }} style={{ width: 560 }} />),
      );
      expect(box.textContent, k.abfrage).toContain("Abfrage-Daten fehlen oder sind unvollständig.");
    }
  });

  it("uses a single uncover flow in Luecke without premature teils rating", async () => {
    await act(async () =>
      root.render(
        <AbfrageKachel
          el={{
            id: "l1",
            abfrage: "luecke",
            titel: "Ohm",
            daten: { vor: "U =", loesungen: ["R \\cdot I"], warum: "Ohmsches Gesetz." },
          }}
          style={{ width: 560 }}
        />,
      ),
    );
    const aufdeckenKnoepfe = [...box.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent?.trim() === "Aufdecken");
    expect(aufdeckenKnoepfe).toHaveLength(1);
    await act(async () => aufdeckenKnoepfe[0].click());
    expect(box.querySelector('[role="status"]')).toBeNull();
    const wusste = [...box.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.includes("Wusste ich"))!;
    await act(async () => wusste.click());
    const weiter = [...box.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Weiter")!;
    await act(async () => weiter.click());
    expect(box.querySelector('[role="status"]')?.textContent).toContain("Richtig.");
  });

  it("maps Feynman checkmarks to kernpunkte explicitly and removes the 10-char lock", async () => {
    await act(async () =>
      root.render(
        <AbfrageKachel
          el={{
            id: "f2",
            abfrage: "feynman",
            titel: "Fluss",
            daten: {
              thema: "Fluss",
              fragen: ["Erste Frage?", "Zweite Frage?", "Dritte Frage?"],
              kernpunkte: ["Ladung"],
            },
          }}
          style={{ width: 1160 }}
        />,
      ),
    );
    const fertig = [...box.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Fertig")!;
    expect(fertig.disabled).toBe(false);
    const ta = box.querySelector<HTMLTextAreaElement>("textarea")!;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(ta, "ladung");
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const kernListe = box.querySelector('ul[aria-label="Kernpunkte"]')!;
    expect(kernListe.querySelector(".kachel-feynman-haken.ok")).not.toBeNull();
    expect(box.querySelector("ol.kachel-feynman-fragen .kachel-feynman-haken")).toBeNull();
  });

  it("shuffles deterministically and keeps MC answer mapping intact", async () => {
    const src = ["a", "b", "c", "d", "e", "f"];
    expect(mische(src, 42)).toEqual(mische(src, 42));
    expect(mische(src, 42)).not.toEqual([...src.slice(1), src[0]]);

    const antworten = [
      { text: "Falsch 0", warum: "w0" },
      { text: "Falsch 1", warum: "w1" },
      { text: "Richtig 2", warum: "w2" },
      { text: "Falsch 3", warum: "w3" },
    ];
    await act(async () =>
      root.render(
        <AbfrageKachel
          el={{ id: "mc-shuffle", abfrage: "mc", titel: "Shuffle", daten: { frage: "?", antworten, richtig: 2 } }}
          style={{ width: 560 }}
        />,
      ),
    );
    const richtigKnopf = [...box.querySelectorAll<HTMLButtonElement>(".kachel-std-optionen button")].find((b) =>
      b.textContent?.includes("Richtig 2"),
    )!;
    await act(async () => richtigKnopf.click());
    expect(box.querySelector('[role="status"]')?.textContent).toContain("Richtig.");
  });

  it("avoids nested double .kachel-std border on KurzCheck and omits unwired KachelRahmen buttons", async () => {
    await act(async () =>
      root.render(
        <AbfrageKachel
          el={{
            id: "kc1",
            abfrage: "kurzcheck",
            titel: "Check",
            daten: {
              fragen: [{ art: "luecke", titel: "F1", vor: "F =", loesungen: ["ma"], warum: "Newton." }],
            },
          }}
          style={{ width: 560 }}
        />,
      ),
    );
    const kc = box.querySelector('[data-testid="kachel-abfrage-kurzcheck"]')!;
    expect(kc.classList.contains("kachel-abf-kurz")).toBe(true);
    expect(kc.querySelector(".kachel-abf-kurz")).toBeNull();
    const css = readFileSync(resolve(__dirname, "./standard.css"), "utf8");
    expect(css).toContain(".kachel-abf-kurz > .kachel-std");

    await act(async () =>
      root.render(
        <KachelRahmen id="plain" art="Info" titel="Leer">
          <p>Hallo</p>
        </KachelRahmen>,
      ),
    );
    expect(box.querySelector('button[aria-label="Neu laden"]')).toBeNull();
    expect(box.querySelector('button[aria-label="Groß"]')).toBeNull();
    expect(box.querySelector('button[aria-label="Mehr"]')).toBeNull();
  });

  it("shows honest local summary in KachelPopup without fake timer animation", async () => {
    kachelPopup.oeffne("abschluss", { posten: [{ id: "p1", titel: "Gauß", standard: "auswendig" }] });
    await act(async () => root.render(<KachelPopup />));
    const pruefen = [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.includes("Auswahl prüfen"))!;
    await act(async () => pruefen.click());
    expect(document.body.textContent).toContain("Auswahl (noch lokal)");
    expect(document.body.textContent).toContain("noch nicht angebunden");
  });

  const zeige = (abfrage: string, daten: Record<string, unknown>) =>
    act(async () => root.render(<AbfrageKachel el={{ id: `n-${abfrage}`, abfrage, daten }} style={{ width: 560 }} />));
  const knopf = (text: string) => [...box.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text)!;
  const klick = (text: string) => act(async () => knopf(text).click());

  it("never shows a Reihenfolge already solved, whatever the seed", async () => {
    for (let n = 2; n <= 4; n++) {
      for (let v = 0; v < 12; v++) {
        const schritte = Array.from({ length: n }, (_, i) => `Schritt ${v}-${i}`);
        await act(async () => root.render(<AbfrageKachel key={`${n}-${v}`} el={{ id: "r", abfrage: "reihenfolge", daten: { schritte, warum: "w" } }} style={{}} />));
        const gezeigt = [...box.querySelectorAll(".kachel-abf-reihe li")].map((li) => li.textContent?.replace(/[↑↓]/g, "").trim());
        expect([...gezeigt].sort()).toEqual([...schritte].sort());
        expect(gezeigt).not.toEqual(schritte);
      }
    }
  });

  it("„Nochmal“ covers the Lücke again and drops the self-rating", async () => {
    await zeige("luecke", { vor: "U =", loesungen: ["RI"], warum: "Ohm." });
    await klick("Aufdecken");
    await klick("Wusste ich ✓");
    await klick("Weiter");
    await klick("Nochmal");
    expect(box.querySelector(".kachel-abf-luecke-antwort")).toBeNull();
    expect(knopf("Aufdecken")).toBeTruthy();
    await klick("Aufdecken");
    expect(box.querySelector('[aria-pressed="true"]')).toBeNull();
  });

  it("„Nochmal“ clears the choices of Einsortieren and the order of Reihenfolge", async () => {
    await zeige("einsortieren", { gruppen: ["Feld", "Potential"], dinge: [["E", 0]], warum: "w" });
    await klick("Feld");
    await klick("Prüfen");
    await klick("Nochmal");
    expect(box.querySelector('.kachel-abf-sortier [aria-pressed="true"]')).toBeNull();
    expect(knopf("Prüfen").disabled).toBe(true);

    await zeige("reihenfolge", { schritte: ["eins", "zwei"], warum: "w" });
    const reihe = () => [...box.querySelectorAll(".kachel-abf-reihe li")].map((li) => li.textContent?.replace(/[↑↓]/g, "").trim());
    const anfang = reihe();
    expect([...box.querySelectorAll(".kachel-abf-reihe li")].every((li) => !!li.querySelector(":scope > .kachel-abf-reihe-zeile > .lesetext") && !!li.querySelector(":scope > .kachel-abf-reihe-zeile > .kachel-abf-pfeile"))).toBe(true);
    await act(async () => box.querySelector<HTMLButtonElement>('button[aria-label="nach unten"]')!.click());
    expect(reihe()).not.toEqual(anfang);
    await klick("Prüfen");
    await klick("Nochmal");
    expect(reihe()).toEqual(anfang);
  });

  it("hides the text of a Feynman Kernpunkt until it is explained or „Fertig“ was pressed", async () => {
    await zeige("feynman", { thema: "Gauß", kernpunkte: ["Ladung innen", "Symmetrie ausnutzen"] });
    const punkte = () => [...box.querySelectorAll('ul[aria-label="Kernpunkte"] .kachel-feynman-ftext')].map((p) => p.textContent?.trim());
    expect(punkte()).toEqual(["Kernpunkt 1 · offen", "Kernpunkt 2 · offen"]);
    const ta = box.querySelector<HTMLTextAreaElement>("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(ta, "die Ladung");
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(punkte()).toEqual(["Ladung innen", "Kernpunkt 2 · offen"]);
    await klick("Fertig");
    expect(punkte()).toEqual(["Ladung innen", "Symmetrie ausnutzen"]);
  });
});
