import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import type { TutorAufgabe } from "../../../../typen/TutorAufgabe";
import type { GefuehrtApi, GefuehrtAntwort, GefuehrtStand, SitzungsAnsicht, TutorAktion, TutorSitzungZeile, TutorTreffer, Wunsch } from "./api";
import { Einstieg } from "./MitTutor";
import { Aufgabenkarte, feldTitel, Sitzung, zugKnopf } from "./Sitzung";
import { filtereSitzungen, GefuehrtSteuerung, lernpfade, naechsterSchritt, type GefuehrtZustand } from "./steuerung";

const OHNE_KEY = "Ohne API-Schlüssel bleibt der Tutor still. Du kannst ihn in den Einstellungen hinterlegen.";
const STOPP = "Budget-Stopp: 10.00 $ von 10.00 $ sind ausgegeben.";

function stand(teil: Partial<GefuehrtStand> = {}): GefuehrtStand {
  return {
    bereit: true,
    grund: null,
    key_da: true,
    budget: { budget_usd: 10, ausgegeben_usd: 0.2, rest_usd: 9.8, zeitraum: null, zeitraum_start: 1, erneuert_am: null, budget_je_verbindung: {}, ausgegeben_je_verbindung: {} },
    modelle: [
      { id: "claude-opus-5-5", name: "Claude Opus 5.5", hinweis: "Stark, Standard" },
      { id: "claude-haiku-5-5", name: "Claude Haiku 5.5", hinweis: "Günstig" },
    ],
    modell: "claude-opus-5-5",
    aufwaende: ["low", "medium", "high"],
    aufwand: "medium",
    sitzungen: [],
    fortschritt: { sitzungen: 0, beendet: 0, schritte_verstanden: 0, aufgaben: 0, aufgaben_richtig: 0 },
    quellen: [],
    ...teil,
  };
}

function ansicht(teil: Partial<SitzungsAnsicht> = {}): SitzungsAnsicht {
  return {
    id: "S1",
    thema: "Federpendel",
    modus: "lehren",
    verbindung: null,
    modell: "claude-opus-5-5",
    aufwand: "medium",
    phase: "probe",
    teil: null,
    plan: [],
    nachrichten: [],
    aufgabe: null,
    vault_aufgaben: 0,
    zug_offen: false,
    eingabe_moeglich: true,
    kernaussage: null,
    vorschlaege: [],
    vorschlaege_moeglich: false,
    quellen: [],
    kosten_usd: 0.03,
    angebote: [],
    seite: null,
    seite_moeglich: false,
    last_moeglich_min: 21,
    last_vorschlaege_min: 3,
    pdf: null,
    ...teil,
  };
}

function aufgabe(teil: Partial<TutorAufgabe> = {}): TutorAufgabe {
  return {
    id: "A1",
    text: "Wie groß ist $\\omega$?",
    quelle: "tutor",
    geprueft: false,
    versuche: 0,
    hinweise: [],
    hinweise_gesamt: 3,
    hinweis_moeglich: false,
    hinweis_live: false,
    loesung: null,
    loesung_moeglich: false,
    loesung_live: false,
    loesung_vom_tutor: false,
    bewertung: null,
    abgeschlossen: false,
    ...teil,
  };
}

function treffer(teil: Partial<TutorTreffer> = {}): TutorTreffer {
  return { lektion: "L1", titel: "Federpendel", thema: "T1", thema_titel: "Schwingungen", rolle: null, aufgaben: 1, ...teil };
}

const WUNSCH: Wunsch = { thema: "Federpendel", modus: "lehren", modell: "claude-opus-5-5", aufwand: "medium" };

function antwort(teil: Partial<GefuehrtAntwort> = {}): GefuehrtAntwort {
  return { text: "Was zieht zurück?", abgelehnt: false, kosten_usd: 0.01, warnungen: [], ...teil };
}

/** A fake shell. `zuege` counts the only calls that cost money. */
function fake(start: GefuehrtStand = stand(), a: SitzungsAnsicht = ansicht({ zug_offen: true }), gefunden: TutorTreffer[] = []) {
  let aktuell = a;
  const log = {
    zuege: [] as string[],
    aktionen: [] as TutorAktion[],
    starts: [] as string[][],
    suchen: 0,
    laden: 0,
    gelesen: [] as string[],
    fehler: null as unknown,
  };
  const api: GefuehrtApi = {
    stand: async () => start,
    suche: async () => {
      log.suchen++;
      return gefunden;
    },
    start: async (_w, lektionen) => {
      log.starts.push(lektionen);
      return aktuell;
    },
    laden: async () => {
      log.laden++;
      return aktuell;
    },
    aktion: async (_id, ak) => {
      log.aktionen.push(ak);
      aktuell = { ...aktuell, zug_offen: ak.art === "eingabe" || ak.art === "plan_ok" || aktuell.zug_offen };
      return aktuell;
    },
    zug: async (_id, art, stueck) => {
      log.zuege.push(art);
      if (log.fehler) throw log.fehler;
      stueck("Was zieht ");
      stueck("zurück?");
      aktuell = {
        ...aktuell,
        zug_offen: false,
        nachrichten: [...aktuell.nachrichten, { rolle: "tutor", text: "Was zieht zurück?", sicherheit: null, weiss_nicht: false, seiten: [] }],
      };
      return { antwort: antwort(), ansicht: aktuell };
    },
    gehirnbild: async () => ({
      fach: null,
      themen: [],
      knoten: [],
      sitzt: [],
      wackelig: [],
      fehlt: [],
      voraussetzungen: [],
      hakt: [],
      muster: [],
      uebungen: [],
      verwechslungen: [],
      material: [],
    }),
    quelleLesen: async (datei) => {
      log.gelesen.push(datei);
      return { id: "Q1", titel: "Skript", datei, seiten: 3, mit_text: true, vorhanden: true };
    },
    abbrechen: async () => {},
  };
  return { api, log, setze: (n: SitzungsAnsicht) => (aktuell = n) };
}

