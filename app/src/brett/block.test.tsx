// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { BrettApi, BrettEreignis } from "./api";
import { falscheAntworten, imBlock, lesezeit, letzterBlock, mausStelle, nachsehen, offeneFrage, offenesGespraech, stelleKiste, zeichenBleiben } from "./block";
import { chat, meldeSprecher, spricht } from "./chat";
import { BrettAbspielen, gespielteBloecke } from "./BrettAbspielen";
import { BrettFenster } from "./BrettFenster";
import { rahmenTitel, skizzen } from "./karten";
import { WEITER_BLOCK } from "./stand";
import { abspiel, halteBrett, istBrettGestoppt, LEKTION_WEITER, plan } from "./lektion";
import { pauseNachStimme, tempo } from "./tempo";
import { halten, LANG_AB_MS } from "./halten";
import "./halten.platz";
import { vorschau } from "./vorschau";
import { werkzeug } from "./werkzeug";
import { fuelle } from "../design/steckplatz";
import { gezeigtesBrett, meldeBuehne } from "../buehne/zustand";
import { hoereTutorAnfragen, setzeTutorAnfragenZurueck, type TutorAnfrage } from "../tutor/anfrage";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { FORMEL_DAUER } from "./formel/Rechenzeile";
import type { Block } from "../../../typen/Block";
import type { BrettStand } from "../../../typen/BrettStand";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const zeile = (links: string) => ({ links: `$${links}$`, rechts: "$x$" });
// Gauß in one tile with three lines, then Coulomb in a second one; `ALT` lay there before.
const STAND: BrettStand = {
  id: "B1",
  titel: "Gauß",
  elemente: [
    { art: "text", id: "ALT", text: "Vorher", wer: "tutor", x: 0, y: 0 },
    { art: "rechnung", id: "R1", zeilen: [zeile("a"), zeile("b"), zeile("c")], wer: "tutor", x: 0, y: 10 },
    { art: "rechnung", id: "R2", zeilen: [zeile("F")], wer: "tutor", x: 60, y: 10 },
  ],
  fremde: [],
  verbindungen: [],
  schritte: [],
  gemeldet: [],
};
const BLOCK: Block = {
  id: "BL1",
  kacheln: ["R1", "R2"],
  schritte: [
    { kachel: "R1", zeile: 0, satz: "Wir starten bei Gauß." },
    { kachel: "R1", zeile: 1 },
    { kachel: "R1", zeile: 2, satz: "Nach E aufgelöst." },
    {
      kachel: "R2",
      satz: "Das setzen wir ein.",
      zeiger: [
        { art: "kreis", stelle: { kachel: "R1", zeile: 2 } },
        { art: "pfeil", stelle: { kachel: "R1" }, nach: { kachel: "R2" } },
      ],
    },
  ],
};
const BLOCK_EREIGNIS = { art: "wb_block", brett: "B1", block: "BL1", kacheln: BLOCK.kacheln, schritte: BLOCK.schritte };

