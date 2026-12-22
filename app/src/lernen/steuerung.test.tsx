import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { istAbschicken } from "./Denkfeld";
import { Feld } from "./Spieler";
import { EINGABE_TAKT_MS, Steuerung, WETTE_FRIST_MS, type AppletZiel } from "./steuerung";
import { spielerTaste, type TastenKontext } from "./tasten";
import { fakeKern, schritt, stand } from "./testdaten";
import type { Aktion, Stand } from "./typen";

const TOR_ZU = "Erst ein eigener Versuch oder „Weiß ich nicht“.";
const kein = { ctrlKey: false, metaKey: false, shiftKey: false, altKey: false };
const kontext: TastenKontext = { phase: "schritt", imTextfeld: false, aufBedienelement: false, papier: false, pause: false, haengerZeile: false };

/** Waits until the serialized calls of the controller have settled. */
async function fertig() {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

function drueck(s: Steuerung, key: string, mehr: Partial<TastenKontext> = {}) {
  const st = s.zustand().stand!;
  const t = spielerTaste({ key, ...kein }, { ...kontext, phase: st.ansicht.phase, papier: st.papier, ...mehr });
  return t ? s.taste(t) : false;
}

function arten(aufrufe: { aktion: Aktion }[]) {
  return aufrufe.map((a) => a.aktion.art);
}

function feldHtml(s: Steuerung) {
  const st = s.zustand().stand!;
  return renderToString(
    <Feld
      steuerung={s}
      stand={st}
      aktuell={s.aktuell()}
      auswahl={[]}
      setAuswahl={() => {}}
      onZurueck={() => {}}
    />,
  );
}

let jetzt = 0;
beforeEach(() => {
  vi.useFakeTimers();
  jetzt = 0;
});
afterEach(() => vi.useRealTimers());

function steuerung(api: ReturnType<typeof fakeKern>["api"]) {
  return new Steuerung(api, () => jetzt);
}

async function gestartet(start: Stand, antworte: Parameters<typeof fakeKern>[1]) {
  const kern = fakeKern(start, antworte);
  const s = steuerung(kern.api);
  await s.starte(start.lektion, null);
  return { s, kern };
}

describe("keyboard flow", () => {
  it("arrow right reveals, Esc leaves the step without penalty", async () => {
    const einleitung = stand({}, []);
    einleitung.ansicht.phase = "einleitung";
    einleitung.ansicht.weiter_moeglich = true;
    const { s, kern } = await gestartet(einleitung, (a, _t, vorher) =>
      a.art === "weiter" ? stand({}, [schritt({ id: "s-wette", frage: null, tor: "keins" })]) : vorher,
    );
    expect(drueck(s, "ArrowRight")).toBe(true);
    await fertig();
    expect(s.aktuell()?.id).toBe("s-wette");

    expect(drueck(s, "Escape")).toBe(true);
    await fertig();
    // Esc sends nothing but `ueberspringen`: no attempt, no "Weiß ich nicht", no grade.
    expect(arten(kern.aufrufe)).toEqual(["weiter", "ueberspringen"]);
  });

  it("serializes fast key sequences in typing order", async () => {
    let offen: (() => void)[] = [];
    const kern = fakeKern(stand(), (_a, _t, v) => v);
    const langsam = kern.api.aktion;
    kern.api.aktion = (a, t) =>
      new Promise((r) => {
        offen.push(() => void langsam(a, t).then(r));
      });
    const s = steuerung(kern.api);
    await s.starte("x", null);
    void s.tu({ art: "weiss_nicht" });
    void s.tu({ art: "hinweis" });
    await fertig();
    expect(offen.length).toBe(1);
    offen.shift()!();
    await fertig();
    offen.shift()!();
    await fertig();
    expect(arten(kern.aufrufe)).toEqual(["weiss_nicht", "hinweis"]);
    offen = [];
  });
});

describe("unmount", () => {
  it("sets no timer after `beende`, even for an answer still on its way", async () => {
    let loese!: () => void;
    const kern = fakeKern(stand(), (_a, _t, v) => ({ ...v, naechste_uhr_ms: 1000 }));
    const orig = kern.api.aktion;
    kern.api.aktion = (a, t) =>
      a.art === "eingabe"
        ? new Promise<Stand>((r) => {
            loese = () => void orig(a, t).then(r);
          })
        : orig(a, t);
    const s = steuerung(kern.api);
    await s.starte("x", null);
    const unterwegs = s.tu({ art: "eingabe" });
    await fertig();
    s.beende();
    loese();
    await unterwegs;
    vi.advanceTimersByTime(10_000);
    await fertig();
    expect(arten(kern.aufrufe)).toEqual(["eingabe"]);
  });

  it("discards in-flight fortsetzen/starte replies after `beende` and ignores later `tu` calls (#2683)", async () => {
    let loeseStand!: (v: Stand | null) => void;
    const kern = fakeKern(stand({ naechste_uhr_ms: 500 }), (_a, _t, v) => v);
    kern.api.stand = () => new Promise<Stand | null>((r) => (loeseStand = r));
    const s = steuerung(kern.api);
    const p = s.fortsetzen();
    await fertig();
    s.beende();
    loeseStand(stand({ lektion: "L-ALT", naechste_uhr_ms: 500 }));
    await p;
    expect(s.zustand().stand).toBeNull();
    expect(kern.aufrufe).toEqual([]);
    // Further actions after unmount are no-ops.
    await s.tu({ art: "weiter" });
    expect(kern.aufrufe).toEqual([]);
    vi.advanceTimersByTime(5_000);
    await fertig();
    expect(kern.aufrufe).toEqual([]);
  });

  it("cancels queued action B when `beende` is called while action A is in-flight (#2683)", async () => {
    let loeseA!: (v: Stand) => void;
    const kern = fakeKern(stand(), (_a, _t, v) => v);
    const origAktion = kern.api.aktion;
    kern.api.aktion = (a, t) => {
      if (a.art === "eingabe") {
        kern.aufrufe.push({ aktion: a, t });
        return new Promise<Stand>((r) => (loeseA = r));
      }
      return origAktion(a, t);
    };
    const s = steuerung(kern.api);
    await s.starte("x", null);
    const a = s.tu({ art: "eingabe" });
    await fertig();
    const b = s.tu({ art: "hinweis" });
    s.beende();
    loeseA(stand());
    await a;
    expect(await b).toBeNull();
    expect(arten(kern.aufrufe)).toEqual(["eingabe"]);
  });
});

describe("race guard (#2683)", () => {
  it("discards stale starte reply when a newer lesson start is queued", async () => {
    let loeseAlt!: (v: Stand) => void;
    const kern = fakeKern(stand(), (_a, _t, v) => v);
    kern.api.start = (id) =>
      id === "L-1"
        ? new Promise<Stand>((r) => (loeseAlt = r))
        : Promise.resolve(stand({ lektion: id, titel: `Titel ${id}` }));
    const s = steuerung(kern.api);
    const p1 = s.starte("L-1", null);
    await fertig();
    const p2 = s.starte("L-2", null);
    loeseAlt(stand({ lektion: "L-1", titel: "Titel L-1" }));
    expect(await p1).toBe(false);
    expect(await p2).toBe(true);
    expect(s.zustand().stand?.lektion).toBe("L-2");
  });

  it("discards stale fortsetzen and in-flight action when a new lesson starts", async () => {
    let loeseAktion!: (v: Stand) => void;
    const kern = fakeKern(stand({ lektion: "L-1" }), (_a, _t, v) => v);
    kern.api.aktion = () => new Promise<Stand>((r) => (loeseAktion = r));
    kern.api.start = async (id) => stand({ lektion: id, titel: `Neu ${id}` });
    const s = steuerung(kern.api);
    await s.starte("L-1", null);
    const aktionAlt = s.tu({ art: "hinweis" });
    await fertig();
    const startNeu = s.starte("L-2", null);
    loeseAktion(stand({ lektion: "L-1", titel: "Veraltet" }));
    await aktionAlt;
    expect(await startNeu).toBe(true);
    expect(s.zustand().stand?.lektion).toBe("L-2");
  });
});

describe("attempt gate", () => {
  function kern(a: Aktion, _t: number, vorher: Stand): Stand {
    const s = vorher.ansicht.schritte[0];
    switch (a.art) {
      case "hinweis":
        if (s.tor === "zu") throw TOR_ZU;
        return stand({}, [{ ...s, hinweise: ["Leite $x(t)$ zweimal ab."], hinweis_verfuegbar: true }]);
      case "weiss_nicht":
        return stand({}, [{ ...s, tor: "offen", hinweis_verfuegbar: true, loesung_verfuegbar: true }]);
      case "versuch":
        return stand({}, [
          {
            ...s,
            tor: "offen",
            ergebnis: "faktor_vorzeichen",
            meldung: "Bis auf einen Faktor 2 richtig.",
            rueckfrage: "Woher kommt die 2?",
            hinweis_verfuegbar: true,
            loesung_verfuegbar: true,
          },
        ]);
      default:
        return vorher;
    }
  }

  it("hint and solution only after an input or „Weiß ich nicht“", async () => {
    const { s, kern: k } = await gestartet(stand(), kern);
    let html = feldHtml(s);
    expect(html).not.toContain("Lösung zeigen");
    expect(html).toContain("Weiß ich nicht");
    // The H button says why it waits instead of looking ready.
    expect(html).toContain("Hinweise gibt es nach deinem ersten Versuch");

    // H before the gate: the core refuses, the one line explains, nothing changes.
    drueck(s, "h");
    await fertig();
    expect(s.zustand().zeile).toBe(TOR_ZU);
    expect(s.aktuell()?.hinweise).toEqual([]);

    drueck(s, "w");
    await fertig();
    expect(s.zustand().zeile).toBeNull();
    html = feldHtml(s);
    expect(html).toContain("Lösung zeigen");
    // Offered once, in the „Weiß ich nicht“ box, not a second time in the button row (UI-Test 29. 10.).
    expect(html.split("Lösung zeigen")).toHaveLength(2);
    expect(html).not.toContain("Hinweise gibt es nach deinem ersten Versuch");

    drueck(s, "h");
    await fertig();
    expect(s.aktuell()?.hinweise).toHaveLength(1);
    expect(arten(k.aufrufe)).toEqual(["hinweis", "weiss_nicht", "hinweis"]);
  });

  it("a wrong attempt shows the question back instead of a bare „falsch“", async () => {
    const { s } = await gestartet(stand(), kern);
    await s.tu({ art: "versuch", text: "2 sqrt(D/m)", sicherheit: null });
    const html = feldHtml(s);
    expect(html).toContain("Woher kommt die 2?");
    expect(html).toContain("Bis auf einen Faktor 2 richtig.");
    expect(html).not.toContain("falsch");
  });
});

describe("help clock", () => {
  /** The fake reads the time like the core: H glows from 90 s after the last input. */
  function uhrKern(a: Aktion, t: number, vorher: Stand): Stand {
    if (a.art === "eingabe") letzteEingabe = t;
    if (a.art === "papier") papierAn = a.an;
    const seit = t - letzteEingabe;
    const glueht = !papierAn && seit >= 90_000;
    return {
      ...vorher,
      papier: papierAn,
      hilfe: glueht ? "h_leuchten" : "nichts",
      naechste_uhr_ms: papierAn || glueht ? null : 90_000 - seit,
    };
  }
  let letzteEingabe = 0;
  let papierAn = false;
  beforeEach(() => {
    letzteEingabe = 0;
    papierAn = false;
  });

  it("H glows after 90 s without input, without any text", async () => {
    const { s, kern } = await gestartet(stand({ naechste_uhr_ms: 90_000 }), uhrKern);
    jetzt = 89_999;
    vi.advanceTimersByTime(89_999);
    await fertig();
    expect(kern.aufrufe).toEqual([]);
    expect(feldHtml(s)).not.toContain("leuchtet");

    jetzt = 90_000;
    vi.advanceTimersByTime(1);
    await fertig();
    expect(arten(kern.aufrufe)).toEqual(["uhr"]);
    expect(s.zustand().stand?.hilfe).toBe("h_leuchten");
    const html = feldHtml(s);
    expect(html).toMatch(/class="taste-h leuchtet"[^>]*>H<\/button>/);

    // Typing makes it fade at once, even inside the throttle interval.
    jetzt = 90_100;
    s.eingabe();
    await fertig();
    expect(s.zustand().stand?.hilfe).toBe("nichts");
  });

  it("typing is reported at most once per interval", async () => {
    const { s, kern } = await gestartet(stand(), uhrKern);
    jetzt = 1000;
    s.eingabe();
    jetzt = 1000 + EINGABE_TAKT_MS - 1;
    s.eingabe();
    await fertig();
    expect(arten(kern.aufrufe)).toEqual(["eingabe"]);
    jetzt = 1000 + EINGABE_TAKT_MS;
    s.eingabe();
    await fertig();
    expect(arten(kern.aufrufe)).toEqual(["eingabe", "eingabe"]);
  });

  it("„Rechne auf Papier“ stops the clock until Esc", async () => {
    const { s, kern } = await gestartet(stand({ naechste_uhr_ms: 90_000 }), uhrKern);
    jetzt = 10_000;
    vi.advanceTimersByTime(10_000);
    drueck(s, "p");
    await fertig();
    expect(s.zustand().stand?.papier).toBe(true);
    expect(feldHtml(s)).toContain("Die Uhr steht");

    jetzt = 610_000;
    vi.advanceTimersByTime(600_000);
    await fertig();
    expect(arten(kern.aufrufe)).toEqual(["papier"]);

    expect(drueck(s, "Escape")).toBe(true);
    await fertig();
    expect(kern.aufrufe.at(-1)?.aktion).toEqual({ art: "papier", an: false });
    expect(s.zustand().stand?.papier).toBe(false);
    expect(arten(kern.aufrufe)).not.toContain("ueberspringen");
  });
});

describe("applet and bet", () => {
  function ziel() {
    const log: unknown[] = [];
    const z: AppletZiel = {
      szene: (sz, nr) => log.push(["szene", sz, nr]),
      preset: (name, nr) => log.push(["preset", name, nr]),
      sperre: (aktiv) => void log.push(["sperre", aktiv]),
      ausblenden: (teile) => void log.push(["ausblenden", teile]),
    };
    return { z, log };
  }

  it("scenes wait for `bereit`, lock and hiding become frame state", async () => {
    const wette = schritt({
      id: "s-wette",
      frage: null,
      tor: "keins",
      wette: { frage: "Die Masse wird vervierfacht.", optionen: ["halb", "gleich", "doppelt"], stand: { stand: "offen" } },
    });
    const start = stand(
      {
        nachrichten: [
          { protokoll: 1, typ: "ausblenden", teile: [] },
          { protokoll: 1, typ: "szene", preset: "grundzustand", fest: ["A"], nr: 1 },
          { protokoll: 1, typ: "sperre", aktiv: true },
        ],
      },
      [wette],
    );
    start.ansicht.wette_aktiv = true;
    const { s, kern } = await gestartet(start, (a, _t, v) => {
      if (a.art === "wetten") {
        return {
          ...stand({}, [{ ...wette, wette: { ...wette.wette!, stand: { stand: "misst", wahl: Number(a.wahl) } } }]),
          nachrichten: [
            { protokoll: 1, typ: "preset", name: "masse-x4", nr: 2 },
            { protokoll: 1, typ: "sperre", aktiv: false },
          ],
          wette_nr: 2,
        };
      }
      if (a.art === "wette_zeitlimit") {
        return stand({}, [{ ...wette, wette: { ...wette.wette!, stand: { stand: "fertig", wahl: 2, gemessen: null, richtig: null } } }]);
      }
      return v;
    });
    expect(s.zustand().sperre).toBe(true);
    const { z, log } = ziel();
    s.appletBereit(z);
    expect(log).toEqual([["szene", { preset: "grundzustand", fest: ["A"] }, 1]]);

    // Digit 3 places the bet; the preset goes out right away with the core's number.
    expect(drueck(s, "3")).toBe(true);
    await fertig();
    expect(kern.aufrufe[0].aktion).toEqual({ art: "wetten", wahl: 2 });
    expect(log.slice(1)).toEqual([
      ["preset", "masse-x4", 2],
      ["sperre", false],
    ]);
    expect(s.zustand().sperre).toBe(false);

    // Values are forwarded only while measuring; without one in 5 s the core is told.
    vi.advanceTimersByTime(WETTE_FRIST_MS);
    await fertig();
    expect(kern.aufrufe.at(-1)?.aktion).toEqual({ art: "wette_zeitlimit", nr: 2 });
    s.messwert("T", 6.3, 2);
    await fertig();
    expect(arten(kern.aufrufe)).toEqual(["wetten", "wette_zeitlimit"]);
  });

  it("a resumed lesson rebuilds the new applet frame from the core", async () => {
    const laufend = stand({ nachrichten: [] });
    const kern = fakeKern(laufend, (a, _t, v) =>
      a.art === "applet_neu"
        ? {
            ...v,
            nachrichten: [
              { protokoll: 1, typ: "ausblenden", teile: ["werte"] },
              { protokoll: 1, typ: "szene", preset: "grundzustand", fest: ["m", "D"], nr: 3 },
              { protokoll: 1, typ: "sperre", aktiv: true },
            ],
          }
        : v,
    );
    const s = steuerung(kern.api);
    await s.fortsetzen();
    expect(arten(kern.aufrufe)).toEqual(["applet_neu"]);
    expect(s.zustand().sperre).toBe(true);
    expect(s.zustand().ausblenden).toEqual(["werte"]);
    const { z, log } = ziel();
    s.appletBereit(z);
    expect(log).toEqual([["szene", { preset: "grundzustand", fest: ["m", "D"] }, 3]]);
  });
});

describe("review fixes", () => {
  it("a refused start keeps the running lesson and its applet", async () => {
    const kern = fakeKern(stand(), (a, _t, v) =>
      a.art === "weiter"
        ? { ...v, nachrichten: [{ protokoll: 1, typ: "szene", fest: [], nr: 4 }] }
        : v,
    );
    const s = steuerung(kern.api);
    expect(await s.starte("x", null)).toBe(true);
    const log: unknown[] = [];
    s.appletBereit({
      szene: (sz, nr) => log.push(["szene", sz, nr]),
      preset: () => {},
      sperre: () => {},
      ausblenden: () => {},
    });
    const vorher = s.zustand().stand;
    kern.api.start = async () => {
      throw "Die Lektion hat Fehler: Zeile 3: Schritt-ID s-a doppelt";
    };
    expect(await s.starte("kaputt", null)).toBe(false);
    expect(s.zustand().stand).toBe(vorher);
    expect(s.zustand().zeile).toMatch(/^Die Lektion hat Fehler/);
    // The applet of the running lesson still gets its messages directly.
    await s.tu({ art: "weiter" });
    expect(log).toEqual([["szene", { fest: [] }, 4]]);
  });

  it("timers run again after unmount and mount (StrictMode)", async () => {
    const kern = fakeKern(stand({ naechste_uhr_ms: 1000 }), (_a, _t, v) => v);
    const s = steuerung(kern.api);
    await s.fortsetzen();
    s.beende();
    await s.fortsetzen();
    vi.advanceTimersByTime(1000);
    await fertig();
    expect(arten(kern.aufrufe)).toContain("uhr");
  });

  it("a bet still measuring after coming back gets its 5 s, not restarted by later states", async () => {
    const kern = fakeKern(stand({ wette_nr: 2 }), (a, _t, v) =>
      a.art === "wette_zeitlimit" ? { ...v, wette_nr: null } : v,
    );
    const s = steuerung(kern.api);
    await s.fortsetzen();
    vi.advanceTimersByTime(3000);
    await s.tu({ art: "uhr" }); // same nr again
    vi.advanceTimersByTime(WETTE_FRIST_MS - 3000);
    await fertig();
    expect(kern.aufrufe.at(-1)?.aktion).toEqual({ art: "wette_zeitlimit", nr: 2 });
    expect(arten(kern.aufrufe).filter((a) => a === "wette_zeitlimit")).toHaveLength(1);
  });

  it("forwards a number bet as text and shows the core's calm refusal", async () => {
    const zahlWette = schritt({ wette: { frage: "Wie lang?", optionen: [], stand: { stand: "offen" } } });
    const { s, kern } = await gestartet(stand({}, [zahlWette]), (a, _t, v) => {
      if (a.art === "wetten" && a.wahl === "1.000,5") {
        throw "„1.000,5“ kann ich nicht lesen. Die Einheit „,5“ kenne ich nicht.";
      }
      return v;
    });
    await s.tu({ art: "wetten", wahl: "1.000,5" });
    expect(s.zustand().zeile).toContain("1.000,5");
    await s.tu({ art: "wetten", wahl: "1,2 s" });
    expect(kern.aufrufe.at(-1)?.aktion).toEqual({ art: "wetten", wahl: "1,2 s" });
    expect(s.zustand().zeile).toBeNull();
  });

  it("a held Strg+Enter sends only once", () => {
    const e = { key: "Enter", ctrlKey: true, metaKey: false, repeat: false };
    expect(istAbschicken(e)).toBe(true);
    expect(istAbschicken({ ...e, repeat: true })).toBe(false);
    expect(istAbschicken({ ...e, ctrlKey: false })).toBe(false);
    expect(istAbschicken({ ...e, ctrlKey: false, metaKey: true })).toBe(true);
  });
});