function einstieg(z: Partial<GefuehrtZustand>) {
  return renderToString(
    <Einstieg
      z={{ stand: null, ansicht: null, angebot: null, live: null, zeile: null, stopp: false, ...z }}
      onWunsch={() => {}}
      onStart={() => {}}
      onAngebotZu={() => {}}
      onLernpfad={() => {}}
      onOeffne={() => {}}
      modusStart="lehren"
    />,
  );
}

function sitzung(a: SitzungsAnsicht, z: Partial<GefuehrtZustand> = {}, api = fake().api) {
  return renderToString(
    <Sitzung
      steuerung={new GefuehrtSteuerung(api)}
      z={{ stand: stand(), ansicht: a, angebot: null, live: null, zeile: null, stopp: false, ...z }}
      ansicht={a}
      onZurueck={() => {}}
    />,
  );
}

function karte(t: TutorAufgabe) {
  return renderToString(<Aufgabenkarte aufgabe={t} laeuft={false} steuerung={new GefuehrtSteuerung(fake().api)} />);
}

/** The button with this text: its opening tag, to look at `disabled`. */
function knopf(html: string, text: string): string {
  const ende = html.indexOf(text);
  expect(ende, text).toBeGreaterThan(-1);
  return html.slice(html.lastIndexOf("<button", ende), ende);
}