describe("Block: was offen ist und was zu sehen ist", () => {
  it("finds the newest unanswered and unskipped question from the log", () => {
    const f1 = { art: "wb_frage", brett: "B1", frage: "F1", text: "Warum?", optionen: [{ text: "A" }, { text: "B" }], richtig: [0] };
    const f2 = { art: "wb_frage", brett: "B1", frage: "F2", text: "Was gilt?", optionen: [{ text: "X" }, { text: "Y" }], richtig: [1], kachel: "R1" };
    expect(offeneFrage([])).toBeNull();
    expect(offeneFrage([BLOCK_EREIGNIS])).toBeNull();
    expect(offeneFrage([f1])).toEqual({ frage: "F1", text: "Warum?", optionen: [{ text: "A" }, { text: "B" }] });
    expect(offeneFrage([f1, { art: "wb_frage_beantwortet", brett: "B1", frage: "F1", gewaehlt: 0, richtig: true }])).toBeNull();
    expect(offeneFrage([f1, { art: "wb_frage_uebergangen", brett: "B1", frage: "F1" }])).toBeNull();
    expect(offeneFrage([f1, { art: "wb_frage_beantwortet", brett: "B1", frage: "F1", gewaehlt: 0, richtig: true }, f2])).toEqual({
      frage: "F2",
      text: "Was gilt?",
      optionen: [{ text: "X" }, { text: "Y" }],
      kachel: "R1",
    });
  });

  it("keeps a check question open after a wrong answer and points where to look only then (A4, test point 6)", () => {
    const stelle = { kachel: "R1", zeile: 1 };
    const kf = { art: "wb_frage", brett: "B1", frage: "K1", text: "Was läuft?", optionen: [{ text: "A" }, { text: "B" }], richtig: [1], form: "kontrollfrage", nachsehen: stelle };
    const antwort = (gewaehlt: number, richtig: boolean) => ({ art: "wb_frage_beantwortet", brett: "B1", frage: "K1", gewaehlt, richtig });
    expect(offeneFrage([BLOCK_EREIGNIS, kf])).toMatchObject({ frage: "K1", form: "kontrollfrage", nachsehen: stelle });
    // Asked, not answered yet: nothing points.
    expect(nachsehen([BLOCK_EREIGNIS, kf])).toBeNull();
    expect(offeneFrage([BLOCK_EREIGNIS, kf, antwort(0, false)])?.frage).toBe("K1");
    expect(nachsehen([BLOCK_EREIGNIS, kf, antwort(0, false)])).toEqual(stelle);
    // Right in the second try, or skipped: gone, and so is the ring.
    expect(offeneFrage([BLOCK_EREIGNIS, kf, antwort(0, false), antwort(1, true)])).toBeNull();
    expect(nachsehen([BLOCK_EREIGNIS, kf, antwort(0, false), antwort(1, true)])).toBeNull();
    expect(nachsehen([BLOCK_EREIGNIS, kf, antwort(0, false), { art: "wb_frage_uebergangen", brett: "B1", frage: "K1" }])).toBeNull();
    // The wrong tries come from the log too, so they hold after a board switch or a restart.
    expect(falscheAntworten([BLOCK_EREIGNIS, kf, antwort(0, false)], "K1")).toEqual([0]);
    expect(falscheAntworten([BLOCK_EREIGNIS, kf, antwort(0, false), antwort(1, true)], "K1")).toEqual([0]);
    expect(falscheAntworten([BLOCK_EREIGNIS, kf], "K1")).toEqual([]);
    // A question without a form still closes with its first answer.
    expect(offeneFrage([{ ...kf, form: undefined, nachsehen: undefined }, antwort(0, false)])).toBeNull();
  });

  it("gives up an unanswered question once the tutor went on, but keeps it when a block of the same turn arrives after it (0.7, Z4-A, point 6)", () => {
    const kf = { art: "wb_frage", brett: "B1", frage: "K1", text: "Was läuft?", optionen: [{ text: "A" }, { text: "B" }], richtig: [1], form: "kontrollfrage" };
    const k2 = { ...kf, frage: "K2" };
    const falsch = { art: "wb_frage_beantwortet", brett: "B1", frage: "K1", gewaehlt: 0, richtig: false };
    // A new block, Feynman, Was wäre wenn, the summary, a new plan, step or Zettel: each takes its place (Z-E3; 0.8 F5).
    for (const art of ["wb_block", "wb_frage_offen", "wb_abschluss", "wb_plan", "wb_schritt", "wb_zettel_offen", "wb_zettel_angelegt", "wb_zettel_abgehakt"])
      expect(offeneFrage([BLOCK_EREIGNIS, kf, { art, brett: "B1" }]), art).toBeNull();
    // Only a question's own single block arriving right after it (no block before it in this step) leaves it open.
    expect(offeneFrage([kf, BLOCK_EREIGNIS])?.frage).toBe("K1");
    expect(offeneFrage([{ art: "wb_schritt", brett: "B1" }, kf, BLOCK_EREIGNIS])?.frage).toBe("K1");
    expect(offeneFrage([BLOCK_EREIGNIS, { art: "wb_schritt", brett: "B1" }, kf, BLOCK_EREIGNIS])?.frage).toBe("K1");
    expect(offeneFrage([kf, BLOCK_EREIGNIS, falsch])?.frage).toBe("K1");
    // A second block after it, or a block after a wrong answer, means the tutor went on: the old check question closes.
    expect(offeneFrage([kf, BLOCK_EREIGNIS, BLOCK_EREIGNIS])).toBeNull();
    expect(offeneFrage([BLOCK_EREIGNIS, kf, falsch, BLOCK_EREIGNIS])).toBeNull();
    // A newer question answered does not bring the older one back.
    expect(offeneFrage([BLOCK_EREIGNIS, kf, k2, { art: "wb_frage_beantwortet", brett: "B1", frage: "K2", gewaehlt: 1, richtig: true }])).toBeNull();
    // What only notes something keeps it.
    expect(offeneFrage([BLOCK_EREIGNIS, kf, { art: "wb_pdf_seite", brett: "B1" }])?.frage).toBe("K1");
  });

  it("shows the open questions in the tutor window until the next block or question (A4, test points 7, 27, 28)", () => {
    const offen = (frage: string, form: string, text: string, punkte?: string[]) => ({ art: "wb_frage_offen", brett: "B1", frage, form, text, ...(punkte ? { punkte } : {}) });
    const urteil = (frage: string, u: string, text: string, punkt?: number) => ({ art: "wb_frage_bewertet", brett: "B1", frage, urteil: u, text, ...(punkt === undefined ? {} : { punkt }) });
    const ew = offen("E1", "eigene_worte", "Der Unterschied?", ["Phase", "Gruppe", "verschieden"]);
    expect(offenesGespraech([])).toBeNull();
    expect(offenesGespraech([BLOCK_EREIGNIS, ew])).toEqual({
      form: "eigene_worte",
      fragen: [{ frage: "E1", text: "Der Unterschied?", punkte: [{ text: "Phase", gesagt: null }, { text: "Gruppe", gesagt: null }, { text: "verschieden", gesagt: null }] }],
    });
    // A point fills with what he said to it, the latest judgement counts.
    const zwei = offenesGespraech([ew, urteil("E1", "nachfrage", "ein Berg", 0), urteil("E1", "allein", "einzelner Berg", 0), urteil("E1", "allein", "das Paket", 1)]);
    expect(zwei?.fragen[0].punkte?.map((p) => p.gesagt)).toEqual(["einzelner Berg", "das Paket", null]);
    // The next block ends it, so does a multiple choice question.
    expect(offenesGespraech([ew, BLOCK_EREIGNIS])).toBeNull();
    expect(offenesGespraech([ew, { art: "wb_frage", brett: "B1", frage: "F1", text: "?", optionen: [] }])).toBeNull();

    // Feynman: the run of his "aber wieso" questions, each with its short answer and judgement.
    const f1 = offen("N1", "feynman", "Wieso zerläuft es?"), f2 = offen("N2", "feynman", "Welche Teile, wieso?");
    expect(offenesGespraech([BLOCK_EREIGNIS, ew, f1, urteil("N1", "allein", "verschieden schnell"), f2])).toEqual({
      form: "feynman",
      fragen: [
        { frage: "N1", text: "Wieso zerläuft es?", urteil: "allein", kurz: "verschieden schnell" },
        { frage: "N2", text: "Welche Teile, wieso?" },
      ],
    });
    // What if: one question, shown until he shows the consequence in a block.
    const ww = offen("W1", "was_waere_wenn", "Und wenn die Ladung negativ ist?");
    expect(offenesGespraech([f1, ww, urteil("W1", "korrigiert", "Feld zeigt hinein")])).toEqual({
      form: "was_waere_wenn",
      fragen: [{ frage: "W1", text: "Und wenn die Ladung negativ ist?", urteil: "korrigiert", kurz: "Feld zeigt hinein" }],
    });
  });

  it("takes the last block shown and says whether Weiter confirmed it", () => {
    expect(letzterBlock([])).toBeNull();
    expect(letzterBlock([{ art: "wb_geoeffnet" }, BLOCK_EREIGNIS])).toEqual({ block: BLOCK, bestaetigt: false });
    // Confirmed, it stays the shown one until the next comes.
    expect(letzterBlock([BLOCK_EREIGNIS, { art: "wb_weiter", block: "BL1" }])).toEqual({ block: BLOCK, bestaetigt: true });
    // An older confirmation does not close the next block.
    const zwei = { ...BLOCK_EREIGNIS, block: "BL2", thema: "Coulomb" };
    expect(letzterBlock([BLOCK_EREIGNIS, { art: "wb_weiter", block: "BL1" }, zwei])).toEqual({ block: { ...BLOCK, id: "BL2", thema: "Coulomb" }, bestaetigt: false });
    // A redirect's block says so; the app takes it from the line.
    expect(letzterBlock([{ ...BLOCK_EREIGNIS, ersetzt: true }])!.block.ersetzt).toBe(true);
  });

  it("plays a kind of explaining in the order of its parts, strikes orange, rings and arrows the accent, colouring as the tutor says (A3, rule 6)", () => {
    const kreis = (kachel: string, farbe?: "pink" | "gruen") => ({ art: "kreis" as const, stelle: { kachel }, ...(farbe ? { farbe } : {}) });
    const rechnen = {
      art: "wb_block",
      brett: "B1",
      block: "BL5",
      kacheln: ["R1"],
      erklaerart: "rechnen",
      genauigkeit: "streng",
      quelle: { datei: "skriptum", seite: 3 },
      schritte: [
        { kachel: "R1", zeile: 0, teil: "start", zeiger: [kreis("R1", "pink")] },
        { kachel: "R1", zeile: 1, teil: "kuerzen", zeiger: [kreis("R1", "gruen"), { art: "streichen", stelle: { kachel: "R1", zeile: 1 } }] },
        { kachel: "R1", zeile: 2, teil: "ergebnis", zeiger: [{ art: "kreis" as const, stelle: { kachel: "R1", zeile: 2 }, farbe: "orange" as const }] },
      ],
    };
    // `farbe` carries a meaning ("gleiche Farbe für dasselbe", draft `erklaeren/`): two colours stay two.
    const faerben = (farbe: "orange" | "gruen") => ({ art: "farbe" as const, stelle: { kachel: "R1" }, farbe });
    const zusammenhang = { ...rechnen, block: "BL7", erklaerart: "zusammenhang", schritte: [{ kachel: "R1", teil: "kachel", zeiger: [faerben("orange"), faerben("gruen")] }] };
    expect(letzterBlock([zusammenhang])!.block.schritte[0].zeiger!.map((z) => z.farbe)).toEqual(["orange", "gruen"]);
    const b = letzterBlock([rechnen])!.block;
    expect(b).toMatchObject({ id: "BL5", art: "rechnen", genauigkeit: "streng", quelle: { datei: "skriptum", seite: 3 } });
    // The steps stay in the order the core checked (`arten::pruefe_teile`); the tutor's colours do not count.
    expect(b.schritte.map((s) => s.teil)).toEqual(["start", "kuerzen", "ergebnis"]);
    expect(b.schritte.map((s) => s.zeiger?.map((z) => z.farbe))).toEqual([["accent"], ["accent", "orange"], ["accent"]]);
    // The colour follows the kind of sign, not the part: a ring in `streichen` is still the accent (draft `erklaeren/`).
    const naeherung = { ...rechnen, block: "BL6", erklaerart: "naeherung", schritte: [{ kachel: "R1", teil: "streichen", zeiger: [kreis("R1", "pink")] }] };
    expect(letzterBlock([naeherung])!.block.schritte.map((s) => s.zeiger![0].farbe)).toEqual(["accent"]);
    // A block without a kind is drawn freely, as before 0.7: the tutor's colour stays.
    const frei = { ...BLOCK_EREIGNIS, schritte: [{ kachel: "R1", zeiger: [kreis("R1", "pink")] }] };
    expect(letzterBlock([frei])!.block).toEqual({ id: "BL1", kacheln: BLOCK.kacheln, schritte: frei.schritte });
  });

  it("shows the tiles and lines up to the step, older tiles always", () => {
    const zeilen = (n: number) =>
      imBlock(STAND, BLOCK, n).elemente.map((e) => (e.art === "rechnung" ? `${e.id}:${e.zeilen.length}` : e.id));
    expect(zeilen(1)).toEqual(["ALT", "R1:1"]);
    expect(zeilen(2)).toEqual(["ALT", "R1:2"]);
    expect(zeilen(3)).toEqual(["ALT", "R1:3"]);
    expect(zeilen(4)).toEqual(["ALT", "R1:3", "R2:1"]);
  });

  it("keeps the lines a tile had before the block added more", () => {
    const mehr: Block = { id: "BL2", kacheln: ["R1"], schritte: [{ kachel: "R2" }, { kachel: "R1", zeile: 2 }] };
    const r1 = (n: number) => imBlock(STAND, mehr, n).elemente.find((e) => e.id === "R1");
    expect(r1(1)).toMatchObject({ zeilen: [zeile("a"), zeile("b")] });
    expect(r1(2)).toBe(STAND.elemente[1]);
  });

  it("shows the rows of a formula tile one by one as its steps come (FG1)", () => {
    const f = (t: string) => ({ formel: `$${t}$`, herkunft: "hergeleitet" as const });
    const stand: BrettStand = { ...STAND, elemente: [{ art: "formel", id: "F", zeilen: [f("a"), f("b"), f("c")], wer: "tutor", x: 0, y: 0 }] };
    const block: Block = { id: "BL5", kacheln: ["F"], schritte: [0, 1, 2].map((zeile) => ({ kachel: "F", zeile })) };
    const zeilen = (n: number) => imBlock(stand, block, n).elemente.map((e) => (e.art === "formel" ? e.zeilen?.length : 0));
    expect([1, 2, 3].map((n) => zeilen(n)[0])).toEqual([1, 2, 3]);
  });

  it("leaves tiles whole that a block only points at", () => {
    // Nothing new (`kacheln` empty): every step just points, so nothing hides and no line is cut.
    const zeigt: Block = { id: "BL3", kacheln: [], schritte: [{ kachel: "R2" }, { kachel: "R1", zeile: 1 }, { kachel: "ALT" }] };
    for (const n of [1, 2, 3]) expect(imBlock(STAND, zeigt, n).elemente).toEqual(STAND.elemente);
    // A new tile next to one that lay: only the new one waits for its step.
    const neu: Block = { id: "BL4", kacheln: ["R2"], schritte: [{ kachel: "R1", zeile: 1 }, { kachel: "R2" }] };
    expect(imBlock(STAND, neu, 1).elemente).toEqual(STAND.elemente.slice(0, 2));
    expect(imBlock(STAND, neu, 2).elemente).toEqual(STAND.elemente);
  });

  it("waits as long as the sentence takes to read, by the tempo", () => {
    const kurz = lesezeit(undefined, 1), lang = lesezeit("Auf der Kugel ist E überall gleich groß.", 1);
    expect(lang).toBeGreaterThan(kurz);
    expect(lesezeit("Auf der Kugel ist E überall gleich groß.", 2)).toBe(lang / 2);
    expect(lesezeit(undefined, 0.5)).toBe(kurz * 2);
  });

  it("finds a place inside its tile in world pixels, whatever the zoom", () => {
    const kiste = { x: 100, y: 200, b: 400, h: 100 };
    const aussen = { left: 50, top: 60, width: 800, height: 200 }; // zoom 2
    expect(stelleKiste(kiste, aussen, { left: 250, top: 100, width: 80, height: 40 })).toEqual({ x: 200, y: 220, b: 40, h: 20 });
    // Nothing measured (the place is not drawn): the whole tile.
    expect(stelleKiste(kiste, aussen, null)).toEqual(kiste);
    expect(stelleKiste(kiste, { left: 0, top: 0, width: 0, height: 0 }, { left: 0, top: 0, width: 0, height: 0 })).toEqual(kiste);
    // A point as shares of the tile.
    expect(stelleKiste(kiste, aussen, null, [0.5, 0.5])).toEqual({ x: 288, y: 238, b: 24, h: 24 });
  });
});

