import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  KONSOLE_MAX,
  ZEILE_MAX,
  fangeKonsolenfehler,
  formatiere,
  leseFehler,
  merkeFehler,
  mitKonsolenfehlern,
  setzeFehlerZurueck,
  vergissFehler,
} from "./konsole";

beforeEach(setzeFehlerZurueck);

const MITTAG = new Date(2026, 9, 29, 12, 3, 4);

describe("merkeFehler", () => {
  it("keeps only the newest errors, oldest first", () => {
    for (let i = 0; i < KONSOLE_MAX + 3; i++) merkeFehler(`Fehler ${i}`, MITTAG);
    const f = leseFehler();
    expect(f).toHaveLength(KONSOLE_MAX);
    expect(f[0]).toBe(`12:03:04 Fehler 3`);
    expect(f[KONSOLE_MAX - 1]).toBe(`12:03:04 Fehler ${KONSOLE_MAX + 2}`);
  });

  it("cuts long errors and puts them on one line", () => {
    merkeFehler("a\nb\r\nc", MITTAG);
    merkeFehler("x".repeat(ZEILE_MAX * 2), MITTAG);
    const [kurz, lang] = leseFehler();
    expect(kurz).toBe("12:03:04 a ⏎ b ⏎ c");
    expect(Array.from(lang).length).toBeLessThanOrEqual(ZEILE_MAX + 10);
    expect(lang.endsWith("…")).toBe(true);
  });

  it("hands out a copy", () => {
    merkeFehler("eins", MITTAG);
    leseFehler().push("zwei");
    expect(leseFehler()).toHaveLength(1);
  });

  it("redacts secrets, URLs, emails and home paths before keeping errors", () => {
    merkeFehler(
      "Fehler bei https://user:pass@kalender.example/geheim.ics mit sk-ant-12345678 Bearer tok123 AIzaSyB1234567890abcdefghijklmnopqrstuv /home/alice/vault",
      MITTAG,
    );
    const [zeile] = leseFehler();
    expect(zeile).toContain("[Adresse]");
    expect(zeile).toContain("[Schlüssel]");
    expect(zeile).toContain("~/vault");
    expect(zeile).not.toContain("pass");
    expect(zeile).not.toContain("geheim");
    expect(zeile).not.toContain("sk-ant-");
    expect(zeile).not.toContain("tok123");
    expect(zeile).not.toContain("AIza");
    expect(zeile).not.toContain("alice");
  });
});

describe("vergissFehler", () => {
  it("sends an error only with the first feedback, keeps newer ones", () => {
    merkeFehler("alt", MITTAG);
    const erstes = mitKonsolenfehlern("Erstes.", leseFehler());
    vergissFehler(leseFehler());
    merkeFehler("neu", MITTAG);
    const zweites = mitKonsolenfehlern("Zweites.", leseFehler());
    expect(erstes).toContain("alt");
    expect(zweites).not.toContain("alt");
    expect(zweites).toContain("neu");
  });
});

describe("formatiere", () => {
  it("names errors by type and message", () => {
    expect(formatiere([new TypeError("x is undefined")])).toBe("TypeError: x is undefined");
    expect(formatiere(["Laden fehlgeschlagen:", 404, { pfad: "a" }])).toBe('Laden fehlgeschlagen: 404 {"pfad":"a"}');
  });

  it("survives values that cannot be serialized", () => {
    const ring: Record<string, unknown> = {};
    ring.selbst = ring;
    expect(formatiere([ring])).toBe("[object Object]");
  });
});