describe("start of a session", () => {
  it("without a key offers no start; the reason stands once, in Hans' bar", async () => {
    const f = fake(stand({ bereit: false, grund: OHNE_KEY, key_da: false }));
    const s = new GefuehrtSteuerung(f.api);
    await s.lade();
    const h = einstieg(s.zustand());
    expect(h).not.toContain(OHNE_KEY);
    expect(knopf(h, "Los")).toContain("disabled");
    await s.pruefe(WUNSCH);
    await s.starte(WUNSCH, []);
    expect(f.log.suchen).toBe(0);
    expect(f.log.starts).toEqual([]);
    expect(f.log.zuege).toEqual([]);
  });

  it("shows model, effort and budget, with the current model as default", async () => {
    const s = new GefuehrtSteuerung(fake().api);
    await s.lade();
    const h = einstieg(s.zustand());
    expect(h).toMatch(/<option value="claude-opus-5-5"[^>]*selected/);
    expect(h).toContain("Claude Haiku 5.5 (Günstig)");
    expect(h).toContain("0.20 $ von 10.00 $ Budget ausgegeben");
    expect(h).toContain("Was willst du lernen?");
  });

  it("offers a finished learning path first and pays nothing for that", async () => {
    const f = fake(stand(), ansicht({ zug_offen: true }), [treffer(), treffer({ lektion: "L2", titel: "Blatt", rolle: "uebung" })]);
    const s = new GefuehrtSteuerung(f.api);
    await s.lade();
    await s.pruefe(WUNSCH);
    expect(f.log.starts).toEqual([]);
    expect(f.log.zuege).toEqual([]);
    const h = einstieg(s.zustand());
    expect(h).toContain("Dazu gibt es einen fertigen Lernpfad");
    expect(h).toContain("Lernpfad öffnen");

    await s.starte(WUNSCH, s.zustand().angebot!.treffer);
    expect(f.log.starts).toEqual([["L1", "L2"]]);
    expect(f.log.zuege).toEqual(["weiter"]);
    expect(s.zustand().angebot).toBeNull();
  });

  it("starts at once when the vault has no learning path", async () => {
    const f = fake();
    const s = new GefuehrtSteuerung(f.api);
    await s.lade();
    await s.pruefe(WUNSCH);
    expect(f.log.starts).toEqual([[]]);
    expect(f.log.zuege).toEqual(["weiter"]);
  });

  it("practice starts on the tasks found and calls no model", async () => {
    const f = fake(stand(), ansicht({ modus: "ueben", phase: "ueben", eingabe_moeglich: false }), [treffer({ rolle: "uebung" })]);
    const s = new GefuehrtSteuerung(f.api);
    await s.lade();
    await s.pruefe({ ...WUNSCH, modus: "ueben" });
    expect(f.log.starts).toEqual([["L1"]]);
    expect(f.log.zuege).toEqual([]);
  });

  it("searches earlier sessions by topic and own words; only lessons that teach are paths", () => {
    const z = (id: string, thema: string, kernaussage: string | null): TutorSitzungZeile => ({
      id,
      thema,
      modus: "lehren",
      zuletzt: "2026-10-30T10:00:00+01:00",
      beendet: false,
      kernaussage,
      kosten_usd: 0,
    });
    const liste = [z("1", "Federpendel", null), z("2", "Bragg", "Wegunterschied zählt")];
    expect(filtereSitzungen(liste, "feder").map((s) => s.id)).toEqual(["1"]);
    expect(filtereSitzungen(liste, "WEGUNTER").map((s) => s.id)).toEqual(["2"]);
    expect(filtereSitzungen(liste, " ")).toHaveLength(2);
    expect(lernpfade([treffer(), treffer({ rolle: "altaufgabe" })])).toHaveLength(1);
  });

  it("filters sessions ignoring umlauts, ß and ae/oe/ue digraphs while keeping plain substrings", () => {
    const z = (id: string, thema: string, kernaussage: string | null): TutorSitzungZeile => ({
      id,
      thema,
      modus: "lehren",
      zuletzt: "2026-10-30T10:00:00+01:00",
      beendet: false,
      kernaussage,
      kosten_usd: 0,
    });
    const liste = [
      z("1", "Wärmelehre", "Größenordnung abschätzen"),
      z("2", "Übungsblatt 3", "Aktuell wichtig"),
    ];
    expect(filtereSitzungen(liste, "warme").map((s) => s.id)).toEqual(["1"]);
    expect(filtereSitzungen(liste, "waerme").map((s) => s.id)).toEqual(["1"]);
    expect(filtereSitzungen(liste, "groesse").map((s) => s.id)).toEqual(["1"]);
    expect(filtereSitzungen(liste, "grosse").map((s) => s.id)).toEqual(["1"]);
    expect(filtereSitzungen(liste, "uebung").map((s) => s.id)).toEqual(["2"]);
    expect(filtereSitzungen(liste, "ell").map((s) => s.id)).toEqual(["2"]);
  });

  it("lists earlier sessions with cost", () => {
    const h = einstieg({
      stand: stand({
        sitzungen: [
          { id: "1", thema: "Bragg", modus: "ueben", zuletzt: "2026-10-30T10:00:00+01:00", beendet: true, kernaussage: null, kosten_usd: 0.12 },
        ],
        fortschritt: { sitzungen: 1, beendet: 1, schritte_verstanden: 3, aufgaben: 2, aufgaben_richtig: 1 },
      }),
    });
    expect(h).toContain("Üben · 30.10.2026 · beendet · 0.12 $");
  });

  const chat: TutorSitzungZeile = {
    id: "C1",
    thema: "Was ist ein Gitter?",
    modus: "frei",
    zuletzt: "2026-11-02T10:00:00+01:00",
    beendet: false,
    kernaussage: null,
    kosten_usd: 0,
  };

  function mitChat(sitzungen: TutorSitzungZeile[], chatKnoepfe = true) {
    return renderToString(
      <Einstieg
        z={{ stand: stand({ sitzungen }), ansicht: null, angebot: null, live: null, zeile: null, stopp: false }}
        onWunsch={() => {}}
        onStart={() => {}}
        onAngebotZu={() => {}}
        onLernpfad={() => {}}
        onOeffne={() => {}}
        onChatLoeschen={chatKnoepfe ? () => {} : undefined}
      />,
    );
  }

  it("lists a free chat with its title and date, without a price it does not know", () => {
    const h = mitChat([chat]);
    expect(h).toContain("Was ist ein Gitter?");
    expect(h).toContain("Chat · 02.11.2026");
    expect(h).not.toContain("0.00 $ <");
    expect(h).not.toContain("fortsetzen");
    expect(h).toContain('aria-label="Chat „Was ist ein Gitter?“ löschen"');
  });

  it("offers deleting for chats only, guided sessions keep their whole line", () => {
    const h = mitChat([{ ...chat, id: "1", modus: "ueben", thema: "Bragg" }]);
    expect(h).toContain("Üben · 02.11.2026 · fortsetzen · 0.00 $");
    expect(h).not.toContain("löschen");
    expect(h).not.toContain("Löschen");
  });

  it("the list of earlier chats is searched by the same title", () => {
    expect(filtereSitzungen([chat], "gitter")).toHaveLength(1);
    expect(filtereSitzungen([chat], "bragg")).toHaveLength(0);
  });
});

