// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { EingabeGeprueft, Einstufung, EinstufungsErgebnis } from "../api";
import { ThemaEinstufung } from "./ThemaEinstufung";

let root: Root | null = null;
let wurzel: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  wurzel.remove();
});

const E: Einstufung = {
  thema: { id: "T", titel: "Linsen" },
  fragen: [
    { id: "karte:K", knoten: ["A"], frage: "Linsengleichung?", optionen: [], richtig: [], eingabe: false, antwort: "1/f" },
    {
      id: "aufgabe:L#s-bild",
      knoten: ["C"],
      frage: "Wo?",
      optionen: [
        { index: 0, text: "vor" },
        { index: 1, text: "hinter" },
      ],
      richtig: [1],
      eingabe: false,
      antwort: "Hinter.",
    },
    { id: "aufgabe:M#s-rechnen", knoten: ["B"], frage: "f?", optionen: [], richtig: [], eingabe: true, antwort: "2 m" },
  ],
  ohne_frage: [],
};

const R: EinstufungsErgebnis = {
  thema: "T",
  knoten: [{ id: "A", titel: "Linsengleichung", ergebnis: "unsicher", geprueft: false }],
  empfehlung: {
    lernpfade: [{ id: "P1", titel: "Dünne Linsen" }],
    ueberspringen: [],
    grundlagen: [{ id: "G", titel: "Brechungsgesetz", lernpfade: [{ id: "P2", titel: "Brechung" }] }],
  },
};

function knopf(text: string) {
  const b = [...wurzel.querySelectorAll("button")].find((x) => x.textContent?.trim() === text);
  if (!b) throw new Error(`kein Knopf ${text}: ${wurzel.textContent}`);
  return b;
}

function tippe(feld: HTMLInputElement, text: string) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(feld), "value")!.set!;
  setter.call(feld, text);
  feld.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("ThemaEinstufung", () => {
  it("asks each question, lets the core check typed input and opens the recommended path", async () => {
    const pruefungen: EingabeGeprueft[] = [
      { ergebnis: null, meldung: "Die Einheit fehlt." },
      { ergebnis: "gekonnt", meldung: null },
    ];
    const pruefen = vi.fn(async () => pruefungen.shift()!);
    const auswerten = vi.fn(async () => R);
    const onLernpfad = vi.fn();
    wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root!.render(
        <ThemaEinstufung
          themaId="T"
          titel="Linsen"
          onLernpfad={onLernpfad}
          laden={async () => E}
          pruefen={pruefen}
          auswerten={auswerten}
        />,
      ),
    );
    expect(wurzel.textContent).toContain("Frage 1 von 3");

    // A card: the answer first, then the learner's own judgement.
    await act(async () => knopf("Antwort zeigen").click());
    expect(wurzel.textContent).toContain("1/f");
    await act(async () => knopf("Unsicher").click());

    // Multiple choice: the choice goes to the core as places in the file, answer text is shown.
    await act(async () => wurzel.querySelectorAll<HTMLInputElement>("input[type=checkbox]")[0].click());
    await act(async () => knopf("Prüfen").click());
    expect(wurzel.textContent).toContain("Hinter.");
    await act(async () => knopf("Weiter").click());

    // A number: unreadable input stays with the message, a readable one is judged by the core.
    const feld = wurzel.querySelector<HTMLInputElement>("input[aria-label='Dein Ergebnis']")!;
    await act(async () => tippe(feld, "2"));
    await act(async () => knopf("Prüfen").click());
    expect(wurzel.querySelector("[role=alert]")?.textContent).toBe("Die Einheit fehlt.");
    await act(async () => tippe(feld, "2 m"));
    await act(async () => knopf("Prüfen").click());
    expect(pruefen).toHaveBeenLastCalledWith("T", "aufgabe:M#s-rechnen", "2 m");
    expect(wurzel.textContent).toContain("Gekonnt");
    await act(async () => knopf("Weiter").click());

    expect(auswerten).toHaveBeenCalledWith("T", [
      { frage: "karte:K", einschaetzung: "unsicher" },
      { frage: "aufgabe:L#s-bild", gewaehlt: [0] },
      { frage: "aufgabe:M#s-rechnen", eingabe: "2 m" },
    ]);
    expect(wurzel.textContent).toContain("Zuerst die Grundlagen");
    expect(wurzel.textContent).toContain("selbst eingeschätzt");
    await act(async () => knopf("Brechung").click());
    expect(onLernpfad).toHaveBeenCalledWith({ id: "P2", titel: "Brechung" });
  });

  it("all skipped writes nothing", async () => {
    const auswerten = vi.fn(async () => R);
    wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root!.render(
        <ThemaEinstufung themaId="T" titel="Linsen" onLernpfad={() => {}} laden={async () => E} auswerten={auswerten} />,
      ),
    );
    for (let i = 0; i < 3; i++) await act(async () => knopf("Überspringen").click());
    expect(auswerten).not.toHaveBeenCalled();
    expect(wurzel.textContent).toContain("es wurde nichts eingetragen");
  });

  it("shows error and restart button when auswerten fails", async () => {
    const auswerten = vi.fn(async () => {
      throw new Error("Netzwerkfehler");
    });
    wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root!.render(
        <ThemaEinstufung themaId="T" titel="Linsen" onLernpfad={() => {}} laden={async () => E} auswerten={auswerten} />,
      ),
    );
    await act(async () => knopf("Antwort zeigen").click());
    await act(async () => knopf("Gekonnt").click());
    await act(async () => knopf("Überspringen").click());
    await act(async () => knopf("Überspringen").click());
    expect(wurzel.querySelector("[role=alert]")?.textContent).toContain("Netzwerkfehler");
    expect(knopf("Neu beginnen")).toBeDefined();
    await act(async () => knopf("Neu beginnen").click());
    expect(wurzel.textContent).toContain("Frage 1 von 3");
  });

  it("retries loading on Neu beginnen after a load failure and ignores stale auswerten results", async () => {
    const laden = vi.fn().mockRejectedValueOnce("Lesefehler").mockResolvedValueOnce(E);
    let fertigeAuswertung!: (r: EinstufungsErgebnis) => void;
    const auswerten = vi.fn(() => new Promise<EinstufungsErgebnis>((ok) => (fertigeAuswertung = ok)));
    wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root!.render(<ThemaEinstufung themaId="T" titel="Linsen" onLernpfad={() => {}} laden={laden} auswerten={auswerten} />),
    );
    expect(wurzel.querySelector("[role=alert]")?.textContent).toContain("Lesefehler");

    await act(async () => knopf("Neu beginnen").click());
    expect(laden).toHaveBeenCalledTimes(2);
    expect(wurzel.textContent).toContain("Frage 1 von 3");

    await act(async () => knopf("Antwort zeigen").click());
    await act(async () => knopf("Gekonnt").click());
    await act(async () => knopf("Überspringen").click());
    await act(async () => knopf("Überspringen").click());
    expect(wurzel.textContent).toContain("Wird ausgewertet");

    // Topic switches before the old evaluation returns.
    await act(async () =>
      root!.render(<ThemaEinstufung themaId="T2" titel="Prismen" onLernpfad={() => {}} laden={async () => E} auswerten={auswerten} />),
    );
    await act(async () => fertigeAuswertung(R));
    expect(wurzel.textContent).toContain("Frage 1 von 3");
    expect(wurzel.textContent).not.toContain("Zuerst die Grundlagen");
  });
});