describe("mitKonsolenfehlern", () => {
  it("leaves the text alone without errors", () => {
    expect(mitKonsolenfehlern("Der Knopf fehlt.", [])).toBe("Der Knopf fehlt.");
  });

  it("appends the errors as their own section after the learner's text", () => {
    const t = mitKonsolenfehlern("Der Knopf fehlt.\n", ["12:03:04 TypeError: x"]);
    expect(t).toBe("Der Knopf fehlt.\n\n## Konsolenfehler\n\n- `12:03:04 TypeError: x`\n");
    // The title of the feedback file comes from the first line; it must stay the learner's.
    expect(t.split("\n")[0]).toBe("Der Knopf fehlt.");
  });

  it("keeps backticks in an error from breaking the code span", () => {
    expect(mitKonsolenfehlern("A", ["`x` fehlt"])).toContain("- `` `x` fehlt ``");
  });

  it("redacts secrets in errors passed to mitKonsolenfehlern", () => {
    const t = mitKonsolenfehlern("A", ["12:03:04 Fehler https://a.b/geheim?k=1 ghp_1234567890abcdef"]);
    expect(t).toContain("[Adresse]");
    expect(t).toContain("[Schlüssel]");
    expect(t).not.toContain("geheim");
    expect(t).not.toContain("ghp_");
  });

  it("redacts profile folders with spaces and Windows paths in objects through the console buffer to feedback", () => {
    merkeFehler(
      formatiere([
        "Lesefehler:",
        "/Users/Max Mustermann/Dokumente/vault",
        {
          pfad: "C:\\Users\\Max Mustermann\\AppData\\Local\\vault",
          home: "C:\\Users\\Anna Maria",
        },
      ]),
      MITTAG,
    );
    const feedback = mitKonsolenfehlern("Problem beim Laden.", leseFehler());
    expect(feedback).toContain("~/Dokumente/vault");
    expect(feedback).toContain("AppData");
    expect(feedback).not.toContain("Max");
    expect(feedback).not.toContain("Mustermann");
    expect(feedback).not.toContain("Anna");
    expect(feedback).not.toContain("Maria");
    expect(feedback).not.toContain("C:\\\\Users");
  });

  it("redacts full URLs containing apostrophes including trailing tokens", () => {
    merkeFehler(
      "Kalenderfehler: https://kalender.example/O'Neill/plan.ics?token=synth_secret_98765 fehlgeschlagen",
      MITTAG,
    );
    const feedback = mitKonsolenfehlern("Kalender lädt nicht.", leseFehler());
    expect(feedback).toContain("[Adresse]");
    expect(feedback).not.toContain("O'Neill");
    expect(feedback).not.toContain("synth_secret_98765");
  });
});

describe("fangeKonsolenfehler", () => {
  function fakeFenster() {
    const lauscher = new Map<string, (e: Event) => void>();
    const konsole = { error: vi.fn() };
    const fenster = {
      console: konsole,
      addEventListener: (typ: string, f: (e: Event) => void) => void lauscher.set(typ, f),
      removeEventListener: (typ: string) => void lauscher.delete(typ),
    };
    // Plain objects stand in for ErrorEvent and PromiseRejectionEvent (no DOM in node).
    const feuere = (typ: string, e: object) => lauscher.get(typ)?.(e as Event);
    return { fenster, konsole, lauscher, feuere };
  }

  it("records console.error, uncaught errors and rejections, and can be undone", () => {
    const { fenster, konsole, lauscher, feuere } = fakeFenster();
    const original = konsole.error;
    const weg = fangeKonsolenfehler(fenster, () => MITTAG);

    fenster.console.error("Applet:", new Error("kaputt"));
    expect(original).toHaveBeenCalledWith("Applet:", expect.any(Error));
    feuere("error", { error: new RangeError("zu groß"), message: "Uncaught RangeError: zu groß" });
    feuere("unhandledrejection", { reason: "Vault fehlt" });
    feuere("error", { error: null, message: "Script error." });

    expect(leseFehler()).toEqual([
      "12:03:04 Applet: Error: kaputt",
      "12:03:04 RangeError: zu groß",
      "12:03:04 Unbehandelt: Vault fehlt",
      "12:03:04 Script error.",
    ]);

    weg();
    expect(fenster.console.error).toBe(original);
    expect(lauscher.size).toBe(0);
  });

  it("installs only once", () => {
    const { fenster } = fakeFenster();
    const weg = fangeKonsolenfehler(fenster, () => MITTAG);
    const zweites = fangeKonsolenfehler(fenster, () => MITTAG);
    fenster.console.error("einmal");
    expect(leseFehler()).toEqual(["12:03:04 einmal"]);
    zweites();
    weg();
  });
});