describe("no call without an action", () => {
  it("opening a session with a due turn calls nothing and shows the button", async () => {
    const f = fake(stand(), ansicht({ zug_offen: true, eingabe_moeglich: false }));
    const s = new GefuehrtSteuerung(f.api);
    await s.lade();
    await s.oeffne("S1");
    expect(f.log.zuege).toEqual([]);
    expect(sitzung(s.zustand().ansicht!)).toContain("Erste Frage holen");
    await s.hole("weiter");
    expect(f.log.zuege).toEqual(["weiter"]);
  });

  it("a remembered session that is gone is forgotten without a word", async () => {
    const f = fake();
    f.api.laden = async () => {
      throw "Diese Sitzung gibt es nicht.";
    };
    const s = new GefuehrtSteuerung(f.api);
    expect(await s.oeffneGemerkte("S1")).toBe(false);
    expect(s.zustand().zeile).toBeNull();
    expect(s.zustand().ansicht).toBeNull();
  });

  it("a second turn while one runs does not go out", async () => {
    const f = fake();
    let fertig: () => void = () => {};
    f.api.zug = (_i, _a, stueck) =>
      new Promise((ok) => {
        f.log.zuege.push("weiter");
        stueck("Was ");
        fertig = () => ok({ antwort: antwort(), ansicht: ansicht() });
      });
    const s = new GefuehrtSteuerung(f.api);
    await s.lade();
    await s.oeffne("S1");
    const eins = s.hole("weiter");
    expect(s.laeuft()).toBe(true);
    expect(s.zustand().live).toBe("Was ");
    await s.hole("weiter");
    expect(await s.sende("Noch was", null)).toBe(false);
    expect(f.log.zuege).toHaveLength(1);
    fertig();
    await eins;
    expect(s.laeuft()).toBe(false);
  });

  it("a running turn on the subscription can be cancelled, one on the API cannot", async () => {
    const f = fake();
    let abgebrochen = 0;
    f.api.abbrechen = async () => {
      abgebrochen++;
    };
    f.api.stand = async () => stand({ abbrechbar: true, verbindung: "Claude-Abo" });
    f.api.zug = () => new Promise(() => {});
    const s = new GefuehrtSteuerung(f.api);
    await s.lade();
    await s.oeffne("S1");
    expect(sitzung(ansicht(), s.zustand())).toContain("Claude-Abo · Opus 5.5");
    s.abbrechen();
    expect(abgebrochen).toBe(0);
    void s.hole("weiter");
    expect(sitzung(ansicht(), s.zustand())).toContain(">Abbrechen</button>");
    s.abbrechen();
    expect(abgebrochen).toBe(1);
    expect(sitzung(ansicht(), { live: "" })).not.toContain(">Abbrechen</button>");
  });

  it("reopening a session on another connection loads its own label and cancel flag, including after a failed turn", async () => {
    const aboAnsicht = ansicht({ verbindung: "abo", modell: "claude-sonnet-5-5", zug_offen: true });
    const f = fake(
      stand({ abbrechbar: false, verbindung: "API", verbindung_id: "api" }),
      aboAnsicht,
    );
    const standAufrufe: ({ verbindung: string; modell?: string } | undefined)[] = [];
    let abgebrochen = 0;
    f.api.abbrechen = async () => {
      abgebrochen++;
    };
    f.api.stand = async (w) => {
      standAufrufe.push(w);
      if (w?.verbindung === "abo") {
        return stand({
          abbrechbar: true,
          verbindung: "Claude-Abo",
          verbindung_id: "abo",
          modelle: [{ id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", hinweis: "Mittel" }],
          modell: "claude-sonnet-5-5",
          budget: null,
        });
      }
      return stand({ abbrechbar: false, verbindung: "API", verbindung_id: "api" });
    };

    const s = new GefuehrtSteuerung(f.api);
    await s.lade();
    expect(s.zustand().stand?.verbindung_id).toBe("api");
    // While the session's own stand is missing/mismatched, the wrong default connection is not shown.
    expect(sitzung(aboAnsicht, s.zustand())).not.toContain("API ·");

    await s.oeffne("S1");
    expect(standAufrufe.at(-1)).toEqual({ verbindung: "abo", modell: "claude-sonnet-5-5" });
    expect(sitzung(aboAnsicht, s.zustand())).toContain("Claude-Abo · Sonnet 5.5");
    expect(sitzung(aboAnsicht, s.zustand())).not.toContain("API ·");

    // Failed turn triggers `nachladen`, which keeps the session's connection stand (and cancel flag).
    f.log.fehler = new Error("Netz weg");
    await s.hole("weiter");
    expect(standAufrufe.at(-1)).toEqual({ verbindung: "abo", modell: "claude-sonnet-5-5" });
    expect(s.zustand().stand?.abbrechbar).toBe(true);

    // Next running turn on the reopened subscription session can be cancelled.
    f.api.zug = () => new Promise(() => {});
    void s.hole("weiter");
    expect(sitzung(aboAnsicht, s.zustand())).toContain(">Abbrechen</button>");
    s.abbrechen();
    expect(abgebrochen).toBe(1);
  });
});

describe("a guided session", () => {
  it("walks from the probe through the plan into a step", async () => {
    const f = fake(stand(), ansicht({ eingabe_moeglich: true }));
    const s = new GefuehrtSteuerung(f.api);
    await s.lade();
    await s.oeffne("S1");
    expect(await s.sende("Die Feder", 70)).toBe(true);
    expect(f.log.aktionen).toEqual([{ art: "eingabe", text: "Die Feder", sicherheit: 70, weiss_nicht: false }]);
    expect(f.log.zuege).toEqual(["weiter"]);
    expect(s.zustand().ansicht!.nachrichten.at(-1)?.text).toBe("Was zieht zurück?");

    f.setze(
      ansicht({
        phase: "plan",
        plan: [
          { titel: "Kraft", ziel: "Benennt sie.", stand: "kommend" },
          { titel: "Gleichung", ziel: "Stellt sie auf.", stand: "kommend" },
        ],
      }),
    );
    await s.oeffne("S1");
    const h = sitzung(s.zustand().ansicht!);
    expect(h).toContain("Benennt sie.");
    expect(h).toContain("Plan passt, los");
    expect(h).toContain("Änderungswunsch oder Rückfrage");
    await s.planOk();
    expect(f.log.aktionen.at(-1)).toEqual({ art: "plan_ok" });
    expect(f.log.zuege).toEqual(["weiter", "weiter"]);
  });

  it("the field names the part of the step, with confidence and Strg+Enter", () => {
    expect(feldTitel(ansicht({ phase: "schritt", teil: "vorhersagen" }))).toBe("Deine Vorhersage");
    expect(feldTitel(ansicht({ phase: "schritt", teil: "pruefen" }))).toBe("Deine Antwort");
    const h = sitzung(ansicht({ phase: "schritt", teil: "pruefen" }));
    expect(h).toContain("<kbd>Enter</kbd>");
    expect(h).toContain("Sicherheit");
    expect(h).toContain("Weiß ich nicht");
  });

  it("streams with formulas and shows the session's cost quietly", () => {
    const h = sitzung(ansicht({ kosten_usd: 0.031 }), { live: "Es gilt $F = -Dx$" });
    expect(h).toContain('aria-busy="true"');
    expect(h).toContain("katex");
    expect(h).toContain("0.03 $");
    expect(knopf(h, "Senden")).toContain("disabled");
    expect(sitzung(ansicht({ eingabe_moeglich: false }), { live: "" })).toContain("…");
  });

  it("a refused input stays in the field; a failed turn offers the same click again", async () => {
    const f = fake(stand(), ansicht());
    const s = new GefuehrtSteuerung(f.api);
    await s.lade();
    await s.oeffne("S1");
    f.api.aktion = async () => {
      throw "Das Feld ist leer.";
    };
    expect(await s.sende("", null)).toBe(false);
    expect(s.zustand().zeile).toBe("Das Feld ist leer.");
    expect(f.log.zuege).toEqual([]);

    const g = fake(stand(), ansicht());
    g.log.fehler = "Keine Verbindung zum KI-Dienst";
    const t = new GefuehrtSteuerung(g.api);
    await t.lade();
    await t.oeffne("S1");
    expect(await t.sende("Antwort", null)).toBe(true);
    expect(t.zustand().stopp).toBe(false);
    const h = sitzung(t.zustand().ansicht!, t.zustand());
    expect(h).toContain("Noch einmal versuchen");
    expect(zugKnopf(t.zustand().ansicht!, false)).toBe("Erste Frage holen");
  });

  it("a late answer does not reopen a closed session or overwrite another one", async () => {
    for (const danach of ["schliessen", "andere", "fehler"] as const) {
      const f = fake(stand(), ansicht());
      f.api.laden = async (id) => ansicht({ id });
      let antworte: () => void = () => {};
      let stueck: (t: string) => void = () => {};
      f.api.zug = (_id, _art, s) =>
        new Promise((ok, nein) => {
          stueck = s;
          antworte = () => (danach === "fehler" ? nein("Keine Verbindung zum KI-Dienst") : ok({ antwort: antwort(), ansicht: ansicht({ nachrichten: [] }) }));
        });
      const s = new GefuehrtSteuerung(f.api);
      await s.lade();
      await s.oeffne("S1");
      const zug = s.hole("weiter");
      if (danach === "schliessen") await s.schliesse();
      else await s.oeffne("S2");
      const vorher = s.zustand().ansicht;
      stueck("Was zieht ");
      expect(s.zustand().live).toBeNull();
      antworte();
      await zug;
      expect(s.zustand().ansicht).toBe(vorher);
      expect(s.zustand().ansicht?.id).toBe(danach === "schliessen" ? undefined : "S2");
      expect(s.zustand().live).toBeNull();
    }
  });

  it("a refusal is a calm line and warnings reach the learner", async () => {
    const f = fake(stand(), ansicht());
    f.api.zug = async () => ({ antwort: antwort({ abgelehnt: true, text: "" }), ansicht: ansicht() });
    const s = new GefuehrtSteuerung(f.api);
    await s.oeffne("S1");
    await s.hole("weiter");
    expect(s.zustand().zeile).toContain("abgelehnt");
    f.api.zug = async () => ({ antwort: antwort({ warnungen: ["Die zweite Runde ging nicht."] }), ansicht: ansicht() });
    await s.hole("weiter");
    expect(s.zustand().zeile).toBe("Die zweite Runde ging nicht.");
  });
});

describe("the budget", () => {
  it("stops with a clear message, keeps the session and offers no further call", async () => {
    const f = fake(stand(), ansicht());
    f.log.fehler = STOPP;
    const s = new GefuehrtSteuerung(f.api);
    await s.lade();
    await s.oeffne("S1");
    expect(await s.sende("Antwort", null)).toBe(true);
    const z = s.zustand();
    expect(z.stopp).toBe(true);
    expect(z.zeile).toBe(STOPP);
    expect(z.ansicht?.id).toBe("S1");
    expect(f.log.laden).toBe(2);
    const h = sitzung(z.ansicht!, z);
    expect(h).toContain("Budget-Stopp");
    expect(h).toContain('class="gefuehrt-stopp"');
    expect(h).not.toContain("Antwort des Tutors holen");
    expect(h).not.toContain("Noch einmal versuchen");
  });

  it("does not start a session when nothing fits anymore", async () => {
    const f = fake(stand({ bereit: false, grund: "Das KI-Budget ist aufgebraucht." }));
    const s = new GefuehrtSteuerung(f.api);
    await s.lade();
    await s.pruefe(WUNSCH);
    expect(f.log.zuege).toEqual([]);
    expect(knopf(einstieg(s.zustand()), "Los")).toContain("disabled");
  });
});

describe("practice", () => {
  it("before the attempt hint and solution are off and the solution is nowhere", () => {
    const h = karte(aufgabe());
    expect(knopf(h, "Hinweis 1 von 3")).toContain("disabled");
    expect(knopf(h, "Lösung zeigen")).toContain("disabled");
    expect(h).toContain("nach deinem ersten Versuch");
    expect(h).toContain("Dein Versuch");
  });

  it("after the attempt the ladder opens one rung at a time", () => {
    const h = karte(aufgabe({ versuche: 1, hinweis_moeglich: true, loesung_moeglich: true }));
    expect(knopf(h, "Hinweis 1 von 3")).not.toContain("disabled");
    expect(knopf(h, "Lösung zeigen")).not.toContain("disabled");
    const zwei = karte(aufgabe({ versuche: 1, hinweis_moeglich: true, loesung_moeglich: true, hinweise: ["Erster"] }));
    expect(zwei).toContain("Erster");
    expect(zwei).toContain("Hinweis 2 von 3");
    expect(karte(aufgabe({ versuche: 1, hinweise: ["a", "b", "c"], loesung_moeglich: true }))).not.toContain("Hinweis 4");
  });

  it("marks a task of the tutor as unchecked and a task from the vault not", () => {
    expect(karte(aufgabe())).toContain("ungeprüft");
    expect(karte(aufgabe({ quelle: "vault", geprueft: true }))).not.toContain("ungeprüft");
  });

  it("a solved task closes the field and shows the solution", () => {
    const h = karte(aufgabe({ versuche: 1, loesung: "$\\omega = 2$", abgeschlossen: true, bewertung: "richtig" }));
    expect(h).toContain("Lösung");
    expect(h).not.toContain("Dein Versuch");
    expect(h).not.toContain("Lösung zeigen");
  });

  it("an attempt goes to the tutor, a don't-know does not", async () => {
    const a = ansicht({ modus: "ueben", phase: "ueben", aufgabe: aufgabe(), eingabe_moeglich: false });
    const f = fake(stand(), a);
    const s = new GefuehrtSteuerung(f.api);
    await s.oeffne("S1");
    await s.versuch("", null, true);
    expect(f.log.aktionen).toEqual([{ art: "versuch", text: "", sicherheit: null, weiss_nicht: true }]);
    expect(f.log.zuege).toEqual([]);
    f.setze({ ...a, zug_offen: true });
    await s.oeffne("S1");
    await s.versuch("Mein Ansatz", 60);
    expect(f.log.zuege).toEqual(["weiter"]);
  });

  it("offers the next task from the vault or, by name a paid one, from the tutor", () => {
    const a = ansicht({ modus: "ueben", phase: "ueben", eingabe_moeglich: false, vault_aufgaben: 2 });
    const h = sitzung(a);
    expect(h).toContain("Aufgabe aus dem Vault (2)");
    expect(h).toContain("Neue Aufgabe vom Tutor (ungeprüft)");
    expect(knopf(sitzung({ ...a, vault_aufgaben: 0 }), "Keine Aufgabe im Vault")).toContain("disabled");
  });
});

describe("the end", () => {
  it("asks for the core statement in own words after the last step", () => {
    const h = sitzung(ansicht({ phase: "rueckblick", eingabe_moeglich: false }));
    expect(h).toContain("Die Kernaussage in deinen eigenen Worten");
    expect(h).not.toContain("Doch weitermachen");
  });

  it("proposals are the learner's click, once, and wait for confirmation", async () => {
    const a = ansicht({ phase: "ende", eingabe_moeglich: false, kernaussage: "Die Feder zieht.", vorschlaege_moeglich: true });
    expect(sitzung(a)).toContain("Knoten vorschlagen lassen");
    const f = fake(stand(), a);
    const s = new GefuehrtSteuerung(f.api);
    await s.oeffne("S1");
    expect(f.log.zuege).toEqual([]);
    await s.hole("vorschlaege");
    expect(f.log.zuege).toEqual(["vorschlaege"]);

    const h = sitzung({
      ...a,
      vorschlaege_moeglich: false,
      vorschlaege: [{ titel: "Rückstellkraft", pfad: "eingang/knoten/x.md" }],
    });
    expect(h).toContain("Knoten-Vorschläge im Eingang");
    expect(h).toContain("Rückstellkraft");
    expect(h).toContain("erst, wenn du sie bestätigst");
    expect(h).not.toContain("vorschlagen lassen");
    expect(h).not.toContain("Sitzung beenden");
  });
});

describe("what a session looks like", () => {
  it("explains every kind of session behind an info button", () => {
    const h = einstieg({ stand: stand() });
    for (const name of ["Lernen", "Üben", "Aufgabe begleiten", "Frage zur Quelle"]) {
      expect(h).toContain(`Was heißt „${name}“?`);
    }
  });

  it("the budget has a direct way to its setting", () => {
    const h = einstieg({ stand: stand() });
    expect(h).toContain("Budget einstellen");
    expect(h).toContain('href="#einstellungen/verbindungen"');
  });

  it("earlier sessions show the own words and name the kind", () => {
    const h = einstieg({
      stand: stand({
        sitzungen: [
          { id: "1", thema: "Blatt 3", modus: "begleiten", zuletzt: "2026-10-30T10:00:00+01:00", beendet: false, kernaussage: "Erst skizzieren", kosten_usd: 0 },
        ],
      }),
    });
    expect(h).toContain("Erst skizzieren");
    expect(h).toContain("Aufgabe begleiten · 30.10.2026 · fortsetzen");
  });

  it("always says what happens next", () => {
    const z = { live: null, stopp: false };
    expect(naechsterSchritt(ansicht({ zug_offen: true }), z)).toContain("von allein passiert nichts");
    expect(naechsterSchritt(ansicht(), { ...z, live: "" })).toContain("Der Tutor schreibt");
    expect(naechsterSchritt(ansicht(), { ...z, stopp: true })).toContain("Budget");
    expect(naechsterSchritt(ansicht({ phase: "plan" }), z)).toContain("Lies den Plan");
    expect(naechsterSchritt(ansicht({ phase: "schritt", teil: "vorhersagen" }), z)).toContain("Sag voraus");
    expect(naechsterSchritt(ansicht({ phase: "schritt", teil: "pruefen" }), z)).toContain("Kontrollfrage");
    expect(naechsterSchritt(ansicht({ phase: "rueckblick" }), z)).toContain("Kernaussage");
    expect(naechsterSchritt(ansicht({ phase: "ueben", modus: "ueben" }), z)).toContain("nächste Aufgabe");
    expect(naechsterSchritt(ansicht({ phase: "ueben", modus: "begleiten" }), z)).toContain("Gib die Aufgabe ein");
    expect(naechsterSchritt(ansicht({ phase: "ueben", aufgabe: aufgabe() }), z)).toContain("Erst dein Versuch");
    expect(naechsterSchritt(ansicht({ phase: "ueben", aufgabe: aufgabe({ versuche: 1 }) }), z)).toContain("Hinweis");
    expect(naechsterSchritt(ansicht({ phase: "frage", modus: "quelle" }), z)).toContain("Quelle");
    expect(naechsterSchritt(ansicht({ phase: "ende", seite_moeglich: true }), z)).toContain("Seite");
    expect(sitzung(ansicht())).toContain('data-testid="naechstes"');
  });

  it("offers what the tutor found as a button and opens nothing by itself", () => {
    const h = sitzung(
      ansicht({
        phase: "schritt",
        teil: "pruefen",
        nachrichten: [{ rolle: "tutor", text: "Schau dir das an.", sicherheit: null, weiss_nicht: false, seiten: [] }],
        angebote: [{ art: "applet", ziel: "applet:test-feder", titel: "Federpendel", nach: 1 }],
      }),
    );
    expect(h).toContain("Applet zeigen: Federpendel");
    expect(h).not.toContain("iframe");
  });
});

describe("going along with a task", () => {
  const a = ansicht({ modus: "begleiten", phase: "ueben", eingabe_moeglich: false, vault_aufgaben: 1 });

  it("starts on what the vault has and calls no model", async () => {
    const f = fake(stand(), a, [treffer({ rolle: "uebung" })]);
    const s = new GefuehrtSteuerung(f.api);
    await s.lade();
    await s.pruefe({ ...WUNSCH, modus: "begleiten" });
    expect(f.log.starts).toEqual([["L1"]]);
    expect(f.log.zuege).toEqual([]);
  });

  it("asks for the task and keeps a solution covered", () => {
    const h = sitzung(a);
    expect(h).toContain("Die Aufgabe, wie sie auf dem Blatt steht");
    expect(h).toContain("bis nach deinem Versuch verdeckt");
    expect(h).toContain("Aufgabe aus dem Vault (1)");
    expect(h).not.toContain("Neue Aufgabe vom Tutor");
  });

  it("the ladder of a task without hints comes from the tutor, by click and after the attempt", async () => {
    const vorher = karte(aufgabe({ quelle: "eigen", hinweise_gesamt: 3 }));
    expect(vorher).toContain("Deine Aufgabe");
    expect(vorher).not.toContain("ungeprüft");
    expect(knopf(vorher, "Hinweis 1 von 3")).toContain("disabled");

    const t = aufgabe({ quelle: "eigen", versuche: 1, hinweis_live: true, loesung_moeglich: true, loesung_live: true });
    const h = karte(t);
    expect(knopf(h, "Hinweis 1 von 3")).not.toContain("disabled");
    expect(h).toContain("Lösung vom Tutor (ungeprüft)");

    const f = fake(stand(), ansicht({ modus: "begleiten", phase: "ueben", aufgabe: t, eingabe_moeglich: false }));
    const s = new GefuehrtSteuerung(f.api);
    await s.oeffne("S1");
    await s.hole("hinweis");
    expect(f.log.zuege).toEqual(["hinweis"]);
    expect(f.log.aktionen).toEqual([]);
  });

  it("marks a solution of the tutor as unchecked", () => {
    const h = karte(aufgabe({ quelle: "eigen", versuche: 1, loesung: "$x=1$", loesung_vom_tutor: true, abgeschlossen: true }));
    expect(h).toContain("Lösung vom Tutor (ungeprüft)");
  });
});

describe("questions on a source", () => {
  const q = { id: null, titel: "Skript", datei: "skript.pdf", seiten: null, mit_text: false, vorhanden: true };
  const a = ansicht({ modus: "quelle", phase: "frage", pdf: { id: "Q1", titel: "Skript", datei: "skript.pdf" } });

  it("reads a PDF once, for free, and the wish becomes the first question", async () => {
    const f = fake(stand({ quellen: [q] }), a);
    const s = new GefuehrtSteuerung(f.api);
    await s.lade();
    await s.pruefe({ ...WUNSCH, modus: "quelle", quelle: q });
    expect(f.log.gelesen).toEqual(["skript.pdf"]);
    expect(f.log.suchen).toBe(0);
    expect(f.log.aktionen[0]).toMatchObject({ art: "eingabe", text: "Federpendel" });
    expect(f.log.zuege).toEqual(["weiter"]);
  });

  it("does not read twice and needs a source", async () => {
    const f = fake(stand({ quellen: [q] }), a);
    const s = new GefuehrtSteuerung(f.api);
    await s.lade();
    await s.pruefe({ ...WUNSCH, modus: "quelle", quelle: { ...q, id: "Q1", mit_text: true } });
    expect(f.log.gelesen).toEqual([]);
    await s.pruefe({ ...WUNSCH, modus: "quelle", quelle: null });
    expect(s.zustand().zeile).toContain("Quelle");
  });

  it("names the pages an answer rests on and says so when there is none", () => {
    const n = (seiten: number[]) => ({ rolle: "tutor" as const, text: "So steht es da.", sicherheit: null, weiss_nicht: false, seiten });
    const h = sitzung({ ...a, nachrichten: [n([12, 13])] });
    expect(h).toContain("Seite 12");
    expect(h).toContain("Seite 13");
    expect(h).toContain("Quelle: Skript");
    expect(sitzung({ ...a, nachrichten: [n([])] })).toContain("Ohne belegte Seite");
  });
});

describe("the result of a session", () => {
  const a = ansicht({ phase: "ende", eingabe_moeglich: false, kernaussage: "Die Feder zieht.", seite_moeglich: true, vorschlaege_moeglich: true });

  it("a page is the learner's click, and the extra repetition is named", async () => {
    const h = sitzung(a);
    expect(h).toContain("Seite für die Notizen schreiben lassen");
    expect(h).toContain("Deine Kernaussage bleibt wörtlich stehen");
    expect(h).toContain("etwa 21 Minuten mehr Wiederholung");
    const f = fake(stand(), a);
    const s = new GefuehrtSteuerung(f.api);
    await s.oeffne("S1");
    expect(f.log.zuege).toEqual([]);
    await s.hole("seite");
    expect(f.log.zuege).toEqual(["seite"]);
  });

  it("an outside session labels Claude's summary as such", () => {
    const h = sitzung({ ...a, modus: "extern", seite_moeglich: false });
    expect(h).toContain("Zusammenfassung (Claude)");
    expect(h).not.toContain("Deine Kernaussage");
  });

  it("a finished page opens in the notes and proposals show their load", () => {
    const h = sitzung({
      ...a,
      seite_moeglich: false,
      seite: { id: "N1", titel: "Federpendel" },
      vorschlaege_moeglich: false,
      vorschlaege: [{ titel: "Rückstellkraft", pfad: "eingang/knoten/x.md" }],
    });
    expect(h).toContain("Seite in den Notizen öffnen");
    expect(h).not.toContain("schreiben lassen");
    expect(h).toContain("etwa 3 Minuten mehr Wiederholung");
    expect(h).toContain("die Kernaussage schreibst du dort selbst");
  });

  it("switching sessions clears live immediately and lets S2 run while S1 finishes in the background", async () => {
    const f = fake(stand(), ansicht());
    f.api.laden = async (id) => ansicht({ id });
    const resolveMap: Record<string, () => void> = {};
    f.api.zug = (id, _art, stueck) =>
      new Promise((ok) => {
        stueck(`Antwort ${id}`);
        resolveMap[id] = () => ok({ antwort: antwort({ text: `Fertig ${id}` }), ansicht: ansicht({ id }) });
      });
    const s = new GefuehrtSteuerung(f.api);
    await s.lade();
    await s.oeffne("S1");
    const z1 = s.hole("weiter");
    expect(s.laeuft()).toBe(true);

    await s.oeffne("S2");
    expect(s.laeuft()).toBe(false);
    expect(s.zustand().live).toBeNull();

    const z2 = s.hole("weiter");
    expect(s.zustand().live).toBe("Antwort S2");
    resolveMap.S1();
    await z1;
    // S1 finishing must not wipe S2's running stream.
    expect(s.zustand().ansicht?.id).toBe("S2");
    expect(s.zustand().live).toBe("Antwort S2");

    resolveMap.S2();
    await z2;
    expect(s.zustand().live).toBeNull();
  });

  it("returns English guided tutor helper strings when EN is passed (EN-06)", async () => {
    const { zeitraumText } = await import("./BudgetLink");
    const { aufwandText } = await import("./aufwand");
    const { artVon, sitzungsarten } = await import("./arten");
    const { kosten } = await import("./steuerung");

    expect(zeitraumText("woche", "en")).toBe(" this week");
    expect(zeitraumText("monat", "en")).toBe(" this month");
    expect(zeitraumText(null, "en")).toBe("");
    expect(aufwandText("auto", "en")).toBe("Automatic");
    expect(aufwandText("low", "en")).toBe("Low");
    expect(aufwandText("medium", "en")).toBe("Medium");
    expect(aufwandText("high", "en")).toBe("High");
    expect(sitzungsarten("en").map((a) => a.name)).toEqual(["Learn", "Practice", "Work on a task", "Ask a source"]);
    expect(artVon("extern", "en").name).toBe("Outside the app");
    expect(kosten(1.5, "en")).toBe("$1.50");
    expect(feldTitel(ansicht({ phase: "plan" }), "en")).toBe("Change request or follow-up question");
    expect(feldTitel(ansicht({ phase: "schritt", teil: "vorhersagen" }), "en")).toBe("Your prediction");
    expect(zugKnopf(ansicht({ nachrichten: [] }), false, "en")).toBe("Get first question");
    expect(zugKnopf(ansicht({ nachrichten: [] }), true, "en")).toBe("Try again");
    expect(naechsterSchritt(ansicht({ phase: "plan" }), { live: null, stopp: false }, "en")).toContain("Read the plan");
    expect(naechsterSchritt(ansicht({ phase: "ende", seite_moeglich: true }), { live: null, stopp: false }, "en")).toContain(
      "The session is finished.",
    );
  });
});
