// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { SchreibAuftragStand } from "./api";
import { AuftragAnlegen, AuftragListe, faelligWort, grenzenText, malText, UebenListe } from "./AuftragRand";

const antworten = vi.hoisted(() => ({ punkte: { punkte: ["Einwand entkräften"], kosten_usd: 0.01, fehler: null } as unknown }));

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => false,
  invoke: vi.fn(async (befehl: string) => {
    if (befehl === "schreiben_punkte_vorschlagen") return antworten.punkte;
    if (befehl === "schreiben_auftrag_texte") return ["T1", "T2"];
    if (befehl === "schreiben_auftrag_speichern") return { stand: "neu" };
    return null;
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const STAND: SchreibAuftragStand = {
  auftrag: {
    id: "A1",
    zu: "T1",
    titel: "Auftrag: Hausübung 4",
    pfad: "notizen/a.md",
    stand: "s1",
    aufgabe: "Schreiben Sie einen Text.",
    punkte: ["Forschungsfrage", "Einwand", "Fließtext"],
    woerter_min: 300,
    woerter_max: 800,
    faellig: "2027-01-25",
  },
  woerter: { words: 60, without_references: 52 },
  woerter_erfuellt: false,
  punkte: [
    { punkt: "Forschungsfrage", stand: "erfuellt", frage: null, veraltet: false },
    { punkt: "Einwand", stand: "offen", frage: "Welche Messung stützt das?", veraltet: false },
    { punkt: "Fließtext", stand: null, frage: null, veraltet: false },
  ],
};

describe("Auftrag und Üben am Rand", () => {
  let ziel: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    vi.mocked(invoke).mockClear();
    antworten.punkte = { punkte: ["Einwand entkräften"], kosten_usd: 0.01, fehler: null };
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    ziel.remove();
  });
  const zeige = (el: React.ReactElement) => act(async () => root.render(el));
  const knopf = (t: string) => [...ziel.querySelectorAll("button")].find((b) => b.textContent?.trim() === t)!;
  const klick = (el: Element) => act(async () => (el as HTMLElement).click());
  const setze = (el: HTMLInputElement | HTMLTextAreaElement, wert: string) =>
    act(async () => {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, wert);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });

  it("words the limits, the date and the tries as in the design", () => {
    expect(grenzenText(300, 800)).toBe("300 bis 800 Wörter ohne Literaturverzeichnis");
    expect(grenzenText(300, null)).toBe("mindestens 300 Wörter ohne Literaturverzeichnis");
    expect(grenzenText(null, null)).toBeNull();
    expect(faelligWort("2027-01-25")).toBe("25. 1. 2027");
    expect(malText({ falsch: "a", richtig: "b", mal: 2, mit_loesung: 1, schnell: 0, geuebt: 0 })).toBe("2 mal, 1 mal mit Lösung");
    expect(malText({ falsch: "a", richtig: "b", mal: 1, mit_loesung: 0, schnell: 2, geuebt: 0 })).toBe("1 mal, 2 mal im Schnell-Modus");
    expect(malText({ falsch: "a", richtig: "b", mal: 0, mit_loesung: 0, schnell: 1, geuebt: 0 })).toBe("1 mal im Schnell-Modus");
    expect(malText({ falsch: "a", richtig: "b", mal: 3, mit_loesung: 0, schnell: 0, geuebt: 0 })).toBe("3 mal");
  });

  it("shows every point with where it stands, and the count of the app for the limits", async () => {
    await zeige(<AuftragListe titel="Hausübung 4" stand={STAND} onAendern={() => {}} />);
    expect(ziel.querySelector("p")!.textContent).toBe("Hausübung 4, fällig am 25. 1. 2027");
    const punkte = [...ziel.querySelectorAll('[data-testid="auftrag-punkt"]')];
    expect(punkte.map((p) => [p.getAttribute("data-ok"), p.textContent])).toEqual([
      ["true", "Forschungsfrageerfüllt"],
      ["false", "Einwandfehlt noch: Welche Messung stützt das?"],
      ["false", "Fließtextnoch nicht geprüft"],
      ["false", "300 bis 800 Wörter ohne Literaturverzeichnis52 Wörter, zählt die App"],
    ]);
  });

  const filterKnoepfe = () => [...ziel.querySelectorAll('[data-testid="auftrag-filter"] button')].map((b) => b.textContent);
  const filterKnopf = (wert: string) => ziel.querySelector<HTMLButtonElement>(`[data-testid="auftrag-filter-${wert}"]`)!;
  const sichtbar = () => [...ziel.querySelectorAll('[data-testid="auftrag-punkt"] > span')].map((p) => p.firstChild!.textContent);
  const GRENZEN = "300 bis 800 Wörter ohne Literaturverzeichnis";
  const mitPunkten = (punkte: SchreibAuftragStand["punkte"], rest: Partial<SchreibAuftragStand> = {}): SchreibAuftragStand => ({ ...STAND, ...rest, punkte });

  it("filters the points by open and done, the limits counted along (#2826)", async () => {
    await zeige(<AuftragListe titel="x" stand={STAND} onAendern={() => {}} />);
    expect(filterKnoepfe()).toEqual(["Alle4", "Offen3", "Erledigt1"]);
    expect(filterKnopf("alle").getAttribute("aria-pressed")).toBe("true");
    await klick(filterKnopf("offen"));
    expect(filterKnopf("offen").getAttribute("aria-pressed")).toBe("true");
    expect(sichtbar()).toEqual(["Einwand", "Fließtext", GRENZEN]);
    await klick(filterKnopf("erledigt"));
    expect(sichtbar()).toEqual(["Forschungsfrage"]);
    await klick(filterKnopf("alle"));
    expect(sichtbar()).toHaveLength(4);
  });

  it("counts only a verdict on the text of now as done: outdated, unclear and unchecked stay open", async () => {
    const stand = mitPunkten(
      [
        { punkt: "Veraltet", stand: "erfuellt", frage: null, veraltet: true },
        { punkt: "Unklar", stand: "unklar", frage: null, veraltet: false },
        { punkt: "Ungeprüft", stand: null, frage: null, veraltet: false },
      ],
      { woerter_erfuellt: true },
    );
    await zeige(<AuftragListe titel="x" stand={stand} onAendern={() => {}} />);
    expect(filterKnoepfe()).toEqual(["Alle4", "Offen3", "Erledigt1"]);
    // The sign says the same as the filter; the words still name the old verdict.
    const veraltet = ziel.querySelector('[data-testid="auftrag-punkt"]')!;
    expect(veraltet.getAttribute("data-ok")).toBe("false");
    expect(veraltet.textContent).toContain("erfüllt (der Text hat sich seitdem geändert)");
    await klick(filterKnopf("erledigt"));
    expect(sichtbar()).toEqual([GRENZEN]);
  });

  it("follows a changed verdict while a filter is on, and leads back from the empty list", async () => {
    await zeige(<AuftragListe titel="x" stand={STAND} onAendern={() => {}} />);
    await klick(filterKnopf("erledigt"));
    const alt = STAND.punkte.map((p) => ({ ...p, veraltet: p.stand !== null }));
    await zeige(<AuftragListe titel="x" stand={mitPunkten(alt)} onAendern={() => {}} />);
    expect(filterKnoepfe()).toEqual(["Alle4", "Offen4", "Erledigt0"]);
    expect(sichtbar()).toEqual([]);
    expect(ziel.querySelector('[data-testid="auftrag-leer"]')!.textContent).toContain("Gerade ist nichts erledigt.");
    expect(knopf("Punkte ändern")).toBeDefined();
    await klick(knopf("Filter zurücksetzen"));
    expect(sichtbar()).toHaveLength(4);
    const fertig = STAND.punkte.map((p) => ({ ...p, stand: "erfuellt" as const, veraltet: false }));
    await zeige(<AuftragListe titel="x" stand={mitPunkten(fertig, { woerter_erfuellt: true })} onAendern={() => {}} />);
    await klick(filterKnopf("offen"));
    expect(ziel.querySelector('[data-testid="auftrag-leer"]')!.textContent).toContain("Nichts mehr offen.");
  });

  it("keeps two points with the same words apart", async () => {
    const doppelt = mitPunkten([STAND.punkte[0], { ...STAND.punkte[0], stand: "offen" }]);
    await zeige(<AuftragListe titel="x" stand={doppelt} onAendern={() => {}} />);
    await klick(filterKnopf("erledigt"));
    expect(sichtbar()).toEqual(["Forschungsfrage"]);
    await klick(filterKnopf("alle"));
    expect(sichtbar()).toEqual(["Forschungsfrage", "Forschungsfrage", GRENZEN]);
  });

  it("shows no filter for a single entry, also when one was on before", async () => {
    await zeige(<AuftragListe titel="x" stand={STAND} onAendern={() => {}} />);
    await klick(filterKnopf("erledigt"));
    const einer = mitPunkten([STAND.punkte[1]], { auftrag: { ...STAND.auftrag, woerter_min: null, woerter_max: null }, woerter_erfuellt: null });
    await zeige(<AuftragListe titel="x" stand={einer} onAendern={() => {}} />);
    expect(ziel.querySelector('[data-testid="auftrag-filter"]')).toBeNull();
    expect(sichtbar()).toEqual(["Einwand"]);
  });

  it("offers to create an assignment when the text has none", async () => {
    const aendern = vi.fn();
    await zeige(<AuftragListe titel="x" stand={null} onAendern={aendern} />);
    expect(ziel.textContent).toContain("noch keinen Auftrag");
    await klick(knopf("Auftrag anlegen"));
    expect(aendern).toHaveBeenCalled();
  });

  it("proposes points from the task, he changes and removes them, then saves with the stand read", async () => {
    const fertig = vi.fn();
    await zeige(<AuftragAnlegen text="T3" stand={null} titelVon={(i) => i} onFertig={fertig} />);
    expect(knopf("Punkte vorschlagen").disabled).toBe(true);
    await setze(ziel.querySelector("textarea")!, "Schreiben Sie 300 bis 800 Wörter.");
    await klick(knopf("Punkte vorschlagen"));
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("schreiben_punkte_vorschlagen", { aufgabe: "Schreiben Sie 300 bis 800 Wörter." });
    const eingabe = () => ziel.querySelector<HTMLInputElement>('[aria-label="Punkt 1"]')!;
    expect(eingabe().value).toBe("Einwand entkräften");
    await setze(eingabe(), "Stärksten Einwand entkräften");
    await klick(knopf("Punkt dazu"));
    await setze(ziel.querySelector<HTMLInputElement>('[aria-label="Punkt 2"]')!, "Fließtext");
    await setze(ziel.querySelector<HTMLInputElement>('[aria-label="Wörter von"]')!, "300");
    await setze(ziel.querySelector<HTMLInputElement>('[aria-label="Wörter bis"]')!, "800");
    await klick(knopf("Speichern"));
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("schreiben_auftrag_speichern", {
      text: "T3",
      inhalt: {
        aufgabe: "Schreiben Sie 300 bis 800 Wörter.",
        punkte: ["Stärksten Einwand entkräften", "Fließtext"],
        woerter_min: 300,
        woerter_max: 800,
        faellig: null,
      },
      stand: null,
    });
    expect(fertig).toHaveBeenCalled();
  });

  it("says why no points came, and keeps what he has", async () => {
    antworten.punkte = { punkte: [], kosten_usd: 0, fehler: "Der Tutor ist gerade beschäftigt." };
    await zeige(<AuftragAnlegen text="T3" stand={STAND} titelVon={(i) => i} onFertig={() => {}} />);
    await klick(knopf("Punkte vorschlagen"));
    expect(ziel.querySelector('[role="alert"]')!.textContent).toBe("Der Tutor ist gerade beschäftigt.");
    expect(ziel.querySelectorAll('[data-testid="auftrag-punkt-zeile"]')).toHaveLength(3);
  });

  it("converts non-numeric or negative word limits to null instead of NaN", async () => {
    await zeige(<AuftragAnlegen text="T3" stand={null} titelVon={(i) => i} onFertig={() => {}} />);
    await setze(ziel.querySelector<HTMLInputElement>('[aria-label="Wörter von"]')!, "abc");
    await setze(ziel.querySelector<HTMLInputElement>('[aria-label="Wörter bis"]')!, "-10");
    await klick(knopf("Speichern"));
    expect(vi.mocked(invoke)).toHaveBeenLastCalledWith("schreiben_auftrag_speichern", {
      text: "T3",
      inhalt: {
        aufgabe: "",
        punkte: [],
        woerter_min: null,
        woerter_max: null,
        faellig: null,
      },
      stand: null,
    });
  });

  it("takes the points from another text, only for a text without an assignment", async () => {
    const fertig = vi.fn();
    await zeige(<AuftragAnlegen text="T2" stand={null} titelVon={(i) => `Text ${i}`} onFertig={fertig} />);
    await klick(knopf("Aus einem anderen Text übernehmen"));
    // The text itself is not offered.
    expect([...ziel.querySelectorAll('[data-testid="auftrag-andere"] button')].map((b) => b.textContent)).toEqual(["Text T1"]);
    await klick(knopf("Text T1"));
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("schreiben_auftrag_uebernehmen", { von: "T1", zu: "T2" });
    expect(fertig).toHaveBeenCalled();
    await zeige(<AuftragAnlegen text="T1" stand={STAND} titelVon={(i) => i} onFertig={() => {}} />);
    expect(knopf("Aus einem anderen Text übernehmen")).toBeUndefined();
  });

  it("lists the words to practise with the tries", async () => {
    await zeige(
      <UebenListe
        liste={[
          { falsch: "stopuhr", richtig: "stoppuhr", mal: 3, mit_loesung: 0, schnell: 0, geuebt: 0 },
          { falsch: "dan", richtig: "dann", mal: 2, mit_loesung: 1, schnell: 0, geuebt: 0 },
        ]}
      />,
    );
    expect([...ziel.querySelectorAll('[data-testid="ueben-wort"]')].map((w) => w.textContent)).toEqual([
      "stopuhr → stoppuhr3 mal",
      "dan → dann2 mal, 1 mal mit Lösung",
    ]);
    await zeige(<UebenListe liste={[]} />);
    expect(ziel.textContent).toContain("Noch keine");
    expect(knopf("Jetzt üben")).toBeUndefined();
  });

  it("asks the words one by one: look, cover, write, check (UI5)", async () => {
    await zeige(
      <UebenListe
        liste={[
          { falsch: "dan", richtig: "dann", mal: 2, mit_loesung: 1, schnell: 0, geuebt: 0 },
          { falsch: "stopuhr", richtig: "Stoppuhr", mal: 1, mit_loesung: 0, schnell: 0, geuebt: 0 },
        ]}
      />,
    );
    await klick(knopf("Jetzt üben"));
    const per = (id: string) => ziel.querySelector(`[data-testid="${id}"]`);
    expect(per("ueben-zeige")!.textContent).toBe("dann");
    // Only the right spelling is ever shown, not his old one.
    expect(ziel.textContent).not.toContain("dan →");
    await klick(knopf("Abdecken"));
    expect(per("ueben-zeige")).toBeNull();
    await setze(ziel.querySelector("input")!, "dann");
    await act(async () => ziel.querySelector("form")!.requestSubmit());
    expect(per("ueben-urteil")!.textContent).toBe("Richtig.");
    await klick(knopf("Nächstes Wort"));
    await klick(knopf("Abdecken"));
    await setze(ziel.querySelector("input")!, "stoppuhr");
    await act(async () => ziel.querySelector("form")!.requestSubmit());
    expect(per("ueben-urteil")!.textContent).toBe("Noch nicht. So schreibt man es:");
    expect(ziel.textContent).toContain("Stoppuhr");
    await klick(knopf("Fertig"));
    expect(per("ueben-ende")!.textContent).toBe("1 von 2 richtig geschrieben.");
    await klick(knopf("Zur Liste"));
    expect(ziel.querySelectorAll('[data-testid="ueben-wort"]')).toHaveLength(2);
    // UI5b: every check goes into the log, the right word as it was shown.
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("schreiben_geuebt", { richtig: "dann", gewusst: true });
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("schreiben_geuebt", { richtig: "Stoppuhr", gewusst: false });
  });

  it("says how often a word was practised right, and asks for the list again at the end (UI5b)", async () => {
    const neu = vi.fn();
    await zeige(<UebenListe liste={[{ falsch: "dan", richtig: "dann", mal: 2, mit_loesung: 0, schnell: 0, geuebt: 1 }]} onGeuebt={neu} />);
    expect(ziel.querySelector('[data-testid="ueben-wort"]')!.textContent).toContain("1 mal richtig geübt");
    await klick(knopf("Jetzt üben"));
    await klick(knopf("Aufhören"));
    expect(neu).toHaveBeenCalledTimes(1);
  });
});
