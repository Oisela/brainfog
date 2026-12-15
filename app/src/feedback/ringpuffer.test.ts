// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BuehnenZustand } from "../buehne/api";
import {
  KONSOLE_MAX,
  fangeInvokeFehler,
  leseFehler,
  meldeAppFehler,
  setzeFehlerZurueck,
} from "./konsole";
import { setzeKontext, setzeKontextZurueck } from "./kontext";
import { FEEDBACK_UI } from "./markierung";
import {
  KONTEXT_MAX_BYTES,
  SPUR_MAX,
  baueKontextAbschnitt,
  leseSpur,
  leseTutorAufrufe,
  leseTutorNachrichten,
  merkeSpur,
  merkeTutorAufruf,
  merkeTutorNachricht,
  mitKontext,
  setzeRingpufferZurueck,
  starteSpur,
} from "./ringpuffer";

const MITTAG = new Date(2026, 9, 29, 12, 3, 4);

beforeEach(() => {
  setzeFehlerZurueck();
  setzeKontextZurueck();
  setzeRingpufferZurueck();
});

afterEach(() => {
  document.body.innerHTML = "";
});

describe("Ringpuffer: Klicks und Ortswechsel", () => {
  it("keeps at most 15 entries (SPUR_MAX), oldest first", () => {
    expect(SPUR_MAX).toBe(15);
    for (let i = 0; i < SPUR_MAX + 5; i++) {
      merkeSpur(`Klick: button „Nr ${i}“`, MITTAG);
    }
    const liste = leseSpur();
    expect(liste).toHaveLength(SPUR_MAX);
    expect(liste[0]).toBe("12:03:04 Klick: button „Nr 5“");
    expect(liste[SPUR_MAX - 1]).toBe(`12:03:04 Klick: button „Nr ${SPUR_MAX + 4}“`);
  });

  it("captures clicks without typed text, ignores feedback UI, and records view changes", () => {
    document.body.innerHTML = `
      <div data-ansicht="lernen">
        <button class="primaer"><span>Weiter</span></button>
        <textarea aria-label="Antwort">Geheime Herleitung 42</textarea>
        <div ${FEEDBACK_UI}><button>Senden</button></div>
      </div>
    `;
    const stopp = starteSpur(document, () => MITTAG);
    // Second call is idempotent.
    const zweites = starteSpur(document, () => MITTAG);

    (document.querySelector("button.primaer span") as HTMLElement).click();
    (document.querySelector("textarea") as HTMLElement).click();
    (document.querySelector(`[${FEEDBACK_UI}] button`) as HTMLElement).click();
    setzeKontext({ ansicht: "tutor", lektion: "L-OPTIK", schritt: "s-2" });

    const spur = leseSpur();
    expect(spur).toEqual([
      '12:03:04 Klick: div[data-ansicht="lernen"] > button.primaer „Weiter“',
      '12:03:04 Klick: div[data-ansicht="lernen"] > textarea[aria-label="Antwort"] „Antwort“',
      "12:03:04 Ansicht: tutor, Lektion: L-OPTIK, Schritt: s-2",
    ]);
    expect(spur.join("\n")).not.toContain("Geheime Herleitung");

    zweites();
    stopp();
    // After stop, no more events are recorded.
    (document.querySelector("button.primaer") as HTMLElement).click();
    expect(leseSpur()).toHaveLength(3);
  });

  it("redacts secrets and paths in trace entries", () => {
    merkeSpur("Klick: /home/alice/vault/skript.pdf https://user:secret@host.example/a", MITTAG);
    const [eintrag] = leseSpur();
    expect(eintrag).toContain("~/vault/skript.pdf");
    expect(eintrag).toContain("[Adresse]");
    expect(eintrag).not.toContain("alice");
    expect(eintrag).not.toContain("secret");
  });
});

