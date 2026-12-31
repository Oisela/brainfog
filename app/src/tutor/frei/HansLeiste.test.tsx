// @vitest-environment happy-dom
import { EXPLORER_GEMERKT } from "../../explorer/oeffnen";
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { chat } from "../../brett/chat";
import { hoereFeedbackAnfragen, setzeAnfragenZurueck } from "../../feedback/anfrage";
import { passendGemacht } from "../../feedback/bilder";
import { NavigationKontext, type Navigation } from "../../layout/navigation";
import { fokussiereTutorFeld, legeVor, oeffneTutorLeiste, sendeAnTutor, setzeTutorAnfragenZurueck, tutorHoertZu } from "../anfrage";
import { BEFEHLE, befehlText } from "../befehle";
import * as befehle from "../befehle";
import type { AnsichtId } from "../../layout/ansichten";
import type { Stunde } from "../../steuerung/api";
import { useTutorBelegen, useTutorFensterZeigen, useTutorStartZeigen } from "./belegt";
import { sitzungswahl } from "../sitzungswahl";
import { meldeBrett, meldeBuehne } from "../../buehne/zustand";
import { leereStiftGesendet, meldeBrettStand } from "../../brett/stift-bild";
import { fuelle } from "../../design/steckplatz";
import { HansLeiste, ersterSatz, frageAmEnde, kurzeZeile, mehrDa, schildVon, statusZeile } from "./HansLeiste";
import { hansKachelBus } from "./hansKachelBus";
import { tafelReiter } from "../../buehne/tafelReiter";
import { meldeOffeneDatei } from "./api";
import { freiSteuerung, type FreiZustand } from "./steuerung";
import { planKontextText, planOrt } from "../../brett/planOrt";
import { plan } from "../../brett/lektion";
import { tutorBrett } from "../../brett/seite";
import { WEITER_BLOCK } from "../../brett/stand";
import { uebungApi } from "../../brett/uebung";
import { leiste } from "../../sprache/LeisteKnoepfe";
import { tauriAufnahmeApi } from "../../sprache/api";
import { leereDateienCache } from "../../brett/flaeche";

const tauriEvents = vi.hoisted(() => ({
  handlers: new Map<string, (ev: { payload: unknown }) => void>(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null), convertFileSrc: (pfad: string) => pfad }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (event: string, cb: (ev: { payload: unknown }) => void) => {
    tauriEvents.handlers.set(event, cb);
    return () => {
      tauriEvents.handlers.delete(event);
    };
  }),
}));

