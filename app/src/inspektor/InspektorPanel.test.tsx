// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatiereBytes, type DbSpeicherBericht, type FeedbackPaket, type TraceSnapshot } from "./api";
import { InspektorPanel } from "./InspektorPanel";

const TRACE: TraceSnapshot = {
  statistik: { kapazitaet: 500, eintraege: 3, gesamt: 53, verworfen: 50, fehler: 1 },
  eintraege: [
    {
      seq: 50,
      zeit: "2026-12-22T11:59:59.000Z",
      kategorie: "ipc",
      ereignis: "fenster_farbe",
      status: "gesendet",
    },
    {
      seq: 51,
      zeit: "2026-12-22T12:00:00.123Z",
      kategorie: "db",
      ereignis: "heute_laden",
      dauer_ms: 4,
      status: "ok",
    },
    {
      seq: 52,
      zeit: "2026-12-22T12:00:01.456Z",
      kategorie: "llm",
      ereignis: "tutor_frage",
      dauer_ms: 340,
      status: "fehler",
      fehlercode: "timeout",
    },
  ],
};

const DB_BERICHT: DbSpeicherBericht = {
  schreibgeschuetzt: true,
  vault_schema_version: 1,
  index_db: {
    vorhanden: true,
    gueltig_header: true,
    schema_version: 4,
    page_size_bytes: 4096,
    page_count: 16,
    datei_bytes: 65536,
    wal_bytes: 2048,
    shm_bytes: 32768,
    letzte_index_zeit: "2026-12-22T11:58:00Z",
  },
  speicher: [
    { bereich: ".lern", bytes: 120_000, dateien: 12, gekappt: false },
    { bereich: ".lern/pdf-text", bytes: 20_000, dateien: 3, gekappt: false },
  ],
  tabellen: [
    { name: "knoten", bereich: "objekte", anzahl: 14, unlesbar: 0 },
    { name: "reviews", bereich: "log", anzahl: 88, unlesbar: 1, zuletzt: "2026-12-22T10:00:00Z" },
  ],
  ki_aufrufe: 7,
  ki_offen: 0,
  fehler_anzahl: 1,
  sync_zuletzt: "2026-12-22T11:55:00Z",
  gemessen_am: "2026-12-22T12:00:02Z",
};

const PAKET: FeedbackPaket = {
  format_version: 1,
  erstellt_am: "2026-12-22T12:00:03Z",
  app_version: "0.8.61",
  os: "linux",
  arch: "x86_64",
  redaktion_aktiv: true,
  trace_statistik: TRACE.statistik,
  trace_auszug: TRACE.eintraege,
  db_speicher: DB_BERICHT,
};

const aufrufe: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
let traceFehler: string | null = null;
let dbFehler: string | null = null;
let aktuellesTrace: TraceSnapshot = TRACE;

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
    aufrufe.push({ cmd, args });
    if (cmd === "inspektor_trace_lesen") {
      if (traceFehler) throw traceFehler;
      const kat = args?.kategorie as string | undefined;
      const nurFehler = Boolean(args?.nurFehler);
      const eintraege = aktuellesTrace.eintraege.filter(
        (e) => (!kat || e.kategorie === kat) && (!nurFehler || e.status === "fehler"),
      );
      return { statistik: aktuellesTrace.statistik, eintraege };
    }
    if (cmd === "inspektor_trace_leeren") {
      aktuellesTrace = {
        statistik: { kapazitaet: 500, eintraege: 0, gesamt: 0, verworfen: 0, fehler: 0 },
        eintraege: [],
      };
      return undefined;
    }
    if (cmd === "inspektor_db_speicher") {
      if (dbFehler) throw dbFehler;
      return DB_BERICHT;
    }
    if (cmd === "inspektor_feedback_paket") {
      return PAKET;
    }
    throw `unbekannter Befehl ${cmd}`;
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function spuelen() {
  for (let i = 0; i < 6; i++) await Promise.resolve();
}