describe("Zentraler Fehler-Hook und 10er-Ringpuffer", () => {
  it("keeps at most 10 errors (KONSOLE_MAX)", () => {
    expect(KONSOLE_MAX).toBe(10);
    for (let i = 0; i < 14; i++) {
      meldeAppFehler("sync", `Sync-Fehler ${i}`, MITTAG);
    }
    const fehler = leseFehler();
    expect(fehler).toHaveLength(10);
    expect(fehler[0]).toBe("12:03:04 [sync] Sync-Fehler 4");
    expect(fehler[9]).toBe("12:03:04 [sync] Sync-Fehler 13");
  });

  it("records Tauri invoke rejections without leaking command args and rethrows unchanged", async () => {
    const rohFehler = "Vault gesperrt bei /home/bob/vault mit Bearer geheim123";
    const internals = {
      invoke: vi.fn(async (_cmd: string, _args?: unknown) => {
        throw rohFehler;
      }),
    };
    const ziel = { __TAURI_INTERNALS__: internals };
    const weg = fangeInvokeFehler(ziel, () => MITTAG);

    await expect(
      ziel.__TAURI_INTERNALS__.invoke("sync_jetzt", { token: "sk-ant-supersecret999" }),
    ).rejects.toBe(rohFehler);

    const fehler = leseFehler();
    expect(fehler).toHaveLength(1);
    expect(fehler[0]).toContain("[invoke:sync_jetzt]");
    expect(fehler[0]).toContain("~/vault");
    expect(fehler[0]).toContain("Bearer [Schlüssel]");
    expect(fehler[0]).not.toContain("bob");
    expect(fehler[0]).not.toContain("geheim123");
    expect(fehler[0]).not.toContain("sk-ant-supersecret999");

    weg();
  });

  it("wraps non-writable, non-configurable invoke defined via Object.defineProperty like Tauri 2", async () => {
    const rohFehler = "Ablage nicht lesbar";
    const internals: { invoke?: (cmd: string, args?: unknown) => Promise<unknown>; marker: string } = {
      marker: "erhalten",
    };
    Object.defineProperty(internals, "invoke", {
      value: vi.fn(async (_cmd: string, _args?: unknown) => {
        throw rohFehler;
      }),
    });
    const ziel: { __TAURI_INTERNALS__?: typeof internals } = { __TAURI_INTERNALS__: internals };
    const weg = fangeInvokeFehler(ziel, () => MITTAG);

    expect(ziel.__TAURI_INTERNALS__?.marker).toBe("erhalten");
    await expect(ziel.__TAURI_INTERNALS__?.invoke?.("feedback_bild_lesen", { pfad: "x" })).rejects.toBe(rohFehler);

    const fehler = leseFehler();
    expect(fehler).toHaveLength(1);
    expect(fehler[0]).toBe("12:03:04 [invoke:feedback_bild_lesen] Ablage nicht lesbar");

    weg();
    expect(ziel.__TAURI_INTERNALS__).toBe(internals);
    setzeFehlerZurueck();
    await expect(ziel.__TAURI_INTERNALS__?.invoke?.("feedback_bild_lesen")).rejects.toBe(rohFehler);
    expect(leseFehler()).toHaveLength(0);
  });

  it("deduplicates the exact same rejected error reported by invoke and a controller in the same turn", async () => {
    const grund = "Budget-Stopp erreicht";
    const internals = {
      invoke: vi.fn(async (_cmd: string) => {
        throw grund;
      }),
    };
    const ziel = { __TAURI_INTERNALS__: internals };
    const weg = fangeInvokeFehler(ziel, () => MITTAG);

    try {
      await ziel.__TAURI_INTERNALS__.invoke("tutor_frei_frage");
    } catch (e) {
      meldeAppFehler("tutor", e, MITTAG);
    }

    expect(leseFehler()).toHaveLength(1);
    expect(leseFehler()[0]).toContain("[invoke:tutor_frei_frage]");
    weg();
  });
});

