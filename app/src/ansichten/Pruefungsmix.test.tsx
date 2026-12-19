// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { KartenKette } from "../../../typen/KartenKette";
import type { FachZeile } from "../api";
import { NavigationKontext, type Navigation } from "../layout/navigation";
import { Aufgaben } from "./Aufgaben";
import { Pruefungsmix } from "./Pruefungsmix";

const THEMEN = [
  { id: "T1", titel: "Kugelschale", kapitel: 1, kapitel_titel: "Elektrostatik", nr: "1" },
  { id: "T2", titel: "Dipolfeld", kapitel: 2, kapitel_titel: "Multipole", nr: "3" },
];

const MIX_KETTE: KartenKette = {
  thema: "F1",
  titel: "Gemischte Übung",
  gemischt: true,
  themen: ["T1", "T2"],
  verberge_kapitelhinweis: true,
  methodenfrage_vorweg: true,
  leitfrage: "Welche Methode und warum?",
  stand: { formel: "offen", ansatz: "offen", variante: "offen" },
  schritte: [
    {
      art: "formel",
      karte: {
        id: "K1",
        art: "formel",
        frage: "Wie lautet das Feld für $r > R$?",
        auftrag: "",
        antwort: "$E = Q / (4\\pi\\varepsilon_0 r^2)$",
        gueltig_wenn: "Kugelsymmetrie",
        grenzfaelle: [],
        fallen: [],
        optionen: [],
        richtig: [],
        stichworte_zuerst: false,
        ohne_optionen: false,
        thema_titel: "Kugelschale",
        quelle: null,
        luecke: null,
        thema: "T1",
        eintippen: false,
      },
    },
    {
      art: "ansatz",
      aufgabe: {
        aufgabe: "A2",
        titel: "Klausur 2024 Aufgabe 2",
        thema: "T2",
        fach: "F1",
        ganz: false,
        text: "Berechne das Potential im Fernfeld.",
      },
    },
    {
      art: "variante",
      leichter: false,
      variante: {
        id: "V1",
        bezug: "A1",
        aenderung: "getauscht",
        niveau: 2,
        frage: "Ladung verdoppelt, Abstand halbiert.",
        ansatz: "Gaußsches Gesetz anwenden",
        loesung: "Faktor 8",
        thema: "T1",
      },
    },
  ],
};

const LEER_KETTE: KartenKette = {
  thema: "F1",
  titel: "Gemischte Übung",
  gemischt: true,
  themen: [],
  verberge_kapitelhinweis: true,
  methodenfrage_vorweg: true,
  stand: { formel: "entfaellt", ansatz: "entfaellt", variante: "entfaellt" },
  schritte: [],
};

const nav: Navigation = {
  lernpfad: vi.fn(),
  lernZiel: null,
  alleLektionen: () => {},
  oeffneFach: () => {},
  fachZiel: null,
  oeffneKnoten: () => {},
  knotenZiel: null,
  geheZu: vi.fn(),
  leistenKlick: 0,
};

let root: Root | null = null;
let wurzel: HTMLElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  root = createRoot(wurzel);
});

afterEach(async () => {
  if (root) {
    await act(async () => root!.unmount());
    root = null;
  }
  wurzel.remove();
});

const schalter = () => wurzel.querySelector<HTMLButtonElement>('button[role="switch"]')!;
const knopf = (text: string) =>
  [...wurzel.querySelectorAll("button")].find((b) => b.textContent?.trim() === text)!;