describe("Block abspielen", () => {
  let box: HTMLDivElement;
  let root: Root;
  let gesendet: TutorAnfrage[];
  beforeEach(() => {
    vi.useFakeTimers();
    // Back to the plain answer: a test may have wired it to its log.
    vi.mocked(invoke).mockReset();
    tempo.setze(1);
    gespielteBloecke.clear();
    abspiel.leere();
    vorschau.setze(null);
    halten.leere();
    chat.setze({ satz: null, frage: null, angehalten: false, halt: false });
    gesendet = [];
    hoereTutorAnfragen((a) => gesendet.push(a));
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    chat.setze({ satz: null, frage: null, angehalten: false });
    box.remove();
    setzeTutorAnfragenZurueck();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
  const zeige = (block: Block | null = BLOCK) => act(async () => root.render(<BrettAbspielen stand={STAND} block={block} />));
  const vor = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  const da = () => [...box.querySelectorAll<HTMLElement>(".brett-welt > [data-id]")].map((n) => n.dataset.id);
  const knopf = (name: string) => [...box.querySelectorAll("button")].find((b) => b.textContent?.includes(name))!;
  const satz = () => chat.zustand().satz;
  const taste = (key: string) => act(async () => box.querySelector(".brett-raum")!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
  // A step that writes a line of a calculation stands at least until the line has come (A3).
  const s = (i: number) => Math.max(lesezeit(BLOCK.schritte[i].satz, 1), BLOCK.schritte[i].zeile === undefined ? 0 : FORMEL_DAUER);

  it("plays the steps by themselves, each after its reading time, and says the sentence in the chat store", async () => {
    await zeige();
    expect(da()).toEqual(["ALT", "R1"]);
    expect(box.querySelector(".brett-satz")).toBeNull();
    expect(satz()).toBe("Wir starten bei Gauß.");
    expect(chat.zustand().weiter?.lauf).toBe(true); // plays by itself: the one button says "Anhalten"
    await vor(s(0) - 1);
    expect(satz()).toBe("Wir starten bei Gauß.");
    await vor(1);
    await vor(s(1));
    expect(satz()).toBe("Nach E aufgelöst.");
    expect(da()).toEqual(["ALT", "R1"]);
    await vor(s(2));
    expect(da()).toEqual(["ALT", "R1", "R2"]);
    expect(satz()).toBe("Das setzen wir ein.");
  });

  it("holds a block of a long preparation hidden and still until „Start“ (BG1)", async () => {
    halten.gross("B1");
    halten.beginne(1, "B1", () => {});
    await vor(LANG_AB_MS);
    await zeige();
    // Its tiles wait, nothing is said, and the bar does not offer „Anhalten“.
    expect(da()).toEqual(["ALT"]);
    expect(satz()).toBeNull();
    expect(chat.zustand().weiter?.lauf).toBeFalsy();
    expect(box.querySelector('[data-testid="halten-rahmen"]')?.textContent).toContain("Du kannst weggehen");
    halten.ende(1);
    await vor(s(0) + s(1));
    expect(da()).toEqual(["ALT"]);
    expect(satz()).toBeNull();
    expect(box.querySelector('[data-testid="halten-rahmen"]')?.textContent).toContain("Nächste Kachel");
    // „Start“: now it plays from its first step.
    await act(async () => knopf("Start").click());
    expect(box.querySelector('[data-testid="halten-rahmen"]')).toBeNull();
    expect(da()).toEqual(["ALT", "R1"]);
    expect(satz()).toBe("Wir starten bei Gauß.");
  });

  it("a question open on the board comes before „Start“; then Weiter lays the prepared block, no new round (T6d)", async () => {
    halten.gross("B1");
    halten.beginne(1, "B1", () => {});
    await vor(LANG_AB_MS);
    await zeige();
    halten.ende(1);
    await act(async () => chat.setze({ frage: { brett: "B1", frage: "Was ist E?", antworten: ["a", "b"], richtig: [0] } as never }));
    // One next step at a time: no frame while the question waits, and Weiter does not start it.
    expect(box.querySelector('[data-testid="halten-rahmen"]')).toBeNull();
    await act(async () => chat.zustand().weiter?.los());
    expect(halten.zustand()?.art).toBe("fertig");
    expect(da()).toEqual(["ALT"]);
    await act(async () => chat.setze({ frage: null }));
    expect(box.querySelector('[data-testid="halten-rahmen"]')).not.toBeNull();
    // Weiter is the frame's „Start“: the block the round prepared plays, the tiles stay.
    await act(async () => chat.zustand().weiter?.los());
    expect(halten.zustand()).toBeNull();
    expect(da()).toEqual(["ALT", "R1"]);
    expect(satz()).toBe("Wir starten bei Gauß.");
  });

  it("plays the block of an ordinary long round without a click (LA1, BG1)", async () => {
    halten.beginne(1, "B1", () => {});
    await vor(LANG_AB_MS * 2);
    halten.ende(1);
    await zeige();
    expect(box.querySelector('[data-testid="halten-rahmen"]')).toBeNull();
    expect(da()).toEqual(["ALT", "R1"]);
    expect(satz()).toBe("Wir starten bei Gauß.");
  });

  it("lets the formula engine write the line of the step, and only that one", async () => {
    await zeige();
    const reihe = (n: number) => box.querySelector<HTMLElement>(`[data-id="R1"] [data-zeile="${n}"]`)!;
    // The first line is typed.
    expect(reihe(0).querySelector(".f-caret")).not.toBeNull();
    await vor(s(0));
    // The next one starts as the line above and is changed there; the line above stands.
    expect(reihe(0).className).toBe("brett-rz");
    expect(reihe(1).className).toMatch(/^brett-rz spielt/);
    for (let i = 1; i < 4; i++) await vor(s(i));
    expect(box.querySelector(".spielt, .verborgen, .f-caret")).toBeNull();
  });

  it("draws the fleeting signs of a step and takes them away by themselves", async () => {
    await zeige();
    expect(box.querySelector(".brett-zeichen")).toBeNull();
    for (let i = 0; i < 3; i++) await vor(s(i));
    expect(box.querySelectorAll(".brett-zeichen ellipse").length).toBe(1);
    expect(box.querySelectorAll(".brett-zeichen path").length).toBe(1);
    await vor(s(3));
    expect(box.querySelector(".brett-zeichen")).toBeNull();
    // The tiles stay.
    expect(da()).toEqual(["ALT", "R1", "R2"]);
  });

  it("always shows the tutor's one pointer while a block is on the board, also resting at its end (Alessio 16. 12., replaces #2021)", async () => {
    await zeige();
    const maus = () => box.querySelector(".brett-mausbahn .brett-maus");
    for (const t of [0, s(0), s(1), s(2), s(3)]) {
      if (t) await vor(t);
      expect(maus()).not.toBeNull();
    }
    expect(box.querySelector(".brett-zeichen")).toBeNull();
  });

  it("lets the signs wait for the line they point into, and stand on through the next step at the same tile (overall view 0.6, finding 3)", async () => {
    const satz2 = "Diesen Term kreisen wir ein.", satz3 = "Das setzen wir ein.", satz4 = "Eingesetzt.", satz5 = "Fertig.";
    const b: Block = {
      id: "BL3",
      kacheln: ["R1", "R2"],
      schritte: [
        { kachel: "R1", zeile: 0 },
        { kachel: "R1", zeile: 1, satz: satz2, zeiger: [{ art: "kreis", stelle: { kachel: "R1", zeile: 1 } }] },
        { kachel: "R2", zeile: 0, satz: satz3, zeiger: [{ art: "pfeil", stelle: { kachel: "R1", zeile: 1 }, nach: { kachel: "R2", zeile: 0 } }] },
        { kachel: "R2", satz: satz4 },
        { kachel: "R1", satz: satz5 },
      ],
    };
    const l = (t: string) => lesezeit(t, 1);
    await zeige(b);
    await vor(FORMEL_DAUER);
    // Step 2 writes line 2 and circles it: no circle around a place still empty.
    expect(satz()).toBe(satz2);
    expect(box.querySelector(".brett-zeichen")).toBeNull();
    await vor(FORMEL_DAUER);
    expect(box.querySelectorAll(".brett-zeichen ellipse").length).toBe(1);
    // Then the step stands as long as its sentence takes, on top of the line.
    await vor(l(satz2) - 1);
    expect(satz()).toBe(satz2);
    await vor(1);
    expect(satz()).toBe(satz3);
    // The next step is at another tile: the circle went with its step.
    expect(box.querySelector(".brett-zeichen")).toBeNull();
    await vor(FORMEL_DAUER + l(satz3));
    // "Circle, arrow, insert, then gone": the arrow stands on while the same tile goes on.
    expect(satz()).toBe(satz4);
    expect(box.querySelectorAll(".brett-zeichen path").length).toBe(1);
    await vor(l(satz4));
    expect(satz()).toBe(satz5);
    expect(box.querySelector(".brett-zeichen")).toBeNull();
  });

  it("plays twice as fast at double tempo and half as fast at half", async () => {
    tempo.setze(2);
    await zeige();
    await vor(s(0) / 2);
    await vor(s(1) / 2);
    expect(satz()).toBe("Nach E aufgelöst.");
    await act(async () => root.unmount());
    root = createRoot(box);
    // The same block anew, as if not played yet (a played one stays played, N3).
    gespielteBloecke.clear();
    tempo.setze(0.5);
    await zeige();
    await vor(s(0) * 2 - 1);
    expect(satz()).toBe("Wir starten bei Gauß.");
    await vor(1);
    expect(da()).toEqual(["ALT", "R1"]);
    // Everything that moves by CSS takes the same factor.
    expect(document.documentElement.style.getPropertyValue("--tempo-k")).toBe("2");
  });

  // The whiteboard as the app runs it: what `wb_protokoll` writes lands in the log the window reads.
  const fenster = (verlauf: Record<string, unknown>[], brett: BrettStand = STAND) => {
    const f = { verlauf, gewachsen: () => {} };
    const api = {
      liste: async () => [],
      lesen: async () => brett,
      anlegen: async () => ({ id: "B1", titel: "Gauß", ordner: "bretter/b1" }),
      anhaengen: async () => brett,
      wache: async () => {},
      bei: async () => () => {},
      verlauf: vi.fn(async () => f.verlauf),
      beiVerlauf: async (bei: () => void) => {
        f.gewachsen = bei;
        return () => {};
      },
    } satisfies BrettApi;
    vi.mocked(invoke).mockImplementation(async (befehl, daten) => {
      if (befehl !== "wb_protokoll") return null;
      f.verlauf = [...f.verlauf, (daten as { ereignis: Record<string, unknown> }).ereignis];
      f.gewachsen();
      return null;
    });
    return { f, api, zeige: () => act(async () => root.render(<BrettFenster id="B1" api={api} />)) };
  };
  const protokolliert = () => vi.mocked(invoke).mock.calls.filter((c) => c[0] === "wb_protokoll").length;

  it("waits at the end: Enter confirms the block once, its bar stays and asks again", async () => {
    let arbeitet = false;
    vi.spyOn(freiSteuerung, "laeuft").mockImplementation(() => arbeitet);
    const { f, zeige } = fenster([BLOCK_EREIGNIS]);
    await zeige();
    await act(async () => chat.setze({ halt: true }));
    expect(gesendet).toEqual([]); // still playing
    for (let i = 0; i < 3; i++) await vor(s(i));
    // The last step plays: Weiter only once its sentence stood its time (overall view 0.6, finding 6).
    expect(!chat.zustand().weiter?.frei).toBe(true); // stopped by halt: "Weiter" waits for the end
    await taste("Enter");
    expect(gesendet).toEqual([]);
    await vor(s(3));
    expect(!chat.zustand().weiter?.frei).toBe(false);
    // The tutor works on the next block from here on.
    const z = freiSteuerung.zustand();
    vi.spyOn(freiSteuerung, "zustand").mockImplementation(() => ({ ...z, frage: arbeitet ? WEITER_BLOCK : null, stand: { ...z.stand, abbrechbar: true } }) as typeof z);
    arbeitet = true;
    // laeuft() is read at the key press, before the question is in flight.
    vi.mocked(freiSteuerung.laeuft).mockImplementationOnce(() => false);
    await taste("Enter");
    expect(gesendet.map((a) => a.text)).toEqual([WEITER_BLOCK]);
    expect(f.verlauf.at(-1)).toEqual({ art: "wb_weiter", brett: "B1", block: "BL1" });
    // Confirmed in the log, the block stays: everything lies there, the bar says what happens.
    expect(da()).toEqual(["ALT", "R1", "R2"]);
    // The old sentence leaves the status line to the round ("Hans denkt nach …", errors).
    expect(satz()).toBeNull();
    expect(box.querySelector(".brett-tutor")!.textContent).toBe("Tutor bereitet den nächsten Block vor …");
    expect(knopf("Stopp")).toBeUndefined(); // the one bar button says "Anhalten" now
    expect(chat.zustand().weiter?.lauf).toBe(true); // plays by itself: the one button says "Anhalten"
    await taste("Enter");
    expect(gesendet.length).toBe(1);
    // The tutor answered without a new block: Weiter asks again, the block is not confirmed twice.
    arbeitet = false;
    await act(async () => f.gewachsen());
    expect(knopf("Stopp")).toBeUndefined();
    await taste("Enter");
    expect(gesendet.map((a) => a.text)).toEqual([WEITER_BLOCK, WEITER_BLOCK]);
    expect(protokolliert()).toBe(1);
  });

  it("goes on by itself after the last step: it confirms the block and asks the tutor for the next (LA1)", async () => {
    const { f, zeige } = fenster([BLOCK_EREIGNIS]);
    await zeige();
    expect(chat.zustand().weiter).toMatchObject({ titel: "Anhalten", lauf: true });
    expect(gesendet).toEqual([]);
    for (let i = 0; i < 4; i++) await vor(s(i));
    expect(gesendet.map((a) => a.text)).toEqual([WEITER_BLOCK]);
    expect(f.verlauf.at(-1)).toEqual({ art: "wb_weiter", brett: "B1", block: "BL1" });
    await vor(5000);
    expect(gesendet.length).toBe(1); // once
  });

  it("stops at a question to him and goes on only when it is answered (LA1)", async () => {
    chat.setze({ frage: { brett: "B1", frage: "F1", text: "Und?", optionen: [{ text: "a", erklaerung: "" }, { text: "b", erklaerung: "" }] } as never });
    await zeige();
    for (let i = 0; i < 4; i++) await vor(s(i));
    expect(gesendet).toEqual([]);
  });

  it("does not auto-send WEITER_BLOCK for a pure auto-pointer highlight block (FB3097)", async () => {
    const z = freiSteuerung.zustand();
    vi.spyOn(freiSteuerung, "zustand").mockImplementation(
      () =>
        ({
          ...z,
          letzteAntwortBrett: STAND.id,
          stand: {
            bereit: true,
            grund: null,
            budget: null,
            laeuft: false,
            verbindung: null,
            abbrechbar: true,
            meldungen: [],
            verlauf: [{ frage: "Erklär die Formel.", antwort: "Die Energie ist $\\frac{1}{2} m v^2$." }],
          },
        }) as typeof z,
    );
    await zeige({
      id: "BL-AUTO",
      kacheln: [],
      schritte: [{ kachel: "ALT", zeiger: [{ art: "zeigen", stelle: { kachel: "ALT" }, farbe: "orange" }] }],
    });
    for (let i = 0; i < 4; i++) await vor(s(i));
    expect(gesendet).toEqual([]);
  });

  it("does not auto-send WEITER_BLOCK when the tutor's last chat reply ends with an open question (AT2505)", async () => {
    const z = freiSteuerung.zustand();
    for (const antwort of [
      "Der Vernichtungsoperator $a$ senkt $|n\\rangle$ ab. Wie wirkt $a$ auf den Grundzustand $|0\\rangle$?",
      "Der Vernichtungsoperator $a$ senkt $|n\\rangle$ ab. „Wie wirkt $a$ auf $|0\\rangle$?”",
      "Hinweis: [Was passiert bei $|0\\rangle$?]",
    ]) {
      gespielteBloecke.clear();
      gesendet.length = 0;
      vi.spyOn(freiSteuerung, "zustand").mockImplementation(
        () =>
          ({
            ...z,
            stand: {
              bereit: true,
              grund: null,
              budget: null,
              laeuft: false,
              verbindung: null,
              abbrechbar: true,
              meldungen: [],
              verlauf: [{ frage: "Erklär mir die Leiteroperatoren.", antwort }],
            },
          }) as typeof z,
      );
      await zeige({ ...BLOCK, id: `BL-${antwort.length}` });
      for (let i = 0; i < 4; i++) await vor(s(i));
      expect(gesendet).toEqual([]);
    }
  });

  it("re-evaluates auto-continue reactively after a running round finishes without a question (Soll 3)", async () => {
    const base = freiSteuerung.zustand();
    const hoerer = new Set<() => void>();
    let aktiv = true;
    let verlauf = [{ frage: "Runde 1", antwort: "Wie wirkt $a$ auf $|0\\rangle$?" }];
    vi.spyOn(freiSteuerung, "abonniere").mockImplementation((l) => {
      hoerer.add(l);
      return () => hoerer.delete(l);
    });
    vi.spyOn(freiSteuerung, "laeuft").mockImplementation(() => aktiv);
    vi.spyOn(freiSteuerung, "zustand").mockImplementation(
      () =>
        ({
          ...base,
          letzteAntwortBrett: STAND.id,
          stand: {
            bereit: true,
            grund: null,
            budget: null,
            laeuft: aktiv,
            verbindung: null,
            abbrechbar: true,
            meldungen: [],
            verlauf,
          },
        }) as typeof base,
    );
    await zeige();
    // Block finishes playing while round 2 is still running (`aktiv === true`) and round 1's `?` is still last.
    for (let i = 0; i < 4; i++) await vor(s(i));
    expect(gesendet).toEqual([]);
    // Round 2 finishes without a question: auto-continue must fire reactively.
    await act(async () => {
      aktiv = false;
      verlauf = [...verlauf, { frage: "Antwort", antwort: "Genau, $a|0\\rangle = 0$." }];
      for (const l of hoerer) l();
    });
    expect(gesendet.map((a) => a.text)).toEqual([WEITER_BLOCK]);
  });

  it("does not let an open chat question from another board block auto-continue on this board (Soll 3)", async () => {
    const base = freiSteuerung.zustand();
    vi.spyOn(freiSteuerung, "zustand").mockImplementation(
      () =>
        ({
          ...base,
          letzteAntwortBrett: "ANDERES_BRETT",
          stand: {
            bereit: true,
            grund: null,
            budget: null,
            laeuft: false,
            verbindung: null,
            abbrechbar: true,
            meldungen: [],
            verlauf: [{ frage: "Auf Brett A", antwort: "Was gilt auf Brett A?" }],
          },
        }) as typeof base,
    );
    await zeige();
    for (let i = 0; i < 4; i++) await vor(s(i));
    expect(gesendet.map((a) => a.text)).toEqual([WEITER_BLOCK]);
  });

  it("Enter and Space pause playback immediately; pressed again they resume and continue (LA1)", async () => {
    const { f, zeige } = fenster([BLOCK_EREIGNIS]);
    await zeige();
    await vor(s(0));
    await taste("Enter");
    expect(chat.zustand().halt).toBe(true);
    expect(chat.zustand().angehalten).toBe(true);
    for (let i = 1; i < 4; i++) await vor(s(i));
    expect(gesendet).toEqual([]); // paused immediately: neither finished nor asked for next
    expect(chat.zustand().weiter).toMatchObject({ frei: true, titel: "Weiter abspielen" });
    expect(chat.zustand().weiter?.lauf).toBeUndefined();
    await taste(" ");
    expect(chat.zustand().angehalten).toBe(false);
    expect(chat.zustand().halt).toBe(false);
    for (let i = 1; i < 4; i++) await vor(s(i));
    expect(gesendet.map((a) => a.text)).toEqual([WEITER_BLOCK]);
    expect(f.verlauf.at(-1)).toEqual({ art: "wb_weiter", brett: "B1", block: "BL1" });
  });

  it("in a lesson Weiter after the block goes to the next dot, not to the free tutor (0.7, A5)", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string) =>
      cmd === "tutor_lektion_stand" ? { plan: "P1", ablauf: "lektion", fertig: false, schritte: [{ titel: "Fluss", stand: "aktuell", teile: [] }] } : null,
    );
    await plan.lies("B1");
    const frage = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
    const { f, zeige } = fenster([BLOCK_EREIGNIS]);
    await zeige();
    chat.setze({ halt: true }); // by hand here: nothing goes on by itself
    for (let i = 0; i < 4; i++) await vor(s(i));
    await act(async () => chat.zustand().weiter!.los());
    expect(frage.mock.calls.map((c) => c[0])).toEqual([LEKTION_WEITER]);
    expect(gesendet).toEqual([]);
    expect(f.verlauf.at(-1)).toEqual({ art: "wb_weiter", brett: "B1", block: "BL1" });
    plan.leere();
  });

  it("drops the line of the round and its Stopp once the next block plays (finding 6)", async () => {
    const z = freiSteuerung.zustand();
    vi.spyOn(freiSteuerung, "zustand").mockImplementation(() => ({ ...z, frage: WEITER_BLOCK, stand: { ...z.stand, abbrechbar: true } }) as typeof z);
    const { f, zeige } = fenster([BLOCK_EREIGNIS, { art: "wb_weiter", brett: "B1", block: "BL1" }]);
    await zeige();
    expect(box.querySelector(".brett-tutor")!.textContent).toBe("Tutor bereitet den nächsten Block vor …");
    // The round still runs while its block comes in.
    f.verlauf = [...f.verlauf, { ...BLOCK_EREIGNIS, block: "BL2" }];
    await act(async () => f.gewachsen());
    expect(satz()).toBe("Wir starten bei Gauß.");
    expect(box.querySelector(".brett-tutor")).toBeNull();
    expect(knopf("Stopp")).toBeUndefined();
  });

  it("opens a confirmed block played to its end, also on a board with old steps (B6)", async () => {
    const alt: BrettStand = { ...STAND, schritte: [{ nr: 1, satz: "Alt eins." }, { nr: 2, satz: "Alt zwei." }] } as BrettStand;
    const { zeige } = fenster([BLOCK_EREIGNIS, { art: "wb_weiter", brett: "B1", block: "BL1" }], alt);
    await zeige();
    expect(da()).toEqual(["ALT", "R1", "R2"]);
    expect(satz()).toBeNull();
    expect(box.querySelector(".brett-zeichen")).toBeNull();
    // No bar of its own on the board: "Weiter" stands free in the tutor bar (0.7, G3).
    expect(chat.zustand().weiter?.frei).toBe(true);
    await taste("Enter");
    expect(gesendet.map((a) => a.text)).toEqual([WEITER_BLOCK]);
    expect(protokolliert()).toBe(0);
  });

  it("keeps a block played when the board closes and opens again, nothing plays twice (N3)", async () => {
    await zeige();
    for (let i = 0; i < 4; i++) await vor(s(i));
    expect(!chat.zustand().weiter?.frei).toBe(false);
    await act(async () => root.unmount());
    root = createRoot(box);
    await zeige();
    expect(da()).toEqual(["ALT", "R1", "R2"]);
    expect(!chat.zustand().weiter?.frei).toBe(false);
    // Nothing plays, so a question now is not one in between.
    expect(chat.zustand().spielt).toBeNull();
  });

  it("shows the tiles of old steps under a block (N6)", async () => {
    const alt: BrettStand = {
      ...STAND,
      elemente: [...STAND.elemente, { art: "text", id: "S2", text: "Alter Schritt zwei", wer: "tutor", x: 0, y: 40, schritt: 2 }],
      schritte: [{ nr: 1, satz: "Alt eins." }, { nr: 2, satz: "Alt zwei." }],
    } as BrettStand;
    meldeBuehne({ art: "brett", brett: "B1", titel: "Gauß" });
    await act(async () => root.render(<BrettAbspielen stand={alt} block={BLOCK} />));
    expect(da()).toContain("S2");
    // The tutor reads the same: no step, all shows (wo_bin_ich).
    expect(gezeigtesBrett()?.schritt).toBeNull();
    meldeBuehne(null);
  });

  it("plays the next block from its start", async () => {
    await zeige();
    for (let i = 0; i < 3; i++) await vor(s(i));
    await zeige({ id: "BL2", kacheln: ["R2"], schritte: [{ kachel: "R2", zeile: 0, satz: "Neu." }, { kachel: "R1", satz: "Zurück." }] });
    expect(satz()).toBe("Neu.");
    expect(chat.zustand().weiter?.lauf).toBe(true); // plays by itself: the one button says "Anhalten"
  });

  it("stays where he looks while the tutor writes, Zum Tutor goes back to him", async () => {
    await zeige();
    expect(knopf("Zum Tutor")).toBeUndefined();
    await taste("ArrowRight");
    expect(knopf("Zum Tutor")).toBeTruthy();
    // Last in the row: appearing moves nothing under the pointer (F9), and the head counts it (G3, NB 1).
    expect(knopf("Zum Tutor").parentElement!.lastElementChild).toBe(knopf("Zum Tutor"));
    const welt = box.querySelector<HTMLElement>(".brett-welt")!;
    const blieb = welt.style.transform;
    await vor(s(0));
    expect(welt.style.transform).toBe(blieb);
    await act(async () => knopf("Zum Tutor").click());
    expect(knopf("Zum Tutor")).toBeUndefined();
  });

  it("shows everything and no block bar without a block", async () => {
    await zeige(null);
    expect(da()).toEqual(["ALT", "R1", "R2"]);
    expect(chat.zustand().weiter).toBeNull();
  });

  it("reads the open block from the whiteboard's log, again when the shell says it grew", async () => {
    const { f, api, zeige } = fenster([]);
    await zeige();
    expect(api.verlauf).toHaveBeenCalledWith("B1");
    expect(da()).toEqual(["ALT", "R1", "R2"]);
    f.verlauf = [BLOCK_EREIGNIS];
    await act(async () => f.gewachsen());
    expect(da()).toEqual(["ALT", "R1"]);
    expect(satz()).toBe("Wir starten bei Gauß.");
    // Another line in the log (the same block read again) does not start the step anew.
    await vor(s(0) - 1);
    await act(async () => f.gewachsen());
    await vor(1);
    await vor(s(1));
    expect(satz()).toBe("Nach E aufgelöst.");
  });

  it("shows his stroke from what anhaengen gives back, and reads the log only when sitzungen/ changed (audit finding 5)", async () => {
    const { f, api } = fenster([]);
    let melde: (s: BrettStand) => void = () => {};
    const mitStrich = { ...STAND, elemente: [...STAND.elemente, { art: "strich", id: "S1", punkte: [[0, 0], [5, 0]], wer: "ich" }] } as BrettStand;
    const anhaengen = vi.fn(async () => mitStrich);
    const offen = { ...api, anhaengen, bei: async (b: (s: BrettStand) => void) => ((melde = b), () => {}) };
    await act(async () => root.render(<BrettFenster id="B1" api={offen} />));
    expect(api.verlauf).toHaveBeenCalledTimes(1);
    await act(async () => werkzeug.setze("stift"));
    const zeiger = (typ: string, x: number) =>
      act(async () => void box.querySelector(".brett-raum")!.dispatchEvent(new PointerEvent(typ, { bubbles: true, button: 0, buttons: 1, pointerId: 1, clientX: x, clientY: 0 })));
    await zeiger("pointerdown", 10);
    await zeiger("pointermove", 200);
    await zeiger("pointerup", 200);
    expect(anhaengen).toHaveBeenCalledTimes(1);
    // No watch yet: the stroke lies from the answer, the log was not read again.
    expect(da()).toEqual(["ALT", "R1", "R2", "S1"]);
    // The watch's echo of the same state changes nothing on the board, and reads no log.
    await act(async () => melde(structuredClone(mitStrich)));
    expect(da()).toEqual(["ALT", "R1", "R2", "S1"]);
    // His stroke wrote its `wb_zug` line (WB1b): the log grew, but the view does not read it again.
    expect(api.verlauf).toHaveBeenCalledTimes(1);
    await act(async () => f.gewachsen());
    expect(api.verlauf).toHaveBeenCalledTimes(2);
    await act(async () => werkzeug.setze("schieben"));
  });

  it("waits for the voice to say the sentence instead of its reading time, and cuts it off when paused (0.7, G3)", async () => {
    const gesagt: { satz: string; fertig: () => void; ende?: AbortSignal }[] = [];
    meldeSprecher((satz, ende) => new Promise<void>((fertig) => gesagt.push({ satz, fertig, ende })));
    try {
      await zeige();
      expect(gesagt.map((g) => g.satz)).toEqual(["Wir starten bei Gauß."]);
      // Far beyond the reading time: the step stands until the voice is through.
      await vor(s(0) * 20);
      expect(satz()).toBe("Wir starten bei Gauß.");
      await act(async () => gesagt[0].fertig());
      // Step 2 has no sentence: nothing to say, only its line to write. The pause after a spoken sentence comes first (TP1).
      await vor(pauseNachStimme(1));
      await vor(s(1));
      expect(satz()).toBe("Nach E aufgelöst.");
      expect(gesagt.map((g) => g.satz)).toEqual(["Wir starten bei Gauß.", "Nach E aufgelöst."]);
      // The voice was faster than the line comes: the line still gets its time.
      await act(async () => gesagt[1].fertig());
      expect(da()).toEqual(["ALT", "R1"]);
      await vor(pauseNachStimme(1));
      await vor(FORMEL_DAUER);
      expect(da()).toEqual(["ALT", "R1", "R2"]);
      // Paused: the voice is cut off, and its late end moves nothing.
      await act(async () => chat.setze({ angehalten: true }));
      expect(gesagt[2].ende?.aborted).toBe(true);
      await act(async () => gesagt[2].fertig());
      expect(chat.zustand().weiter).toMatchObject({ frei: true, titel: "Weiter abspielen" });
      expect(chat.zustand().weiter?.lauf).toBeUndefined();
      await act(async () => chat.setze({ angehalten: false }));
      expect(gesagt.length).toBe(4);
      await act(async () => gesagt[3].fertig());
      await vor(pauseNachStimme(1));
      expect(chat.zustand().weiter?.frei).toBe(true);
    } finally {
      meldeSprecher(null);
    }
  });

  it("falls back to the reading time when the voice fails, and never rejects", async () => {
    meldeSprecher(() => Promise.reject(new Error("kein Ton")));
    try {
      let fertig = false;
      void spricht("Ein Satz.").then(() => (fertig = true));
      await vor(lesezeit("Ein Satz.", 1) - 1);
      expect(fertig).toBe(false);
      await vor(1);
      expect(fertig).toBe(true);
    } finally {
      meldeSprecher(null);
    }
  });

  it("hands 'Weiter' to the tutor bar: `los` pauses/resumes and confirms the block like Enter, and goes with the board", async () => {
    const { f, zeige } = fenster([BLOCK_EREIGNIS]);
    await zeige();
    expect(chat.zustand().weiter).toMatchObject({ frei: true, titel: "Anhalten", lauf: true });
    // No "Weiter" on the board itself any more.
    expect(knopf("Weiter")).toBeUndefined();
    await act(async () => chat.zustand().weiter!.los());
    expect(gesendet).toEqual([]);
    expect(chat.zustand().weiter).toMatchObject({ frei: true, titel: "Weiter abspielen" });
    await act(async () => chat.zustand().weiter!.los());
    expect(chat.zustand().weiter).toMatchObject({ frei: true, titel: "Anhalten", lauf: true });
    await act(async () => chat.setze({ halt: true }));
    for (let i = 0; i < 4; i++) await vor(s(i));
    expect(chat.zustand().weiter).toMatchObject({ frei: true, titel: "Der Tutor zeigt den nächsten Block" });
    await act(async () => chat.zustand().weiter!.los());
    expect(gesendet.map((a) => a.text)).toEqual([WEITER_BLOCK]);
    expect(f.verlauf.at(-1)).toEqual({ art: "wb_weiter", brett: "B1", block: "BL1" });
    await act(async () => root.unmount());
    expect(chat.zustand().weiter).toBeNull();
    root = createRoot(box);
  });

  it("has a layer above the tiles with a place at the top right corner of every tile (0.7, G3)", async () => {
    await zeige(null);
    // Empty slots leave nothing in the DOM but the layer itself.
    expect(box.querySelector(".brett-welt > .brett-ebene")).not.toBeNull();
    expect(box.querySelector(".brett-kachel-platz")).toBeNull();
    const weg = [
      fuelle("kachel", ({ el }) => <b className="probe-kachel">{el.id}</b>),
      fuelle("ebene", ({ stand, kisten }) => <i className="probe-ebene">{`${stand.id}:${kisten.size}`}</i>),
    ];
    try {
      // Choosing a tile needs a board he may change (`aendern`): without it nothing can be chosen.
      await act(async () => root.render(<BrettAbspielen stand={{ ...STAND }} aendern={async () => {}} />));
      const plaetze = () => [...box.querySelectorAll<HTMLElement>(".brett-ebene > .brett-kachel-platz")];
      // Only the chosen tile shows its place (3. 12.): none chosen, none shown; a click chooses one.
      expect(plaetze()).toEqual([]);
      const kachel = box.querySelector<HTMLElement>('.brett-welt [data-id="R1"]')!;
      for (const typ of ["pointerdown", "pointerup"])
        await act(async () => void kachel.dispatchEvent(new PointerEvent(typ, { bubbles: true, button: 0, buttons: 1, pointerId: 1, clientX: 10, clientY: 10 })));
      expect(plaetze().map((p) => [p.dataset.fuer, p.textContent])).toEqual([["R1", "R1"]]);
      expect(box.querySelector(".brett-ebene > .probe-ebene")?.textContent).toBe("B1:3");
      // The tiles themselves stay direct children of the world: measuring and the tools go by that.
      expect(da()).toEqual(["ALT", "R1", "R2"]);
    } finally {
      weg.forEach((w) => w());
    }
  });

  it("holds the step timer and fleeting signs while paused, and goes on after resuming", async () => {
    await zeige();
    for (let i = 0; i < 2; i++) await vor(s(i));
    expect(satz()).toBe("Nach E aufgelöst.");
    expect(da()).toEqual(["ALT", "R1"]);
    await act(async () => chat.setze({ angehalten: true }));
    await vor(s(2) * 5);
    expect(satz()).toBe("Nach E aufgelöst.");
    expect(da()).toEqual(["ALT", "R1"]);
    expect(chat.zustand().weiter).toMatchObject({ frei: true, titel: "Weiter abspielen" });
    expect(chat.zustand().weiter?.lauf).toBeUndefined();
    await act(async () => chat.setze({ angehalten: false }));
    await vor(s(2));
    expect(da()).toEqual(["ALT", "R1", "R2"]);
    expect(satz()).toBe("Das setzen wir ein.");
    expect(box.querySelector(".brett-zeichen")).not.toBeNull();
    await act(async () => chat.setze({ angehalten: true }));
    await vor(s(3) * 5);
    expect(box.querySelector(".brett-zeichen")).not.toBeNull();
    await act(async () => chat.setze({ angehalten: false }));
    await vor(s(3));
    expect(box.querySelector(".brett-zeichen")).toBeNull();
  });

  it("plays the rest of a block a question cut off, once the answer's block is through (test finding 4)", async () => {
    await zeige();
    await vor(s(0));
    // Step 2 of 4 plays: a question now is one in between, also when no round runs (Abo).
    expect(chat.zustand().spielt).toEqual({ brett: "B1", block: "BL1", kachel: "R1" });
    await act(async () => chat.setze({ angehalten: true }));
    // The tutor answers on the whiteboard, with a block of its own.
    const antwort: Block = { id: "BL2", kacheln: [], schritte: [{ kachel: "ALT", satz: "Epsilon null ist eine Konstante." }] };
    await zeige(antwort);
    const zeilen = () => box.querySelectorAll('[data-id="R1"] [data-zeile]').length;
    // What the old block had not shown yet stays hidden.
    expect(da()).toEqual(["ALT", "R1"]);
    expect(zeilen()).toBe(2);
    await act(async () => chat.setze({ angehalten: false }));
    expect(satz()).toBe("Epsilon null ist eine Konstante.");
    expect(chat.zustand().weiter?.lauf).toBe(true); // plays by itself: the one button says "Anhalten"
    await vor(lesezeit(antwort.schritte[0].satz, 1));
    // By himself back to where he was: the old block's step 2, then its rest with its sentences.
    expect(zeilen()).toBe(2);
    expect(chat.zustand().weiter?.lauf).toBe(true); // plays by itself: the one button says "Anhalten"
    await vor(s(1));
    expect(zeilen()).toBe(3);
    expect(satz()).toBe("Nach E aufgelöst.");
    await vor(s(2));
    expect(da()).toEqual(["ALT", "R1", "R2"]);
    expect(satz()).toBe("Das setzen wir ein.");
    await vor(s(3));
    expect(!chat.zustand().weiter?.frei).toBe(false);
    expect(chat.zustand().spielt).toBeNull();
  });

  it("holds tiles laid in a round back until their block comes, instead of flashing them up (overall view 0.6, finding 5)", async () => {
    vi.spyOn(freiSteuerung, "laeuft").mockReturnValue(true);
    const alt: Block = { id: "BL0", kacheln: ["R1"], schritte: [{ kachel: "R1", zeile: 0 }] };
    const ohne = { ...STAND, elemente: STAND.elemente.filter((e) => e.id !== "R2") };
    await act(async () => root.render(<BrettAbspielen stand={ohne} block={alt} bestaetigt />));
    // The board's watch is quicker than the block's line.
    await act(async () => root.render(<BrettAbspielen stand={STAND} block={alt} bestaetigt />));
    expect(da()).toEqual(["ALT", "R1"]);
    await zeige({ id: "BL2", kacheln: ["R2"], schritte: [{ kachel: "R2", zeile: 0, satz: "Neu." }] });
    expect(da()).toEqual(["ALT", "R1", "R2"]);
  });

  it("plays a block's first step from its preview and goes on with the real block after it (0.8, S5)", async () => {
    vi.spyOn(freiSteuerung, "laeuft").mockReturnValue(true);
    const alt: Block = { id: "BL0", kacheln: ["R1"], schritte: [{ kachel: "R1", zeile: 0 }] };
    const ohne = { ...STAND, elemente: STAND.elemente.filter((e) => e.id !== "R2") };
    await act(async () => root.render(<BrettAbspielen stand={ohne} block={alt} bestaetigt />));
    // The core placed the preview's tile like the real one, under another ID.
    const p2 = { ...STAND.elemente[2], id: "P2" };
    await act(async () => vorschau.setze({ stand: { ...ohne, elemente: [...ohne.elemente, p2] }, block: { id: "V1", kacheln: ["P2"], schritte: [{ kachel: "P2", satz: "Erst das." }] } }));
    expect(satz()).toBe("Erst das.");
    expect(da()).toEqual(["ALT", "R1", "P2"]);
    // The real block comes while the preview's step still speaks: that step is not said twice.
    const echt: Block = { id: "BL2", kacheln: ["R2"], schritte: [{ kachel: "R2", satz: "Erst das." }, { kachel: "R2", satz: "Dann das." }] };
    await act(async () => root.render(<BrettAbspielen stand={STAND} block={echt} />));
    expect(satz()).toBe("Erst das.");
    expect(da()).toEqual(["ALT", "R1", "P2"]);
    await vor(lesezeit("Erst das.", 1));
    expect(satz()).toBe("Dann das.");
    expect(da()).toEqual(["ALT", "R1", "R2"]);
    expect(vorschau.zustand()).toBeNull();
  });

  it("plays a preview for a new whiteboard before the board is there, and goes on on the new board (0.8, N3)", async () => {
    vi.spyOn(freiSteuerung, "laeuft").mockReturnValue(true);
    // The core placed it on a board still to be made: no ID, as on the Tutor page before the board comes.
    const p1 = { ...STAND.elemente[2], id: "P1" };
    const neu = { ...STAND, id: "", elemente: [p1] };
    await act(async () => vorschau.setze({ stand: neu, block: { id: "V2", kacheln: ["P1"], schritte: [{ kachel: "P1", satz: "Erst das." }] } }));
    await act(async () => root.render(<BrettAbspielen stand={neu} />));
    expect(satz()).toBe("Erst das.");
    expect(da()).toEqual(["P1"]);
    // The board is made with the real block: it does not start over, the step is not said twice.
    const brett = { ...STAND, id: "NEU", elemente: [STAND.elemente[2]] };
    const echt: Block = { id: "BL3", kacheln: ["R2"], schritte: [{ kachel: "R2", satz: "Erst das." }, { kachel: "R2", satz: "Dann das." }] };
    await act(async () => root.render(<BrettAbspielen key="NEU" stand={brett} block={echt} />));
    expect(satz()).toBe("Erst das.");
    await vor(lesezeit("Erst das.", 1));
    expect(satz()).toBe("Dann das.");
    expect(da()).toEqual(["R2"]);
    expect(vorschau.zustand()).toBeNull();
  });

  it("drops a preview whose round ended without its block (0.8, S5)", async () => {
    const laeuft = vi.spyOn(freiSteuerung, "laeuft").mockReturnValue(true);
    const alt: Block = { id: "BL0", kacheln: ["R1"], schritte: [{ kachel: "R1", zeile: 0 }] };
    await act(async () => root.render(<BrettAbspielen stand={STAND} block={alt} bestaetigt />));
    await act(async () => vorschau.setze({ stand: { ...STAND, elemente: [...STAND.elemente, { ...STAND.elemente[0], id: "P9" }] }, block: { id: "V9", kacheln: ["P9"], schritte: [{ kachel: "P9", satz: "Gleich." }] } }));
    expect(da()).toContain("P9");
    laeuft.mockReturnValue(false);
    await act(async () => root.render(<BrettAbspielen stand={STAND} block={alt} bestaetigt />));
    expect(da()).toEqual(["ALT", "R1", "R2"]);
    expect(vorschau.zustand()).toBeNull();
  });

  it("shows a block's tiles when its line comes before the board's state (PR 470, finding 1)", async () => {
    vi.spyOn(freiSteuerung, "laeuft").mockReturnValue(true);
    const neu: Block = { id: "BL2", kacheln: ["R2"], schritte: [{ kachel: "R2", zeile: 0, satz: "Neu." }] };
    const ohne = { ...STAND, elemente: STAND.elemente.filter((e) => e.id !== "R2") };
    // The watch of sitzungen/ reports at once, the board's waits 50 ms for quiet.
    await act(async () => root.render(<BrettAbspielen stand={ohne} block={neu} />));
    await zeige(neu);
    expect(da()).toEqual(["ALT", "R1", "R2"]);
  });

  it("goes on after a question with the next line, not the one already written (overall view 0.6, finding 7)", async () => {
    await zeige();
    await vor(s(0));
    await vor(s(1));
    // Step 3 has written its line and still stands for its sentence when he asks.
    await vor(FORMEL_DAUER + 10);
    await act(async () => chat.setze({ angehalten: true }));
    const antwort: Block = { id: "BL2", kacheln: [], schritte: [{ kachel: "ALT", satz: "Kurz dazu." }] };
    await zeige(antwort);
    await act(async () => chat.setze({ angehalten: false }));
    await vor(lesezeit(antwort.schritte[0].satz, 1));
    // Back to the old block at its step 4: line 3 stands, nothing plays it again.
    expect(da()).toEqual(["ALT", "R1", "R2"]);
    expect(satz()).toBe("Das setzen wir ein.");
    expect(box.querySelector('[data-id="R1"] .spielt')).toBeNull();
  });

  it("drops the block cut off when the answer's block replaces it (redirect, not a question in between)", async () => {
    await zeige();
    await vor(s(0));
    await vor(s(1));
    // "Nein, zeig mir …" while step 3 plays: the tutor answers with a block that replaces this one.
    await act(async () => chat.setze({ angehalten: true }));
    const antwort: Block = { id: "BL2", kacheln: [], ersetzt: true, schritte: [{ kachel: "ALT", satz: "Matrizen vergleichen." }] };
    await zeige(antwort);
    await act(async () => chat.setze({ angehalten: false }));
    await vor(lesezeit(antwort.schritte[0].satz, 1));
    await vor(s(3));
    // Never back to Gauß: the answer stays, and what the old block had not shown stays hidden.
    expect(satz()).toBe("Matrizen vergleichen.");
    expect(da()).toEqual(["ALT", "R1"]);
  });

  it("leaves the bar to an answer in words only (test finding 2)", async () => {
    let runde = 0;
    const hoerer = new Set<() => void>();
    vi.spyOn(freiSteuerung, "abonniere").mockImplementation((l) => {
      hoerer.add(l);
      return () => hoerer.delete(l);
    });
    vi.spyOn(freiSteuerung, "runde").mockImplementation(() => runde);
    const frage = () =>
      act(async () => {
        runde++;
        for (const l of hoerer) l();
      });
    await zeige();
    for (let i = 0; i < 4; i++) await vor(s(i));
    expect(satz()).toBe("Das setzen wir ein.");
    // He asks and the tutor answers in words only: the old sentence no longer hides the round.
    await frage();
    expect(satz()).toBeNull();
    // A block that comes in a round belongs to that round's answer: its sentences stand.
    await frage();
    await zeige({ id: "BL2", kacheln: [], schritte: [{ kachel: "R2", satz: "Neu." }] });
    expect(satz()).toBe("Neu.");
  });

  it("keeps chat.satz empty on later steps, resumed rest and remount after a newer round (AT2517)", async () => {
    let runde = 0;
    const hoerer = new Set<() => void>();
    vi.spyOn(freiSteuerung, "abonniere").mockImplementation((l) => {
      hoerer.add(l);
      return () => hoerer.delete(l);
    });
    vi.spyOn(freiSteuerung, "runde").mockImplementation(() => runde);
    const frage = () =>
      act(async () => {
        runde++;
        for (const l of hoerer) l();
      });

    // 1. Plain-text answer in a newer round: later steps of the playing block must not overwrite chat.satz.
    await zeige();
    expect(satz()).toBe("Wir starten bei Gauß.");
    await act(async () => chat.setze({ angehalten: true }));
    await frage();
    expect(satz()).toBeNull();
    await act(async () => chat.setze({ angehalten: false }));
    await vor(s(0));
    expect(satz()).toBeNull();
    await vor(s(1));
    expect(satz()).toBeNull();
    await vor(s(2));
    expect(satz()).toBeNull();

    // 2. Remount of the same block after a newer round still remembers its origin round.
    await act(async () => root.unmount());
    root = createRoot(box);
    await zeige();
    expect(satz()).toBeNull();

    // 3. Interrupting block in a newer round shows its own sentence, then resumed old block stays silent.
    await act(async () => root.unmount());
    gespielteBloecke.clear();
    root = createRoot(box);
    await zeige();
    expect(satz()).toBe("Wir starten bei Gauß.");
    await act(async () => chat.setze({ angehalten: true }));
    await frage();
    const antwort: Block = { id: "BL_NEU", kacheln: [], schritte: [{ kachel: "ALT", satz: "Harmonischer Oszillator." }] };
    await zeige(antwort);
    await act(async () => chat.setze({ angehalten: false }));
    expect(satz()).toBe("Harmonischer Oszillator.");
    await vor(lesezeit(antwort.schritte[0].satz, 1));
    expect(satz()).toBeNull();
    await vor(s(0));
    expect(satz()).toBeNull();
    await vor(s(1));
    expect(satz()).toBeNull();
  });

  it("leaves Enter and Space to the chat field even when empty, and takes them from nowhere (#2613)", async () => {
    await zeige();
    chat.setze({ halt: true }); // by hand here: nothing goes on by itself
    for (let i = 0; i < 4; i++) await vor(s(i));
    for (const tag of ["textarea", "input"] as const) {
      const leiste = document.createElement("div");
      leiste.className = "hans-unten";
      leiste.innerHTML = `<form><${tag}></${tag}><button type="submit">Senden</button></form>`;
      document.body.appendChild(leiste);
      const feld = leiste.querySelector(tag)!;
      const druecke = (ziel: EventTarget, key: string) =>
        act(async () => void ziel.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
      const vorher = gesendet.length;
      // Text or pen strokes wait to be sent: Enter and Space stay in the field.
      await druecke(feld, "Enter");
      await druecke(feld, " ");
      expect(gesendet).toHaveLength(vorher);
      // Even with a disabled submit button (empty field or tutor running), Enter and Space stay in the field.
      leiste.querySelector("button")!.disabled = true;
      await druecke(feld, "Enter");
      await druecke(feld, " ");
      expect(gesendet).toHaveLength(vorher);
      // Outside fields, Enter still triggers "Weiter".
      await druecke(document.body, "Enter");
      expect(gesendet.slice(vorher).map((a) => a.text)).toEqual([WEITER_BLOCK]);
      leiste.remove();
    }
  });

  it("offers Weiter in the tutor bar for a question on a board without steps, block or plan, and it skips the question (PR 650)", async () => {
    const frage = { art: "wb_frage", brett: "B1", frage: "F1", text: "Warum?", optionen: [{ text: "A" }, { text: "B" }], richtig: [0] };
    const { f, zeige } = fenster([frage]);
    await zeige();
    expect(chat.zustand().frage?.frage).toBe("F1");
    // The question has no "Weiter" of its own: without this one it could only be answered.
    expect(chat.zustand().weiter?.frei).toBe(true);
    await act(async () => chat.zustand().weiter!.los());
    expect(f.verlauf).toContainEqual({ art: "wb_frage_uebergangen", brett: "B1", frage: "F1" });
    expect(chat.zustand().frage).toBeNull();
    expect(chat.zustand().weiter).toBeNull();
    expect(gesendet).toEqual([]);
  });

  it("puts an open question from the log into the chat store and clears on unmount; Weiter skips it (test Z2, Z-E7)", async () => {
    const frage = { art: "wb_frage", brett: "B1", frage: "F1", text: "Warum?", optionen: [{ text: "A" }, { text: "B" }], richtig: [0] };
    const { f, zeige } = fenster([BLOCK_EREIGNIS, frage]);
    await zeige();
    expect(chat.zustand().frage).toEqual({ brett: "B1", frage: "F1", text: "Warum?", optionen: [{ text: "A" }, { text: "B" }] });
    for (let i = 0; i < 4; i++) await vor(s(i));
    // The question has no "Weiter" of its own (design): the one beside the field leaves it out and goes on.
    await taste("Enter");
    expect(f.verlauf).toContainEqual({ art: "wb_frage_uebergangen", brett: "B1", frage: "F1" });
    expect(chat.zustand().frage).toBeNull();
    expect(gesendet.map((a) => a.text)).toEqual([WEITER_BLOCK]);
    await act(async () => root.unmount());
    expect(chat.zustand().frage).toBeNull();
    expect(chat.zustand().satz).toBeNull();
    root = createRoot(box);
  });

  it("does not auto-continue on mount when a stopped board reopens with a finished unconfirmed block", async () => {
    gespielteBloecke.set(BLOCK.id, { n: BLOCK.schritte.length, ruht: true });
    halteBrett(STAND.id);
    await zeige();
    expect(gesendet).toEqual([]);
    expect(chat.zustand().halt).toBe(true);
    expect(istBrettGestoppt(STAND.id)).toBe(true);
    // Explicit Weiter resumes and asks for the next block.
    await act(async () => chat.zustand().weiter!.los());
    expect(istBrettGestoppt(STAND.id)).toBe(false);
    expect(gesendet.map((a) => a.text)).toEqual([WEITER_BLOCK]);
  });

  it("debounces rapid double Enter routed through chat.weiter.los(true) (AB1)", async () => {
    const { zeige } = fenster([BLOCK_EREIGNIS]);
    await zeige();
    expect(chat.zustand().weiter).toMatchObject({ frei: true, titel: "Anhalten", lauf: true });
    // Two rapid keyboard-triggered los(true) calls within the debounce window only pause once.
    await act(async () => chat.zustand().weiter!.los(true));
    await act(async () => chat.zustand().weiter!.los(true));
    expect(chat.zustand().weiter).toMatchObject({ frei: true, titel: "Weiter abspielen" });
    // After the debounce window passes, Enter via los(true) resumes playback.
    await vor(400);
    await act(async () => chat.zustand().weiter!.los(true));
    expect(chat.zustand().weiter).toMatchObject({ frei: true, titel: "Anhalten", lauf: true });
  });
});

describe("Zeichen und Maus über die Schritte (UZ1)", () => {
  const kreis = (marke: string) => ({ art: "kreis" as const, stelle: { kachel: "R", zeile: 0, marke } });
  const schritte = [
    { kachel: "R", zeile: 0, zeiger: [kreis("t-a")] },
    { kachel: "R", zeiger: [{ art: "pfeil" as const, stelle: { kachel: "R" }, nach: { kachel: "S" } }] },
    { kachel: "R", zeiger: [kreis("t-b")] },
    { kachel: "S", zeile: 2, satz: "Ohne Zeichen." },
  ];

  it("lets a step's signs stand on at the same tile, but a new circle there makes the old go first", () => {
    expect(zeichenBleiben(schritte, 1)).toBe(true);
    expect(zeichenBleiben(schritte, 2)).toBe(false);
    expect(zeichenBleiben(schritte, 3)).toBe(false);
    expect(zeichenBleiben(schritte, 4)).toBe(false);
  });

  it("points the mouse at the first sign, without one at the line or tile the step talks about", () => {
    expect(mausStelle(schritte, 1)).toEqual(kreis("t-a").stelle);
    expect(mausStelle(schritte, 4)).toEqual({ kachel: "S", zeile: 2 });
    expect(mausStelle([{ kachel: "S" }], 1)).toEqual({ kachel: "S" });
    expect(mausStelle(schritte, 9)).toBeNull();
  });
});

describe("Skizze und alle Elemente nach wb_unterbrochen und Wiederöffnen", () => {
  // Anonymized fixture mirroring a sketch (2 paths + 3 labels), 1 formula tile, and 2 calculation tiles.
  const PENDEL_STAND: BrettStand = {
    id: "BP",
    titel: "Pendel",
    elemente: [
      { art: "pfad", id: "P1", d: "M 30 5 L 70 5 M 50 5 L 50 45 M 50 5 L 76 78", x: 4, y: 5, b: 22, h: 24, wer: "tutor" },
      { art: "pfad", id: "P2", d: "M 50 2 A 48 48 0 1 1 49.9 2 Z", fuellen: true, x: 19, y: 22, b: 3, h: 3, wer: "tutor" },
      { art: "text", id: "T1", text: "Winkel φ", x: 15, y: 12, wer: "tutor" },
      { art: "text", id: "T2", text: "Faden l", x: 19, y: 15, wer: "tutor" },
      { art: "text", id: "T3", text: "Masse m", x: 20, y: 24, wer: "tutor" },
      { art: "formel", id: "F1", zeilen: [{ formel: "$x = l\\sin\\varphi$", herkunft: "hergeleitet", text: "waagrecht" }], x: 32, y: 2, wer: "tutor" },
      { art: "rechnung", id: "R1", titel: "Energie", zeilen: [{ links: "$T$", rechts: "$\\tfrac12 m l^2 \\dot\\varphi^2$", herkunft: "hergeleitet" }], x: 2, y: 35, wer: "tutor" },
      { art: "rechnung", id: "R2", titel: "Gleichung", zeilen: [{ links: "$\\ddot\\varphi$", rechts: "$-\\tfrac{g}{l}\\sin\\varphi$", herkunft: "hergeleitet" }], x: 46, y: 35, wer: "tutor" },
    ],
    fremde: [],
    verbindungen: [],
    schritte: [],
    gemeldet: [],
  };
  const PENDEL_BLOCK: Block = {
    id: "BLP",
    kacheln: ["P1", "P2", "T1", "T2", "T3", "F1", "R1", "R2"],
    schritte: [
      { kachel: "P1", satz: "Skizze." },
      { kachel: "F1", satz: "Ort." },
      { kachel: "R1", zeile: 0, satz: "Energie." },
      { kachel: "R2", zeile: 0, satz: "Gleichung." },
    ],
  };

  let box: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    vi.useFakeTimers();
    tempo.setze(1);
    gespielteBloecke.clear();
    abspiel.leere();
    vorschau.setze(null);
    halten.leere();
    chat.setze({ satz: null, frage: null, angehalten: false, halt: false, spielt: null });
    hoereTutorAnfragen(() => {});
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    chat.setze({ satz: null, frage: null, angehalten: false, halt: false, spielt: null });
    box.remove();
    setzeTutorAnfragenZurueck();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const vor = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

  it("hides unstepped sketch parts together with their root at step 0 and before the root step", () => {
    // At step 0 nothing from the waiting block leaks out as shattered Merksatz tiles.
    expect(imBlock(PENDEL_STAND, PENDEL_BLOCK, 0).elemente).toEqual([]);
    // If the sketch root enters at step 2, its unstepped circle and labels wait for it too.
    const spaeter: Block = {
      ...PENDEL_BLOCK,
      schritte: [{ kachel: "F1" }, { kachel: "P1" }, { kachel: "R1", zeile: 0 }, { kachel: "R2", zeile: 0 }],
    };
    expect(imBlock(PENDEL_STAND, spaeter, 1).elemente.map((e) => e.id)).toEqual(["F1"]);
    const mitSkizze = imBlock(PENDEL_STAND, spaeter, 2).elemente;
    expect(mitSkizze.map((e) => e.id)).toEqual(["P1", "P2", "T1", "T2", "T3", "F1"]);
    expect([...rahmenTitel(mitSkizze)].map(([, t]) => t)).toEqual(["Formel"]);
    // All 8 elements appear intact with one closed sketch and no Merksatz tiles.
    const voll = imBlock(PENDEL_STAND, PENDEL_BLOCK, 4).elemente;
    expect(voll.map((e) => e.id)).toEqual(["P1", "P2", "T1", "T2", "T3", "F1", "R1", "R2"]);
    expect([...rahmenTitel(voll)].map(([, t]) => t)).toEqual(["Formel"]);
    const kisten = new Map(voll.map((e) => [e.id, { x: (e as { x: number }).x * 10, y: (e as { y: number }).y * 10, b: 30, h: 20 }]));
    expect(skizzen(voll, kisten).map((s) => s.id)).toEqual(["P1"]);
  });

  it("does not hold and shatter a playing board block during a long free question in between", async () => {
    const api = {
      liste: async () => [],
      lesen: async () => PENDEL_STAND,
      anlegen: async () => ({ id: "BP", titel: "Pendel", ordner: "bretter/bp" }),
      anhaengen: async () => PENDEL_STAND,
      wache: async () => {},
      bei: async () => () => {},
      verlauf: async () => [
        { art: "wb_block", brett: "BP", block: "BLP", kacheln: PENDEL_BLOCK.kacheln, schritte: PENDEL_BLOCK.schritte },
        { art: "wb_frage", brett: "BP", frage: "Q1", form: "kontrollfrage", text: "Frage?", optionen: [] },
        { art: "wb_unterbrochen", brett: "BP", block: "BLP", kachel: "F1" },
        { art: "wb_geoeffnet", brett: "BP" },
      ],
      beiVerlauf: async () => () => {},
    } satisfies BrettApi;
    await act(async () => root.render(<BrettFenster id="BP" api={api} />));
    // Step 1 shows the complete closed sketch (5 elements) before the question in between.
    expect(chat.zustand().spielt).toEqual({ brett: "BP", block: "BLP", kachel: "P1" });
    const ids = () => [...box.querySelectorAll<HTMLElement>(".brett-welt > [data-id]")].map((n) => n.dataset.id);
    expect(ids()).toEqual(["P1", "P2", "T1", "T2", "T3"]);
    expect([...box.querySelectorAll<HTMLElement>(".brett-welt > [data-titel]")].map((n) => n.dataset.titel)).not.toContain("Merksatz");

    // A free question (matching a long keyword) running past LANG_AB_MS while the block plays must not trigger BG1 hold.
    await act(async () => chat.setze({ angehalten: true }));
    halten.beginne(1, "BP", () => {}, true);
    await vor(LANG_AB_MS + 100);
    await act(async () => halten.ende(1));
    expect(halten.haelt("BP")).toBe(false);
    expect(halten.zustand()).toBeNull();
    expect(ids()).toEqual(["P1", "P2", "T1", "T2", "T3"]);
    expect([...box.querySelectorAll<HTMLElement>(".brett-welt > [data-titel]")].map((n) => n.dataset.titel)).not.toContain("Merksatz");
    await act(async () => chat.setze({ angehalten: false }));

    // Advance past all remaining steps: all 8 elements are rendered and the sketch stays intact as one tile.
    for (let i = 0; i < 6; i++) await vor(Math.max(lesezeit("Gleichung.", 1), FORMEL_DAUER) + 50);
    expect(ids()).toEqual(["P1", "P2", "T1", "T2", "T3", "F1", "R1", "R2"]);
    expect(box.querySelectorAll(".brett-skizze")).toHaveLength(1);
    expect([...box.querySelectorAll<HTMLElement>(".brett-welt > [data-titel]")].map((n) => n.dataset.titel)).not.toContain("Merksatz");
  });

  it("does not hold a finished but unconfirmed block during a long free question, and lifts the guard after wb_weiter", async () => {
    let beiVerlauf: (() => void) | null = null;
    let verlauf: BrettEreignis[] = [
      { art: "wb_block", brett: "BP", block: "BLP", kacheln: PENDEL_BLOCK.kacheln, schritte: PENDEL_BLOCK.schritte },
      { art: "wb_frage", brett: "BP", frage: "Q1", form: "kontrollfrage", text: "Frage?", optionen: [] },
    ];
    const api = {
      liste: async () => [],
      lesen: async () => PENDEL_STAND,
      anlegen: async () => ({ id: "BP", titel: "Pendel", ordner: "bretter/bp" }),
      anhaengen: async () => PENDEL_STAND,
      wache: async () => {},
      bei: async () => () => {},
      verlauf: async () => verlauf,
      beiVerlauf: async (cb: () => void) => {
        beiVerlauf = cb;
        return () => {};
      },
    } satisfies BrettApi;
    const ids = () => [...box.querySelectorAll<HTMLElement>(".brett-welt > [data-id]")].map((n) => n.dataset.id);
    await act(async () => root.render(<BrettFenster id="BP" api={api} />));
    for (let i = 0; i < 6; i++) await vor(Math.max(lesezeit("Gleichung.", 1), FORMEL_DAUER) + 50);
    // Block finished playing and waits for "Weiter" (spielt is already null, wb_weiter not written yet).
    expect(chat.zustand().spielt).toBeNull();
    expect(ids()).toEqual(["P1", "P2", "T1", "T2", "T3", "F1", "R1", "R2"]);

    halten.beginne(1, "BP", () => {}, true);
    await vor(LANG_AB_MS + 100);
    expect(halten.haelt("BP")).toBe(false);
    expect(halten.zustand()).toBeNull();
    expect(ids()).toEqual(["P1", "P2", "T1", "T2", "T3", "F1", "R1", "R2"]);
    expect(box.querySelectorAll(".brett-skizze")).toHaveLength(1);
    await act(async () => halten.ende(1));

    // Once wb_weiter confirms the block, BG1 works again for a free big question on this board.
    verlauf = [...verlauf, { art: "wb_weiter", brett: "BP", block: "BLP" }];
    await act(async () => beiVerlauf?.());
    halten.beginne(2, "BP", () => {}, true);
    await vor(LANG_AB_MS + 100);
    expect(halten.haelt("BP")).toBe(true);
    await act(async () => halten.ende(2));
  });
});