describe("InspektorPanel", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    aufrufe.length = 0;
    traceFehler = null;
    dbFehler = null;
    aktuellesTrace = TRACE;
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    });
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });

  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
  });

  it("formatiert Bytes lesbar", () => {
    expect(formatiereBytes(0)).toBe("0 B");
    expect(formatiereBytes(512)).toBe("512 B");
    expect(formatiereBytes(2048)).toBe("2,0 KB");
    expect(formatiereBytes(2 * 1024 * 1024)).toBe("2,0 MB");
  });

  it("zeigt Live-Trace, Filter, Ringpuffer-Statistik und Leeren", async () => {
    await act(async () => {
      root.render(<InspektorPanel />);
      await spuelen();
    });
    expect(ziel.textContent).toContain("fenster_farbe");
    expect(ziel.textContent).toContain("Gesendet");
    expect(ziel.textContent).toContain("heute_laden");
    expect(ziel.textContent).toContain("tutor_frage");
    expect(ziel.textContent).toContain("timeout");
    expect(ziel.textContent).toContain("50 verworfen");

    const nurFehlerKnopf = Array.from(ziel.querySelectorAll("button")).find((b) => b.textContent === "Nur Fehler");
    await act(async () => {
      nurFehlerKnopf!.click();
      await spuelen();
    });
    expect(
      aufrufe.some((a) => a.cmd === "inspektor_trace_lesen" && a.args?.nurFehler === true),
    ).toBe(true);
    expect(ziel.textContent).toContain("tutor_frage");
    expect(ziel.textContent).not.toContain("heute_laden");
    expect(ziel.textContent).not.toContain("fenster_farbe");
    await act(async () => {
      nurFehlerKnopf!.click();
      await spuelen();
    });

    const llmKnopf = Array.from(ziel.querySelectorAll("button")).find((b) => b.textContent === "LLM");
    await act(async () => {
      llmKnopf!.click();
      await spuelen();
    });
    expect(ziel.textContent).toContain("tutor_frage");
    expect(ziel.textContent).not.toContain("heute_laden");

    const leerenKnopf = Array.from(ziel.querySelectorAll("button")).find((b) => b.textContent === "Leeren");
    await act(async () => {
      leerenKnopf!.click();
      await spuelen();
    });
    expect(aufrufe.some((a) => a.cmd === "inspektor_trace_leeren")).toBe(true);
    expect(ziel.textContent).toContain("Noch keine Trace-Einträge");
  });

  it("zeigt Fehlerzustand im Live-Trace", async () => {
    traceFehler = "Trace nicht lesbar";
    await act(async () => {
      root.render(<InspektorPanel />);
      await spuelen();
    });
    expect(ziel.querySelector('[role="alert"]')?.textContent).toContain("Trace nicht lesbar");
  });

  it("zeigt Read-only DB-/Speicher-Metriken im zweiten Tab", async () => {
    await act(async () => {
      root.render(<InspektorPanel />);
      await spuelen();
    });
    const dbTab = Array.from(ziel.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find((b) =>
      b.textContent?.includes("DB/Speicher"),
    );
    await act(async () => {
      dbTab!.click();
      await spuelen();
    });
    expect(ziel.textContent).toContain("Schreibgeschützt");
    expect(ziel.textContent).toContain("Schema 4");
    expect(ziel.textContent).toContain("knoten");
    expect(ziel.textContent).toContain("reviews");
    expect(ziel.textContent).toContain(".lern/pdf-text");
  });

  it("erzeugt und kopiert das anonymisierte 1-Klick-Feedback-Paket", async () => {
    await act(async () => {
      root.render(<InspektorPanel />);
      await spuelen();
    });
    const paketTab = Array.from(ziel.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find((b) =>
      b.textContent?.includes("1-Klick-Paket"),
    );
    await act(async () => {
      paketTab!.click();
      await spuelen();
    });
    const knopf = ziel.querySelector<HTMLButtonElement>("button.primaer");
    expect(knopf?.textContent).toContain("Paket erzeugen");
    await act(async () => {
      knopf!.click();
      await spuelen();
    });
    expect(aufrufe.some((a) => a.cmd === "inspektor_feedback_paket")).toBe(true);
    expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(1);
    expect(ziel.querySelector("pre")?.textContent).toContain('"redaktion_aktiv": true');
    expect(ziel.querySelector("pre")?.textContent).toContain('"app_version": "0.8.61"');
  });

  it("meldet das fertige Paket auch, wenn nur das Kopieren scheitert", async () => {
    vi.mocked(navigator.clipboard.writeText).mockRejectedValue(new Error("gesperrt"));
    await act(async () => {
      root.render(<InspektorPanel />);
      await spuelen();
    });
    const paketTab = Array.from(ziel.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find((b) =>
      b.textContent?.includes("1-Klick-Paket"),
    );
    await act(async () => {
      paketTab!.click();
      await spuelen();
    });
    await act(async () => {
      ziel.querySelector<HTMLButtonElement>("button.primaer")!.click();
      await spuelen();
    });
    expect(ziel.querySelector('[role="alert"]')).toBeNull();
    expect(ziel.querySelector('[role="status"]')?.textContent).toContain("Kopieren ging nicht");
    expect(ziel.querySelector("pre")?.textContent).toContain('"redaktion_aktiv": true');
  });
});
