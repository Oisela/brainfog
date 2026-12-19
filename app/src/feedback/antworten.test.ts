// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FeedbackEintrag } from "../einstellungen/befehle";
import { feedbackListe } from "../einstellungen/befehle";
import {
  antwortSignatur,
  beobachteAntworten,
  hakeAntwortAb,
  ladeFeedbackAntworten,
  nachhakenText,
  setzeAntwortenFuerTest,
  setzeAntwortenZurueck,
  ungeleseneAntworten,
  ungeleseneAntwortenStand,
} from "./antworten";

vi.mock("../einstellungen/befehle", async (original) => ({
  ...(await original<typeof import("../einstellungen/befehle")>()),
  feedbackListe: vi.fn(async () => []),
}));

function eintrag(teil: Partial<FeedbackEintrag> = {}): FeedbackEintrag {
  return {
    id: "01JD0000000000000000000001",
    titel: "Tastenkürzel fehlt",
    art: "wunsch",
    erstellt: "2026-12-10T10:00:00+01:00",
    ansicht: "heute",
    status: "erledigt",
    antwort: "Geht schon mit Strg+M",
    antwort_am: "2026-12-11T09:00:00+01:00",
    ...teil,
  };
}

describe("feedback/antworten", () => {
  beforeEach(() => {
    localStorage.clear();
    setzeAntwortenZurueck();
    vi.mocked(feedbackListe).mockReset();
    vi.mocked(feedbackListe).mockResolvedValue([]);
  });

  afterEach(() => {
    setzeAntwortenZurueck();
    localStorage.clear();
  });

  it("erkennt nur nicht-leere Antworten als ungelesen und erkennt neue Antworten auf dieselbe ID", () => {
    const offen = eintrag({ id: "fb-1", antwort: null, antwort_am: null });
    const leer = eintrag({ id: "fb-2", antwort: "   ", antwort_am: null });
    const beantwortet = eintrag({ id: "fb-3", antwort: "Behoben in v0.8.46", antwort_am: "2026-12-11" });

    expect(antwortSignatur(offen)).toBeNull();
    expect(antwortSignatur(leer)).toBeNull();
    expect(ungeleseneAntworten([offen, leer, beantwortet], {}).map((e) => e.id)).toEqual(["fb-3"]);

    const gelesen = { "fb-3": antwortSignatur(beantwortet)! };
    expect(ungeleseneAntworten([beantwortet], gelesen)).toEqual([]);

    const aktualisiert = eintrag({ id: "fb-3", antwort: "Jetzt auch im Fokus-Modus", antwort_am: "2026-12-12" });
    expect(ungeleseneAntworten([aktualisiert], gelesen).map((e) => e.id)).toEqual(["fb-3"]);
  });

  it("hakt Antworten ab, persistiert im lokalen Speicher und benachrichtigt Beobachter", async () => {
    const a = eintrag({ id: "fb-a", titel: "Knopf zu klein", antwort: "Behoben in v0.8.46" });
    const b = eintrag({ id: "fb-b", titel: "Kürzel gesucht", antwort: "Geht schon mit Strg+M" });
    vi.mocked(feedbackListe).mockResolvedValue([a, b]);

    const melde = vi.fn();
    const stopp = beobachteAntworten(melde);
    try {
      await ladeFeedbackAntworten();
      expect(ungeleseneAntwortenStand().map((e) => e.id)).toEqual(["fb-a", "fb-b"]);
      expect(melde).toHaveBeenCalled();

      hakeAntwortAb(a);
      expect(ungeleseneAntwortenStand().map((e) => e.id)).toEqual(["fb-b"]);

      // Persisted across a fresh load from the vault.
      setzeAntwortenFuerTest([]);
      await ladeFeedbackAntworten();
      expect(ungeleseneAntwortenStand().map((e) => e.id)).toEqual(["fb-b"]);
    } finally {
      stopp();
    }
  });

  it("ignoriert Ladefehler still (z. B. ohne offenen Vault)", async () => {
    vi.mocked(feedbackListe).mockRejectedValueOnce(new Error("kein Vault"));
    await expect(ladeFeedbackAntworten()).resolves.toEqual([]);
    expect(ungeleseneAntwortenStand()).toEqual([]);
  });

  it("baut den Nachhaken-Text mit Bezug auf das alte Feedback, ohne Entwurf zu verlieren oder zu doppeln", () => {
    const alt = eintrag({ id: "fb-42", titel: "Kürzel fehlt" });
    const vor = nachhakenText(alt, "");
    expect(vor).toContain("Kürzel fehlt");
    expect(vor).toContain("fb-42");

    const mitEntwurf = nachhakenText(alt, "Klappt im Fokus-Modus nicht");
    expect(mitEntwurf).toContain("Kürzel fehlt");
    expect(mitEntwurf).toContain("Klappt im Fokus-Modus nicht");

    expect(nachhakenText(alt, mitEntwurf)).toBe(mitEntwurf);
  });
});
