// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { VaultSummary } from "../api";
import { Dialog } from "../design/Dialog";
import { NavigationKontext, type Navigation } from "../layout/navigation";
import { offeneKarte, tauriFreiApi } from "../tutor/frei/api";
import type { Aufnahme, AufnahmeZustand } from "../sprache/aufnahme";
import { VaultContext } from "../vault";
import type { Karte, KartenEntwurf, McAntwort, SitzungsWirkung, Wiederholen as Heute, WiederholenApi } from "./api";
import { Wiederholen } from "./Wiederholen";
import { WiederholenZeile } from "./WiederholenZeile";

const tauriInvoke = vi.hoisted(() => vi.fn(async () => ({ text: "ok", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] })));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: tauriInvoke,
  Channel: class {
    onmessage: ((m: unknown) => void) | null = null;
  },
}));

// CodeMirror needs real layout; here a plain field stands in for it.
vi.mock("../notizen/SeitenEditor", () => ({
  default: ({
    anfang,
    bereich,
    onAendern,
  }: {
    anfang: string;
    bereich: string;
    onAendern: (t: string) => void;
  }) => <textarea aria-label={bereich} defaultValue={anfang} onChange={(e) => onAendern(e.target.value)} />,
}));

const SCHNELL: Karte = {
  id: "K1",
  art: "formel",
  frage: "Wie lautet die Formel für „Leitfähigkeit“?",
  auftrag: "Und wann gilt sie?",
  antwort: "$\\sigma = ne^2\\tau/m$",
  gueltig_wenn: "freie Elektronen",
  grenzfaelle: ["kurze Stoßzeit"],
  fallen: ["Nicht die effektive Masse vergessen"],
  optionen: [],
  richtig: [],
  stichworte_zuerst: false,
  ohne_optionen: false,
  thema_titel: "Drude",
  quelle: null,
  luecke: null,
  thema: "T1",
  eintippen: false,
};

const MC: Karte = {
  ...SCHNELL,
  id: "K2",
  art: "mc",
  frage: "Was gilt für $n$?",
  auftrag: "Erst eigene Stichworte, dann die Optionen",
  antwort: "Weil es so ist.",
  gueltig_wenn: null,
  grenzfaelle: [],
  fallen: [],
  // Shown in another order than in the file.
  optionen: [
    { index: 2, text: "Drittens" },
    { index: 0, text: "Erstens" },
    { index: 1, text: "Zweitens" },
  ],
  richtig: [0],
  stichworte_zuerst: true,
  quelle: "Beispiel",
};

const ENTWURF: KartenEntwurf = {
  id: "K1",
  felder: [
    { name: "titel", titel: "Titel", wert: "Leitfähigkeit" },
    { name: "text", titel: "Formel und Text", wert: "$\\sigma$" },
  ],
  gesperrt: null,
  stand: "s1",
};

function runde(karten: Karte[], mehr: Partial<Heute> = {}): Heute {
  return { karten, minuten: 1, neue_pausiert: false, rueckstand: false, wartet_auf_stufe: false, ...mehr };
}

const WIRKUNG: SitzungsWirkung = { karten: 1, haelt_tage: 21, gewusst: 1, muehe: 0, nicht_gewusst: 0, hakte: [] };

function api(heute: Heute, wirkung: SitzungsWirkung | null = WIRKUNG) {
  return {
    heute: vi.fn(async () => heute),
    starten: vi.fn(async () => "S"),
    bewerten: vi.fn(async () => {}),
    mc: vi.fn(async (_s: string, _k: string, a: McAntwort) => ({
      richtig: a.gewaehlt.includes(0),
      note: a.gewaehlt.includes(0) ? 3 : 1,
    })),
    eintippen: vi.fn(async (_s: string, _k: string, e: string) => ({
      richtig: e === "ne",
      note: e === "ne" ? 3 : 1,
      erwartet: "ne",
    })),
    eintippenKorrigieren: vi.fn(async () => ({ richtig: true, note: 3, erwartet: "ne" })),
    beenden: vi.fn(async () => wirkung),
    schlecht: vi.fn(async () => {}),
    markieren: vi.fn(async () => {}),
    entwurf: vi.fn(async () => ENTWURF),
    speichern: vi.fn(async (_k: string, _s: string, f: Record<string, string>) => ({
      karte: { ...SCHNELL, antwort: f.text },
      stand: "s2",
    })),
  } satisfies WiederholenApi;
}

let root: Root | null = null;
let wurzel: HTMLElement;
let geheZu: ReturnType<typeof vi.fn>;
let lernpfad: ReturnType<typeof vi.fn>;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  wurzel.remove();
});

async function zeige(inhalt: React.ReactNode) {
  wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  root = createRoot(wurzel);
  geheZu = vi.fn();
  lernpfad = vi.fn();
  const nav = { geheZu, lernpfad } as unknown as Navigation;
  const vault = { vault: { root: "/vault" } as VaultSummary, wechsle: () => {}, fehler: null };
  await act(async () =>
    root!.render(
      <VaultContext.Provider value={vault}>
        <NavigationKontext.Provider value={nav}>{inhalt}</NavigationKontext.Provider>
      </VaultContext.Provider>,
    ),
  );
  await act(async () => {});
}

async function taste(key: string, mods: KeyboardEventInit = {}) {
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key, cancelable: true, ...mods }));
  });
  await act(async () => {});
}

const text = () => wurzel.textContent ?? "";
const knopf = (name: string) =>
  [...wurzel.querySelectorAll("button")].find((b) => b.textContent?.startsWith(name)) as HTMLButtonElement;