describe("Pruefungsmix", () => {
  it("stays inactive by default and calls nothing until toggled on", async () => {
    const laden = vi.fn(async () => MIX_KETTE);
    await act(async () => {
      root!.render(<Pruefungsmix fachId="F1" themen={THEMEN} laden={laden} />);
    });
    expect(schalter().textContent).toContain("Prüfungsmix ohne Themenhinweis");
    expect(schalter().getAttribute("aria-checked")).toBe("false");
    expect(laden).not.toHaveBeenCalled();
    expect(wurzel.textContent).not.toContain("Welche Methode und warum?");
  });

  it("hides topic and chapter names until revealed, shows the guiding question before, and resets on next step", async () => {
    const laden = vi.fn(async () => MIX_KETTE);
    await act(async () => {
      root!.render(<Pruefungsmix fachId="F1" themen={THEMEN} laden={laden} />);
    });

    await act(async () => {
      schalter().click();
    });
    expect(laden).toHaveBeenCalledWith("F1", null);
    expect(wurzel.textContent).toContain("Schritt 1 von 3");
    expect(wurzel.textContent).toContain("Welche Methode und warum?");
    expect(wurzel.textContent).toContain("Wie lautet das Feld");
    // Neither topic name nor chapter title may leak before reveal, even if a card carried thema_titel.
    expect(wurzel.textContent).not.toContain("Kugelschale");
    expect(wurzel.textContent).not.toContain("Elektrostatik");
    expect(wurzel.textContent).not.toContain("Kugelsymmetrie");

    // Reveal step 1 -> topic and chapter appear alongside the answer.
    await act(async () => {
      knopf("Antwort zeigen").click();
    });
    expect(wurzel.textContent).toContain("Elektrostatik");
    expect(wurzel.textContent).toContain("Kugelschale");
    expect(wurzel.textContent).toContain("Kugelsymmetrie");

    // Step 2 (ansatz): topic and chapter are hidden again.
    await act(async () => {
      knopf("Nächster Schritt").click();
    });
    expect(wurzel.textContent).toContain("Schritt 2 von 3");
    expect(wurzel.textContent).toContain("Welche Methode und warum?");
    expect(wurzel.textContent).toContain("Klausur 2024 Aufgabe 2");
    expect(wurzel.textContent).not.toContain("Dipolfeld");
    expect(wurzel.textContent).not.toContain("Multipole");

    await act(async () => {
      knopf("Antwort zeigen").click();
    });
    expect(wurzel.textContent).toContain("Multipole");
    expect(wurzel.textContent).toContain("Dipolfeld");

    // Step 3 (variante): hidden before reveal, revealed with ansatz and solution.
    await act(async () => {
      knopf("Nächster Schritt").click();
    });
    expect(wurzel.textContent).toContain("Schritt 3 von 3");
    expect(wurzel.textContent).not.toContain("Kugelschale");
    expect(wurzel.textContent).not.toContain("Elektrostatik");
    await act(async () => {
      knopf("Antwort zeigen").click();
    });
    expect(wurzel.textContent).toContain("Gaußsches Gesetz anwenden");
    expect(wurzel.textContent).toContain("Faktor 8");
    expect(wurzel.textContent).toContain("Kugelschale");

    // Finish round and restart.
    await act(async () => {
      knopf("Runde beenden").click();
    });
    expect(wurzel.textContent).toContain("Runde fertig");
    await act(async () => {
      knopf("Nochmal").click();
    });
    expect(wurzel.textContent).toContain("Schritt 1 von 3");
    expect(wurzel.textContent).not.toContain("Kugelschale");
  });

  it("shows a calm empty notice when no confusable learned topics exist", async () => {
    const laden = vi.fn(async () => LEER_KETTE);
    await act(async () => {
      root!.render(<Pruefungsmix fachId="F1" themen={THEMEN} laden={laden} />);
    });
    await act(async () => {
      schalter().click();
    });
    expect(wurzel.querySelector('[data-testid="pruefungsmix-leer"]')?.textContent).toContain(
      "Keine verwechselbaren Themen mit gelerntem Stand",
    );
  });

  it("shows a hint when no subject is selected without calling the backend", async () => {
    const laden = vi.fn(async () => MIX_KETTE);
    await act(async () => {
      root!.render(<Pruefungsmix fachId={null} themen={[]} laden={laden} />);
    });
    await act(async () => {
      schalter().click();
    });
    expect(laden).not.toHaveBeenCalled();
    expect(wurzel.textContent).toContain("Wähle oben zuerst ein Fach");
  });

  it("shows an error message if loading fails", async () => {
    const laden = vi.fn(async () => {
      throw new Error("Vault gesperrt");
    });
    await act(async () => {
      root!.render(<Pruefungsmix fachId="F1" themen={THEMEN} laden={laden} />);
    });
    await act(async () => {
      schalter().click();
    });
    expect(wurzel.querySelector('[role="alert"]')?.textContent).toContain("Vault gesperrt");
  });

  it("renders the switch in Fach-Übung (Aufgaben)", async () => {
    const fach = {
      id: "F1",
      titel: "E2",
      kurz: null,
      datum: null,
      tage_bis: null,
      themen: [],
    } as FachZeile;
    await act(async () => {
      root!.render(
        <NavigationKontext.Provider value={nav}>
          <Aufgaben
            fach={fach}
            daten={null}
            blaetter={[]}
            blattOffen={null}
            onBlattOffen={() => {}}
            onBlattGeaendert={() => {}}
            uebungen={[]}
            gemischt={[]}
            onLektion={() => {}}
          />
        </NavigationKontext.Provider>,
      );
    });
    expect(schalter().textContent).toContain("Prüfungsmix ohne Themenhinweis");
  });
});