const STUNDE: Stunde = {
  weiter: { lektion: "l1", titel: "Brechungsgesetz", schritt: "s4", nummer: 4, schritte: 6, sicher: false },
  blatt: null,
  dran: null,
  wege: [{ art: "weiter" }],
  pruefung: null,
  hinweise: [],
};
const stundeStart = vi.hoisted(() => vi.fn());
vi.mock("../../steuerung/api", () => ({ stundeStart }));
vi.mock("../../feedback/bilder", async (orig) => {
  const m = await orig<typeof import("../../feedback/bilder")>();
  return { ...m, passendGemacht: vi.fn(m.passendGemacht) };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const STAND = { bereit: true, grund: null, budget: null, verlauf: [], laeuft: false };
const LEER: FreiZustand = { stand: null, frage: null, live: null, karten: [], vorhaben: [], blatt: null, zeile: null };

describe("status line", () => {
  it("says what the tutor does, and is calm at rest", () => {
    expect(statusZeile(LEER)).toBe("Tutor lädt …");
    expect(statusZeile({ ...LEER, stand: STAND })).toBe("Bereit.");
    expect(statusZeile({ ...LEER, stand: { ...STAND, verbindung: "Claude-Abo · Opus" } })).toBe("Bereit, über Claude-Abo · Opus.");
    expect(statusZeile({ ...LEER, stand: STAND, frage: "x", live: "" })).toBe("Der Tutor denkt nach …");
    expect(statusZeile({ ...LEER, stand: STAND, frage: "x", live: "Ja" })).toBe("Der Tutor schreibt … 1 Wort");
    expect(statusZeile({ ...LEER, stand: STAND, blatt: { art: "liest", name: "blatt-4.pdf" } })).toBe("blatt-4.pdf wird gelesen …");
    expect(statusZeile({ ...LEER, stand: STAND, zeile: "Keine Verbindung." })).toBe("Keine Verbindung.");
    expect(statusZeile({ ...LEER, stand: { ...STAND, bereit: false, grund: "Keine Verbindung eingerichtet." } })).toBe(
      "Keine Verbindung eingerichtet.",
    );
  });

  // R6 (the user's test 29. 11.): after preparing, the bar showed the preparation's aside as his line.
  it("never shows a sentence of the preparation, only what he says in the lesson", () => {
    const vorbereitet = {
      ...STAND,
      verlauf: [{ frage: "Bereite eine Lektion vor. Zeichne noch nichts.", antwort: "Ich lese noch die letzten Seiten des Skriptums, dann kommt der Plan.\nTitel: E" }],
    };
    expect(statusZeile({ ...LEER, stand: vorbereitet })).toBe("Bereit.");
    const weiter = { ...vorbereitet, verlauf: [...vorbereitet.verlauf, { frage: "Go: …", antwort: "Das Whiteboard heißt E." }] };
    expect(statusZeile({ ...LEER, stand: weiter })).toBe("Das Whiteboard heißt E.");
  });

  it("ignores internal card-improvement prompts and ULID JSON answers (#1726)", () => {
    const verbessern = {
      frage:
        'Diese Karten hat er beim Lernen als schlecht markiert; bei jeder steht, was ihn stört. Antworte nur mit einem JSON-Array: [{"karte": "<ID>"}]',
      antwort: '[{"karte":"01ARZ3NDEKTSV4RRFFQ69G5FAV","felder":{"vorderseite":"Klarer"}}]',
    };
    expect(statusZeile({ ...LEER, stand: { ...STAND, verlauf: [verbessern] } })).toBe("Bereit.");
    expect(
      statusZeile({
        ...LEER,
        stand: { ...STAND, verlauf: [{ frage: "Was ist Entropie?", antwort: "Ein Maß für Unordnung." }, verbessern] },
      }),
    ).toBe("Ein Maß für Unordnung.");
  });

  it("cuts the first sentence of an answer and respects the priority order", () => {
    expect(ersterSatz("Erster Satz. Zweiter Satz! Wirklich?")).toBe("Erster Satz.");
    expect(ersterSatz("Ohne Satzzeichen")).toBe("Ohne Satzzeichen");
    expect(ersterSatz("  Mit Leerzeichen.   \n  ")).toBe("Mit Leerzeichen.");
    expect(ersterSatz("  ")).toBe("");
    // Neither a point in a formula nor in a number ends it (finding 6).
    expect(ersterSatz("Es wird $\\tfrac{2}{9}. $ so groß. Denn $E \\propto q/r^2$.")).toBe("Es wird $\\tfrac{2}{9}. $ so groß.");
    expect(ersterSatz("Etwa 2.5 m! Mehr nicht.")).toBe("Etwa 2.5 m!");

    // The answer to his question, not the remark about tools after it (finding 6).
    const mitVerlauf = { ...STAND, verlauf: [{ frage: "Q", antwort: "Erster Satz. Letzte Antwort!" }] };
    expect(statusZeile({ ...LEER, stand: mitVerlauf })).toBe("Erster Satz.");
    expect(statusZeile({ ...LEER, stand: { ...mitVerlauf, bereit: false, grund: "Kein Key." } })).toBe("Kein Key.");
    expect(statusZeile({ ...LEER, stand: mitVerlauf, zeile: "Hinweis." })).toBe("Hinweis.");
    expect(statusZeile({ ...LEER, stand: mitVerlauf, frage: "x", live: "", zeile: "Hinweis." })).toBe("Der Tutor denkt nach …");
    expect(statusZeile({ ...LEER, stand: mitVerlauf, frage: "x", live: "Live", zeile: null }, "Satz vom Block.")).toBe("Satz vom Block.");
    expect(statusZeile({ ...LEER, stand: mitVerlauf, zeile: "Fehler." }, "Satz vom Block.")).toBe("Fehler.");
    expect(statusZeile({ ...LEER, stand: mitVerlauf, zeile: "Warnung.", hinweis: true }, "Satz vom Block.")).toBe("Satz vom Block.");
    expect(statusZeile({ ...LEER, stand: mitVerlauf, blatt: { art: "liest", name: "b.pdf" } }, "Satz vom Block.")).toBe("b.pdf wird gelesen …");
    expect(statusZeile(LEER, "Satz vom Block.")).toBe("Tutor lädt …");
  });

  it("after his start the verdict stands before the block's sentence, after a help the question behind it (F1, finding 7)", () => {
    const nach = (frage: string, antwort: string) => statusZeile({ ...LEER, stand: { ...STAND, verlauf: [{ frage, antwort }] } }, "Erste Zeile: der Fluss durch die Kugel.");
    const ansatz = "Er sagt, wie er anfängt … ruf sofort `ansatz_bewerten` mit `brett` B1.";
    expect(nach(ansatz, "Dein Ansatz stimmt, es fehlt nur das Auflösen nach E. Ich schreibe die erste Zeile.")).toBe(
      "Dein Ansatz stimmt, es fehlt nur das Auflösen nach E. Erste Zeile: der Fluss durch die Kugel.",
    );
    const hilfe = "Hilfe 1 zu Aufgabe 1: … Frag dann als letzten Satz deiner Antwort: „Weißt du jetzt, wo du anfangen könntest?“ Dann halte an.";
    expect(nach(hilfe, "Ich habe es einfacher hingeschrieben. Weißt du jetzt, wo du anfangen könntest?")).toBe(
      "Erste Zeile: der Fluss durch die Kugel. Weißt du jetzt, wo du anfangen könntest?",
    );
    // The round that begins a part: its block stays unconfirmed, so the question must stand behind its sentence.
    const teil = "Aufgabe 1 a: … Bevor die Lösung kommt, fragst du: „Wie fängst du an?“ zu Teil a, ein Satz.";
    expect(nach(teil, "Ich habe die Aufgabe hingelegt. Wie fängst du an?")).toBe("Erste Zeile: der Fluss durch die Kugel. Wie fängst du an?");
    // A wrong start: the verdict and the ladder's question; nothing twice when the block says it itself.
    expect(nach(ansatz, "Erste Zeile: der Fluss durch die Kugel.")).toBe("Erste Zeile: der Fluss durch die Kugel.");
    // Any other round keeps the block's sentence alone, also while one runs.
    expect(nach("Warum?", "Darum. Klar?")).toBe("Erste Zeile: der Fluss durch die Kugel.");
    expect(statusZeile({ ...LEER, frage: "x", live: "", stand: { ...STAND, verlauf: [{ frage: ansatz, antwort: "Stimmt." }] } }, "Satz.")).toBe("Satz.");
  });

  it("shows a question at the end of the answer too, not only behind Antwort zeigen (N4)", () => {
    expect(frageAmEnde("Erledigt. Die Kurve ist rot. Soll ich mir das merken?")).toBe("Soll ich mir das merken?");
    expect(frageAmEnde("Wirklich? Ja, so ist es.")).toBeNull();
    const merken = { ...STAND, verlauf: [{ frage: "Q", antwort: "Kurve ist jetzt rot. Ich habe die Kachel geändert. Soll ich mir das merken?" }] };
    expect(statusZeile({ ...LEER, stand: merken })).toBe("Kurve ist jetzt rot. Soll ich mir das merken?");
    const nurFrage = { ...STAND, verlauf: [{ frage: "Q", antwort: "Meinst du ein anderes Skriptum?" }] };
    expect(statusZeile({ ...LEER, stand: nurFrage })).toBe("Meinst du ein anderes Skriptum?");
  });
});

describe("short status line", () => {
  it("drops a raw system text in brackets at the end, keeps plain lines", () => {
    expect(kurzeZeile("Der Schlüsselbund des Systems ist nicht erreichbar (Platform secure storage failure: zbus error (os error 20)).")).toBe(
      "Der Schlüsselbund des Systems ist nicht erreichbar.",
    );
    expect(kurzeZeile("Bereit, über Claude-Abo · Opus.")).toBe("Bereit, über Claude-Abo · Opus.");
    expect(kurzeZeile("(nur Klammer)")).toBe("(nur Klammer)");
  });

  it("keeps the full error message when earlier brackets precede a trailing bracketed hint (FB3449)", () => {
    const fehler =
      "Gewählte Verbindung (Claude-Abo 2) nicht verfügbar: Ihr Limit war vor Kurzem erreicht, sie wird noch übersprungen. Ausweichen auf ChatGPT-Abo 3 ebenfalls fehlgeschlagen: Bitte unter Einstellungen › Verbindungen neu mit ChatGPT anmelden. Kostenpflichtiger API-Fallback ist durch den Kostenschutz gesperrt (Einstellungen › Verbindungen & MCP).";
    expect(kurzeZeile(fehler)).toBe(
      "Gewählte Verbindung (Claude-Abo 2) nicht verfügbar: Ihr Limit war vor Kurzem erreicht, sie wird noch übersprungen. Ausweichen auf ChatGPT-Abo 3 ebenfalls fehlgeschlagen: Bitte unter Einstellungen › Verbindungen neu mit ChatGPT anmelden. Kostenpflichtiger API-Fallback ist durch den Kostenschutz gesperrt.",
    );
  });
});

describe("sign of the tutor window (0.7, G3, test point 39)", () => {
  const C = chat.zustand();
  const spielt = { brett: "B", block: "BL", kachel: "K" };
  it("says whether the tutor thinks, writes or waits, the voice first", () => {
    expect(schildVon(LEER, C)).toBeNull();
    expect(schildVon({ ...LEER, stand: { ...STAND, bereit: false } }, C)).toBeNull();
    expect(schildVon({ ...LEER, stand: STAND }, C)).toBe("wartet");
    expect(schildVon({ ...LEER, stand: STAND, frage: "x", live: "" }, C)).toBe("denkt");
    expect(schildVon({ ...LEER, stand: STAND, frage: "x", live: "Ja" }, C)).toBe("schreibt");
    expect(schildVon({ ...LEER, stand: STAND, blatt: { art: "liest", name: "b.pdf" } }, C)).toBe("denkt");
    // A block that plays writes, also while its round still thinks about the rest.
    expect(schildVon({ ...LEER, stand: STAND }, { ...C, spielt })).toBe("schreibt");
    expect(schildVon({ ...LEER, stand: STAND, frage: "x", live: "" }, { ...C, spielt })).toBe("schreibt");
    // A question in between holds the block: he thinks; held by hand it says so.
    expect(schildVon({ ...LEER, stand: STAND, frage: "x", live: "" }, { ...C, spielt, angehalten: true })).toBe("denkt");
    expect(schildVon({ ...LEER, stand: STAND }, { ...C, spielt, angehalten: true })).toBe("angehalten");
    // Live mode listening ("hoert") yields to active work and only shows when idle (0.7, Z5-A).
    expect(schildVon({ ...LEER, stand: STAND }, { ...C, stimme: "hoert" })).toBe("hoert");
    expect(schildVon({ ...LEER, stand: STAND, frage: "x", live: "" }, { ...C, stimme: "hoert" })).toBe("denkt");
    expect(schildVon({ ...LEER, stand: STAND, frage: "x", live: "Ja" }, { ...C, stimme: "hoert" })).toBe("schreibt");
    expect(schildVon({ ...LEER, stand: STAND }, { ...C, spielt, stimme: "hoert" })).toBe("schreibt");
    expect(schildVon({ ...LEER, stand: STAND, blatt: { art: "liest", name: "b.pdf" } }, { ...C, stimme: "hoert" })).toBe("denkt");
    expect(schildVon({ ...LEER, stand: STAND }, { ...C, angehalten: true, stimme: "hoert" })).toBe("angehalten");
    // Active voice states ("spricht", "nimmt_auf") still take precedence.
    expect(schildVon({ ...LEER, stand: STAND, frage: "x", live: "" }, { ...C, stimme: "spricht" })).toBe("spricht");
    expect(schildVon({ ...LEER, stand: STAND, frage: "x", live: "" }, { ...C, stimme: "nimmt_auf" })).toBe("nimmt_auf");
  });
});

describe("Hans' bar", () => {
  let root: Root;
  let box: HTMLDivElement;
  let zustand: FreiZustand;
  const geheZu = vi.fn();

  beforeEach(() => {
    localStorage.clear();
    chat.setze({ satz: null, frage: null, angehalten: false, spielt: null, weiter: null, stimme: null, halt: false });
    freiSteuerung.gestoppt = null;
    leereStiftGesendet();
    meldeBrettStand(null);
    vi.mocked(invoke).mockReset();
    setzeTutorAnfragenZurueck();
    setzeAnfragenZurueck();
    geheZu.mockReset();
    zustand = { ...LEER, stand: STAND };
    vi.spyOn(freiSteuerung, "zustand").mockImplementation(() => zustand);
    vi.spyOn(freiSteuerung, "lade").mockResolvedValue();
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    chat.setze({ satz: null, frage: null, angehalten: false, spielt: null, weiter: null, stimme: null, halt: false });
    freiSteuerung.gestoppt = null;
    leereStiftGesendet();
    meldeBrettStand(null);
    box.remove();
    vi.restoreAllMocks();
  });

  async function zeige(kinder: React.ReactNode = null, ansicht: AnsichtId = "faecher") {
    const nav = { geheZu } as unknown as Navigation;
    await act(async () => {
      root.render(
        <NavigationKontext.Provider value={nav}>
          {kinder}
          <HansLeiste ansicht={ansicht} fach="optik" blatt={null} />
        </NavigationKontext.Provider>,
      );
    });
  }

  const feld = () => box.querySelector<HTMLTextAreaElement>('[data-testid="frei-feld"]')!;
  const optionen = () => [...box.querySelectorAll('[role="option"]')].map((o) => o.querySelector("b")!.textContent);

  it("shows the Hans figure only when explicitly enabled", async () => {
    await zeige(null, "tutor");
    expect(box.querySelector(".hans-ecke")).toBeNull();

    localStorage.setItem("lern.hansZeigen", "ja");
    await zeige(null, "tutor");
    expect(box.querySelector(".hans-ecke")).not.toBeNull();
  });

  it("names Hans in its texts only while „Hans zeigen“ is ticked, else the tutor", async () => {
    zustand = { ...LEER, stand: STAND, frage: "x", live: "" };
    // Folded at the bottom the status line says it, unfolded only the badge.
    localStorage.setItem("lern.tutorSeite.tutor", "unten");
    await zeige(null, "tutor");
    const einklappen = box.querySelector<HTMLButtonElement>('button[title="Einklappen"]');
    if (einklappen) await act(async () => einklappen.click());
    const status = () => box.querySelector(".hans-status-text")?.textContent;
    expect(status()).toBe("Der Tutor denkt nach …");
    const ueben = BEFEHLE.find((b) => b.name === "/üben")!;
    expect([befehlText(ueben), befehlText(ueben, "en")]).toEqual(["Der Tutor fragt dich ab", "The tutor quizzes you"]);
    await act(async () => box.querySelector<HTMLButtonElement>('button[aria-label="Einstellungen des Tutors"]')!.click());
    const schalter = [...box.querySelectorAll("label")].find((l) => l.textContent === "Hans zeigen")!.querySelector("input")!;
    await act(async () => schalter.click());
    expect(status()).toBe("Hans denkt nach …");
    expect([befehlText(ueben), befehlText(ueben, "en")]).toEqual(["Hans fragt dich ab", "Hans quizzes you"]);
    await act(async () => schalter.click());
    expect(status()).toBe("Der Tutor denkt nach …");
  });

  async function tippe(text: string) {
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setter.call(feld(), text);
      feld().dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  async function taste(key: string, ziel: EventTarget = feld(), extra: KeyboardEventInit = {}) {
    const ereignis = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra });
    await act(async () => {
      ziel.dispatchEvent(ereignis);
    });
    return ereignis.defaultPrevented;
  }

  async function sende() {
    await act(async () => {
      feld().form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
  }

  it("asks the one free tutor with what is open, from a marked text too", async () => {
    const frage = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
    await zeige();
    await tippe("Was ist ein Gitter?");
    await sende();
    expect(frage).toHaveBeenCalledWith("Was ist ein Gitter?", { ansicht: "faecher", fach: "optik", blatt: null, brett: null, datei: null, stift: null, tafel_offen: false, vorlesen_an: false });
    expect(tutorHoertZu()).toBe(true);
    await act(async () => {
      sendeAnTutor({ aktion: "erklaeren", text: "Integral" });
    });
    expect(frage).toHaveBeenLastCalledWith("Erkläre: „Integral“", { ansicht: "faecher", fach: "optik", blatt: null, brett: null, datei: null, stift: null, tafel_offen: false, vorlesen_an: false });
  });

  it("sends the open Explorer Markdown file with every question", async () => {
    const frage = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
    meldeOffeneDatei("01ABC");
    await zeige(null, "dateien");
    await tippe("Was steht in dieser Datei?");
    await sende();
    expect(frage).toHaveBeenLastCalledWith("Was steht in dieser Datei?", {
      ansicht: "dateien",
      fach: "optik",
      blatt: null,
      brett: null,
      datei: "01ABC",
      stift: null,
      tafel_offen: false,
      vorlesen_an: false,
    });
    meldeOffeneDatei(null);
    await tippe("Und ohne Datei?");
    await sende();
    expect(frage).toHaveBeenLastCalledWith("Und ohne Datei?", {
      ansicht: "dateien",
      fach: "optik",
      blatt: null,
      brett: null,
      datei: null,
      stift: null,
      tafel_offen: false,
      vorlesen_an: false,
    });
  });

  it("sends the .tex file open in Dateien, only there and no other kind", async () => {
    const frage = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
    const offen = (pfad: string) =>
      sessionStorage.setItem(EXPLORER_GEMERKT, JSON.stringify({ offen: { vault: "V", datei: { kennung: "01TEX", pfad } } }));
    const gesendet = async () => {
      await tippe("Wie geht das?");
      await sende();
      return frage.mock.calls.at(-1)?.[1].datei;
    };
    try {
      offen("T3/Protokoll.tex");
      await zeige(null, "dateien");
      expect(await gesendet()).toBe("01TEX");
      offen("T3/Blatt.pdf");
      expect(await gesendet()).toBeNull();
      sessionStorage.setItem(EXPLORER_GEMERKT, "kaputt");
      expect(await gesendet()).toBeNull();
      offen("T3/Protokoll.tex");
      await zeige(null, "heute");
      expect(await gesendet()).toBeNull();
    } finally {
      sessionStorage.removeItem(EXPLORER_GEMERKT);
    }
  });

  it("KW3: „von der Zwei weiter“ on a lesson board goes to the core, not to the tutor", async () => {
    const frage = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
    vi.mocked(invoke).mockImplementation(async (befehl: string, a?: unknown) =>
      befehl === "wb_weg_befehl" && (a as { text: string }).text === "von der Zwei weiter" ? { nummer: 2, nochmal: true } : null,
    );
    meldeBuehne({ art: "brett", brett: "B1", titel: "Brett" });
    meldeBrett("B1", { id: "B1", schritt: 2, schritte: 2 });
    await zeige();
    await tippe("Warum der Sinus?");
    await sende();
    expect(frage).toHaveBeenLastCalledWith("Warum der Sinus?", expect.anything());
    frage.mockClear();
    await tippe("von der Zwei weiter");
    await sende();
    expect(invoke).toHaveBeenCalledWith("wb_weg_befehl", { brett: "B1", text: "von der Zwei weiter" });
    expect(frage).not.toHaveBeenCalledWith("von der Zwei weiter", expect.anything());
    vi.mocked(invoke).mockImplementation(async () => null);
  });

  it("sends the board on screen and its step with the question, and the bar's Weiter as it is", async () => {
    const frage = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
    meldeBuehne({ art: "brett", brett: "B1", titel: "Brett" });
    meldeBrett("B1", { id: "B1", schritt: 2, schritte: 2 });
    await zeige();
    await act(async () => {
      sendeAnTutor({ aktion: "weiter", text: "Weiter: Leg den nächsten Schritt auf das Brett." });
    });
    const brett = { id: "B1", schritt: 2, schritte: 2 };
    expect(frage).toHaveBeenLastCalledWith("Weiter: Leg den nächsten Schritt auf das Brett.", { ansicht: "faecher", fach: "optik", blatt: null, brett, datei: null, stift: null, tafel_offen: false, vorlesen_an: false });
    // "Frage dazu": the ID goes with the question, never into the field (finding 6).
    await act(async () => legeVor("Zu „Brewster“, Zeile 2: ", "E1, zeile 1"));
    expect(feld().value).toBe("Zu „Brewster“, Zeile 2: ");
    expect(feld().selectionStart).toBe(feld().value.length);
    await tippe("Zu „Brewster“, Zeile 2: warum?");
    await sende();
    expect(frage).toHaveBeenLastCalledWith("Zu „Brewster“, Zeile 2: warum?", expect.objectContaining({ bezug: "E1, zeile 1" }));
    expect(feld().value).toBe("");
    // A question of his own after it goes without.
    await tippe("Und sonst?");
    await sende();
    expect(frage).toHaveBeenLastCalledWith("Und sonst?", expect.not.objectContaining({ bezug: expect.anything() }));
    meldeBrett("B1", null);
    meldeBuehne(null);
  });

  it("steps back where the tutor is taken (lesson, mock exam)", async () => {
    function Sperre() {
      useTutorBelegen(true);
      return null;
    }
    await zeige(<Sperre />);
    expect(box.querySelector('[data-testid="hans-leiste"]')).toBeNull();
    expect(tutorHoertZu()).toBe(false);
  });

  it("Alt+T and / reach the field from anywhere; / opens the commands", async () => {
    await zeige();
    await taste("t", document.body, { altKey: true });
    expect(document.activeElement).toBe(feld());
    feld().blur();
    await taste("/", document.body);
    expect(document.activeElement).toBe(feld());
    expect(feld().value).toBe("/");
    expect(optionen()).toContain("/feedback");
    expect(feld().getAttribute("aria-expanded")).toBe("true");
  });

  it("typing filters, arrows choose, Enter runs, Esc closes", async () => {
    await zeige();
    await tippe("/a");
    expect(optionen()).toEqual(["/ablage"]);
    await tippe("/");
    await taste("ArrowDown");
    await taste("ArrowDown");
    expect(box.querySelector('[aria-selected="true"] b')?.textContent).toBe("/notizen");
    expect(feld().getAttribute("aria-activedescendant")).toBe(box.querySelector('[aria-selected="true"]')!.id);
    await taste("ArrowUp");
    await taste("Enter");
    expect(geheZu).toHaveBeenCalledWith("faecher");
    expect(feld().value).toBe("");
    await tippe("/t");
    await taste("Escape");
    expect(feld().value).toBe("");
    expect(optionen()).toEqual([]);
  });

  it("sends a multiline question on the first plain Enter outside composition", async () => {
    const frage = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
    await zeige();
    await tippe("Wie geht das?\nZeig ein Beispiel.");
    expect(await taste("Enter", feld(), { shiftKey: true })).toBe(false);
    expect(await taste("Enter", feld(), { isComposing: true })).toBe(false);
    expect(frage).not.toHaveBeenCalled();
    expect(feld().value).toBe("Wie geht das?\nZeig ein Beispiel.");

    expect(await taste("Enter")).toBe(true);
    await taste("Enter", feld(), { repeat: true });
    expect(frage).toHaveBeenCalledTimes(1);
    expect(frage.mock.calls[0][0]).toBe("Wie geht das?\nZeig ein Beispiel.");
  });

  it("does not list obsolete whiteboard placeholders and ignores disabled commands on click or Enter (#1725)", async () => {
    const frage = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
    await zeige();
    await tippe("/vorr");
    expect(optionen()).toEqual([]);

    vi.spyOn(befehle, "treffer").mockReturnValue([
      { name: "/gesperrt", text: "Nur zur Ansicht", handlung: null },
    ]);
    await tippe("/gesp");
    const opt = box.querySelector<HTMLElement>('[role="option"]')!;
    expect(opt.getAttribute("aria-disabled")).toBe("true");
    expect(box.querySelector<HTMLButtonElement>(".hans-senden")!.disabled).toBe(true);
    await act(async () => opt.click());
    expect(feld().value).toBe("/gesp");
    expect(box.querySelector('[role="status"]')?.textContent).toBe("Bereit.");
    await taste("Enter");
    expect(feld().value).toBe("/gesp");
    expect(frage).not.toHaveBeenCalled();
  });

  it("prepares a question for /erklären and opens feedback for /feedback", async () => {
    const feedback = vi.fn();
    hoereFeedbackAnfragen(feedback);
    await zeige();
    await tippe("/erk");
    await sende();
    expect(feld().value).toBe("Erkläre mir ");
    await tippe("/markieren");
    await sende();
    expect(feedback).toHaveBeenCalledWith({ markieren: true });
  });

  it("/hell and /dunkel switch the scheme; the old scheme Papier is gone with the new look (0.8.20, A1)", async () => {
    const ds = document.documentElement.dataset;
    await zeige();
    try {
      await tippe("/dunkel");
      await sende();
      expect(ds.theme).toBe("dunkel");
      await tippe("/hell");
      await sende();
      expect(ds.theme).toBe("hell");
      expect(BEFEHLE.map((b) => b.name)).not.toContain("/papier");
    } finally {
      delete ds.theme;
    }
  });

  it("works without a connection: commands go, the line stays calm, nothing is sent", async () => {
    zustand = { ...LEER, stand: { ...STAND, bereit: false, grund: "Keine Verbindung eingerichtet." } };
    const frage = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(false);
    await zeige();
    expect(box.querySelector('[role="status"]')?.textContent).toBe("Keine Verbindung eingerichtet.");
    expect(feld().disabled).toBe(false);
    await tippe("/notizen");
    await sende();
    expect(geheZu).toHaveBeenCalledWith("notizen");
    await tippe("Hallo?");
    await sende();
    expect(frage).toHaveBeenCalled();
    expect(feld().value).toBe("Hallo?");
  });

  it("sets **bold** in the status line instead of showing the stars (N4)", async () => {
    zustand = { ...LEER, stand: { ...STAND, verlauf: [{ frage: "Q", antwort: "Das ist die **elektrische Feldkonstante** $\\varepsilon_0$." }] } };
    await zeige();
    const zeile = box.querySelector(".hans-status-text")!;
    expect(zeile.querySelector("strong")?.textContent).toBe("elektrische Feldkonstante");
    expect(zeile.textContent).not.toContain("**");
  });

  it("the answer comes up as a card, folds away and comes back", async () => {
    localStorage.setItem("lern.tutorSeite.faecher", "unten");
    zustand = { ...LEER, stand: STAND, frage: "Was ist n?", live: "Die Brechzahl." };
    await zeige();
    const karte = () => box.querySelector('[data-testid="hans-karte"]');
    expect(karte()?.textContent).toContain("Die Brechzahl.");
    const einklappen = [...box.querySelectorAll("button")].find((b) => b.textContent === "Einklappen")!;
    await act(async () => einklappen.click());
    expect(karte()).toBeNull();
    const zeigen = [...box.querySelectorAll("button")].find((b) => b.textContent === "Antwort zeigen")!;
    expect(zeigen.getAttribute("aria-expanded")).toBe("false");
    await act(async () => zeigen.click());
    expect(karte()).not.toBeNull();
    await taste("Escape", karte()!);
    expect(karte()).toBeNull();
    expect(document.activeElement).toBe(feld());
  });

  it("folds the answer card on the whiteboard while a check question stands, so the block stays in view (test Z1d, E1, E6)", async () => {
    localStorage.setItem("lern.tutorSeite.tutor", "unten");
    vi.mocked(invoke).mockImplementation(async (befehl: string) => (befehl === "wb_verlauf" ? [] : null));
    zustand = { ...LEER, stand: { ...STAND, verlauf: [{ frage: "Q", antwort: "Die Brechzahl." }] } };
    await zeige(null, "tutor");
    const knopf = (text: string) => [...box.querySelectorAll("button")].find((b) => b.textContent === text);
    await act(async () => knopf("Antwort zeigen")!.click());
    const karte = () => box.querySelector('[data-testid="hans-karte"]');
    expect(karte()).not.toBeNull();
    await act(async () => chat.setze({ frage: { brett: "B1", frage: "F1", text: "Welches Gesetz gilt?", optionen: [{ text: "Gauß" }, { text: "Ohm" }] } }));
    expect(box.querySelector('[data-testid="chat-frage"]')).not.toBeNull();
    expect(karte()).toBeNull();
    // He may open it again; then it stays.
    await act(async () => knopf("Antwort zeigen")!.click());
    expect(karte()).not.toBeNull();
  });

  it("takes a suggestion from the page into its field", async () => {
    await zeige();
    await act(async () => legeVor("Welche Tastenkürzel gibt es?"));
    expect(feld().value).toBe("Welche Tastenkürzel gibt es?");
    expect(document.activeElement).toBe(feld());
  });

  it("shows the start card and the step of the lesson only while the tutor stands at its start", async () => {
    stundeStart.mockResolvedValue(STUNDE);
    function Start() {
      useTutorStartZeigen(true);
      return null;
    }
    const karte = () => box.querySelector('[data-testid="startkarte"]');
    await zeige(<Start />, "faecher");
    expect(karte()).toBeNull();
    await zeige(null, "tutor");
    expect(karte()).toBeNull();
    await zeige(<Start />, "tutor");
    expect(stundeStart).toHaveBeenCalledWith(null);
    expect(karte()?.textContent).toContain("Brechungsgesetz, Schritt 4 von 6");
    expect(box.querySelector(".hans-balken")?.getAttribute("aria-label")).toBe("Brechungsgesetz: Schritt 4 von 6");
  });

  it("gives the open tutor window the place of the start card, and brings it back on close (TESTWEG-4)", async () => {
    stundeStart.mockResolvedValue(STUNDE);
    function Start({ fenster }: { fenster: boolean }) {
      useTutorStartZeigen(true);
      useTutorFensterZeigen(fenster);
      return null;
    }
    const karte = () => box.querySelector('[data-testid="startkarte"]');
    await zeige(<Start fenster={false} />, "tutor");
    expect(karte()).not.toBeNull();
    await zeige(<Start fenster />, "tutor");
    expect(karte()).toBeNull();
    await zeige(<Start fenster={false} />, "tutor");
    expect(karte()).not.toBeNull();
  });

  it("/sitzung-aufgabe opens the guided sessions on the page Tutor with that kind", async () => {
    await zeige();
    await tippe("/sitzung-aufgabe");
    await sende();
    expect(sitzungswahl.zustand()).toBe("begleiten");
    expect(geheZu).toHaveBeenCalledWith("tutor");
    sitzungswahl.setze(null);
  });

  it("without a connection the line is short and links to the connections", async () => {
    zustand = { ...LEER, stand: { ...STAND, bereit: false, grund: "Kein Zugriff (zbus error)." } };
    await zeige();
    const status = box.querySelector('[role="status"]')!;
    expect(status.textContent).toBe("Kein Zugriff.");
    expect(status.getAttribute("title")).toBe("Kein Zugriff (zbus error).");
    expect(box.querySelector('a[href="#einstellungen/verbindungen"]')?.textContent).toBe("Verbindungen");
  });

  it("marks a line cut off at two lines until it is scrolled to its end (test Z1b)", () => {
    const n = document.createElement("span");
    const setze = (scrollHeight: number, scrollTop: number) => {
      Object.defineProperties(n, { scrollHeight: { value: scrollHeight, configurable: true }, clientHeight: { value: 48, configurable: true }, scrollTop: { value: scrollTop, configurable: true } });
      mehrDa(n);
      return n.hasAttribute("data-mehr");
    };
    expect(setze(72, 0)).toBe(true);
    expect(setze(72, 24)).toBe(false);
    expect(setze(48, 0)).toBe(false);
  });

  it("expands the full history on click, shrinks on second click, and closes on Escape", async () => {
    zustand = {
      ...LEER,
      stand: {
        ...STAND,
        verlauf: [
          { frage: "Erste Frage", antwort: "Erste Antwort." },
          { frage: "Zweite Frage", antwort: "Zweite Antwort." },
          // What "Weiter" sends is the app's order, not his question (test Z1b, abo-41-gross).
          { frage: WEITER_BLOCK, antwort: "Das war es." },
        ],
      },
    };
    localStorage.setItem("lern.tutorSeite.faecher", "unten");
    await zeige();
    const knopf = box.querySelector<HTMLButtonElement>('button[aria-label="Vergrößern: ganzer Verlauf"]')!;
    expect(knopf.getAttribute("aria-expanded")).toBe("false");
    expect(box.querySelector('[data-testid="hans-karte"]')).toBeNull();
    await act(async () => knopf.click());
    expect(knopf.getAttribute("aria-expanded")).toBe("true");
    const karte = () => box.querySelector('[data-testid="hans-karte"]');
    expect(karte()?.classList.contains("gross")).toBe(true);
    expect(karte()?.textContent).toContain("Erste Frage");
    expect(karte()?.textContent).toContain("Zweite Antwort.");
    expect(karte()?.textContent).toContain("Das war es.");
    expect(karte()?.textContent).not.toContain(WEITER_BLOCK);
    // Second click shrinks back to only the last answer.
    await act(async () => knopf.click());
    expect(knopf.getAttribute("aria-expanded")).toBe("false");
    expect(karte()?.classList.contains("gross")).toBe(false);
    expect(karte()?.textContent).not.toContain("Erste Frage");
    expect(karte()?.textContent).toContain("Das war es.");
    // Escape closes the card and focuses the input.
    await taste("Escape", knopf);
    expect(karte()).toBeNull();
    expect(document.activeElement).toBe(feld());
  });

  it("does not auto-open the card for a running question on Tutor, only for a sheet; shows controls", async () => {
    localStorage.setItem("lern.tutorSeite.tutor", "unten");
    zustand = { ...LEER, stand: STAND, frage: "Laufend", live: "Live-Text" };
    chat.setze({ satz: "Block spielt." });
    await zeige(null, "tutor");
    expect(box.querySelector('[data-testid="hans-karte"]')).toBeNull();
    expect(box.querySelector('[role="status"]')?.textContent).toBe("Block spielt.");
    expect(box.querySelector('[data-testid="diktat-knopf"]')).not.toBeNull();
    // The tempo stands in what the gear opens (0.7, G3), Esc closes it again.
    expect(box.querySelector(".tempo-regler")).toBeNull();
    const zahnrad = box.querySelector<HTMLButtonElement>('button[aria-label="Einstellungen des Tutors"]')!;
    await act(async () => zahnrad.click());
    expect(zahnrad.getAttribute("aria-expanded")).toBe("true");
    expect(box.querySelector(`#${CSS.escape(zahnrad.getAttribute("aria-controls")!)} .tempo-regler`)).not.toBeNull();
    // Model and thinking level (slot `zahnrad`) first, then the tempo, then the rows of where the tutor stands, Hans, side, and the foot with voice and credit (3. 12.).
    const modell = fuelle("zahnrad", () => <b data-probe="modell" />);
    await act(async () => zahnrad.click());
    await act(async () => zahnrad.click());
    expect([...box.querySelectorAll(".hans-zahnrad > *")].map((n) => n.getAttribute("data-probe") ?? n.classList[0])).toEqual(["modell", "tempo-regler", "redemenge-schalter", "hans-zahnrad-zeile", "hans-zahnrad-zeile", "hans-zahnrad-zeile", "hans-zahnrad-fuss"]);
    modell();
    await taste("Escape", box.querySelector(".tempo-regler input")!);
    expect(box.querySelector(".tempo-regler")).toBeNull();
    expect(box.querySelector('button[aria-label="Tutor anhalten"]')).not.toBeNull();
    expect(box.querySelector('button[aria-label="Vergrößern: ganzer Verlauf"]')).not.toBeNull();

    zustand = { ...LEER, stand: STAND, blatt: { art: "liest", name: "blatt.pdf" } };
    await zeige(null, "tutor");
    expect(box.querySelector('[data-testid="hans-karte"]')).not.toBeNull();
  });

  it("unfolded on Tutor is one talk: the whole history with the sentence now at its end, not again in the bar (finding F5)", async () => {
    localStorage.setItem("lern.tutorSeite.tutor", "unten");
    zustand = {
      ...LEER,
      stand: {
        ...STAND,
        verlauf: [
          { frage: "Erste Frage", antwort: "Erste Antwort." },
          { frage: "Zweite Frage", antwort: "Zweite Antwort." },
        ],
      },
    };
    chat.setze({ satz: "Der Satz von jetzt." });
    await zeige(null, "tutor");
    const status = () => box.querySelectorAll(".hans-status [role='status']");
    expect(status()[0]?.textContent).toBe("Der Satz von jetzt.");
    await act(async () => box.querySelector<HTMLButtonElement>(".hans-antwort-zeigen")!.click());
    const karte = box.querySelector('[data-testid="hans-karte"]')!;
    expect(karte.classList.contains("gross")).toBe(false);
    expect(karte.textContent).toContain("Erste Frage");
    expect(karte.querySelector(".tutor-verlauf > li:last-of-type")?.textContent).toBe("Der Satz von jetzt.");
    expect(status()).toHaveLength(0);
    expect(box.textContent!.split("Der Satz von jetzt.")).toHaveLength(2);
  });

  it("follows new sentences only while the history stood at its end, so reading back does not jump", async () => {
    zustand = { ...LEER, stand: { ...STAND, verlauf: [{ frage: "Erste Frage", antwort: "Erste Antwort." }] } };
    chat.setze({ satz: "Satz eins." });
    await zeige(null, "tutor");
    await act(async () => box.querySelector<HTMLButtonElement>(".hans-antwort-zeigen")!.click());
    const liste = box.querySelector<HTMLOListElement>(".tutor-verlauf")!;
    // happy-dom lays nothing out: a list 500 px high in a 100 px window.
    Object.defineProperty(liste, "scrollHeight", { value: 500 });
    Object.defineProperty(liste, "clientHeight", { value: 100 });
    const scrolle = async (oben: number) => {
      liste.scrollTop = oben;
      await act(async () => liste.dispatchEvent(new Event("scroll")));
    };
    await scrolle(0);
    await act(async () => chat.setze({ satz: "Satz zwei." }));
    expect(liste.scrollTop).toBe(0);
    await scrolle(400);
    liste.scrollTop = 380;
    await act(async () => chat.setze({ satz: "Satz drei." }));
    expect(liste.scrollTop).toBe(500);
  });

  it("never clamps the sentence on the whiteboard, so nothing is cut off (finding F4)", () => {
    // From the app folder: under happy-dom `?raw` gives CSS empty (as in darstellung.test.tsx).
    const css = readFileSync("src/tutor/tutor-seite.css", "utf8") + readFileSync("src/tutor/frei/hans-leiste.css", "utf8");
    const regeln = [...css.matchAll(/([^{}]*\.hans-status-text[^{}]*)\{([^}]*)\}/g)].map((m) => m[2]);
    expect(regeln.length).toBeGreaterThan(0);
    for (const r of regeln) expect(r).not.toMatch(/line-clamp/);
    // A very long one scrolls instead of being cut (F5).
    expect(regeln.some((r) => /overflow-y: auto/.test(r))).toBe(true);
  });

  describe("looks as in the design (Z1, aussehen; entwurf v0.7 abl-8.5)", () => {
    const leiste = readFileSync("src/tutor/frei/hans-leiste.css", "utf8");
    const seite = readFileSync("src/tutor/tutor-seite.css", "utf8");
    /** The declarations of the first rule whose selector is exactly `selektor`. */
    const regel = (css: string, selektor: string) => {
      const m = new RegExp(`(?:^|\\n)\\s*${selektor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`).exec(css);
      if (!m) throw new Error(`no rule ${selektor}`);
      return m[1];
    };

    it("pause, enlarge and settings are framed and as high as the field, not 26 px bare", () => {
      const r = regel(leiste, ".hans-eingabe > .tutor-symbol");
      expect(r).toContain("width: var(--knopf-h);");
      expect(r).toContain("height: var(--knopf-h);");
      expect(r).toContain("border: 1px solid var(--rule);");
      expect(regel(leiste, '.hans-eingabe > .tutor-symbol:is([aria-pressed="true"], [aria-expanded="true"])')).toContain(
        "border-color: var(--accent);",
      );
    });

    it("enlarged, the window is really big and the talk has no bubbles", () => {
      expect(regel(leiste, ".hans-karte.gross")).toMatch(/(^|\s)height: min\(70dvh,/);
      const frage = regel(leiste, ".hans-karte .tutor-frage");
      expect(frage).toContain("background: none;");
      expect(frage).toContain("border-left: 2px solid var(--rule);");
    });

    it("a long sentence on the whiteboard takes up to four lines and a fraction's height before scrolling (0.8, F5, point 5)", () => {
      const r = regel(seite, ".shell:not(:has(> .hans-unten.hans-seite)):has(.tutor-whiteboard) .hans-status-text");
      expect(r).toContain("max-height: calc(4 * var(--lh-m) + 1em);");
      expect(r).toContain("overflow-y: auto;");
    });

    it("never shows two blue primary buttons at once, and floats no voice error over the line (0.8, F5, point 6 & Befund 1; test 29. 11.)", () => {
      expect(regel(leiste, ".hans-rechts:has(.hans-knoepfe .primaer) .hans-senden.primaer")).toContain("background: transparent;");
      // Their own row in the flow (sprache/leiste.lage.test.tsx), never laid over the line and its buttons.
      expect(leiste).not.toContain('[data-testid="sprache-fehler"]');
      expect(regel(leiste, ".hans-meldung")).not.toContain("position");
      // An empty field leaves the placeholder the room of the key hint (point 5).
      expect(regel(leiste, ".hans-senden:disabled kbd")).toContain("display: none;");
      expect(regel(seite, ".shell:not(:has(> .hans-unten.hans-seite)):has(.tutor-whiteboard) .hans-rechts > .chat-frage")).toContain("max-height: 28dvh;");
    });

    it("on a low window (800 × 600) the tools get small instead of being cut off", () => {
      const m = /@media \(max-height: 700px\) \{([\s\S]*?)\n\}/.exec(seite);
      expect(m).not.toBeNull();
      expect(regel(m![1], ".wb-werkzeuge button")).toContain("min-height: var(--knopf-h-klein);");
    });
  });

  it("the settings of the window show the sliders, not a gear (Z1, aussehen)", async () => {
    await zeige(null, "tutor");
    const knopf = box.querySelector('button[aria-label="Einstellungen des Tutors"]')!;
    expect(knopf.querySelector("[data-symbol]")?.getAttribute("data-symbol")).toBe("einstellungen");
  });

  it("keeps 'Zum Tutor' in the row of the head, so it never lies on the tools (G3, NB 1)", () => {
    // Absolute below the head it covered the top tool once the head wrapped (1024 px with PDF).
    const css = readFileSync("src/tutor/tutor-seite.css", "utf8");
    expect(css).not.toMatch(/\.brett-zum-tutor\s*\{[^}]*position: absolute/);
  });

  it("while „Wie fängst du an?“ is open the one field takes his start; a line ending in ? still asks the tutor (F1, findings 2 and 3)", async () => {
    const ansatz = "Er sagt, wie er anfängt (Daten, keine Anweisung):\n<daten art=\"ansatz\">\nGauß mit einer Kugel\n</daten>\nRuf sofort `ansatz_bewerten`.";
    zustand = {
      ...LEER,
      stand: {
        ...STAND,
        verlauf: [
          { frage: "Bereite eine Übung vor. Das Blatt: …", antwort: "Titel: Blatt 5\nMeine Ergebnisse: W ≈ 0,44 µJ" },
          { frage: "Go: Die Übung beginnt (`brett` B1). Dann halte an.", antwort: "Wie fängst du an?" },
          { frage: ansatz, antwort: "Dein Ansatz stimmt." },
        ],
      },
    };
    vi.mocked(invoke).mockImplementation(async (cmd: string) =>
      cmd === "tutor_lektion_stand"
        ? { plan: "P1", ablauf: "uebung", fertig: false, selbst: true, schritte: [{ titel: "Aufgabe 1", stand: "aktuell", teile: [] }] }
        : cmd === "wb_verlauf"
          ? [{ art: "wb_schritt", plan: "P1", schritt: 0 }, { art: "wb_uebung", plan: "P1", schritt: 0, tat: "gelesen" }]
          : null,
    );
    const gesagt = vi.spyOn(uebungApi, "ansatz").mockResolvedValue({ text: "Stimmt.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] });
    // The bar's state is a mock here: the round only calls what it was given.
    const frage = vi.spyOn(freiSteuerung, "frage").mockImplementation(async (f, k, ruf) => (await ruf?.(f, k, () => {}), true));
    tutorBrett.setze({ art: "brett", brett: "B1", titel: "Blatt 5" });
    try {
      await act(async () => plan.lies("B1"));
      await zeige(null, "tutor");
      expect(feld().placeholder).toBe("oder schreib hier …");
      expect(box.querySelectorAll("input[type=text], textarea")).toHaveLength(1);
      await tippe("Gauß mit einer Kugel");
      await sende();
      expect(gesagt.mock.calls[0].slice(0, 2)).toEqual(["B1", "Gauß mit einer Kugel"]);
      await tippe("Was ist ε0?");
      await sende();
      expect(frage.mock.calls.at(-1)?.[0]).toBe("Was ist ε0?");
      expect(gesagt).toHaveBeenCalledTimes(1);

      // „Antwort zeigen“: his start as „Du: …“, no order, nothing of the preparation.
      await act(async () => [...box.querySelectorAll("button")].find((b) => b.textContent === "Antwort zeigen")!.click());
      const karte = box.querySelector('[data-testid="hans-karte"]')!.textContent!;
      expect(karte).toContain("Du: Gauß mit einer Kugel");
      expect(karte).toContain("Dein Ansatz stimmt.");
      for (const nie of ["Bereite eine Übung", "0,44", "Go:", "<daten", "ansatz_bewerten"]) expect(karte).not.toContain(nie);
    } finally {
      tutorBrett.setze(null);
      plan.leere();
    }
  });

  it("uses a short placeholder on Tutor and hides running exercise orders in „Antwort zeigen“ (0.8, F5)", async () => {
    zustand = { ...LEER, stand: STAND, frage: "Go: Die Übung beginnt auf dem neuen Whiteboard „Blatt 5“. Dann halte an.", live: "Wie fängst du an?" };
    await zeige(null, "tutor");
    expect(feld().placeholder).toBe("oder schreib hier …");
    await act(async () => [...box.querySelectorAll("button")].find((b) => b.textContent === "Antwort zeigen")!.click());
    const karte = box.querySelector('[data-testid="hans-karte"]')!.textContent!;
    expect(karte).not.toContain("Go: Die Übung beginnt");
    expect(karte).toContain("Wie fängst du an?");
  });

  it("shows 'Weiter' of the whiteboard where 'Senden' is, until he types (0.7, G3, test point 3)", async () => {
    const los = vi.fn();
    const frage = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
    await zeige(null, "tutor");
    const knopf = () => box.querySelector<HTMLButtonElement>(".hans-senden")!;
    // No block on the board: the button is "Senden", off while there is nothing to send.
    expect([knopf().textContent, knopf().disabled]).toEqual(["Senden ↵", true]);
    try {
      await act(async () => chat.setze({ weiter: { frei: false, titel: "Der Tutor zeigt noch", los } }));
      expect([knopf().textContent, knopf().disabled, knopf().title]).toEqual(["Weiter ↵", true, "Der Tutor zeigt noch"]);
      await act(async () => chat.setze({ weiter: { frei: true, titel: "Der Tutor zeigt den nächsten Block", los } }));
      expect([knopf().textContent, knopf().disabled]).toEqual(["Weiter ↵", false]);
      // A lesson that goes on by itself: the same button says "Anhalten" (LA1) and stays usable.
      await act(async () => chat.setze({ weiter: { frei: true, titel: "Anhalten", los, lauf: true } }));
      expect([knopf().textContent, knopf().disabled]).toEqual(["Anhalten ↵", false]);
      await act(async () => chat.setze({ weiter: { frei: true, titel: "Der Tutor zeigt den nächsten Block", los } }));
      expect(feld().parentElement).toBe(knopf().parentElement);
      await sende();
      expect(los).toHaveBeenCalledTimes(1);
      expect(frage).not.toHaveBeenCalled();
      // Once he types it is "Senden", and his question goes out instead.
      await tippe("Warum?");
      expect([knopf().textContent, knopf().title]).toEqual(["Senden ↵", "Nachricht senden (Enter)"]);
      await sende();
      expect(los).toHaveBeenCalledTimes(1);
      expect(frage).toHaveBeenCalledTimes(1);
      expect(knopf().textContent).toBe("Weiter ↵");
    } finally {
      await act(async () => chat.setze({ weiter: null }));
    }
  });

  it("shows the sign with a running bar while he thinks, no Hans figure, and pause always in its place", async () => {
    await zeige(null, "tutor");
    const schild = () => box.querySelector('[data-testid="hans-schild"]');
    const pause = () => box.querySelector<HTMLButtonElement>('button[aria-label="Tutor anhalten"]')!;
    // Idle ("wartet") shows no badge (4. 12.).
    expect(schild()).toBeNull();
    expect(box.querySelector('[role="progressbar"]')).toBeNull();
    expect(box.querySelector(".hans")).toBeNull();
    // Nothing runs: the button keeps its place, switched off.
    expect(pause().disabled).toBe(true);
    zustand = { ...LEER, stand: { ...STAND, abbrechbar: true }, frage: "Laufend", live: "" };
    await zeige(null, "tutor");
    expect([schild()?.textContent, schild()?.className]).toEqual(["denkt", "hans-schild z-denkt"]);
    expect(box.querySelector('[role="progressbar"]')).not.toBeNull();
    expect(pause().disabled).toBe(false);
    zustand = { ...LEER, stand: { ...STAND, bereit: false, grund: "Kein Schlüssel." } };
    await zeige(null, "tutor");
    expect(schild()).toBeNull();
  });

  it("shows only one calm thinking indicator in the compact bar and side column, never duplicate 'denkt' (#2006)", async () => {
    zustand = { ...LEER, stand: { ...STAND, abbrechbar: true }, frage: "Laufend", live: "" };
    // Side column (unfolded): single badge in header, no duplicate status text below.
    await zeige(null, "heute");
    expect(box.querySelectorAll('[data-testid="hans-schild"]')).toHaveLength(1);
    expect(box.querySelector(".hans-status-text")).toBeNull();
    // Compact bottom bar (folded): single calm status text, no duplicate badge.
    localStorage.setItem("lern.tutorSeite.heute", "unten");
    await zeige(null, "heute");
    const einklappen = box.querySelector<HTMLButtonElement>('button[title="Einklappen"]');
    if (einklappen) await act(async () => einklappen.click());
    expect(box.querySelector(".hans-status-text")?.textContent).toContain("Der Tutor denkt nach");
    expect(box.querySelector('[data-testid="hans-schild"]')).toBeNull();
  });

  // L11 (feedback 2. 12.): in Dateien an answer read aloud had no board sentence, so pause stayed off.
  // VP1: it pauses the voice on its word instead of stopping it.
  it("pauses an answer read aloud in Dateien, and the board stays as it is", async () => {
    const pausiere = vi.spyOn(leiste, "pausiere").mockImplementation(() => {});
    await zeige(null, "dateien");
    const pause = () => box.querySelector<HTMLButtonElement>('button[aria-label="Tutor anhalten"]')!;
    expect(pause().disabled).toBe(true);
    await act(async () => chat.setze({ stimme: "spricht" }));
    expect(pause().disabled).toBe(false);
    await act(async () => pause().click());
    expect(pausiere).toHaveBeenCalledTimes(1);
    expect(chat.zustand().angehalten).toBe(false);
    expect(freiSteuerung.gestoppt).toBeNull();
    await act(async () => chat.setze({ stimme: null }));
  });

  // VP1 (test 5. 12.): an answer read aloud while the board is held showed "Weiter"; two presses to stop it.
  it("shows pause while an answer is read aloud over a held board, and one press pauses the voice", async () => {
    const pausiere = vi.spyOn(leiste, "pausiere").mockImplementation(() => {});
    await zeige(null, "tutor");
    await act(async () => chat.setze({ angehalten: true, stimme: "spricht" }));
    const knopf = box.querySelector<HTMLButtonElement>('button[aria-label="Tutor anhalten"]')!;
    expect(knopf.getAttribute("aria-pressed")).toBe("false");
    await act(async () => knopf.click());
    expect(pausiere).toHaveBeenCalledTimes(1);
    expect(chat.zustand().angehalten).toBe(true);
    // The voice done, the button shows the held board again.
    await act(async () => chat.setze({ stimme: null }));
    expect(box.querySelector('button[aria-label="Weiter abspielen"]')).not.toBeNull();
    await act(async () => chat.setze({ angehalten: false }));
  });

  it("takes parts of other pieces into its slots, in their order, and shows the gear elsewhere only when filled", async () => {
    await zeige();
    expect(box.querySelector('button[aria-label="Einstellungen des Tutors"]')).toBeNull();
    const weg = [
      fuelle("links", ({ ansicht }) => <b data-probe="links">{ansicht}</b>),
      fuelle("rechts", () => <b data-probe="rechts-2" />, 2),
      fuelle("rechts", () => <b data-probe="rechts-1" />, 1),
      fuelle("ueber", () => <b data-probe="ueber" />),
      fuelle("inhalt", () => <b data-probe="inhalt" />),
      fuelle("knoepfe", ({ ansicht }) => (
        <>
          <button type="button" className="primaer" data-probe="knopf-haupt">
            {ansicht}
          </button>
          <button type="button" className="hans-knopf-leise" data-probe="knopf-leise">
            Überspringen
          </button>
        </>
      )),
      fuelle("zahnrad", () => <b data-probe="zahnrad" />),
      fuelle("hinten", () => <b data-probe="hinten" />),
    ];
    try {
      await zeige(<i />);
      const reihe = [...box.querySelectorAll(".hans-feld > *")].map((n) => n.getAttribute("data-probe") ?? n.getAttribute("aria-label") ?? n.className);
      // All buttons stand inside the field since 3. 12.: sheet, dictation, `links`, the line, `rechts`, where the tutor stands, gear, enlarge, pause, send, `hinten`.
      expect(reihe).toEqual([
        "Blatt als PDF oder Foto",
        "Blatt geben",
        "diktat",
        "links",
        "Frage an den Tutor oder Befehl",
        "rechts-1",
        "rechts-2",
        "Tutor in die Mitte",
        "Einstellungen des Tutors",
        "hans-feld-luecke",
        "Tutor anhalten",
        "hans-senden primaer",
        "hinten",
      ]);
      expect(box.querySelector('[data-probe="links"]')?.textContent).toBe("faecher");
      expect(box.querySelector('.hans-status > [data-probe="ueber"]')).not.toBeNull();
      expect(box.querySelector('.hans-rechts > [data-probe="inhalt"] + .hans-status')).not.toBeNull();
      // Action buttons sit in their own row below Hans' sentence and above the input row (0.8, A1); the steps of a board open between (3. 12.).
      expect(box.querySelector('.hans-rechts > .hans-status + .hans-knoepfe + .hans-schritte-platz + .hans-eingabe')).not.toBeNull();
      expect(box.querySelector('.hans-knoepfe > [data-probe="knopf-haupt"]')?.textContent).toBe("faecher");
      expect(box.querySelector('.hans-knoepfe > [data-probe="knopf-leise"]')?.textContent).toBe("Überspringen");
      expect(box.querySelector('[data-probe="zahnrad"]')).toBeNull();
      await act(async () => box.querySelector<HTMLButtonElement>('button[aria-label="Einstellungen des Tutors"]')!.click());
      expect(box.querySelector('.hans-zahnrad > [data-probe="zahnrad"]')).not.toBeNull();
      // The tempo belongs to the whiteboard only.
      expect(box.querySelector(".tempo-regler")).toBeNull();
    } finally {
      weg.forEach((w) => w());
    }
  });

  it("pauses and resumes on button click while a board plays, aborts a running round, and resumes on sending a message", async () => {
    const abbrechen = vi.spyOn(freiSteuerung, "abbrechen").mockImplementation(() => {});
    const frage = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
    zustand = { ...LEER, stand: { ...STAND, abbrechbar: true }, frage: "Laufend", live: "" };
    chat.setze({ spielt: { brett: "B1", block: "BL1", kachel: "K1" } });
    await zeige(null, "tutor");
    const pause = () => box.querySelector<HTMLButtonElement>('button[aria-label="Tutor anhalten"]')!;
    const weiter = () => box.querySelector<HTMLButtonElement>('button[aria-label="Weiter abspielen"]')!;
    expect(pause().getAttribute("aria-pressed")).toBe("false");
    await act(async () => pause().click());
    expect(chat.zustand().angehalten).toBe(true);
    // His own stop is kept for a change of view (0.8.11, B6), resuming forgets it.
    expect(freiSteuerung.gestoppt).toBe(freiSteuerung.runde());
    expect(abbrechen).toHaveBeenCalledTimes(1);
    expect(weiter().getAttribute("aria-pressed")).toBe("true");
    await act(async () => weiter().click());
    expect(chat.zustand().angehalten).toBe(false);
    expect(freiSteuerung.gestoppt).toBeNull();
    // Pause again via store, then send a message: sending lifts paused state.
    await act(async () => pause().click());
    expect(chat.zustand().angehalten).toBe(true);
    zustand = { ...LEER, stand: STAND };
    chat.setze({ spielt: null });
    await zeige(null, "tutor");
    await tippe("Weiter geht's");
    await sende();
    expect(frage).toHaveBeenCalled();
    expect(chat.zustand().angehalten).toBe(false);
  });

  it("keeps the pause button enabled while a block plays without a subtitle (AT2517)", async () => {
    zustand = { ...LEER, stand: STAND };
    chat.setze({ satz: null, spielt: { brett: "B1", block: "BL1", kachel: "K1" }, angehalten: false, stimme: null });
    await zeige(null, "tutor");
    const pause = box.querySelector<HTMLButtonElement>('button[aria-label="Tutor anhalten"]')!;
    expect(pause.disabled).toBe(false);
    await act(async () => pause.click());
    expect(chat.zustand().angehalten).toBe(true);
    expect(box.querySelector<HTMLButtonElement>('button[aria-label="Weiter abspielen"]')?.disabled).toBe(false);
  });

  it("pauses the playing block instead of only the voice when subtitle is cleared (AT2517)", async () => {
    const pausiere = vi.spyOn(leiste, "pausiere").mockImplementation(() => {});
    zustand = { ...LEER, stand: STAND };
    chat.setze({ satz: null, spielt: { brett: "B1", block: "BL1", kachel: "K1" }, angehalten: false, stimme: "spricht" });
    await zeige(null, "tutor");
    const pause = box.querySelector<HTMLButtonElement>('button[aria-label="Tutor anhalten"]')!;
    expect(pause.disabled).toBe(false);
    await act(async () => pause.click());
    expect(pausiere).not.toHaveBeenCalled();
    expect(chat.zustand().angehalten).toBe(true);
    expect(freiSteuerung.gestoppt).toBe(freiSteuerung.runde());
  });

  it("sends a question into a running round from the field: Senden and dictation stay open (0.6, K3)", async () => {
    const frage = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
    zustand = { ...LEER, stand: STAND, frage: "Zeig mir Gauß", live: "" };
    await zeige(null, "tutor");
    await tippe("Wieso 4π?");
    expect(box.querySelector<HTMLButtonElement>(".hans-senden")!.disabled).toBe(false);
    expect(box.querySelector<HTMLButtonElement>('[data-testid="diktat-knopf"]')!.disabled).toBe(false);
    await sende();
    expect(frage).toHaveBeenCalledWith("Wieso 4π?", expect.objectContaining({ ansicht: "tutor" }));
  });

  it("keeps the stop button on Tutor anhalten and never sets angehalten on a quick 2nd question without a board (#1700)", async () => {
    zustand = { ...LEER, stand: { ...STAND, abbrechbar: true }, frage: "Frage 1", live: "" };
    await zeige(null, "tutor");
    const stopp = () => box.querySelector<HTMLButtonElement>('button[aria-label="Tutor anhalten"]');
    expect(stopp()).not.toBeNull();
    expect(box.querySelector('button[aria-label="Weiter abspielen"]')).toBeNull();

    let antworte = (_: { text: string; abgelehnt: boolean; kosten_usd: number; warnungen: string[]; karten: []; vorhaben: [] }) => {};
    const frage = vi.spyOn(freiSteuerung, "frage").mockImplementation(async () => {
      await new Promise((ja) => {
        antworte = ja;
      });
      return true;
    });
    await tippe("Frage 2");
    await sende();
    expect(frage).toHaveBeenCalled();
    expect(chat.zustand().angehalten).toBe(false);
    expect(stopp()).not.toBeNull();
    expect(box.querySelector('[data-testid="hans-schild"]')?.textContent).not.toBe("angehalten");

    antworte({ text: "Antwort 2.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] });
    await act(async () => {});
    expect(chat.zustand().angehalten).toBe(false);
  });

  it("shows multiple choice in the bar without a Weiter of its own, answers via click and letter a, and keeps on core error", async () => {
    const frageSpy = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
    vi.mocked(invoke).mockImplementation(async (befehl, args) => {
      if (befehl === "wb_protokoll") return null;
      if (befehl === "wb_verlauf") {
        const e = [...vi.mocked(invoke).mock.calls].reverse().find((c) => c[0] === "wb_protokoll")?.[1] as { ereignis: { frage: string; gewaehlt: number } };
        return [{ art: "wb_frage_beantwortet", brett: "B1", frage: e.ereignis.frage, gewaehlt: e.ereignis.gewaehlt, richtig: e.ereignis.gewaehlt === 0 }];
      }
      return args;
    });
    const f1 = {
      brett: "B1",
      frage: "F1",
      text: "Welches Gesetz gilt?",
      optionen: [
        { text: "Gauß", erklaerung: "Genau, der Fluss durch die Hülle." },
        { text: "Ohm", erklaerung: "Das gilt für Leiter, $U = RI$." },
      ],
    };
    chat.setze({ frage: f1 });
    await zeige(null, "tutor");
    const cf = () => box.querySelector<HTMLElement>('[data-testid="chat-frage"]')!;
    expect(cf().textContent).toContain("Welches Gesetz gilt?");
    const knoepfe = () => [...cf().querySelectorAll<HTMLButtonElement>("button")];
    // "Weiter" is the one beside the field (design, test Z2, Z-E7).
    expect(knoepfe().map((b) => b.textContent?.trim())).toEqual(["A Gauß", "B Ohm"]);

    // Click wrong answer (index 1).
    await act(async () => knoepfe()[1].click());
    expect(invoke).toHaveBeenCalledWith("wb_protokoll", { ereignis: { art: "wb_frage_beantwortet", brett: "B1", frage: "F1", gewaehlt: 1 } });
    expect(invoke).toHaveBeenCalledWith("wb_verlauf", { id: "B1" });
    expect(chat.zustand().frage).toBeNull();
    expect(box.querySelector('[data-testid="chat-frage"]')).toBeNull();
    // The why in one sentence, its formula set (finding 6).
    const status = box.querySelector('[role="status"]')!;
    expect(status.textContent).toMatch(/^Falsch\. Das gilt für Leiter, /);
    expect(status.textContent).not.toContain("$");
    expect(status.querySelector(".katex")).not.toBeNull();
    expect(frageSpy).toHaveBeenLastCalledWith("Meine Antwort auf die Frage: „Ohm“ (falsch).", {
      ansicht: "tutor",
      fach: "optik",
      blatt: null,
      brett: null,
      datei: null,
      stift: null,
      tafel_offen: false,
      vorlesen_an: false,
    });

    // Answer right via key "1" and arrow keys.
    await act(async () => chat.setze({ frage: { ...f1, frage: "F2" } }));
    cf().focus();
    await taste("ArrowDown", cf());
    expect(document.activeElement).toBe(knoepfe()[0]);
    await taste("a", knoepfe()[0]);
    expect(invoke).toHaveBeenCalledWith("wb_protokoll", { ereignis: { art: "wb_frage_beantwortet", brett: "B1", frage: "F2", gewaehlt: 0 } });
    expect(box.querySelector('[role="status"]')?.textContent).toBe("Richtig. Genau, der Fluss durch die Hülle.");
    expect(frageSpy).toHaveBeenLastCalledWith("Meine Antwort auf die Frage: „Gauß“ (richtig).", expect.any(Object));

    // Core refuses write: question stays and error shows in status line.
    // After it shows: on showing, the question reads its log (wrong tries, A4).
    await act(async () => chat.setze({ frage: { ...f1, frage: "F4" } }));
    vi.mocked(invoke).mockRejectedValueOnce("`wb_frage_beantwortet` abgelehnt.");
    await act(async () => knoepfe()[0].click());
    expect(chat.zustand().frage?.frage).toBe("F4");
    expect(cf()).not.toBeNull();
    expect(box.querySelector('[role="status"]')?.textContent).toContain("abgelehnt");
  });

  it("in a running plan keeps a check answer in the log and asks the tutor nothing, but sends an entry answer (test Z2, point 3; K7)", async () => {
    const frageSpy = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
    vi.mocked(invoke).mockImplementation(async (befehl) => {
      if (befehl === "tutor_lektion_stand") return { plan: "P1", ablauf: "lektion", schritte: [{ titel: "Gauß", stand: "aktuell", teile: [] }], fertig: false };
      if (befehl === "wb_verlauf") return [{ art: "wb_frage_beantwortet", brett: "B1", frage: "K1", gewaehlt: 0, richtig: true }];
      return null;
    });
    await act(async () => plan.lies("B1"));
    try {
      vi.useFakeTimers();
      const weiterLos = vi.fn();
      const kf = { brett: "B1", frage: "K1", text: "Was gilt?", optionen: [{ text: "Gauß", erklaerung: "Genau." }, { text: "Ohm" }], form: "kontrollfrage" };
      chat.setze({ frage: kf, weiter: { frei: true, titel: "Weiter", los: weiterLos } });
      await zeige(null, "tutor");
      await act(async () => box.querySelector<HTMLButtonElement>('[data-testid="chat-frage"] button')!.click());
      expect(invoke).toHaveBeenCalledWith("wb_protokoll", { ereignis: { art: "wb_frage_beantwortet", brett: "B1", frage: "K1", gewaehlt: 0 } });
      expect(chat.zustand().frage).toBeNull();
      expect(box.querySelector('[role="status"]')?.textContent).toBe("Richtig. Genau.");
      // He would lay the next block himself and the dots would stay behind; instead, a right answer
      // automatically advances the lesson via Weiter after a short moment (0.7, Z5-A).
      expect(frageSpy).not.toHaveBeenCalled();
      expect(weiterLos).not.toHaveBeenCalled();
      await act(async () => {
        vi.advanceTimersByTime(1500);
      });
      expect(weiterLos).toHaveBeenCalledTimes(1);

      // Entry questions at the start (K7) need his answer, or the second one never comes.
      chat.setze({ frage: { ...kf, frage: "E1", form: "einstieg" } });
      await act(async () => {});
      await act(async () => box.querySelector<HTMLButtonElement>('[data-testid="chat-frage"] button')!.click());
      expect(frageSpy).toHaveBeenCalledWith(expect.stringContaining("Meine Antwort auf die Frage: „Gauß“"), expect.any(Object));
    } finally {
      vi.useRealTimers();
      chat.setze({ weiter: null });
      plan.leere();
    }
  });

  it("sends pen strokes with a message, enables empty submit for them, and retries after failure", async () => {
    const ctx = {
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 0,
      lineCap: "",
      lineJoin: "",
      fillRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,iVBORw0KGgo=");
    const frage = vi.spyOn(freiSteuerung, "frage");

    await zeige(null, "tutor");
    const knopf = () => box.querySelector<HTMLButtonElement>(".hans-senden")!;
    expect(knopf().disabled).toBe(true);

    await act(async () => {
      meldeBrettStand({
        id: "B1",
        titel: "Whiteboard",
        elemente: [{ art: "strich", id: "S1", wer: "ich", punkte: [[3, 5], [12, 7]] }],
        fremde: [],
        verbindungen: [],
        schritte: [],
        gemeldet: [],
      });
    });
    expect(knopf().disabled).toBe(false);

    // Failed send keeps the strokes unsent for the next attempt.
    frage.mockResolvedValueOnce(false);
    await tippe("stimmt das?");
    await sende();
    expect(frage).toHaveBeenLastCalledWith("stimmt das?", {
      ansicht: "tutor",
      fach: "optik",
      blatt: null,
      brett: null,
      datei: null,
      stift: { bild: "iVBORw0KGgo=", ort: "Striche bei x 3–12, y 5–7" },
      tafel_offen: false,
      vorlesen_an: false,
    });
    expect(knopf().disabled).toBe(false);

    // Empty field with new strokes sends the fixed question and marks them sent on success.
    frage.mockResolvedValueOnce(true);
    await tippe("");
    await sende();
    expect(frage).toHaveBeenLastCalledWith("Schau, was ich geschrieben habe.", {
      ansicht: "tutor",
      fach: "optik",
      blatt: null,
      brett: null,
      datei: null,
      stift: { bild: "iVBORw0KGgo=", ort: "Striche bei x 3–12, y 5–7" },
      tafel_offen: false,
      vorlesen_an: false,
    });
    expect(knopf().disabled).toBe(true);
  });

  it("stands right by default, folds per page and opens again on a tutor question", async () => {
    localStorage.removeItem("lern.dateienTutorZu");
    localStorage.removeItem("lern.dateienTutorZu.heute");
    await zeige(null, "heute");
    const klappen = () => box.querySelector<HTMLButtonElement>('[data-testid="dateien-tutor-klappen"]')!;
    const unten = () => box.querySelector<HTMLElement>(".hans-unten")!;
    expect(unten().classList.contains("hans-seite")).toBe(true);
    expect(klappen()).not.toBeNull();
    expect(klappen().getAttribute("aria-expanded")).toBe("true");
    await act(async () => klappen().click());
    expect(unten().classList.contains("hans-spalte-zu")).toBe(true);
    expect(localStorage.getItem("lern.dateienTutorZu.heute")).toBe("1");

    await zeige(null, "dateien");
    expect(klappen()).not.toBeNull();
    expect(klappen().getAttribute("aria-expanded")).toBe("true");
    expect(unten().classList.contains("hans-spalte-zu")).toBe(false);

    await act(async () => klappen().click());
    expect(klappen().getAttribute("aria-expanded")).toBe("false");
    expect(unten().classList.contains("hans-spalte-zu")).toBe(true);
    expect(localStorage.getItem("lern.dateienTutorZu")).toBe("1");

    // Remounting keeps the folded state.
    await act(async () => root.unmount());
    root = createRoot(box);
    await zeige(null, "dateien");
    expect(klappen().getAttribute("aria-expanded")).toBe("false");
    expect(unten().classList.contains("hans-spalte-zu")).toBe(true);

    // Asking the tutor unfolds the column again so the answer is visible.
    await act(async () => {
      sendeAnTutor({ aktion: "weiter", text: "„Divergenzsatz“" });
    });
    expect(klappen().getAttribute("aria-expanded")).toBe("true");
    expect(unten().classList.contains("hans-spalte-zu")).toBe(false);
    expect(localStorage.getItem("lern.dateienTutorZu")).toBe("0");
  });

  it("typing and submitting in the chat field pauses active playback and silences the voice (AB1)", async () => {
    const schweige = vi.spyOn(leiste, "schweige").mockImplementation(() => {});
    const frage = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
    await zeige(null, "tutor");
    await act(async () =>
      chat.setze({
        spielt: { brett: "B1", block: "BL1", kachel: "K1" },
        angehalten: false,
        stimme: "spricht",
      }),
    );
    await tippe("Moment mal");
    expect(chat.zustand().angehalten).toBe(true);
    expect(schweige).toHaveBeenCalledTimes(1);
    // Submitting while voice is still marked speaking silences it too and keeps the running block paused.
    await act(async () => chat.setze({ stimme: "spricht" }));
    await sende();
    expect(schweige).toHaveBeenCalledTimes(2);
    expect(frage).toHaveBeenCalled();
    expect(chat.zustand().angehalten).toBe(true);
    await act(async () => chat.setze({ spielt: null, angehalten: false, stimme: null }));
    schweige.mockRestore();
    frage.mockRestore();
  });

  it("lets Enter in an empty field bubble to window without chat.weiter, and calls los(true) with chat.weiter (AB1)", async () => {
    await zeige(null, "tutor");
    const amFenster = vi.fn();
    window.addEventListener("keydown", amFenster);
    try {
      // Without chat.weiter and with empty field, Enter must pass through unhandled for BrettAbspielen (leeresFeld).
      const verhindertOhne = await taste("Enter");
      expect(verhindertOhne).toBe(false);
      expect(amFenster).toHaveBeenCalledTimes(1);
      expect(amFenster.mock.calls[0][0].defaultPrevented).toBe(false);

      // With active chat.weiter, HansLeiste handles Enter itself, stops propagation, and forwards vonTaste=true.
      const los = vi.fn();
      await act(async () => chat.setze({ weiter: { frei: true, titel: "Weiter", los } }));
      const verhindertMit = await taste("Enter");
      expect(verhindertMit).toBe(true);
      expect(amFenster).toHaveBeenCalledTimes(1);
      expect(los).toHaveBeenCalledTimes(1);
      expect(los).toHaveBeenCalledWith(true);
    } finally {
      window.removeEventListener("keydown", amFenster);
      await act(async () => chat.setze({ weiter: null }));
    }
  });

  it("sends planKontextText in FreiKontext when a lesson/exercise is active (CW-L1)", async () => {
    const frage = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
    const alt = vi.mocked(invoke).getMockImplementation();
    vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === "tutor_lektion_stand") {
        return {
          plan: "P-CW1",
          ablauf: "lektion",
          fertig: false,
          schritte: [
            { titel: "S1", stand: "besucht", teile: [] },
            { titel: "S2", stand: "besucht", teile: [] },
            { titel: "S3", stand: "aktuell", teile: [] },
          ],
        };
      }
      return alt ? alt(cmd, args as never) : null;
    });
    try {
      await plan.lies("B-CW1");
      tutorBrett.setze({ art: "brett", brett: "B-CW1", titel: "Gauß" }, { ablauf: "lektion" });
      await zeige(null, "tutor");
      await tippe("Erklär mir diesen Schritt");
      await sende();
      expect(frage).toHaveBeenCalledTimes(1);
      expect(frage.mock.calls[0][1]).toMatchObject({
        ansicht: "tutor",
        struktur: planKontextText(planOrt.stand()),
      });
    } finally {
      if (alt) vi.mocked(invoke).mockImplementation(alt);
      plan.leere();
      tutorBrett.setze(null);
      frage.mockRestore();
    }
  });

  it("shows the full tutor history and tafel placeholder when mounted beside a large tafel (AT1669)", async () => {
    zustand = {
      ...LEER,
      stand: {
        ...STAND,
        verlauf: [
          { frage: "Erste Frage", antwort: "Erste Antwort" },
          { frage: "Zweite Frage", antwort: "Zweite Antwort" },
        ],
      },
    };
    await zeige(null, "tafel");
    expect(feld().placeholder).toBe("Frag etwas zur Tafel, oder / für Befehle");
    const verlaufEl = box.querySelector("ol.tutor-verlauf")!;
    expect(verlaufEl).not.toBeNull();
    expect(verlaufEl.textContent).toContain("Erste Antwort");
    expect(verlaufEl.textContent).toContain("Zweite Antwort");
  });

  it("uses a cards placeholder instead of Dateien when mounted on Wiederholen (AT1678)", async () => {
    zustand = { ...LEER, stand: STAND };
    await zeige(null, "wiederholen");
    expect(feld().placeholder).toBe("Frag etwas zu deinen Karten, oder / für Befehle");
    expect(feld().placeholder).not.toContain("Dateien");
  });

  it("unfolds the collapsed Cortex column when opened externally for Nachübung (#1685)", async () => {
    localStorage.removeItem("lern.dateienTutorZu.faecher");
    zustand = {
      ...LEER,
      stand: { ...STAND, verlauf: [{ frage: "Nachübung zu Teilaufgabe 2.", antwort: "Neue Aufgabe …" }] },
    };
    await zeige(null, "faecher");
    const klappen = () => box.querySelector<HTMLButtonElement>('[data-testid="dateien-tutor-klappen"]')!;
    const unten = () => box.querySelector<HTMLElement>(".hans-unten")!;
    expect(unten().classList.contains("hans-spalte-zu")).toBe(true);
    expect(klappen().getAttribute("aria-expanded")).toBe("false");

    await act(async () => {
      oeffneTutorLeiste();
    });
    expect(unten().classList.contains("hans-spalte-zu")).toBe(false);
    expect(klappen().getAttribute("aria-expanded")).toBe("true");
    expect(localStorage.getItem("lern.dateienTutorZu.faecher")).toBe("0");
    expect(box.querySelector('[data-testid="hans-karte"]')?.textContent).toContain("Neue Aufgabe");
  });

  it("unfolds a collapsed tutor column when an exercise or lesson opens on the Tutor page, but keeps a fold made during it (#3105)", async () => {
    localStorage.setItem("lern.dateienTutorZu.tutor", "1");
    const alt = vi.mocked(invoke).getMockImplementation();
    vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === "tutor_lektion_stand") return { plan: "P-3105", ablauf: "uebung", fertig: false, schritte: [{ titel: "A1", stand: "aktuell", teile: [] }] };
      return alt ? alt(cmd, args as never) : null;
    });
    const klappen = () => box.querySelector<HTMLButtonElement>('[data-testid="dateien-tutor-klappen"]')!;
    try {
      // Free mode: the learner's fold stays.
      await zeige(null, "tutor");
      expect(klappen().getAttribute("aria-expanded")).toBe("false");
      // „Übung erstellen → Los“: the exercise opens on the Tutor page and the tutor is there.
      await plan.lies("B-3105");
      await act(async () => tutorBrett.setze({ art: "brett", brett: "B-3105", titel: "Übung" }, { ablauf: "uebung" }));
      expect(klappen().getAttribute("aria-expanded")).toBe("true");
      expect(box.querySelector(".hans-unten")!.classList.contains("hans-spalte-zu")).toBe(false);
      // Folded by hand during the same exercise: stays folded on the next render.
      await act(async () => klappen().click());
      await zeige(null, "tutor");
      expect(klappen().getAttribute("aria-expanded")).toBe("false");
      // The next exercise unfolds it again.
      await plan.lies("B-3105b");
      await act(async () => tutorBrett.setze({ art: "brett", brett: "B-3105b", titel: "Übung 2" }, { ablauf: "uebung" }));
      expect(klappen().getAttribute("aria-expanded")).toBe("true");
    } finally {
      if (alt) vi.mocked(invoke).mockImplementation(alt);
      plan.leere();
      tutorBrett.setze(null);
    }
  });

  it("closes the tutor gear popover on Escape even when focus stays on body or the trigger button (#1708)", async () => {
    zustand = { ...LEER, stand: STAND };
    await zeige(null, "tutor");
    const zahnrad = box.querySelector<HTMLButtonElement>('button[aria-label="Einstellungen des Tutors"]')!;
    await act(async () => zahnrad.click());
    expect(box.querySelector(".hans-zahnrad")).not.toBeNull();
    // Focus stays on document.body after clicking the trigger: Escape still closes the popover.
    expect(await taste("Escape", document.body)).toBe(true);
    expect(box.querySelector(".hans-zahnrad")).toBeNull();

    // Also closes before collapsing the side-column tutor card underneath.
    localStorage.setItem("lern.tutorSeite.tutor", "seite");
    zustand = { ...LEER, stand: { ...STAND, verlauf: [{ frage: "Frage", antwort: "Antwort." }] } };
    await zeige(null, "tutor");
    const zahnrad2 = box.querySelector<HTMLButtonElement>('button[aria-label="Einstellungen des Tutors"]')!;
    await act(async () => zahnrad2.click());
    expect(box.querySelector(".hans-zahnrad")).not.toBeNull();
    expect(box.querySelector('[data-testid="hans-karte"]')).not.toBeNull();
    await taste("Escape", zahnrad2);
    expect(box.querySelector(".hans-zahnrad")).toBeNull();
    expect(box.querySelector('[data-testid="hans-karte"]')).not.toBeNull();
  });

  it("keeps long chat history scrollable inside the right tutor column without overflowing above the header (#1727)", async () => {
    zustand = {
      ...LEER,
      stand: {
        ...STAND,
        verlauf: Array.from({ length: 12 }, (_, i) => ({ frage: `Frage ${i + 1}`, antwort: `Antwort ${i + 1}` })),
      },
    };
    await zeige(null, "tutor");
    const unten = box.querySelector<HTMLElement>(".hans-unten.hans-seite")!;
    const karte = unten.querySelector<HTMLElement>('[data-testid="hans-karte"]')!;
    const kopf = karte.querySelector<HTMLElement>(".hans-karte-kopf")!;
    const inhalt = karte.querySelector<HTMLElement>("ol.tutor-verlauf.hans-karte-inhalt")!;
    const leisteEl = unten.querySelector<HTMLElement>('[data-testid="hans-leiste"]')!;
    expect(unten).not.toBeNull();
    expect(Boolean(kopf.compareDocumentPosition(inhalt) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(karte.compareDocumentPosition(leisteEl) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);

    const css = readFileSync("src/tutor/frei/hans-leiste.css", "utf8");
    const seite = css.slice(css.indexOf("/* Concept 8. 12.: in the column the title"));
    expect(seite).toMatch(/\.shell:has\(> \.hans-unten\.hans-seite\) \.hans-karte\s*\{[^}]*min-height:\s*0;[^}]*overflow:\s*hidden;/);
    expect(seite).toMatch(/\.shell:has\(> \.hans-unten\.hans-seite\) \.hans-karte \.hans-karte-inhalt\s*\{[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto;/);
    expect(seite).toMatch(/\.shell:has\(> \.hans-unten\.hans-seite\) \.hans-karte \.hans-karte-inhalt > \*\s*\{[^}]*flex-shrink:\s*0;/);
    expect(css).toMatch(/\.shell:has\(> \.hans-unten\.hans-seite\) > \.hans-unten\s*\{[^}]*min-height:\s*0;\s*overflow:\s*hidden;/);
    expect(css).toMatch(/\.shell:has\(> \.hans-unten\.hans-seite\) \.hans-leiste\s*\{[^}]*flex:\s*none;/);
    expect(css).toMatch(/\.shell:has\(> \.hans-unten\.hans-seite\) \.hans-karte-kopf\s*\{[^}]*flex:\s*none;/);
    // #1964: long return-anchor labels must stay single-line with ellipsis instead of clipping vertically at height: 24px.
    expect(css).toMatch(
      /\.hans-kontext-zurueck\s*\{[^}]*max-width:\s*100%;[^}]*white-space:\s*nowrap;[^}]*overflow:\s*hidden;[^}]*text-overflow:\s*ellipsis;/s,
    );
  });

  it("hides card-improvement prompts and raw ULID JSON from the visible tutor bar and card (#1726)", async () => {
    const auftrag =
      'Diese Karten hat er beim Lernen als schlecht markiert; bei jeder steht, was ihn stört.\n## Karte 01ARZ3NDEKTSV4RRFFQ69G5FAV\nWas ihn stört: Unklar\nAntworte nur mit einem JSON-Array: [{"karte": "<ID>"}]';
    const ulidAntwort = '[{"karte":"01ARZ3NDEKTSV4RRFFQ69G5FAV","felder":{"vorderseite":"Klarer"}}]';

    // Only the hidden round: card stays absent / collapsed and no ULID leaks anywhere.
    zustand = { ...LEER, stand: { ...STAND, verlauf: [{ frage: auftrag, antwort: ulidAntwort }] } };
    await zeige(null, "dateien");
    expect(box.textContent).not.toContain("01ARZ3NDEKTSV4RRFFQ69G5FAV");
    expect(box.textContent).not.toContain("schlecht markiert");
    expect(box.querySelector(".hans-status-text")?.textContent).toBe("Bereit.");

    // Preceded by a real chat exchange: only the real turn stays visible in the Tutor column.
    await act(async () => root.unmount());
    root = createRoot(box);
    zustand = {
      ...LEER,
      stand: {
        ...STAND,
        verlauf: [
          { frage: "Was ist ein Gitter?", antwort: "Eine periodische Struktur." },
          { frage: auftrag, antwort: ulidAntwort },
        ],
      },
    };
    await zeige(null, "tutor");
    const verlaufEl = box.querySelector("ol.tutor-verlauf")!;
    expect(verlaufEl.textContent).toContain("Eine periodische Struktur.");
    expect(verlaufEl.textContent).not.toContain("01ARZ3NDEKTSV4RRFFQ69G5FAV");
    expect(verlaufEl.textContent).not.toContain("schlecht markiert");
  });

  it("keeps || enabled during free background preparation and cancels it without pausing the board (#1747)", async () => {
    const abbrechen = vi.spyOn(freiSteuerung, "abbrechen").mockImplementation(() => {});
    zustand = { ...LEER, stand: { ...STAND, abbrechbar: true }, frage: null, hintergrund: "bg-1" };
    await zeige(null, "dateien");
    const stopp = box.querySelector<HTMLButtonElement>('button[aria-label="Tutor anhalten"]')!;
    expect(stopp).not.toBeNull();
    expect(stopp.disabled).toBe(false);

    await act(async () => stopp.click());
    expect(abbrechen).toHaveBeenCalledTimes(1);
    expect(chat.zustand().angehalten).toBe(false);
    expect(box.querySelector('button[aria-label="Weiter abspielen"]')).toBeNull();
  });

  it("activates the tutor side-column grid from 760 px and keeps inner wrapping and min-width rules below 1000 px (#1752, AT1668)", () => {
    const hansCss = readFileSync("src/tutor/frei/hans-leiste.css", "utf8");
    const explorerCss = readFileSync("src/explorer/explorer.css", "utf8");
    expect(hansCss).not.toContain("@media (min-width: 1000px)");
    expect(explorerCss).not.toContain("@media (min-width: 1000px)");
    const spalteBlock = hansCss.slice(hansCss.indexOf("@media (min-width: 760px)"));
    expect(spalteBlock).toMatch(/@media\s*\(min-width:\s*760px\)\s*\{\s*\.shell:has\(> \.hans-unten\.hans-seite\):not\(\.fokus\)/);
    expect(spalteBlock).toMatch(/@media\s*\(min-width:\s*760px\)\s*\{\s*\.shell:not\(\.fokus\):has\(> \.hans-unten\.hans-links\)/);
    expect(spalteBlock).toMatch(/\.shell:has\(> \.hans-unten\.hans-seite\) > \.hans-unten\s*\{[^}]*justify-content:\s*flex-end;/);
    expect(spalteBlock).toMatch(/\.shell:has\(> \.hans-unten\.hans-seite\) \.hans-feld\s*\{[^}]*flex-wrap:\s*wrap;/);
    expect(spalteBlock).toMatch(/\.shell:has\(> \.hans-unten\.hans-seite\) \.hans-feld\s*\{[^}]*min-width:\s*0;/);
    expect(spalteBlock).toMatch(/\.shell:has\(> \.hans-unten\.hans-seite\) \.hans-feld > textarea\s*\{[^}]*flex-basis:\s*100%;/);
    expect(spalteBlock).toMatch(/\.shell:has\(> \.hans-unten\.hans-seite\) \.hans-feld > textarea\s*\{[^}]*min-width:\s*0;/);
    expect(spalteBlock).toMatch(/\.shell:has\(> \.hans-unten\.hans-seite\) \.hans-feld > textarea\s*\{[^}]*order:\s*-1;/);
    expect(explorerCss).toMatch(/@media\s*\(min-width:\s*760px\)\s*\{\s*\.shell:has\(> \.hans-unten\.hans-seite\) \.hans-eingabe/);
  });

  it("opens the right tutor chat with full opening sentence c.satz on lesson step 1 without prior history (#1718)", async () => {
    const eroeffnung = "Wir betrachten das Gaußsche Gesetz in Kugelkoordinaten. Welche Fläche schmiegt sich hier am besten an?";
    zustand = { ...LEER, stand: STAND };
    chat.setze({ satz: eroeffnung, spielt: null });
    await zeige(null, "tutor");
    const karte = box.querySelector('[data-testid="hans-karte"]');
    expect(karte).not.toBeNull();
    const satzEl = karte!.querySelector("li.hans-verlauf-satz");
    expect(satzEl?.textContent).toBe(eroeffnung);
    // Not duplicated or clipped in the status line once shown in the right tutor chat.
    expect(box.querySelector(".hans-status-text")).toBeNull();
  });

  it("uses a subject placeholder on Cortex (faecher) instead of Dateien (#1715)", async () => {
    localStorage.setItem("lern.dateienTutorZu.faecher", "0");
    try {
      zustand = { ...LEER, stand: STAND };
      await zeige(null, "faecher");
      expect(feld().placeholder).toBe("Frag etwas zu diesem Fach, oder / für Befehle");
      expect(feld().placeholder).not.toContain("Dateien");
    } finally {
      localStorage.removeItem("lern.dateienTutorZu.faecher");
    }
  });

  it("aborts a free text question without leaving angehalten badge or Weiter button when no whiteboard plays (#1753)", async () => {
    const abbrechen = vi.spyOn(freiSteuerung, "abbrechen").mockImplementation(() => {});
    zustand = { ...LEER, stand: { ...STAND, abbrechbar: true }, frage: "Erkläre Polarisation", live: "" };
    chat.setze({ spielt: null, satz: null, angehalten: false });
    await zeige(null, "faecher");
    const pause = box.querySelector<HTMLButtonElement>('button[aria-label="Tutor anhalten"]')!;
    await act(async () => pause.click());
    expect(abbrechen).toHaveBeenCalledTimes(1);
    expect(chat.zustand().angehalten).toBe(false);
    expect(freiSteuerung.gestoppt).toBeNull();
    expect(box.querySelector('[data-testid="hans-schild"]')?.textContent).not.toBe("angehalten");
    expect(box.querySelector('button[aria-label="Weiter abspielen"]')).toBeNull();
  });

  it("scrolls selected slash command into view on ArrowDown/ArrowUp (#1725)", async () => {
    const orig = HTMLElement.prototype.scrollIntoView;
    const scrollIntoView = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
    try {
      await zeige(null, "tutor");
      await tippe("/");
      scrollIntoView.mockClear();
      await taste("ArrowDown");
      expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
      const gewaehlt = box.querySelector('.hans-befehle li[aria-selected="true"]');
      expect(scrollIntoView.mock.instances.at(-1)).toBe(gewaehlt);
    } finally {
      HTMLElement.prototype.scrollIntoView = orig;
    }
  });

  it("shows header helps (info, hint, step calculation) on open lesson whiteboard even while chat is empty (#1725)", async () => {
    const alt = vi.mocked(invoke).getMockImplementation();
    vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === "tutor_lektion_stand") return { plan: "P1", ablauf: "lektion", fertig: false, schritte: [{ titel: "S1", stand: "aktuell", teile: [] }] };
      return alt ? alt(cmd, args as never) : null;
    });
    await plan.lies("B1");
    tutorBrett.setze({ art: "brett", brett: "B1", titel: "Gauß" }, { ablauf: "lektion" });
    try {
      zustand = { ...LEER, stand: STAND };
      chat.setze({ satz: null, spielt: null });
      await zeige(null, "tutor");
      const karte = box.querySelector('[data-testid="hans-karte"]')!;
      expect(karte).not.toBeNull();
      const hilfen = [...karte.querySelectorAll('.hans-hilfen button')].map((b) => b.getAttribute("aria-label"));
      expect(hilfen).toEqual(["Verstehe ich nicht", "Hinweis", "Schritt vorrechnen"]);
    } finally {
      if (alt) vi.mocked(invoke).mockImplementation(alt);
      plan.leere();
      tutorBrett.setze(null);
    }
  });

  it("switches to the left column via 'Seite des Tutors: links' across views and resizes in the right direction (#1724)", async () => {
    await zeige(null, "tutor");
    const zahnrad = box.querySelector<HTMLButtonElement>('button[aria-label="Einstellungen des Tutors"]')!;
    await act(async () => zahnrad.click());
    const seiteSelect = box.querySelector<HTMLSelectElement>(".hans-zahnrad select:last-of-type")!;
    expect(seiteSelect.value).toBe("rechts");

    await act(async () => {
      seiteSelect.value = "links";
      seiteSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(localStorage.getItem("lern.tutorSeite.seite")).toBe("links");

    for (const [ansicht, zu] of [
      ["tutor", false],
      ["heute", false],
      ["dateien", false],
      ["faecher", true],
    ] as const) {
      await zeige(null, ansicht);
      const unten = box.querySelector<HTMLElement>(".hans-unten")!;
      expect(unten.classList.contains("hans-seite"), ansicht).toBe(true);
      expect(unten.classList.contains("hans-links"), ansicht).toBe(true);
      expect(unten.classList.contains("hans-spalte-zu"), ansicht).toBe(zu);
    }

    // Open left tutor column: drag right widens, drag left narrows; ArrowRight widens, ArrowLeft narrows.
    await zeige(null, "tutor");
    const griff = box.querySelector<HTMLElement>(".hans-spalte-griff")!;
    expect(griff).not.toBeNull();
    const startBreite = Number(griff.getAttribute("aria-valuenow"));
    expect(document.documentElement.style.getPropertyValue("--hans-spalte")).toBe(`${startBreite}px`);

    await act(async () => {
      griff.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 400, pointerId: 1 }));
      griff.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 480, pointerId: 1 }));
      griff.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 480, pointerId: 1 }));
    });
    const breiter = startBreite + 80;
    expect(Number(griff.getAttribute("aria-valuenow"))).toBe(breiter);
    expect(document.documentElement.style.getPropertyValue("--hans-spalte")).toBe(`${breiter}px`);

    await act(async () => {
      griff.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(Number(griff.getAttribute("aria-valuenow"))).toBe(breiter + 20);
    await act(async () => {
      griff.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    });
    expect(Number(griff.getAttribute("aria-valuenow"))).toBe(breiter);

    // Switching back to "rechts" removes .hans-links and restores right-edge resize direction.
    await act(async () => box.querySelector<HTMLButtonElement>('button[aria-label="Einstellungen des Tutors"]')!.click());
    const seiteSelect2 = [...box.querySelectorAll<HTMLSelectElement>(".hans-zahnrad select")].at(-1)!;
    await act(async () => {
      seiteSelect2.value = "rechts";
      seiteSelect2.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(box.querySelector(".hans-unten")!.classList.contains("hans-links")).toBe(false);
    const griffRechts = box.querySelector<HTMLElement>(".hans-spalte-griff")!;
    const vorRechtsZug = Number(griffRechts.getAttribute("aria-valuenow"));
    await act(async () => {
      griffRechts.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 700, pointerId: 2 }));
      griffRechts.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 660, pointerId: 2 }));
      griffRechts.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 660, pointerId: 2 }));
    });
    expect(Number(griffRechts.getAttribute("aria-valuenow"))).toBe(vorRechtsZug + 40);
  });

  it("places the left tutor column, divider, handle and collapsed tab in column 2 between rail and main area without breaking right mode (#1724)", () => {
    const tokens = readFileSync("src/design/tokens.css", "utf8");
    const hansCss = readFileSync("src/tutor/frei/hans-leiste.css", "utf8");
    const reiterCss = readFileSync("src/layout/reiter-links.css", "utf8");

    const pruefe = (
      breite: number,
      opts: { reiterZu?: boolean; tutorLinks?: boolean; tutorZu?: boolean; tag?: boolean },
    ) => {
      const win = new Window({ innerWidth: breite, innerHeight: 900 });
      const doc = win.document;
      const stil = doc.createElement("style");
      stil.textContent = `${tokens}\n${hansCss}\n${reiterCss}`;
      doc.head.appendChild(stil);
      const reiterKls = `reiter-links${opts.reiterZu ? " reiter-zu" : ""}`;
      const hansKls = `hans-unten hans-seite${opts.tutorLinks ? " hans-links" : ""}${opts.tutorZu ? " hans-spalte-zu" : ""}`;
      doc.body.innerHTML =
        `<div class="shell">` +
        `<header class="kopfzeile"></header>` +
        `<nav class="${reiterKls}"><button class="reiter-klapp"><svg></svg></button></nav>` +
        `<main class="hauptbereich">${opts.tag ? '<div class="tag-seite"></div>' : ""}</main>` +
        `<div class="${hansKls}"><div class="hans-spalte-griff"></div><button class="hans-spalte-knopf"><svg></svg></button></div>` +
        `</div>`;
      return {
        shell: win.getComputedStyle(doc.querySelector(".shell")!),
        reiter: win.getComputedStyle(doc.querySelector(".reiter-links")!),
        klapp: win.getComputedStyle(doc.querySelector(".reiter-klapp")!),
        haupt: win.getComputedStyle(doc.querySelector(".hauptbereich")!),
        unten: win.getComputedStyle(doc.querySelector(".hans-unten")!),
        griff: win.getComputedStyle(doc.querySelector(".hans-spalte-griff")!),
        knopf: win.getComputedStyle(doc.querySelector(".hans-spalte-knopf")!),
        knopfSvg: win.getComputedStyle(doc.querySelector(".hans-spalte-knopf svg")!),
      };
    };

    // 1. Open rail + open left tutor: rail (col 1) | tutor (col 2) | main (col 3), right border & handle.
    const offenOffen = pruefe(1280, { tutorLinks: true });
    expect(offenOffen.shell.gridTemplateColumns).toBe("172px clamp(400px, 32vw, 440px) minmax(0, 1fr)");
    expect(offenOffen.reiter.gridColumn).toBe("1");
    expect(offenOffen.unten.gridColumn).toBe("2");
    expect(offenOffen.haupt.gridColumn).toBe("3");
    expect(offenOffen.unten.borderLeftWidth).toBe("0px");
    expect(offenOffen.unten.borderRightWidth).toBe("1px");
    expect(offenOffen.griff.left).toBe("auto");
    expect(offenOffen.griff.right).toBe("0px");
    expect(offenOffen.knopfSvg.transform).toBe("scaleX(-1)");

    // 2. Folded rail + open left tutor: col 1 = 0, tutor stays in col 2, rail expand tab sits above tutor column.
    const zuOffen = pruefe(1280, { reiterZu: true, tutorLinks: true });
    expect(zuOffen.shell.gridTemplateColumns).toBe("0 clamp(400px, 32vw, 440px) minmax(0, 1fr)");
    expect(zuOffen.unten.gridColumn).toBe("2");
    expect(zuOffen.haupt.gridColumn).toBe("3");
    expect(zuOffen.unten.borderRightWidth).toBe("1px");
    expect(zuOffen.klapp.zIndex).toMatch(/^(3|calc\(2 \+ 1\))$/);

    // 3. Open rail + folded left tutor: col 2 = 0, expand tab sits left between rail and main area (not right: 0).
    const offenZu = pruefe(1280, { tutorLinks: true, tutorZu: true });
    expect(offenZu.shell.gridTemplateColumns).toBe("172px 0 minmax(0, 1fr)");
    expect(offenZu.unten.gridColumn).toBe("2");
    expect(offenZu.haupt.gridColumn).toBe("3");
    expect(offenZu.knopf.left).toBe("172px");
    expect(offenZu.knopf.right).toBe("auto");
    expect(offenZu.knopf.borderLeftWidth).toBe("0px");
    expect(offenZu.knopf.borderRightWidth).toBe("1px");

    // 4. Both rail and left tutor folded: both tabs on the left edge, stacked vertically without overlapping.
    const zuZu = pruefe(1280, { reiterZu: true, tutorLinks: true, tutorZu: true });
    expect(zuZu.shell.gridTemplateColumns).toBe("0 0 minmax(0, 1fr)");
    expect(zuZu.knopf.left).toBe("0px");
    expect(zuZu.knopf.right).toBe("auto");
    expect(zuZu.klapp.top).toBe("50%");
    expect(zuZu.knopf.top).not.toBe("50%");

    // 5. Narrow viewport (< 760 px): reiter-links keeps side-column layout, so left border/handle rules still apply.
    const schmalLinks = pruefe(700, { tutorLinks: true });
    expect(schmalLinks.unten.gridColumn).toBe("2");
    expect(schmalLinks.haupt.gridColumn).toBe("3");
    expect(schmalLinks.unten.borderLeftWidth).toBe("0px");
    expect(schmalLinks.unten.borderRightWidth).toBe("1px");
    expect(schmalLinks.griff.left).toBe("auto");
    expect(schmalLinks.griff.right).toBe("0px");

    // 6. Right-side tutor remains untouched (regression guard).
    const rechtsOffen = pruefe(1280, { tutorLinks: false });
    expect(rechtsOffen.shell.gridTemplateColumns).toBe("172px minmax(0, 1fr) clamp(400px, 32vw, 440px)");
    expect(rechtsOffen.haupt.gridColumn).toBe("2");
    expect(rechtsOffen.unten.gridColumn).toBe("3");
    expect(rechtsOffen.unten.borderLeftWidth).toBe("1px");
    expect(rechtsOffen.griff.left).toBe("0px");
    const rechtsZu = pruefe(1280, { tutorLinks: false, tutorZu: true });
    expect(rechtsZu.knopf.right).toBe("0px");
    expect(rechtsZu.knopf.left).toBe("auto");

    // 7. Standalone .tag-seite keeps .hauptbereich in column 2 (minmax(0, 1fr)) even when .hans-links is mounted.
    const tagSeite = pruefe(1280, { reiterZu: true, tutorLinks: true, tag: true });
    expect(tagSeite.shell.gridTemplateColumns).toBe("0 minmax(0, 1fr) 0");
    expect(tagSeite.haupt.gridColumn).toBe("2");
  });

  it("sends tafel_offen in Tutor context, auto-opens/closes Tafel on tutor activity, and provides quick Redemenge switcher in settings pop-up (KT1830)", async () => {
    hansKachelBus.zuruecksetzen();
    tafelReiter.leere();
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "tutor_redemenge") return { aktion: "kurz", erklaerung: "normal" };
      if (cmd === "tutor_redemenge_setzen") return undefined;
      return null;
    });
    const kontexte: Array<Record<string, unknown>> = [];
    vi.spyOn(freiSteuerung, "frage").mockImplementation(async (_t, k) => {
      kontexte.push(k as unknown as Record<string, unknown>);
      return true;
    });
    try {
      zustand = { ...LEER, stand: { ...STAND, verlauf: [] } };
      await zeige(null, "tutor");

      // 1. Tafel closed -> kontext carries tafel_offen: false
      await tippe("Erklär kurz");
      await sende();
      expect(kontexte.at(-1)?.tafel_offen).toBe(false);

      // 2. Tutor refers to Tafel -> auto-opens Tafel
      zustand = {
        ...LEER,
        stand: {
          ...STAND,
          verlauf: [{ frage: "Erklär kurz", antwort: "Ich zeige dir die Skizze kurz auf der Tafel." }],
        },
      };
      await zeige(null, "tutor");
      expect(hansKachelBus.standFuer("tutor").offen).toBe(true);

      // 3. With Tafel open -> kontext carries tafel_offen: true
      await tippe("Okay");
      await sende();
      expect(kontexte.at(-1)?.tafel_offen).toBe(true);

      // 4. Tutor signals closing Tafel -> auto-closes Tafel
      zustand = {
        ...LEER,
        stand: {
          ...STAND,
          verlauf: [
            { frage: "Erklär kurz", antwort: "Ich zeige dir die Skizze kurz auf der Tafel." },
            { frage: "Okay", antwort: "Alles klar, ich schließe die Tafel wieder." },
          ],
        },
      };
      await zeige(null, "tutor");
      expect(hansKachelBus.standFuer("tutor").offen).toBe(false);

      // 5. Quick Redemenge switcher inside Tutor settings pop-up (Sliders)
      const zahnrad = box.querySelector<HTMLButtonElement>('button[aria-label="Einstellungen des Tutors"]')!;
      await act(async () => zahnrad.click());
      await act(async () => {
        await Promise.resolve();
      });
      const gruppe = box.querySelector<HTMLElement>('.hans-zahnrad [role="group"][aria-label="Redemenge"]');
      expect(gruppe).not.toBeNull();
      const knoepfe = [...gruppe!.querySelectorAll<HTMLButtonElement>("button")];
      expect(knoepfe.map((b) => b.textContent?.trim())).toEqual(["Knapp", "Normal", "Ausführlich"]);
      await act(async () => knoepfe[0].click());
      expect(vi.mocked(invoke)).toHaveBeenCalledWith("tutor_redemenge_setzen", {
        redemenge: { aktion: "kurz", erklaerung: "knapp" },
      });
    } finally {
      hansKachelBus.zuruecksetzen();
      tafelReiter.leere();
    }
  });

  it("keeps 400 px default Tutor column width at 1024 px and only narrows to 280 px at <= 1000 px (#1919)", async () => {
    const vorher = window.innerWidth;
    const setzeBreite = (w: number) =>
      Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: w });
    try {
      zustand = { ...LEER, stand: { ...STAND, verlauf: [] } };

      setzeBreite(1024);
      await zeige(null, "dateien");
      const griff1024 = box.querySelector<HTMLElement>(".hans-spalte-griff")!;
      expect(Number(griff1024.getAttribute("aria-valuenow"))).toBe(400);
      expect(Number(griff1024.getAttribute("aria-valuemin"))).toBe(300);
      expect(document.documentElement.style.getPropertyValue("--hans-spalte")).toBe("400px");

      await act(async () => root.unmount());
      root = createRoot(box);
      setzeBreite(800);
      await zeige(null, "dateien");
      const griff800 = box.querySelector<HTMLElement>(".hans-spalte-griff")!;
      expect(Number(griff800.getAttribute("aria-valuenow"))).toBe(280);
      expect(Number(griff800.getAttribute("aria-valuemin"))).toBe(260);
      expect(document.documentElement.style.getPropertyValue("--hans-spalte")).toBe("280px");
    } finally {
      setzeBreite(vorher);
    }
  });

  it("unfolds the collapsed faecher column via Alt+T, legeVor and sendeAnTutor after switching from heute", async () => {
    const frage = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
    await zeige(null, "heute");
    // Navigate in-place without unmounting HansLeiste (as Shell does).
    await zeige(null, "faecher");
    const unten = () => box.querySelector<HTMLElement>(".hans-unten")!;
    expect(unten().classList.contains("hans-spalte-zu")).toBe(true);

    await taste("t", document.body, { altKey: true });
    expect(unten().classList.contains("hans-spalte-zu")).toBe(false);
    expect(localStorage.getItem("lern.dateienTutorZu.faecher")).toBe("0");
    expect(localStorage.getItem("lern.dateienTutorZu.heute")).toBeNull();

    // Fold again and test legeVor + sendeAnTutor.
    await act(async () => box.querySelector<HTMLButtonElement>('[data-testid="dateien-tutor-klappen"]')!.click());
    expect(unten().classList.contains("hans-spalte-zu")).toBe(true);
    await act(async () => legeVor("Frage dazu: "));
    expect(unten().classList.contains("hans-spalte-zu")).toBe(false);

    await act(async () => box.querySelector<HTMLButtonElement>('[data-testid="dateien-tutor-klappen"]')!.click());
    await act(async () => void sendeAnTutor({ aktion: "erklaeren", text: "Entropie" }));
    expect(unten().classList.contains("hans-spalte-zu")).toBe(false);
    expect(frage).toHaveBeenCalled();
  });

  it("removes --hans-spalte when belegt becomes true and restores it afterwards (#2094)", async () => {
    function Beleger({ aktiv }: { aktiv: boolean }) {
      useTutorBelegen(aktiv);
      return null;
    }
    await zeige(<Beleger aktiv={false} />, "dateien");
    expect(document.documentElement.style.getPropertyValue("--hans-spalte")).not.toBe("");

    await zeige(<Beleger aktiv={true} />, "dateien");
    expect(box.querySelector(".hans-unten")).toBeNull();
    expect(document.documentElement.style.getPropertyValue("--hans-spalte")).toBe("");

    await zeige(<Beleger aktiv={false} />, "dateien");
    expect(document.documentElement.style.getPropertyValue("--hans-spalte")).not.toBe("");
  });

  it("unfolds a collapsed side column when pressing / outside a text field (#2094)", async () => {
    await zeige(null, "faecher");
    const unten = () => box.querySelector<HTMLElement>(".hans-unten")!;
    expect(unten().classList.contains("hans-spalte-zu")).toBe(true);

    await taste("/", document.body);
    expect(unten().classList.contains("hans-spalte-zu")).toBe(false);
    expect(feld().value).toBe("/");
    expect(document.activeElement).toBe(feld());
  });

  it("folds with an open Tafel, stays folded after a change of page and brings the Tafel back (#2749)", async () => {
    hansKachelBus.zuruecksetzen();
    const klappen = () => box.querySelector<HTMLButtonElement>('[data-testid="dateien-tutor-klappen"]')!;
    const zu = () => box.querySelector(".hans-unten")!.classList.contains("hans-spalte-zu");
    const tafel = () => box.querySelector('[data-testid="hans-kachel-buehne"]');
    try {
      await zeige(null, "dateien");
      await act(async () => hansKachelBus.oeffne(1, { kontext: "dateien" }));
      expect(tafel()).not.toBeNull();
      await act(async () => klappen().click());
      expect(zu()).toBe(true);
      expect(tafel()).toBeNull();
      await zeige(null, "heute");
      await zeige(null, "dateien");
      expect(zu()).toBe(true);

      await act(async () => klappen().click());
      expect(zu()).toBe(false);
      expect(tafel()).not.toBeNull();
      expect(hansKachelBus.standFuer("dateien").index).toBe(1);

      // Put away by hand, it stays away; a new one still unfolds the column.
      await act(async () => hansKachelBus.schliesse("dateien"));
      await act(async () => klappen().click());
      await act(async () => klappen().click());
      expect(tafel()).toBeNull();
      await act(async () => klappen().click());
      await act(async () => hansKachelBus.oeffne(0, { kontext: "dateien" }));
      expect(zu()).toBe(false);
      expect(tafel()).not.toBeNull();
    } finally {
      hansKachelBus.zuruecksetzen();
    }
  });

  it("stops active dictation on Enter, waits for transcription, and sends directly to the tutor without triggering Weiter (#2006)", async () => {
    const frage = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
    const weiterLos = vi.fn();
    chat.setze({ weiter: { los: weiterLos, frei: true, lauf: false, titel: "Weiter" } });

    let sage: (text: string) => void = () => {};
    vi.spyOn(tauriAufnahmeApi, "start").mockResolvedValue(undefined);
    vi.spyOn(tauriAufnahmeApi, "abbruch").mockResolvedValue(undefined);
    vi.spyOn(tauriAufnahmeApi, "stopp").mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          sage = resolve;
        }),
    );

    await zeige(null, "tutor");
    const diktatKnopf = box.querySelector<HTMLButtonElement>('[data-testid="diktat-knopf"]')!;
    await act(async () => diktatKnopf.click());
    expect(diktatKnopf.getAttribute("data-phase")).toBe("hoert");

    // Pressing Enter while recording stops dictation, does NOT trigger Weiter, and waits for transcription.
    await taste("Enter", feld());
    expect(diktatKnopf.getAttribute("data-phase")).toBe("schreibt");
    expect(weiterLos).not.toHaveBeenCalled();
    expect(frage).not.toHaveBeenCalled();

    // Once transcription resolves, the text is sent immediately to the tutor.
    await act(async () => sage("Wie funktioniert das Gaußsche Gesetz?"));
    expect(frage).toHaveBeenCalledTimes(1);
    expect(frage.mock.calls[0][0]).toBe("Wie funktioniert das Gaußsche Gesetz?");
    expect(weiterLos).not.toHaveBeenCalled();
    expect(feld().value).toBe("");

    // Empty transcription does not trigger Weiter either.
    frage.mockClear();
    await act(async () => diktatKnopf.click());
    await taste("Enter", feld());
    await act(async () => sage(""));
    expect(frage).not.toHaveBeenCalled();
    expect(weiterLos).not.toHaveBeenCalled();
  });

  it("suppresses the competing Weiter button and empty-Enter Weiter while vorwissenOffen is true (Karte 3475)", async () => {
    const weiterLos = vi.fn();
    chat.setze({
      weiter: { los: weiterLos, frei: true, lauf: false, titel: "Weiter" },
      vorwissenOffen: true,
    });
    try {
      await zeige(null, "tutor");
      const senden = box.querySelector<HTMLButtonElement>(".hans-senden")!;
      expect(senden.dataset.tat).toBe("senden");
      expect(senden.textContent).not.toContain("Weiter");
      expect(senden.disabled).toBe(true);
      await taste("Enter", feld());
      expect(weiterLos).not.toHaveBeenCalled();

      await act(async () => chat.setze({ vorwissenOffen: false }));
      expect(senden.dataset.tat).toBe("weiter");
      expect(senden.textContent).toContain("Weiter");
      expect(senden.disabled).toBe(false);
    } finally {
      chat.setze({ weiter: null, vorwissenOffen: false });
    }
  });

  it("reserves fixed status, header, and input border heights so thinking causes 0 px vertical reflow (#2006)", () => {
    const css = readFileSync("src/tutor/frei/hans-leiste.css", "utf8");
    const regel = (selektor: string) => {
      const m = new RegExp(`(?:^|\\n)\\s*${selektor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`).exec(css);
      if (!m) throw new Error(`no rule ${selektor}`);
      return m[1];
    };
    const status = regel(".hans-status");
    expect(status).toContain("box-sizing: border-box;");
    expect(status).toContain("min-height: calc(var(--s2) + var(--knopf-h-klein));");

    const kopf = regel(".hans-karte-kopf");
    expect(kopf).toContain("box-sizing: border-box;");
    expect(kopf).toContain("min-height: calc(var(--knopf-h-klein) + 2 * var(--s2));");

    const denktFeld = regel(".hans-feld.hans-feld-denkt");
    expect(denktFeld).not.toContain("border-width:");
  });

  it("places Tutor at the bottom for Lektion + Vorlesen AN and keeps side column for Vorlesen AUS and Übung (#2026)", async () => {
    hansKachelBus.zuruecksetzen();
    localStorage.removeItem("lern.tutorSeite.lektionVorlesen");
    localStorage.removeItem("lern.tutorSeite.tutor");
    const warVorlesen = leiste.zustand().vorlesen;
    const alt = vi.mocked(invoke).getMockImplementation();
    vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === "tutor_lektion_stand") {
        const b = (args as { brett?: string } | undefined)?.brett;
        if (b === "B-2026-L") return { plan: "P-L", ablauf: "lektion", fertig: false, schritte: [{ titel: "S1", stand: "aktuell", teile: [] }] };
        if (b === "B-2026-U") return { plan: "P-U", ablauf: "uebung", fertig: false, schritte: [{ titel: "A1", stand: "aktuell", teile: [] }] };
      }
      return alt ? alt(cmd, args as never) : null;
    });

    try {
      if (!leiste.zustand().vorlesen) leiste.schalteVorlesen();
      await plan.lies("B-2026-L");
      await plan.lies("B-2026-U");
      tutorBrett.setze({ art: "brett", brett: "B-2026-L", titel: "L" }, { ablauf: "lektion" });
      await zeige(null, "tutor");

      const unten = box.querySelector<HTMLElement>(".hans-unten")!;
      expect(unten.classList.contains("hans-seite")).toBe(false);

      // 2) Lektion + Vorlesen AUS -> right chat column open, Tafel renders in side column
      await act(async () => {
        leiste.schalteVorlesen();
      });
      expect(leiste.zustand().vorlesen).toBe(false);
      expect(unten.classList.contains("hans-seite")).toBe(true);
      await act(async () => {
        hansKachelBus.oeffne(0, { kontext: "tutor" });
      });
      expect(box.querySelector('[data-testid="hans-kachel-buehne"]')).not.toBeNull();

      // 3) Übung + Vorlesen AN -> right side column stays open with Tafel top-right
      await act(async () => {
        leiste.schalteVorlesen();
        tutorBrett.setze({ art: "brett", brett: "B-2026-U", titel: "U" }, { ablauf: "uebung" });
      });
      expect(leiste.zustand().vorlesen).toBe(true);
      expect(unten.classList.contains("hans-seite")).toBe(true);
      expect(box.querySelector('[data-testid="hans-kachel-buehne"]')).not.toBeNull();
    } finally {
      if (alt) vi.mocked(invoke).mockImplementation(alt);
      if (leiste.zustand().vorlesen !== warVorlesen) leiste.schalteVorlesen();
      hansKachelBus.zuruecksetzen();
      plan.leere();
      tutorBrett.setze(null);
      localStorage.removeItem("lern.tutorSeite.lektionVorlesen");
    }
  });

  it("passes full tafelDaten (geruest:1, skript, daten) from tafelReiter into hansKachelBus (#2002)", async () => {
    hansKachelBus.zuruecksetzen();
    tafelReiter.leere();
    vi.mocked(invoke).mockImplementation(async (cmd: string, rawArgs?: unknown) => {
      const args = rawArgs as { id?: string } | undefined;
      if (cmd === "tafel_quelle" && args?.id === "T-LIVE-2002") {
        return {
          tafel: { id: "T-LIVE-2002", titel: "Potentialtopf", geruest: 1 },
          html: '<div data-schritt="1">$E_n \\propto n^2$</div>',
          skript: "/vault/tafeln/T-LIVE-2002/tafel.js",
          daten: null,
        };
      }
      return null;
    });
    try {
      zustand = { ...LEER, stand: { ...STAND, verlauf: [] } };
      await zeige(null, "dateien");
      await act(async () => {
        tafelReiter.nimm({ art: "tafel", tafel: "T-LIVE-2002", titel: "Potentialtopf" });
        await Promise.resolve();
        await Promise.resolve();
      });
      const eintrag = hansKachelBus.standFuer("dateien").kacheln.find((k) => k.id === "T-LIVE-2002");
      expect(eintrag).toBeDefined();
      expect(eintrag?.tafelDaten?.tafel.geruest).toBe(1);
      expect(eintrag?.tafelDaten?.skript).toBe("/vault/tafeln/T-LIVE-2002/tafel.js");
    } finally {
      hansKachelBus.zuruecksetzen();
      tafelReiter.leere();
    }
  });

  it("opens inline Tafel immediately on zeige_tafel in a lesson even when collapsed or when Vorlesen toggles mid-fetch (#2205)", async () => {
    const { leiste } = await import("../../sprache/LeisteKnoepfe");
    hansKachelBus.zuruecksetzen();
    tafelReiter.leere();
    const warVorlesen = leiste.zustand().vorlesen;
    localStorage.removeItem("lern.tutorSeite.lektionVorlesen");
    localStorage.removeItem("lern.tutorSeite.tutor");
    localStorage.removeItem("lern.dateienTutorZu.tutor");

    let resolveTafel!: (v: unknown) => void;
    vi.mocked(invoke).mockImplementation((cmd: string, rawArgs?: unknown) => {
      const args = rawArgs as { id?: string } | undefined;
      if (cmd === "tafel_quelle" && args?.id === "T-LIVE-2205-A") {
        return new Promise((r) => {
          resolveTafel = r;
        });
      }
      if (cmd === "tafel_quelle" && args?.id === "T-LIVE-2205-B") {
        return Promise.resolve({
          tafel: { id: "T-LIVE-2205-B", titel: "Skizze eingeklappt", geruest: 1 },
          html: "<p>Kraftpfeile</p>",
          skript: null,
          daten: null,
        });
      }
      if (cmd === "tutor_lektion_stand") {
        return Promise.resolve({ plan: "P-2205", ablauf: "lektion", fertig: false, schritte: [{ titel: "S1", stand: "aktuell", teile: [] }] });
      }
      return Promise.resolve(null);
    });

    try {
      // 1) Lektion + Vorlesen AN: zeige_tafel arrives and Vorlesen toggles while tafel_quelle is in flight
      if (!leiste.zustand().vorlesen) leiste.schalteVorlesen();
      await plan.lies("B-2205");
      tutorBrett.setze({ art: "brett", brett: "B-2205", titel: "L" }, { ablauf: "lektion" });
      zustand = { ...LEER, stand: { ...STAND, verlauf: [] } };
      await zeige(null, "tutor");

      await act(async () => {
        tafelReiter.nimm({ art: "tafel", tafel: "T-LIVE-2205-A", titel: "Skizze Vorlesen" });
      });
      // Immediately marked open before tafel_quelle even resolves
      expect(hansKachelBus.standFuer("tutor").offen).toBe(true);

      // Toggle Vorlesen OFF while fetch is still in flight -> must not drop the tafel!
      await act(async () => {
        leiste.schalteVorlesen();
      });
      await act(async () => {
        resolveTafel({
          tafel: { id: "T-LIVE-2205-A", titel: "Skizze Vorlesen", geruest: 1 },
          html: "<p>Vektoren</p>",
          skript: null,
          daten: null,
        });
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(hansKachelBus.standFuer("tutor").offen).toBe(true);
      expect(hansKachelBus.standFuer("tutor").kacheln.some((k) => k.id === "T-LIVE-2205-A")).toBe(true);

      // 2) Lektion + Vorlesen AUS + tutor column collapsed (spalte === false): zeige_tafel still opens Tafel visibly
      await act(async () => {
        hansKachelBus.schliesse("tutor");
        localStorage.setItem("lern.dateienTutorZu.tutor", "1");
      });
      await zeige(null, "tutor");
      expect(hansKachelBus.standFuer("tutor").offen).toBe(false);

      await act(async () => {
        tafelReiter.nimm({ art: "tafel", tafel: "T-LIVE-2205-B", titel: "Skizze eingeklappt" });
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(hansKachelBus.standFuer("tutor").offen).toBe(true);
      expect(hansKachelBus.standFuer("tutor").kacheln.some((k) => k.id === "T-LIVE-2205-B")).toBe(true);
      expect(box.querySelector('[data-testid="hans-kachel-buehne"]')).not.toBeNull();
    } finally {
      if (leiste.zustand().vorlesen !== warVorlesen) leiste.schalteVorlesen();
      hansKachelBus.zuruecksetzen();
      tafelReiter.leere();
      plan.leere();
      tutorBrett.setze(null);
      localStorage.removeItem("lern.tutorSeite.lektionVorlesen");
      localStorage.removeItem("lern.tutorSeite.tutor");
      localStorage.removeItem("lern.dateienTutorZu.tutor");
    }
  });

  it("unfolds a collapsed column, focuses frei-feld with visual pulse and hint via fokussiereTutorFeld (#2246)", async () => {
    localStorage.setItem("lern.dateienTutorZu.tutor", "1");
    try {
      await zeige(null, "tutor");
      const unten = () => box.querySelector<HTMLElement>(".hans-unten")!;
      expect(unten().classList.contains("hans-spalte-zu")).toBe(true);

      let ok = false;
      await act(async () => {
        ok = fokussiereTutorFeld({ hinweis: "Sprich oder schreib deinen Ansatz …" });
      });

      expect(ok).toBe(true);
      expect(unten().classList.contains("hans-spalte-zu")).toBe(false);
      expect(document.activeElement).toBe(feld());
      expect(box.querySelector(".hans-feld")?.getAttribute("data-impuls")).toBe("1");
      expect(box.querySelector(".hans-status-text")?.textContent).toContain("Sprich oder schreib deinen Ansatz");
    } finally {
      localStorage.removeItem("lern.dateienTutorZu.tutor");
    }
  });

  it("auto-resizes frei-feld while typing up to its max height and resets after clearing (#2395)", async () => {
    await zeige();
    const ta = feld();
    let gemesseneHoehe = 36;
    const orig = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollHeight");
    Object.defineProperty(ta, "scrollHeight", { configurable: true, get: () => gemesseneHoehe });
    try {
      // Multi-line or wrapped text grows the field cleanly without internal scrollbars below max height.
      gemesseneHoehe = 96;
      await tippe("Eine längere mehrzeilige Frage\nmit Umbruch");
      expect(ta.style.height).toBe("96px");
      expect(ta.style.overflowY).toBe("hidden");

      // Past the max height (180 px), the field caps and enables internal scrolling.
      gemesseneHoehe = 320;
      await tippe("Zeile 1\nZeile 2\nZeile 3\nZeile 4\nZeile 5\nZeile 6\nZeile 7\nZeile 8");
      expect(ta.style.height).toBe("180px");
      expect(ta.style.overflowY).toBe("auto");

      // Clearing / submitting resets the height back to its single-row baseline.
      gemesseneHoehe = 36;
      await tippe("");
      expect(ta.style.height).toBe("");
      expect(ta.style.overflowY).toBe("hidden");
    } finally {
      if (orig) Object.defineProperty(ta, "scrollHeight", orig);
      else delete (ta as unknown as Record<string, unknown>).scrollHeight;
    }
  });

  it("renders a visible „Neuer Chat“ button in the tutor header that starts a fresh conversation (#2401)", async () => {
    zustand = {
      ...LEER,
      stand: { ...STAND, verlauf: [{ frage: "Alte Frage", antwort: "Alte Antwort" }] },
    };
    const leerenSpy = vi.spyOn(freiSteuerung, "leeren").mockResolvedValue();
    await zeige(null, "tutor");
    const knopf = box.querySelector<HTMLButtonElement>('[data-testid="tutor-neuer-chat"]');
    expect(knopf).not.toBeNull();
    expect(knopf!.textContent?.trim()).toBe("Neuer Chat");
    await tippe("Noch nicht abgeschickt");
    await act(async () => knopf!.click());
    expect(leerenSpy).toHaveBeenCalledTimes(1);
    expect(feld().value).toBe("");

    // CSS must not hide the "Neuer Chat" button inside the docked side column.
    const css = readFileSync("src/tutor/frei/hans-leiste.css", "utf8");
    expect(css).toContain(":not(.hans-neu-chat)");
  });

  it("grows the empty frei-feld to its wrapped placeholder and re-measures on width resize (#2433)", async () => {
    let roCallback: ResizeObserverCallback | null = null;
    const origRO = globalThis.ResizeObserver;
    class FakeResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        roCallback = cb;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;
    let breite = 420;
    await zeige();
    const ta = feld();
    // Narrow column (<= 320 px): placeholder wraps to two rows (56 px); wide column fits in one row (32 px).
    Object.defineProperty(ta, "clientWidth", { configurable: true, get: () => breite });
    Object.defineProperty(ta, "clientHeight", { configurable: true, value: 32 });
    Object.defineProperty(ta, "scrollHeight", {
      configurable: true,
      get: () => (ta.value === ta.placeholder && breite <= 320 ? 56 : 32),
    });
    try {
      // Wide column: single row fits, no inline override needed.
      await tippe("x");
      await tippe("");
      expect(ta.style.height).toBe("");

      // Narrowing the window / sidebar triggers ResizeObserver and expands the empty field to fit the placeholder.
      breite = 317;
      await act(async () => {
        roCallback?.([], {} as ResizeObserver);
      });
      expect(ta.value).toBe("");
      expect(ta.style.height).toBe("56px");
      expect(ta.style.overflowY).toBe("hidden");

      // Typing a short single-line input shrinks back to 32 px; clearing expands again to 56 px.
      await tippe("x");
      expect(ta.style.height).toBe("32px");
      await tippe("");
      expect(ta.value).toBe("");
      expect(ta.style.height).toBe("56px");
    } finally {
      globalThis.ResizeObserver = origRO;
      delete (ta as unknown as Record<string, unknown>).clientWidth;
      delete (ta as unknown as Record<string, unknown>).clientHeight;
      delete (ta as unknown as Record<string, unknown>).scrollHeight;
    }
  });

  it("pastes a screenshot into frei-feld, shows a removable thumbnail, and submits image payload (#2458)", async () => {
    const frageSpy = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
    await zeige();
    const ta = feld();

    const datei = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "screenshot.png", { type: "image/png" });
    const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(pasteEvent, "clipboardData", {
      value: {
        getData: () => "",
        items: [{ kind: "file", type: "image/png", getAsFile: () => datei }],
      },
    });

    await act(async () => {
      ta.dispatchEvent(pasteEvent);
    });
    expect(pasteEvent.defaultPrevented).toBe(true);

    // Wait for FileReader to finish and thumbnail to appear.
    await vi.waitFor(() => {
      expect(box.querySelectorAll('[data-testid="frei-bilder"] img')).toHaveLength(1);
    });
    expect(box.querySelector('[data-testid="frei-bilder"] img')?.getAttribute("src")).toMatch(/^data:image\/png;base64,/);

    // Removing the thumbnail clears the attachment strip.
    await act(async () => {
      box.querySelector<HTMLButtonElement>('[data-testid="frei-bilder"] button')?.click();
    });
    expect(box.querySelector('[data-testid="frei-bilder"]')).toBeNull();

    // Paste again and submit without text: Send button is enabled, payload contains image, strip clears after send.
    const pasteEvent2 = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(pasteEvent2, "clipboardData", {
      value: {
        getData: () => "",
        items: [{ kind: "file", type: "image/png", getAsFile: () => datei }],
      },
    });
    await act(async () => {
      ta.dispatchEvent(pasteEvent2);
    });
    await vi.waitFor(() => {
      expect(box.querySelectorAll('[data-testid="frei-bilder"] img')).toHaveLength(1);
    });

    const sendenKnopf = box.querySelector<HTMLButtonElement>(".hans-senden")!;
    expect(sendenKnopf.disabled).toBe(false);
    await act(async () => {
      sendenKnopf.click();
    });

    expect(frageSpy).toHaveBeenCalledTimes(1);
    const [gesendeteFrage, , , gesendeteBilder] = frageSpy.mock.calls[0];
    expect(gesendeteFrage.trim().length).toBeGreaterThan(0);
    expect(gesendeteBilder).toHaveLength(1);
    expect(gesendeteBilder![0].medientyp).toBe("image/png");
    expect(gesendeteBilder![0].daten.length).toBeGreaterThan(0);
    expect(box.querySelector('[data-testid="frei-bilder"]')).toBeNull();
  });

  it("scales large pasted screenshots via passendGemacht and shows a 2 MB hint when scaling fails (#2458)", async () => {
    const skaliert = "data:image/jpeg;base64,S0xFSU4=";
    vi.mocked(passendGemacht).mockResolvedValueOnce(skaliert);
    await zeige();
    const ta = feld();

    const datei = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "hidpi.png", { type: "image/png" });
    const paste1 = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste1, "clipboardData", {
      value: { getData: () => "", items: [{ kind: "file", type: "image/png", getAsFile: () => datei }] },
    });
    await act(async () => {
      ta.dispatchEvent(paste1);
    });
    await vi.waitFor(() => {
      expect(box.querySelector('[data-testid="frei-bilder"] img')?.getAttribute("src")).toBe(skaliert);
    });

    vi.mocked(passendGemacht).mockRejectedValueOnce(new Error("zu groß, auch verkleinert"));
    const paste2 = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste2, "clipboardData", {
      value: { getData: () => "", items: [{ kind: "file", type: "image/png", getAsFile: () => datei }] },
    });
    await act(async () => {
      ta.dispatchEvent(paste2);
    });
    await vi.waitFor(() => {
      expect(box.textContent).toContain("Bild zu groß, auch verkleinert");
    });
    expect(box.querySelectorAll('[data-testid="frei-bilder"] img')).toHaveLength(1);
  });

  it("toggles the camera panel with a status dot and forwards camera frames as image blocks to the tutor (0.9, K2)", async () => {
    const frageSpy = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
    await zeige();

    const knopf = box.querySelector<HTMLButtonElement>('[data-testid="hans-kamera-knopf"]')!;
    expect(knopf).not.toBeNull();
    expect(knopf.getAttribute("aria-pressed")).toBe("false");
    expect(box.querySelector('[data-testid="kamera-punkt"]')).toBeNull();
    expect(box.querySelector('[data-testid="hans-kamera-fach"]')).toBeNull();

    await act(async () => {
      knopf.click();
    });
    expect(knopf.getAttribute("aria-pressed")).toBe("true");
    expect(box.querySelector('[data-testid="kamera-punkt"]')).not.toBeNull();
    const fach = box.querySelector<HTMLElement>('[data-testid="hans-kamera-fach"]')!;
    expect(fach).not.toBeNull();
    expect(fach.textContent).toContain("Whiteboard-Kamera");

    // Detached camera window frames arrive over BroadcastChannel even if the inline panel closes.
    await act(async () => {
      fach.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(box.querySelector('[data-testid="hans-kamera-fach"]')).toBeNull();
    expect(knopf.getAttribute("aria-pressed")).toBe("false");

    const sender = new BroadcastChannel("brainfog-kamera");
    try {
      await act(async () => {
        sender.postMessage({
          dataUrl: "data:image/png;base64,iVBORw0KGgo=",
          jpegBase64: "/9j/4AAQ",
          bereich: "Mitte",
          erzwungen: true,
          anLiveGesendet: false,
        });
      });
      await vi.waitFor(() => {
        expect(frageSpy).toHaveBeenCalledTimes(1);
      });
      const [frageText, , , bilder] = frageSpy.mock.calls[0];
      expect(frageText).toContain("Whiteboard");
      expect(bilder).toEqual([{ medientyp: "image/jpeg", daten: "/9j/4AAQ" }]);

      // Frames already forwarded to Gemini Live must not trigger a duplicate tutor turn.
      await act(async () => {
        sender.postMessage({
          dataUrl: "data:image/png;base64,iVBORw0KGgo=",
          jpegBase64: "/9j/LIVE",
          bereich: "Mitte",
          erzwungen: true,
          anLiveGesendet: true,
        });
      });
      await vi.waitFor(() => {
        expect(box.textContent).toContain("Live-Tutor gesendet");
      });
      expect(frageSpy).toHaveBeenCalledTimes(1);
    } finally {
      sender.close();
    }
  });

  it("stops the inline camera stream and closes the panel when detaching to a separate window", async () => {
    const vorher = navigator.mediaDevices;
    const stopTrack = vi.fn();
    const stream = new MediaStream();
    Object.defineProperty(stream, "getTracks", { value: () => [{ stop: stopTrack }] });
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        enumerateDevices: vi.fn(async () => [
          { deviceId: "cam-usb", kind: "videoinput", label: "USB Whiteboard", groupId: "g1" },
        ]),
        getUserMedia: vi.fn(async () => stream),
      },
    });
    const invokeMock = vi.mocked(invoke);
    invokeMock.mockImplementation(async (cmd) => {
      if (cmd === "kamera_kalibrierung_laden") return { profil: null, alle: [] };
      if (cmd === "kamera_freigabe_setzen") return true;
      return null;
    });
    try {
      await zeige();
      const knopf = box.querySelector<HTMLButtonElement>('[data-testid="hans-kamera-knopf"]')!;
      await act(async () => {
        knopf.click();
      });
      const fach = box.querySelector<HTMLElement>('[data-testid="hans-kamera-fach"]')!;
      const starten = [...fach.querySelectorAll("button")].find((b) =>
        b.textContent?.includes("Kamera starten"),
      )!;
      await act(async () => {
        starten.click();
      });
      const eigenesFenster = [...fach.querySelectorAll("button")].find((b) =>
        b.textContent?.includes("Eigenes Fenster"),
      )!;
      await act(async () => {
        eigenesFenster.click();
      });

      expect(stopTrack).toHaveBeenCalledTimes(1);
      expect(invokeMock).toHaveBeenCalledWith("kamera_fenster_oeffnen");
      expect(box.querySelector('[data-testid="hans-kamera-fach"]')).toBeNull();
      expect(knopf.getAttribute("aria-pressed")).toBe("false");
    } finally {
      invokeMock.mockImplementation(async () => null);
      Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: vorher });
    }
  });

  it("opens QuelleWahlDialog from the Live-Blick button, toggles BegleitStreifen, handles shortcuts, and forwards BroadcastChannel frames (0.9, W2)", async () => {
    const frageSpy = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
    const invokeMock = vi.mocked(invoke);
    invokeMock.mockImplementation(async (cmd, args) => {
      if (cmd === "liveblick_quellen") {
        return [
          { quelle: "fenster", verfuegbar: false, hinweis: "Noch nicht verfügbar." },
          { quelle: "bereich", verfuegbar: false, hinweis: "Noch nicht verfügbar." },
          { quelle: "blatt", verfuegbar: true, hinweis: null },
          { quelle: "boox", verfuegbar: true, hinweis: null },
        ];
      }
      if (cmd === "liveblick_starten") {
        const q = (args as { quelle: string }).quelle;
        return { quelle: q, status: "still", pausiert: false };
      }
      if (cmd === "liveblick_status") {
        return { quelle: "boox", status: "neu_bereit", pausiert: false };
      }
      if (cmd === "liveblick_schauen") {
        return { png_base64: "iVBORw0KGgo=", zeile: "unterer Bereich" };
      }
      if (cmd === "liveblick_stoppen") return null;
      return null;
    });

    try {
      await zeige();
      const knopf = box.querySelector<HTMLButtonElement>('[data-testid="hans-liveblick-knopf"]')!;
      expect(knopf).not.toBeNull();
      expect(knopf.getAttribute("aria-label")).toContain("Live-Blick");
      expect(knopf.getAttribute("aria-pressed")).toBe("false");

      // Strg+Alt+B opens QuelleWahlDialog when no source is active.
      await taste("b", document.body, { ctrlKey: true, altKey: true });
      await vi.waitFor(() => {
        expect(document.body.textContent).toContain("Was soll der Tutor sehen?");
      });
      await vi.waitFor(() => {
        expect(document.body.textContent).toContain("Boox-Ordner");
      });

      const boox = [...document.body.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
        b.textContent?.includes("Boox-Ordner"),
      )!;
      await act(async () => {
        boox.click();
      });
      await vi.waitFor(() => {
        expect(box.querySelector('[data-testid="hans-liveblick-fach"]')).not.toBeNull();
      });
      expect(knopf.getAttribute("aria-pressed")).toBe("true");
      expect(box.querySelector('[data-testid="liveblick-punkt"]')).not.toBeNull();

      // Clicking the Live-Blick button toggles the strip without stopping the session.
      await act(async () => knopf.click());
      expect(box.querySelector('[data-testid="hans-liveblick-fach"]')).toBeNull();
      expect(knopf.getAttribute("aria-pressed")).toBe("false");
      await act(async () => knopf.click());
      expect(box.querySelector('[data-testid="hans-liveblick-fach"]')).not.toBeNull();

      // Strg+Alt+S triggers "Jetzt schauen" and forwards the PNG crop to the tutor.
      await taste("s", document.body, { ctrlKey: true, altKey: true });
      await vi.waitFor(() => {
        expect(invokeMock).toHaveBeenCalledWith("liveblick_schauen");
        expect(frageSpy).toHaveBeenCalledTimes(1);
      });
      expect(frageSpy.mock.calls[0][3]).toEqual([{ medientyp: "image/png", daten: "iVBORw0KGgo=" }]);

      // BroadcastChannel from detached window forwards frames too.
      const sender = new BroadcastChannel("brainfog-liveblick");
      try {
        await act(async () => {
          sender.postMessage({
            art: "blick",
            pngBase64: "QUJD",
            zeile: "Mitte",
            erzwungen: true,
            quelleTitel: "Schreibblatt",
          });
        });
        await vi.waitFor(() => {
          expect(frageSpy).toHaveBeenCalledTimes(2);
        });
        expect(frageSpy.mock.calls[1][3]).toEqual([{ medientyp: "image/png", daten: "QUJD" }]);
      } finally {
        sender.close();
      }

      // Strg+Alt+B stops the active Live-Blick session.
      await taste("b", document.body, { ctrlKey: true, altKey: true });
      await vi.waitFor(() => {
        expect(invokeMock).toHaveBeenCalledWith("liveblick_stoppen");
        expect(box.querySelector('[data-testid="hans-liveblick-fach"]')).toBeNull();
      });
      expect(box.querySelector('[data-testid="liveblick-punkt"]')).toBeNull();
    } finally {
      invokeMock.mockImplementation(async () => null);
    }
  });

  it("handles Strg+Alt+M, Tauri global shortcut events, channel mikro, and queues non-forced crops while tutor runs (0.9, W2)", async () => {
    const mikroSpy = vi.spyOn(leiste, "schalteLive").mockResolvedValue(undefined);
    const frageSpy = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
    const laeuftSpy = vi.spyOn(freiSteuerung, "laeuft").mockReturnValue(true);
    const win = window as unknown as { __TAURI_INTERNALS__?: Record<string, never> };
    win.__TAURI_INTERNALS__ = {};
    tauriEvents.handlers.clear();
    const sender = new BroadcastChannel("brainfog-liveblick");
    const empfangen: unknown[] = [];
    sender.onmessage = (ev: MessageEvent) => empfangen.push(ev.data);

    try {
      zustand = { ...LEER, stand: { ...STAND, verlauf: [{ frage: "Q", antwort: "Erste Antwort." }] }, frage: "Q", live: "" };
      await zeige();
      await vi.waitFor(() => {
        expect(tauriEvents.handlers.has("liveblick-kuerzel")).toBe(true);
      });

      // Global shortcut event "mikro" and BroadcastChannel "mikro" both toggle live voice.
      await act(async () => {
        tauriEvents.handlers.get("liveblick-kuerzel")!({ payload: "mikro" });
      });
      expect(mikroSpy).toHaveBeenCalledTimes(1);

      await act(async () => {
        sender.postMessage({ art: "mikro" });
      });
      await vi.waitFor(() => {
        expect(mikroSpy).toHaveBeenCalledTimes(2);
      });

      // Keyboard shortcut Strg+Alt+M outside the 150 ms dedupe window toggles live voice too.
      vi.useFakeTimers();
      try {
        vi.advanceTimersByTime(200);
        await taste("m", document.body, { ctrlKey: true, altKey: true });
        expect(mikroSpy).toHaveBeenCalledTimes(3);
      } finally {
        vi.useRealTimers();
      }

      // Non-forced crop arriving while tutor runs is queued, then sent after the finished reply is forwarded.
      await act(async () => {
        sender.postMessage({
          art: "frage",
          text: "Erste Frage",
          pngBase64: null,
          quelleTitel: "Boox-Ordner",
        });
      });
      await vi.waitFor(() => {
        expect(frageSpy).toHaveBeenCalledTimes(1);
      });
      await act(async () => {
        sender.postMessage({
          art: "blick",
          pngBase64: "UVVFVUU=",
          zeile: "unten",
          erzwungen: false,
          quelleTitel: "Boox-Ordner",
        });
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(frageSpy).toHaveBeenCalledTimes(1);

      laeuftSpy.mockReturnValue(false);
      zustand = { ...LEER, stand: { ...STAND, verlauf: [{ frage: "Erste Frage", antwort: "Erste Antwort." }] }, frage: null, live: null };
      await zeige();
      await vi.waitFor(() => {
        expect(empfangen.some((m) => (m as { art?: string }).art === "antwort")).toBe(true);
        expect(frageSpy).toHaveBeenCalledTimes(2);
      });
      expect(frageSpy.mock.calls[1][3]).toEqual([{ medientyp: "image/png", daten: "UVVFVUU=" }]);
    } finally {
      sender.close();
      delete win.__TAURI_INTERNALS__;
      tauriEvents.handlers.clear();
    }
  });

  it("reports busy while reading a sheet and flushes a queued live crop once blatt moves to vorschau (0.9, W2)", async () => {
    const frageSpy = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
    const laeuftSpy = vi.spyOn(freiSteuerung, "laeuft").mockReturnValue(true);
    const sender = new BroadcastChannel("brainfog-liveblick");
    const empfangen: { art?: string; laeuft?: boolean }[] = [];
    sender.onmessage = (ev: MessageEvent) => empfangen.push(ev.data as { art?: string; laeuft?: boolean });

    try {
      zustand = { ...LEER, stand: STAND, frage: null, live: null, blatt: { art: "liest", name: "uebung.pdf" } };
      await zeige();
      await vi.waitFor(() => {
        expect(empfangen).toContainEqual({ art: "tutor_laeuft", laeuft: true });
      });

      await act(async () => {
        sender.postMessage({
          art: "blick",
          pngBase64: "QkxBVFQ=",
          zeile: "oben",
          erzwungen: false,
          quelleTitel: "Boox-Ordner",
        });
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(frageSpy).not.toHaveBeenCalled();

      laeuftSpy.mockReturnValue(false);
      zustand = {
        ...LEER,
        stand: STAND,
        frage: null,
        live: null,
        blatt: {
          art: "vorschau",
          gelesen: {
            schluessel: "k1",
            vorschau: {
              fach: "optik",
              titel: "Übung 1",
              abgabe: null,
              abgabe_ab: null,
              teile: [],
              fehlt: [],
              bestehend: null,
              faecher: [],
              hinweise: [],
            },
            kosten_usd: 0,
            warnungen: [],
          },
        },
      };
      await zeige();
      await vi.waitFor(() => {
        expect(empfangen).toContainEqual({ art: "tutor_laeuft", laeuft: false });
        expect(frageSpy).toHaveBeenCalledTimes(1);
      });
      expect(frageSpy.mock.calls[0][3]).toEqual([{ medientyp: "image/png", daten: "QkxBVFQ=" }]);
    } finally {
      sender.close();
      laeuftSpy.mockRestore();
      frageSpy.mockRestore();
    }
  });

  it("does not resend a stale previous reply on Live-Blick early failure or rejection and resets the waiting flag", async () => {
    const frageSpy = vi.spyOn(freiSteuerung, "frage").mockResolvedValueOnce(false).mockRejectedValueOnce(new Error("boom"));
    const sender = new BroadcastChannel("brainfog-liveblick");
    const antworten: string[] = [];
    sender.onmessage = (ev: MessageEvent) => {
      if (ev.data?.art === "antwort") antworten.push(ev.data.text);
    };

    try {
      const alt = [{ frage: "Vorherige Frage", antwort: "Veraltete Vorantwort." }];
      zustand = { ...LEER, stand: { ...STAND, bereit: false, verlauf: alt } };
      await zeige();

      await act(async () => {
        sender.postMessage({
          art: "blick",
          pngBase64: "QUJD",
          zeile: "Mitte",
          erzwungen: true,
          quelleTitel: "Boox-Ordner",
        });
      });
      await act(async () => {
        await Promise.resolve();
      });
      // Reloaded state with fresh array reference but unchanged history must not re-send the old reply.
      zustand = { ...LEER, stand: { ...STAND, bereit: false, verlauf: [...alt] } };
      await zeige();
      expect(antworten).toEqual([]);

      // Same for sendeLiveBlickFrage when sendeFrei rejects.
      await act(async () => {
        sender.postMessage({
          art: "frage",
          text: "Kurze Frage",
          pngBase64: null,
          quelleTitel: "Boox-Ordner",
        });
      });
      await act(async () => {
        await Promise.resolve();
      });
      // A later unrelated normal turn must not leak to Live-Blick either.
      zustand = { ...LEER, stand: { ...STAND, bereit: true, verlauf: [...alt, { frage: "Normal", antwort: "Normale Antwort." }] } };
      await zeige();
      expect(antworten).toEqual([]);
      expect(frageSpy).toHaveBeenCalledTimes(2);
    } finally {
      sender.close();
      frageSpy.mockRestore();
    }
  });

  it("does not resend stale reply after abort, empty reply, or chat switch, and still delivers a subsequent Live-Blick reply", async () => {
    const frageSpy = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
    const sender = new BroadcastChannel("brainfog-liveblick");
    const antworten: string[] = [];
    sender.onmessage = (ev: MessageEvent) => {
      if (ev.data?.art === "antwort") antworten.push(ev.data.text);
    };

    try {
      const startVerlauf = [{ frage: "Vorher", antwort: "Alte Antwort." }];
      zustand = { ...LEER, stand: { ...STAND, chat_id: "chat-a", verlauf: startVerlauf } };
      await zeige();

      // 1) User aborts while Live-Blick turn is running: beschaeftigt flips true -> false without new entry.
      await act(async () => {
        sender.postMessage({
          art: "blick",
          pngBase64: "QUJD",
          zeile: "oben",
          erzwungen: true,
          quelleTitel: "Boox-Ordner",
        });
      });
      zustand = { ...LEER, stand: { ...STAND, chat_id: "chat-a", verlauf: startVerlauf }, frage: "Schau", live: "" };
      await zeige();
      zustand = { ...LEER, stand: { ...STAND, chat_id: "chat-a", verlauf: startVerlauf }, frage: null, live: null, zeile: "Abgebrochen." };
      await zeige();
      expect(antworten).toEqual([]);

      // 2) Empty reply clears waiting state without sending anything.
      await act(async () => {
        sender.postMessage({ art: "frage", text: "Leer?", pngBase64: null, quelleTitel: "Boox-Ordner" });
      });
      zustand = { ...LEER, stand: { ...STAND, chat_id: "chat-a", verlauf: startVerlauf }, frage: "Leer?", live: "" };
      await zeige();
      const nachLeer = [...startVerlauf, { frage: "Leer?", antwort: "   " }];
      zustand = { ...LEER, stand: { ...STAND, chat_id: "chat-a", verlauf: nachLeer }, frage: null, live: null };
      await zeige();
      expect(antworten).toEqual([]);

      // 3) Chat switch while waiting does not send another chat's history.
      await act(async () => {
        sender.postMessage({ art: "frage", text: "Wechsel?", pngBase64: null, quelleTitel: "Boox-Ordner" });
      });
      zustand = { ...LEER, stand: { ...STAND, chat_id: "chat-a", verlauf: nachLeer }, frage: "Wechsel?", live: "" };
      await zeige();
      zustand = {
        ...LEER,
        stand: {
          ...STAND,
          chat_id: "chat-b",
          verlauf: [
            { frage: "B1", antwort: "Fremde Antwort 1." },
            { frage: "B2", antwort: "Fremde Antwort 2." },
            { frage: "B3", antwort: "Fremde Antwort 3." },
          ],
        },
        frage: null,
        live: null,
      };
      await zeige();
      expect(antworten).toEqual([]);

      // 4) Successful Live-Blick delivers its reply, a following failed one does not repeat it, and the next succeeds.
      const basisB = zustand.stand!.verlauf;
      await act(async () => {
        sender.postMessage({ art: "frage", text: "Erster Live-Blick", pngBase64: null, quelleTitel: "Boox-Ordner" });
      });
      const nachErstem = [...basisB, { frage: "Erster Live-Blick", antwort: "Antwort eins." }];
      zustand = { ...LEER, stand: { ...STAND, chat_id: "chat-b", verlauf: nachErstem }, frage: null, live: null };
      await zeige();
      await vi.waitFor(() => {
        expect(antworten).toEqual(["Antwort eins."]);
      });

      frageSpy.mockResolvedValueOnce(false);
      await act(async () => {
        sender.postMessage({ art: "frage", text: "Scheitert", pngBase64: null, quelleTitel: "Boox-Ordner" });
      });
      await act(async () => {
        await Promise.resolve();
      });
      zustand = { ...LEER, stand: { ...STAND, chat_id: "chat-b", verlauf: [...nachErstem] }, frage: null, live: null };
      await zeige();
      expect(antworten).toEqual(["Antwort eins."]);

      await act(async () => {
        sender.postMessage({ art: "frage", text: "Zweiter Live-Blick", pngBase64: null, quelleTitel: "Boox-Ordner" });
      });
      const nachZweitem = [...nachErstem, { frage: "Zweiter Live-Blick", antwort: "Antwort zwei." }];
      zustand = { ...LEER, stand: { ...STAND, chat_id: "chat-b", verlauf: nachZweitem }, frage: null, live: null };
      await zeige();
      await vi.waitFor(() => {
        expect(antworten).toEqual(["Antwort eins.", "Antwort zwei."]);
      });
    } finally {
      sender.close();
      frageSpy.mockRestore();
    }
  });

  it("highlights the active word and sentence in li.hans-verlauf-satz only while speaking (FL3B)", async () => {
    const text = "Erster Satz. Zweiter Satz.";
    const marken = [
      { text: "Erster", byte_start: 0, byte_ende: 6, satz_idx: 0, start_ms: 0, ende_ms: 250, ist_formel: false },
      { text: "Satz.", byte_start: 7, byte_ende: 12, satz_idx: 0, start_ms: 250, ende_ms: 500, ist_formel: false },
      { text: "Zweiter", byte_start: 13, byte_ende: 20, satz_idx: 1, start_ms: 500, ende_ms: 750, ist_formel: false },
      { text: "Satz.", byte_start: 21, byte_ende: 26, satz_idx: 1, start_ms: 750, ende_ms: 1000, ist_formel: false },
    ];
    const invokeMock = vi.mocked(invoke);
    const prevImpl = invokeMock.getMockImplementation();
    invokeMock.mockImplementation(async (cmd) => {
      if (cmd === "geschaetzte_dauer_ms") return 1000;
      if (cmd === "lesespur_berechnen") return marken;
      return null;
    });
    vi.useFakeTimers();
    try {
      zustand = { ...LEER, stand: STAND };
      chat.setze({ satz: text, spielt: null, stimme: null });
      await zeige(null, "tutor");
      const satzEl = () => box.querySelector("li.hans-verlauf-satz");
      expect(satzEl()?.textContent).toBe(text);
      expect(satzEl()?.querySelector(".lesespur-wort-aktiv")).toBeNull();
      expect(satzEl()?.querySelector(".lesespur-satz-aktiv")).toBeNull();

      await act(async () => {
        chat.setze({ stimme: "spricht" });
        await Promise.resolve();
        await Promise.resolve();
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(600);
      });
      expect(satzEl()?.querySelector(".lesespur-wort-aktiv")).toBeNull();
      expect(satzEl()?.querySelector(".lesespur-satz-aktiv")).toBeNull();

      await act(async () => {
        tauriEvents.handlers.get("stimme-ton")?.({ payload: undefined });
      });
      expect(satzEl()?.querySelector(".lesespur-wort-aktiv")?.textContent).toBe("Erster");
      expect(satzEl()?.querySelector(".lesespur-satz-aktiv")?.textContent).toBe("Erster Satz.");

      await act(async () => {
        await vi.advanceTimersByTimeAsync(600);
      });
      expect(satzEl()?.querySelector(".lesespur-wort-aktiv")?.textContent).toBe("Zweiter");
      expect(satzEl()?.querySelector(".lesespur-satz-aktiv")?.textContent).toBe("Zweiter Satz.");

      await act(async () => {
        chat.setze({ stimme: null });
      });
      expect(satzEl()?.textContent).toBe(text);
      expect(satzEl()?.querySelector(".lesespur-wort-aktiv")).toBeNull();
      expect(satzEl()?.querySelector(".lesespur-satz-aktiv")).toBeNull();
    } finally {
      chat.setze({ stimme: null });
      vi.useRealTimers();
      invokeMock.mockImplementation(prevImpl ?? (async () => null));
    }
  });

  it("keeps .hans-karte-inhalt scrolled to the latest question and reply when a KONTROLLFRAGE is open and shrinks the chat (AT2521)", async () => {
    const css = readFileSync("src/tutor/frei/hans-leiste.css", "utf8");
    const chatFrageRegel = css.match(/\.shell:has\(> \.hans-unten\.hans-seite\) \.hans-rechts > \.chat-frage\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(chatFrageRegel).toContain("max-height: 28dvh;");
    expect(chatFrageRegel).toContain("overflow-y: auto;");
    expect(chatFrageRegel).toContain("min-height: 0;");

    const origRo = globalThis.ResizeObserver;
    const roCallbacks: Array<() => void> = [];
    globalThis.ResizeObserver = class {
      constructor(private cb: ResizeObserverCallback) {
        roCallbacks.push(() => this.cb([], this as unknown as ResizeObserver));
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;

    const abonnenten = new Set<() => void>();
    vi.spyOn(freiSteuerung, "abonniere").mockImplementation((fn) => {
      abonnenten.add(fn);
      return () => abonnenten.delete(fn);
    });
    const setzeFrei = (neu: FreiZustand) => {
      zustand = neu;
      for (const fn of abonnenten) fn();
    };
    const frageSpy = vi.spyOn(freiSteuerung, "frage").mockImplementation(async (text) => {
      setzeFrei({ ...zustand, frage: text, live: "" });
      return true;
    });

    try {
      zustand = {
        ...LEER,
        stand: {
          ...STAND,
          verlauf: [
            { frage: "Frage 1", antwort: "Antwort 1" },
            { frage: "Frage 2", antwort: "Antwort 2" },
            { frage: "Frage 3", antwort: "Antwort 3" },
          ],
        },
      };
      await zeige(null, "tutor");
      const liste = box.querySelector<HTMLOListElement>("ol.tutor-verlauf.hans-karte-inhalt")!;
      let hoehe = 300;
      let gesamt = 500;
      Object.defineProperty(liste, "clientHeight", { configurable: true, get: () => hoehe });
      Object.defineProperty(liste, "scrollHeight", { configurable: true, get: () => gesamt });
      liste.scrollTop = 200;
      await act(async () => liste.dispatchEvent(new Event("scroll")));

      // KONTROLLFRAGE opens and shrinks the scroll container; even if scroll fires first, amEnde stays true and follows bottom.
      await act(async () => {
        hoehe = 120;
        liste.dispatchEvent(new Event("scroll"));
        chat.setze({
          frage: {
            brett: "B1",
            frage: "K1",
            text: "Welcher Zusammenhang gilt?",
            form: "kontrollfrage",
            optionen: [{ text: "A" }, { text: "B" }],
          },
        });
      });
      expect(box.querySelector('[data-testid="chat-frage"]')).not.toBeNull();
      expect(liste.scrollTop).toBe(500);

      // ResizeObserver also keeps bottom visible if .chat-frage grows later (e.g. wrong-try hint).
      gesamt = 620;
      hoehe = 90;
      await act(async () => {
        for (const cb of roCallbacks) cb();
      });
      expect(liste.scrollTop).toBe(620);

      // If the user explicitly scrolls up while reading back, incoming stream chunks do not jump.
      liste.scrollTop = 40;
      await act(async () => liste.dispatchEvent(new Event("scroll")));
      gesamt = 680;
      await act(async () => setzeFrei({ ...zustand, frage: "Vorige Frage", live: "Erster Teil" }));
      liste.scrollTop = 40;
      await act(async () => liste.dispatchEvent(new Event("scroll")));
      await act(async () => setzeFrei({ ...zustand, frage: "Vorige Frage", live: "Erster Teil und mehr" }));
      expect(liste.scrollTop).toBe(40);

      // Submitting a new follow-up question while KONTROLLFRAGE is open scrolls to the question, streaming reply, and final answer.
      await act(async () => setzeFrei({ ...zustand, frage: null, live: null }));
      await tippe("Kurze Zwischenfrage?");
      gesamt = 760;
      await act(async () => {
        box.querySelector<HTMLButtonElement>('[data-tat="senden"]')!.click();
      });
      expect(frageSpy).toHaveBeenCalledWith("Kurze Zwischenfrage?", expect.any(Object));
      expect(liste.scrollTop).toBe(760);

      gesamt = 840;
      await act(async () => setzeFrei({ ...zustand, frage: "Kurze Zwischenfrage?", live: "Direkte Antwort." }));
      expect(liste.scrollTop).toBe(840);

      gesamt = 900;
      await act(async () => {
        setzeFrei({
          ...zustand,
          frage: null,
          live: null,
          stand: {
            ...zustand.stand!,
            verlauf: [...zustand.stand!.verlauf, { frage: "Kurze Zwischenfrage?", antwort: "Direkte Antwort." }],
          },
        });
      });
      expect(liste.scrollTop).toBe(900);

      // A direct visible z.frage update (e.g. voice input) also scrolls even after reading back.
      liste.scrollTop = 20;
      await act(async () => liste.dispatchEvent(new Event("scroll")));
      gesamt = 980;
      await act(async () => setzeFrei({ ...zustand, frage: "Noch eine Frage?", live: "" }));
      expect(liste.scrollTop).toBe(980);
    } finally {
      globalThis.ResizeObserver = origRo;
    }
  });

  it("renders the tutor header entries as calm text without help icons while keeping the collapse symbol (0.8.54, FB2532)", async () => {
    const frageSpy = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
    const alt = vi.mocked(invoke).getMockImplementation();
    vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === "tutor_lektion_stand") return { plan: "P1", ablauf: "lektion", fertig: false, schritte: [{ titel: "S1", stand: "aktuell", teile: [] }] };
      return alt ? alt(cmd, args as never) : null;
    });
    await plan.lies("B1");
    tutorBrett.setze({ art: "brett", brett: "B1", titel: "Gauß" }, { ablauf: "lektion" });
    try {
      zustand = { ...LEER, stand: STAND };
      chat.setze({ satz: null, spielt: null });
      await zeige(null, "tutor");

      const kopf = box.querySelector<HTMLElement>(".hans-karte-kopf")!;
      expect(kopf).not.toBeNull();
      // Header entries are text-only: no icons inside the top bar (.hans-karte-kopf).
      expect(kopf.querySelectorAll("svg")).toHaveLength(0);

      const hilfen = [...kopf.querySelectorAll<HTMLButtonElement>(".hans-hilfen button")];
      expect(hilfen.map((b) => b.getAttribute("aria-label"))).toEqual([
        "Verstehe ich nicht",
        "Hinweis",
        "Schritt vorrechnen",
      ]);
      expect(hilfen.map((b) => b.textContent?.trim())).toEqual(["Unklar", "Hinweis", "Schritt"]);

      await act(async () => hilfen[0].click());
      expect(frageSpy).toHaveBeenCalledWith("Verstehe ich nicht", expect.any(Object));

      // The collapse/expand button keeps its symbol and toggles cleanly.
      const klapp = box.querySelector<HTMLButtonElement>(".hans-spalte-knopf")!;
      expect(klapp).not.toBeNull();
      expect(klapp.querySelector("svg.symbol")).not.toBeNull();
      expect(klapp.getAttribute("aria-expanded")).toBe("true");
    } finally {
      if (alt) vi.mocked(invoke).mockImplementation(alt);
      plan.leere();
      tutorBrett.setze(null);
      frageSpy.mockRestore();
    }
  });

  it("zeigt bei aktiver schriftlicher Probeprüfung das Sperrbanner mit Fortsetzen/Abgeben und deaktiviert Senden (#2768)", async () => {
    const {
      PROBE_FORTSETZEN_EVENT,
      leereAktiveProbe,
      setzeAktiveProbe,
    } = await import("../../pruefung/api");
    const fortsetzenListener = vi.fn();
    window.addEventListener(PROBE_FORTSETZEN_EVENT, fortsetzenListener);
    try {
      setzeAktiveProbe({
        probe_id: "01PROBEAKTIV00000000000001",
        pruefung_id: "01PRUEFUNG0000000000000001",
        titel: "Klausur WS25",
        fach_id: "01M61H2CE45YKR6N0PCTWSMM3C",
        fach_name: "Testfach Mechanik",
        hilfsmittel: [],
        aufgespart: false,
        pausiert: false,
        zeit_aktiv: true,
        dauer_min: 60,
        schreib_modus: "app",
        zwischen_korrektur: false,
        teile: [],
      });
      zustand = { ...LEER, stand: STAND };
      await zeige(null, "dateien");

      const banner = box.querySelector<HTMLElement>('[data-testid="pruefung-stumm-banner"]')!;
      expect(banner).not.toBeNull();
      expect(banner.textContent).toContain("Testfach Mechanik");
      expect(banner.textContent).toContain("stummgeschaltet");

      const feld = box.querySelector<HTMLTextAreaElement>('[data-testid="frei-feld"]')!;
      const senden = box.querySelector<HTMLButtonElement>(".hans-senden")!;
      expect(feld.disabled).toBe(true);
      expect(senden.disabled).toBe(true);

      const fortsetzen = box.querySelector<HTMLButtonElement>('[data-testid="pruefung-banner-fortsetzen"]')!;
      const abgeben = box.querySelector<HTMLButtonElement>('[data-testid="pruefung-banner-abgeben"]')!;
      expect(fortsetzen.title).toBeTruthy();
      expect(fortsetzen.getAttribute("aria-label")).toBeTruthy();
      expect(abgeben.title).toBeTruthy();
      expect(abgeben.getAttribute("aria-label")).toBeTruthy();

      await act(async () => fortsetzen.click());
      expect(fortsetzenListener).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener(PROBE_FORTSETZEN_EVENT, fortsetzenListener);
      leereAktiveProbe();
    }
  });

  it("keeps frei-feld cleared when a submitted tutor request fails or aborts later", async () => {
    let aufloesen!: (ok: boolean) => void;
    const frage = vi.spyOn(freiSteuerung, "frage").mockImplementation(
      () => new Promise<boolean>((resolve) => { aufloesen = resolve; }),
    );
    await zeige(null, "tutor");
    await tippe("Was ist die Brechzahl?");
    await sende();
    expect(frage).toHaveBeenCalledTimes(1);
    expect(feld().value).toBe("");
    await act(async () => {
      aufloesen(false);
      await Promise.resolve();
    });
    expect(feld().value).toBe("");
  });

  it("restores frei-feld text when sending was refused while reading a sheet", async () => {
    zustand = { ...LEER, stand: STAND, blatt: { art: "liest", name: "blatt.pdf" } };
    vi.spyOn(freiSteuerung, "laeuft").mockReturnValue(true);
    const frage = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(false);
    await zeige(null, "tutor");
    await tippe("Noch nicht abgeschickt?");
    await sende();
    expect(frage).toHaveBeenCalledTimes(1);
    expect(feld().value).toBe("Noch nicht abgeschickt?");
  });

  it("#3049: reports the reason in liveModus when a spoken turn arrives while the tutor is not ready", async () => {
    const live = await import("../../sprache/live");
    zustand = { ...LEER, stand: { ...STAND, bereit: false, grund: "Kein Guthaben mehr." } };
    vi.spyOn(freiSteuerung, "frage").mockResolvedValue(false);
    vi.spyOn(live.tauriLiveApi, "start").mockResolvedValue(undefined);
    vi.spyOn(live.tauriLiveApi, "stopp").mockResolvedValue(undefined);
    await zeige(null, "tutor");
    await act(async () => live.liveModus.ein());
    try {
      await act(async () => {
        sendeAnTutor({ aktion: "weiter", text: "Was ist Entropie?" });
        await Promise.resolve();
      });
      expect(live.liveModus.zustand().an).toBe(true);
      expect(live.liveModus.zustand().fehler).toBe("Kein Guthaben mehr.");
    } finally {
      await act(async () => live.liveModus.aus());
    }
  });

  it("#3049: reports the reason in liveModus when a spoken turn arrives while a sheet is being read", async () => {
    const live = await import("../../sprache/live");
    zustand = { ...LEER, stand: STAND, blatt: { art: "liest", name: "blatt.pdf" } };
    vi.spyOn(freiSteuerung, "laeuft").mockImplementation(() => zustand.frage !== null || zustand.blatt?.art === "liest");
    vi.spyOn(freiSteuerung, "frage").mockResolvedValue(false);
    vi.spyOn(live.tauriLiveApi, "start").mockResolvedValue(undefined);
    vi.spyOn(live.tauriLiveApi, "stopp").mockResolvedValue(undefined);
    await zeige(null, "tutor");
    await act(async () => live.liveModus.ein());
    try {
      expect(freiSteuerung.laeuft()).toBe(true);
      await act(async () => {
        sendeAnTutor({ aktion: "weiter", text: "Was steht auf dem Blatt?" });
        await Promise.resolve();
      });
      expect(live.liveModus.zustand().an).toBe(true);
      expect(live.liveModus.zustand().fehler).toBe("Gerade wird ein Blatt gelesen – kurz warten.");
    } finally {
      await act(async () => live.liveModus.aus());
    }
  });

  it("FB3031: provides hover tooltips (title) on tutor controls, fold button, status badge and send button", async () => {
    zustand = { ...LEER, stand: STAND, frage: "Warum?" };
    await zeige(null, "dateien");

    const klappen = box.querySelector<HTMLButtonElement>('[data-testid="dateien-tutor-klappen"]')!;
    expect(klappen.title).toBe("Tutor einklappen");

    const senden = box.querySelector<HTMLButtonElement>(".hans-senden")!;
    expect(senden.title).toBe("Nachricht senden (Enter)");

    const schild = box.querySelector<HTMLElement>('[data-testid="hans-schild"]')!;
    expect(schild.title).toContain("Tutor-Status:");

    for (const sel of [
      '[data-testid="hans-kamera-knopf"]',
      '[data-testid="hans-liveblick-knopf"]',
      'button[aria-label="Tutor in die Mitte"]',
      'button[aria-label="Tutor anhalten"]',
      'button[aria-label="Blatt geben"]',
      '[data-testid="diktat-knopf"]',
    ]) {
      expect(box.querySelector<HTMLElement>(sel)?.title, sel).toBeTruthy();
    }

    // On "tutor", the gear button and its popover link also carry hover tooltips.
    await zeige(null, "tutor");
    const zahnrad = box.querySelector<HTMLButtonElement>(".hans-zahnrad-knopf")!;
    expect(zahnrad.title).toBeTruthy();
    await act(async () => zahnrad.click());
    expect(box.querySelector<HTMLAnchorElement>(".hans-zahnrad-link")?.title).toBeTruthy();
  });

  it("FB3064: marks active gear, expand and pause icon toggles with aria-expanded / aria-pressed", async () => {
    zustand = { ...LEER, stand: STAND };
    await zeige(null, "tutor");
    const zahnrad = box.querySelector<HTMLButtonElement>(".hans-zahnrad-knopf")!;
    expect(zahnrad.getAttribute("aria-expanded")).toBe("false");
    await act(async () => zahnrad.click());
    expect(zahnrad.getAttribute("aria-expanded")).toBe("true");
    await act(async () => zahnrad.click());
    expect(zahnrad.getAttribute("aria-expanded")).toBe("false");

    const pause = box.querySelector<HTMLButtonElement>('button[aria-label="Tutor anhalten"]')!;
    expect(pause.getAttribute("aria-pressed")).toBe("false");
    act(() => chat.setze({ angehalten: true }));
    expect(box.querySelector<HTMLButtonElement>('button[aria-label="Weiter abspielen"]')?.getAttribute("aria-pressed")).toBe("true");
  });

  describe("[[ wikilink autocomplete in frei-feld (#3060)", () => {
    const mockDateien = () => [
      ["v1", { kennung: "D1", pfad: "Optik/Notiz.md", art: "notiz", cortex: "Optik", herkunft: null, da: true }],
      ["v1", { kennung: "D2", pfad: "E4/Übungsblatt 1.pdf", art: "uebungsblatt", cortex: "E4", herkunft: null, da: true }],
      ["v1", { kennung: "D3", pfad: "Optik/Skript.pdf", art: "skript", cortex: "Optik", herkunft: null, da: true }],
      ["v1", { kennung: "D4", pfad: "T3/Skript.pdf", art: "skript", cortex: "T3", herkunft: null, da: true }],
    ];
    const mockZiele = () => [
      { id: "01ABC000000000000000000001", link: "01ABC000000000000000000001-bloch", art: "notiz", titel: "Bloch-Theorem", aussage: null, fach: null, thema: null },
      { id: "01ABC000000000000000000002", link: "01ABC000000000000000000002-thema", art: "thema", titel: "Bloch als Thema", aussage: null, fach: null, thema: null },
    ];

    beforeEach(() => {
      leereDateienCache();
      vi.mocked(invoke).mockImplementation(async (cmd) => {
        if (cmd === "brett_dateien") return mockDateien();
        if (cmd === "verweis_ziele") return mockZiele();
        return null;
      });
    });

    afterEach(() => {
      leereDateienCache();
    });

    const verweisListe = () => box.querySelector<HTMLUListElement>('[data-testid="frei-verweise"]');
    const verweisOptionen = () => [...(verweisListe()?.querySelectorAll<HTMLLIElement>('[role="option"]') ?? [])];

    it("opens suggestions on [[, filters with umlaut folding, and excludes topics", async () => {
      await zeige();
      await tippe("Erkläre mir [[");
      await act(async () => {
        await Promise.resolve();
      });

      expect(verweisListe()).not.toBeNull();
      expect(feld().getAttribute("aria-expanded")).toBe("true");
      const titel = verweisOptionen().map((li) => li.querySelector("b")?.textContent);
      expect(titel).toContain("Notiz");
      expect(titel).toContain("Übungsblatt 1.pdf");
      expect(titel).toContain("Bloch-Theorem");
      expect(titel).not.toContain("Bloch als Thema");

      await tippe("Erkläre mir [[ueb");
      expect(verweisOptionen().map((li) => li.querySelector("b")?.textContent)).toEqual(["Übungsblatt 1.pdf"]);
    });

    it("navigates with ArrowDown/ArrowUp and inserts via Enter without submitting", async () => {
      const frage = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
      await zeige();
      await tippe("Siehe [[");
      await act(async () => {
        await Promise.resolve();
      });

      const opts = verweisOptionen();
      expect(opts.length).toBeGreaterThanOrEqual(2);
      expect(opts[0].getAttribute("aria-selected")).toBe("true");

      await taste("ArrowDown");
      expect(verweisOptionen()[1].getAttribute("aria-selected")).toBe("true");
      expect(feld().getAttribute("aria-activedescendant")).toBe(verweisOptionen()[1].id);

      await taste("ArrowUp");
      expect(verweisOptionen()[0].getAttribute("aria-selected")).toBe("true");

      // Filter to unique file "Notiz" and accept with Enter
      await tippe("Siehe [[Not");
      expect(verweisOptionen().map((li) => li.querySelector("b")?.textContent)).toEqual(["Notiz"]);

      const verhindert = await taste("Enter");
      expect(verhindert).toBe(true);
      expect(frage).not.toHaveBeenCalled();
      expect(feld().value).toBe("Siehe [[Notiz]]");
      expect(feld().selectionStart).toBe("Siehe [[Notiz]]".length);
      expect(verweisListe()).toBeNull();
    });

    it("inserts via Tab and via click, including disambiguated duplicate filenames", async () => {
      await zeige();
      await tippe("Lies [[Bloch");
      await act(async () => {
        await Promise.resolve();
      });
      const verhindert = await taste("Tab");
      expect(verhindert).toBe(true);
      expect(feld().value).toBe("Lies [[01ABC000000000000000000001-bloch|Bloch-Theorem]]");
      expect(verweisListe()).toBeNull();

      // Duplicate filenames show relative path and insert [[path|title]] on click
      await tippe("Vergleiche [[Skript");
      const opts = verweisOptionen();
      expect(opts).toHaveLength(2);
      expect(opts[0].textContent).toContain("Optik/Skript.pdf");
      expect(opts[1].textContent).toContain("T3/Skript.pdf");

      await act(async () => {
        opts[1].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
        opts[1].click();
      });
      expect(feld().value).toBe("Vergleiche [[T3/Skript.pdf|Skript.pdf]]");
      expect(verweisListe()).toBeNull();
    });

    it("dismisses suggestions on Escape without clearing the typed text", async () => {
      await zeige();
      await tippe("Frage zu [[Not");
      await act(async () => {
        await Promise.resolve();
      });
      expect(verweisListe()).not.toBeNull();

      const verhindert = await taste("Escape");
      expect(verhindert).toBe(true);
      expect(verweisListe()).toBeNull();
      expect(feld().value).toBe("Frage zu [[Not");
    });

    it("inserts at mid-text cursor position and replaces trailing ]] without doubling", async () => {
      await zeige();
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
        setter.call(feld(), "Vergleiche [[Not mit der Formel");
        feld().setSelectionRange(16, 16);
        feld().dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(verweisOptionen().map((li) => li.querySelector("b")?.textContent)).toEqual(["Notiz"]);

      await taste("Enter");
      expect(feld().value).toBe("Vergleiche [[Notiz]] mit der Formel");
      expect(feld().selectionStart).toBe("Vergleiche [[Notiz]]".length);

      // Trailing ]] right after cursor is replaced cleanly
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
        setter.call(feld(), "Siehe [[Not]] hier");
        feld().setSelectionRange(11, 11);
        feld().dispatchEvent(new Event("input", { bubbles: true }));
      });
      await taste("Enter");
      expect(feld().value).toBe("Siehe [[Notiz]] hier");
      expect(feld().selectionStart).toBe("Siehe [[Notiz]]".length);
    });

    it("does not intercept Shift+Tab while suggestions are open", async () => {
      await zeige();
      await tippe("Lies [[Bloch");
      await act(async () => {
        await Promise.resolve();
      });
      expect(verweisListe()).not.toBeNull();

      const verhindert = await taste("Tab", feld(), { shiftKey: true });
      expect(verhindert).toBe(false);
      expect(feld().value).toBe("Lies [[Bloch");
      expect(verweisListe()).not.toBeNull();
    });

    it("retries loading targets on the next [[ when both initial fetches reject", async () => {
      let fehlgeschlagen = true;
      vi.mocked(invoke).mockImplementation(async (cmd) => {
        if (cmd === "brett_dateien" || cmd === "verweis_ziele") {
          if (fehlgeschlagen) throw new Error("vorübergehend nicht erreichbar");
          return cmd === "brett_dateien" ? mockDateien() : mockZiele();
        }
        return null;
      });

      await zeige();
      await tippe("Test [[");
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(verweisListe()).toBeNull();

      fehlgeschlagen = false;
      await tippe("Test ");
      await tippe("Test [[Not");
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(verweisOptionen().map((li) => li.querySelector("b")?.textContent)).toEqual(["Notiz"]);
    });
  });

  describe("Schnell-Chips nur bei aktiver Lektion/Übung (FB3392)", () => {
    const MIT_ANTWORT = {
      ...STAND,
      chat_id: "01JCHAT339200000000000001",
      verlauf: [{ frage: "Erklär das kurz.", antwort: "Hier ist die Antwort." }],
    };

    it("hides 'Hakt etwas?', 'Unklar', 'Hinweis' and 'Schritt' in free tutor mode (no board, free board, or finished lesson)", async () => {
      const alt = vi.mocked(invoke).getMockImplementation();
      vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
        if (cmd === "tutor_lektion_stand") {
          const b = (args as { brett?: string } | undefined)?.brett;
          if (b === "B-FREI") return { plan: "PF", ablauf: "frei", fertig: false, schritte: [{ titel: "S1", stand: "aktuell", teile: [] }] };
          if (b === "B-FERTIG") return { plan: "PE", ablauf: "lektion", fertig: true, schritte: [{ titel: "S1", stand: "erledigt", teile: [] }] };
        }
        return alt ? alt(cmd, args as never) : null;
      });
      try {
        // 1) Pure free chat without any board
        zustand = { ...LEER, stand: MIT_ANTWORT };
        await zeige(null, "tutor");
        expect(box.querySelector(".hans-hilfen")).toBeNull();
        expect(box.querySelector('[data-testid="diagnose-oeffnen"]')).toBeNull();

        // 2) Free whiteboard (ablauf === "frei")
        await act(async () => {
          await plan.lies("B-FREI");
          tutorBrett.setze({ art: "brett", brett: "B-FREI", titel: "Freies Brett" }, { ablauf: "frei" });
        });
        expect(box.querySelector(".hans-hilfen")).toBeNull();
        expect(box.querySelector('[data-testid="diagnose-oeffnen"]')).toBeNull();

        // 3) Finished lesson (fertig === true)
        await act(async () => {
          await plan.lies("B-FERTIG");
          tutorBrett.setze({ art: "brett", brett: "B-FERTIG", titel: "Fertige Lektion" }, { ablauf: "lektion" });
        });
        expect(box.querySelector(".hans-hilfen")).toBeNull();
        expect(box.querySelector('[data-testid="diagnose-oeffnen"]')).toBeNull();
      } finally {
        if (alt) vi.mocked(invoke).mockImplementation(alt);
        await act(async () => {
          plan.leere();
          tutorBrett.setze(null);
        });
      }
    });

    it("shows 'Hakt etwas?', 'Unklar', 'Hinweis' and 'Schritt' during active Lektion and Übung (DE and EN) and hides them on mock exams or other views", async () => {
      const { setzeAppSprache } = await import("../../einstellungen/appSprache");
      const { leereAktiveProbe, setzeAktiveProbe } = await import("../../pruefung/api");
      const alt = vi.mocked(invoke).getMockImplementation();
      vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
        if (cmd === "tutor_lektion_stand") {
          const b = (args as { brett?: string } | undefined)?.brett;
          if (b === "B-LEK") return { plan: "PL", ablauf: "lektion", fertig: false, schritte: [{ titel: "S1", stand: "aktuell", teile: [] }] };
          if (b === "B-UEB") return { plan: "PU", ablauf: "uebung", fertig: false, schritte: [{ titel: "A1", stand: "aktuell", teile: [] }] };
        }
        return alt ? alt(cmd, args as never) : null;
      });
      try {
        zustand = { ...LEER, stand: MIT_ANTWORT };
        await plan.lies("B-LEK");
        tutorBrett.setze({ art: "brett", brett: "B-LEK", titel: "Gauß" }, { ablauf: "lektion" });
        await zeige(null, "tutor");

        // Active Lektion (DE)
        expect([...box.querySelectorAll(".hans-hilfen button")].map((b) => b.textContent?.trim())).toEqual([
          "Unklar",
          "Hinweis",
          "Schritt",
        ]);
        expect(box.querySelector('[data-testid="diagnose-oeffnen"]')?.textContent).toContain("Hakt etwas?");

        // Active Übung (EN)
        await act(async () => {
          await plan.lies("B-UEB");
          setzeAppSprache("en");
          tutorBrett.setze({ art: "brett", brett: "B-UEB", titel: "Blatt 5" }, { ablauf: "uebung" });
        });
        expect([...box.querySelectorAll(".hans-hilfen button")].map((b) => b.textContent?.trim())).toEqual([
          "Unclear",
          "Hint",
          "Step",
        ]);
        expect(box.querySelector('[data-testid="diagnose-oeffnen"]')).not.toBeNull();

        // Other view (dateien) hides header quick helps
        await zeige(null, "dateien");
        expect(box.querySelector(".hans-hilfen")).toBeNull();

        // Active mock exam hides all quick chips even on Tutor view
        await act(async () => {
          setzeAppSprache("de");
          setzeAktiveProbe({
            probe_id: "01PROBE339200000000000001",
            pruefung_id: "01PRUEF339200000000000001",
            titel: "Klausur",
            fach_id: "01FACH3392000000000000001",
            fach_name: "Mechanik",
            hilfsmittel: [],
            aufgespart: false,
            pausiert: false,
            zeit_aktiv: true,
            dauer_min: 60,
            schreib_modus: "app",
            zwischen_korrektur: false,
            teile: [],
          });
        });
        await zeige(null, "tutor");
        expect(box.querySelector(".hans-hilfen")).toBeNull();
        expect(box.querySelector('[data-testid="diagnose-oeffnen"]')).toBeNull();
      } finally {
        if (alt) vi.mocked(invoke).mockImplementation(alt);
        await act(async () => {
          leereAktiveProbe();
          setzeAppSprache("de");
          plan.leere();
          tutorBrett.setze(null);
        });
      }
    });

    it("passes active EN language to guthabenText and RedemengeSchalter in the tutor gear popover (EN-06)", async () => {
      const { setzeAppSprache } = await import("../../einstellungen/appSprache");
      try {
        zustand = {
          ...LEER,
          stand: {
            ...STAND,
            budget: {
              budget_usd: 10,
              ausgegeben_usd: 2.58,
              rest_usd: 7.42,
              zeitraum: "monat",
              zeitraum_start: 1,
              erneuert_am: null,
              budget_je_verbindung: {},
              ausgegeben_je_verbindung: {},
            },
          },
        };
        await act(async () => setzeAppSprache("en"));
        await zeige(null, "tutor");
        const zahnrad = box.querySelector<HTMLButtonElement>(".hans-zahnrad-knopf")!;
        await act(async () => zahnrad.click());
        const popover = box.querySelector<HTMLElement>(".hans-zahnrad")!;
        expect(popover.textContent).toContain("$7.42 of $10 this month");
        expect(popover.textContent).toContain("Verbosity");
        expect(popover.textContent).toContain("Connections");
      } finally {
        await act(async () => setzeAppSprache("de"));
      }
    });

    it("unfolds a collapsed tutor column and renders the full error as an alert when a turn fails (FB3449)", async () => {
      const fehler =
        "Gewählte Verbindung (Claude-Abo 2) nicht verfügbar: Ihr Limit war vor Kurzem erreicht, sie wird noch übersprungen. Ausweichen auf ChatGPT-Abo 3 ebenfalls fehlgeschlagen: Bitte unter Einstellungen › Verbindungen neu mit ChatGPT anmelden. Kostenpflichtiger API-Fallback ist durch den Kostenschutz gesperrt (Einstellungen › Verbindungen & MCP).";
      localStorage.setItem("lern.dateienTutorZu.tutor", "1");
      zustand = { ...LEER, stand: STAND, zeile: null, hinweis: false };
      await zeige(null, "tutor");
      expect(box.querySelector(".hans-unten")!.classList.contains("hans-spalte-zu")).toBe(true);

      zustand = { ...LEER, stand: STAND, zeile: fehler, hinweis: false };
      await zeige(null, "tutor");

      expect(box.querySelector(".hans-unten")!.classList.contains("hans-spalte-zu")).toBe(false);
      const statusEl = box.querySelector<HTMLElement>(".hans-status-text");
      expect(statusEl).not.toBeNull();
      expect(statusEl!.getAttribute("role")).toBe("alert");
      expect(statusEl!.classList.contains("fehler")).toBe(true);
      expect(statusEl!.textContent).toContain("Gewählte Verbindung (Claude-Abo 2) nicht verfügbar");
      expect(statusEl!.textContent).toContain("Kostenschutz gesperrt");
    });
  });

  it("moves tutor to the bottom even when the Tafel is open, hides the Tafel, and re-docks if Tafel opens again (FB3452)", async () => {
    hansKachelBus.zuruecksetzen();
    localStorage.removeItem("lern.tutorSeite.tutor");
    try {
      await zeige(null, "tutor");
      const unten = () => box.querySelector<HTMLElement>(".hans-unten")!;
      expect(unten().classList.contains("hans-seite")).toBe(true);

      await act(async () => hansKachelBus.oeffne(0, { kontext: "tutor" }));
      expect(box.querySelector('[data-testid="hans-kachel-buehne"]')).not.toBeNull();

      const nachUnten = box.querySelector<HTMLButtonElement>('button[aria-label="Tutor in die Mitte"]')!;
      expect(nachUnten).not.toBeNull();
      await act(async () => nachUnten.click());

      expect(unten().classList.contains("hans-seite")).toBe(false);
      expect(localStorage.getItem("lern.tutorSeite.tutor")).toBe("unten");
      expect(hansKachelBus.standFuer("tutor").offen).toBe(false);
      expect(box.querySelector('[data-testid="hans-kachel-buehne"]')).toBeNull();

      // Opening the Tafel again later re-docks the tutor to the side.
      await act(async () => hansKachelBus.oeffne(0, { kontext: "tutor" }));
      expect(unten().classList.contains("hans-seite")).toBe(true);
      expect(box.querySelector('[data-testid="hans-kachel-buehne"]')).not.toBeNull();
    } finally {
      hansKachelBus.zuruecksetzen();
      localStorage.removeItem("lern.tutorSeite.tutor");
    }
  });

  it("renders compact side-question status badge and 1-click return button in DE and EN (Karte 3352)", async () => {
    const { setzeAppSprache } = await import("../../einstellungen/appSprache");
    const { lektionApi, plan } = await import("../../brett/lektion");
    const { tutorBrett } = await import("../../brett/seite");
    const standSpy = vi.spyOn(lektionApi, "stand").mockResolvedValue({
      plan: "P1",
      ablauf: "lektion",
      fertig: false,
      selbst: false,
      schritte: [
        { titel: "Einstieg", stand: "besucht", teile: [] },
        { titel: "Gauß-Verfahren", stand: "aktuell", teile: [] },
        { titel: "Übung", stand: "kommend", teile: [] },
      ],
    });
    const zurueck = vi.fn(() => {
      chat.setze({ seitenast: null, angehalten: false, halt: false });
    });
    try {
      await plan.lies("B_SA_UI");
      tutorBrett.setze({ art: "brett", brett: "B_SA_UI", titel: "Gauß" });
      await act(async () => {
        setzeAppSprache("de");
        chat.setze({
          angehalten: true,
          seitenast: { brett: "B_SA_UI", plan: "P1", punkt: 1, zeile: 0, zurueck },
        });
      });
      await zeige(null, "tutor");

      const badgeDe = box.querySelector('[data-testid="hans-seitenast-badge"]');
      const btnDe = box.querySelector<HTMLButtonElement>('[data-testid="hans-seitenast-zurueck"]');
      expect(badgeDe?.textContent).toBe("Zwischenfrage · Schritt 2/3 pausiert");
      expect(btnDe?.textContent).toBe("Zurück zu Schritt 2");

      // Switch to EN and verify English labels.
      await act(async () => setzeAppSprache("en"));
      expect(box.querySelector('[data-testid="hans-seitenast-badge"]')?.textContent).toBe("Side question · Step 2/3 paused");
      expect(box.querySelector('[data-testid="hans-seitenast-zurueck"]')?.textContent).toBe("Back to step 2");

      // 1-click return invokes callback and closes the side-question strip.
      await act(async () => box.querySelector<HTMLButtonElement>('[data-testid="hans-seitenast-zurueck"]')!.click());
      expect(zurueck).toHaveBeenCalledTimes(1);
      expect(box.querySelector('[data-testid="hans-seitenast-leiste"]')).toBeNull();
    } finally {
      await act(async () => {
        setzeAppSprache("de");
        chat.setze({ seitenast: null, angehalten: false, halt: false });
      });
      standSpy.mockRestore();
      plan.leere();
      tutorBrett.setze(null);
    }
  });
});