describe("Wiederholen", () => {
  it("„Verstehe ich nicht“ opens the learning path of the topic only on a click, else the tutor", async () => {
    const a = api(runde([SCHNELL, { ...SCHNELL, id: "K9", thema: null }]));
    await zeige(<Wiederholen api={a} />);
    expect(lernpfad).not.toHaveBeenCalled();
    // UI6: the first click only says what happens; the card stays, and the way back is there.
    await act(async () => knopf("Verstehe ich nicht").click());
    expect(lernpfad).not.toHaveBeenCalled();
    expect(wurzel.querySelector('[data-testid="verstehe"]')?.textContent).toContain("Wir schauen uns „Drude“ an");
    await act(async () => knopf("Zurück zu den Karten").click());
    expect(wurzel.querySelector('[data-testid="verstehe"]')).toBeNull();
    await act(async () => knopf("Verstehe ich nicht").click());
    await act(async () => knopf("Zum Lernpfad").click());
    expect(lernpfad).toHaveBeenCalledWith({ thema: "T1", titel: "Drude" });
    expect(a.bewerten).not.toHaveBeenCalled();
    await taste(" ");
    await taste("3");
    await act(async () => knopf("Verstehe ich nicht").click());
    await act(async () => knopf("Zum Tutor").click());
    expect(geheZu).toHaveBeenCalledWith("tutor");
  });

  it("„Nur MC“ asks the core for the round on the way and starts at the options", async () => {
    const unterwegs = { ...MC, stichworte_zuerst: false, auftrag: "" };
    const a = api(runde([unterwegs]));
    await zeige(<Wiederholen api={a} />);
    expect(a.heute).toHaveBeenLastCalledWith(false);
    await act(async () => knopf("Nur MC").click());
    await act(async () => {});
    expect(a.heute).toHaveBeenLastCalledWith(true);
    expect(knopf("Nur MC").getAttribute("aria-pressed")).toBe("true");
    expect(wurzel.querySelector("textarea")).toBeNull();
    expect(knopf("Prüfen")).toBeTruthy();
  });

  it("a card to type in is checked by the core and says what was expected", async () => {
    const a = api(runde([{ ...SCHNELL, eintippen: true }]));
    await zeige(<Wiederholen api={a} />);
    expect(text()).toContain("Eintippen");
    expect(knopf("Antwort zeigen")).toBeUndefined();
    const feld = wurzel.querySelector('input[aria-label="Deine Antwort"]') as HTMLInputElement;
    await act(async () => {
      const setze = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setze.call(feld, "n");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => knopf("Prüfen").click());
    expect(a.eintippen).toHaveBeenCalledWith("S", "K1", "n");
    expect(wurzel.querySelector('[data-testid="getippt"]')?.textContent).toBe("Nicht ganz. Erwartet: ne");
    expect(text()).toContain("freie Elektronen");
    await taste(" ");
    expect(a.bewerten).not.toHaveBeenCalled();
  });

  it("„War doch richtig“ after a wrong typed answer asks the core for a Good and goes on with it", async () => {
    const a = api(runde([{ ...SCHNELL, eintippen: true }]));
    await zeige(<Wiederholen api={a} />);
    expect(knopf("War doch richtig")).toBeUndefined();
    const feld = wurzel.querySelector('input[aria-label="Deine Antwort"]') as HTMLInputElement;
    await act(async () => {
      const setze = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setze.call(feld, "n");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => knopf("Prüfen").click());
    await act(async () => knopf("War doch richtig").click());
    expect(a.eintippenKorrigieren).toHaveBeenCalledWith("S", "K1");
    expect(wurzel.querySelector('[data-testid="getippt"]')?.textContent).toBe("Richtig.");
    // The button is gone, the round goes on with a Good.
    expect(knopf("War doch richtig")).toBeUndefined();
    await taste(" ");
    expect(a.bewerten).not.toHaveBeenCalled();
  });

  it("shows the question, turns the card with space and rates it with a key", async () => {
    const a = api(runde([SCHNELL]));
    await zeige(<Wiederholen api={a} />);
    expect(text()).toContain("Wie lautet die Formel für „Leitfähigkeit“?");
    expect(text()).toContain("Drude · Formel");
    expect(text()).not.toContain("freie Elektronen");
    expect(text()).toContain("Und wann gilt sie?");
    expect(wurzel.querySelector(".katex")).toBeNull();

    await taste(" ");
    expect(text()).toContain("Und wann gilt sie?");
    expect(text()).toContain("freie Elektronen");
    expect(text()).toContain("kurze Stoßzeit");
    expect(text()).toContain("Nicht die effektive Masse vergessen");
    expect(wurzel.querySelector(".katex")).not.toBeNull();
    expect(a.bewerten).not.toHaveBeenCalled();

    await taste("3");
    expect(a.bewerten).toHaveBeenCalledWith("S", "K1", 3);
  });

  it("ends a round with three counts and what caught, and the card shows its stage (UI6)", async () => {
    const wirkung: SitzungsWirkung = { karten: 4, haelt_tage: 21, gewusst: 2, muehe: 1, nicht_gewusst: 1, hakte: ["Drude", "Hall"] };
    const a = api(runde([{ ...MC, stichworte_zuerst: true }]), wirkung);
    await zeige(<Wiederholen api={a} />);
    expect(text()).toContain("Multiple Choice");
    expect(text()).toContain("erst Stichworte");
    await act(async () => knopf("Beenden").click());
    expect(wurzel.querySelector('[data-testid="zahlen"]')?.textContent).toBe("2 gewusst · 1 mit Mühe · 1 nicht gewusst");
    expect(wurzel.querySelector('[data-testid="hakte"]')?.textContent).toBe("Hakte bei: Drude, Hall");
    expect(text()).not.toMatch(/Punkte|Serie|überfällig/i);
  });

  it("ends a finished round with one sentence about the effect, without points or streaks", async () => {
    const a = api(runde([SCHNELL], { rueckstand: true }));
    await zeige(<Wiederholen api={a} />);
    await taste(" ");
    await taste("2");
    expect(a.beenden).toHaveBeenCalledWith("S");
    expect(wurzel.querySelector('[data-testid="wirkung"]')?.textContent).toBe("Das hält jetzt rund 3 Wochen.");
    expect(text()).toContain("Der Rest verteilt sich auf die nächsten Tage.");
    expect(text()).not.toMatch(/gelernt|Punkte|Serie|überfällig/i);
    await taste("Escape");
    expect(geheZu).toHaveBeenCalledWith("heute");
  });

  it("brings a failed card back in the same round", async () => {
    const a = api(runde([SCHNELL]));
    await zeige(<Wiederholen api={a} />);
    await taste(" ");
    await taste("1");
    expect(a.bewerten).toHaveBeenLastCalledWith("S", "K1", 1);
    expect(a.beenden).not.toHaveBeenCalled();
    expect(knopf("Antwort zeigen")).toBeTruthy();
  });

  it("says when a card comes without options, and a failed one returns as multiple choice", async () => {
    const frei = { ...SCHNELL, ohne_optionen: true };
    const a = api(runde([frei]));
    a.bewerten.mockImplementationOnce((async () => MC) as never);
    await zeige(<Wiederholen api={a} />);
    expect(wurzel.querySelector('[data-testid="ohne-optionen"]')).not.toBeNull();
    await taste(" ");
    await taste("1");
    expect(wurzel.querySelector('[data-testid="ohne-optionen"]')).toBeNull();
    expect(wurzel.querySelector('[data-testid="frage"]')?.textContent).toContain("Was gilt für");
    expect(knopf("Weiß ich nicht")).toBeTruthy();
  });

  it("Esc leaves without a review for the card on the table", async () => {
    const a = api(runde([SCHNELL]), null);
    await zeige(<Wiederholen api={a} />);
    await taste(" ");
    await taste("Escape");
    expect(a.bewerten).not.toHaveBeenCalled();
    expect(a.beenden).toHaveBeenCalledTimes(1);
    expect(geheZu).toHaveBeenCalledWith("heute");
  });

  it("closes the round when another view takes over", async () => {
    const a = api(runde([SCHNELL]));
    await zeige(<Wiederholen api={a} />);
    await act(async () => root!.unmount());
    root = null;
    expect(a.beenden).toHaveBeenCalledTimes(1);
  });

  it("asks for own words before the options and grades from the answer", async () => {
    const a = api(runde([MC]));
    await zeige(<Wiederholen api={a} />);
    expect(text()).not.toContain("Erstens");
    const feld = wurzel.querySelector("textarea")!;
    expect(document.activeElement).toBe(feld);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(feld, "Dichte");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(text()).toContain("Erst eigene Stichworte, dann die Optionen");
    await act(async () => knopf("Zu den Optionen").click());
    expect(text()).toContain("Erstens");
    expect(text()).toContain("Deine Stichworte: Dichte");
    expect(text()).not.toContain("Erst eigene Stichworte, dann die Optionen");

    // Without a choice space does nothing, the digit means the place on screen.
    await taste(" ");
    expect(a.mc).not.toHaveBeenCalled();
    await taste("2");
    await taste(" ");
    expect(a.mc).toHaveBeenCalledWith("S", "K2", { stichworte: "Dichte", weiss_nicht: false, gewaehlt: [0] });
    expect(a.bewerten).not.toHaveBeenCalled();
    expect(text()).toContain("richtig");
    expect(text()).toContain("Weil es so ist.");
    expect(text()).toContain("Quelle: Beispiel");

    await taste(" ");
    expect(wurzel.querySelector('[data-testid="wirkung"]')).not.toBeNull();
  });

  it("takes „Weiß ich nicht“ as a valid answer", async () => {
    const a = api(runde([MC]));
    await zeige(<Wiederholen api={a} />);
    await act(async () => knopf("Weiß ich nicht").click());
    await taste("1");
    await taste(" ");
    expect(a.mc).toHaveBeenCalledWith("S", "K2", { stichworte: "", weiss_nicht: true, gewaehlt: [2] });
    expect(text()).toContain("falsch gewählt");
  });

  it("frames options in color with ✓ and ✗ on evaluation (FB-MC-FARBE)", async () => {
    const a = api(runde([MC]));
    await zeige(<Wiederholen api={a} />);
    await act(async () => knopf("Weiß ich nicht").click());

    // In "optionen" phase: no colored frames, no ✓/✗ symbols
    const vorher = [...wurzel.querySelectorAll<HTMLButtonElement>("button.karte-option")];
    expect(vorher).toHaveLength(3);
    for (const b of vorher) {
      expect(b.classList.contains("richtig")).toBe(false);
      expect(b.classList.contains("falsch")).toBe(false);
      expect(b.querySelector(".karte-option-symbol")).toBeNull();
    }

    // Select option 1 (index 2: "Drittens", incorrect) and evaluate
    await taste("1");
    await taste(" ");

    // In "ergebnis" phase:
    // Option 1: index 2, chosen, false -> class "falsch", symbol "✗", badge "falsch gewählt"
    // Option 2: index 0, unchosen, right -> class "richtig", symbol "✓", badge "richtig, nicht gewählt"
    // Option 3: index 1, unchosen, false -> neutral (no class, no symbol, no badge)
    const nachher = [...wurzel.querySelectorAll<HTMLButtonElement>("button.karte-option")];
    expect(nachher[0].classList.contains("falsch")).toBe(true);
    expect(nachher[0].getAttribute("aria-pressed")).toBe("true");
    expect(nachher[0].querySelector(".karte-option-symbol")?.textContent).toBe("✗");

    expect(nachher[1].classList.contains("richtig")).toBe(true);
    expect(nachher[1].getAttribute("aria-pressed")).toBe("false");
    expect(nachher[1].querySelector(".karte-option-symbol")?.textContent).toBe("✓");

    expect(nachher[2].classList.contains("falsch")).toBe(false);
    expect(nachher[2].classList.contains("richtig")).toBe(false);
    expect(nachher[2].getAttribute("aria-pressed")).toBe("false");
    expect(nachher[2].querySelector(".karte-option-symbol")).toBeNull();

    const badges = [...wurzel.querySelectorAll(".status")].map((s) => s.textContent);
    expect(badges).toEqual(["falsch gewählt", "richtig, nicht gewählt"]);
  });

  it("distinguishes chosen and unchosen correct options in multiple choice (FB-MC-FARBE)", async () => {
    const MC_MEHRFACH: Karte = {
      ...MC,
      id: "K3",
      // Option indices: 2 (Drittens), 0 (Erstens), 1 (Zweitens). Correct are 0 and 2.
      richtig: [0, 2],
    };
    const a = api(runde([MC_MEHRFACH]));
    await zeige(<Wiederholen api={a} />);
    await act(async () => knopf("Weiß ich nicht").click());

    // Choose option 1 (index 2: "Drittens", correct)
    await taste("1");
    // Option 2 (index 0: "Erstens", also correct) remains unchosen.
    // Option 3 (index 1: "Zweitens", false) remains unchosen.
    await taste(" ");

    const optionen = [...wurzel.querySelectorAll<HTMLButtonElement>("button.karte-option")];
    // Option 1: chosen, correct
    expect(optionen[0].classList.contains("richtig")).toBe(true);
    expect(optionen[0].getAttribute("aria-pressed")).toBe("true");
    expect(optionen[0].querySelector(".karte-option-symbol")?.textContent).toBe("✓");

    // Option 2: unchosen, correct
    expect(optionen[1].classList.contains("richtig")).toBe(true);
    expect(optionen[1].getAttribute("aria-pressed")).toBe("false");
    expect(optionen[1].querySelector(".karte-option-symbol")?.textContent).toBe("✓");

    // Option 3: unchosen, false -> neutral
    expect(optionen[2].classList.contains("richtig")).toBe(false);
    expect(optionen[2].classList.contains("falsch")).toBe(false);
    expect(optionen[2].getAttribute("aria-pressed")).toBe("false");
    expect(optionen[2].querySelector(".karte-option-symbol")).toBeNull();

    const badges = [...wurzel.querySelectorAll(".status")].map((s) => s.textContent);
    expect(badges).toEqual(["richtig", "richtig, nicht gewählt"]);
  });

  it("keeps the card and says so when a review cannot be written", async () => {
    const a = api(runde([SCHNELL]));
    a.bewerten.mockRejectedValueOnce("Platte voll");
    await zeige(<Wiederholen api={a} />);
    await taste(" ");
    await taste("3");
    expect(text()).toContain("Nicht gespeichert: Platte voll");
    expect(knopf("Sofort gewusst")).toBeTruthy();
    await taste("3");
    expect(a.beenden).toHaveBeenCalled();
  });

  it("names the grades in plain words and explains each one on hover", async () => {
    const a = api(runde([SCHNELL, MC]));
    await zeige(<Wiederholen api={a} />);
    await taste(" ");
    const gruppe = wurzel.querySelector('[aria-label="Wie gut saß die Antwort?"]')!;
    const knoepfe = [...gruppe.querySelectorAll("button")];
    expect(knoepfe.map((b) => b.textContent)).toEqual(["Wusste ich nicht 1", "Mit Mühe 2", "Sofort gewusst 3"]);
    expect(knoepfe.every((b) => b.title.length > 0)).toBe(true);
    expect(text()).not.toMatch(/Nochmal|Schwer/);
    await act(async () => knopf("Mit Mühe").click());
    expect(a.bewerten).toHaveBeenCalledWith("S", "K1", 2);
  });

  it("shows no empty line when a card has no further task", async () => {
    const a = api(runde([{ ...SCHNELL, auftrag: "" }]));
    await zeige(<Wiederholen api={a} />);
    expect(wurzel.querySelector(".wiederholen-innen > p.gedaempft")).toBeNull();
  });

  it("says calmly when nothing is due and starts no round", async () => {
    const a = api(runde([], { neue_pausiert: true }));
    await zeige(<Wiederholen api={a} />);
    expect(text()).toContain("Heute ist nichts dran.");
    expect(text()).toContain("neue Karten warten bis morgen");
    expect(wurzel.querySelector('[data-testid="wartet-auf-stufe"]')).toBeNull();
    expect(a.starten).not.toHaveBeenCalled();
  });

  it("explains without a number why cards wait for their topic", async () => {
    await zeige(<Wiederholen api={api(runde([], { wartet_auf_stufe: true }))} />);
    const satz = wurzel.querySelector('[data-testid="wartet-auf-stufe"]')?.textContent ?? "";
    // Cards come at every stage since 0.8.5 (K3); only a card without a known topic waits.
    expect(satz).toContain("kein bekanntes Thema");
    expect(satz).not.toContain("Stufe A");
    expect(satz).not.toMatch(/\d/);
  });

  it("says nothing about waiting cards during a round", async () => {
    await zeige(<Wiederholen api={api(runde([SCHNELL], { wartet_auf_stufe: true }))} />);
    expect(wurzel.querySelector('[data-testid="wartet-auf-stufe"]')).toBeNull();
  });
});

describe("Lückentext und „Karte ist schlecht“ (0.8.5, I1)", () => {
  const LUECKE: Karte = { ...SCHNELL, id: "K3", luecke: "$$R_H = \\boxed{\\;?\\;}$$" };

  it("shows the equation with the gap under the question, the back stays the answer", async () => {
    const a = api(runde([LUECKE]));
    await zeige(<Wiederholen api={a} />);
    expect(text()).toContain("Drude · Formel · Lückentext");
    expect(text()).toContain("Wie lautet die Formel für „Leitfähigkeit“?");
    expect(wurzel.querySelector('[data-testid="luecke"] .katex')).not.toBeNull();
    await taste(" ");
    expect(wurzel.querySelector('[data-testid="luecke"]')).not.toBeNull();
    expect(text()).toContain("freie Elektronen");
    await taste("3");
    expect(a.bewerten).toHaveBeenCalledWith("S", "K3", 3);
  });

  it("shows no gap for a card that is no cloze today", async () => {
    await zeige(<Wiederholen api={api(runde([SCHNELL]))} />);
    expect(wurzel.querySelector('[data-testid="luecke"]')).toBeNull();
    expect(text()).not.toContain("Lückentext");
  });

  // Test point 9: eight formula cards, one of them as cloze, with the three buttons.
  it("clicks through eight formula cards, one as cloze", async () => {
    const karten = Array.from({ length: 8 }, (_, i) => (i === 4 ? { ...LUECKE, id: "L" } : { ...SCHNELL, id: `F${i}` }));
    const a = api(runde(karten));
    await zeige(<Wiederholen api={a} />);
    let lueckeGesehen = false;
    for (let i = 0; i < 8; i++) {
      lueckeGesehen ||= wurzel.querySelector('[data-testid="luecke"]') !== null;
      await act(async () => knopf("Antwort zeigen").click());
      await act(async () => knopf(["Mit Mühe", "Sofort gewusst"][i % 2]).click());
      await act(async () => {});
    }
    expect(lueckeGesehen).toBe(true);
    expect(a.bewerten).toHaveBeenCalledTimes(8);
    expect(a.bewerten).toHaveBeenCalledWith("S", "L", 2);
    expect(a.beenden).toHaveBeenCalledWith("S");
    expect(wurzel.querySelector('[data-testid="wirkung"]')).not.toBeNull();
  });

  it("marks a card bad only after inline confirmation, then leaves the round without a review (#1748)", async () => {
    const a = api(runde([SCHNELL, { ...SCHNELL, id: "K9", frage: "Nächste Karte" }]));
    await zeige(<Wiederholen api={a} />);
    await taste(" ");
    await act(async () => knopf("Karte ist schlecht").click());
    expect(a.schlecht).not.toHaveBeenCalled();
    expect(knopf("Wirklich löschen?")).toBeTruthy();
    expect(knopf("Abbrechen")).toBeTruthy();
    await act(async () => knopf("Wirklich löschen?").click());
    await act(async () => {});
    expect(a.schlecht).toHaveBeenCalledWith("S", "K1");
    expect(a.bewerten).not.toHaveBeenCalled();
    expect(text()).toContain("Nächste Karte");
    expect(a.beenden).not.toHaveBeenCalled();
  });

  it("cancels „Karte ist schlecht“ on Abbrechen or Esc without deleting or ending the round (#1748)", async () => {
    const a = api(runde([SCHNELL]));
    await zeige(<Wiederholen api={a} />);
    await taste(" ");
    await act(async () => knopf("Karte ist schlecht").click());
    expect(knopf("Wirklich löschen?")).toBeTruthy();
    await act(async () => knopf("Abbrechen").click());
    expect(a.schlecht).not.toHaveBeenCalled();
    expect(knopf("Karte ist schlecht")).toBeTruthy();

    await act(async () => knopf("Karte ist schlecht").click());
    expect(knopf("Wirklich löschen?")).toBeTruthy();
    await taste("Escape");
    expect(a.schlecht).not.toHaveBeenCalled();
    expect(a.beenden).not.toHaveBeenCalled();
    expect(knopf("Karte ist schlecht")).toBeTruthy();
  });

  it("offers „Karte ist schlecht“ after a multiple choice answer too, and ends with the last card", async () => {
    const a = api(runde([MC]));
    await zeige(<Wiederholen api={a} />);
    await act(async () => knopf("Weiß ich nicht").click());
    await taste("1");
    await taste(" ");
    await act(async () => knopf("Karte ist schlecht").click());
    await act(async () => knopf("Wirklich löschen?").click());
    await act(async () => {});
    expect(a.schlecht).toHaveBeenCalledWith("S", "K2");
    expect(a.beenden).toHaveBeenCalledWith("S");
  });

  it("keeps the card and says so when marking it bad fails", async () => {
    const a = api(runde([SCHNELL]));
    a.schlecht.mockRejectedValueOnce("Platte voll");
    await zeige(<Wiederholen api={a} />);
    await taste(" ");
    await act(async () => knopf("Karte ist schlecht").click());
    await act(async () => knopf("Wirklich löschen?").click());
    await act(async () => {});
    expect(text()).toContain("Platte voll");
    expect(knopf("Karte ist schlecht")).toBeTruthy();
    expect(a.beenden).not.toHaveBeenCalled();
  });
});

describe("Zum Verbessern (0.8.20, S5)", () => {
  // Testpunkt 25: he marks a card while learning and says why; it stays in the round.
  it("marks a card with his sentence, and the round goes on with the same card", async () => {
    const a = api(runde([SCHNELL]));
    await zeige(<Wiederholen api={a} />);
    await taste(" ");
    await act(async () => knopf("Zum Verbessern").click());
    const feld = wurzel.querySelector<HTMLInputElement>('input[aria-label="Was ist an der Karte schlecht?"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, "zu lang");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    // Typing the sentence rates nothing.
    await taste("3");
    expect(a.bewerten).not.toHaveBeenCalled();
    await act(async () => knopf("Merken").click());
    await act(async () => {});
    expect(a.markieren).toHaveBeenCalledWith("S", "K1", "zu lang");
    expect(text()).toContain("Unter „zum Verbessern“ vorgemerkt.");
    expect(a.schlecht).not.toHaveBeenCalled();
    await act(async () => knopf("Sofort gewusst").click());
    expect(a.bewerten).toHaveBeenCalledWith("S", "K1", 3);
  });
});

describe("Bearbeiten", () => {
  async function tippe(wert: string) {
    const feld = wurzel.querySelector<HTMLTextAreaElement>('textarea[aria-label="Formel und Text"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(feld, wert);
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  const editor = () => wurzel.querySelector('[data-testid="karten-editor"]');

  it("opens with E, previews while typing, saves and the round goes on with the new text", async () => {
    const a = api(runde([SCHNELL]));
    await zeige(<Wiederholen api={a} />);
    await taste(" ");
    await taste("e");
    await act(async () => {});
    expect(a.entwurf).toHaveBeenCalledWith("K1");
    expect(editor()).not.toBeNull();
    // The keys of the round rest while the card is open.
    await taste("3");
    expect(a.bewerten).not.toHaveBeenCalled();

    await tippe("$\\sigma_0$ und mehr");
    expect(wurzel.querySelector('[aria-label="Vorschau: Formel und Text"]')?.textContent).toContain("und mehr");
    await taste("s", { ctrlKey: true });
    await act(async () => {});
    expect(a.speichern).toHaveBeenCalledWith("K1", "s1", { titel: "Leitfähigkeit", text: "$\\sigma_0$ und mehr" });
    expect(editor()).toBeNull();
    expect(text()).toContain("Der Lernstand bleibt.");
    expect(text()).toContain("und mehr");

    // Still the same card in the same place of the round.
    await taste("3");
    expect(a.bewerten).toHaveBeenCalledWith("S", "K1", 3);
  });

  it("takes a saved change back with the state of the new file", async () => {
    const a = api(runde([SCHNELL]));
    await zeige(<Wiederholen api={a} />);
    await act(async () => knopf("Bearbeiten").click());
    await act(async () => {});
    await tippe("neu");
    await act(async () => knopf("Speichern").click());
    await act(async () => {});
    await act(async () => knopf("Rückgängig").click());
    await act(async () => {});
    expect(a.speichern).toHaveBeenLastCalledWith("K1", "s2", { titel: "Leitfähigkeit", text: "$\\sigma$" });
    expect(wurzel.querySelector('[data-testid="karte-gespeichert"]')).toBeNull();
  });

  it("does not lose typed text to a single Esc, and Esc does not end the round", async () => {
    const a = api(runde([SCHNELL]));
    await zeige(<Wiederholen api={a} />);
    await taste("e");
    await act(async () => {});
    await taste("Escape");
    expect(editor()).toBeNull();
    expect(a.beenden).not.toHaveBeenCalled();

    await taste("e");
    await act(async () => {});
    await tippe("angefangen");
    await taste("Escape");
    expect(editor()).not.toBeNull();
    expect(text()).toContain("Nicht gespeichert.");
    await taste("Escape");
    expect(editor()).toBeNull();
    expect(a.speichern).not.toHaveBeenCalled();
    expect(a.beenden).not.toHaveBeenCalled();
  });

  it("explains why an imported card stays as it is", async () => {
    const a = api(runde([SCHNELL]));
    a.entwurf.mockResolvedValueOnce({ id: "K1", felder: [], gesperrt: "Diese Karte kommt aus einem Import.", stand: "s" });
    await zeige(<Wiederholen api={a} />);
    await taste("e");
    await act(async () => {});
    expect(wurzel.querySelector('[data-testid="karte-gesperrt"]')?.textContent).toContain("Import");
    expect(knopf("Speichern")).toBeUndefined();
  });

  it("keeps the editor open and says why when saving fails", async () => {
    const a = api(runde([SCHNELL]));
    a.speichern.mockRejectedValueOnce("Die Karte hat sich inzwischen geändert.");
    await zeige(<Wiederholen api={a} />);
    await taste("e");
    await act(async () => {});
    await tippe("neu");
    await act(async () => knopf("Speichern").click());
    await act(async () => {});
    expect(editor()).not.toBeNull();
    expect(text()).toContain("inzwischen geändert");
  });
});

describe("WiederholenZeile", () => {
  it("offers the time and never a number of overdue cards", async () => {
    const a = api(runde([SCHNELL, MC], { minuten: 8, rueckstand: true }));
    await zeige(<WiederholenZeile api={a} />);
    expect(wurzel.textContent).toBe("Wiederholen · ca. 8 Min. Der Rest verteilt sich auf die nächsten Tage.");
    await act(async () => knopf("Wiederholen").click());
    expect(geheZu).toHaveBeenCalledWith("wiederholen");
  });

  it("stays away when nothing is due or the cards cannot be read", async () => {
    await zeige(<WiederholenZeile api={api(runde([]))} />);
    expect(wurzel.textContent).toBe("");
    await act(async () => root!.unmount());
    wurzel.remove();
    const kaputt = api(runde([]));
    kaputt.heute.mockRejectedValue("kaputt");
    await zeige(<WiederholenZeile api={kaputt} />);
    expect(wurzel.textContent).toBe("");
  });
});

describe("Offene Karte für den Tutor (#1716)", () => {
  it("meldet die aktive Karte inkl. Aufdeck-Status und hängt sie im Modus wiederholen an", async () => {
    tauriInvoke.mockClear();
    const a = api(runde([SCHNELL]));
    await zeige(<Wiederholen api={a} />);

    expect(offeneKarte()).toMatchObject({
      id: "K1",
      art: "Formel",
      frage: SCHNELL.frage,
      antwort: SCHNELL.antwort,
      thema_titel: "Drude",
      aufgedeckt: false,
    });

    await tauriFreiApi.frage("Erkläre", { ansicht: "wiederholen", fach: null, blatt: null }, () => {});
    expect(tauriInvoke).toHaveBeenLastCalledWith(
      "tutor_frei_frage",
      expect.objectContaining({
        kontext: expect.objectContaining({
          ansicht: "wiederholen",
          karte: expect.objectContaining({ id: "K1", frage: SCHNELL.frage, aufgedeckt: false }),
        }),
      }),
    );

    await tauriFreiApi.frage("Erkläre", { ansicht: "tutor", fach: null, blatt: null }, () => {});
    const letzterAufruf = tauriInvoke.mock.calls.at(-1) as unknown as [string, { kontext: { karte?: unknown } }];
    expect(letzterAufruf[1].kontext.karte).toBeUndefined();

    await taste(" ");
    expect(offeneKarte()?.aufgedeckt).toBe(true);

    await taste("3");
    await act(async () => {});
    expect(offeneKarte()).toBeNull();
  });
});

describe("Spoiler- und Dialog-Schutz (GR4-04)", () => {
  it("kippt eine Eintippen-Karte nicht per Leertaste ohne Kern-Prüfung auf", async () => {
    const tippKarte = { ...SCHNELL, id: "K-TIPP", eintippen: true };
    const a = api(runde([tippKarte]));
    await zeige(<Wiederholen api={a} />);

    // Fokus aus dem Eingabefeld nehmen, dann Leertaste drücken: Antwort darf nicht aufgehen.
    (document.activeElement as HTMLElement | null)?.blur?.();
    await taste(" ");
    expect(a.eintippen).not.toHaveBeenCalled();
    expect(wurzel.querySelector('input[aria-label="Deine Antwort"]')).not.toBeNull();
    expect(wurzel.textContent).not.toContain("Wusste ich nicht");
  });

  it("ignoriert globale Tasten, solange ein Dialog (obersterDialog) offen ist", async () => {
    const a = api(runde([SCHNELL]));
    await zeige(
      <>
        <Wiederholen api={a} />
        <Dialog label="Test-Dialog" onSchliessen={() => {}}>
          <p>Offener Dialog</p>
        </Dialog>
      </>,
    );

    await taste(" ");
    expect(wurzel.textContent).not.toContain("Wusste ich nicht");
    expect(offeneKarte()?.aufgedeckt).toBe(false);
  });
});

describe("Kalibrierungs-Spiegel (FL5A)", () => {
  it("zeigt die Einordnung nach dem Rundenende und auf der leeren Ansicht", async () => {
    const a = {
      ...api(runde([SCHNELL])),
      kalibrierung: vi.fn(async () => ({
        selbst_quote: 1,
        pruefung_quote: 0.5,
        abweichung: 0.5,
        reviews: 6,
        pruefungen: 1,
        einordnung: "ueberschaetzt" as const,
      })),
    };
    await zeige(<Wiederholen api={a} />);
    await taste(" ");
    await taste("3");
    await act(async () => {});

    expect(a.kalibrierung).toHaveBeenCalledTimes(1);
    expect(wurzel.querySelector('[data-testid="kalibrierung"]')?.textContent).toBe(
      "Kalibrierung: Du schätzt dich bei Karten höher ein als in Probeprüfungen (100 % vs. 50 %, 6 Bewertungen · 1 Probeprüfung).",
    );

    await act(async () => root!.unmount());
    wurzel.remove();
    const leer = {
      ...api(runde([])),
      kalibrierung: vi.fn(async () => ({
        selbst_quote: 0.8,
        pruefung_quote: 0.75,
        abweichung: 0.05,
        reviews: 8,
        pruefungen: 2,
        einordnung: "passend" as const,
      })),
    };
    await zeige(<Wiederholen api={leer} />);
    expect(leer.kalibrierung).toHaveBeenCalledTimes(1);
    expect(wurzel.querySelector('[data-testid="kalibrierung"]')?.textContent).toBe(
      "Kalibrierung: Deine Selbstbewertung passt zu den Probeprüfungen (80 % vs. 75 %, 8 Bewertungen · 2 Probeprüfungen).",
    );
  });

  it("bleibt still bei zu wenig Daten oder ohne Kalibrierungs-API", async () => {
    const wenig = {
      ...api(runde([])),
      kalibrierung: vi.fn(async () => ({
        selbst_quote: 0,
        pruefung_quote: 0,
        abweichung: 0,
        reviews: 2,
        pruefungen: 0,
        einordnung: "zu_wenig_daten" as const,
      })),
    };
    await zeige(<Wiederholen api={wenig} />);
    expect(wurzel.querySelector('[data-testid="kalibrierung"]')).toBeNull();

    await act(async () => root!.unmount());
    wurzel.remove();
    await zeige(<Wiederholen api={api(runde([]))} />);
    expect(wurzel.querySelector('[data-testid="kalibrierung"]')).toBeNull();
  });
});

describe("Prüfpunkte auf der Rückseite (FL5B)", () => {
  const PUNKTE = [
    { text: "Formel exakt", erfuellt: false, pflicht: false, gewicht: 1 },
    { text: "Gültigkeitsbereich", erfuellt: false, pflicht: false, gewicht: 1 },
    { text: "Einheiten geprüft", erfuellt: false, pflicht: false, gewicht: 1 },
  ];

  const MIT_PUNKTEN: Karte = {
    ...SCHNELL,
    id: "KP1",
    antwort: "- Formel exakt\n- Gültigkeitsbereich\n- Einheiten geprüft",
    pruefpunkte: PUNKTE,
  };

  function vorschlagMock(punkte: { erfuellt: boolean }[], alleNote = 3) {
    const anzahl = punkte.filter((p) => p.erfuellt).length;
    if (anzahl === 0) return 1;
    if (anzahl === punkte.length) return alleNote;
    return anzahl / punkte.length >= 0.75 ? 3 : 2;
  }

  it("lässt Karten ohne oder mit nur einem Prüfpunkt exakt unverändert", async () => {
    const nurEiner: Karte = {
      ...SCHNELL,
      id: "KP0",
      pruefpunkte: [PUNKTE[0]],
    };
    const notenvorschlag = vi.fn(async () => 2);
    const a = { ...api(runde([SCHNELL, nurEiner])), notenvorschlag };
    await zeige(<Wiederholen api={a} />);
    await taste(" ");

    expect(wurzel.querySelector('[data-testid="pruefpunkte"]')).toBeNull();
    expect(wurzel.querySelector('[data-testid="pruefpunkte-vorschlag"]')).toBeNull();
    expect(wurzel.querySelector("[data-vorschlag]")).toBeNull();
    expect(wurzel.querySelector('[role="group"][aria-label="Wie gut saß die Antwort?"] [aria-describedby]')).toBeNull();
    expect(notenvorschlag).not.toHaveBeenCalled();

    await taste("3");
    await taste(" ");
    expect(wurzel.querySelector('[data-testid="pruefpunkte"]')).toBeNull();
    expect(wurzel.querySelector('[data-testid="pruefpunkte-vorschlag"]')).toBeNull();
    expect(notenvorschlag).not.toHaveBeenCalled();
  });

  it("zeigt nach dem Aufdecken abhakbare Prüfpunkte, aktualisiert den Notenvorschlag ohne Auto-Submit und bildet 4 auf 3 ab", async () => {
    const notenvorschlag = vi.fn(async (punkte: { erfuellt: boolean }[]) => vorschlagMock(punkte, 4));
    const a = { ...api(runde([MIT_PUNKTEN])), notenvorschlag };
    await zeige(<Wiederholen api={a} />);

    // Vor dem Aufdecken nicht sichtbar.
    expect(wurzel.querySelector('[data-testid="pruefpunkte"]')).toBeNull();

    await taste(" ");
    await act(async () => {});

    const gruppe = wurzel.querySelector('[role="group"][aria-label="Wie gut saß die Antwort?"]')!;
    const bewertungsKnoepfe = [...gruppe.querySelectorAll("button")];
    expect(bewertungsKnoepfe).toHaveLength(3);
    expect(bewertungsKnoepfe.filter((b) => b.classList.contains("primaer"))).toHaveLength(1);
    expect(bewertungsKnoepfe[2].classList.contains("primaer")).toBe(true);

    const boxen = [...wurzel.querySelectorAll<HTMLInputElement>('[data-testid="pruefpunkte"] input[type="checkbox"]')];
    expect(boxen).toHaveLength(3);
    expect(boxen.every((b) => !b.checked)).toBe(true);

    // 0 Häkchen -> Taste 1.
    expect(bewertungsKnoepfe[0].getAttribute("data-vorschlag")).toBe("true");
    expect(bewertungsKnoepfe[0].getAttribute("aria-describedby")).toBe("pruefpunkte-vorschlag");
    expect(bewertungsKnoepfe[1].getAttribute("data-vorschlag")).toBeNull();
    expect(bewertungsKnoepfe[2].getAttribute("data-vorschlag")).toBeNull();
    expect(wurzel.querySelector('[data-testid="pruefpunkte-vorschlag"]')?.textContent).toBe(
      "Vorschlag: Wusste ich nicht (1)",
    );

    // 1 Häkchen -> Taste 2.
    await act(async () => boxen[0].click());
    await act(async () => {});
    expect(bewertungsKnoepfe[0].getAttribute("data-vorschlag")).toBeNull();
    expect(bewertungsKnoepfe[1].getAttribute("data-vorschlag")).toBe("true");
    expect(bewertungsKnoepfe[1].getAttribute("aria-describedby")).toBe("pruefpunkte-vorschlag");
    expect(wurzel.querySelector('[data-testid="pruefpunkte-vorschlag"]')?.textContent).toBe(
      "Vorschlag: Mit Mühe (2)",
    );

    // Alle Häkchen -> Kern-Stufe 4 sauber auf Taste 3 abgebildet.
    await act(async () => boxen[1].click());
    await act(async () => boxen[2].click());
    await act(async () => {});
    expect(bewertungsKnoepfe[2].getAttribute("data-vorschlag")).toBe("true");
    expect(bewertungsKnoepfe[2].getAttribute("aria-describedby")).toBe("pruefpunkte-vorschlag");
    expect(wurzel.querySelector('[data-testid="pruefpunkte-vorschlag"]')?.textContent).toBe(
      "Vorschlag: Sofort gewusst (3)",
    );

    // Kein Auto-Submit: erst der Klick bzw. die Taste bewertet die Karte.
    expect(a.bewerten).not.toHaveBeenCalled();

    // Fokus auf Checkbox lässt Tastaturbedienung intakt; Leertaste bewertet nicht.
    boxen[0].focus();
    await taste(" ");
    expect(a.bewerten).not.toHaveBeenCalled();

    // Nach Bewertung 1 kommt dieselbe Karte zurück: alle Häkchen wieder leer.
    await act(async () => bewertungsKnoepfe[0].click());
    expect(a.bewerten).toHaveBeenCalledWith("S", "KP1", 1);
    await taste(" ");
    await act(async () => {});
    const boxenNeu = [
      ...wurzel.querySelectorAll<HTMLInputElement>('[data-testid="pruefpunkte"] input[type="checkbox"]'),
    ];
    expect(boxenNeu).toHaveLength(3);
    expect(boxenNeu.every((b) => !b.checked)).toBe(true);
    expect(wurzel.querySelector('[data-testid="pruefpunkte-vorschlag"]')?.textContent).toBe(
      "Vorschlag: Wusste ich nicht (1)",
    );
  });

  it("bleibt ohne optionale notenvorschlag-API stabil und blendet Prüfpunkte in der MC-Ergebnisphase aus", async () => {
    const a = api(runde([MIT_PUNKTEN]));
    await zeige(<Wiederholen api={a} />);
    await taste(" ");
    await act(async () => {});
    expect(wurzel.querySelector('[data-testid="pruefpunkte"]')).not.toBeNull();
    expect(wurzel.querySelector('[data-testid="pruefpunkte-vorschlag"]')).toBeNull();
    expect(wurzel.querySelector("[data-vorschlag]")).toBeNull();

    await act(async () => root!.unmount());
    wurzel.remove();

    const mcMitPunkten: Karte = { ...MC, id: "KMP", pruefpunkte: PUNKTE };
    const notenvorschlag = vi.fn(async () => 2);
    const b = { ...api(runde([{ ...mcMitPunkten, stichworte_zuerst: false }])), notenvorschlag };
    await zeige(<Wiederholen api={b} />);
    await act(async () => wurzel.querySelector<HTMLButtonElement>(".karte-option")!.click());
    await act(async () => knopf("Prüfen").click());
    await act(async () => {});
    expect(wurzel.querySelector('[data-testid="pruefpunkte"]')).toBeNull();
    expect(notenvorschlag).not.toHaveBeenCalled();
  });

  it("blockiert Doppel-Bewertung per Klick und Tastatur im selben Tick und während laufender Speicherung (#2681)", async () => {
    let loesen!: () => void;
    let ablehnen!: (grund: Error) => void;
    const k2: Karte = { ...SCHNELL, id: "K2", frage: "Zweite Frage?" };
    const a = api(runde([SCHNELL, k2]));
    a.bewerten
      .mockImplementationOnce(
        () =>
          new Promise<void>((res) => {
            loesen = res;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<void>((_res, rej) => {
            ablehnen = rej;
          }),
      );

    await zeige(<Wiederholen api={a} />);
    await taste(" ");

    const gruppe = wurzel.querySelector('[role="group"][aria-label="Wie gut saß die Antwort?"]')!;
    const gut = knopf("Sofort gewusst");
    const muehe = knopf("Mit Mühe");

    // Zwei synchrone Klicks im selben Tick vor einem Re-Render dürfen nur einmal bewerten.
    await act(async () => {
      gut.click();
      muehe.click();
    });
    expect(a.bewerten).toHaveBeenCalledTimes(1);
    expect(a.bewerten).toHaveBeenCalledWith("S", "K1", 3);
    expect(gruppe.getAttribute("aria-busy")).toBe("true");
    expect(gut.disabled).toBe(true);
    expect(muehe.disabled).toBe(true);

    // Während die Speicherung läuft, bleiben Tastendrücke (1–4, Leertaste, Enter) blockiert.
    for (const k of ["1", "2", "3", "4", " ", "Enter"]) {
      const ev = new KeyboardEvent("keydown", { key: k, cancelable: true });
      await act(async () => {
        window.dispatchEvent(ev);
      });
      expect(ev.defaultPrevented).toBe(true);
    }
    expect(a.bewerten).toHaveBeenCalledTimes(1);

    // Nach Abschluss wechselt es sauber auf K2 (ohne K2 zu überspringen) und gibt den Guard frei.
    await act(async () => {
      loesen();
    });
    await act(async () => {});
    expect(text()).toContain("Zweite Frage?");
    expect(text()).toContain("Antwort zeigen");

    // Auch nach einem Speicherfehler setzt finally den Guard zuverlässig zurück.
    await taste(" ");
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "2", cancelable: true }));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "3", cancelable: true }));
    });
    expect(a.bewerten).toHaveBeenCalledTimes(2);
    expect(knopf("Mit Mühe").disabled).toBe(true);

    await act(async () => {
      ablehnen(new Error("Netzwerkfehler"));
    });
    await act(async () => {});
    expect(text()).toContain("Nicht gespeichert");
    expect(knopf("Mit Mühe").disabled).toBe(false);

    // Erneute Bewertung nach Fehler funktioniert wieder.
    await taste("3");
    expect(a.bewerten).toHaveBeenCalledTimes(3);
    expect(a.bewerten).toHaveBeenLastCalledWith("S", "K2", 3);
  });

  it("ignoriert Wiederholen-Tastaturkürzel in fokussierten Eingabefeldern inkl. contenteditable und .cm-editor (#2681)", async () => {
    const a = api(runde([SCHNELL]));
    await zeige(<Wiederholen api={a} />);
    await taste(" ");

    const eingaben: HTMLElement[] = [];
    const input = document.createElement("input");
    input.type = "text";
    const textarea = document.createElement("textarea");
    const select = document.createElement("select");
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    editable.tabIndex = 0;
    const cmEditor = document.createElement("div");
    cmEditor.className = "cm-editor";
    const cmContent = document.createElement("div");
    cmContent.className = "cm-content";
    cmContent.tabIndex = 0;
    cmEditor.appendChild(cmContent);

    eingaben.push(input, textarea, select, editable, cmContent);
    for (const el of [input, textarea, select, editable, cmEditor]) {
      wurzel.appendChild(el);
    }

    for (const ziel of eingaben) {
      ziel.focus();
      for (const k of ["1", "2", "3", " ", "Enter", "e"]) {
        await act(async () => {
          ziel.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
        });
      }
      expect(a.bewerten).not.toHaveBeenCalled();
      expect(wurzel.querySelector('[data-testid="karten-editor"]')).toBeNull();
    }
  });

  it("räumt Keydown-Listener beim Unmount sauber auf und übersteht offene Speicherung nach Unmount (#2681)", async () => {
    let loesen!: () => void;
    const a = api(runde([SCHNELL, { ...SCHNELL, id: "K2" }]));
    a.bewerten.mockImplementationOnce(
      () =>
        new Promise<void>((res) => {
          loesen = res;
        }),
    );

    const addSpy = vi.spyOn(window, "addEventListener");
    const removeSpy = vi.spyOn(window, "removeEventListener");

    await zeige(<Wiederholen api={a} />);
    await taste(" ");
    await act(async () => {
      knopf("Sofort gewusst").click();
    });
    expect(a.bewerten).toHaveBeenCalledTimes(1);

    const keydownAdds = addSpy.mock.calls.filter(([typ]) => typ === "keydown").length;
    await act(async () => root!.unmount());
    root = null;
    const keydownRemoves = removeSpy.mock.calls.filter(([typ]) => typ === "keydown").length;
    expect(keydownRemoves).toBeGreaterThanOrEqual(keydownAdds);

    // Nach dem Unmount lösen Tasten keine weiteren Aufrufe aus.
    const beendenVorher = a.beenden.mock.calls.length;
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", cancelable: true }));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: " ", cancelable: true }));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    });
    expect(a.bewerten).toHaveBeenCalledTimes(1);
    expect(a.beenden).toHaveBeenCalledTimes(beendenVorher);

    // Offene Speicherung, die erst nach Unmount auflöst, wirft keinen Fehler und navigiert nicht.
    await act(async () => {
      loesen();
    });
    expect(geheZu).not.toHaveBeenCalled();

    addSpy.mockRestore();
    removeSpy.mockRestore();
  });
});

