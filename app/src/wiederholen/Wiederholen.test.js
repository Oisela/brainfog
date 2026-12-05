import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { NavigationKontext } from "../layout/navigation";
import { VaultContext } from "../vault";
import { Wiederholen } from "./Wiederholen";
import { WiederholenZeile } from "./WiederholenZeile";
// CodeMirror needs real layout; here a plain field stands in for it.
vi.mock("../notizen/SeitenEditor", () => ({
    default: ({ anfang, bereich, onAendern, }) => _jsx("textarea", { "aria-label": bereich, defaultValue: anfang, onChange: (e) => onAendern(e.target.value) }),
}));
const SCHNELL = {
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
};
const MC = {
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
const ENTWURF = {
    id: "K1",
    felder: [
        { name: "titel", titel: "Titel", wert: "Leitfähigkeit" },
        { name: "text", titel: "Formel und Text", wert: "$\\sigma$" },
    ],
    gesperrt: null,
    stand: "s1",
};
function runde(karten, mehr = {}) {
    return { karten, minuten: 1, neue_pausiert: false, rueckstand: false, wartet_auf_stufe: false, ...mehr };
}
function api(heute, wirkung = { karten: 1, haelt_tage: 21 }) {
    return {
        heute: vi.fn(async () => heute),
        starten: vi.fn(async () => "S"),
        bewerten: vi.fn(async () => { }),
        mc: vi.fn(async (_s, _k, a) => ({
            richtig: a.gewaehlt.includes(0),
            note: a.gewaehlt.includes(0) ? 3 : 1,
        })),
        beenden: vi.fn(async () => wirkung),
        schlecht: vi.fn(async () => { }),
        markieren: vi.fn(async () => { }),
        entwurf: vi.fn(async () => ENTWURF),
        speichern: vi.fn(async (_k, _s, f) => ({
            karte: { ...SCHNELL, antwort: f.text },
            stand: "s2",
        })),
    };
}
let root = null;
let wurzel;
let geheZu;
beforeAll(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
    await act(async () => root?.unmount());
    root = null;
    wurzel.remove();
});
async function zeige(inhalt) {
    wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    root = createRoot(wurzel);
    geheZu = vi.fn();
    const nav = { geheZu };
    const vault = { vault: { root: "/vault" }, wechsle: () => { }, fehler: null };
    await act(async () => root.render(_jsx(VaultContext.Provider, { value: vault, children: _jsx(NavigationKontext.Provider, { value: nav, children: inhalt }) })));
    await act(async () => { });
}
async function taste(key, mods = {}) {
    await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key, cancelable: true, ...mods }));
    });
    await act(async () => { });
}
const text = () => wurzel.textContent ?? "";
const knopf = (name) => [...wurzel.querySelectorAll("button")].find((b) => b.textContent?.startsWith(name));
describe("Wiederholen", () => {
    it("shows the question, turns the card with space and rates it with a key", async () => {
        const a = api(runde([SCHNELL]));
        await zeige(_jsx(Wiederholen, { api: a }));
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
    it("ends a finished round with one sentence about the effect, without numbers of cards", async () => {
        const a = api(runde([SCHNELL], { rueckstand: true }));
        await zeige(_jsx(Wiederholen, { api: a }));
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
        await zeige(_jsx(Wiederholen, { api: a }));
        await taste(" ");
        await taste("1");
        expect(a.bewerten).toHaveBeenLastCalledWith("S", "K1", 1);
        expect(a.beenden).not.toHaveBeenCalled();
        expect(knopf("Antwort zeigen")).toBeTruthy();
    });
    it("says when a card comes without options, and a failed one returns as multiple choice", async () => {
        const frei = { ...SCHNELL, ohne_optionen: true };
        const a = api(runde([frei]));
        a.bewerten.mockImplementationOnce((async () => MC));
        await zeige(_jsx(Wiederholen, { api: a }));
        expect(wurzel.querySelector('[data-testid="ohne-optionen"]')).not.toBeNull();
        await taste(" ");
        await taste("1");
        expect(wurzel.querySelector('[data-testid="ohne-optionen"]')).toBeNull();
        expect(wurzel.querySelector('[data-testid="frage"]')?.textContent).toContain("Was gilt für");
        expect(knopf("Weiß ich nicht")).toBeTruthy();
    });
    it("Esc leaves without a review for the card on the table", async () => {
        const a = api(runde([SCHNELL]), null);
        await zeige(_jsx(Wiederholen, { api: a }));
        await taste(" ");
        await taste("Escape");
        expect(a.bewerten).not.toHaveBeenCalled();
        expect(a.beenden).toHaveBeenCalledTimes(1);
        expect(geheZu).toHaveBeenCalledWith("heute");
    });
    it("closes the round when another view takes over", async () => {
        const a = api(runde([SCHNELL]));
        await zeige(_jsx(Wiederholen, { api: a }));
        await act(async () => root.unmount());
        root = null;
        expect(a.beenden).toHaveBeenCalledTimes(1);
    });
    it("asks for own words before the options and grades from the answer", async () => {
        const a = api(runde([MC]));
        await zeige(_jsx(Wiederholen, { api: a }));
        expect(text()).not.toContain("Erstens");
        const feld = wurzel.querySelector("textarea");
        expect(document.activeElement).toBe(feld);
        await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(feld, "Dichte");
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
        await zeige(_jsx(Wiederholen, { api: a }));
        await act(async () => knopf("Weiß ich nicht").click());
        await taste("1");
        await taste(" ");
        expect(a.mc).toHaveBeenCalledWith("S", "K2", { stichworte: "", weiss_nicht: true, gewaehlt: [2] });
        expect(text()).toContain("falsch gewählt");
    });
    it("frames options in color with ✓ and ✗ on evaluation (FB-MC-FARBE)", async () => {
        const a = api(runde([MC]));
        await zeige(_jsx(Wiederholen, { api: a }));
        await act(async () => knopf("Weiß ich nicht").click());
        // In "optionen" phase: no colored frames, no ✓/✗ symbols
        const vorher = [...wurzel.querySelectorAll("button.karte-option")];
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
        const nachher = [...wurzel.querySelectorAll("button.karte-option")];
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
        const MC_MEHRFACH = {
            ...MC,
            id: "K3",
            // Option indices: 2 (Drittens), 0 (Erstens), 1 (Zweitens). Correct are 0 and 2.
            richtig: [0, 2],
        };
        const a = api(runde([MC_MEHRFACH]));
        await zeige(_jsx(Wiederholen, { api: a }));
        await act(async () => knopf("Weiß ich nicht").click());
        // Choose option 1 (index 2: "Drittens", correct)
        await taste("1");
        // Option 2 (index 0: "Erstens", also correct) remains unchosen.
        // Option 3 (index 1: "Zweitens", false) remains unchosen.
        await taste(" ");
        const optionen = [...wurzel.querySelectorAll("button.karte-option")];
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
        await zeige(_jsx(Wiederholen, { api: a }));
        await taste(" ");
        await taste("3");
        expect(text()).toContain("Nicht gespeichert: Platte voll");
        expect(knopf("Sofort gewusst")).toBeTruthy();
        await taste("3");
        expect(a.beenden).toHaveBeenCalled();
    });
    it("names the grades in plain words and explains each one on hover", async () => {
        const a = api(runde([SCHNELL, MC]));
        await zeige(_jsx(Wiederholen, { api: a }));
        await taste(" ");
        const gruppe = wurzel.querySelector('[role="group"]');
        const knoepfe = [...gruppe.querySelectorAll("button")];
        expect(knoepfe.map((b) => b.textContent)).toEqual(["Wusste ich nicht 1", "Mit Mühe 2", "Sofort gewusst 3"]);
        expect(knoepfe.every((b) => b.title.length > 0)).toBe(true);
        expect(text()).not.toMatch(/Nochmal|Schwer/);
        await act(async () => knopf("Mit Mühe").click());
        expect(a.bewerten).toHaveBeenCalledWith("S", "K1", 2);
    });
    it("shows no empty line when a card has no further task", async () => {
        const a = api(runde([{ ...SCHNELL, auftrag: "" }]));
        await zeige(_jsx(Wiederholen, { api: a }));
        expect(wurzel.querySelector(".wiederholen-innen > p.gedaempft")).toBeNull();
    });
    it("says calmly when nothing is due and starts no round", async () => {
        const a = api(runde([], { neue_pausiert: true }));
        await zeige(_jsx(Wiederholen, { api: a }));
        expect(text()).toContain("Heute ist nichts dran.");
        expect(text()).toContain("neue Karten warten bis morgen");
        expect(wurzel.querySelector('[data-testid="wartet-auf-stufe"]')).toBeNull();
        expect(a.starten).not.toHaveBeenCalled();
    });
    it("explains without a number why cards wait for their topic", async () => {
        await zeige(_jsx(Wiederholen, { api: api(runde([], { wartet_auf_stufe: true })) }));
        const satz = wurzel.querySelector('[data-testid="wartet-auf-stufe"]')?.textContent ?? "";
        // Cards come at every stage since 0.8.5 (K3); only a card without a known topic waits.
        expect(satz).toContain("kein bekanntes Thema");
        expect(satz).not.toContain("Stufe A");
        expect(satz).not.toMatch(/\d/);
    });
    it("says nothing about waiting cards during a round", async () => {
        await zeige(_jsx(Wiederholen, { api: api(runde([SCHNELL], { wartet_auf_stufe: true })) }));
        expect(wurzel.querySelector('[data-testid="wartet-auf-stufe"]')).toBeNull();
    });
});
describe("Lückentext und „Karte ist schlecht“ (0.8.5, I1)", () => {
    const LUECKE = { ...SCHNELL, id: "K3", luecke: "$$R_H = \\boxed{\\;?\\;}$$" };
    it("shows the equation with the gap under the question, the back stays the answer", async () => {
        const a = api(runde([LUECKE]));
        await zeige(_jsx(Wiederholen, { api: a }));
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
        await zeige(_jsx(Wiederholen, { api: api(runde([SCHNELL])) }));
        expect(wurzel.querySelector('[data-testid="luecke"]')).toBeNull();
        expect(text()).not.toContain("Lückentext");
    });
    // Test point 9: eight formula cards, one of them as cloze, with the three buttons.
    it("clicks through eight formula cards, one as cloze", async () => {
        const karten = Array.from({ length: 8 }, (_, i) => (i === 4 ? { ...LUECKE, id: "L" } : { ...SCHNELL, id: `F${i}` }));
        const a = api(runde(karten));
        await zeige(_jsx(Wiederholen, { api: a }));
        let lueckeGesehen = false;
        for (let i = 0; i < 8; i++) {
            lueckeGesehen ||= wurzel.querySelector('[data-testid="luecke"]') !== null;
            await act(async () => knopf("Antwort zeigen").click());
            await act(async () => knopf(["Mit Mühe", "Sofort gewusst"][i % 2]).click());
            await act(async () => { });
        }
        expect(lueckeGesehen).toBe(true);
        expect(a.bewerten).toHaveBeenCalledTimes(8);
        expect(a.bewerten).toHaveBeenCalledWith("S", "L", 2);
        expect(a.beenden).toHaveBeenCalledWith("S");
        expect(wurzel.querySelector('[data-testid="wirkung"]')).not.toBeNull();
    });
    it("marks a card bad: it leaves the round without a review and the next one comes", async () => {
        const a = api(runde([SCHNELL, { ...SCHNELL, id: "K9", frage: "Nächste Karte" }]));
        await zeige(_jsx(Wiederholen, { api: a }));
        await taste(" ");
        await act(async () => knopf("Karte ist schlecht").click());
        await act(async () => { });
        expect(a.schlecht).toHaveBeenCalledWith("S", "K1");
        expect(a.bewerten).not.toHaveBeenCalled();
        expect(text()).toContain("Nächste Karte");
        expect(a.beenden).not.toHaveBeenCalled();
    });
    it("offers „Karte ist schlecht“ after a multiple choice answer too, and ends with the last card", async () => {
        const a = api(runde([MC]));
        await zeige(_jsx(Wiederholen, { api: a }));
        await act(async () => knopf("Weiß ich nicht").click());
        await taste("1");
        await taste(" ");
        await act(async () => knopf("Karte ist schlecht").click());
        await act(async () => { });
        expect(a.schlecht).toHaveBeenCalledWith("S", "K2");
        expect(a.beenden).toHaveBeenCalledWith("S");
    });
    it("keeps the card and says so when marking it bad fails", async () => {
        const a = api(runde([SCHNELL]));
        a.schlecht.mockRejectedValueOnce("Platte voll");
        await zeige(_jsx(Wiederholen, { api: a }));
        await taste(" ");
        await act(async () => knopf("Karte ist schlecht").click());
        await act(async () => { });
        expect(text()).toContain("Platte voll");
        expect(knopf("Karte ist schlecht")).toBeTruthy();
        expect(a.beenden).not.toHaveBeenCalled();
    });
});
describe("Zum Verbessern (0.8.20, S5)", () => {
    // Testpunkt 25: he marks a card while learning and says why; it stays in the round.
    it("marks a card with his sentence, and the round goes on with the same card", async () => {
        const a = api(runde([SCHNELL]));
        await zeige(_jsx(Wiederholen, { api: a }));
        await taste(" ");
        await act(async () => knopf("Zum Verbessern").click());
        const feld = wurzel.querySelector('input[aria-label="Was ist an der Karte schlecht?"]');
        await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(feld, "zu lang");
            feld.dispatchEvent(new Event("input", { bubbles: true }));
        });
        // Typing the sentence rates nothing.
        await taste("3");
        expect(a.bewerten).not.toHaveBeenCalled();
        await act(async () => knopf("Merken").click());
        await act(async () => { });
        expect(a.markieren).toHaveBeenCalledWith("S", "K1", "zu lang");
        expect(text()).toContain("Unter „zum Verbessern“ vorgemerkt.");
        expect(a.schlecht).not.toHaveBeenCalled();
        await act(async () => knopf("Sofort gewusst").click());
        expect(a.bewerten).toHaveBeenCalledWith("S", "K1", 3);
    });
});
describe("Bearbeiten", () => {
    async function tippe(wert) {
        const feld = wurzel.querySelector('textarea[aria-label="Formel und Text"]');
        await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(feld, wert);
            feld.dispatchEvent(new Event("input", { bubbles: true }));
        });
    }
    const editor = () => wurzel.querySelector('[data-testid="karten-editor"]');
    it("opens with E, previews while typing, saves and the round goes on with the new text", async () => {
        const a = api(runde([SCHNELL]));
        await zeige(_jsx(Wiederholen, { api: a }));
        await taste(" ");
        await taste("e");
        await act(async () => { });
        expect(a.entwurf).toHaveBeenCalledWith("K1");
        expect(editor()).not.toBeNull();
        // The keys of the round rest while the card is open.
        await taste("3");
        expect(a.bewerten).not.toHaveBeenCalled();
        await tippe("$\\sigma_0$ und mehr");
        expect(wurzel.querySelector('[aria-label="Vorschau: Formel und Text"]')?.textContent).toContain("und mehr");
        await taste("s", { ctrlKey: true });
        await act(async () => { });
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
        await zeige(_jsx(Wiederholen, { api: a }));
        await act(async () => knopf("Bearbeiten").click());
        await act(async () => { });
        await tippe("neu");
        await act(async () => knopf("Speichern").click());
        await act(async () => { });
        await act(async () => knopf("Rückgängig").click());
        await act(async () => { });
        expect(a.speichern).toHaveBeenLastCalledWith("K1", "s2", { titel: "Leitfähigkeit", text: "$\\sigma$" });
        expect(wurzel.querySelector('[data-testid="karte-gespeichert"]')).toBeNull();
    });
    it("does not lose typed text to a single Esc, and Esc does not end the round", async () => {
        const a = api(runde([SCHNELL]));
        await zeige(_jsx(Wiederholen, { api: a }));
        await taste("e");
        await act(async () => { });
        await taste("Escape");
        expect(editor()).toBeNull();
        expect(a.beenden).not.toHaveBeenCalled();
        await taste("e");
        await act(async () => { });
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
        await zeige(_jsx(Wiederholen, { api: a }));
        await taste("e");
        await act(async () => { });
        expect(wurzel.querySelector('[data-testid="karte-gesperrt"]')?.textContent).toContain("Import");
        expect(knopf("Speichern")).toBeUndefined();
    });
    it("keeps the editor open and says why when saving fails", async () => {
        const a = api(runde([SCHNELL]));
        a.speichern.mockRejectedValueOnce("Die Karte hat sich inzwischen geändert.");
        await zeige(_jsx(Wiederholen, { api: a }));
        await taste("e");
        await act(async () => { });
        await tippe("neu");
        await act(async () => knopf("Speichern").click());
        await act(async () => { });
        expect(editor()).not.toBeNull();
        expect(text()).toContain("inzwischen geändert");
    });
});
describe("WiederholenZeile", () => {
    it("offers the time and never a number of overdue cards", async () => {
        const a = api(runde([SCHNELL, MC], { minuten: 8, rueckstand: true }));
        await zeige(_jsx(WiederholenZeile, { api: a }));
        expect(wurzel.textContent).toBe("Wiederholen · ca. 8 Min. Der Rest verteilt sich auf die nächsten Tage.");
        await act(async () => knopf("Wiederholen").click());
        expect(geheZu).toHaveBeenCalledWith("wiederholen");
    });
    it("stays away when nothing is due or the cards cannot be read", async () => {
        await zeige(_jsx(WiederholenZeile, { api: api(runde([])) }));
        expect(wurzel.textContent).toBe("");
        await act(async () => root.unmount());
        wurzel.remove();
        const kaputt = api(runde([]));
        kaputt.heute.mockRejectedValue("kaputt");
        await zeige(_jsx(WiederholenZeile, { api: kaputt }));
        expect(wurzel.textContent).toBe("");
    });
});