describe("## Kontext-Schnappschuss", () => {
  const musterZustand: BuehnenZustand = {
    ansicht: "tutor",
    pdf: { datei: "optik/skript.pdf", seite: 14 },
    lektion: { id: "L-BEUGUNG", schritt: "s-3" },
    buehne: { art: "pdf", datei: "optik/skript.pdf", seite: 14 },
    buehne_wartet: null,
    applet: { key: "gitter-sim", werte: { d: 2 }, preset: null, messwerte: {}, t: null },
    split: true,
    links: null,
    brett: { id: "B-42", schritt: 2, schritte: 5 },
    t: null,
  };

  it("formats appZustand, tutor messages, tool calls, recent clicks and errors cleanly", () => {
    merkeTutorNachricht("Weil die Gangunterschiede nicht nur bei ganzen Wellenlängen konstruktiv interferieren.");
    merkeTutorNachricht("Schau dir das Applet gitter-sim an.");
    merkeTutorAufruf({ name: "tutor_frei_frage", abgelehnt: false, modell: "claude-sonnet" }, MITTAG);
    merkeTutorAufruf({ name: "vorhaben:notiz_schreiben", abgelehnt: true, modell: "claude-sonnet" }, MITTAG);
    merkeSpur('Klick: button „Weiter“', MITTAG);
    meldeAppFehler("sync", "Netzwerk nicht erreichbar", MITTAG);

    const abschnitt = baueKontextAbschnitt({ zustand: musterZustand });
    expect(abschnitt.startsWith("## Kontext\n\n")).toBe(true);
    expect(abschnitt).toContain("Ansicht: tutor (Split)");
    expect(abschnitt).toContain("Bühne: pdf (optik/skript.pdf, S. 14)");
    expect(abschnitt).toContain("PDF: optik/skript.pdf S. 14");
    expect(abschnitt).toContain("Lektion: L-BEUGUNG (s-3)");
    expect(abschnitt).toContain("Brett: B-42 (2/5)");
    expect(abschnitt).toContain("Applet: gitter-sim");
    expect(abschnitt).toContain("Tutor:");
    expect(abschnitt).toContain("gitter-sim");
    expect(abschnitt).toContain("Tool-Calls:");
    expect(abschnitt).toContain("tutor_frei_frage (ok, claude-sonnet)");
    expect(abschnitt).toContain("vorhaben:notiz_schreiben (abgelehnt, claude-sonnet)");
    expect(abschnitt).toContain("Spur:");
    expect(abschnitt).toContain('12:03:04 Klick: button „Weiter“');
    expect(abschnitt).toContain("Fehler:");
    expect(abschnitt).toContain("[sync] Netzwerk nicht erreichbar");
  });

  it("keeps at most 3 recent tutor messages and filters secrets via konsole.bereinige()", () => {
    for (let i = 1; i <= 5; i++) {
      merkeTutorNachricht(`Nachricht ${i} von alice@example.org mit sk-ant-1234567890 und /home/alice/geheim`);
    }
    expect(leseTutorNachrichten()).toHaveLength(3);
    merkeTutorAufruf({ name: "tool", abgelehnt: false, modell: "https://geheim.example/api" }, MITTAG);
    expect(leseTutorAufrufe()).toHaveLength(1);

    const abschnitt = baueKontextAbschnitt({
      zustand: { ...musterZustand, pdf: { datei: "/Users/alice/optik.pdf", seite: 1 }, buehne: null },
    });
    expect(abschnitt).not.toContain("Nachricht 1");
    expect(abschnitt).not.toContain("Nachricht 2");
    expect(abschnitt).toContain("Nachricht 5");
    expect(abschnitt).not.toContain("alice");
    expect(abschnitt).not.toContain("sk-ant-");
    expect(abschnitt).not.toContain("geheim.example");
    expect(abschnitt).toContain("[E-Mail]");
    expect(abschnitt).toContain("[Schlüssel]");
    expect(abschnitt).toContain("[Adresse]");
    expect(abschnitt).toContain("~/optik.pdf");
  });

  it("enforces the hard <= 2560 bytes UTF-8 limit even with multi-byte characters", () => {
    expect(KONTEXT_MAX_BYTES).toBe(2560);
    for (let i = 0; i < 15; i++) {
      merkeSpur(`Klick: button „Sehr langer Eintrag äöüß 🚀 ${i} ${"x".repeat(200)}“`, MITTAG);
    }
    for (let i = 0; i < 10; i++) {
      meldeAppFehler("invoke:test", `Ärgerlicher Fehler äöüß 🔥 ${i} ${"y".repeat(250)}`, MITTAG);
    }
    for (let i = 0; i < 3; i++) {
      merkeTutorNachricht(`Lange Erklärung äöüß 📐 ${i} ${"z".repeat(250)}`);
    }
    for (let i = 0; i < 6; i++) {
      merkeTutorAufruf({ name: `werkzeug_${i}_${"w".repeat(60)}`, abgelehnt: i % 2 === 0, modell: "claude-opus" }, MITTAG);
    }

    const abschnitt = baueKontextAbschnitt({ zustand: musterZustand });
    const bytes = new TextEncoder().encode(abschnitt).length;
    expect(bytes).toBeLessThanOrEqual(KONTEXT_MAX_BYTES);
    expect(abschnitt.startsWith("## Kontext\n\n")).toBe(true);
    expect(abschnitt.endsWith("…\n")).toBe(true);
    // Must not contain replacement character from broken UTF-8/surrogate slicing.
    expect(abschnitt).not.toContain("\uFFFD");
  });

  it("appends ## Kontext via mitKontext without altering empty input", () => {
    expect(mitKontext("Hallo", "")).toBe("Hallo");
    expect(mitKontext("Hallo\n", "## Kontext\n\n- Ansicht: heute\n")).toBe("Hallo\n\n## Kontext\n\n- Ansicht: heute\n");
  });
});