describe("Erst produzieren, Selbstabgleich & Prüfpunkte-Doppelung (FL5-PROD)", () => {
  const PUNKTE = [
    { text: "Formel exakt", erfuellt: false, pflicht: false, gewicht: 1 },
    { text: "Gültigkeitsbereich", erfuellt: false, pflicht: false, gewicht: 1 },
    { text: "Einheiten geprüft", erfuellt: false, pflicht: false, gewicht: 1 },
  ];

  async function setzeText(el: HTMLTextAreaElement, wert: string) {
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setter.call(el, wert);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  function mockAufnahme(transkript: string): Aufnahme {
    const ruhe: AufnahmeZustand = {
      phase: "ruhe",
      besitzer: null,
      stand: null,
      teil: null,
      hinweis: null,
      fehler: null,
    };
    return {
      zustand: () => ruhe,
      abonniere: () => () => {},
      starte: vi.fn(async (_b, onText) => onText(transkript)),
      beende: vi.fn(async () => {}),
      breche: vi.fn(),
      umschalte: vi.fn(async (_b, onText) => onText(transkript)),
      vergissFehler: vi.fn(),
    };
  }

  it("erlaubt direktes Aufdecken ohne Eingabe und zeigt dann keinen leeren Selbstabgleich-Kasten", async () => {
    const a = api(runde([SCHNELL]));
    await zeige(<Wiederholen api={a} />);

    // Kompaktes Eingabefeld ist da, aber nicht fokussiert -> Leertaste deckt direkt auf.
    const feld = wurzel.querySelector<HTMLTextAreaElement>('[data-testid="erst-produzieren-eingabe"]');
    expect(feld).not.toBeNull();
    expect(document.activeElement).not.toBe(feld);

    await taste(" ");
    expect(wurzel.querySelector('[data-testid="erst-produzieren"]')).toBeNull();
    expect(wurzel.querySelector('[data-testid="selbstabgleich"]')).toBeNull();
    expect(wurzel.querySelector('[data-testid="musterloesung"]')).not.toBeNull();
  });

  it("zeigt nach Eingabe + Aufdecken den Selbstabgleich ruhig über der Musterlösung und rendert Formelvorschau", async () => {
    const a = api(runde([SCHNELL]));
    await zeige(<Wiederholen api={a} />);

    const feld = wurzel.querySelector<HTMLTextAreaElement>('[data-testid="erst-produzieren-eingabe"]')!;
    await setzeText(feld, "$\\sigma = ne^2\\tau/m$ bei freien Elektronen");

    // Live-Formelvorschau erscheint bei `$`.
    expect(wurzel.querySelector('[data-testid="erst-produzieren-vorschau"]')).not.toBeNull();

    // Aufdecken per Klick.
    await act(async () => knopf("Antwort zeigen").click());

    const abgleich = wurzel.querySelector('[data-testid="selbstabgleich"]');
    expect(abgleich).not.toBeNull();
    expect(abgleich!.textContent).toContain("Deine Antwort");
    expect(abgleich!.textContent).toContain("bei freien Elektronen");
    expect(wurzel.querySelector('[data-testid="musterloesung"]')?.textContent).toContain("Musterlösung");
  });

  it("schützt Leertaste, Ziffern und E im Eingabefeld und deckt mit Strg+Enter auf", async () => {
    const a = api(runde([SCHNELL]));
    await zeige(<Wiederholen api={a} />);

    const feld = wurzel.querySelector<HTMLTextAreaElement>('[data-testid="erst-produzieren-eingabe"]')!;
    feld.focus();
    await setzeText(feld, "Eigene Antwort 123");

    for (const k of [" ", "Enter", "1", "2", "3", "4", "e"]) {
      await act(async () => {
        feld.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
      });
    }
    // Noch auf der Vorderseite, kein Editor, keine Bewertung.
    expect(wurzel.querySelector('[data-testid="erst-produzieren"]')).not.toBeNull();
    expect(wurzel.querySelector('[data-testid="selbstabgleich"]')).toBeNull();
    expect(wurzel.querySelector('[data-testid="karten-editor"]')).toBeNull();
    expect(a.bewerten).not.toHaveBeenCalled();

    // Strg+Enter deckt direkt aus dem Eingabefeld auf.
    await act(async () => {
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }));
    });
    expect(wurzel.querySelector('[data-testid="erst-produzieren"]')).toBeNull();
    expect(wurzel.querySelector('[data-testid="selbstabgleich"]')?.textContent).toContain("Eigene Antwort 123");
  });

  it("setzt die eigene Eingabe bei der nächsten Karte und bei Wiederholung nach Note 1 sauber zurück", async () => {
    const k2: Karte = { ...SCHNELL, id: "K2", frage: "Zweite Frage?" };
    const a = api(runde([SCHNELL, k2]));
    await zeige(<Wiederholen api={a} />);

    const feld1 = wurzel.querySelector<HTMLTextAreaElement>('[data-testid="erst-produzieren-eingabe"]')!;
    await setzeText(feld1, "Mein erster Versuch");
    await act(async () => knopf("Antwort zeigen").click());
    expect(wurzel.querySelector('[data-testid="selbstabgleich"]')?.textContent).toContain("Mein erster Versuch");

    // Note 1 -> K2 kommt dran, Eingabe muss leer sein.
    await act(async () => knopf("Wusste ich nicht").click());
    const feld2 = wurzel.querySelector<HTMLTextAreaElement>('[data-testid="erst-produzieren-eingabe"]')!;
    expect(feld2.value).toBe("");

    // K2 mit Note 3 bewerten -> K1 kommt wieder zurück, Eingabe ist auch dort leer.
    await taste(" ");
    expect(wurzel.querySelector('[data-testid="selbstabgleich"]')).toBeNull();
    await taste("3");
    const feld1Neu = wurzel.querySelector<HTMLTextAreaElement>('[data-testid="erst-produzieren-eingabe"]')!;
    expect(feld1Neu.value).toBe("");
  });

  it("bindet das Diktat-Mikrofon in das Eingabefeld ein und übernimmt gesprochenen Text in den Selbstabgleich", async () => {
    const a = api(runde([SCHNELL]));
    const aufnahme = mockAufnahme("Leitfähigkeit steigt mit der Stoßzeit");
    await zeige(<Wiederholen api={a} aufnahme={aufnahme} />);

    const mikro = wurzel.querySelector<HTMLButtonElement>('[data-testid="erst-produzieren"] [data-testid="diktat-knopf"]')!;
    expect(mikro).not.toBeNull();

    await act(async () => mikro.click());
    const feld = wurzel.querySelector<HTMLTextAreaElement>('[data-testid="erst-produzieren-eingabe"]')!;
    expect(feld.value).toBe("Leitfähigkeit steigt mit der Stoßzeit");

    await act(async () => knopf("Antwort zeigen").click());
    expect(wurzel.querySelector('[data-testid="selbstabgleich"]')?.textContent).toContain(
      "Leitfähigkeit steigt mit der Stoßzeit",
    );
  });

  it("verhindert doppelte Darstellung von Rückseiten-Listenpunkten und Prüfpunkten", async () => {
    const nurListe: Karte = {
      ...SCHNELL,
      id: "KD1",
      antwort: "- Formel exakt\n- Gültigkeitsbereich\n- Einheiten geprüft",
      pruefpunkte: PUNKTE,
    };
    const mitEinleitung: Karte = {
      ...SCHNELL,
      id: "KD2",
      antwort: "Kernaussage vorweg.\n\n- Formel exakt\n- Gültigkeitsbereich\n- Einheiten geprüft",
      pruefpunkte: PUNKTE,
    };
    const a = api(runde([nurListe, mitEinleitung]));
    await zeige(<Wiederholen api={a} />);

    // Karte 1: reine Liste -> kein doppelter Musterlösungs-Block über den Prüfpunkten.
    await taste(" ");
    expect(wurzel.querySelector('[data-testid="musterloesung"]')).toBeNull();
    expect(wurzel.querySelector('[data-testid="pruefpunkte"]')).not.toBeNull();
    const rueckText1 = wurzel.querySelector(".karte-rueckseite")!.textContent ?? "";
    expect(rueckText1.match(/Formel exakt/g)).toHaveLength(1);
    expect(rueckText1.match(/Gültigkeitsbereich/g)).toHaveLength(1);
    expect(rueckText1.match(/Einheiten geprüft/g)).toHaveLength(1);

    // Karte 2: Einleitung + Liste -> Einleitung bleibt in Musterlösung, Prüfpunkte nur einmal in Checkliste.
    await taste("3");
    await taste(" ");
    expect(wurzel.querySelector('[data-testid="musterloesung"]')?.textContent).toContain("Kernaussage vorweg.");
    const rueckText2 = wurzel.querySelector(".karte-rueckseite")!.textContent ?? "";
    expect(rueckText2.match(/Formel exakt/g)).toHaveLength(1);
    expect(rueckText2.match(/Gültigkeitsbereich/g)).toHaveLength(1);
    expect(rueckText2.match(/Einheiten geprüft/g)).toHaveLength(1);
  });

  it("zeigt Fortschrittsbalken mit ARIA-Attributen und Zähler X / Y während der Sitzung (WIED-STAT)", async () => {
    const k1 = { ...SCHNELL, id: "P1", frage: "Frage 1?" };
    const k2 = { ...SCHNELL, id: "P2", frage: "Frage 2?" };
    const k3 = { ...SCHNELL, id: "P3", frage: "Frage 3?" };
    const a = api(runde([k1, k2, k3]));
    await zeige(<Wiederholen api={a} />);

    const balken = () => wurzel.querySelector<HTMLElement>('[role="progressbar"]');
    const zaehler = () => wurzel.querySelector<HTMLElement>('[data-testid="fortschritt-zaehler"]');

    // Genau ein Fortschrittsbalken und ein Zähler, Start bei 0 / 3.
    expect(wurzel.querySelectorAll('[role="progressbar"]')).toHaveLength(1);
    expect(balken()?.getAttribute("aria-valuenow")).toBe("0");
    expect(balken()?.getAttribute("aria-valuemax")).toBe("100");
    expect(zaehler()?.textContent).toBe("0 / 3");

    // Karte 1 sofort gewusst -> 1 / 3 (33 %).
    await taste(" ");
    await taste("3");
    expect(balken()?.getAttribute("aria-valuenow")).toBe("33");
    expect(zaehler()?.textContent).toBe("1 / 3");

    // Karte 2 nicht gewusst -> kehrt zurück, Fortschritt bleibt ehrlich bei 1 / 3.
    await taste(" ");
    await taste("1");
    expect(balken()?.getAttribute("aria-valuenow")).toBe("33");
    expect(zaehler()?.textContent).toBe("1 / 3");

    // Karte 3 mit Mühe -> 2 / 3 (67 %).
    await taste(" ");
    await taste("2");
    expect(balken()?.getAttribute("aria-valuenow")).toBe("67");
    expect(zaehler()?.textContent).toBe("2 / 3");
  });

  it("bietet am Sitzungsende 1-Klick-Nachrunde genau für Nochmal-/Schwer-Karten und setzt Fortschritt zurück", async () => {
    const k1 = { ...SCHNELL, id: "N1", frage: "Starke Karte?" };
    const k2 = { ...SCHNELL, id: "N2", frage: "Nochmal-Karte?" };
    const k3 = { ...SCHNELL, id: "N3", frage: "Schwere Karte?" };
    const wirkungSchwach: SitzungsWirkung = {
      karten: 3,
      haelt_tage: 14,
      gewusst: 1,
      muehe: 1,
      nicht_gewusst: 1,
      hakte: ["Drude"],
    };
    const wirkungStark: SitzungsWirkung = {
      karten: 2,
      haelt_tage: 21,
      gewusst: 2,
      muehe: 0,
      nicht_gewusst: 0,
      hakte: [],
    };
    const a = api(runde([k1, k2, k3]), wirkungSchwach);
    a.beenden.mockResolvedValueOnce(wirkungSchwach).mockResolvedValueOnce(wirkungStark);
    a.starten.mockResolvedValueOnce("S1").mockResolvedValueOnce("S2");
    await zeige(<Wiederholen api={a} />);

    // k1: 3 (Sofort gewusst), k2: 1 (Wusste ich nicht -> kehrt zurück), k3: 2 (Mit Mühe), k2 Retry: 3.
    await taste(" ");
    await taste("3");
    await taste(" ");
    await taste("1");
    await taste(" ");
    await taste("2");
    await taste(" ");
    await taste("3");

    expect(wurzel.querySelector('[data-testid="wirkung"]')).not.toBeNull();
    expect(wurzel.querySelector('[data-testid="zahlen"]')?.textContent).toBe("1 gewusst · 1 mit Mühe · 1 nicht gewusst");
    expect(wurzel.querySelector('[data-testid="alles-sitzt"]')).toBeNull();

    // Genau ein Primärknopf (D20): Nachrunde für die 2 schwachen Karten (N2, N3).
    const nachrundeKnopf = knopf("Nochmal-Karten direkt üben");
    expect(nachrundeKnopf).toBeTruthy();
    expect(nachrundeKnopf.textContent).toContain("2");
    expect(nachrundeKnopf.classList.contains("primaer")).toBe(true);
    expect(wurzel.querySelectorAll("button.primaer")).toHaveLength(1);

    // 1-Klick startet Nachrunde mit genau N2 und N3 und sauber zurückgesetztem Fortschritt.
    await act(async () => nachrundeKnopf.click());
    await act(async () => {});
    expect(a.starten).toHaveBeenCalledTimes(2);
    expect(wurzel.querySelector('[data-testid="fortschritt-zaehler"]')?.textContent).toBe("Nachrunde · 0 / 2");
    expect(wurzel.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("0");
    expect(wurzel.querySelector('[data-testid="frage"]')?.textContent).toContain("Nochmal-Karte?");

    // N2 sofort gewusst -> 1 / 2, nächste Karte ist N3 (nicht N1!).
    await taste(" ");
    await taste("3");
    expect(a.bewerten).toHaveBeenLastCalledWith("S2", "N2", 3);
    expect(wurzel.querySelector('[data-testid="fortschritt-zaehler"]')?.textContent).toBe("Nachrunde · 1 / 2");
    expect(wurzel.querySelector('[data-testid="frage"]')?.textContent).toContain("Schwere Karte?");

    // N3 sofort gewusst -> Nachrunde fertig ohne schwache Karten: ruhige „Alles sitzt“-Meldung, kein Nachrunde-Knopf.
    await taste(" ");
    await taste("3");
    expect(a.bewerten).toHaveBeenLastCalledWith("S2", "N3", 3);
    expect(wurzel.querySelector('[data-testid="alles-sitzt"]')?.textContent).toContain("Alles sitzt");
    expect(knopf("Nochmal-Karten direkt üben")).toBeUndefined();
    expect(knopf("Zu Heute").classList.contains("primaer")).toBe(true);
  });

  it("zeigt bei fehlerfreier Sitzung eine ruhige „Alles sitzt“-Meldung ohne Nachrunde-Knopf", async () => {
    const a = api(runde([SCHNELL]), { karten: 1, haelt_tage: 21, gewusst: 1, muehe: 0, nicht_gewusst: 0, hakte: [] });
    await zeige(<Wiederholen api={a} />);
    await taste(" ");
    await taste("3");

    expect(wurzel.querySelector('[data-testid="alles-sitzt"]')?.textContent).toContain("Alles sitzt");
    expect(knopf("Nochmal-Karten direkt üben")).toBeUndefined();
    expect(wurzel.querySelectorAll("button.primaer")).toHaveLength(1);
    expect(knopf("Zu Heute").classList.contains("primaer")).toBe(true);
  });

  it("nimmt als schlecht gelöschte Karten nicht in die Nachrunde auf", async () => {
    const k1 = { ...SCHNELL, id: "G1", frage: "Wird gelöscht?" };
    const a = api(runde([k1]), { karten: 1, haelt_tage: 7, gewusst: 0, muehe: 0, nicht_gewusst: 1, hakte: [] });
    await zeige(<Wiederholen api={a} />);

    // Erst Note 1 -> kehrt zurück, dann als schlecht löschen.
    await taste(" ");
    await taste("1");
    await taste(" ");
    await act(async () => knopf("Karte ist schlecht").click());
    await act(async () => knopf("Wirklich löschen?").click());
    await act(async () => {});

    expect(wurzel.querySelector('[data-testid="wirkung"]')).not.toBeNull();
    expect(knopf("Nochmal-Karten direkt üben")).toBeUndefined();
  });
});

